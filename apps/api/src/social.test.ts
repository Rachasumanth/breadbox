// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import { SESSION_COOKIE } from './auth.js';
import {
  addProjectMember,
  createGuestUser,
  createSession,
  deleteProjectRow,
  deleteSession,
  ensureProjectRow,
  flushDb,
  run,
} from './db.js';
import { registerSocialRoutes } from './social.js';

const apps: FastifyInstance[] = [];
const projectIds: string[] = [];
const userIds: string[] = [];
const tokens: string[] = [];

function guestSession(): { userId: string; cookie: string } {
  const user = createGuestUser();
  userIds.push(user.id);
  const session = createSession(user.id);
  tokens.push(session.token);
  return { userId: user.id, cookie: `${SESSION_COOKIE}=${encodeURIComponent(session.token)}` };
}

function setupSocial() {
  const projects = new Map<string, ProjectDoc>();
  const events: Array<{ projectId: string; event: any }> = [];
  const app = Fastify();
  apps.push(app);
  registerSocialRoutes(app, {
    getProject: (id) => projects.get(id),
    saveProject: (id, doc) => {
      projects.set(id, doc);
    },
    hub: {
      flush: vi.fn(),
      broadcastEvent: (projectId, event) => events.push({ projectId, event }),
      applyDoc: vi.fn(),
      onlineUserIds: () => [],
    },
  });
  const doc = structuredClone(getTemplate('weather-station')!);
  doc.id = `social-test-${randomUUID()}`;
  const owner = guestSession();
  doc.meta.ownerId = owner.userId;
  projects.set(doc.id, doc);
  projectIds.push(doc.id);
  ensureProjectRow(doc.id, doc.meta.name, owner.userId);
  addProjectMember(doc.id, owner.userId, 'owner');
  return { app, doc, owner, projects, events };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  for (const id of projectIds.splice(0)) deleteProjectRow(id);
  for (const t of tokens.splice(0)) deleteSession(t);
  for (const id of userIds.splice(0)) run('DELETE FROM users WHERE id = ?', [id]);
});

afterAll(() => flushDb());

describe('social route authorization and commits', () => {
  it('blocks unauthenticated and non-member access to project chat, commits, and members', async () => {
    const { app, doc } = setupSocial();
    const outsider = guestSession();

    expect((await app.inject({ method: 'GET', url: `/api/projects/${doc.id}/chat` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${doc.id}/chat`, headers: { cookie: outsider.cookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${doc.id}/commits`, headers: { cookie: outsider.cookie }, payload: { message: 'nope' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${doc.id}/members`, headers: { cookie: outsider.cookie } })).statusCode).toBe(403);
  });

  it('accepts invites with camelCase broadcast event and preserves project id/owner on commit restore', async () => {
    const { app, doc, owner, projects, events } = setupSocial();
    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${doc.id}/invites`,
      headers: { cookie: owner.cookie },
      payload: { role: 'editor' },
    });
    expect(inviteRes.statusCode).toBe(200);
    const token = inviteRes.json().invite.token;

    const collaborator = guestSession();
    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/invites/${token}/accept`,
      headers: { cookie: collaborator.cookie },
    });
    expect(acceptRes.statusCode).toBe(200);
    const chatEvent = events.find((e) => e.event?.type === 'chat');
    expect(chatEvent?.event.message.projectId).toBe(doc.id);
    expect(chatEvent?.event.message.authorName).toBe('Breadbox');

    // Guest editor commits with @guest.invalid author email
    const c1 = await app.inject({
      method: 'POST',
      url: `/api/projects/${doc.id}/commits`,
      headers: { cookie: collaborator.cookie },
      payload: { message: 'Initial snapshot' },
    });
    expect(c1.statusCode).toBe(200);
    const commit1 = c1.json().commit;
    expect(commit1.authorEmail).toBe(`${collaborator.userId}@guest.invalid`);

    // Modify doc and commit again
    const modified = structuredClone(projects.get(doc.id)!);
    modified.meta.name = 'Updated';
    modified.firmware.files[modified.firmware.entry] += '\n// change\n';
    projects.set(doc.id, modified);
    const c2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${doc.id}/commits`,
      headers: { cookie: collaborator.cookie },
      payload: { message: 'Second snapshot' },
    });
    expect(c2.statusCode).toBe(200);

    // Restore preserves ownerId and project id
    const restored = await app.inject({
      method: 'POST',
      url: `/api/commits/${commit1.id}/restore`,
      headers: { cookie: collaborator.cookie },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().project.id).toBe(doc.id);
    expect(restored.json().project.meta.ownerId).toBe(owner.userId);
  });
});
