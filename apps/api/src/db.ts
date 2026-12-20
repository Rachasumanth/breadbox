// SPDX-License-Identifier: AGPL-3.0-only
/**
 * SQLite persistence layer for Breadbox accounts, sessions, projects metadata,
 * invites, commits and team chat. Uses sql.js (SQLite WASM) so it runs on any Node
 * version without native builds, persisting the database to .data/breadbox.sqlite.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

const require = createRequire(import.meta.url);
const wasmPath = resolve(dirname(require.resolve('sql.js')), 'sql-wasm.wasm');
const SQL = await initSqlJs({ locateFile: () => wasmPath });

const DATA_DIR = resolve(import.meta.dirname, '../../../.data');
const DB_FILE = resolve(DATA_DIR, 'breadbox.sqlite');
mkdirSync(DATA_DIR, { recursive: true });

const rawDb: Database = existsSync(DB_FILE) ? new SQL.Database(readFileSync(DB_FILE)) : new SQL.Database();

rawDb.run(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    name TEXT,
    verified_email INTEGER NOT NULL DEFAULT 0,
    is_anonymous INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS otp_codes (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS magic_links (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    latest_yjs_state TEXT,
    head_commit_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_members (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    joined_at TEXT NOT NULL,
    PRIMARY KEY (project_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS project_invites (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL,
    expires_at TEXT,
    max_uses INTEGER,
    use_count INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_commits (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    parent_commit_id TEXT,
    author_id TEXT NOT NULL,
    author_email TEXT NOT NULL,
    message TEXT NOT NULL,
    tag TEXT,
    snapshot_json TEXT NOT NULL,
    diff_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    user_id TEXT,
    author_email TEXT,
    author_name TEXT,
    kind TEXT NOT NULL DEFAULT 'chat',
    text TEXT NOT NULL,
    ref_json TEXT,
    created_at TEXT NOT NULL
  );
`);

let persistTimer: ReturnType<typeof setTimeout> | null = null;
export function persistDb(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      writeFileSync(DB_FILE, Buffer.from(rawDb.export()));
    } catch {
      /* best-effort persistence */
    }
  }, 60);
  persistTimer.unref?.();
}
export function flushDb(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    writeFileSync(DB_FILE, Buffer.from(rawDb.export()));
  } catch {
    /* ignore */
  }
}

export function run(sql: string, params: SqlValue[] = []): void {
  rawDb.run(sql, params);
  persistDb();
}
export function all<T = Record<string, any>>(sql: string, params: SqlValue[] = []): T[] {
  const stmt = rawDb.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) rows.push(stmt.getAsObject() as T);
  stmt.free();
  return rows;
}
export function get<T = Record<string, any>>(sql: string, params: SqlValue[] = []): T | undefined {
  return all<T>(sql, params)[0];
}

// ── Auth secret & hashing ────────────────────────────────────────────────────
const SECRET_FILE = resolve(DATA_DIR, 'auth-secret');

function loadAuthSecret(): string {
  const configured = process.env.AUTH_SECRET ?? '';
  if (configured) return configured;
  try {
    if (existsSync(SECRET_FILE)) {
      const existing = readFileSync(SECRET_FILE, 'utf8').trim();
      if (existing) return existing;
    }
    const generated = randomBytes(32).toString('hex');
    writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
    // writeFileSync's mode only applies at creation; chmod also handles an
    // existing empty file and makes the intended permissions explicit.
    chmodSync(SECRET_FILE, 0o600);
    return generated;
  } catch (error) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('AUTH_SECRET is not configured and the auth secret file could not be read or written securely.', { cause: error });
    }
    // Local development and tests retain the explicit, non-production fallback.
    return 'breadbox-dev-secret-fallback';
  }
}

const authSecret = loadAuthSecret();
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
export function hmac(value: string): string {
  return createHmac('sha256', authSecret).update(value).digest('hex');
}

// ── Users & sessions ─────────────────────────────────────────────────────────
export interface DbUser {
  id: string;
  email: string | null;
  name: string | null;
  verifiedEmail: boolean;
  isAnonymous: boolean;
  createdAt: string;
}

function mapUser(row: any): DbUser {
  return {
    id: row.id,
    email: row.email ?? null,
    name: row.name ?? null,
    verifiedEmail: !!row.verified_email,
    isAnonymous: !!row.is_anonymous,
    createdAt: row.created_at,
  };
}

