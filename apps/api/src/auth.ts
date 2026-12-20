// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Email-only authentication (6-digit OTP + optional magic link), anonymous guest
 * sessions, HttpOnly session cookies and server-side access gates.
 *
 * Auth policy: a verified email is required ONLY for cloud project save/sync
 * (listing/creating your cloud projects) and off-laptop RL training jobs.
 * Multiplayer collaboration, invite links, team chat, commits, comments and
 * sharing are open to any session — including anonymous guests joining via a
 * direct link. Zero third-party OAuth.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import {
  consumeMagicLink,
  countRecentOtps,
  createGuestUser,
  createMagicLink,
  createOtp,
  createSession,
  createVerifiedUser,
  deleteSession,
  getProjectMeta,
  getUserBySession,
  verifyOtpCode,
  type DbUser,
} from './db.js';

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

/** Fastify preHandler enforcing a verified email session (401/403 JSON). Used only for cloud project save/sync and off-laptop RL training. */
export function requireVerified(req: FastifyRequest, reply: FastifyReply): DbUser | undefined {
  const user = authUserFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'Sign in with your email to save projects to the cloud or run RL training', code: 'AUTH_REQUIRED' });
    return undefined;
  }
  if (!isVerified(user)) {
    reply.code(403).send({ error: 'Verify your email to save projects to the cloud and run off-laptop RL training', code: 'EMAIL_VERIFIED_REQUIRED' });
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
const RATE_LIMIT_PRUNE_MS = 60 * 1000;
const ipHits = new Map<string, number[]>();
let lastRateLimitPrune = Number.NEGATIVE_INFINITY;

function pruneRateLimitHits(now: number): void {
  if (now - lastRateLimitPrune < RATE_LIMIT_PRUNE_MS && ipHits.size < 1000) return;
  for (const [key, hits] of ipHits) {
    const active = hits.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (active.length > 0) ipHits.set(key, active);
    else ipHits.delete(key);
  }
  lastRateLimitPrune = now;
}

function rateLimitIp(ip: string, max = 30, windowMs = RATE_LIMIT_WINDOW_MS): boolean {
  const now = Date.now();
  pruneRateLimitHits(now);
  const arr = (ipHits.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    // Store the filtered list even when rejecting so expired entries do not
    // linger indefinitely for a frequently blocked client.
    ipHits.set(ip, arr);
    return false;
  }
  arr.push(now);
  ipHits.set(ip, arr);
  return true;
}

function safeLocalRedirect(value: unknown): string {
  if (typeof value !== 'string') return '/';
  // A leading // (or /\ for browser URL parsers) is protocol-relative, not a
  // local path. Control characters are rejected for the same reason.
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || /[\u0000-\u001f\u007f]/.test(value)) return '/';
  return value;
}

function hasMailer(): boolean {
  return !!(process.env.RESEND_API_KEY || process.env.SMTP_HOST);
}

async function sendMail(to: string, subject: string, text: string): Promise<{ sent: boolean; error?: string }> {
  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: process.env.AUTH_EMAIL_FROM ?? 'Breadbox <onboarding@resend.dev>', to: [to], subject, text }),
      });
      if (res.ok) return { sent: true };
      return { sent: false, error: `Resend HTTP ${res.status}` };
    } catch (e) {
      return { sent: false, error: (e as Error).message };
    }
  }
  if (process.env.SMTP_HOST) {
    try {
      const nodemailer: any = await import('nodemailer');
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
      await transport.sendMail({ from: process.env.AUTH_EMAIL_FROM ?? process.env.SMTP_USER ?? 'no-reply@breadbox.local', to, subject, text });
      return { sent: true };
    } catch (e) {
      return { sent: false, error: (e as Error).message };
    }
  }
  return { sent: false, error: 'no mailer configured' };
}

export interface AuthHooks {
  getProject: (id: string) => ProjectDoc | undefined;
  saveProject: (id: string, doc: ProjectDoc) => void;
  ensureProjectMeta: (id: string, name: string, ownerId: string) => void;
  addProjectMember: (projectId: string, userId: string, role: 'owner' | 'editor' | 'viewer') => void;
}

