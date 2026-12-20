// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Safe, production-grade local implementations of the Breadbox adapter
 * contracts. Requires zero new npm dependencies (reuses Node built-ins,
 * existing atomicWriteFileSync helper, and sql.js).
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import { atomicWriteFileSync } from '../persistence.js';
import {
  AdapterValidationError,
  QueueCapacityError,
  type ClaimOptions,
  type DatabaseAdapter,
  type DatabaseTransaction,
  type EnqueueOptions,
  type ExecuteResult,
  type HealthStatus,
  type JobQueueAdapter,
  type JobRecord,
  type ListObjectsOptions,
  type Migration,
  type MigrationResult,
  type NackOptions,
  type NackResult,
  type ObjectGetResult,
  type ObjectMetadata,
  type ObjectStoreAdapter,
  type PutObjectOptions,
  type QueryResult,
  type QueueStats,
  type SqlParam,
} from './types.js';

// ── Shared helpers ──────────────────────────────────────────────────────────

function elapsedMs(startNs: bigint): number {
  return Number(process.hrtime.bigint() - startNs) / 1_000_000;
}

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new AdapterValidationError(`${label} must be a positive integer, got ${value}`, 'INVALID_OPTION');
  }
}

function assertNonNegativeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AdapterValidationError(`${label} must be a non-negative integer, got ${value}`, 'INVALID_OPTION');
  }
}

// ── LocalObjectStore ────────────────────────────────────────────────────────

const DEFAULT_MAX_OBJECT_BYTES = 50 * 1024 * 1024; // 50 MiB
const MAX_OBJECT_KEY_LENGTH = 1024;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;

const MIME_BY_EXT: Record<string, string> = {
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ino': 'text/plain; charset=utf-8',
  '.h': 'text/plain; charset=utf-8',
  '.cpp': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.stl': 'model/stl',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.zip': 'application/zip',
  '.hex': 'application/octet-stream',
  '.elf': 'application/octet-stream',
};

function inferContentType(key: string, fallback: string): string {
  const ext = extname(key).toLowerCase();
  return MIME_BY_EXT[ext] ?? fallback;
}

function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function validateKeySegments(candidate: string, originalKey: string): void {
  if (candidate.includes('\\')) {
    throw new AdapterValidationError(`Invalid object key "${originalKey}": backslashes are not allowed`, 'INVALID_KEY');
  }
  if (candidate.startsWith('/') || candidate.endsWith('/')) {
    throw new AdapterValidationError(`Invalid object key "${originalKey}": leading/trailing slashes are not allowed`, 'INVALID_KEY');
  }
  if (WINDOWS_DRIVE_RE.test(candidate)) {
    throw new AdapterValidationError(`Invalid object key "${originalKey}": drive prefixes are not allowed`, 'INVALID_KEY');
  }
  const segments = candidate.split('/');
  for (const seg of segments) {
    if (seg.length === 0) {
      throw new AdapterValidationError(`Invalid object key "${originalKey}": empty path segment`, 'INVALID_KEY');
    }
    if (seg === '.' || seg === '..') {
      throw new AdapterValidationError(`Invalid object key "${originalKey}": path traversal segment not allowed`, 'INVALID_KEY');
    }
  }
}

export function validateObjectKey(key: string): string {
  if (typeof key !== 'string' || key.length === 0) {
    throw new AdapterValidationError('Object key must be a non-empty string', 'INVALID_KEY');
  }
  if (key.length > MAX_OBJECT_KEY_LENGTH) {
    throw new AdapterValidationError(`Object key exceeds max length of ${MAX_OBJECT_KEY_LENGTH}`, 'INVALID_KEY');
  }
  if (CONTROL_CHAR_RE.test(key)) {
    throw new AdapterValidationError(`Invalid object key "${key}": control characters are not allowed`, 'INVALID_KEY');
  }
  validateKeySegments(key, key);
  // Reject percent-encoded traversal/separators as well to avoid double-decoding bugs.
  if (key.includes('%')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(key);
    } catch {
      throw new AdapterValidationError(`Invalid object key "${key}": malformed percent encoding`, 'INVALID_KEY');
    }
    if (CONTROL_CHAR_RE.test(decoded)) {
      throw new AdapterValidationError(`Invalid object key "${key}": encoded control characters are not allowed`, 'INVALID_KEY');
    }
    validateKeySegments(decoded, key);
  }
  return key;
}

