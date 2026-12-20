// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Environment-driven adapter registry for Breadbox infrastructure backends.
 *
 * Reads STORAGE_BACKEND (local|s3), DB_BACKEND (sqlite|postgres), and
 * QUEUE_BACKEND (memory|redis). Fails fast with actionable AdapterConfigError
 * messages when an external backend is selected without required connection
 * env vars or without a registered adapter plugin — never silently falling
 * back to local/in-memory implementations.
 */
import { resolve } from 'node:path';
import { InMemoryJobQueue, LocalDatabaseAdapter, LocalObjectStore } from './localAdapters.js';
import {
  AdapterConfigError,
  type AdapterBundle,
  type AdapterComponent,
  type DatabaseAdapter,
  type DatabaseBackendKind,
  type JobQueueAdapter,
  type ObjectStoreAdapter,
  type QueueBackendKind,
  type StorageBackendKind,
} from './types.js';

export type StorageAdapterFactory = (env: NodeJS.ProcessEnv) => Promise<ObjectStoreAdapter> | ObjectStoreAdapter;
export type DatabaseAdapterFactory = (env: NodeJS.ProcessEnv) => Promise<DatabaseAdapter> | DatabaseAdapter;
export type QueueAdapterFactory = (env: NodeJS.ProcessEnv) => Promise<JobQueueAdapter> | JobQueueAdapter;

const STORAGE_BACKENDS: readonly StorageBackendKind[] = ['local', 's3'];
const DB_BACKENDS: readonly DatabaseBackendKind[] = ['sqlite', 'postgres'];
const QUEUE_BACKENDS: readonly QueueBackendKind[] = ['memory', 'redis'];

function readBackend<T extends string>(
  env: NodeJS.ProcessEnv,
  envKey: string,
  defaultValue: T,
  allowed: readonly T[],
  component: AdapterComponent,
): T {
  const raw = env[envKey]?.trim().toLowerCase();
  if (!raw) return defaultValue;
  if ((allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  throw new AdapterConfigError(
    `Invalid ${envKey}="${env[envKey]}". Expected one of: ${allowed.join(', ')}.`,
    { code: 'INVALID_BACKEND', component, backend: raw },
  );
}

function parseOptionalPositiveInt(
  env: NodeJS.ProcessEnv,
  envKey: string,
  component: AdapterComponent,
  backend: string,
): number | undefined {
  const raw = env[envKey]?.trim();
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new AdapterConfigError(
      `Invalid ${envKey}="${raw}". Expected a positive integer.`,
      { code: 'INVALID_ENV_VALUE', component, backend },
    );
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new AdapterConfigError(
      `Invalid ${envKey}="${raw}". Expected a positive integer.`,
      { code: 'INVALID_ENV_VALUE', component, backend },
    );
  }
  return value;
}

function parseOptionalNonNegativeInt(
  env: NodeJS.ProcessEnv,
  envKey: string,
  component: AdapterComponent,
  backend: string,
): number | undefined {
  const raw = env[envKey]?.trim();
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new AdapterConfigError(
      `Invalid ${envKey}="${raw}". Expected a non-negative integer.`,
      { code: 'INVALID_ENV_VALUE', component, backend },
    );
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AdapterConfigError(
      `Invalid ${envKey}="${raw}". Expected a non-negative integer.`,
      { code: 'INVALID_ENV_VALUE', component, backend },
    );
  }
  return value;
}

function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = '***';
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return '<invalid-url>';
  }
}

function validateUrlScheme(
  envKey: string,
  rawUrl: string,
  allowedSchemes: readonly string[],
  component: AdapterComponent,
  backend: string,
): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AdapterConfigError(
      `${envKey} is not a valid URL. Expected scheme: ${allowedSchemes.join(' or ')}.`,
      { code: 'INVALID_CONNECTION_URL', component, backend },
    );
  }
  if (!allowedSchemes.includes(parsed.protocol)) {
    throw new AdapterConfigError(
      `Invalid ${envKey} protocol "${parsed.protocol}" (${redactUrl(rawUrl)}). Expected: ${allowedSchemes.join(' or ')}.`,
      { code: 'INVALID_CONNECTION_URL', component, backend },
    );
  }
}

export class EnvAdapterRegistry {
  private readonly storageFactories = new Map<string, StorageAdapterFactory>();
  private readonly dbFactories = new Map<string, DatabaseAdapterFactory>();
  private readonly queueFactories = new Map<string, QueueAdapterFactory>();

