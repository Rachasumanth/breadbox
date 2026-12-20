/**
 * ESP32 emulation runtime using Espressif's QEMU fork (qemu-system-xtensa, esp32 machine).
 *
 * The runtime merges bootloader + partition table + boot_app0 + application into a raw 4 MB
 * flash image, boots QEMU headless and captures the UART0 serial output. GPIO/peripheral wiring
 * is not bridged to virtual Breadbox devices yet, so ESP32 simulation verifies real firmware
 * execution and serial behavior (boot, loop, protocol output) rather than external components.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface QemuStatus {
  available: boolean;
  binary: string;
  version?: string;
  reason?: string;
}

export function defaultQemuBinary(): string {
  if (process.env.BREADBOX_QEMU_BIN) return process.env.BREADBOX_QEMU_BIN;
  const bundled = join(process.env.HOME ?? '', '.local/opt/esp-qemu/qemu/bin/qemu-system-xtensa');
  if (existsSync(bundled)) return bundled;
  return 'qemu-system-xtensa';
}

const SAFE_QEMU_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'LD_LIBRARY_PATH',
  'DYLD_LIBRARY_PATH',
  'SYSTEMROOT',
] as const;

/** Build a minimal environment for QEMU so API keys and secrets are never inherited. */
export function buildSafeQemuEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const key of SAFE_QEMU_ENV_KEYS) {
    const val = baseEnv[key];
    if (typeof val === 'string' && val.length > 0) safe[key] = val;
  }
  return safe;
}

export function detectQemu(binary: string = defaultQemuBinary()): QemuStatus {
  try {
    const res = spawnSync(binary, ['--version'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildSafeQemuEnv(),
    });
    if (res.status === 0) {
      return { available: true, binary, version: (res.stdout || res.stderr || '').split(/\r?\n/)[0] };
    }
    return { available: false, binary, reason: (res.stderr || `exit ${res.status}`).trim().slice(0, 200) };
  } catch (e) {
    return { available: false, binary, reason: (e as Error).message };
  }
}

export interface Esp32FlashParts {
  bootloader: Uint8Array;
  partitions: Uint8Array;
  bootApp0?: Uint8Array;
  app: Uint8Array;
  flashSizeBytes?: number;
}

/** Build a raw ESP32 flash image (classic ESP32 offsets: bootloader 0x1000, partitions 0x8000, boot_app0 0xe000, app 0x10000). */
export function mergeEsp32FlashImage(parts: Esp32FlashParts): Uint8Array {
  const size = parts.flashSizeBytes ?? 4 * 1024 * 1024;
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`Invalid ESP32 flash size: ${size}`);
  }
  const flash = new Uint8Array(size).fill(0xff);
  const put = (data: Uint8Array, offset: number, name: string) => {
    if (offset + data.length > size) throw new Error(`ESP32 ${name} image does not fit in ${size} bytes of flash`);
    flash.set(data, offset);
  };
  put(parts.bootloader, 0x1000, 'bootloader');
  put(parts.partitions, 0x8000, 'partitions');
  if (parts.bootApp0 && parts.bootApp0.length > 0) put(parts.bootApp0, 0xe000, 'boot_app0');
  put(parts.app, 0x10000, 'app');
  return flash;
}

export interface Esp32QemuOptions {
  /** Raw merged flash image bytes (preferred). */
  flashImage?: Uint8Array;
  /** Or path to an existing flash image. */
  firmwareBin?: string;
  qemuBin?: string;
  flashSizeMb?: number;
  /** Permit QEMU user-mode outbound networking. Disabled by default. */
  allowNetwork?: boolean;
}

/** Build the QEMU command line used by the ESP32 worker (Espressif QEMU fork, esp32 machine). */
export function buildEsp32QemuArgs(opts: { firmwareBin: string; allowNetwork?: boolean }): string[] {
  if (!opts.firmwareBin || /[\0\r\n]/.test(opts.firmwareBin)) {
    throw new Error('Invalid QEMU firmwareBin path');
  }
  // QEMU separates -drive options on commas; double any literal comma in the file path.
  const escapedFirmwarePath = opts.firmwareBin.replace(/,/g, ',,');
  return [
    '-nographic',
    '-machine',
    'esp32',
    '-m',
    '4',
    '-drive',
    `file=${escapedFirmwarePath},if=mtd,format=raw`,
    '-nic',
    opts.allowNetwork === true ? 'user,model=open_eth' : 'none',
    // Espressif QEMU 9.2.2 requires mon:stdio to emit UART0 output under -nographic;
    // stdin is 'ignore' in Esp32QemuRuntime.start() so the monitor cannot be invoked.
    '-serial',
    'mon:stdio',
  ];
}

