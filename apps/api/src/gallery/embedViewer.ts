// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Safe read-only embeddable viewer payload & CSP-safe <iframe> builder.
 * Strictly validates embed URLs and tokens, escapes HTML attributes, pins
 * restrictive iframe sandbox flags, strips secrets/owner emails, and prevents
 * script/XSS injection across serialized payloads and markup.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { GalleryProjectRecord, ProjectVisibility, PublicAttributionEntry } from './forks.js';
import { GalleryValidationError } from './forks.js';

export const DEFAULT_EMBED_SANDBOX_FLAGS = [
  'allow-scripts',
  'allow-same-origin',
] as const;

export const ALLOWED_EMBED_SANDBOX_FLAGS = new Set<string>([
  'allow-scripts',
  'allow-same-origin',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-downloads',
]);

export const FORBIDDEN_EMBED_SANDBOX_FLAGS = new Set<string>([
  'allow-top-navigation',
  'allow-top-navigation-by-user-activation',
  'allow-top-navigation-to-custom-protocols',
  'allow-forms',
  'allow-pointer-lock',
  'allow-modals',
]);

export const DEFAULT_EMBED_CSP_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
] as const;

const EMBED_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

const SENSITIVE_KEY_RE =
  /(?:^|[_-])(email|e[-_]?mail|secret|token|password|passwd|apikey|api[_-]?key|credential|private[_-]?key|access[_-]?key|auth|cookie|session|ssn|phone|address)(?:$|[_-])/i;

const EMAIL_IN_TEXT_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END\s+[A-Z0-9 ]*PRIVATE KEY-----/g,
];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface EmbedViewerOptions {
  /** Base origin hosting the embed viewer route (e.g. `https://app.breadbox.dev`). */
  baseUrl: string;
  /** Optional signed/opaque read-only viewer token (required for unlisted/private embeds). */
  token?: string | null;
  /** Optional pinned commit ID to render. */
  commitId?: string | null;
  /** Allow `http:` for localhost/loopback origins during local development. Defaults to true. */
  allowLocalHttp?: boolean;
  /** Additional trusted hostnames allowed for embed baseUrl (exact match). */
  allowedHosts?: readonly string[];
  /** Override sandbox flags from the safe allowlist. */
  sandboxFlags?: readonly string[];
  /** Frame dimensions in pixels (clamped to safe bounds). */
  width?: number | string;
  height?: number | string;
  theme?: 'light' | 'dark' | 'auto';
  /** Show interactive pan/zoom/inspect controls in read-only mode. */
  interactive?: boolean;
  showAttribution?: boolean;
  /** Allowed parent origins for `frame-ancestors` CSP header (empty = `'self'`). */
  frameAncestors?: readonly string[];
}

export interface RedactedEmbedOwner {
  /** Opaque owner identifier (never an email address). */
  id: string;
  /** Safe display name with any embedded email addresses stripped. */
  displayName: string;
}

export interface EmbedViewerPayload {
  schemaVersion: 1;
  mode: 'readonly';
  project: {
    id: string;
    title: string;
    description: string;
    visibility: ProjectVisibility;
    commitId: string | null;
    rootProjectId: string;
    tags: string[];
    forkCount: number;
    owner: RedactedEmbedOwner;
    attribution: PublicAttributionEntry[];
    createdAt: string;
    updatedAt: string;
  };
  /** Sanitized read-only snapshot data (secrets & emails recursively redacted). */
  snapshot: Record<string, unknown> | null;
  viewer: {
    interactive: boolean;
    theme: 'light' | 'dark' | 'auto';
    showAttribution: boolean;
  };
}

export interface EmbedSnippetResult {
  embedUrl: string;
  iframeHtml: string;
  cspHeader: string;
  sandbox: string;
  referrerPolicy: 'no-referrer';
  loading: 'lazy';
  payload: EmbedViewerPayload;
  /** Safe JSON representation escaped against `</script>` breakouts. */
  safePayloadJson: string;
}

/**
 * Escape text strictly for inclusion inside HTML elements or quoted attributes.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('`', '&#96;');
}

/**
 * Serialize JSON safely for embedding inside HTML `<script type="application/json">`
 * tags without allowing `</script>`, `<!--`, or JS line-separator breakouts.
 */
