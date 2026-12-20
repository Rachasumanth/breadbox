import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyReply } from 'fastify';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  clearSessionCookie,
  parseCookies,
  registerAuthRoutes,
  setSessionCookie,
} from './auth.js';
import {
  createGuestUser,
  createMagicLink,
  createOtp,
  createSession,
  deleteProjectRow,
  ensureProjectRow,
  flushDb,
  get,
  pruneExpiredAuth,
  run,
  sha256,
  verifyOtpCode,
} from './db.js';

const EMAIL_PREFIX = 'w13-auth-';
const apps: Array<ReturnType<typeof Fastify>> = [];
const projectIds = new Set<string>();
const guestIds = new Set<string>();
let nextIp = 1;

function testEmail(): string {
  return `${EMAIL_PREFIX}${randomUUID()}@example.com`;
}

function testProject(ownerId = 'local'): ProjectDoc {
  const doc = structuredClone(getTemplate('weather-station')!);
  doc.id = `${EMAIL_PREFIX}${randomUUID()}`;
  doc.meta.ownerId = ownerId;
  projectIds.add(doc.id);
  return doc;
}

function authApp() {
  const app = Fastify();
  apps.push(app);
  const projects = new Map<string, ProjectDoc>();
  const saveProject = vi.fn((id: string, doc: ProjectDoc) => {
    projects.set(id, doc);
  });
  const ensureProjectMeta = vi.fn();
  const addProjectMember = vi.fn();
  registerAuthRoutes(app, {
    getProject: (id) => projects.get(id),
    saveProject,
    ensureProjectMeta,
    addProjectMember,
  });
  return { app, projects, saveProject, ensureProjectMeta, addProjectMember };
}

function remoteAddress(): string {
  return `198.51.100.${nextIp++}`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(apps.splice(0).map((app) => app.close()));
  run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)', [`${EMAIL_PREFIX}%`]);
  run('DELETE FROM otp_codes WHERE email LIKE ?', [`${EMAIL_PREFIX}%`]);
  run('DELETE FROM magic_links WHERE email LIKE ?', [`${EMAIL_PREFIX}%`]);
  run('DELETE FROM users WHERE email LIKE ?', [`${EMAIL_PREFIX}%`]);
  for (const id of guestIds) {
    run('DELETE FROM sessions WHERE user_id = ?', [id]);
    run('DELETE FROM users WHERE id = ?', [id]);
  }
  guestIds.clear();
  for (const id of projectIds) deleteProjectRow(id);
  projectIds.clear();
});

afterAll(() => flushDb());

describe('auth transport hardening', () => {
  it('ignores malformed cookie encodings and preserves valid cookies', () => {
    expect(parseCookies('good=hello%20world; malformed=%E0%A4%A; other=ok')).toEqual({ good: 'hello world', other: 'ok' });
    expect(parseCookies(`${'breadbox_session'}=%`)).toEqual({});
  });

  it('uses matching Secure attributes when setting and clearing session cookies', () => {
    vi.stubEnv('COOKIE_SECURE', 'true');
    const header = vi.fn();
    const reply = { header } as unknown as FastifyReply;
    setSessionCookie(reply, 'token');
    clearSessionCookie(reply);
    expect(header).toHaveBeenCalledTimes(2);
    expect(header.mock.calls[0][1]).toContain('; Secure');
    expect(header.mock.calls[1][1]).toContain('; Secure');
    expect(header.mock.calls[1][1]).toContain('Max-Age=0');
  });

  it('falls back to a local path for protocol-relative magic-link redirects', async () => {
    const { app } = authApp();
    const email = testEmail();
    const { token } = createMagicLink(email);
    const response = await app.inject({
      method: 'GET',
      url: `/api/auth/magic?token=${encodeURIComponent(token)}&redirect=${encodeURIComponent('//evil.com')}`,
      remoteAddress: remoteAddress(),
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/');
  });
});

describe('OTP project migration', () => {
  it('rejects an invalid migration document without consuming the OTP', async () => {
    const { app, saveProject } = authApp();
    const email = testEmail();
    const { code } = createOtp(email);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      remoteAddress: remoteAddress(),
      payload: { email, code, migrateProject: { id: 'incomplete' } },
    });
    expect(response.statusCode).toBe(422);
    expect(saveProject).not.toHaveBeenCalled();
    expect(verifyOtpCode(email, code).ok).toBe(true);
  });

  it('refuses to overwrite or claim a stored project owned by another user', async () => {
    const { app, projects, saveProject, addProjectMember } = authApp();
    const existing = testProject('usr_another_user');
    projects.set(existing.id, existing);
    const incoming = structuredClone(existing);
    incoming.meta.name = 'Takeover attempt';
    const email = testEmail();
    const { code } = createOtp(email);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      remoteAddress: remoteAddress(),
      payload: { email, code, migrateProject: incoming },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe('PROJECT_OWNERSHIP_CONFLICT');
    expect(saveProject).not.toHaveBeenCalled();
    expect(addProjectMember).not.toHaveBeenCalled();
    expect(projects.get(existing.id)?.meta.name).toBe(existing.meta.name);
  });

  it('also refuses a project ownership conflict present only in database metadata', async () => {
    const { app, saveProject } = authApp();
    const doc = testProject();
    ensureProjectRow(doc.id, doc.meta.name, 'usr_another_user');
    const email = testEmail();
    const { code } = createOtp(email);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      remoteAddress: remoteAddress(),
      payload: { email, code, migrateProject: doc },
    });
    expect(response.statusCode).toBe(403);
    expect(saveProject).not.toHaveBeenCalled();
  });

  it('validates and migrates a new project to the verified user', async () => {
    const { app, projects, ensureProjectMeta, addProjectMember } = authApp();
    const doc = testProject();
    const email = testEmail();
    const { code } = createOtp(email);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      remoteAddress: remoteAddress(),
      payload: { email, code, migrateProject: doc },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.migratedProjectId).toBe(doc.id);
    expect(projects.get(doc.id)?.meta.ownerId).toBe(body.user.id);
    expect(ensureProjectMeta).toHaveBeenCalledWith(doc.id, doc.meta.name, body.user.id);
    expect(addProjectMember).toHaveBeenCalledWith(doc.id, body.user.id, 'owner');
  });
});

