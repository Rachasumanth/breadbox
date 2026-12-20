// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Google authentication (Firebase ID tokens), anonymous guest sessions,
 * HttpOnly session cookies and server-side access gates.
 *
 * Auth policy: a Google-verified account is required ONLY for cloud project
 * save/sync (listing/creating your cloud projects) and off-laptop RL training
 * jobs. Multiplayer collaboration, invite links, team chat, commits, comments
 * and sharing are open to any session — including anonymous guests joining via
 * a direct link.
 */
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import {
  createGuestUser,
  createSession,
  createVerifiedUser,
  deleteSession,
  getProjectMeta,
  getUserBySession,
  type DbUser,
} from './db.js';
import { createRateLimiter } from './security.js';

export const SESSION_COOKIE = 'breadbox_session';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      // A malformed cookie must not turn an otherwise valid request into a 500.
      // Ignore just that cookie and continue parsing the rest of the header.
    }
  }
  return out;
}

export function sessionTokenFromRequest(req: FastifyRequest): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) return cookies[SESSION_COOKIE];
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  return undefined;
}

export function authUserFromRequest(req: FastifyRequest): DbUser | undefined {
  return getUserBySession(sessionTokenFromRequest(req));
}

function sessionCookieSecureAttribute(): string {
  return process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
}

export function setSessionCookie(reply: FastifyReply, token: string, maxAgeDays = 30): void {
  reply.header('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeDays * 24 * 3600}${sessionCookieSecureAttribute()}`);
}
export function clearSessionCookie(reply: FastifyReply): void {
  // Clearing must use the same Secure attribute as creation or browsers may
  // retain the original cookie, leaving the session active in the browser.
  reply.header('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${sessionCookieSecureAttribute()}`);
}

export function isVerified(user: DbUser | undefined): user is DbUser {
  return !!user && user.verifiedEmail === true && user.isAnonymous === false;
}

/** Fastify preHandler enforcing a verified account session (401/403 JSON). Used only for cloud project save/sync and off-laptop RL training. */
export function requireVerified(req: FastifyRequest, reply: FastifyReply): DbUser | undefined {
  const user = authUserFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'Sign in with Google to save projects to the cloud or run RL training', code: 'AUTH_REQUIRED' });
    return undefined;
  }
  if (!isVerified(user)) {
    reply.code(403).send({ error: 'Sign in with Google to save projects to the cloud and run off-laptop RL training', code: 'EMAIL_VERIFIED_REQUIRED' });
    return undefined;
  }
  return user;
}

/** Fastify preHandler enforcing any session — anonymous guest sessions are accepted. */
export function requireSession(req: FastifyRequest, reply: FastifyReply): DbUser | undefined {
  const user = authUserFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'A session is required — reload to start a guest session', code: 'AUTH_REQUIRED' });
    return undefined;
  }
  return user;
}

