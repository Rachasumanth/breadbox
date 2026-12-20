// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const OTA_MANIFEST_VERSION = '1.0' as const;
export const DEFAULT_MAX_ARTIFACT_BYTES = 4 * 1024 * 1024; // 4 MiB
export const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024; // 8 MiB
export const DEFAULT_MIN_BATTERY_PCT = 25;
export const DEFAULT_FLASH_HEADROOM_RATIO = 0.1;

const MAX_PATH_LENGTH = 240;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const BOARD_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const PATH_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export type OtaBundleErrorCode =
  | 'INVALID_VERSION'
  | 'INVALID_BOARD'
  | 'INVALID_PATH'
  | 'DUPLICATE_PATH'
  | 'EMPTY_BUNDLE'
  | 'EMPTY_PAYLOAD'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_LIMIT'
  | 'INVALID_ROLLBACK'
  | 'INVALID_REQUIREMENTS'
  | 'FLASH_OVERFLOW'
  | 'INVALID_SECRET'
  | 'INVALID_METADATA'
  | 'INVALID_TIMESTAMP';

export class OtaBundleError extends Error {
  readonly code: OtaBundleErrorCode;
  constructor(code: OtaBundleErrorCode, message: string) {
    super(message);
    this.name = 'OtaBundleError';
    this.code = code;
  }
}

export interface ParsedSemver {
  raw: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  build: string[];
}

export interface OtaArtifactInput {
  path: string;
  data: Uint8Array | Buffer | string;
  contentType?: string;
}

export interface OtaArtifactEntry {
  path: string;
  sizeBytes: number;
  sha256: string;
  contentType?: string;
}

export interface OtaRollbackPointer {
  version: string;
  manifestSha256?: string;
  artifactPath?: string;
}

export interface OtaRequirements {
  minBatteryPct: number;
  minFlashBytes: number;
  headroomBytes: number;
  boardFlashBytes?: number;
}

export interface OtaSignature {
  algorithm: 'hmac-sha256';
  keyId?: string;
  value: string;
}

export interface OtaManifest {
  schemaVersion: typeof OTA_MANIFEST_VERSION;
  board: string;
  version: string;
  framework?: string;
  createdAt?: string;
  rollback?: OtaRollbackPointer;
  requirements: OtaRequirements;
  totalBytes: number;
  artifacts: OtaArtifactEntry[];
  metadata?: Record<string, string | number | boolean>;
  manifestSha256: string;
  signature?: OtaSignature;
}

export interface OtaBundle {
  manifest: OtaManifest;
  /** Base64-encoded artifact payloads keyed by sanitized manifest path. */
  payloads: Record<string, string>;
}

export interface BuildOtaBundleInput {
  version: string;
  board: string;
  artifacts: OtaArtifactInput[];
  framework?: string;
  createdAt?: string;
  rollback?: OtaRollbackPointer;
  minBatteryPct?: number;
  /** Explicit extra flash headroom in bytes. Overrides `flashHeadroomRatio` when set. */
  flashHeadroomBytes?: number;
  /** Fraction of total payload bytes reserved as flash headroom (default 0.10). */
  flashHeadroomRatio?: number;
  /** Optional target board flash capacity in bytes; fails if payload + headroom exceeds it. */
  boardFlashBytes?: number;
  maxArtifactBytes?: number;
  maxTotalBytes?: number;
  metadata?: Record<string, string | number | boolean>;
  /** Optional HMAC-SHA256 signing secret. */
  signingSecret?: string | Buffer;
  keyId?: string;
}

export interface VerifyOtaBundleOptions {
  expectedBoard?: string;
  currentVersion?: string;
  allowDowngrade?: boolean;
  allowSameVersion?: boolean;
  requireSignature?: boolean;
  batteryPct?: number;
  availableFlashBytes?: number;
}

