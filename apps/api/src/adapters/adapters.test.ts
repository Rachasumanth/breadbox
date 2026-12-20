// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdapterConfigError,
  AdapterValidationError,
  EnvAdapterRegistry,
  InMemoryJobQueue,
  LocalDatabaseAdapter,
  LocalObjectStore,
  QueueCapacityError,
  createAdaptersFromEnv,
  type DatabaseAdapter,
  type JobQueueAdapter,
  type ObjectStoreAdapter,
} from './index.js';

const tempDirs: string[] = [];
function makeTempDir(prefix = 'breadbox-adapters-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('LocalObjectStore', () => {
  it('supports put/get/head/list/delete with SHA-256 ETag and content-type metadata', async () => {
    const rootDir = makeTempDir();
    const store = new LocalObjectStore({ rootDir });

    const payload = JSON.stringify({ board: 'esp32', ok: true });
    const expectedEtag = createHash('sha256').update(payload, 'utf8').digest('hex');

    const meta = await store.put('projects/p1/manifest.json', payload, {
      metadata: { author: 'ada' },
    });
    expect(meta.key).toBe('projects/p1/manifest.json');
    expect(meta.size).toBe(Buffer.byteLength(payload, 'utf8'));
    expect(meta.etag).toBe(expectedEtag);
    expect(meta.contentType).toBe('application/json');
    expect(meta.metadata).toEqual({ author: 'ada' });

    const head = await store.head('projects/p1/manifest.json');
    expect(head).toEqual(meta);

    const fetched = await store.get('projects/p1/manifest.json');
    expect(fetched).not.toBeNull();
    expect(Buffer.from(fetched!.data).toString('utf8')).toBe(payload);
    expect(fetched!.metadata).toEqual(meta);

    // Override atomically with explicit content-type and binary data
    const bin = new Uint8Array([0, 1, 2, 3, 255]);
    const meta2 = await store.put('projects/p1/firmware.bin', bin, {
      contentType: 'application/x-firmware',
    });
    expect(meta2.contentType).toBe('application/x-firmware');
    expect(meta2.etag).toBe(createHash('sha256').update(bin).digest('hex'));

    // Ensure no leftover temp files remain anywhere in objects/ or meta/
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const p = join(dir, entry.name);
        return entry.isDirectory() ? walk(p) : [entry.name];
      });
    expect(walk(rootDir).some((n) => n.includes('.tmp-'))).toBe(false);

    await store.put('other/readme.txt', 'hello');
    const prefixed = await store.list('projects/p1/');
    expect(prefixed.map((m) => m.key)).toEqual(['projects/p1/firmware.bin', 'projects/p1/manifest.json']);
    const limited = await store.list('', { limit: 2 });
    expect(limited).toHaveLength(2);

    expect(await store.delete('projects/p1/manifest.json')).toBe(true);
    expect(await store.delete('projects/p1/manifest.json')).toBe(false);
    expect(await store.get('projects/p1/manifest.json')).toBeNull();
    expect(await store.head('projects/p1/manifest.json')).toBeNull();

    const health = await store.health();
    expect(health.ok).toBe(true);
    expect(health.backend).toBe('local');
    await store.close();
    await store.close(); // idempotent

    expect((await store.health()).ok).toBe(false);
    await expect(store.put('a.txt', 'x')).rejects.toThrow(/closed/i);
  });

  it('rejects path traversal, invalid keys, and percent-encoded escapes', async () => {
    const store = new LocalObjectStore({ rootDir: makeTempDir() });
    const badKeys = [
      '',
      '.',
      '..',
      '../secret.txt',
      'a/../../secret.txt',
      '/etc/passwd',
      'a/b/',
      'a//b',
      'a\\b',
      'C:/Windows/System32/cmd.exe',
      'foo\0bar',
      'foo\nbar',
      '%2e%2e/secret.txt',
      'a/%2E%2E/b',
      'a%5cb',
      '%00bad',
    ];
    for (const key of badKeys) {
      await expect(store.put(key, 'bad')).rejects.toBeInstanceOf(AdapterValidationError);
      await expect(store.get(key)).rejects.toBeInstanceOf(AdapterValidationError);
      await expect(store.delete(key)).rejects.toBeInstanceOf(AdapterValidationError);
    }
    await expect(store.list('../')).rejects.toBeInstanceOf(AdapterValidationError);
    await expect(store.list('/')).rejects.toBeInstanceOf(AdapterValidationError);
    await store.close();
  });

  it('rejects symlink targets and escaping symlink parent directories', async () => {
    const rootDir = makeTempDir();
    const outsideDir = makeTempDir('outside-');
    const outsideFile = join(outsideDir, 'secret.txt');
    writeFileSync(outsideFile, 'top-secret');

    const store = new LocalObjectStore({ rootDir });
    const objectsDir = join(rootDir, 'objects');
    symlinkSync(outsideFile, join(objectsDir, 'link.txt'));
    symlinkSync(outsideDir, join(objectsDir, 'escape-dir'));

    await expect(store.get('link.txt')).rejects.toMatchObject({ code: 'PATH_TRAVERSAL' });
    await expect(store.put('link.txt', 'overwrite')).rejects.toMatchObject({ code: 'PATH_TRAVERSAL' });
    await expect(store.put('escape-dir/nested.txt', 'pwn')).rejects.toMatchObject({ code: 'PATH_TRAVERSAL' });
    await store.close();
  });

  it('enforces store-level and per-call maxBytes limits', async () => {
    const store = new LocalObjectStore({ rootDir: makeTempDir(), maxBytes: 10 });
    await expect(store.put('big.bin', new Uint8Array(11))).rejects.toMatchObject({ code: 'OBJECT_TOO_LARGE' });
    await expect(store.put('med.bin', new Uint8Array(6), { maxBytes: 5 })).rejects.toMatchObject({
      code: 'OBJECT_TOO_LARGE',
    });
    const ok = await store.put('small.bin', new Uint8Array(10));
    expect(ok.size).toBe(10);
    await store.close();
  });
});