export function safeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/**
 * Validate an opaque embed token format (base64url-safe, 16..128 chars).
 */
export function validateEmbedToken(token: string): string {
  if (typeof token !== 'string') {
    throw new GalleryValidationError('Embed token must be a string');
  }
  const trimmed = token.trim();
  if (!EMBED_TOKEN_RE.test(trimmed)) {
    throw new GalleryValidationError(
      'Invalid embed token: must be 16-128 URL-safe characters [A-Za-z0-9_-]',
    );
  }
  return trimmed;
}

/**
 * Constant-time comparison between a presented embed token and its stored SHA-256 hex hash.
 */
export function verifyEmbedTokenHash(token: string, expectedSha256Hex: string): boolean {
  if (!EMBED_TOKEN_RE.test(token)) return false;
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256Hex)) return false;
  const actual = createHash('sha256').update(token).digest();
  const expected = Buffer.from(expectedSha256Hex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/**
 * Validate an embed base URL: enforces https (or http on localhost when permitted),
 * rejects credentials, query/fragment injection, javascript:/data:/vbscript: schemes,
 * and optionally checks an explicit hostname allowlist.
 */
export function validateEmbedBaseUrl(
  rawUrl: string,
  options: { allowLocalHttp?: boolean; allowedHosts?: readonly string[] } = {},
): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new GalleryValidationError('Embed baseUrl is required');
  }
  const trimmed = rawUrl.trim();
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new GalleryValidationError('Embed baseUrl contains invalid control characters');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GalleryValidationError(`Invalid embed baseUrl: "${trimmed.slice(0, 64)}"`);
  }

  const allowLocalHttp = options.allowLocalHttp ?? true;
  const isLocal = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol === 'https:') {
    // always permitted if host check passes
  } else if (parsed.protocol === 'http:' && allowLocalHttp && isLocal) {
    // allowed for local dev/testing
  } else {
    throw new GalleryValidationError(
      `Unsupported embed URL protocol "${parsed.protocol}" (https required)`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new GalleryValidationError('Embed baseUrl must not include user credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new GalleryValidationError('Embed baseUrl must not include query string or fragment');
  }

  if (options.allowedHosts && options.allowedHosts.length > 0) {
    const allowedSet = new Set(options.allowedHosts.map((h) => h.trim().toLowerCase()));
    if (!allowedSet.has(parsed.hostname.toLowerCase())) {
      throw new GalleryValidationError(
        `Embed baseUrl host "${parsed.hostname}" is not in allowedHosts`,
      );
    }
  }

  return parsed;
}

/**
 * Strip email addresses and known secret/token formats from arbitrary free text.
 */
export function redactTextSecrets(input: string): string {
  let out = input.replace(EMAIL_IN_TEXT_RE, '[redacted-email]');
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, '[redacted]');
  }
  return out;
}

/**
 * Recursively sanitize an arbitrary snapshot object before exposing it in a
 * read-only embed payload: drops sensitive keys (emails, tokens, secrets, api keys,
 * passwords, private keys) and redacts email/secret patterns in string values.
 */
export function redactEmbedSnapshot(
  value: unknown,
  maxDepth = 12,
  seen = new WeakSet<object>(),
): unknown {
  if (maxDepth <= 0) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value as number) || typeof value === 'boolean' ? value : null;
  }
  if (typeof value === 'string') {
    return redactTextSecrets(value);
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactEmbedSnapshot(item, maxDepth - 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (SENSITIVE_KEY_RE.test(key)) continue;
    const sanitized = redactEmbedSnapshot(entry, maxDepth - 1, seen);
    if (sanitized !== undefined) {
      out[key] = sanitized;
    }
  }
  return out;
}

/**
 * Validate and normalize iframe sandbox flags against a strict allowlist.
 */