export interface LocalObjectStoreOptions {
  rootDir: string;
  maxBytes?: number;
  defaultContentType?: string;
}

/**
 * Filesystem-backed ObjectStoreAdapter using separate `objects/` and `meta/`
 * subtrees, atomic temp-write + fsync + rename (via atomicWriteFileSync),
 * strict traversal/symlink containment, size limits, and SHA-256 ETags.
 */
export class LocalObjectStore implements ObjectStoreAdapter {
  readonly backend = 'local';
  private readonly rootDir: string;
  private readonly objectsDir: string;
  private readonly metaDir: string;
  private readonly objectsRealRoot: string;
  private readonly maxBytes: number;
  private readonly defaultContentType: string;
  private closed = false;

  constructor(options: LocalObjectStoreOptions) {
    if (!options.rootDir || typeof options.rootDir !== 'string') {
      throw new AdapterValidationError('LocalObjectStore requires a non-empty rootDir', 'INVALID_OPTION');
    }
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_OBJECT_BYTES;
    assertPositiveInt(maxBytes, 'LocalObjectStore.maxBytes');
    this.rootDir = resolve(options.rootDir);
    this.objectsDir = join(this.rootDir, 'objects');
    this.metaDir = join(this.rootDir, 'meta');
    this.maxBytes = maxBytes;
    this.defaultContentType = options.defaultContentType ?? 'application/octet-stream';

    mkdirSync(this.objectsDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.metaDir, { recursive: true, mode: 0o700 });
    this.objectsRealRoot = realpathSync(this.objectsDir);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('LocalObjectStore is closed');
    }
  }

  private resolveObjectPath(key: string): string {
    const validated = validateObjectKey(key);
    const fullPath = resolve(this.objectsDir, validated);
    const prefix = this.objectsDir.endsWith(sep) ? this.objectsDir : `${this.objectsDir}${sep}`;
    if (!fullPath.startsWith(prefix)) {
      throw new AdapterValidationError(`Object key "${key}" escapes storage root`, 'PATH_TRAVERSAL');
    }

    // Reject symlink targets and verify deepest existing ancestor stays inside objectsRealRoot.
    if (existsSync(fullPath)) {
      const st = lstatSync(fullPath);
      if (st.isSymbolicLink()) {
        throw new AdapterValidationError(`Object key "${key}" resolves to a symlink`, 'PATH_TRAVERSAL');
      }
      const targetReal = realpathSync(fullPath);
      const realPrefix = this.objectsRealRoot.endsWith(sep) ? this.objectsRealRoot : `${this.objectsRealRoot}${sep}`;
      if (!targetReal.startsWith(realPrefix)) {
        throw new AdapterValidationError(`Object key "${key}" escapes storage root via symlink`, 'PATH_TRAVERSAL');
      }
      return fullPath;
    }

    let ancestor = dirname(fullPath);
    while (!existsSync(ancestor)) {
      const parent = dirname(ancestor);
      if (parent === ancestor) break;
      ancestor = parent;
    }
    const ancestorReal = realpathSync(ancestor);
    const realPrefix = this.objectsRealRoot.endsWith(sep) ? this.objectsRealRoot : `${this.objectsRealRoot}${sep}`;
    if (ancestorReal !== this.objectsRealRoot && !ancestorReal.startsWith(realPrefix)) {
      throw new AdapterValidationError(`Object key "${key}" escapes storage root via symlink ancestor`, 'PATH_TRAVERSAL');
    }
    return fullPath;
  }

  private resolveMetaPath(key: string): string {
    const hash = createHash('sha256').update(key, 'utf8').digest('hex');
    return join(this.metaDir, `${hash}.json`);
  }

  private readMeta(key: string): ObjectMetadata | null {
    const metaPath = this.resolveMetaPath(key);
    if (!existsSync(metaPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as ObjectMetadata;
      if (parsed && parsed.key === key && typeof parsed.etag === 'string') {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  async put(key: string, data: Uint8Array | string, options: PutObjectOptions = {}): Promise<ObjectMetadata> {
    this.assertOpen();
    const targetPath = this.resolveObjectPath(key);
    const buf =
      typeof data === 'string'
        ? Buffer.from(data, 'utf8')
        : Buffer.from(data.buffer, data.byteOffset, data.byteLength);

    let limit = this.maxBytes;
    if (options.maxBytes !== undefined) {
      assertPositiveInt(options.maxBytes, 'PutObjectOptions.maxBytes');
      limit = Math.min(limit, options.maxBytes);
    }
    if (buf.byteLength > limit) {
      throw new AdapterValidationError(
        `Object "${key}" size ${buf.byteLength} exceeds limit of ${limit} bytes`,
        'OBJECT_TOO_LARGE',
      );
    }

    const etag = sha256Hex(buf);
    const metadata: ObjectMetadata = {
      key,
      size: buf.byteLength,
      etag,
      contentType: options.contentType ?? inferContentType(key, this.defaultContentType),
      updatedAt: new Date().toISOString(),
      ...(options.metadata ? { metadata: { ...options.metadata } } : {}),
    };

    atomicWriteFileSync(targetPath, buf, { mode: 0o600 });
    atomicWriteFileSync(this.resolveMetaPath(key), JSON.stringify(metadata), { mode: 0o600 });
    return metadata;
  }

  async get(key: string): Promise<ObjectGetResult | null> {
    this.assertOpen();
    const targetPath = this.resolveObjectPath(key);
    if (!existsSync(targetPath)) return null;
    const raw = readFileSync(targetPath);
    const data = new Uint8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    let metadata = this.readMeta(key);
    if (!metadata) {
      const st = lstatSync(targetPath);
      metadata = {
        key,
        size: data.byteLength,
        etag: sha256Hex(data),
        contentType: inferContentType(key, this.defaultContentType),
        updatedAt: st.mtime.toISOString(),
      };
    }
    return { data, metadata };
  }

  async head(key: string): Promise<ObjectMetadata | null> {
    this.assertOpen();
    const targetPath = this.resolveObjectPath(key);
    if (!existsSync(targetPath)) return null;
    const meta = this.readMeta(key);
    if (meta) return meta;
    const raw = readFileSync(targetPath);
    const st = lstatSync(targetPath);
    return {
      key,
      size: raw.byteLength,
      etag: sha256Hex(raw),
      contentType: inferContentType(key, this.defaultContentType),
      updatedAt: st.mtime.toISOString(),
    };
  }

  async delete(key: string): Promise<boolean> {
    this.assertOpen();
    const targetPath = this.resolveObjectPath(key);
    const metaPath = this.resolveMetaPath(key);
    let deleted = false;
    if (existsSync(metaPath)) {
      unlinkSync(metaPath);
      deleted = true;
    }
    if (existsSync(targetPath)) {
      unlinkSync(targetPath);
      deleted = true;
    }
    return deleted;
  }

  async list(prefix = '', options: ListObjectsOptions = {}): Promise<ObjectMetadata[]> {
    this.assertOpen();
    if (prefix.length > 0) {
      // Allow trailing slash on list prefixes while blocking traversal/separators.
      const normalized = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
      if (normalized.length > 0) validateObjectKey(normalized);
      else if (prefix === '/') {
        throw new AdapterValidationError('Invalid list prefix "/"', 'INVALID_KEY');
      }
    }
    if (options.limit !== undefined) {
      assertPositiveInt(options.limit, 'ListObjectsOptions.limit');
    }

    const entries = readdirSync(this.metaDir);
    const items: ObjectMetadata[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(readFileSync(join(this.metaDir, file), 'utf8')) as ObjectMetadata;
        if (meta && typeof meta.key === 'string' && meta.key.startsWith(prefix)) {
          items.push(meta);
        }
      } catch {
        // Ignore corrupt/transient metadata entries.
      }
    }
    items.sort((a, b) => a.key.localeCompare(b.key));
    return options.limit !== undefined ? items.slice(0, options.limit) : items;
  }

  async health(): Promise<HealthStatus> {
    const start = process.hrtime.bigint();
    if (this.closed) {
      return { ok: false, backend: this.backend, latencyMs: elapsedMs(start), error: 'Object store is closed' };
    }
    try {
      accessSync(this.objectsDir, fsConstants.R_OK | fsConstants.W_OK);
      accessSync(this.metaDir, fsConstants.R_OK | fsConstants.W_OK);
      return {
        ok: true,
        backend: this.backend,
        latencyMs: elapsedMs(start),
        details: { rootDir: this.rootDir, maxBytes: this.maxBytes },
      };
    } catch (err) {
      return {
        ok: false,
        backend: this.backend,
        latencyMs: elapsedMs(start),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

// ── InMemoryJobQueue ────────────────────────────────────────────────────────

export interface InMemoryJobQueueOptions {
  maxQueueSize?: number;
  maxConcurrency?: number;
  defaultMaxAttempts?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  backoffMultiplier?: number;
  defaultLeaseMs?: number;
  maxDeadLetters?: number;
  /** Optional clock override for deterministic backoff/lease tests. */
  now?: () => number;
}

interface InternalJob extends JobRecord<unknown> {
  seq: number;
}

function cloneJob<T>(job: InternalJob): JobRecord<T> {
  const { seq: _seq, ...rest } = job;
  return structuredClone(rest) as JobRecord<T>;
}

/**
 * In-memory JobQueueAdapter with priority + FIFO scheduling, lease tracking,
 * exponential backoff retries, dead-letter queue with bounded retention,
 * idempotency key deduplication, and queue-depth / concurrency caps.
 */
export class InMemoryJobQueue implements JobQueueAdapter {
  readonly backend = 'memory';
  private readonly maxQueueSize: number;
  private readonly maxConcurrency: number;
  private readonly defaultMaxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly backoffMultiplier: number;
  private readonly defaultLeaseMs: number;
  private readonly maxDeadLetters: number;
  private readonly now: () => number;

  private readonly jobs = new Map<string, InternalJob>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly deadLetterOrder: string[] = [];
  private seqCounter = 0;
  private closed = false;

  constructor(options: InMemoryJobQueueOptions = {}) {
    this.maxQueueSize = options.maxQueueSize ?? 1000;
    this.maxConcurrency = options.maxConcurrency ?? 10;
    this.defaultMaxAttempts = options.defaultMaxAttempts ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.backoffMultiplier = options.backoffMultiplier ?? 2;
    this.defaultLeaseMs = options.defaultLeaseMs ?? 30_000;
    this.maxDeadLetters = options.maxDeadLetters ?? 1000;
    this.now = options.now ?? (() => Date.now());

    assertPositiveInt(this.maxQueueSize, 'InMemoryJobQueue.maxQueueSize');
    assertPositiveInt(this.maxConcurrency, 'InMemoryJobQueue.maxConcurrency');
    assertPositiveInt(this.defaultMaxAttempts, 'InMemoryJobQueue.defaultMaxAttempts');
    assertNonNegativeInt(this.baseBackoffMs, 'InMemoryJobQueue.baseBackoffMs');
    assertNonNegativeInt(this.maxBackoffMs, 'InMemoryJobQueue.maxBackoffMs');
    assertPositiveInt(this.defaultLeaseMs, 'InMemoryJobQueue.defaultLeaseMs');
    assertPositiveInt(this.maxDeadLetters, 'InMemoryJobQueue.maxDeadLetters');
    if (typeof this.backoffMultiplier !== 'number' || !Number.isFinite(this.backoffMultiplier) || this.backoffMultiplier < 1) {
      throw new AdapterValidationError('InMemoryJobQueue.backoffMultiplier must be a finite number >= 1', 'INVALID_OPTION');
    }
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('InMemoryJobQueue is closed');
    }
  }

  private activeCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued' || job.status === 'running') count++;
    }
    return count;
  }

  private runningCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'running') count++;
    }
    return count;
  }

  private computeBackoffMs(attempts: number): number {
    const raw = this.baseBackoffMs * this.backoffMultiplier ** Math.max(0, attempts - 1);
    return Math.min(this.maxBackoffMs, Math.round(raw));
  }

  private moveToDeadLetter(job: InternalJob, error: string, ts: number): void {
    job.status = 'dead_letter';
    job.lastError = error;
    job.failedAt = ts;
    job.updatedAt = ts;
    job.lockedBy = undefined;
    job.leaseExpiresAt = undefined;
    this.deadLetterOrder.push(job.id);
    while (this.deadLetterOrder.length > this.maxDeadLetters) {
      const evictedId = this.deadLetterOrder.shift();
      if (!evictedId) break;
      const evicted = this.jobs.get(evictedId);
      if (evicted && evicted.status === 'dead_letter') {
        if (evicted.idempotencyKey && this.idempotencyIndex.get(evicted.idempotencyKey) === evicted.id) {
          this.idempotencyIndex.delete(evicted.idempotencyKey);
        }
        this.jobs.delete(evictedId);
      }
    }
  }

  private reclaimExpiredLeases(ts: number): void {
    for (const job of this.jobs.values()) {
      if (job.status === 'running' && job.leaseExpiresAt !== undefined && job.leaseExpiresAt <= ts) {
        if (job.attempts < job.maxAttempts) {
          job.status = 'queued';
          job.availableAt = ts + this.computeBackoffMs(job.attempts);
          job.lastError = 'Lease expired';
          job.updatedAt = ts;
          job.lockedBy = undefined;
          job.leaseExpiresAt = undefined;
        } else {
          this.moveToDeadLetter(job, 'Lease expired', ts);
        }
      }
    }
  }

  async enqueue<T = unknown>(type: string, payload: T, options: EnqueueOptions = {}): Promise<JobRecord<T>> {
    this.assertOpen();
    if (!type || typeof type !== 'string') {
      throw new AdapterValidationError('Job type must be a non-empty string', 'INVALID_JOB');
    }
    const ts = this.now();
    this.reclaimExpiredLeases(ts);

    if (options.idempotencyKey !== undefined) {
      if (typeof options.idempotencyKey !== 'string' || options.idempotencyKey.length === 0) {
        throw new AdapterValidationError('idempotencyKey must be a non-empty string when provided', 'INVALID_JOB');
      }
      const existingId = this.idempotencyIndex.get(options.idempotencyKey);
      if (existingId) {
        const existing = this.jobs.get(existingId);
        if (existing) return cloneJob<T>(existing);
        this.idempotencyIndex.delete(options.idempotencyKey);
      }
    }

    if (this.activeCount() >= this.maxQueueSize) {
      throw new QueueCapacityError(this.maxQueueSize);
    }

    const maxAttempts = options.maxAttempts ?? this.defaultMaxAttempts;
    const delayMs = options.delayMs ?? 0;
    const priority = options.priority ?? 0;
    assertPositiveInt(maxAttempts, 'EnqueueOptions.maxAttempts');
    assertNonNegativeInt(delayMs, 'EnqueueOptions.delayMs');
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw new AdapterValidationError('EnqueueOptions.priority must be a finite number', 'INVALID_JOB');
    }

    const job: InternalJob = {
      id: randomUUID(),
      type,
      payload: structuredClone(payload),
      status: 'queued',
      priority,
      attempts: 0,
      maxAttempts,
      ...(options.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
      availableAt: ts + delayMs,
      createdAt: ts,
      updatedAt: ts,
      seq: ++this.seqCounter,
    };
    this.jobs.set(job.id, job);
    if (job.idempotencyKey !== undefined) {
      this.idempotencyIndex.set(job.idempotencyKey, job.id);
    }
    return cloneJob<T>(job);
  }

  async claim<T = unknown>(workerId: string, options: ClaimOptions = {}): Promise<JobRecord<T> | null> {
    this.assertOpen();
    if (!workerId || typeof workerId !== 'string') {
      throw new AdapterValidationError('workerId must be a non-empty string', 'INVALID_WORKER');
    }
    const ts = this.now();
    this.reclaimExpiredLeases(ts);

    if (this.runningCount() >= this.maxConcurrency) {
      return null;
    }

    const leaseMs = options.leaseMs ?? this.defaultLeaseMs;
    assertPositiveInt(leaseMs, 'ClaimOptions.leaseMs');
    const typeFilter = options.types && options.types.length > 0 ? new Set(options.types) : null;

    let best: InternalJob | null = null;
    for (const job of this.jobs.values()) {
      if (job.status !== 'queued') continue;
      if (job.availableAt > ts) continue;
      if (typeFilter && !typeFilter.has(job.type)) continue;
      if (!best) {
        best = job;
        continue;
      }
      if (
        job.priority > best.priority ||
        (job.priority === best.priority && job.availableAt < best.availableAt) ||
        (job.priority === best.priority && job.availableAt === best.availableAt && job.seq < best.seq)
      ) {
        best = job;
      }
    }

    if (!best) return null;
    best.status = 'running';
    best.attempts += 1;
    best.startedAt = ts;
    best.updatedAt = ts;
    best.lockedBy = workerId;
    best.leaseExpiresAt = ts + leaseMs;
    return cloneJob<T>(best);
  }

  async ack(jobId: string, workerId?: string): Promise<boolean> {
    this.assertOpen();
    const ts = this.now();
    this.reclaimExpiredLeases(ts);
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'running') return false;
    if (workerId !== undefined && job.lockedBy !== workerId) return false;
    job.status = 'completed';
    job.completedAt = ts;
    job.updatedAt = ts;
    job.lockedBy = undefined;
    job.leaseExpiresAt = undefined;
    return true;
  }

  async nack(jobId: string, error: string, options: NackOptions = {}): Promise<NackResult> {
    this.assertOpen();
    const ts = this.now();
    this.reclaimExpiredLeases(ts);
    const job = this.jobs.get(jobId);
    if (!job) return { job: null, disposition: 'missing' };
    if (job.status !== 'running') return { job: cloneJob(job), disposition: 'not_leased' };
    if (options.workerId !== undefined && job.lockedBy !== options.workerId) {
      return { job: cloneJob(job), disposition: 'not_leased' };
    }

    const message = typeof error === 'string' && error.length > 0 ? error : 'Job failed';
    const retryable = options.retryable !== false;
    if (retryable && job.attempts < job.maxAttempts) {
      job.status = 'queued';
      job.lastError = message;
      job.availableAt = ts + this.computeBackoffMs(job.attempts);
      job.updatedAt = ts;
      job.lockedBy = undefined;
      job.leaseExpiresAt = undefined;
      return { job: cloneJob(job), disposition: 'retried' };
    }

    this.moveToDeadLetter(job, message, ts);
    return { job: cloneJob(job), disposition: 'dead_letter' };
  }

  async get<T = unknown>(jobId: string): Promise<JobRecord<T> | null> {
    this.assertOpen();
    this.reclaimExpiredLeases(this.now());
    const job = this.jobs.get(jobId);
    return job ? cloneJob<T>(job) : null;
  }

  async listDeadLetters(limit = 100): Promise<JobRecord[]> {
    this.assertOpen();
    assertPositiveInt(limit, 'listDeadLetters.limit');
    this.reclaimExpiredLeases(this.now());
    const out: JobRecord[] = [];
    for (let i = this.deadLetterOrder.length - 1; i >= 0 && out.length < limit; i--) {
      const id = this.deadLetterOrder[i];
      const job = this.jobs.get(id);
      if (job && job.status === 'dead_letter') out.push(cloneJob(job));
    }
    return out;
  }

  async requeueDeadLetter(jobId: string): Promise<JobRecord | null> {
    this.assertOpen();
    const ts = this.now();
    this.reclaimExpiredLeases(ts);
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'dead_letter') return null;
    if (this.activeCount() >= this.maxQueueSize) {
      throw new QueueCapacityError(this.maxQueueSize);
    }
    job.status = 'queued';
    job.attempts = 0;
    job.availableAt = ts;
    job.updatedAt = ts;
    job.failedAt = undefined;
    job.lastError = undefined;
    job.lockedBy = undefined;
    job.leaseExpiresAt = undefined;
    job.seq = ++this.seqCounter;
    const idx = this.deadLetterOrder.indexOf(jobId);
    if (idx >= 0) this.deadLetterOrder.splice(idx, 1);
    return cloneJob(job);
  }

  async stats(): Promise<QueueStats> {
    this.assertOpen();
    this.reclaimExpiredLeases(this.now());
    let queued = 0;
    let running = 0;
    let completed = 0;
    let deadLetter = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued') queued++;
      else if (job.status === 'running') running++;
      else if (job.status === 'completed') completed++;
      else if (job.status === 'dead_letter') deadLetter++;
    }
    return {
      queued,
      running,
      completed,
      deadLetter,
      maxQueueSize: this.maxQueueSize,
      maxConcurrency: this.maxConcurrency,
    };
  }

  async health(): Promise<HealthStatus> {
    const start = process.hrtime.bigint();
    if (this.closed) {
      return { ok: false, backend: this.backend, latencyMs: elapsedMs(start), error: 'Job queue is closed' };
    }
    const stats = await this.stats();
    return {
      ok: true,
      backend: this.backend,
      latencyMs: elapsedMs(start),
      details: { ...stats },
    };
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

// ── LocalDatabaseAdapter ────────────────────────────────────────────────────

let sqlJsPromise: Promise<SqlJsStatic> | null = null;
function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const require = createRequire(import.meta.url);
    const wasmPath = resolve(dirname(require.resolve('sql.js')), 'sql-wasm.wasm');
    sqlJsPromise = initSqlJs({ locateFile: () => wasmPath });
  }
  return sqlJsPromise;
}