describe('InMemoryJobQueue', () => {
  it('supports priority ordering, FIFO tie-breaking, delayMs, and type filtering', async () => {
    let now = 1_000;
    const queue = new InMemoryJobQueue({ now: () => now });

    const low = await queue.enqueue('build', { id: 1 }, { priority: 1 });
    const hi1 = await queue.enqueue('build', { id: 2 }, { priority: 10 });
    const hi2 = await queue.enqueue('sim', { id: 3 }, { priority: 10 });
    const delayed = await queue.enqueue('build', { id: 4 }, { priority: 100, delayMs: 500 });

    const c1 = await queue.claim('w1', { types: ['sim'] });
    expect(c1?.id).toBe(hi2.id);

    const c2 = await queue.claim('w1');
    expect(c2?.id).toBe(hi1.id);

    // Delayed job is not yet claimable
    const c3 = await queue.claim('w1');
    expect(c3?.id).toBe(low.id);

    expect(await queue.claim('w1')).toBeNull();

    now = 1_500;
    const c4 = await queue.claim('w1');
    expect(c4?.id).toBe(delayed.id);

    expect(await queue.ack(c1!.id, 'w1')).toBe(true);
    expect(await queue.ack(c2!.id, 'wrong-worker')).toBe(false);
    expect(await queue.ack(c2!.id, 'w1')).toBe(true);
    await queue.close();
  });

  it('retries with exponential backoff and moves exhausted jobs to dead-letter queue', async () => {
    let now = 10_000;
    const queue = new InMemoryJobQueue({
      now: () => now,
      defaultMaxAttempts: 3,
      baseBackoffMs: 100,
      backoffMultiplier: 2,
      maxBackoffMs: 500,
    });

    const job = await queue.enqueue('compile', { projectId: 'p1' });

    // Attempt 1 -> nack -> backoff 100ms
    const a1 = await queue.claim('w1');
    expect(a1?.attempts).toBe(1);
    const n1 = await queue.nack(job.id, 'transient-1', { workerId: 'w1' });
    expect(n1.disposition).toBe('retried');
    expect(n1.job?.availableAt).toBe(10_100);
    expect(await queue.claim('w1')).toBeNull();

    // Attempt 2 -> nack -> backoff 200ms
    now = 10_100;
    const a2 = await queue.claim('w1');
    expect(a2?.attempts).toBe(2);
    const n2 = await queue.nack(job.id, 'transient-2', { workerId: 'w1' });
    expect(n2.disposition).toBe('retried');
    expect(n2.job?.availableAt).toBe(10_300);

    // Attempt 3 -> nack -> dead_letter
    now = 10_300;
    const a3 = await queue.claim('w1');
    expect(a3?.attempts).toBe(3);
    const n3 = await queue.nack(job.id, 'fatal-3', { workerId: 'w1' });
    expect(n3.disposition).toBe('dead_letter');
    expect(n3.job?.status).toBe('dead_letter');
    expect(n3.job?.lastError).toBe('fatal-3');

    const dlq = await queue.listDeadLetters();
    expect(dlq).toHaveLength(1);
    expect(dlq[0].id).toBe(job.id);

    // Non-retryable nack skips straight to DLQ
    const nr = await queue.enqueue('compile', { projectId: 'p2' }, { maxAttempts: 5 });
    await queue.claim('w1');
    const nrRes = await queue.nack(nr.id, 'bad-input', { workerId: 'w1', retryable: false });
    expect(nrRes.disposition).toBe('dead_letter');

    // Requeue dead letter resets attempts
    const requeued = await queue.requeueDeadLetter(job.id);
    expect(requeued?.status).toBe('queued');
    expect(requeued?.attempts).toBe(0);
    expect((await queue.listDeadLetters()).map((j) => j.id)).toEqual([nr.id]);

    // Wrong worker cannot nack
    const claimedAgain = await queue.claim('w2');
    const wrong = await queue.nack(claimedAgain!.id, 'oops', { workerId: 'w1' });
    expect(wrong.disposition).toBe('not_leased');
    expect((await queue.nack('missing-id', 'oops')).disposition).toBe('missing');

    await queue.close();
  });

  it('reclaims expired leases and enforces idempotency, queue cap, concurrency cap, and DLQ cap', async () => {
    let now = 0;
    const queue = new InMemoryJobQueue({
      now: () => now,
      maxQueueSize: 2,
      maxConcurrency: 1,
      defaultLeaseMs: 1_000,
      defaultMaxAttempts: 2,
      baseBackoffMs: 0,
      maxDeadLetters: 1,
    });

    const j1 = await queue.enqueue('task', { n: 1 }, { idempotencyKey: 'idem-1' });
    const dup = await queue.enqueue('task', { n: 999 }, { idempotencyKey: 'idem-1' });
    expect(dup.id).toBe(j1.id);
    expect(dup.payload).toEqual({ n: 1 });

    const j2 = await queue.enqueue('task', { n: 2 });
    // Idempotent retry succeeds even when queue is full
    expect((await queue.enqueue('task', { n: 1 }, { idempotencyKey: 'idem-1' })).id).toBe(j1.id);
    // New job exceeds maxQueueSize
    await expect(queue.enqueue('task', { n: 3 })).rejects.toBeInstanceOf(QueueCapacityError);

    // Concurrency cap = 1
    const c1 = await queue.claim('w1');
    expect(c1?.id).toBe(j1.id);
    expect(await queue.claim('w2')).toBeNull();

    // Expire lease -> j1 requeued (attempt 1 < maxAttempts 2, availableAt = 1_000);
    // j2 (availableAt = 0) is therefore claimed first.
    now = 1_000;
    const c2 = await queue.claim('w2');
    expect(c2?.id).toBe(j2.id);
    expect((await queue.get(j1.id))?.status).toBe('queued');
    expect((await queue.get(j1.id))?.attempts).toBe(1);

    // Move j2 straight to DLQ (non-retryable) so j1 can be reclaimed.
    await queue.nack(j2.id, 'boom', { workerId: 'w2', retryable: false });
    expect((await queue.listDeadLetters()).map((d) => d.id)).toEqual([j2.id]);

    // Reclaim j1 for attempt 2.
    const c3 = await queue.claim('w2');
    expect(c3?.id).toBe(j1.id);
    expect(c3?.attempts).toBe(2);

    // Expire lease again -> j1 dead-lettered (attempt 2 >= 2); maxDeadLetters=1 evicts j2.
    now = 2_000;
    expect(await queue.claim('w2')).toBeNull();
    expect((await queue.get(j1.id))?.status).toBe('dead_letter');

    const dlq = await queue.listDeadLetters();
    expect(dlq.map((d) => d.id)).toEqual([j1.id]);
    expect(await queue.get(j2.id)).toBeNull();

    const stats = await queue.stats();
    expect(stats).toEqual({
      queued: 0,
      running: 0,
      completed: 0,
      deadLetter: 1,
      maxQueueSize: 2,
      maxConcurrency: 1,
    });
    expect((await queue.health()).ok).toBe(true);
    await queue.close();
    expect((await queue.health()).ok).toBe(false);
    await expect(queue.enqueue('task', {})).rejects.toThrow(/closed/i);
  });
});

