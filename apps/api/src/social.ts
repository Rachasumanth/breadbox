// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Multiplayer collaboration platform APIs: one-link invites, project members,
 * real-time team chat, explicit commit snapshots with structured diffs and
 * non-destructive rollback. Routes enforce session + membership roles —
 * anonymous guests joining via a direct invite link are allowed; a verified
 * email is NOT required here.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { ProjectDoc } from '@breadbox/schema';
import { authUserFromRequest, requireSession } from './auth.js';
import { createRateLimiter } from './security.js';
import {
  acceptProjectInvite,
  addChatMessage,
  addProjectMember,
  createProjectInvite,
  findInviteByToken,
  findUserById,
  get as dbGet,
  getCommit,
  getHeadCommit,
  getMemberRole,
  getProjectMeta,
  insertCommit,
  inviteStatus,
  listChatMessages,
  listCommits,
  listProjectInvites,
  listProjectMembers,
  removeProjectMember,
  revokeProjectInvite,
  type DbChatMessage,
  type DbUser,
} from './db.js';

export interface CollabHubLike {
  flush: (projectId: string) => void;
  broadcastEvent: (projectId: string, event: unknown) => void;
  applyDoc: (projectId: string, doc: ProjectDoc) => void;
  onlineUserIds: (projectId: string) => string[];
}

export interface SocialHooks {
  getProject: (id: string) => ProjectDoc | undefined;
  saveProject: (id: string, doc: ProjectDoc) => void;
  hub: CollabHubLike;
}

interface CommitFileDiff {
  path: string;
  status: 'added' | 'modified' | 'removed';
  added: number;
  removed: number;
  unified: string[];
  before: string;
  after: string;
}

export interface CommitDiff {
  hasChanges: boolean;
  counts: {
    partsAdded: number;
    partsRemoved: number;
    partsMoved: number;
    partsModified: number;
    netsAdded: number;
    netsRemoved: number;
    netsChanged: number;
    wiresAdded: number;
    wiresRemoved: number;
    filesAdded: number;
    filesModified: number;
    filesRemoved: number;
    linesAdded: number;
    linesRemoved: number;
  };
  design: { added: any[]; removed: any[]; moved: any[]; modified: any[]; cadChanged: boolean };
  wire: { added: any[]; removed: any[]; changed: any[]; wiresAdded: any[]; wiresRemoved: any[] };
  code: { files: CommitFileDiff[] };
  sim: { changed: boolean; summary: string };
  summaryLines: string[];
  shortSummary: string;
}

function refs(conns: Array<{ componentId: string; pinId: string }>): string[] {
  return conns.map((c) => `${c.componentId}.${c.pinId}`).sort();
}

/** Simple LCS line diff producing unified +/- lines (bounded for very large files). */
export function lineDiff(before: string, after: string, maxLines = 260): { added: number; removed: number; unified: string[] } {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  if (a.length * b.length > 250_000) {
    const unified = [...a.slice(0, 60).map((l) => `- ${l}`), ...b.slice(0, 60).map((l) => `+ ${l}`)];
    const setA = new Set(a);
    const setB = new Set(b);
    return {
      added: b.filter((l) => !setA.has(l)).length,
      removed: a.filter((l) => !setB.has(l)).length,
      unified: unified.slice(0, maxLines),
    };
  }
  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const unified: string[] = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  let lastContext = -1;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      if (unified.length - lastContext <= 3 || unified.length === 0) unified.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) {
      unified.push(`+ ${b[j]}`);
      added++;
      j++;
    } else {
      unified.push(`- ${a[i]}`);
      removed++;
      i++;
    }
    if (unified.length > maxLines) break;
  }
  return { added, removed, unified };
}