export type OtaVerificationCode =
  | 'INVALID_BUNDLE'
  | 'INVALID_MANIFEST_SCHEMA'
  | 'INVALID_VERSION'
  | 'INVALID_BOARD'
  | 'INVALID_PATH'
  | 'DUPLICATE_PATH'
  | 'UNSORTED_ARTIFACTS'
  | 'EMPTY_BUNDLE'
  | 'TOTAL_BYTES_MISMATCH'
  | 'MISSING_PAYLOAD'
  | 'EXTRA_PAYLOAD'
  | 'INVALID_BASE64'
  | 'EMPTY_PAYLOAD'
  | 'SIZE_MISMATCH'
  | 'HASH_MISMATCH'
  | 'MANIFEST_DIGEST_MISMATCH'
  | 'MISSING_SIGNATURE'
  | 'MISSING_SECRET'
  | 'INVALID_SIGNATURE_FORMAT'
  | 'SIGNATURE_MISMATCH'
  | 'BOARD_MISMATCH'
  | 'DOWNGRADE_REJECTED'
  | 'SAME_VERSION_REJECTED'
  | 'INVALID_ROLLBACK'
  | 'LOW_BATTERY'
  | 'INSUFFICIENT_FLASH';

export interface OtaVerificationIssue {
  code: OtaVerificationCode;
  message: string;
  path?: string;
}

export interface OtaVerificationResult {
  ok: boolean;
  errors: OtaVerificationIssue[];
  manifestSha256?: string;
  signatureValid?: boolean;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic JSON serializer that sorts object keys lexicographically by UTF-16 code unit
 * and omits `undefined` object properties.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new OtaBundleError('INVALID_METADATA', `Non-finite number in canonical JSON: ${String(value)}`);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort(compareStrings);
    const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
    return `{${parts.join(',')}}`;
  }
  throw new OtaBundleError('INVALID_METADATA', `Unsupported value type in canonical JSON: ${typeof value}`);
}

export function sha256Hex(data: Uint8Array | Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256Hex(data: string, secret: string | Buffer): string {
  return createHmac('sha256', secret).update(data, 'utf8').digest('hex');
}

function normalizeSecret(secret: string | Buffer): Buffer {
  const buf = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : Buffer.from(secret);
  if (buf.length === 0) {
    throw new OtaBundleError('INVALID_SECRET', 'Signing secret must not be empty');
  }
  return buf;
}

export function parseSemver(version: string): ParsedSemver | null {
  if (typeof version !== 'string') return null;
  const match = SEMVER_RE.exec(version);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4] ? match[4].split('.') : [];
  const build = match[5] ? match[5].split('.') : [];
  return { raw: version, major, minor, patch, prerelease, build };
}

/**
 * Compare two SemVer 2.0.0 strings.
 * Returns -1 if `a < b`, 0 if equal precedence, 1 if `a > b`.
 * Throws `OtaBundleError('INVALID_VERSION')` on malformed versions.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  if (!pa) throw new OtaBundleError('INVALID_VERSION', `Invalid semantic version: "${String(a)}"`);
  const pb = parseSemver(b);
  if (!pb) throw new OtaBundleError('INVALID_VERSION', `Invalid semantic version: "${String(b)}"`);

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.min(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) {
      const va = BigInt(ia);
      const vb = BigInt(ib);
      return va < vb ? -1 : 1;
    }
    if (na !== nb) return na ? -1 : 1;
    return ia < ib ? -1 : 1;
  }
  if (pa.prerelease.length === pb.prerelease.length) return 0;
  return pa.prerelease.length < pb.prerelease.length ? -1 : 1;
}

/**
 * Strictly validate and return a safe POSIX-style relative OTA artifact path.
 * Rejects empty strings, whitespace, control characters, backslashes, absolute paths,
 * drive prefixes, percent-encoded traversal sequences, `.`/`..` segments, and unsafe chars.
 */
