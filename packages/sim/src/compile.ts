import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, basename } from 'node:path';
import type { Diagnostic } from '@breadbox/schema';

export const BOARD_FQBN: Record<string, string> = {
  'arduino-uno-r3': 'arduino:avr:uno',
  'arduino-nano-v3': 'arduino:avr:nano',
  'arduino-mega-2560': 'arduino:avr:mega',
  'esp32-devkit-v1': 'esp32:esp32:esp32',
  'esp32-s3-devkitc-1': 'esp32:esp32:esp32s3',
  'esp8266-nodemcu-v3': 'esp8266:esp8266:nodemcuv2',
  'raspberry-pi-pico': 'rp2040:rp2040:rpipico',
};

export interface MemoryUsage {
  flashUsed: number;
  flashMax: number;
  flashPct: number;
  sramUsed: number;
  sramMax: number;
  sramPct: number;
  sections?: Record<string, number>;
}

function findArduinoCli(): string {
  const candidates = [
    process.env.BREADBOX_ARDUINO_CLI,
    join(homedir(), '.local/bin/arduino-cli'),
    '/usr/local/bin/arduino-cli',
    '/usr/bin/arduino-cli',
  ].filter(Boolean) as string[];
  return candidates.find((p) => existsSync(p)) ?? 'arduino-cli';
}

