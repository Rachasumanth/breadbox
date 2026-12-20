// SPDX-License-Identifier: AGPL-3.0-only
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

let tmpCounter = 0;

export interface AtomicWriteOptions {
  /** File mode applied to the written file. Defaults to 0o600. */
  mode?: number;
}

/**
 * Atomically write a file by writing to a sibling temp file, fsyncing, and
 * renaming over the target path. Prevents truncated/corrupt files on crash.
 */
export function atomicWriteFileSync(filePath: string, data: string | Uint8Array, opts: AtomicWriteOptions = {}): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const mode = opts.mode ?? 0o600;
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${++tmpCounter}`;
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  let fd: number | undefined;
  try {
    fd = openSync(tmpPath, 'w', mode);
    let offset = 0;
    while (offset < buf.length) {
      offset += writeSync(fd, buf, offset, buf.length - offset);
    }
    try {
      fsyncSync(fd);
    } catch {
      /* some filesystems do not support fsync */
    }
    closeSync(fd);
    fd = undefined;
    chmodSync(tmpPath, mode);
    renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
}
