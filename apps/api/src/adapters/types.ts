// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pluggable infrastructure adapter contracts for object storage, database,
 * and job queue backends. Zero external runtime dependencies are required by
 * these interfaces so production Postgres/Redis/S3 drivers can be registered
 * without coupling core code to any specific vendor SDK.
 */

export type StorageBackendKind = 'local' | 's3';
export type DatabaseBackendKind = 'sqlite' | 'postgres';
export type QueueBackendKind = 'memory' | 'redis';

export type AdapterComponent = 'storage' | 'database' | 'queue';

export interface HealthStatus {
  ok: boolean;
  backend: string;
  latencyMs: number;
  details?: Record<string, unknown>;
  error?: string;
}

export interface AdapterLifecycle {
  readonly backend: string;
  health(): Promise<HealthStatus>;
  close(): Promise<void>;
}

// ── Object Store ────────────────────────────────────────────────────────────

export interface PutObjectOptions {
  contentType?: string;
  metadata?: Record<string, string>;
  /** Optional per-call size ceiling in bytes (capped by the store's own limit). */
  maxBytes?: number;
}

export interface ObjectMetadata {
  key: string;
  size: number;
  /** SHA-256 hex digest of the stored object bytes. */
  etag: string;
  contentType: string;
  updatedAt: string;
  metadata?: Record<string, string>;
}

export interface ObjectGetResult {
  data: Uint8Array;
  metadata: ObjectMetadata;
}

export interface ListObjectsOptions {
  limit?: number;
}

export interface ObjectStoreAdapter extends AdapterLifecycle {
  put(key: string, data: Uint8Array | string, options?: PutObjectOptions): Promise<ObjectMetadata>;
  get(key: string): Promise<ObjectGetResult | null>;
  head(key: string): Promise<ObjectMetadata | null>;
  delete(key: string): Promise<boolean>;
  list(prefix?: string, options?: ListObjectsOptions): Promise<ObjectMetadata[]>;
}

// ── Database ────────────────────────────────────────────────────────────────

export type SqlParam = string | number | Uint8Array | null;

export interface QueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface ExecuteResult {
  changes: number;
}

export interface DatabaseTransaction {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[],
  ): Promise<QueryResult<T>>;
  execute(sql: string, params?: readonly SqlParam[]): Promise<ExecuteResult>;
}

export interface Migration {
  /** Strictly positive, unique integer migration version. */
  version: number;
  name: string;
  sql: string;
}

export interface MigrationResult {
  applied: number[];
  currentVersion: number;
}

export interface DatabaseAdapter extends AdapterLifecycle, DatabaseTransaction {
  transaction<T>(fn: (tx: DatabaseTransaction) => Promise<T>): Promise<T>;
  getSchemaVersion(): Promise<number>;
  applyMigrations(migrations: readonly Migration[]): Promise<MigrationResult>;
}

// ── Job Queue ───────────────────────────────────────────────────────────────

export type JobStatus = 'queued' | 'running' | 'completed' | 'dead_letter';

export interface JobRecord<T = unknown> {
  id: string;
  type: string;
  payload: T;
  status: JobStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  idempotencyKey?: string;
  availableAt: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  failedAt?: number;
  lockedBy?: string;
  leaseExpiresAt?: number;
  lastError?: string;
}

export interface EnqueueOptions {
  idempotencyKey?: string;
  maxAttempts?: number;
  delayMs?: number;
  priority?: number;
}

export interface ClaimOptions {
  types?: readonly string[];
  leaseMs?: number;
}

export interface NackOptions {
  workerId?: string;
  retryable?: boolean;
}

export type NackDisposition = 'retried' | 'dead_letter' | 'missing' | 'not_leased';

export interface NackResult {
  job: JobRecord | null;
  disposition: NackDisposition;
}

export interface QueueStats {
  queued: number;
  running: number;
  completed: number;
  deadLetter: number;
  maxQueueSize: number;
  maxConcurrency: number;
}

export interface JobQueueAdapter extends AdapterLifecycle {
  enqueue<T = unknown>(type: string, payload: T, options?: EnqueueOptions): Promise<JobRecord<T>>;
  claim<T = unknown>(workerId: string, options?: ClaimOptions): Promise<JobRecord<T> | null>;
  ack(jobId: string, workerId?: string): Promise<boolean>;
  nack(jobId: string, error: string, options?: NackOptions): Promise<NackResult>;
  get<T = unknown>(jobId: string): Promise<JobRecord<T> | null>;
  listDeadLetters(limit?: number): Promise<JobRecord[]>;
  requeueDeadLetter(jobId: string): Promise<JobRecord | null>;
  stats(): Promise<QueueStats>;
}

// ── Bundle & Errors ─────────────────────────────────────────────────────────

export interface AdapterBundle {
  storage: ObjectStoreAdapter;
  db: DatabaseAdapter;
  queue: JobQueueAdapter;
  health(): Promise<{
    ok: boolean;
    storage: HealthStatus;
    db: HealthStatus;
    queue: HealthStatus;
  }>;
  close(): Promise<void>;
}

export class AdapterConfigError extends Error {
  readonly code: string;
  readonly component: AdapterComponent;
  readonly backend: string;
  readonly missingVars: string[];

  constructor(
    message: string,
    opts: {
      code: string;
      component: AdapterComponent;
      backend: string;
      missingVars?: string[];
    },
  ) {
    super(message);
    this.name = 'AdapterConfigError';
    this.code = opts.code;
    this.component = opts.component;
    this.backend = opts.backend;
    this.missingVars = opts.missingVars ?? [];
  }
}

export class AdapterValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'AdapterValidationError';
    this.code = code;
  }
}

export class QueueCapacityError extends Error {
  readonly code = 'QUEUE_FULL';
  readonly maxQueueSize: number;

  constructor(maxQueueSize: number) {
    super(`Job queue capacity exceeded (maxQueueSize=${maxQueueSize})`);
    this.name = 'QueueCapacityError';
    this.maxQueueSize = maxQueueSize;
  }
}