export function sanitizeOtaPath(raw: string): string {
  if (typeof raw !== 'string') {
    throw new OtaBundleError('INVALID_PATH', 'Artifact path must be a string');
  }
  if (raw.length === 0 || raw.length > MAX_PATH_LENGTH) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path length must be 1..${MAX_PATH_LENGTH}`);
  }
  if (raw !== raw.trim()) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path must not have leading or trailing whitespace: "${raw}"`);
  }
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new OtaBundleError('INVALID_PATH', 'Artifact path contains control characters');
    }
  }
  if (raw.includes('\\')) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path must not contain backslashes: "${raw}"`);
  }
  if (ENCODED_TRAVERSAL_RE.test(raw)) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path contains forbidden percent-encoding: "${raw}"`);
  }
  if (raw.startsWith('/')) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path must be relative: "${raw}"`);
  }
  if (/^[A-Za-z]:/.test(raw)) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path must not include a drive prefix: "${raw}"`);
  }
  if (raw.endsWith('/')) {
    throw new OtaBundleError('INVALID_PATH', `Artifact path must not end with '/': "${raw}"`);
  }
  const segments = raw.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new OtaBundleError('INVALID_PATH', `Artifact path contains disallowed segment: "${raw}"`);
    }
    if (!PATH_SEGMENT_RE.test(seg)) {
      throw new OtaBundleError('INVALID_PATH', `Artifact path segment "${seg}" contains unsafe characters`);
    }
  }
  return segments.join('/');
}

function normalizeBoardId(board: string): string {
  if (typeof board !== 'string') {
    throw new OtaBundleError('INVALID_BOARD', 'Target board must be a string');
  }
  const trimmed = board.trim().toLowerCase();
  if (!BOARD_ID_RE.test(trimmed)) {
    throw new OtaBundleError('INVALID_BOARD', `Invalid target board identifier: "${board}"`);
  }
  return trimmed;
}

function toBytes(data: Uint8Array | Buffer | string): Buffer {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new OtaBundleError('EMPTY_PAYLOAD', 'Artifact payload must be a Buffer, Uint8Array, or string');
}

function computeManifestDigest(manifest: Omit<OtaManifest, 'manifestSha256' | 'signature'>): string {
  return sha256Hex(canonicalJson(manifest));
}

function computeSignatureDigest(
  manifestWithoutSig: Omit<OtaManifest, 'signature'>,
  secret: string | Buffer,
): string {
  return hmacSha256Hex(canonicalJson(manifestWithoutSig), secret);
}

function safeEqualHex(actualHex: string, expectedHex: string): boolean {
  if (!SHA256_HEX_RE.test(actualHex) || !SHA256_HEX_RE.test(expectedHex)) return false;
  const a = Buffer.from(actualHex.toLowerCase(), 'hex');
  const b = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (a.length !== b.length || a.length !== 32) return false;
  return timingSafeEqual(a, b);
}

function validateRollbackPointer(rollback: OtaRollbackPointer, currentVersion: string): OtaRollbackPointer {
  const rbVersion = parseSemver(rollback.version);
  if (!rbVersion) {
    throw new OtaBundleError('INVALID_ROLLBACK', `Invalid rollback version: "${String(rollback.version)}"`);
  }
  if (compareSemver(rollback.version, currentVersion) >= 0) {
    throw new OtaBundleError(
      'INVALID_ROLLBACK',
      `Rollback version (${rollback.version}) must be strictly older than bundle version (${currentVersion})`,
    );
  }
  const normalized: OtaRollbackPointer = { version: rollback.version };
  if (rollback.manifestSha256 !== undefined) {
    if (typeof rollback.manifestSha256 !== 'string' || !SHA256_HEX_RE.test(rollback.manifestSha256)) {
      throw new OtaBundleError('INVALID_ROLLBACK', 'Rollback manifestSha256 must be a 64-character hex string');
    }
    normalized.manifestSha256 = rollback.manifestSha256.toLowerCase();
  }
  if (rollback.artifactPath !== undefined) {
    normalized.artifactPath = sanitizeOtaPath(rollback.artifactPath);
  }
  return normalized;
}

/**
 * Build a deterministic, integrity-verified OTA firmware bundle with SHA-256 checksums,
 * optional HMAC-SHA256 signature, rollback pointer, and battery/flash headroom metadata.
 */