export function computeCommitDiff(before: ProjectDoc | null, after: ProjectDoc): CommitDiff {
  const base: ProjectDoc = before ?? {
    ...structuredClone(after),
    meta: { ...after.meta, name: after.meta.name },
    components: {},
    nets: {},
    wires: {},
    mates: {},
    firmware: { ...after.firmware, files: {}, libraries: [] },
  };
  const design = { added: [] as any[], removed: [] as any[], moved: [] as any[], modified: [] as any[], cadChanged: false };
  for (const [id, c] of Object.entries(after.components)) {
    const prev = base.components[id];
    if (!prev) design.added.push({ id, partId: c.partId, label: c.label });
    else {
      const posChanged = JSON.stringify(prev.transform.position) !== JSON.stringify(c.transform.position);
      const rotChanged = JSON.stringify(prev.transform.rotation) !== JSON.stringify(c.transform.rotation);
      if (posChanged) design.moved.push({ id, from: prev.transform.position, to: c.transform.position, rotationChanged: rotChanged });
      else if (rotChanged || prev.label !== c.label || JSON.stringify(prev.layout2D) !== JSON.stringify(c.layout2D) || JSON.stringify((prev as any).config) !== JSON.stringify((c as any).config)) {
        design.modified.push({ id, label: c.label });
      }
    }
  }
  for (const [id, c] of Object.entries(base.components)) if (!after.components[id]) design.removed.push({ id, partId: c.partId });
  design.cadChanged = JSON.stringify((base as any).build?.cad ?? null) !== JSON.stringify((after as any).build?.cad ?? null) || JSON.stringify((base as any).build?.cadCutouts ?? null) !== JSON.stringify((after as any).build?.cadCutouts ?? null);

  const wire = { added: [] as any[], removed: [] as any[], changed: [] as any[], wiresAdded: [] as any[], wiresRemoved: [] as any[] };
  for (const [id, n] of Object.entries(after.nets)) {
    const prev = base.nets[id];
    if (!prev) wire.added.push({ id, connections: refs(n.connections), kind: n.kind });
    else if (JSON.stringify(refs(prev.connections)) !== JSON.stringify(refs(n.connections)) || prev.kind !== n.kind) {
      wire.changed.push({ id, before: refs(prev.connections), after: refs(n.connections) });
    }
  }
  for (const [id, n] of Object.entries(base.nets)) if (!after.nets[id]) wire.removed.push({ id, connections: refs(n.connections) });
  for (const [id, w] of Object.entries(after.wires)) {
    const prev = base.wires[id];
    if (!prev) wire.wiresAdded.push({ id, netId: w.netId, color: w.color });
    else if (JSON.stringify(prev) !== JSON.stringify(w)) wire.changed.push({ id, wire: true, before: prev, after: w });
  }
  for (const [id, w] of Object.entries(base.wires)) if (!after.wires[id]) wire.wiresRemoved.push({ id, netId: w.netId });

  const files: CommitFileDiff[] = [];
  const beforeFiles = base.firmware.files ?? {};
  const afterFiles = after.firmware.files ?? {};
  for (const [path, content] of Object.entries(afterFiles)) {
    if (!(path in beforeFiles)) {
      const d = lineDiff('', content);
      files.push({ path, status: 'added', added: d.added, removed: d.removed, unified: d.unified, before: '', after: content });
    } else if (beforeFiles[path] !== content) {
      const d = lineDiff(beforeFiles[path], content);
      files.push({ path, status: 'modified', added: d.added, removed: d.removed, unified: d.unified, before: beforeFiles[path], after: content });
    }
  }
  for (const [path, content] of Object.entries(beforeFiles)) {
    if (!(path in afterFiles)) {
      const d = lineDiff(content, '');
      files.push({ path, status: 'removed', added: d.added, removed: d.removed, unified: d.unified, before: content, after: '' });
    }
  }
  const simChanged = JSON.stringify(base.simulation ?? null) !== JSON.stringify(after.simulation ?? null) || JSON.stringify((base as any).build ?? null) !== JSON.stringify((after as any).build ?? null);

  const counts = {
    partsAdded: design.added.length,
    partsRemoved: design.removed.length,
    partsMoved: design.moved.length,
    partsModified: design.modified.length,
    netsAdded: wire.added.length,
    netsRemoved: wire.removed.length,
    netsChanged: wire.changed.length,
    wiresAdded: wire.wiresAdded.length,
    wiresRemoved: wire.wiresRemoved.length,
    filesAdded: files.filter((f) => f.status === 'added').length,
    filesModified: files.filter((f) => f.status === 'modified').length,
    filesRemoved: files.filter((f) => f.status === 'removed').length,
    linesAdded: files.reduce((s, f) => s + f.added, 0),
    linesRemoved: files.reduce((s, f) => s + f.removed, 0),
  };
  const summaryLines: string[] = [];
  if (counts.partsAdded) summaryLines.push(`+${counts.partsAdded} part${counts.partsAdded === 1 ? '' : 's'} added`);
  if (counts.partsRemoved) summaryLines.push(`-${counts.partsRemoved} part${counts.partsRemoved === 1 ? '' : 's'} removed`);
  if (counts.partsMoved) summaryLines.push(`~${counts.partsMoved} part${counts.partsMoved === 1 ? '' : 's'} moved`);
  if (counts.partsModified) summaryLines.push(`~${counts.partsModified} part${counts.partsModified === 1 ? '' : 's'} modified`);
  if (design.cadChanged) summaryLines.push('~ CAD plan changed');
  if (counts.netsAdded) summaryLines.push(`+${counts.netsAdded} net${counts.netsAdded === 1 ? '' : 's'}`);
  if (counts.netsRemoved) summaryLines.push(`-${counts.netsRemoved} net${counts.netsRemoved === 1 ? '' : 's'}`);
  if (counts.netsChanged) summaryLines.push(`~${counts.netsChanged} net${counts.netsChanged === 1 ? '' : 's'} changed`);
  if (counts.wiresAdded) summaryLines.push(`+${counts.wiresAdded} wire${counts.wiresAdded === 1 ? '' : 's'}`);
  if (counts.wiresRemoved) summaryLines.push(`-${counts.wiresRemoved} wire${counts.wiresRemoved === 1 ? '' : 's'}`);
  if (counts.filesAdded) summaryLines.push(`+${counts.filesAdded} file${counts.filesAdded === 1 ? '' : 's'}`);
  if (counts.filesModified) summaryLines.push(`~${counts.filesModified} file${counts.filesModified === 1 ? '' : 's'} edited`);
  if (counts.filesRemoved) summaryLines.push(`-${counts.filesRemoved} file${counts.filesRemoved === 1 ? '' : 's'}`);
  if (simChanged) summaryLines.push('~ simulation/CAD config changed');
  const hasChanges = summaryLines.length > 0;
  const shortSummary = summaryLines.length ? summaryLines.slice(0, 4).join(' · ') : 'No changes';
  return {
    hasChanges,
    counts,
    design,
    wire,
    code: { files },
    sim: { changed: simChanged, summary: simChanged ? 'Simulation / CAD configuration changed' : 'Unchanged' },
    summaryLines,
    shortSummary,
  };
}

