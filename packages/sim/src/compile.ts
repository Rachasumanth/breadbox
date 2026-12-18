import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, basename } from 'node:path';
import type { Diagnostic } from '@breadbox/schema';

export const BOARD_FQBN: Record<string, string> = {
  'arduino-uno-r3': 'arduino:avr:uno',
  'arduino-nano-v3': 'arduino:avr:nano',
  'esp32-devkit-v1': 'esp32:esp32:esp32',
  'raspberry-pi-pico': 'rp2040:rp2040:rpipico',
};

export interface CompileInput {
  board: string;
  files: Record<string, string>;
  entry: string;
  libraries?: string[];
}

export interface CompileResult {
  success: boolean;
  /** AVR HEX image (base64). Present for AVR boards. */
  hexBase64?: string;
  /** ESP32/RP2040 binary image (base64). Present for ESP32/RP2040 boards. */
  binBase64?: string;
  /** RP2040 UF2 drag-and-drop image (base64). Present for RP2040 boards. */
  uf2Base64?: string;
  /** ESP32 flash image parts (base64) used to build the QEMU flash image. */
  esp32BootloaderBase64?: string;
  esp32PartitionsBase64?: string;
  esp32BootApp0Base64?: string;
  artifactFormat?: 'hex' | 'bin' | 'uf2';
  sizeBytes?: number;
  diagnostics: Diagnostic[];
  stderr: string;
  cached: boolean;
  durationMs: number;
}