function findAvrSize(): string | undefined {
  const base = join(homedir(), '.arduino15', 'packages', 'arduino', 'tools', 'avr-gcc');
  if (!existsSync(base)) return undefined;
  try {
    for (const version of readdirSync(base)) {
      const candidate = join(base, version, 'bin', 'avr-size');
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

export interface CompileInput {
  board: string;
  files: Record<string, string>;
  entry: string;
  libraries?: string[];
  /** Multi-board VFS support */
  boardInstanceId?: string;
  language?: 'cpp' | 'python';
  framework?: string;
  vfs?: boolean;
}

export interface CompileResult {
  success: boolean;
  /** AVR HEX image (base64). Present for AVR boards. */
  hexBase64?: string;
  /** ESP32/RP2040 binary image (base64). Present for ESP32/RP2040 boards. */
  binBase64?: string;
  /** RP2040 UF2 drag-and-drop image (base64). Present for RP2040 boards. */
  uf2Base64?: string;
  /** MicroPython / CircuitPython script artifact (base64). */
  pyBase64?: string;
  /** Structured Flash / SRAM usage for the IDE memory bars. */
  memory?: MemoryUsage;
  /** Language / framework used for the build. */
  language?: string;
  framework?: string;
  /** All build artifacts (for the VFS build/ folder). */
  artifacts?: Array<{ name: string; format: string; sizeBytes: number; base64: string }>;
  /** stdout summary lines for the Build & Output panel. */
  buildLog?: string[];
  /** ESP32 flash image parts (base64) used to build the QEMU flash image. */
  esp32BootloaderBase64?: string;
  esp32PartitionsBase64?: string;
  esp32BootApp0Base64?: string;
  artifactFormat?: 'hex' | 'bin' | 'uf2' | 'py';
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

function compilePython(input: CompileInput, started: number): CompileResult {
  const boardId = input.boardInstanceId;
  const prefix = boardId ? `firmware/${boardId}/` : '';
  const pyFiles: Record<string, string> = {};
  for (const [path, content] of Object.entries(input.files)) {
    if (!path.endsWith('.py')) continue;
    if (prefix && path.startsWith(prefix)) pyFiles[path.slice(prefix.length)] = content;
    else if (!path.includes('/')) pyFiles[path] = content;
  }
  const mainPath = Object.keys(pyFiles).find((p) => /(^|\/)main\.py$/.test(p)) ?? Object.keys(pyFiles).find((p) => /\.py$/.test(p));
  if (!mainPath) {
    return {
      success: false,
      diagnostics: [{ code: 'FW_NO_SOURCE', severity: 'error', title: 'No Python source file', message: 'Create src/main.py (MicroPython) or src/code.py (CircuitPython) to compile.', anchors: [] }],
      stderr: '',
      cached: false,
      durationMs: Date.now() - started,
      language: 'python',
      framework: input.framework ?? 'micropython',
    };
  }
  const mainContent = pyFiles[mainPath];
  const diagnostics: Diagnostic[] = [];
  // Syntax-check every Python file with the real CPython parser.
  const work = mkdtempSync(join(tmpdir(), 'breadbox-py-'));
  try {
    for (const [rel, content] of Object.entries(pyFiles)) {
      const file = join(work, rel.replace(/[^a-zA-Z0-9_./-]/g, '_'));
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, content, 'utf8');
    }
    for (const [rel] of Object.entries(pyFiles)) {
      const file = join(work, rel.replace(/[^a-zA-Z0-9_./-]/g, '_'));
      const check = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1]).read())', file], { encoding: 'utf8', timeout: 15_000 });
      if (check.status !== 0) {
        const text = (check.stderr || '').trim();
        const m = text.match(/line (\d+)/);
        const col = text.match(/offset (\d+)/);
        diagnostics.push({
          code: 'FW_SYNTAX_ERROR',
          severity: 'error',
          title: 'Python syntax error',
          message: text.split('\n').slice(-2).join(' ').trim() || 'Invalid Python syntax',
          anchors: [],
          data: { file: rel.split('/').pop(), line: m ? Number(m[1]) : 1, column: col ? Number(col[1]) : 1 },
        });
      }
    }
  } finally {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  const success = diagnostics.every((d) => d.severity !== 'error');
  const sizeBytes = Buffer.byteLength(mainContent, 'utf8');
  const pyBase64 = Buffer.from(mainContent, 'utf8').toString('base64');
  return {
    success,
    pyBase64,
    artifactFormat: 'py',
    sizeBytes,
    memory: { flashUsed: sizeBytes, flashMax: 262144, flashPct: Math.min(100, Math.round((sizeBytes / 262144) * 1000) / 10), sramUsed: 0, sramMax: 65536, sramPct: 0 },
    diagnostics,
    stderr: diagnostics.map((d) => d.message).join('\n'),
    cached: false,
    durationMs: Date.now() - started,
    language: 'python',
    framework: input.framework ?? 'micropython',
    artifacts: [{ name: mainPath.split('/').pop() ?? 'main.py', format: 'py', sizeBytes, base64: pyBase64 }],
    buildLog: success ? [`[python] syntax check passed: ${Object.keys(pyFiles).length} file(s), ${sizeBytes} bytes`] : diagnostics.map((d) => `[error] ${d.message}`),
  };
}

export async function compileFirmware(input: CompileInput, opts: { useCache?: boolean } = {}): Promise<CompileResult> {
  const fqbn = BOARD_FQBN[input.board];
  const started = Date.now();
  const isPython = input.language === 'python' || input.framework === 'micropython' || input.framework === 'circuitpython';
  if (isPython) return compilePython(input, started);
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
  const libsDir = join(work, 'libs');
  try {
    mkdirSync(sketchDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    const isVfs = !!input.vfs || Object.keys(input.files).some((k) => k.includes('/'));
    if (isVfs) {
      const boardPrefix = input.boardInstanceId ? `firmware/${input.boardInstanceId}/` : 'firmware/';
      const vfs = input.files;
      // Main source becomes <sketchName>.ino so arduino-cli recognizes the sketch.
      let mainContent: string | undefined;
      for (const [path, content] of Object.entries(vfs)) {
        if (!path.startsWith(boardPrefix)) continue;
        const rel = path.slice(boardPrefix.length);
        if (/^src\/(main|sketch)\.(cpp|ino|c)$/i.test(rel)) {
          mainContent = content;
        } else if (/^src\/.*\.(cpp|c|h|hpp)$/i.test(rel)) {
          writeFileSync(join(sketchDir, basename(rel)), content, 'utf8');
        } else if (/^(include|src)\//.test(rel) && /\.(h|hpp)$/i.test(rel)) {
          writeFileSync(join(sketchDir, basename(rel)), content, 'utf8');
        } else if (/^lib\//.test(rel)) {
          const libRel = rel.slice(4);
          const libName = libRel.split('/')[0];
          if (/\.(h|hpp|cpp|c)$/i.test(libRel) && libName) {
            const libDir = join(libsDir, libName);
            mkdirSync(libDir, { recursive: true });
            const sub = libRel.split('/').slice(1).join('/') || basename(libRel);
            const target = join(libDir, sub);
            mkdirSync(join(target, '..'), { recursive: true });
            writeFileSync(target, content, 'utf8');
            if (/\.h$/i.test(libRel)) writeFileSync(join(sketchDir, basename(libRel)), content, 'utf8');
          }
        }
      }
      if (mainContent === undefined) {
        mainContent = vfs[input.entry] ?? '';
      }
      writeFileSync(join(sketchDir, `${sketchName}.ino`), mainContent, 'utf8');
    } else {
      for (const [name, content] of Object.entries(input.files)) {
        writeFileSync(join(sketchDir, basename(name)), content, 'utf8');
      }
    }
    const cli = findArduinoCli();
    const args = ['compile', '--fqbn', fqbn, '--output-dir', outDir, '--warnings', 'all'];
    if (isVfs && existsSync(libsDir)) args.push('--libraries', libsDir);
    args.push(sketchDir);
    const res = spawnSync(cli, args, {
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const stdout = res.stdout ?? '';
    const stderr = res.stderr ?? '';
    const diagnostics = parseCompilerOutput(stderr, stdout);
    if (isVfs) {
      const vfsNames = new Set<string>();
      for (const p of Object.keys(input.files)) vfsNames.add(basename(p));
      // Map arduino-cli's generated sketch filename back to the VFS main source path.
      for (const d of diagnostics) {
        const data = d.data as any;
        if (data?.file && /\.ino$/i.test(String(data.file))) {
          data.file = input.language === 'python' ? 'main.py' : 'main.cpp';
        }
      }
      // Suppress third-party core warnings (e.g. new.cpp) so Problems shows project diagnostics.
      const filtered = diagnostics.filter((d) => {
        if (d.severity === 'error') return true;
        const f = (d.data as any)?.file;
        return !f || vfsNames.has(String(f)) || String(f) === 'main.cpp';
      });
      diagnostics.length = 0;
      diagnostics.push(...filtered);
    }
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
    // Parse Flash / SRAM usage and ELF section breakdown.
    let memory: MemoryUsage | undefined;
    const flashM = stdout.match(/Sketch uses (\d+) bytes[^\n]*Maximum is (\d+) bytes/);
    const sramM = stdout.match(/Global variables use (\d+) bytes[^\n]*Maximum is (\d+) bytes/);
    if (flashM || sramM) {
      const flashUsed = flashM ? Number(flashM[1]) : sizeBytes ?? 0;
      const flashMax = flashM ? Number(flashM[2]) : 32256;
      const sramUsed = sramM ? Number(sramM[1]) : 0;
      const sramMax = sramM ? Number(sramM[2]) : 2048;
      memory = {
        flashUsed,
        flashMax,
        flashPct: flashMax ? Math.round((flashUsed / flashMax) * 1000) / 10 : 0,
        sramUsed,
        sramMax,
        sramPct: sramMax ? Math.round((sramUsed / sramMax) * 1000) / 10 : 0,
      };
    }
    if (res.status === 0 && memory) {
      const avrSize = findAvrSize();
      const elfFile = readdirSync(outDir).find((f) => f.endsWith('.elf'));
      if (avrSize && elfFile) {
        const sz = spawnSync(avrSize, ['-A', join(outDir, elfFile)], { encoding: 'utf8', timeout: 15_000 });
        const sections: Record<string, number> = {};
        for (const line of (sz.stdout ?? '').split(/\r?\n/)) {
          const mm = line.match(/^(\.\w+)\s+(\d+)\s+/);
          if (mm && /^\.(text|data|bss|rodata|noinit|init|fini|eeprom)$/.test(mm[1])) sections[mm[1]] = Number(mm[2]);
        }
        if (Object.keys(sections).length > 0) memory.sections = sections;
      }
    }
    const artifacts: Array<{ name: string; format: string; sizeBytes: number; base64: string }> = [];
    if (hexBase64) artifacts.push({ name: `${sketchName}.hex`, format: 'hex', sizeBytes: Buffer.from(hexBase64, 'base64').length, base64: hexBase64 });
    if (binBase64) artifacts.push({ name: `${sketchName}.bin`, format: 'bin', sizeBytes: Buffer.from(binBase64, 'base64').length, base64: binBase64 });
    if (uf2Base64) artifacts.push({ name: `${sketchName}.uf2`, format: 'uf2', sizeBytes: Buffer.from(uf2Base64, 'base64').length, base64: uf2Base64 });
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
      memory,
      language: 'cpp',
      framework: input.framework ?? 'arduino',
      artifacts,
      buildLog: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n').split(/\r?\n/).slice(-40),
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