function shortId(id: string): string {
  return id.replace(/^c_/, '').slice(0, 7);
}

function publicCommit(c: any) {
  const diff = JSON.parse(c.diff_json);
  return {
    id: c.id,
    shortHash: shortId(c.id),
    projectId: c.project_id,
    parentCommitId: c.parent_commit_id,
    authorId: c.author_id,
    authorEmail: c.author_email,
    message: c.message,
    tag: c.tag,
    createdAt: c.created_at,
    diff: { ...diff, code: { files: (diff.code?.files ?? []).map((f: any) => ({ path: f.path, status: f.status, added: f.added, removed: f.removed, unified: f.unified })) } },
    summary: diff.shortSummary,
    counts: diff.counts,
  };
}

function checkAccess(req: FastifyRequest, reply: FastifyReply, projectId: string, minRole: 'viewer' | 'editor' | 'owner' = 'viewer'): { user: DbUser; role: 'owner' | 'editor' | 'viewer' } | null {
  const user = authUserFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'A session is required to collaborate on this project', code: 'AUTH_REQUIRED' });
    return null;
  }
  // Guests are welcome: no verified-email check. Membership + role still apply.
  let role = getMemberRole(projectId, user.id);
  if (!role) {
    const meta = getProjectMeta(projectId);
    if (meta && meta.owner_id === user.id) role = 'owner';
  }
  if (!role) {
    reply.code(403).send({ error: 'You are not a member of this project', code: 'NOT_A_MEMBER' });
    return null;
  }
  const rank = { viewer: 0, editor: 1, owner: 2 };
  if (rank[role] < rank[minRole]) {
    reply.code(403).send({ error: `This action requires ${minRole} permission (you are ${role})`, code: 'ROLE_FORBIDDEN' });
    return null;
  }
  return { user, role };
}