export function normalizeSandboxFlags(flags?: readonly string[]): string[] {
  const input = flags && flags.length > 0 ? flags : [...DEFAULT_EMBED_SANDBOX_FLAGS];
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const raw of input) {
    const flag = raw.trim().toLowerCase();
    if (!flag) continue;
    if (FORBIDDEN_EMBED_SANDBOX_FLAGS.has(flag)) {
      throw new GalleryValidationError(`Forbidden iframe sandbox flag: "${flag}"`);
    }
    if (!ALLOWED_EMBED_SANDBOX_FLAGS.has(flag)) {
      throw new GalleryValidationError(`Unsupported iframe sandbox flag: "${flag}"`);
    }
    if (!seen.has(flag)) {
      seen.add(flag);
      normalized.push(flag);
    }
  }

  if (normalized.length === 0) {
    return [...DEFAULT_EMBED_SANDBOX_FLAGS];
  }
  return normalized;
}

function normalizeDimension(
  value: number | string | undefined,
  fallback: string,
  maxPx = 4096,
): string {
  if (value === undefined) return fallback;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 100 || value > maxPx) {
      throw new GalleryValidationError(`Invalid embed dimension: ${value}`);
    }
    return String(Math.round(value));
  }
  const trimmed = value.trim();
  if (/^\d{1,4}$/.test(trimmed)) {
    const num = Number(trimmed);
    if (num < 100 || num > maxPx) {
      throw new GalleryValidationError(`Invalid embed dimension: "${trimmed}"`);
    }
    return String(num);
  }
  if (/^(?:100|[1-9]?\d)%$/.test(trimmed)) {
    return trimmed;
  }
  throw new GalleryValidationError(`Invalid embed dimension: "${trimmed}"`);
}

function sanitizeOwnerForEmbed(project: Pick<GalleryProjectRecord, 'ownerId' | 'ownerDisplayName'>): RedactedEmbedOwner {
  // Never leak an email even if caller accidentally stored an email as ownerDisplayName or ownerId.
  const rawName = project.ownerDisplayName?.trim() || 'Community Maker';
  const safeName = redactTextSecrets(rawName);
  const safeOwnerId = EMAIL_IN_TEXT_RE.test(project.ownerId)
    ? `usr_${createHash('sha256').update(project.ownerId).digest('hex').slice(0, 12)}`
    : redactTextSecrets(project.ownerId);
  return {
    id: safeOwnerId,
    displayName: safeName,
  };
}

/**
 * Build a restrictive Content-Security-Policy header value for the embed viewer route.
 */
export function buildEmbedCspHeader(frameAncestors?: readonly string[]): string {
  const ancestors: string[] = [];
  if (frameAncestors && frameAncestors.length > 0) {
    for (const raw of frameAncestors) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed === "'self'" || trimmed === "'none'") {
        ancestors.push(trimmed);
        continue;
      }
      if (trimmed === '*') {
        throw new GalleryValidationError(
          'Wildcard "*" is not allowed in frame-ancestors; specify explicit origins',
        );
      }
      const parsed = validateEmbedBaseUrl(trimmed, { allowLocalHttp: true });
      ancestors.push(parsed.origin);
    }
  }
  const ancestorDirective =
    ancestors.length > 0 ? `frame-ancestors ${ancestors.join(' ')}` : "frame-ancestors 'self'";
  return [...DEFAULT_EMBED_CSP_DIRECTIVES, ancestorDirective].join('; ');
}

/**
 * Build the validated embed URL for a project's read-only viewer route.
 */
export function buildEmbedUrl(
  projectId: string,
  options: Pick<
    EmbedViewerOptions,
    'baseUrl' | 'token' | 'commitId' | 'allowLocalHttp' | 'allowedHosts' | 'theme' | 'interactive' | 'showAttribution'
  >,
): string {
  const safeProjectId = projectId.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(safeProjectId) || safeProjectId.includes('..')) {
    throw new GalleryValidationError(`Invalid projectId for embed URL: "${safeProjectId.slice(0, 40)}"`);
  }

  const base = validateEmbedBaseUrl(options.baseUrl, {
    allowLocalHttp: options.allowLocalHttp,
    allowedHosts: options.allowedHosts,
  });

  const basePath = base.pathname.replace(/\/+$/, '');
  const url = new URL(`${base.origin}${basePath}/embed/${encodeURIComponent(safeProjectId)}`);

  if (options.commitId !== undefined && options.commitId !== null) {
    const commitId = options.commitId.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(commitId) || commitId.includes('..')) {
      throw new GalleryValidationError(`Invalid commitId for embed URL: "${commitId.slice(0, 40)}"`);
    }
    url.searchParams.set('commit', commitId);
  }
  if (options.token !== undefined && options.token !== null) {
    url.searchParams.set('token', validateEmbedToken(options.token));
  }
  if (options.theme && options.theme !== 'auto') {
    url.searchParams.set('theme', options.theme);
  }
  if (options.interactive === false) {
    url.searchParams.set('interactive', '0');
  }
  if (options.showAttribution === false) {
    url.searchParams.set('attribution', '0');
  }

  return url.toString();
}

