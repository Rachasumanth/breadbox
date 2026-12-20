import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import Fastify, { type FastifyReply } from 'fastify';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  AuthTokenError,
  clearSessionCookie,
  parseCookies,
  registerAuthRoutes,
  setSessionCookie,
  verifyGoogleIdToken,
} from './auth.js';
import {
  addProjectMember,
  createGuestUser,
  createSession,
  deleteProjectRow,
  ensureProjectRow,
  flushDb,
  get,
  getMemberRole,
  pruneExpiredAuth,
  removeProjectMember,
  run,
  sha256,
} from './db.js';

const EMAIL_PREFIX = 'w13-auth-';
const apps: Array<ReturnType<typeof Fastify>> = [];
const projectIds = new Set<string>();
const guestIds = new Set<string>();
let nextIp = 1;

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'breadbox-test-key';
const TEST_PROJECT = 'breadbox-sumanth';
const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;

function stubGoogleJwks() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: TEST_KID, alg: 'RS256', use: 'sig' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

function validGooglePayload(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    aud: TEST_PROJECT,
    iss: `https://securetoken.google.com/${TEST_PROJECT}`,
    sub: 'google-uid-123',
    email: `${EMAIL_PREFIX}${randomUUID()}@example.com`,
    email_verified: true,
    name: 'Google User',
    iat: now - 10,
    auth_time: now - 10,
    exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
}

function signGoogleToken(payload: Record<string, unknown>, opts: { alg?: string; kid?: string } = {}): string {
  const header = { alg: opts.alg ?? 'RS256', kid: opts.kid ?? TEST_KID, typ: 'JWT' };
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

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
    getMemberRole: (projectId, userId) => getMemberRole(projectId, userId),
    removeProjectMember: (projectId, userId) => removeProjectMember(projectId, userId),
  });
  return { app, projects, saveProject, ensureProjectMeta, addProjectMember };
}

function remoteAddress(): string {
  return `198.51.100.${nextIp++}`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(apps.splice(0).map((app) => app.close()));
  run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)', [`${EMAIL_PREFIX}%`]);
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

  it('exposes the Google sign-in provider config', async () => {
    const { app } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    vi.stubEnv('FIREBASE_API_KEY', 'test-api-key');
    vi.stubEnv('FIREBASE_APP_ID', '1:123:web:abc');
    const response = await app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      provider: 'google',
      firebase: {
        apiKey: 'test-api-key',
        authDomain: `${TEST_PROJECT}.firebaseapp.com`,
        projectId: TEST_PROJECT,
        appId: '1:123:web:abc',
      },
      devLogin: true,
    });
  });

  it('reports Google sign-in as unavailable when Firebase env is missing', async () => {
    const { app } = authApp();
    const response = await app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ provider: 'google', firebase: null, devLogin: true });
  });
});

describe('Google ID token verification', () => {
  it('accepts a valid Google-provider Firebase token', async () => {
    stubGoogleJwks();
    const payload = validGooglePayload();
    const identity = await verifyGoogleIdToken(signGoogleToken(payload), TEST_PROJECT);
    expect(identity).toEqual({
      uid: payload.sub,
      email: payload.email,
      name: 'Google User',
      picture: undefined,
    });
  });

  it('rejects wrong audience, issuer, expiry, unverified email and non-Google providers', async () => {
    stubGoogleJwks();
    const now = Math.floor(Date.now() / 1000);
    const cases: Array<Record<string, unknown>> = [
      validGooglePayload({ aud: 'another-project' }),
      validGooglePayload({ iss: 'https://securetoken.google.com/another-project' }),
      validGooglePayload({ exp: now - 3600 }),
      validGooglePayload({ email_verified: false }),
      validGooglePayload({ firebase: { sign_in_provider: 'password' } }),
      validGooglePayload({ sub: '' }),
    ];
    for (const payload of cases) {
      await expect(verifyGoogleIdToken(signGoogleToken(payload), TEST_PROJECT)).rejects.toBeInstanceOf(AuthTokenError);
    }
  });

  it('rejects tampered signatures and malformed tokens', async () => {
    stubGoogleJwks();
    const token = signGoogleToken(validGooglePayload());
    const [h, p] = token.split('.');
    await expect(verifyGoogleIdToken(`${h}.${p}.AAAA`, TEST_PROJECT)).rejects.toBeInstanceOf(AuthTokenError);
    await expect(verifyGoogleIdToken('not-a-jwt', TEST_PROJECT)).rejects.toBeInstanceOf(AuthTokenError);
  });
});

