/**
 * ESP32 emulation adapter (QEMU worker boundary).
 *
 * Breadbox targets a cloud QEMU worker (lcgamboa/Espressif QEMU fork) for ESP32/S3 emulation.
 * When `qemu-system-xtensa` is not installed, the runtime reports unavailability cleanly so the
 * compiler/verifier flows still work (compile + ERC + power are independent of emulation).
 */
import { spawnSync } from 'node:child_process';

export interface QemuStatus {
  available: boolean;
  binary: string;
  version?: string;
  reason?: string;
}

export function detectQemu(binary: string = process.env.BREADBOX_QEMU_BIN ?? 'qemu-system-xtensa'): QemuStatus {
  try {
    const res = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 5000 });
    if (res.status === 0) {
      return { available: true, binary, version: (res.stdout || res.stderr || '').split(/\r?\n/)[0] };
    }
    return { available: false, binary, reason: (res.stderr || `exit ${res.status}`).trim().slice(0, 200) };
  } catch (e) {
    return { available: false, binary, reason: (e as Error).message };
  }
}

export interface Esp32QemuOptions {
  /** Path to the flash image (merged bootloader + partition table + app) or app .bin. */
  firmwareBin: string;
  flashSizeMb?: number;
}

/** Build the QEMU command line used by the ESP32 worker (Espressif/lcgamboa QEMU fork). */
export function buildEsp32QemuArgs(opts: Esp32QemuOptions): string[] {
  return [
    '-nographic',
    '-machine',
    'esp32',
    '-drive',
    `file=${opts.firmwareBin},if=mtd,format=raw`,
    '-serial',
    'stdio',
  ];
}

export class Esp32QemuUnavailableError extends Error {
  constructor(status: QemuStatus) {
    super(
      `ESP32 emulation requires the QEMU worker (${status.binary}), which is not available in this environment: ${status.reason ?? 'binary not found'}. ` +
        'Firmware compilation, ERC and power checks for ESP32 still work.',
    );
    this.name = 'Esp32QemuUnavailableError';
  }
}

/** Runtime facade; a real deployment proxies to the QEMU worker over WebSocket. */
export class Esp32QemuRuntime {
  private readonly status: QemuStatus;
  constructor(private readonly opts: Esp32QemuOptions) {
    this.status = detectQemu();
    if (!this.status.available) throw new Esp32QemuUnavailableError(this.status);
  }
  describe(): string[] {
    return ['qemu-system-xtensa', ...buildEsp32QemuArgs(this.opts)];
  }
}