export function requireVerifiedHook(req: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void): void {
  const user = requireVerified(req, reply);
  if (!user) return done();
  (req as any).authUser = user;
  done();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const authLimiter = createRateLimiter({ defaultMax: 30, defaultWindowMs: RATE_LIMIT_WINDOW_MS });

function rateLimitIp(ip: string, max = 30, windowMs = RATE_LIMIT_WINDOW_MS): boolean {
  return authLimiter.allow(ip, max, windowMs);
}

// ── Google / Firebase ID token verification ──────────────────────────────────

const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;

interface FirebaseJwk {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface JwksCache {
  keys: FirebaseJwk[];
  fetchedAt: number;
}

let jwksCache: JwksCache | null = null;

async function fetchFirebaseKeys(force = false): Promise<FirebaseJwk[]> {
  const now = Date.now();
  if (!force && jwksCache && now - jwksCache.fetchedAt < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Google signing keys endpoint returned HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: FirebaseJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  if (keys.length === 0) throw new Error('Google signing keys endpoint returned no keys');
  jwksCache = { keys, fetchedAt: now };
  return keys;
}

export class AuthTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthTokenError';
  }
}

export interface GoogleIdentity {
  uid: string;
  email: string;
  name?: string;
  picture?: string;
}

/**
 * Verify a Firebase Authentication ID token issued by Google.
 * Enforces RS256 signature, audience/project, issuer, expiry, verified email,
 * and that the token came from the Google sign-in provider.
 */
export async function verifyGoogleIdToken(idToken: string, projectId: string): Promise<GoogleIdentity> {
  if (!projectId) throw new AuthTokenError('Google sign-in is not configured.');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new AuthTokenError('Invalid Google credential.');
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, any>;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new AuthTokenError('Invalid Google credential.');
  }
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new AuthTokenError('Unsupported Google credential.');
  }

  let keys = await fetchFirebaseKeys();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchFirebaseKeys(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new AuthTokenError('Google signing key not found.');

  let signatureValid = false;
  try {
    const key = createPublicKey({ key: jwk as any, format: 'jwk' });
    signatureValid = cryptoVerify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`),
      key,
      Buffer.from(sigB64, 'base64url'),
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) throw new AuthTokenError('Invalid Google credential signature.');

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const aud = payload.aud;
  const audienceMatches = typeof aud === 'string' ? aud === projectId : Array.isArray(aud) && aud.includes(projectId);
  if (!audienceMatches) throw new AuthTokenError('Google credential audience mismatch.');
  if (payload.iss !== expectedIssuer) throw new AuthTokenError('Google credential issuer mismatch.');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new AuthTokenError('Google credential subject missing.');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
    throw new AuthTokenError('Google credential expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + CLOCK_SKEW_SECONDS * 5) {
    throw new AuthTokenError('Google credential issued in the future.');
  }
  if (payload.auth_time !== undefined && (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + CLOCK_SKEW_SECONDS * 5)) {
    throw new AuthTokenError('Google credential auth time invalid.');
  }
  if (payload.firebase?.sign_in_provider !== 'google.com') {
    throw new AuthTokenError('Only Google sign-in is supported.');
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || !EMAIL_RE.test(email)) throw new AuthTokenError('Google account has no usable email address.');
  if (payload.email_verified !== true) throw new AuthTokenError('Google account email is not verified.');

  return {
    uid: payload.sub,
    email,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

function firebaseProjectId(): string {
  return process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
}

function firebaseWebConfig() {
  const projectId = firebaseProjectId();
  const apiKey = process.env.FIREBASE_API_KEY?.trim() ?? '';
  const appId = process.env.FIREBASE_APP_ID?.trim() ?? '';
  if (!projectId || !apiKey || !appId) return null;
  return {
    apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN?.trim() || `${projectId}.firebaseapp.com`,
    projectId,
    appId,
  };
}

export interface AuthHooks {
  getProject: (id: string) => ProjectDoc | undefined;
  saveProject: (id: string, doc: ProjectDoc) => void;
  ensureProjectMeta: (id: string, name: string, ownerId: string) => void;
  addProjectMember: (projectId: string, userId: string, role: 'owner' | 'editor' | 'viewer') => void;
  getMemberRole?: (projectId: string, userId: string) => 'owner' | 'editor' | 'viewer' | null;
  removeProjectMember?: (projectId: string, userId: string) => void;
}

export function registerAuthRoutes(app: FastifyInstance, hooks: AuthHooks): void {
  const devMode = process.env.NODE_ENV !== 'production';

  function parseMigration(raw: unknown): ProjectDoc | undefined | 'invalid' {
    if (raw === undefined) return undefined;
    const validation = validateProjectDoc(raw);
    if (!validation.ok || !validation.doc) return 'invalid';
    return validation.doc;
  }

  function migrationConflict(doc: ProjectDoc, userId: string): boolean {
    const existing = hooks.getProject(doc.id);
    const existingMeta = getProjectMeta(doc.id);
    return (existing !== undefined && existing.meta.ownerId !== userId) || (existingMeta !== undefined && existingMeta.owner_id !== userId);
  }

  function applyMigration(doc: ProjectDoc, userId: string): void {
    const existing = hooks.getProject(doc.id);
    if (existing) doc.meta.createdAt = existing.meta.createdAt;
    doc.meta.ownerId = userId;
    doc.meta.updatedAt = new Date().toISOString();
    hooks.saveProject(doc.id, doc);
    hooks.ensureProjectMeta(doc.id, doc.meta.name, userId);
    hooks.addProjectMember(doc.id, userId, 'owner');
  }

  const ROLE_RANK: Record<'viewer' | 'editor' | 'owner', number> = { viewer: 1, editor: 2, owner: 3 };

  /**
   * When a guest collaborator signs in while a shared project is open, carry
   * their membership role over to the verified account so they keep access.
   */
  function claimGuestMembership(req: FastifyRequest, verifiedUser: DbUser, claimProjectId: unknown): { claimedProjectId?: string; claimedRole?: 'owner' | 'editor' | 'viewer' } {
    if (typeof claimProjectId !== 'string' || !claimProjectId.trim()) return {};
    const projectId = claimProjectId.trim();
    const previous = authUserFromRequest(req);
    if (!previous || !previous.isAnonymous || previous.id === verifiedUser.id) return {};
    const guestRole = hooks.getMemberRole?.(projectId, previous.id);
    if (!guestRole) return {};
    const existingRole = hooks.getMemberRole?.(projectId, verifiedUser.id);
    const nextRole = existingRole && ROLE_RANK[existingRole] >= ROLE_RANK[guestRole] ? existingRole : guestRole;
    if (nextRole !== 'owner') hooks.addProjectMember(projectId, verifiedUser.id, nextRole);
    hooks.removeProjectMember?.(projectId, previous.id);
    return { claimedProjectId: projectId, claimedRole: nextRole };
  }

  function finishSignIn(reply: FastifyReply, user: DbUser, migration: ProjectDoc | undefined, claim: { claimedProjectId?: string; claimedRole?: 'owner' | 'editor' | 'viewer' } = {}) {
    const session = createSession(user.id, 30);
    setSessionCookie(reply, session.token, 30);
    return { user, migratedProjectId: migration?.id, expiresAt: session.expiresAt, ...claim };
  }

  app.get('/api/auth/me', async (req) => {
    const user = authUserFromRequest(req);
    return { user: user ?? null };
  });

  /** Public Firebase web config so the SPA can start Google sign-in without a rebuild. */
  app.get('/api/auth/config', async () => ({
    provider: 'google',
    firebase: firebaseWebConfig(),
    devLogin: devMode,
  }));

  app.post('/api/auth/guest', async (req, reply) => {
    if (!rateLimitIp(`guest:${req.ip}`)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    const user = createGuestUser();
    const session = createSession(user.id, 7);
    setSessionCookie(reply, session.token, 7);
    return { user };
  });

  app.post('/api/auth/google', async (req, reply) => {
    if (!rateLimitIp(`google:${req.ip}`)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    const projectId = firebaseProjectId();
    if (!projectId) {
      return reply.code(503).send({ error: 'Google sign-in is not configured on this server.', code: 'GOOGLE_AUTH_NOT_CONFIGURED' });
    }
    const body = (req.body ?? {}) as { idToken?: unknown; migrateProject?: unknown; claimProjectId?: unknown };
    if (typeof body.idToken !== 'string' || body.idToken.trim().length < 20) {
      return reply.code(400).send({ error: 'Missing Google sign-in credential.' });
    }

    let identity: GoogleIdentity;
    try {
      identity = await verifyGoogleIdToken(body.idToken.trim(), projectId);
    } catch (e) {
      if (e instanceof AuthTokenError) {
        return reply.code(401).send({ error: e.message, code: 'GOOGLE_AUTH_INVALID' });
      }
      return reply.code(503).send({ error: 'Could not verify Google sign-in right now. Please try again.', code: 'GOOGLE_AUTH_UNAVAILABLE' });
    }

    const migration = parseMigration(body.migrateProject);
    if (migration === 'invalid') return reply.code(422).send({ error: 'Invalid project document' });

    const user = createVerifiedUser(identity.email, identity.name);
    if (migration) {
      if (migrationConflict(migration, user.id)) {
        return reply.code(403).send({ error: 'Cannot migrate a project owned by another user.', code: 'PROJECT_OWNERSHIP_CONFLICT' });
      }
      applyMigration(migration, user.id);
    }
    const claim = claimGuestMembership(req, user, body.claimProjectId);
    return finishSignIn(reply, user, migration, claim);
  });

  // Local/CI-only deterministic sign-in so Playwright suites do not need a real
  // Google account. Never registered when NODE_ENV=production.
  if (devMode) {
    app.post('/api/auth/dev-login', async (req, reply) => {
      const body = (req.body ?? {}) as { email?: string; name?: string; migrateProject?: unknown; claimProjectId?: unknown };
      const email = (body.email ?? '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
      const migration = parseMigration(body.migrateProject);
      if (migration === 'invalid') return reply.code(422).send({ error: 'Invalid project document' });
      const user = createVerifiedUser(email, body.name);
      if (migration) {
        if (migrationConflict(migration, user.id)) {
          return reply.code(403).send({ error: 'Cannot migrate a project owned by another user.', code: 'PROJECT_OWNERSHIP_CONFLICT' });
        }
        applyMigration(migration, user.id);
      }
      const claim = claimGuestMembership(req, user, body.claimProjectId);
      return finishSignIn(reply, user, migration, claim);
    });
  }

  app.post('/api/auth/logout', async (req, reply) => {
    deleteSession(sessionTokenFromRequest(req));
    clearSessionCookie(reply);
    return { ok: true };
  });
}

export function authUser(req: FastifyRequest): DbUser | undefined {
  return (req as any).authUser ?? authUserFromRequest(req);
}