describe('LocalDatabaseAdapter', () => {
  it('supports parameterized queries, SQLi safety, param validation, transactions, and migrations', async () => {
    const db = await LocalDatabaseAdapter.create({ filename: ':memory:' });
    expect(await db.getSchemaVersion()).toBe(0);

    // Apply out-of-order migrations and confirm idempotency
    const res1 = await db.applyMigrations([
      { version: 2, name: 'add_notes', sql: 'ALTER TABLE items ADD COLUMN note TEXT;' },
      { version: 1, name: 'create_items', sql: 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);' },
    ]);
    expect(res1).toEqual({ applied: [1, 2], currentVersion: 2 });

    const res2 = await db.applyMigrations([
      { version: 1, name: 'create_items', sql: 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);' },
      { version: 2, name: 'add_notes', sql: 'ALTER TABLE items ADD COLUMN note TEXT;' },
    ]);
    expect(res2).toEqual({ applied: [], currentVersion: 2 });

    // Parameterized insert prevents SQL injection
    const sqli = "widget'); DROP TABLE items; --";
    const ins = await db.execute('INSERT INTO items (id, name, note) VALUES (?, ?, ?);', [1, sqli, null]);
    expect(ins.changes).toBe(1);
    const q = await db.query<{ id: number; name: string; note: string | null }>(
      'SELECT id, name, note FROM items WHERE name = ?;',
      [sqli],
    );
    expect(q.rowCount).toBe(1);
    expect(q.rows[0]).toEqual({ id: 1, name: sqli, note: null });

    // Reject invalid parameter types
    await expect(db.query('SELECT ?;', [{} as unknown as string])).rejects.toBeInstanceOf(AdapterValidationError);
    await expect(db.query('SELECT ?;', [Number.NaN])).rejects.toBeInstanceOf(AdapterValidationError);

    // Transaction rollback
    await expect(
      db.transaction(async (tx) => {
        await tx.execute('INSERT INTO items (id, name) VALUES (?, ?);', [2, 'rolled-back']);
        throw new Error('abort tx');
      }),
    ).rejects.toThrow('abort tx');
    expect((await db.query('SELECT id FROM items;')).rowCount).toBe(1);

    // Concurrent transactions serialize cleanly
    await Promise.all([
      db.transaction(async (tx) => {
        await new Promise((r) => setTimeout(r, 15));
        await tx.execute('INSERT INTO items (id, name) VALUES (?, ?);', [10, 'tx-a']);
      }),
      db.transaction(async (tx) => {
        await tx.execute('INSERT INTO items (id, name) VALUES (?, ?);', [11, 'tx-b']);
      }),
    ]);
    expect((await db.query('SELECT id FROM items;')).rowCount).toBe(3);

    // Failing migration rolls back cleanly
    await expect(
      db.applyMigrations([{ version: 3, name: 'broken', sql: 'INVALID SQL STATEMENT;' }]),
    ).rejects.toThrow();
    expect(await db.getSchemaVersion()).toBe(2);

    const health = await db.health();
    expect(health.ok).toBe(true);
    expect(health.backend).toBe('sqlite');
    expect(health.details?.schemaVersion).toBe(2);

    await db.close();
    await db.close(); // idempotent
    expect((await db.health()).ok).toBe(false);
    await expect(db.query('SELECT 1;')).rejects.toThrow(/closed/i);
  });

  it('persists file-backed SQLite database atomically across reopen', async () => {
    const dir = makeTempDir();
    const dbPath = join(dir, 'test.sqlite');
    const db1 = await LocalDatabaseAdapter.create({ filename: dbPath });
    await db1.execute('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);');
    await db1.execute('INSERT INTO kv (k, v) VALUES (?, ?);', ['hello', 'world']);
    await db1.close();

    expect(existsSync(dbPath)).toBe(true);
    expect(readdirSync(dir).some((f) => f.includes('.tmp-'))).toBe(false);

    const db2 = await LocalDatabaseAdapter.create({ filename: dbPath });
    const res = await db2.query<{ v: string }>('SELECT v FROM kv WHERE k = ?;', ['hello']);
    expect(res.rows[0]?.v).toBe('world');
    await db2.close();
  });
});