export function findUserByEmail(email: string): DbUser | undefined {
  const row = get('SELECT * FROM users WHERE lower(email) = lower(?)', [email]);
  return row ? mapUser(row) : undefined;
}
export function findUserById(id: string): DbUser | undefined {
  const row = get('SELECT * FROM users WHERE id = ?', [id]);
  return row ? mapUser(row) : undefined;
}
export function createVerifiedUser(email: string): DbUser {
  const existing = findUserByEmail(email);
  if (existing) {
    if (!existing.verifiedEmail) run('UPDATE users SET verified_email = 1, is_anonymous = 0 WHERE id = ?', [existing.id]);
    return { ...existing, verifiedEmail: true, isAnonymous: false };
  }
  const id = `usr_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const name = email.split('@')[0];
  run('INSERT INTO users (id, email, name, verified_email, is_anonymous, created_at) VALUES (?,?,?,?,?,?)', [id, email, name, 1, 0, now]);
  return { id, email, name, verifiedEmail: true, isAnonymous: false, createdAt: now };
}
export function createGuestUser(): DbUser {
  const id = `guest_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  run('INSERT INTO users (id, email, name, verified_email, is_anonymous, created_at) VALUES (?,?,?,?,?,?)', [id, null, 'Guest', 0, 1, now]);
  return { id, email: null, name: 'Guest', verifiedEmail: false, isAnonymous: true, createdAt: now };
}

const AUTH_PRUNE_INTERVAL_MS = 60 * 1000;
let lastAuthPrune = Number.NEGATIVE_INFINITY;

/** Remove expired bearer credentials so the on-disk auth tables stay bounded. */
export function pruneExpiredAuth(now = new Date()): void {
  const cutoff = now.toISOString();
  run('DELETE FROM sessions WHERE expires_at <= ?', [cutoff]);
  run('DELETE FROM otp_codes WHERE expires_at <= ?', [cutoff]);
  run('DELETE FROM magic_links WHERE expires_at <= ?', [cutoff]);
}

function maybePruneExpiredAuth(): void {
  const now = Date.now();
  if (now - lastAuthPrune < AUTH_PRUNE_INTERVAL_MS) return;
  pruneExpiredAuth(new Date(now));
  lastAuthPrune = now;
}

function isExpired(value: unknown): boolean {
  const expiresAt = new Date(String(value)).getTime();
  return !Number.isFinite(expiresAt) || expiresAt <= Date.now();
}

export function createSession(userId: string, days = 30): { token: string; expiresAt: string } {
  maybePruneExpiredAuth();
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + days * 24 * 3600 * 1000);
  run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', [sha256(token), userId, now.toISOString(), expires.toISOString()]);
  return { token, expiresAt: expires.toISOString() };
}
export function getUserBySession(token: string | undefined): DbUser | undefined {
  if (!token) return undefined;
  maybePruneExpiredAuth();
  const row = get('SELECT s.user_id, s.expires_at FROM sessions s WHERE s.token_hash = ?', [sha256(token)]);
  if (!row) return undefined;
  if (isExpired(row.expires_at)) {
    run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
    return undefined;
  }
  return findUserById(row.user_id);
}
export function deleteSession(token: string | undefined): void {
  if (!token) return;
  run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
}

// ── OTP & magic links ────────────────────────────────────────────────────────
export function countRecentOtps(email: string, windowMs = 10 * 60 * 1000): number {
  maybePruneExpiredAuth();
  const since = new Date(Date.now() - windowMs).toISOString();
  const row = get('SELECT COUNT(*) AS n FROM otp_codes WHERE lower(email) = lower(?) AND created_at > ?', [email, since]);
  return Number(row?.n ?? 0);
}
export function createOtp(email: string): { code: string; expiresAt: string } {
  maybePruneExpiredAuth();
  const code = String(randomInt(100000, 1000000));
  const now = new Date();
  const expires = new Date(now.getTime() + 10 * 60 * 1000);
  run('INSERT INTO otp_codes (id, email, code_hash, expires_at, attempts, created_at) VALUES (?,?,?,?,0,?)', [
    `otp_${randomUUID().slice(0, 10)}`,
    email,
    hmac(`${email.toLowerCase()}:${code}`),
    expires.toISOString(),
    now.toISOString(),
  ]);
  return { code, expiresAt: expires.toISOString() };
}
export function verifyOtpCode(email: string, code: string): { ok: boolean; error?: string } {
  // Look up before pruning so an expired credential retains its specific,
  // user-facing "expired" error rather than becoming "no active code".
  const row = get('SELECT * FROM otp_codes WHERE lower(email) = lower(?) AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1', [email]);
  if (!row) return { ok: false, error: 'No active code — request a new one.' };
  if (isExpired(row.expires_at)) return { ok: false, error: 'Code expired — request a new one.' };
  if (Number(row.attempts) >= 5) return { ok: false, error: 'Too many attempts — request a new code.' };
  const expected = Buffer.from(hmac(`${email.toLowerCase()}:${code.trim()}`), 'hex');
  const actual = Buffer.from(String(row.code_hash), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    return { ok: false, error: 'Incorrect code.' };
  }
  run('UPDATE otp_codes SET consumed_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
  return { ok: true };
}
export function createMagicLink(email: string): { token: string; expiresAt: string } {
  maybePruneExpiredAuth();
  const token = randomBytes(24).toString('base64url').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || randomBytes(24).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 15 * 60 * 1000);
  run('INSERT OR REPLACE INTO magic_links (token_hash, email, expires_at, created_at) VALUES (?,?,?,?)', [sha256(token), email, expires.toISOString(), now.toISOString()]);
  return { token, expiresAt: expires.toISOString() };
}
export function consumeMagicLink(token: string): { email?: string; error?: string } {
  // As with OTPs, preserve the explicit expired-link error; creation and other
  // auth operations perform the periodic expired-row cleanup.
  const row = get('SELECT * FROM magic_links WHERE token_hash = ?', [sha256(token)]);
  if (!row) return { error: 'Invalid magic link.' };
  if (row.consumed_at) return { error: 'Magic link already used.' };
  if (isExpired(row.expires_at)) return { error: 'Magic link expired.' };
  run('UPDATE magic_links SET consumed_at = ? WHERE token_hash = ?', [new Date().toISOString(), row.token_hash]);
  return { email: row.email };
}