  constructor() {
    this.storageFactories.set('local', (env) => {
      const rootDir = env.STORAGE_LOCAL_DIR?.trim() || resolve(process.cwd(), '.data/objects');
      const maxBytes = parseOptionalPositiveInt(env, 'STORAGE_MAX_BYTES', 'storage', 'local');
      return new LocalObjectStore({ rootDir, ...(maxBytes !== undefined ? { maxBytes } : {}) });
    });

    this.dbFactories.set('sqlite', (env) => {
      const filename = env.DATABASE_PATH?.trim() || env.SQLITE_PATH?.trim() || resolve(process.cwd(), '.data/breadbox.sqlite');
      return LocalDatabaseAdapter.create({ filename });
    });

    this.queueFactories.set('memory', (env) => {
      const maxQueueSize = parseOptionalPositiveInt(env, 'QUEUE_MAX_SIZE', 'queue', 'memory');
      const maxConcurrency = parseOptionalPositiveInt(env, 'QUEUE_MAX_CONCURRENCY', 'queue', 'memory');
      const defaultMaxAttempts = parseOptionalPositiveInt(env, 'QUEUE_MAX_ATTEMPTS', 'queue', 'memory');
      const baseBackoffMs = parseOptionalNonNegativeInt(env, 'QUEUE_BASE_BACKOFF_MS', 'queue', 'memory');
      const maxBackoffMs = parseOptionalNonNegativeInt(env, 'QUEUE_MAX_BACKOFF_MS', 'queue', 'memory');
      return new InMemoryJobQueue({
        ...(maxQueueSize !== undefined ? { maxQueueSize } : {}),
        ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
        ...(defaultMaxAttempts !== undefined ? { defaultMaxAttempts } : {}),
        ...(baseBackoffMs !== undefined ? { baseBackoffMs } : {}),
        ...(maxBackoffMs !== undefined ? { maxBackoffMs } : {}),
      });
    });
  }

  registerStorage(kind: StorageBackendKind, factory: StorageAdapterFactory): this {
    this.storageFactories.set(kind, factory);
    return this;
  }

  registerDatabase(kind: DatabaseBackendKind, factory: DatabaseAdapterFactory): this {
    this.dbFactories.set(kind, factory);
    return this;
  }

  registerQueue(kind: QueueBackendKind, factory: QueueAdapterFactory): this {
    this.queueFactories.set(kind, factory);
    return this;
  }

  private async resolveStorage(env: NodeJS.ProcessEnv): Promise<ObjectStoreAdapter> {
    const kind = readBackend<StorageBackendKind>(env, 'STORAGE_BACKEND', 'local', STORAGE_BACKENDS, 'storage');
    if (kind === 's3') {
      const missingVars: string[] = [];
      if (!env.S3_BUCKET?.trim()) missingVars.push('S3_BUCKET');
      if (!env.S3_REGION?.trim() && !env.AWS_REGION?.trim()) missingVars.push('S3_REGION (or AWS_REGION)');
      if (missingVars.length > 0) {
        throw new AdapterConfigError(
          `STORAGE_BACKEND=s3 is missing required environment variable(s): ${missingVars.join(', ')}. Set them or switch STORAGE_BACKEND=local.`,
          { code: 'MISSING_ENV_VARS', component: 'storage', backend: 's3', missingVars },
        );
      }
      if (env.S3_ENDPOINT?.trim()) {
        validateUrlScheme('S3_ENDPOINT', env.S3_ENDPOINT.trim(), ['http:', 'https:'], 'storage', 's3');
      }
      const factory = this.storageFactories.get('s3');
      if (!factory) {
        throw new AdapterConfigError(
          'STORAGE_BACKEND=s3 is configured, but no "s3" ObjectStoreAdapter plugin is registered with EnvAdapterRegistry. Register an S3 adapter plugin via registry.registerStorage("s3", factory) or set STORAGE_BACKEND=local.',
          { code: 'PLUGIN_NOT_REGISTERED', component: 'storage', backend: 's3' },
        );
      }
      return factory(env);
    }

    const factory = this.storageFactories.get('local');
    if (!factory) {
      throw new AdapterConfigError('No "local" ObjectStoreAdapter factory registered.', {
        code: 'PLUGIN_NOT_REGISTERED',
        component: 'storage',
        backend: 'local',
      });
    }
    return factory(env);
  }