describe('Google sign-in route and project migration', () => {
  it('returns 503 when Firebase is not configured', async () => {
    const { app } = authApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: 'x'.repeat(40) },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('GOOGLE_AUTH_NOT_CONFIGURED');
  });

  it('rejects missing or invalid Google credentials', async () => {
    const { app } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    const missing = await app.inject({ method: 'POST', url: '/api/auth/google', remoteAddress: remoteAddress(), payload: {} });
    expect(missing.statusCode).toBe(400);
    stubGoogleJwks();
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: signGoogleToken(validGooglePayload({ aud: 'wrong' })) },
    });
    expect(invalid.statusCode).toBe(401);
    expect(invalid.json().code).toBe('GOOGLE_AUTH_INVALID');
  });

  it('creates a verified user, sets a session cookie and migrates a guest project', async () => {
    const { app, projects, ensureProjectMeta, addProjectMember } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    stubGoogleJwks();
    const doc = testProject();
    const payload = validGooglePayload();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: signGoogleToken(payload), migrateProject: doc },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user.email).toBe(payload.email);
    expect(body.user.name).toBe('Google User');
    expect(body.user.verifiedEmail).toBe(true);
    expect(body.migratedProjectId).toBe(doc.id);
    expect(projects.get(doc.id)?.meta.ownerId).toBe(body.user.id);
    expect(ensureProjectMeta).toHaveBeenCalledWith(doc.id, doc.meta.name, body.user.id);
    expect(addProjectMember).toHaveBeenCalledWith(doc.id, body.user.id, 'owner');
    expect(String(response.headers['set-cookie'])).toContain('breadbox_session=');
  });

  it('rejects an invalid migration document', async () => {
    const { app, saveProject } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    stubGoogleJwks();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: signGoogleToken(validGooglePayload()), migrateProject: { id: 'incomplete' } },
    });
    expect(response.statusCode).toBe(422);
    expect(saveProject).not.toHaveBeenCalled();
  });

  it('refuses to claim a stored project owned by another user', async () => {
    const { app, projects, saveProject, addProjectMember } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    stubGoogleJwks();
    const existing = testProject('usr_another_user');
    projects.set(existing.id, existing);
    const incoming = structuredClone(existing);
    incoming.meta.name = 'Takeover attempt';
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: signGoogleToken(validGooglePayload()), migrateProject: incoming },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe('PROJECT_OWNERSHIP_CONFLICT');
    expect(saveProject).not.toHaveBeenCalled();
    expect(addProjectMember).not.toHaveBeenCalled();
    expect(projects.get(existing.id)?.meta.name).toBe(existing.meta.name);
  });

  it('transfers a guest collaborator membership role to the verified account on sign-in', async () => {
    const { app, projects, addProjectMember: addMemberMock } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    stubGoogleJwks();
    const doc = testProject('usr_owner');
    projects.set(doc.id, doc);
    const guest = createGuestUser();
    guestIds.add(guest.id);
    const guestSession = createSession(guest.id);
    addProjectMember(doc.id, guest.id, 'editor');
    const payload = validGooglePayload();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      headers: { cookie: `breadbox_session=${encodeURIComponent(guestSession.token)}` },
      payload: { idToken: signGoogleToken(payload), claimProjectId: doc.id },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.claimedProjectId).toBe(doc.id);
    expect(body.claimedRole).toBe('editor');
    expect(addMemberMock).toHaveBeenCalledWith(doc.id, body.user.id, 'editor');
    expect(getMemberRole(doc.id, guest.id)).toBeNull();
  });

  it('also refuses a project ownership conflict present only in database metadata', async () => {
    const { app, saveProject } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    stubGoogleJwks();
    const doc = testProject();
    ensureProjectRow(doc.id, doc.meta.name, 'usr_another_user');
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/google',
      remoteAddress: remoteAddress(),
      payload: { idToken: signGoogleToken(validGooglePayload()), migrateProject: doc },
    });
    expect(response.statusCode).toBe(403);
    expect(saveProject).not.toHaveBeenCalled();
  });
});

describe('dev login, sessions and rate limits', () => {
  it('allows dev login only outside production and migrates guest projects', async () => {
    const { app, projects } = authApp();
    const doc = testProject();
    const email = testEmail();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      remoteAddress: remoteAddress(),
      payload: { email, name: 'Dev User', migrateProject: doc },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user.email).toBe(email);
    expect(body.user.name).toBe('Dev User');
    expect(body.user.verifiedEmail).toBe(true);
    expect(body.migratedProjectId).toBe(doc.id);
    expect(projects.get(doc.id)?.meta.ownerId).toBe(body.user.id);
  });

  it('does not register dev login in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { app } = authApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      remoteAddress: remoteAddress(),
      payload: { email: testEmail() },
    });
    expect(response.statusCode).toBe(404);
  });

  it('prunes expired sessions', () => {
    const user = createGuestUser();
    guestIds.add(user.id);
    const session = createSession(user.id);
    const past = new Date(Date.now() - 1000).toISOString();
    run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [past, sha256(session.token)]);
    pruneExpiredAuth();
    expect(get('SELECT token_hash FROM sessions WHERE token_hash = ?', [sha256(session.token)])).toBeUndefined();
  });

  it('rate-limits Google sign-in by IP', async () => {
    const { app } = authApp();
    vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT);
    const ip = remoteAddress();
    let lastStatus = 0;
    for (let i = 0; i < 31; i++) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/google', remoteAddress: ip, payload: {} });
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
});