export function registerAuthRoutes(app: FastifyInstance, hooks: AuthHooks): void {
  const devMode = process.env.NODE_ENV !== 'production';
  const devLogOtp = process.env.AUTH_DEV_LOG_OTP !== 'false';

  app.get('/api/auth/me', async (req) => {
    const user = authUserFromRequest(req);
    return { user: user ?? null };
  });

  app.post('/api/auth/guest', async (req, reply) => {
    if (!rateLimitIp(`guest:${req.ip}`)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    const user = createGuestUser();
    const session = createSession(user.id, 7);
    setSessionCookie(reply, session.token, 7);
    return { user };
  });

  app.post('/api/auth/request-otp', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (!rateLimitIp(req.ip)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    if (countRecentOtps(email) >= 5) return reply.code(429).send({ error: 'Too many codes requested — wait 10 minutes before requesting another.' });
    const { code, expiresAt } = createOtp(email);
    const mail = await sendMail(email, 'Your Breadbox sign-in code', `Your Breadbox verification code is ${code}.\n\nIt expires in 10 minutes. If you did not request this, you can ignore this email.`);
    const showDev = devMode && devLogOtp && !hasMailer();
    if (devMode && devLogOtp) console.log(`[auth] OTP for ${email}: ${code}`);
    return {
      ok: true,
      expiresAt,
      delivered: mail.sent,
      ...(showDev ? { devCode: code, devBanner: 'DEV MODE: email delivery is not configured — the 6-digit code is shown here and logged on the server.' } : {}),
      ...(mail.error && !showDev ? { warning: `Email delivery failed: ${mail.error}` } : {}),
    };
  });

  app.post('/api/auth/verify-otp', async (req, reply) => {
    if (!rateLimitIp(`verify-otp:${req.ip}`)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    const body = (req.body ?? {}) as { email?: string; code?: string; migrateProject?: unknown };
    const email = (body.email ?? '').trim().toLowerCase();
    const code = (body.code ?? '').trim();
    if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (!/^\d{6}$/.test(code)) return reply.code(400).send({ error: 'Enter the 6-digit code from your email.' });

    let migration: ProjectDoc | undefined;
    if (body.migrateProject !== undefined) {
      const validation = validateProjectDoc(body.migrateProject);
      if (!validation.ok || !validation.doc) return reply.code(422).send({ error: 'Invalid project document', issues: validation.issues });
      migration = validation.doc;
    }

    const check = verifyOtpCode(email, code);
    if (!check.ok) return reply.code(400).send({ error: check.error ?? 'Invalid code.' });
    const user = createVerifiedUser(email);

    if (migration) {
      const existing = hooks.getProject(migration.id);
      const existingMeta = getProjectMeta(migration.id);
      const docOwnedByAnotherUser = existing !== undefined && existing.meta.ownerId !== user.id;
      const metaOwnedByAnotherUser = existingMeta !== undefined && existingMeta.owner_id !== user.id;
      if (docOwnedByAnotherUser || metaOwnedByAnotherUser) {
        return reply.code(403).send({ error: 'Cannot migrate a project owned by another user.', code: 'PROJECT_OWNERSHIP_CONFLICT' });
      }
    }

    if (migration) {
      migration.meta.ownerId = user.id;
      migration.meta.updatedAt = new Date().toISOString();
      hooks.saveProject(migration.id, migration);
      hooks.ensureProjectMeta(migration.id, migration.meta.name, user.id);
      hooks.addProjectMember(migration.id, user.id, 'owner');
    }
    const session = createSession(user.id, 30);
    setSessionCookie(reply, session.token, 30);
    return { user, migratedProjectId: migration?.id, expiresAt: session.expiresAt };
  });

  app.post('/api/auth/magic-link', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; redirect?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (!rateLimitIp(req.ip)) return reply.code(429).send({ error: 'Too many requests — try again in a few minutes.' });
    if (countRecentOtps(email) >= 5) return reply.code(429).send({ error: 'Too many requests — wait 10 minutes.' });
    const { token, expiresAt } = createMagicLink(email);
    const redirect = safeLocalRedirect(body.redirect);
    const link = `${process.env.PUBLIC_ORIGIN ?? 'http://localhost:5173'}/api/auth/magic?token=${encodeURIComponent(token)}&redirect=${encodeURIComponent(redirect)}`;
    const mail = await sendMail(email, 'Your Breadbox magic sign-in link', `Sign in to Breadbox: ${link}\n\nThis link expires in 15 minutes and can be used once.`);
    const showDev = devMode && devLogOtp && !hasMailer();
    if (devMode && devLogOtp) console.log(`[auth] Magic link for ${email}: ${link}`);
    return { ok: true, expiresAt, delivered: mail.sent, ...(showDev ? { devLink: link, devBanner: 'DEV MODE: magic link shown here because email delivery is not configured.' } : {}) };
  });

  app.get('/api/auth/magic', async (req, reply) => {
    const q = req.query as { token?: string; redirect?: string };
    if (!q.token) return reply.code(400).send({ error: 'Missing token' });
    const result = consumeMagicLink(q.token);
    if (!result.email) return reply.code(400).send({ error: result.error ?? 'Invalid magic link' });
    const user = createVerifiedUser(result.email);
    const session = createSession(user.id, 30);
    setSessionCookie(reply, session.token, 30);
    const target = safeLocalRedirect(q.redirect);
    return reply.redirect(target);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    deleteSession(sessionTokenFromRequest(req));
    clearSessionCookie(reply);
    return { ok: true };
  });
}

export function authUser(req: FastifyRequest): DbUser | undefined {
  return (req as any).authUser ?? authUserFromRequest(req);
}