  private async resolveDatabase(env: NodeJS.ProcessEnv): Promise<DatabaseAdapter> {
    const kind = readBackend<DatabaseBackendKind>(env, 'DB_BACKEND', 'sqlite', DB_BACKENDS, 'database');
    if (kind === 'postgres') {
      const databaseUrl = env.DATABASE_URL?.trim();
      if (!databaseUrl) {
        throw new AdapterConfigError(
          'DB_BACKEND=postgres is missing required environment variable: DATABASE_URL. Set DATABASE_URL=postgres://... or switch DB_BACKEND=sqlite.',
          { code: 'MISSING_ENV_VARS', component: 'database', backend: 'postgres', missingVars: ['DATABASE_URL'] },
        );
      }
      validateUrlScheme('DATABASE_URL', databaseUrl, ['postgres:', 'postgresql:'], 'database', 'postgres');
      const factory = this.dbFactories.get('postgres');
      if (!factory) {
        throw new AdapterConfigError(
          `DB_BACKEND=postgres is configured (${redactUrl(databaseUrl)}), but no "postgres" DatabaseAdapter plugin is registered with EnvAdapterRegistry. Register a Postgres adapter plugin via registry.registerDatabase("postgres", factory) or set DB_BACKEND=sqlite.`,
          { code: 'PLUGIN_NOT_REGISTERED', component: 'database', backend: 'postgres' },
        );
      }
      return factory(env);
    }

    const factory = this.dbFactories.get('sqlite');
    if (!factory) {
      throw new AdapterConfigError('No "sqlite" DatabaseAdapter factory registered.', {
        code: 'PLUGIN_NOT_REGISTERED',
        component: 'database',
        backend: 'sqlite',
      });
    }
    return factory(env);
  }

  private async resolveQueue(env: NodeJS.ProcessEnv): Promise<JobQueueAdapter> {
    const kind = readBackend<QueueBackendKind>(env, 'QUEUE_BACKEND', 'memory', QUEUE_BACKENDS, 'queue');
    if (kind === 'redis') {
      const redisUrl = env.REDIS_URL?.trim();
      if (!redisUrl) {
        throw new AdapterConfigError(
          'QUEUE_BACKEND=redis is missing required environment variable: REDIS_URL. Set REDIS_URL=redis://... or switch QUEUE_BACKEND=memory.',
          { code: 'MISSING_ENV_VARS', component: 'queue', backend: 'redis', missingVars: ['REDIS_URL'] },
        );
      }
      validateUrlScheme('REDIS_URL', redisUrl, ['redis:', 'rediss:'], 'queue', 'redis');
      const factory = this.queueFactories.get('redis');
      if (!factory) {
        throw new AdapterConfigError(
          `QUEUE_BACKEND=redis is configured (${redactUrl(redisUrl)}), but no "redis" JobQueueAdapter plugin is registered with EnvAdapterRegistry. Register a Redis adapter plugin via registry.registerQueue("redis", factory) or set QUEUE_BACKEND=memory.`,
          { code: 'PLUGIN_NOT_REGISTERED', component: 'queue', backend: 'redis' },
        );
      }
      return factory(env);
    }

    const factory = this.queueFactories.get('memory');
    if (!factory) {
      throw new AdapterConfigError('No "memory" JobQueueAdapter factory registered.', {
        code: 'PLUGIN_NOT_REGISTERED',
        component: 'queue',
        backend: 'memory',
      });
    }
    return factory(env);
  }

  async create(env: NodeJS.ProcessEnv = process.env): Promise<AdapterBundle> {
    let storage: ObjectStoreAdapter | undefined;
    let db: DatabaseAdapter | undefined;
    let queue: JobQueueAdapter | undefined;
    try {
      storage = await this.resolveStorage(env);
      db = await this.resolveDatabase(env);
      queue = await this.resolveQueue(env);
    } catch (err) {
      // Clean up any adapters already initialized before rethrowing.
      await Promise.allSettled([queue?.close(), db?.close(), storage?.close()]);
      throw err;
    }

    const resolvedStorage = storage;
    const resolvedDb = db;
    const resolvedQueue = queue;

    return {
      storage: resolvedStorage,
      db: resolvedDb,
      queue: resolvedQueue,
      async health() {
        const [storageHealth, dbHealth, queueHealth] = await Promise.all([
          resolvedStorage.health(),
          resolvedDb.health(),
          resolvedQueue.health(),
        ]);
        return {
          ok: storageHealth.ok && dbHealth.ok && queueHealth.ok,
          storage: storageHealth,
          db: dbHealth,
          queue: queueHealth,
        };
      },
      async close() {
        const results = await Promise.allSettled([
          resolvedQueue.close(),
          resolvedDb.close(),
          resolvedStorage.close(),
        ]);
        const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (rejected) throw rejected.reason;
      },
    };
  }
}

export async function createAdaptersFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  registry: EnvAdapterRegistry = new EnvAdapterRegistry(),
): Promise<AdapterBundle> {
  return registry.create(env);
}