export function buildOtaBundle(input: BuildOtaBundleInput): OtaBundle {
  if (!parseSemver(input.version)) {
    throw new OtaBundleError('INVALID_VERSION', `Invalid semantic version: "${String(input.version)}"`);
  }
  const board = normalizeBoardId(input.board);

  const maxArtifactBytes = input.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES;
  const maxTotalBytes = input.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  if (!Number.isSafeInteger(maxArtifactBytes) || maxArtifactBytes <= 0) {
    throw new OtaBundleError('INVALID_LIMIT', 'maxArtifactBytes must be a positive integer');
  }
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes <= 0) {
    throw new OtaBundleError('INVALID_LIMIT', 'maxTotalBytes must be a positive integer');
  }

  const minBatteryPct = input.minBatteryPct ?? DEFAULT_MIN_BATTERY_PCT;
  if (!Number.isFinite(minBatteryPct) || minBatteryPct < 0 || minBatteryPct > 100) {
    throw new OtaBundleError('INVALID_REQUIREMENTS', 'minBatteryPct must be a finite number in 0..100');
  }

  if (input.createdAt !== undefined) {
    if (typeof input.createdAt !== 'string' || Number.isNaN(Date.parse(input.createdAt))) {
      throw new OtaBundleError('INVALID_TIMESTAMP', `Invalid createdAt timestamp: "${String(input.createdAt)}"`);
    }
  }

  if (!Array.isArray(input.artifacts) || input.artifacts.length === 0) {
    throw new OtaBundleError('EMPTY_BUNDLE', 'OTA bundle must contain at least one artifact');
  }

  const seenPaths = new Set<string>();
  const prepared: Array<{ entry: OtaArtifactEntry; b64: string }> = [];
  let totalBytes = 0;

  for (const item of input.artifacts) {
    const cleanPath = sanitizeOtaPath(item.path);
    if (seenPaths.has(cleanPath)) {
      throw new OtaBundleError('DUPLICATE_PATH', `Duplicate artifact path: "${cleanPath}"`);
    }
    seenPaths.add(cleanPath);

    const bytes = toBytes(item.data);
    if (bytes.length === 0) {
      throw new OtaBundleError('EMPTY_PAYLOAD', `Artifact payload is empty: "${cleanPath}"`);
    }
    if (bytes.length > maxArtifactBytes) {
      throw new OtaBundleError(
        'PAYLOAD_TOO_LARGE',
        `Artifact "${cleanPath}" (${bytes.length} bytes) exceeds maxArtifactBytes (${maxArtifactBytes})`,
      );
    }
    totalBytes += bytes.length;
    if (totalBytes > maxTotalBytes) {
      throw new OtaBundleError(
        'PAYLOAD_TOO_LARGE',
        `Total bundle size (${totalBytes} bytes) exceeds maxTotalBytes (${maxTotalBytes})`,
      );
    }

    const entry: OtaArtifactEntry = {
      path: cleanPath,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    if (item.contentType !== undefined) {
      const ct = String(item.contentType).trim();
      if (ct.length > 0) entry.contentType = ct;
    }
    prepared.push({ entry, b64: bytes.toString('base64') });
  }

  prepared.sort((a, b) => compareStrings(a.entry.path, b.entry.path));

  let headroomBytes: number;
  if (input.flashHeadroomBytes !== undefined) {
    if (!Number.isSafeInteger(input.flashHeadroomBytes) || input.flashHeadroomBytes < 0) {
      throw new OtaBundleError('INVALID_REQUIREMENTS', 'flashHeadroomBytes must be a non-negative integer');
    }
    headroomBytes = input.flashHeadroomBytes;
  } else {
    const ratio = input.flashHeadroomRatio ?? DEFAULT_FLASH_HEADROOM_RATIO;
    if (!Number.isFinite(ratio) || ratio < 0) {
      throw new OtaBundleError('INVALID_REQUIREMENTS', 'flashHeadroomRatio must be a non-negative finite number');
    }
    headroomBytes = Math.ceil(totalBytes * ratio);
  }

  const minFlashBytes = totalBytes + headroomBytes;
  const requirements: OtaRequirements = {
    minBatteryPct,
    minFlashBytes,
    headroomBytes,
  };
  if (input.boardFlashBytes !== undefined) {
    if (!Number.isSafeInteger(input.boardFlashBytes) || input.boardFlashBytes <= 0) {
      throw new OtaBundleError('INVALID_REQUIREMENTS', 'boardFlashBytes must be a positive integer');
    }
    if (minFlashBytes > input.boardFlashBytes) {
      throw new OtaBundleError(
        'FLASH_OVERFLOW',
        `Required flash (${minFlashBytes} bytes incl. ${headroomBytes} headroom) exceeds board flash (${input.boardFlashBytes} bytes)`,
      );
    }
    requirements.boardFlashBytes = input.boardFlashBytes;
  }

  const rollback = input.rollback ? validateRollbackPointer(input.rollback, input.version) : undefined;

  let metadata: Record<string, string | number | boolean> | undefined;
  if (input.metadata !== undefined) {
    const sortedMeta: Record<string, string | number | boolean> = {};
    for (const key of Object.keys(input.metadata).sort(compareStrings)) {
      const val = input.metadata[key];
      if (typeof val === 'number' && !Number.isFinite(val)) {
        throw new OtaBundleError('INVALID_METADATA', `Metadata field "${key}" must be finite`);
      }
      if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
        throw new OtaBundleError('INVALID_METADATA', `Metadata field "${key}" must be string, number, or boolean`);
      }
      sortedMeta[key] = val;
    }
    if (Object.keys(sortedMeta).length > 0) metadata = sortedMeta;
  }

  const baseManifest: Omit<OtaManifest, 'manifestSha256' | 'signature'> = {
    schemaVersion: OTA_MANIFEST_VERSION,
    board,
    version: input.version,
    requirements,
    totalBytes,
    artifacts: prepared.map((p) => p.entry),
  };
  if (input.framework !== undefined && input.framework.trim().length > 0) {
    baseManifest.framework = input.framework.trim();
  }
  if (input.createdAt !== undefined) {
    baseManifest.createdAt = input.createdAt;
  }
  if (rollback !== undefined) {
    baseManifest.rollback = rollback;
  }
  if (metadata !== undefined) {
    baseManifest.metadata = metadata;
  }

  const manifestSha256 = computeManifestDigest(baseManifest);
  const manifestWithoutSig: Omit<OtaManifest, 'signature'> = {
    ...baseManifest,
    manifestSha256,
  };

  let manifest: OtaManifest = manifestWithoutSig;
  if (input.signingSecret !== undefined) {
    const secretBuf = normalizeSecret(input.signingSecret);
    const sig: OtaSignature = {
      algorithm: 'hmac-sha256',
      value: computeSignatureDigest(manifestWithoutSig, secretBuf),
    };
    if (input.keyId !== undefined && input.keyId.trim().length > 0) {
      sig.keyId = input.keyId.trim();
    }
    manifest = { ...manifestWithoutSig, signature: sig };
  }

  const payloads: Record<string, string> = {};
  for (const item of prepared) {
    payloads[item.entry.path] = item.b64;
  }

  return { manifest, payloads };
}