function findEsp32BootApp0(): string | undefined {
  const base = join(homedir(), '.arduino15', 'packages', 'esp32', 'hardware', 'esp32');
  if (!existsSync(base)) return undefined;
  for (const version of readdirSync(base)) {
    const candidate = join(base, version, 'tools', 'partitions', 'boot_app0.bin');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const cache = new Map<string, CompileResult>();

export function clearCompileCache(): void {
  cache.clear();
}

function parseCompilerOutput(stderr: string, stdout: string): Diagnostic[] {
  const diags: Diagnostic[] = [];
  const text = `${stderr}\n${stdout}`;
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    let m = line.match(/^(.+?):(\d+):(\d+):\s*(?:fatal\s+)?error:\s*(.+)$/);
    if (m) {
      const key = `err:${m[1]}:${m[2]}:${m[4]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diags.push({
        code: 'FW_COMPILE_ERROR',
        severity: 'error',
        title: 'Compile error',
        message: `${m[4]} (${basename(m[1])}:${m[2]}:${m[3]})`,
        anchors: [],
        data: { file: basename(m[1]), line: Number(m[2]), column: Number(m[3]) },
      });
      continue;
    }
    m = line.match(/^(.+?):(\d+):(\d+):\s*warning:\s*(.+)$/);
    if (m) {
      const key = `warn:${m[1]}:${m[2]}:${m[4]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diags.push({
        code: 'FW_COMPILE_WARNING',
        severity: 'warning',
        title: 'Compiler warning',
        message: `${m[4]} (${basename(m[1])}:${m[2]}:${m[3]})`,
        anchors: [],
        data: { file: basename(m[1]), line: Number(m[2]), column: Number(m[3]) },
      });
      continue;
    }
    m = line.match(/^error:\s*(.+)$/);
    if (m) {
      const key = `err:${m[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diags.push({ code: 'FW_COMPILE_ERROR', severity: 'error', title: 'Compile error', message: m[1], anchors: [] });
    }
  }
  return diags;
}

export async function compileFirmware(input: CompileInput, opts: { useCache?: boolean } = {}): Promise<CompileResult> {
  const fqbn = BOARD_FQBN[input.board];
  const started = Date.now();
  if (!fqbn) {
    return {
      success: false,
      diagnostics: [
        {
          code: 'FW_UNSUPPORTED_BOARD',
          severity: 'error',
          title: 'Unsupported board',
          message: `No compiler toolchain configured for board "${input.board}".`,
          anchors: [],
        },
      ],
      stderr: '',
      cached: false,
      durationMs: 0,
    };
  }

  const sortedFiles = Object.keys(input.files)
    .sort()
    .map((k) => `${k}\n${input.files[k]}`)
    .join('\n---\n');
  const hash = createHash('sha256')
    .update(`${fqbn}|${input.entry}|${sortedFiles}`)
    .digest('hex');
  if (opts.useCache !== false && cache.has(hash)) {
    const hit = cache.get(hash)!;
    return { ...hit, cached: true, durationMs: 0 };
  }

  const work = mkdtempSync(join(tmpdir(), 'breadbox-compile-'));
  const sketchName = basename(input.entry).replace(/\.ino$/i, '') || 'sketch';
  const sketchDir = join(work, sketchName);
  const outDir = join(work, 'out');
  try {
    mkdirSync(sketchDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    for (const [name, content] of Object.entries(input.files)) {
      writeFileSync(join(sketchDir, basename(name)), content, 'utf8');
    }
    const res = spawnSync('arduino-cli', ['compile', '--fqbn', fqbn, '--output-dir', outDir, sketchDir], {
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const stdout = res.stdout ?? '';
    const stderr = res.stderr ?? '';
    const diagnostics = parseCompilerOutput(stderr, stdout);
    if (res.error) {
      diagnostics.push({
        code: 'FW_COMPILER_UNAVAILABLE',
        severity: 'error',
        title: 'Compiler could not run',
        message: res.error.message,
        anchors: [],
      });
    }
    let hexBase64: string | undefined;
    let binBase64: string | undefined;
    let uf2Base64: string | undefined;
    let esp32BootloaderBase64: string | undefined;
    let esp32PartitionsBase64: string | undefined;
    let esp32BootApp0Base64: string | undefined;
    let artifactFormat: 'hex' | 'bin' | 'uf2' | undefined;
    let sizeBytes: number | undefined;
    if (res.status === 0) {
      const files = readdirSync(outDir);
      const hexFile = files.find((f) => f.endsWith('.ino.hex'));
      const binFile = files.find((f) => f.endsWith('.ino.bin'));
      if (hexFile) {
        const hex = readFileSync(join(outDir, hexFile), 'utf8');
        hexBase64 = Buffer.from(hex, 'utf8').toString('base64');
        artifactFormat = 'hex';
      } else if (binFile) {
        const bin = readFileSync(join(outDir, binFile));
        binBase64 = bin.toString('base64');
        artifactFormat = 'bin';
        const uf2File = files.find((f) => f.endsWith('.ino.uf2'));
        if (uf2File) uf2Base64 = readFileSync(join(outDir, uf2File)).toString('base64');
        // ESP32: also return bootloader / partition table / boot_app0 for the QEMU flash image
        const bootFile = files.find((f) => f.endsWith('.ino.bootloader.bin'));
        const partFile = files.find((f) => f.endsWith('.ino.partitions.bin'));
        if (bootFile) esp32BootloaderBase64 = readFileSync(join(outDir, bootFile)).toString('base64');
        if (partFile) esp32PartitionsBase64 = readFileSync(join(outDir, partFile)).toString('base64');
        const bootApp0 = findEsp32BootApp0();
        if (bootApp0) esp32BootApp0Base64 = readFileSync(bootApp0).toString('base64');
      } else {
        diagnostics.push({
          code: 'FW_NO_OUTPUT',
          severity: 'error',
          title: 'Compiler produced no firmware image',
          message: stderr.slice(-500) || 'Unknown compiler failure',
          anchors: [],
        });
      }
      const m = stdout.match(/Sketch uses (\d+) bytes/);
      if (m) sizeBytes = Number(m[1]);
    }
    const success = res.status === 0 && (!!hexBase64 || !!binBase64);
    if (!success && diagnostics.length === 0) {
      diagnostics.push({
        code: 'FW_COMPILE_ERROR',
        severity: 'error',
        title: 'Compile failed',
        message: (stderr || stdout).trim().split(/\r?\n/).slice(-3).join(' ') || `arduino-cli exited with ${res.status}`,
        anchors: [],
      });
    }
    const result: CompileResult = {
      success,
      hexBase64,
      binBase64,
      uf2Base64,
      esp32BootloaderBase64,
      esp32PartitionsBase64,
      esp32BootApp0Base64,
      artifactFormat,
      sizeBytes,
      diagnostics,
      stderr: stderr.slice(-4000),
      cached: false,
      durationMs: Date.now() - started,
    };
    if (success) cache.set(hash, result);
    return result;
  } finally {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore cleanup errors */
    }
  }
}