describe('auth credential bounds and rate limits', () => {
  it('generates OTPs without Math.random and verifies them', () => {
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used for OTPs');
    });
    const email = testEmail();
    const { code } = createOtp(email);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyOtpCode(email, code)).toEqual({ ok: true });
  });

  it('prunes expired sessions, OTPs and magic links', () => {
    const user = createGuestUser();
    guestIds.add(user.id);
    const session = createSession(user.id);
    const email = testEmail();
    createOtp(email);
    const magic = createMagicLink(email);
    const past = new Date(Date.now() - 1000).toISOString();
    run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [past, sha256(session.token)]);
    run('UPDATE otp_codes SET expires_at = ? WHERE email = ?', [past, email]);
    run('UPDATE magic_links SET expires_at = ? WHERE token_hash = ?', [past, sha256(magic.token)]);
    pruneExpiredAuth();
    expect(get('SELECT token_hash FROM sessions WHERE token_hash = ?', [sha256(session.token)])).toBeUndefined();
    expect(get('SELECT id FROM otp_codes WHERE email = ?', [email])).toBeUndefined();
    expect(get('SELECT token_hash FROM magic_links WHERE token_hash = ?', [sha256(magic.token)])).toBeUndefined();
  });

  it('rate-limits OTP verification by IP', async () => {
    const { app } = authApp();
    const ip = remoteAddress();
    let lastStatus = 0;
    for (let i = 0; i < 31; i++) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-otp',
        remoteAddress: ip,
        payload: { email: 'invalid', code: 'bad' },
      });
      lastStatus = response.statusCode;
      if (i < 30) expect(response.statusCode).toBe(400);
    }
    expect(lastStatus).toBe(429);
  });

  it('rate-limits guest session creation by IP', async () => {
    const { app } = authApp();
    const ip = remoteAddress();
    let lastStatus = 0;
    for (let i = 0; i < 31; i++) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/guest', remoteAddress: ip });
      lastStatus = response.statusCode;
      if (i < 30) {
        expect(response.statusCode).toBe(200);
        guestIds.add(response.json().user.id);
      }
    }
    expect(lastStatus).toBe(429);
  });

  it('rate-limits magic link consumption by IP', async () => {
    const { app } = authApp();
    const ip = remoteAddress();
    let lastStatus = 0;
    for (let i = 0; i < 31; i++) {
      const response = await app.inject({ method: 'GET', url: '/api/auth/magic?token=bad', remoteAddress: ip });
      lastStatus = response.statusCode;
      if (i < 30) expect(response.statusCode).toBe(400);
    }
    expect(lastStatus).toBe(429);
  });
});