function stripDigestAndSignature(manifest: OtaManifest): Omit<OtaManifest, 'manifestSha256' | 'signature'> {
  const { manifestSha256: _digest, signature: _sig, ...rest } = manifest;
  return rest;
}

function stripSignature(manifest: OtaManifest): Omit<OtaManifest, 'signature'> {
  const { signature: _sig, ...rest } = manifest;
  return rest;
}

/**
 * Verify an OTA bundle's schema, artifact paths, payload SHA-256 digests, canonical manifest digest,
 * optional HMAC-SHA256 signature (using `timingSafeEqual`), target board match, anti-downgrade
 * version check, rollback pointer sanity, and optional battery/flash headroom checks.
 *
 * Security note: when a `secret` is provided, a valid signature is required unless
 * `options.requireSignature === false`. When a signature is present on the manifest,
 * a matching `secret` is always required.
 */
export function verifyOtaBundle(
  bundle: OtaBundle,
  secret?: string | Buffer,
  options?: VerifyOtaBundleOptions,
): OtaVerificationResult {
  const errors: OtaVerificationIssue[] = [];
  if (!bundle || typeof bundle !== 'object' || !bundle.manifest || typeof bundle.manifest !== 'object') {
    return { ok: false, errors: [{ code: 'INVALID_BUNDLE', message: 'Bundle must be an object with a manifest' }] };
  }
  if (!bundle.payloads || typeof bundle.payloads !== 'object' || Array.isArray(bundle.payloads)) {
    return { ok: false, errors: [{ code: 'INVALID_BUNDLE', message: 'Bundle payloads must be a record object' }] };
  }

  const { manifest, payloads } = bundle;
  if (manifest.schemaVersion !== OTA_MANIFEST_VERSION) {
    errors.push({
      code: 'INVALID_MANIFEST_SCHEMA',
      message: `Unsupported manifest schemaVersion: "${String(manifest.schemaVersion)}"`,
    });
  }

  const validVersion = parseSemver(manifest.version) !== null;
  if (!validVersion) {
    errors.push({ code: 'INVALID_VERSION', message: `Invalid manifest version: "${String(manifest.version)}"` });
  }

  if (typeof manifest.board !== 'string' || !BOARD_ID_RE.test(manifest.board)) {
    errors.push({ code: 'INVALID_BOARD', message: `Invalid manifest board: "${String(manifest.board)}"` });
  } else if (options?.expectedBoard !== undefined) {
    const expected = options.expectedBoard.trim().toLowerCase();
    if (manifest.board.toLowerCase() !== expected) {
      errors.push({
        code: 'BOARD_MISMATCH',
        message: `Bundle targets board "${manifest.board}", expected "${expected}"`,
      });
    }
  }

  if (validVersion && options?.currentVersion !== undefined) {
    if (!parseSemver(options.currentVersion)) {
      errors.push({
        code: 'INVALID_VERSION',
        message: `Invalid currentVersion option: "${String(options.currentVersion)}"`,
      });
    } else {
      const cmp = compareSemver(manifest.version, options.currentVersion);
      if (cmp < 0 && !options.allowDowngrade) {
        errors.push({
          code: 'DOWNGRADE_REJECTED',
          message: `Refusing downgrade from ${options.currentVersion} to ${manifest.version}`,
        });
      } else if (cmp === 0 && options.allowSameVersion === false) {
        errors.push({
          code: 'SAME_VERSION_REJECTED',
          message: `Refusing identical version ${manifest.version}`,
        });
      }
    }
  }

  if (validVersion && manifest.rollback !== undefined) {
    try {
      validateRollbackPointer(manifest.rollback, manifest.version);
    } catch (err) {
      errors.push({
        code: 'INVALID_ROLLBACK',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    errors.push({ code: 'EMPTY_BUNDLE', message: 'Manifest artifacts list must be non-empty' });
  } else {
    const expectedPaths = new Set<string>();
    let prevPath: string | null = null;
    let summedBytes = 0;

    for (const entry of manifest.artifacts) {
      let cleanPath: string;
      try {
        cleanPath = sanitizeOtaPath(entry.path);
      } catch (err) {
        errors.push({
          code: 'INVALID_PATH',
          path: String(entry.path),
          message: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      if (expectedPaths.has(cleanPath)) {
        errors.push({ code: 'DUPLICATE_PATH', path: cleanPath, message: `Duplicate manifest path: "${cleanPath}"` });
        continue;
      }
      if (prevPath !== null && compareStrings(prevPath, cleanPath) > 0) {
        errors.push({
          code: 'UNSORTED_ARTIFACTS',
          path: cleanPath,
          message: `Manifest artifacts are not canonically sorted near "${cleanPath}"`,
        });
      }
      prevPath = cleanPath;
      expectedPaths.add(cleanPath);

      if (typeof entry.sizeBytes === 'number' && Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes > 0) {
        summedBytes += entry.sizeBytes;
      } else {
        errors.push({ code: 'SIZE_MISMATCH', path: cleanPath, message: `Invalid sizeBytes for "${cleanPath}"` });
      }

      if (!Object.prototype.hasOwnProperty.call(payloads, cleanPath)) {
        errors.push({ code: 'MISSING_PAYLOAD', path: cleanPath, message: `Missing payload for "${cleanPath}"` });
        continue;
      }

      const b64 = payloads[cleanPath];
      if (typeof b64 !== 'string' || b64.length === 0 || !BASE64_RE.test(b64)) {
        errors.push({ code: 'INVALID_BASE64', path: cleanPath, message: `Invalid base64 payload for "${cleanPath}"` });
        continue;
      }

      const bytes = Buffer.from(b64, 'base64');
      if (bytes.length === 0) {
        errors.push({ code: 'EMPTY_PAYLOAD', path: cleanPath, message: `Decoded payload is empty for "${cleanPath}"` });
        continue;
      }
      if (bytes.length !== entry.sizeBytes) {
        errors.push({
          code: 'SIZE_MISMATCH',
          path: cleanPath,
          message: `Payload size mismatch for "${cleanPath}": got ${bytes.length}, manifest expects ${entry.sizeBytes}`,
        });
      }
      const actualHash = sha256Hex(bytes);
      if (typeof entry.sha256 !== 'string' || !safeEqualHex(actualHash, entry.sha256)) {
        errors.push({
          code: 'HASH_MISMATCH',
          path: cleanPath,
          message: `SHA-256 mismatch for "${cleanPath}"`,
        });
      }
    }

    if (manifest.totalBytes !== summedBytes) {
      errors.push({
        code: 'TOTAL_BYTES_MISMATCH',
        message: `totalBytes (${String(manifest.totalBytes)}) does not equal sum of artifact sizes (${summedBytes})`,
      });
    }

    for (const payloadPath of Object.keys(payloads)) {
      if (!expectedPaths.has(payloadPath)) {
        errors.push({
          code: 'EXTRA_PAYLOAD',
          path: payloadPath,
          message: `Unexpected unmanifested payload: "${payloadPath}"`,
        });
      }
    }
  }

  let computedManifestSha: string | undefined;
  try {
    computedManifestSha = computeManifestDigest(stripDigestAndSignature(manifest));
    if (typeof manifest.manifestSha256 !== 'string' || !safeEqualHex(computedManifestSha, manifest.manifestSha256)) {
      errors.push({
        code: 'MANIFEST_DIGEST_MISMATCH',
        message: 'Manifest SHA-256 digest does not match canonical manifest content',
      });
    }
  } catch (err) {
    errors.push({
      code: 'INVALID_MANIFEST_SCHEMA',
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const requireSig = options?.requireSignature ?? (secret !== undefined);
  let signatureValid: boolean | undefined;
  if (manifest.signature !== undefined) {
    if (
      !manifest.signature ||
      typeof manifest.signature !== 'object' ||
      manifest.signature.algorithm !== 'hmac-sha256' ||
      typeof manifest.signature.value !== 'string' ||
      !SHA256_HEX_RE.test(manifest.signature.value)
    ) {
      signatureValid = false;
      errors.push({ code: 'INVALID_SIGNATURE_FORMAT', message: 'Manifest signature must be HMAC-SHA256 hex' });
    } else if (secret === undefined) {
      signatureValid = false;
      errors.push({ code: 'MISSING_SECRET', message: 'Bundle is signed but no verification secret was provided' });
    } else {
      try {
        const secretBuf = normalizeSecret(secret);
        const expectedSig = computeSignatureDigest(stripSignature(manifest), secretBuf);
        signatureValid = safeEqualHex(manifest.signature.value, expectedSig);
        if (!signatureValid) {
          errors.push({ code: 'SIGNATURE_MISMATCH', message: 'HMAC-SHA256 signature verification failed' });
        }
      } catch (err) {
        signatureValid = false;
        errors.push({
          code: 'MISSING_SECRET',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } else if (requireSig) {
    signatureValid = false;
    errors.push({ code: 'MISSING_SIGNATURE', message: 'Unsigned OTA bundle rejected because a signature is required' });
  }

  if (options?.batteryPct !== undefined && manifest.requirements) {
    if (!Number.isFinite(options.batteryPct) || options.batteryPct < manifest.requirements.minBatteryPct) {
      errors.push({
        code: 'LOW_BATTERY',
        message: `Battery ${options.batteryPct}% is below required minimum ${manifest.requirements.minBatteryPct}%`,
      });
    }
  }

  if (options?.availableFlashBytes !== undefined && manifest.requirements) {
    if (!Number.isFinite(options.availableFlashBytes) || options.availableFlashBytes < manifest.requirements.minFlashBytes) {
      errors.push({
        code: 'INSUFFICIENT_FLASH',
        message: `Available flash (${options.availableFlashBytes} bytes) is below required ${manifest.requirements.minFlashBytes} bytes`,
      });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    manifestSha256: computedManifestSha,
    ...(signatureValid !== undefined ? { signatureValid } : {}),
  };
}