describe('EnvAdapterRegistry / createAdaptersFromEnv', () => {
  it('defaults to local/sqlite/memory and cleanly reports health and closes', async () => {
    const dir = makeTempDir();
    const bundle = await createAdaptersFromEnv({
      STORAGE_LOCAL_DIR: join(dir, 'objects'),
      DATABASE_PATH: ':memory:',
      QUEUE_MAX_SIZE: '50',
      QUEUE_MAX_CONCURRENCY: '4',
    });
    expect(bundle.storage.backend).toBe('local');
    expect(bundle.db.backend).toBe('sqlite');
    expect(bundle.queue.backend).toBe('memory');

    const health = await bundle.health();
    expect(health.ok).toBe(true);
    expect(health.queue.details?.maxQueueSize).toBe(50);
    expect(health.queue.details?.maxConcurrency).toBe(4);
    await bundle.close();
  });

  it('fails honestly for unconfigured or unregistered external backends without leaking secrets', async () => {
    const dir = makeTempDir();
    const baseEnv = { STORAGE_LOCAL_DIR: join(dir, 'objects'), DATABASE_PATH: ':memory:' };

    // Invalid backend names
    await expect(createAdaptersFromEnv({ ...baseEnv, STORAGE_BACKEND: 'gcs' })).rejects.toMatchObject({
      name: 'AdapterConfigError',
      code: 'INVALID_BACKEND',
    });
    await expect(createAdaptersFromEnv({ ...baseEnv, DB_BACKEND: 'mysql' })).rejects.toMatchObject({
      name: 'AdapterConfigError',
      code: 'INVALID_BACKEND',
    });
    await expect(createAdaptersFromEnv({ ...baseEnv, QUEUE_BACKEND: 'sqs' })).rejects.toMatchObject({
      name: 'AdapterConfigError',
      code: 'INVALID_BACKEND',
    });

    // S3 missing env vars
    await expect(createAdaptersFromEnv({ ...baseEnv, STORAGE_BACKEND: 's3' })).rejects.toMatchObject({
      code: 'MISSING_ENV_VARS',
      component: 'storage',
      backend: 's3',
      missingVars: ['S3_BUCKET', 'S3_REGION (or AWS_REGION)'],
    });
    // S3 env vars present, no plugin registered
    await expect(
      createAdaptersFromEnv({ ...baseEnv, STORAGE_BACKEND: 's3', S3_BUCKET: 'my-bucket', S3_REGION: 'us-east-1' }),
    ).rejects.toMatchObject({
      code: 'PLUGIN_NOT_REGISTERED',
      component: 'storage',
      backend: 's3',
    });

    // Postgres missing DATABASE_URL
    await expect(createAdaptersFromEnv({ ...baseEnv, DB_BACKEND: 'postgres' })).rejects.toMatchObject({
      code: 'MISSING_ENV_VARS',
      component: 'database',
      backend: 'postgres',
      missingVars: ['DATABASE_URL'],
    });
    // Postgres invalid scheme + secret redaction
    await expect(
      createAdaptersFromEnv({ ...baseEnv, DB_BACKEND: 'postgres', DATABASE_URL: 'http://user:supersecret@db/app' }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AdapterConfigError &&
        err.code === 'INVALID_CONNECTION_URL' &&
        !err.message.includes('supersecret')
      );
    });
    // Postgres valid URL, no plugin registered + secret redaction
    await expect(
      createAdaptersFromEnv({
        ...baseEnv,
        DB_BACKEND: 'postgres',
        DATABASE_URL: 'postgres://app:supersecret@db.internal:5432/breadbox',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AdapterConfigError &&
        err.code === 'PLUGIN_NOT_REGISTERED' &&
        !err.message.includes('supersecret')
      );
    });

    // Redis missing REDIS_URL
    await expect(createAdaptersFromEnv({ ...baseEnv, QUEUE_BACKEND: 'redis' })).rejects.toMatchObject({
      code: 'MISSING_ENV_VARS',
      component: 'queue',
      backend: 'redis',
      missingVars: ['REDIS_URL'],
    });
    // Redis invalid scheme
    await expect(
      createAdaptersFromEnv({ ...baseEnv, QUEUE_BACKEND: 'redis', REDIS_URL: 'https://:tokensecret@redis:6379' }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AdapterConfigError &&
        err.code === 'INVALID_CONNECTION_URL' &&
        !err.message.includes('tokensecret')
      );
    });
    // Redis valid URL, no plugin registered
    await expect(
      createAdaptersFromEnv({ ...baseEnv, QUEUE_BACKEND: 'redis', REDIS_URL: 'rediss://default:tokensecret@redis:6380' }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AdapterConfigError &&
        err.code === 'PLUGIN_NOT_REGISTERED' &&
        !err.message.includes('tokensecret')
      );
    });

    // Invalid numeric env vars
    await expect(createAdaptersFromEnv({ ...baseEnv, QUEUE_MAX_SIZE: 'abc' })).rejects.toMatchObject({
      code: 'INVALID_ENV_VALUE',
    });
    await expect(createAdaptersFromEnv({ ...baseEnv, STORAGE_MAX_BYTES: '0' })).rejects.toMatchObject({
      code: 'INVALID_ENV_VALUE',
    });
  });

  it('uses registered external adapter plugins and cleans up on partial initialization failure', async () => {
    const closeStorage = vi.fn(async () => {});
    const closeDb = vi.fn(async () => {});

    const mockStorage: ObjectStoreAdapter = {
      backend: 's3',
      put: vi.fn(),
      get: vi.fn(),
      head: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(),
      health: async () => ({ ok: true, backend: 's3', latencyMs: 1 }),
      close: closeStorage,
    };
    const mockDb: DatabaseAdapter = {
      backend: 'postgres',
      query: vi.fn(),
      execute: vi.fn(),
      transaction: vi.fn(),
      getSchemaVersion: vi.fn(),
      applyMigrations: vi.fn(),
      health: async () => ({ ok: true, backend: 'postgres', latencyMs: 1 }),
      close: closeDb,
    };
    const mockQueue: JobQueueAdapter = {
      backend: 'redis',
      enqueue: vi.fn(),
      claim: vi.fn(),
      ack: vi.fn(),
      nack: vi.fn(),
      get: vi.fn(),
      listDeadLetters: vi.fn(),
      requeueDeadLetter: vi.fn(),
      stats: vi.fn(),
      health: async () => ({ ok: true, backend: 'redis', latencyMs: 1 }),
      close: vi.fn(async () => {}),
    };

    const registry = new EnvAdapterRegistry()
      .registerStorage('s3', () => mockStorage)
      .registerDatabase('postgres', () => mockDb);

    // Queue fails -> storage & db must be closed
    await expect(
      registry.create({
        STORAGE_BACKEND: 's3',
        S3_BUCKET: 'b',
        S3_REGION: 'us-east-1',
        DB_BACKEND: 'postgres',
        DATABASE_URL: 'postgres://localhost/bb',
        QUEUE_BACKEND: 'redis',
      }),
    ).rejects.toMatchObject({ code: 'MISSING_ENV_VARS', component: 'queue' });
    expect(closeStorage).toHaveBeenCalledTimes(1);
    expect(closeDb).toHaveBeenCalledTimes(1);

    // Register redis -> full external bundle succeeds
    registry.registerQueue('redis', () => mockQueue);
    const bundle = await registry.create({
      STORAGE_BACKEND: 's3',
      S3_BUCKET: 'b',
      S3_REGION: 'us-east-1',
      DB_BACKEND: 'postgres',
      DATABASE_URL: 'postgres://localhost/bb',
      QUEUE_BACKEND: 'redis',
      REDIS_URL: 'redis://localhost:6379',
    });
    expect(bundle.storage.backend).toBe('s3');
    expect(bundle.db.backend).toBe('postgres');
    expect(bundle.queue.backend).toBe('redis');
    expect((await bundle.health()).ok).toBe(true);
    await bundle.close();
  });
});