// ── Projects & membership ────────────────────────────────────────────────────
export function ensureProjectRow(id: string, name: string, ownerId: string, createdAt?: string, updatedAt?: string): void {
  const existing = get('SELECT id FROM projects WHERE id = ?', [id]);
  const now = new Date().toISOString();
  if (!existing) {
    run('INSERT INTO projects (id, name, owner_id, created_at, updated_at) VALUES (?,?,?,?,?)', [id, name, ownerId, createdAt ?? now, updatedAt ?? now]);
  } else {
    run('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?', [name, updatedAt ?? now, id]);
  }
}
export function getProjectMeta(id: string): any {
  return get('SELECT * FROM projects WHERE id = ?', [id]);
}
export function updateProjectYState(id: string, stateBase64: string): void {
  run('UPDATE projects SET latest_yjs_state = ?, updated_at = ? WHERE id = ?', [stateBase64, new Date().toISOString(), id]);
}
export function getMemberRole(projectId: string, userId: string): 'owner' | 'editor' | 'viewer' | null {
  const row = get('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, userId]);
  return (row?.role as any) ?? null;
}
export function addProjectMember(projectId: string, userId: string, role: 'owner' | 'editor' | 'viewer'): void {
  const existing = getMemberRole(projectId, userId);
  if (existing) run('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?', [role, projectId, userId]);
  else run('INSERT INTO project_members (project_id, user_id, role, joined_at) VALUES (?,?,?,?)', [projectId, userId, role, new Date().toISOString()]);
}
export function removeProjectMember(projectId: string, userId: string): void {
  run('DELETE FROM project_members WHERE project_id = ? AND user_id = ? AND role != ?', [projectId, userId, 'owner']);
}
export function listProjectMembers(projectId: string): Array<{ userId: string; email: string | null; name: string | null; role: string; joinedAt: string }> {
  const rows = all('SELECT m.user_id, m.role, m.joined_at, u.email, u.name FROM project_members m LEFT JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.joined_at ASC', [projectId]);
  return rows.map((r: any) => ({ userId: r.user_id, email: r.email ?? null, name: r.name ?? r.email ?? 'Member', role: r.role, joinedAt: r.joined_at }));
}
export function listProjectsForUser(userId: string): any[] {
  return all(
    'SELECT p.*, m.role FROM projects p JOIN project_members m ON m.project_id = p.id WHERE m.user_id = ? ORDER BY p.updated_at DESC',
    [userId],
  );
}
export function deleteProjectRow(id: string): void {
  run('DELETE FROM project_members WHERE project_id = ?', [id]);
  run('DELETE FROM project_invites WHERE project_id = ?', [id]);
  run('DELETE FROM project_commits WHERE project_id = ?', [id]);
  run('DELETE FROM chat_messages WHERE project_id = ?', [id]);
  run('DELETE FROM projects WHERE id = ?', [id]);
}

// ── Invites ──────────────────────────────────────────────────────────────────
export function createProjectInvite(opts: { projectId: string; createdBy: string; role: 'editor' | 'viewer'; expiresInDays?: number | null; maxUses?: number | null }): { id: string; token: string; expiresAt: string | null } {
  const token = randomBytes(32).toString('base64url');
  const id = `inv_${randomUUID().slice(0, 10)}`;
  const expiresAt = opts.expiresInDays ? new Date(Date.now() + opts.expiresInDays * 24 * 3600 * 1000).toISOString() : null;
  run(
    'INSERT INTO project_invites (id, project_id, token_hash, role, expires_at, max_uses, use_count, created_by, created_at) VALUES (?,?,?,?,?,?,0,?,?)',
    [id, opts.projectId, sha256(token), opts.role, expiresAt, opts.maxUses ?? null, opts.createdBy, new Date().toISOString()],
  );
  return { id, token, expiresAt };
}
export function findInviteByToken(token: string): any {
  return get('SELECT * FROM project_invites WHERE token_hash = ?', [sha256(token)]);
}
export function inviteStatus(invite: any): { valid: boolean; error?: string } {
  if (!invite) return { valid: false, error: 'Invite link not found.' };
  if (invite.revoked_at) return { valid: false, error: 'This invite link was revoked.' };
  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) return { valid: false, error: 'This invite link has expired.' };
  if (invite.max_uses !== null && invite.max_uses !== undefined && Number(invite.use_count) >= Number(invite.max_uses)) return { valid: false, error: 'This invite link reached its usage limit.' };
  return { valid: true };
}
export function acceptProjectInvite(inviteId: string, projectId: string, userId: string, role: 'editor' | 'viewer'): void {
  addProjectMember(projectId, userId, role);
  run('UPDATE project_invites SET use_count = use_count + 1 WHERE id = ?', [inviteId]);
}
export function revokeProjectInvite(id: string): void {
  run('UPDATE project_invites SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), id]);
}
export function listProjectInvites(projectId: string): any[] {
  return all('SELECT id, project_id, role, expires_at, max_uses, use_count, revoked_at, created_at FROM project_invites WHERE project_id = ? ORDER BY created_at DESC', [projectId]);
}

// ── Commits ──────────────────────────────────────────────────────────────────
export interface DbCommit {
  id: string;
  project_id: string;
  parent_commit_id: string | null;
  author_id: string;
  author_email: string;
  message: string;
  tag: string | null;
  snapshot_json: string;
  diff_json: string;
  created_at: string;
}
export function insertCommit(c: Omit<DbCommit, 'created_at'> & { created_at?: string }): DbCommit {
  const created = c.created_at ?? new Date().toISOString();
  run(
    'INSERT INTO project_commits (id, project_id, parent_commit_id, author_id, author_email, message, tag, snapshot_json, diff_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [c.id, c.project_id, c.parent_commit_id, c.author_id, c.author_email, c.message, c.tag, c.snapshot_json, c.diff_json, created],
  );
  run('UPDATE projects SET head_commit_id = ?, updated_at = ? WHERE id = ?', [c.id, created, c.project_id]);
  return { ...c, created_at: created };
}
export function listCommits(projectId: string, limit = 60): DbCommit[] {
  return all<DbCommit>('SELECT * FROM project_commits WHERE project_id = ? ORDER BY created_at DESC LIMIT ?', [projectId, limit]);
}
export function getCommit(id: string): DbCommit | undefined {
  return get<DbCommit>('SELECT * FROM project_commits WHERE id = ?', [id]);
}
export function getHeadCommit(projectId: string): DbCommit | undefined {
  const meta = getProjectMeta(projectId);
  return meta?.head_commit_id ? getCommit(meta.head_commit_id) : undefined;
}

// ── Chat ─────────────────────────────────────────────────────────────────────
export interface DbChatMessage {
  id: string;
  project_id: string;
  user_id: string | null;
  author_email: string | null;
  author_name: string | null;
  kind: 'chat' | 'system' | 'commit';
  text: string;
  ref_json: string | null;
  created_at: string;
}
export function addChatMessage(m: Omit<DbChatMessage, 'id' | 'created_at'> & { id?: string; created_at?: string }): DbChatMessage {
  const msg: DbChatMessage = { ...m, id: m.id ?? `msg_${randomUUID().slice(0, 10)}`, created_at: m.created_at ?? new Date().toISOString() };
  run(
    'INSERT INTO chat_messages (id, project_id, user_id, author_email, author_name, kind, text, ref_json, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    [msg.id, msg.project_id, msg.user_id, msg.author_email, msg.author_name, msg.kind, msg.text, msg.ref_json, msg.created_at],
  );
  return msg;
}
export function listChatMessages(projectId: string, limit = 200): DbChatMessage[] {
  return all<DbChatMessage>('SELECT * FROM chat_messages WHERE project_id = ? ORDER BY created_at ASC LIMIT ?', [projectId, limit]);
}