export class Esp32QemuUnavailableError extends Error {
  constructor(status: QemuStatusLike) {
    super(
      `ESP32 emulation requires the QEMU worker (${status.binary}), which is not available in this environment: ${status.reason ?? 'binary not found'}. ` +
        'Install Espressif QEMU (qemu-xtensa) or set BREADBOX_QEMU_BIN; compile, ERC and power checks for ESP32 still work.',
    );
    this.name = 'Esp32QemuUnavailableError';
  }
}

type QemuStatusLike = Pick<QemuStatus, 'available' | 'binary' | 'reason'>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ROM / bootloader output is independent of the application's Serial.println() banners.
const ESP32_BOOT_OUTPUT = /(?:ESP-ROM:esp32|\brst:0x[0-9a-f]+|\bcpu_start:)/i;

/** Headless QEMU runtime for ESP32 firmware. */
export class Esp32QemuRuntime {
  private readonly status: QemuStatus;
  private child?: ChildProcess;
  private output = '';
  private exited = false;
  private tempDir?: string;
  private flashPath?: string;
  private startedAt = 0;

  constructor(private readonly opts: Esp32QemuOptions) {
    this.status = detectQemu(opts.qemuBin ?? defaultQemuBinary());
    if (!this.status.available) throw new Esp32QemuUnavailableError(this.status);
  }

  start(): void {
    if (this.child) return;
    let flashPath = this.opts.firmwareBin;
    if (!flashPath) {
      if (!this.opts.flashImage) throw new Error('Esp32QemuRuntime requires flashImage or firmwareBin');
      this.tempDir = mkdtempSync(join(tmpdir(), 'breadbox-esp32-'));
      flashPath = join(this.tempDir, 'flash.bin');
      writeFileSync(flashPath, this.opts.flashImage);
    }
    this.flashPath = flashPath;
    this.startedAt = Date.now();
    try {
      this.child = spawn(
        this.status.binary,
        buildEsp32QemuArgs({ firmwareBin: flashPath, allowNetwork: this.opts.allowNetwork === true }),
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: buildSafeQemuEnv(),
        },
      );
    } catch (err) {
      if (this.tempDir) {
        try {
          rmSync(this.tempDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
        this.tempDir = undefined;
      }
      throw err;
    }
    this.child.stdout?.on('data', (chunk: Buffer) => {
      this.output += chunk.toString('utf8');
      if (this.output.length > 30000) this.output = this.output.slice(-15000);
    });
    this.child.stderr?.on('data', () => {
      /* QEMU logs "Adding SPI flash device" and shutdown notices here; ignore */
    });
    this.child.on('exit', () => {
      this.exited = true;
    });
    this.child.on('error', () => {
      this.exited = true;
    });
  }

  /** Wait for generic ESP32 ROM/bootloader output rather than an application-specific banner. */
  async waitForBoot(timeoutMs = 12000): Promise<boolean> {
    return this.waitForSerial(ESP32_BOOT_OUTPUT, timeoutMs);
  }

  /** Wait until serial output matches `pattern` (or the process exits / times out). */
  async waitForSerial(pattern: RegExp, timeoutMs = 12000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (pattern.test(this.output)) return true;
      if (this.exited) return pattern.test(this.output);
      await sleep(50);
    }
    return pattern.test(this.output);
  }

  /** Collect serial output for a real-time duration (ms). */
  async runFor(ms: number): Promise<void> {
    await sleep(ms);
  }

  readSerial(): string {
    return this.output;
  }

  isRunning(): boolean {
    return !!this.child && !this.exited;
  }

  elapsedMs(): number {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }

  close(): void {
    if (this.child && !this.exited) {
      try {
        this.child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
    this.exited = true;
    if (this.tempDir) {
      try {
        rmSync(this.tempDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      this.tempDir = undefined;
    }
  }
}