function validateSqlAndParams(sql: string, params: readonly SqlParam[]): SqlValue[] {
  if (typeof sql !== 'string' || sql.trim().length === 0) {
    throw new AdapterValidationError('SQL statement must be a non-empty string', 'INVALID_SQL');
  }
  const bound: SqlValue[] = [];
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (p === null || typeof p === 'string') {
      bound.push(p);
    } else if (typeof p === 'number') {
      if (!Number.isFinite(p)) {
        throw new AdapterValidationError(`SQL parameter at index ${i} must be a finite number`, 'INVALID_PARAM');
      }
      bound.push(p);
    } else if (p instanceof Uint8Array) {
      bound.push(p);
    } else {
      throw new AdapterValidationError(
        `SQL parameter at index ${i} has unsupported type "${typeof p}" (allowed: string | number | Uint8Array | null)`,
        'INVALID_PARAM',
      );
    }
  }
  return bound;
}

const MIGRATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS _schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`;

export interface LocalDatabaseAdapterOptions {
  /** SQLite file path, or ':memory:' (default) for ephemeral databases. */
  filename?: string;
}

/**
 * SQLite-backed DatabaseAdapter (via sql.js WASM) with strict parameterized
 * queries, serialized transactions, migration version tracking, health probe,
 * and atomic file persistence when backed by disk.
 */
export class LocalDatabaseAdapter implements DatabaseAdapter {
  readonly backend = 'sqlite';
  private readonly rawDb: Database;
  private readonly filename: string;
  private readonly isMemory: boolean;
  private closed = false;
  private dirty = false;
  private inTransaction = false;
  private txTail: Promise<void> = Promise.resolve();

  private constructor(rawDb: Database, filename: string) {
    this.rawDb = rawDb;
    this.filename = filename;
    this.isMemory = filename === ':memory:';
    this.rawDb.run('PRAGMA foreign_keys = ON;');
    this.rawDb.run(MIGRATIONS_TABLE_SQL);
  }

  static async create(options: LocalDatabaseAdapterOptions = {}): Promise<LocalDatabaseAdapter> {
    const SQL = await loadSqlJs();
    const rawFilename = options.filename?.trim() || ':memory:';
    const isMemory = rawFilename === ':memory:';
    const filename = isMemory ? ':memory:' : resolve(rawFilename);
    let rawDb: Database;
    if (!isMemory && existsSync(filename)) {
      rawDb = new SQL.Database(readFileSync(filename));
    } else {
      rawDb = new SQL.Database();
    }
    return new LocalDatabaseAdapter(rawDb, filename);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('LocalDatabaseAdapter is closed');
    }
  }

  private flushIfNeeded(): void {
    if (this.isMemory || !this.dirty || this.inTransaction) return;
    atomicWriteFileSync(this.filename, Buffer.from(this.rawDb.export()), { mode: 0o600 });
    this.dirty = false;
  }

  private runQuery<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): QueryResult<T> {
    this.assertOpen();
    const bound = validateSqlAndParams(sql, params);
    const stmt = this.rawDb.prepare(sql);
    try {
      stmt.bind(bound);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return { rows, rowCount: rows.length };
    } finally {
      stmt.free();
    }
  }

  private runExecute(sql: string, params: readonly SqlParam[] = []): ExecuteResult {
    this.assertOpen();
    const bound = validateSqlAndParams(sql, params);
    const stmt = this.rawDb.prepare(sql);
    try {
      stmt.bind(bound);
      stmt.step();
    } finally {
      stmt.free();
    }
    const changes = this.rawDb.getRowsModified();
    this.dirty = true;
    this.flushIfNeeded();
    return { changes };
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<QueryResult<T>> {
    return this.runQuery<T>(sql, params);
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<ExecuteResult> {
    return this.runExecute(sql, params);
  }

  async transaction<T>(fn: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
    this.assertOpen();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const prev = this.txTail;
    this.txTail = prev.then(() => gate);
    await prev;

    try {
      this.assertOpen();
      this.rawDb.run('BEGIN;');
      this.inTransaction = true;
      const tx: DatabaseTransaction = {
        query: async <R extends Record<string, unknown> = Record<string, unknown>>(
          sql: string,
          params: readonly SqlParam[] = [],
        ) => this.runQuery<R>(sql, params),
        execute: async (sql: string, params: readonly SqlParam[] = []) => this.runExecute(sql, params),
      };
      try {
        const result = await fn(tx);
        this.rawDb.run('COMMIT;');
        this.inTransaction = false;
        this.flushIfNeeded();
        return result;
      } catch (err) {
        try {
          this.rawDb.run('ROLLBACK;');
        } catch {
          // Ignore rollback failure if transaction already aborted by SQLite.
        }
        this.inTransaction = false;
        this.dirty = false;
        throw err;
      }
    } finally {
      release();
    }
  }

  async getSchemaVersion(): Promise<number> {
    this.assertOpen();
    const res = this.runQuery<{ version: number | null }>('SELECT MAX(version) AS version FROM _schema_migrations;');
    const v = res.rows[0]?.version;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  }

  async applyMigrations(migrations: readonly Migration[]): Promise<MigrationResult> {
    this.assertOpen();
    const seen = new Set<number>();
    for (const m of migrations) {
      assertPositiveInt(m.version, 'Migration.version');
      if (seen.has(m.version)) {
        throw new AdapterValidationError(`Duplicate migration version ${m.version}`, 'INVALID_MIGRATION');
      }
      seen.add(m.version);
      if (!m.name || typeof m.name !== 'string') {
        throw new AdapterValidationError(`Migration ${m.version} must have a non-empty name`, 'INVALID_MIGRATION');
      }
      if (!m.sql || typeof m.sql !== 'string') {
        throw new AdapterValidationError(`Migration ${m.version} must have non-empty SQL`, 'INVALID_MIGRATION');
      }
    }

    const sorted = [...migrations].sort((a, b) => a.version - b.version);
    const existingRes = this.runQuery<{ version: number }>('SELECT version FROM _schema_migrations;');
    const appliedSet = new Set(existingRes.rows.map((r) => r.version));
    const applied: number[] = [];

    for (const migration of sorted) {
      if (appliedSet.has(migration.version)) continue;
      await this.transaction(async (tx) => {
        this.rawDb.exec(migration.sql);
        this.dirty = true;
        await tx.execute(
          'INSERT INTO _schema_migrations (version, name, applied_at) VALUES (?, ?, ?);',
          [migration.version, migration.name, new Date().toISOString()],
        );
      });
      applied.push(migration.version);
      appliedSet.add(migration.version);
    }

    return { applied, currentVersion: await this.getSchemaVersion() };
  }

  async health(): Promise<HealthStatus> {
    const start = process.hrtime.bigint();
    if (this.closed) {
      return { ok: false, backend: this.backend, latencyMs: elapsedMs(start), error: 'Database adapter is closed' };
    }
    try {
      const probe = this.runQuery<{ ok: number }>('SELECT 1 AS ok;');
      const schemaVersion = await this.getSchemaVersion();
      return {
        ok: probe.rows[0]?.ok === 1,
        backend: this.backend,
        latencyMs: elapsedMs(start),
        details: {
          mode: this.isMemory ? 'memory' : 'file',
          schemaVersion,
        },
      };
    } catch (err) {
      return {
        ok: false,
        backend: this.backend,
        latencyMs: elapsedMs(start),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.flushIfNeeded();
    this.closed = true;
    this.rawDb.close();
  }
}