function sanitizeText(text: string, max = 2000): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

function userDisplayName(user: DbUser): string {
  return user.name?.trim() || user.email?.split('@')[0] || (user.isAnonymous ? 'Guest' : 'Member');
}

/** project_commits.author_email is NOT NULL; use a stable, reserved-domain identity for guests. */
function commitAuthorEmail(user: DbUser): string {
  return user.email ?? `${user.id}@guest.invalid`;
}

function publicChatMessage(message: DbChatMessage) {
  return {
    id: message.id,
    projectId: message.project_id,
    userId: message.user_id,
    authorEmail: message.author_email,
    authorName: message.author_name,
    kind: message.kind,
    text: message.text,
    refs: message.ref_json ? JSON.parse(message.ref_json) : null,
    createdAt: message.created_at,
  };
}

export function registerSocialRoutes(app: FastifyInstance, hooks: SocialHooks): void {
  const socialLimiter = createRateLimiter({ defaultMax: 60, defaultWindowMs: 10 * 60 * 1000 });
  const chatLimiter = createRateLimiter({ defaultMax: 60, defaultWindowMs: 60 * 1000 });

  // ── Invite link validation (public — join page shows project info before sign-in) ──
  app.get('/api/invites/:token', async (req, reply) => {
    if (!socialLimiter.allow(`invite-preview:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many requests — try again shortly.' });
    const { token } = req.params as { token: string };
    const invite = findInviteByToken(token);
    const status = inviteStatus(invite);
    if (!invite) return reply.code(404).send({ error: status.error ?? 'Invite not found', code: 'INVITE_NOT_FOUND' });
    if (!status.valid) return reply.code(410).send({ error: status.error, code: 'INVITE_INVALID' });
    const project = hooks.getProject(invite.project_id);
    if (!project) return reply.code(404).send({ error: 'The shared project no longer exists.', code: 'PROJECT_NOT_FOUND' });
    const host = findUserById(invite.created_by);
    return {
      valid: true,
      token,
      projectId: invite.project_id,
      projectName: project.meta.name,
      role: invite.role,
      expiresAt: invite.expires_at,
      hostEmail: host?.email ?? null,
      hostName: host?.name ?? host?.email ?? 'Host',
      memberCount: listProjectMembers(invite.project_id).length,
    };
  });

  app.post('/api/invites/:token/accept', async (req, reply) => {
    // Direct-link multiplayer: any session may accept an invite — guests included.
    const user = requireSession(req, reply);
    if (!user) return;
    if (!socialLimiter.allow(`invite-accept:${user.id}:${req.ip}`, 30)) return reply.code(429).send({ error: 'Too many requests — try again shortly.' });
    const { token } = req.params as { token: string };
    const invite = findInviteByToken(token);
    const status = inviteStatus(invite);
    if (!invite || !status.valid) return reply.code(410).send({ error: status.error ?? 'Invite is no longer valid', code: 'INVITE_INVALID' });
    const project = hooks.getProject(invite.project_id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const already = getMemberRole(invite.project_id, user.id);
    if (!already) {
      acceptProjectInvite(invite.id, invite.project_id, user.id, invite.role);
      const systemMsg = addChatMessage({
        project_id: invite.project_id,
        user_id: null,
        author_email: null,
        author_name: 'Breadbox',
        kind: 'system',
        text: `${userDisplayName(user)} joined via invite link`,
        ref_json: null,
      });
      hooks.hub.broadcastEvent(invite.project_id, { type: 'chat', message: publicChatMessage(systemMsg) });
      hooks.hub.broadcastEvent(invite.project_id, { type: 'members' });
    }
    return { ok: true, projectId: invite.project_id, role: already ?? invite.role, project };
  });

  // ── Project invites ─────────────────────────────────────────────────────────
  app.post('/api/projects/:id/invites', async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = checkAccess(req, reply, id, 'editor');
    if (!access) return;
    if (!socialLimiter.allow(`invite-create:${access.user.id}`, 30)) return reply.code(429).send({ error: 'Too many invites created — try again shortly.' });
    const body = (req.body ?? {}) as { role?: unknown; expiresInDays?: unknown; maxUses?: unknown };
    if (body.role !== undefined && body.role !== 'editor' && body.role !== 'viewer') {
      return reply.code(400).send({ error: 'Role must be editor or viewer' });
    }
    const role = body.role === 'viewer' ? 'viewer' : 'editor';
    let expiresInDays: number | null = null;
    if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
      if (typeof body.expiresInDays !== 'number' || !Number.isFinite(body.expiresInDays) || body.expiresInDays <= 0 || body.expiresInDays > 365) {
        return reply.code(400).send({ error: 'expiresInDays must be a finite number greater than 0 and at most 365' });
      }
      expiresInDays = body.expiresInDays;
    }
    let maxUses: number | null = null;
    if (body.maxUses !== undefined && body.maxUses !== null) {
      if (typeof body.maxUses !== 'number' || !Number.isSafeInteger(body.maxUses) || body.maxUses < 1 || body.maxUses > 100_000) {
        return reply.code(400).send({ error: 'maxUses must be an integer between 1 and 100000' });
      }
      maxUses = body.maxUses;
    }
    const created = createProjectInvite({ projectId: id, createdBy: access.user.id, role, expiresInDays, maxUses });
    return {
      invite: {
        id: created.id,
        role,
        expiresAt: created.expiresAt,
        path: `/join/${created.token}`,
        token: created.token,
      },
    };
  });

  app.get('/api/projects/:id/invites', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!checkAccess(req, reply, id, 'viewer')) return;
    return {
      invites: listProjectInvites(id).map((i: any) => ({
        id: i.id,
        role: i.role,
        expiresAt: i.expires_at,
        maxUses: i.max_uses,
        useCount: i.use_count,
        revokedAt: i.revoked_at,
        createdAt: i.created_at,
      })),
    };
  });

  app.post('/api/invites/:id/revoke', async (req, reply) => {
    const { id } = req.params as { id: string };
    const inv = dbGet('SELECT * FROM project_invites WHERE id = ?', [id]) as any;
    if (!inv) return reply.code(404).send({ error: 'Invite not found' });
    if (!checkAccess(req, reply, inv.project_id, 'editor')) return;
    revokeProjectInvite(id);
    return { ok: true };
  });

  // ── Members ────────────────────────────────────────────────────────────────
  app.get('/api/projects/:id/members', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!checkAccess(req, reply, id, 'viewer')) return;
    const online = new Set(hooks.hub.onlineUserIds(id));
    return {
      members: listProjectMembers(id).map((m) => ({ ...m, online: online.has(m.userId) })),
    };
  });

  app.patch('/api/projects/:id/members/:userId', async (req, reply) => {
    const { id, userId } = req.params as { id: string; userId: string };
    if (!checkAccess(req, reply, id, 'owner')) return;
    const body = (req.body ?? {}) as { role?: 'editor' | 'viewer' };
    if (body.role !== 'editor' && body.role !== 'viewer') return reply.code(400).send({ error: 'Role must be editor or viewer' });
    const current = getMemberRole(id, userId);
    if (!current) return reply.code(404).send({ error: 'Member not found' });
    if (current === 'owner') return reply.code(400).send({ error: 'Cannot change the owner role' });
    addProjectMember(id, userId, body.role);
    hooks.hub.broadcastEvent(id, { type: 'members' });
    return { ok: true };
  });

  app.delete('/api/projects/:id/members/:userId', async (req, reply) => {
    const { id, userId } = req.params as { id: string; userId: string };
    if (!checkAccess(req, reply, id, 'owner')) return;
    const current = getMemberRole(id, userId);
    if (!current) return reply.code(404).send({ error: 'Member not found' });
    if (current === 'owner') return reply.code(400).send({ error: 'Cannot remove the project owner' });
    removeProjectMember(id, userId);
    hooks.hub.broadcastEvent(id, { type: 'members' });
    return { ok: true };
  });

  // ── Team chat ──────────────────────────────────────────────────────────────
  app.get('/api/projects/:id/chat', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!checkAccess(req, reply, id, 'viewer')) return;
    return {
      messages: listChatMessages(id).map(publicChatMessage),
      commits: listCommits(id).map(publicCommit),
    };
  });

  app.post('/api/projects/:id/chat', async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = checkAccess(req, reply, id, 'editor');
    if (!access) return;
    if (!chatLimiter.allow(`chat:${access.user.id}:${id}`, 60)) return reply.code(429).send({ error: 'Slow down — too many chat messages.' });
    const body = (req.body ?? {}) as { text?: unknown; refs?: unknown };
    if (typeof body.text !== 'string') return reply.code(400).send({ error: 'Message text must be a string' });
    const text = sanitizeText(body.text, 2000);
    if (!text) return reply.code(400).send({ error: 'Message text is required' });
    let refJson: string | null = null;
    if (body.refs !== undefined && body.refs !== null) {
      try {
        refJson = JSON.stringify(body.refs);
      } catch {
        return reply.code(400).send({ error: 'refs must be JSON serializable' });
      }
      if (refJson === undefined || Buffer.byteLength(refJson) > 4000) {
        return reply.code(400).send({ error: 'refs must be JSON serializable and at most 4000 bytes' });
      }
    }
    const message = addChatMessage({
      project_id: id,
      user_id: access.user.id,
      author_email: access.user.email,
      author_name: userDisplayName(access.user),
      kind: 'chat',
      text,
      ref_json: refJson,
    });
    const publicMsg = publicChatMessage(message);
    hooks.hub.broadcastEvent(id, { type: 'chat', message: publicMsg });
    return { message: publicMsg };
  });

  // ── Commits & rollback ─────────────────────────────────────────────────────
  app.get('/api/projects/:id/commits', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!checkAccess(req, reply, id, 'viewer')) return;
    return { commits: listCommits(id).map(publicCommit) };
  });

  app.get('/api/projects/:id/uncommitted', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!checkAccess(req, reply, id, 'viewer')) return;
    hooks.hub.flush(id);
    const current = hooks.getProject(id);
    if (!current) return reply.code(404).send({ error: 'Project not found' });
    const head = getHeadCommit(id);
    const before = head ? (JSON.parse(head.snapshot_json) as ProjectDoc) : null;
    const diff = computeCommitDiff(before, current);
    return {
      headCommitId: head?.id ?? null,
      headShortHash: head ? shortId(head.id) : null,
      hasChanges: diff.hasChanges,
      summary: diff.shortSummary,
      summaryLines: diff.summaryLines,
      counts: diff.counts,
    };
  });

  app.post('/api/projects/:id/commits', async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = checkAccess(req, reply, id, 'editor');
    if (!access) return;
    if (!socialLimiter.allow(`commit:${access.user.id}`, 30)) return reply.code(429).send({ error: 'Too many commits — try again shortly.' });
    const body = (req.body ?? {}) as { message?: string; tag?: string };
    const message = sanitizeText(String(body.message ?? ''), 200);
    if (!message) return reply.code(400).send({ error: 'Commit message is required' });
    const tag = body.tag ? sanitizeText(String(body.tag), 40) : null;
    hooks.hub.flush(id);
    const current = hooks.getProject(id);
    if (!current) return reply.code(404).send({ error: 'Project not found' });
    const head = getHeadCommit(id);
    const before = head ? (JSON.parse(head.snapshot_json) as ProjectDoc) : null;
    const diff = computeCommitDiff(before, current);
    if (head && !diff.hasChanges) return reply.code(400).send({ error: 'No uncommitted changes to commit', code: 'NO_CHANGES' });
    const snapshot = structuredClone(current);
    snapshot.meta.rev = (current.meta.rev ?? 0) + 1;
    snapshot.meta.updatedAt = new Date().toISOString();
    const commitId = `c_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const commit = insertCommit({
      id: commitId,
      project_id: id,
      parent_commit_id: head?.id ?? null,
      author_id: access.user.id,
      author_email: commitAuthorEmail(access.user),
      message,
      tag,
      snapshot_json: JSON.stringify(snapshot),
      diff_json: JSON.stringify(diff),
    });
    hooks.saveProject(id, snapshot);
    const pub = publicCommit(commit);
    const chatMessage = addChatMessage({
      project_id: id,
      user_id: access.user.id,
      author_email: access.user.email,
      author_name: access.user.name ?? access.user.email?.split('@')[0] ?? 'Member',
      kind: 'commit',
      text: message,
      ref_json: JSON.stringify({ commitId: pub.id, shortHash: pub.shortHash, summary: pub.summary, counts: pub.counts, tag }),
    });
    hooks.hub.broadcastEvent(id, { type: 'commit', commit: pub });
    hooks.hub.broadcastEvent(id, {
      type: 'chat',
      message: {
        id: chatMessage.id,
        projectId: id,
        userId: chatMessage.user_id,
        authorEmail: chatMessage.author_email,
        authorName: chatMessage.author_name,
        kind: 'commit',
        text: chatMessage.text,
        refs: { commitId: pub.id, shortHash: pub.shortHash, summary: pub.summary, counts: pub.counts, tag },
        createdAt: chatMessage.created_at,
      },
    });
    return { commit: pub };
  });

  app.get('/api/commits/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const commit = getCommit(id);
    if (!commit) return reply.code(404).send({ error: 'Commit not found' });
    if (!checkAccess(req, reply, commit.project_id, 'viewer')) return;
    return {
      commit: {
        ...publicCommit(commit),
        snapshot: JSON.parse(commit.snapshot_json),
        fullDiff: JSON.parse(commit.diff_json),
      },
    };
  });

  app.post('/api/commits/:id/restore', async (req, reply) => {
    const { id } = req.params as { id: string };
    const target = getCommit(id);
    if (!target) return reply.code(404).send({ error: 'Commit not found' });
    const access = checkAccess(req, reply, target.project_id, 'editor');
    if (!access) return;
    if (!socialLimiter.allow(`restore:${access.user.id}`, 20)) return reply.code(429).send({ error: 'Too many restore requests — try again shortly.' });
    const projectId = target.project_id;
    hooks.hub.flush(projectId);
    const current = hooks.getProject(projectId);
    if (!current) return reply.code(404).send({ error: 'Project not found' });
    const head = getHeadCommit(projectId);
    const restored = JSON.parse(target.snapshot_json) as ProjectDoc;
    restored.id = projectId;
    restored.meta.ownerId = current.meta.ownerId;
    restored.meta.rev = (current.meta.rev ?? 0) + 1;
    restored.meta.updatedAt = new Date().toISOString();
    const diff = computeCommitDiff(current, restored);
    const commitId = `c_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const message = `Reverted to #${shortId(target.id)}`;
    const commit = insertCommit({
      id: commitId,
      project_id: projectId,
      parent_commit_id: head?.id ?? null,
      author_id: access.user.id,
      author_email: commitAuthorEmail(access.user),
      message,
      tag: 'rollback',
      snapshot_json: JSON.stringify(restored),
      diff_json: JSON.stringify(diff),
    });
    hooks.saveProject(projectId, restored);
    hooks.hub.applyDoc(projectId, restored);
    const pub = publicCommit(commit);
    const chatMessage = addChatMessage({
      project_id: projectId,
      user_id: access.user.id,
      author_email: access.user.email,
      author_name: access.user.name ?? 'Member',
      kind: 'commit',
      text: message,
      ref_json: JSON.stringify({ commitId: pub.id, shortHash: pub.shortHash, summary: pub.summary, counts: pub.counts, tag: 'rollback', restoredFrom: shortId(target.id) }),
    });
    hooks.hub.broadcastEvent(projectId, { type: 'commit', commit: pub });
    hooks.hub.broadcastEvent(projectId, {
      type: 'chat',
      message: {
        id: chatMessage.id,
        projectId,
        userId: chatMessage.user_id,
        authorEmail: chatMessage.author_email,
        authorName: chatMessage.author_name,
        kind: 'commit',
        text: chatMessage.text,
        refs: { commitId: pub.id, shortHash: pub.shortHash, summary: pub.summary, counts: pub.counts, tag: 'rollback' },
        createdAt: chatMessage.created_at,
      },
    });
    return { commit: pub, project: restored };
  });
}