/**
 * Build a complete, safe read-only embed viewer payload, CSP header, validated URL,
 * and escaped `<iframe>` HTML snippet for a gallery project.
 */
export function buildEmbedViewer(
  project: GalleryProjectRecord,
  attribution: readonly PublicAttributionEntry[],
  snapshot: Record<string, unknown> | null,
  options: EmbedViewerOptions,
): EmbedSnippetResult {
  if (project.visibility === 'private' && !options.token) {
    throw new GalleryValidationError(
      'An explicit embed token is required to embed a private project',
    );
  }

  const theme: 'light' | 'dark' | 'auto' = options.theme ?? 'auto';
  if (theme !== 'light' && theme !== 'dark' && theme !== 'auto') {
    throw new GalleryValidationError(`Invalid embed theme: "${String(theme)}"`);
  }

  const interactive = options.interactive ?? true;
  const showAttribution = options.showAttribution ?? true;
  const sandboxFlags = normalizeSandboxFlags(options.sandboxFlags);
  const sandbox = sandboxFlags.join(' ');
  const width = normalizeDimension(options.width, '100%');
  const height = normalizeDimension(options.height, '480');

  const embedUrl = buildEmbedUrl(project.id, {
    baseUrl: options.baseUrl,
    token: options.token,
    commitId: options.commitId,
    allowLocalHttp: options.allowLocalHttp,
    allowedHosts: options.allowedHosts,
    theme,
    interactive,
    showAttribution,
  });

  const safeTitle = redactTextSecrets(project.title);
  const safeDescription = redactTextSecrets(project.description);
  const safeAttribution: PublicAttributionEntry[] = attribution.map((entry) => ({
    ...entry,
    title: redactTextSecrets(entry.title),
    ownerDisplayName: entry.ownerDisplayName ? redactTextSecrets(entry.ownerDisplayName) : null,
  }));

  const redactedSnapshot =
    snapshot !== null
      ? (redactEmbedSnapshot(snapshot) as Record<string, unknown>)
      : null;

  const payload: EmbedViewerPayload = {
    schemaVersion: 1,
    mode: 'readonly',
    project: {
      id: project.id,
      title: safeTitle,
      description: safeDescription,
      visibility: project.visibility,
      commitId: options.commitId ?? null,
      rootProjectId: project.rootProjectId,
      tags: project.tags.map((t) => redactTextSecrets(t)),
      forkCount: project.forkCount,
      owner: sanitizeOwnerForEmbed(project),
      attribution: safeAttribution,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    snapshot: redactedSnapshot,
    viewer: {
      interactive,
      theme,
      showAttribution,
    },
  };

  const iframeTitle = escapeHtml(`Breadbox project: ${safeTitle}`);
  const iframeSrc = escapeHtml(embedUrl);
  const iframeHtml = [
    `<iframe`,
    `src="${iframeSrc}"`,
    `title="${iframeTitle}"`,
    `width="${escapeHtml(width)}"`,
    `height="${escapeHtml(height)}"`,
    `sandbox="${escapeHtml(sandbox)}"`,
    `referrerpolicy="no-referrer"`,
    `loading="lazy"`,
    `frameborder="0"`,
    `allow="fullscreen"`,
    `></iframe>`,
  ].join(' ');

  const cspHeader = buildEmbedCspHeader(options.frameAncestors);
  const safePayloadJson = safeJsonForHtml(payload);

  return {
    embedUrl,
    iframeHtml,
    cspHeader,
    sandbox,
    referrerPolicy: 'no-referrer',
    loading: 'lazy',
    payload,
    safePayloadJson,
  };
}
