import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, basename, resolve, sep } from 'node:path';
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

interface CommandResult {
  stdout: string;
  stderr: string;
  status: number | null;
  error?: Error;
}

const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;

/** Run a child process without blocking the event loop, with timeout + abort support. */
function runCommand(command: string, args: string[], opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let child: ReturnType<typeof spawn> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
    };
    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const onAbort = () => {
      try {
        child?.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish({ stdout, stderr, status: null, error: new Error('Compilation aborted') });
    };

    if (opts.signal?.aborted) {
      resolve({ stdout: '', stderr: '', status: null, error: new Error('Compilation aborted') });
      return;
    }

    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ stdout: '', stderr: '', status: null, error: e as Error });
      return;
    }

    const append = (chunk: Buffer, stream: 'out' | 'err') => {
      if (stream === 'out') {
        if (stdoutBytes >= MAX_CAPTURE_BYTES) return;
        const slice = chunk.subarray(0, Math.max(0, MAX_CAPTURE_BYTES - stdoutBytes));
        stdoutBytes += slice.length;
        stdout += slice.toString('utf8');
      } else {
        if (stderrBytes >= MAX_CAPTURE_BYTES) return;
        const slice = chunk.subarray(0, Math.max(0, MAX_CAPTURE_BYTES - stderrBytes));
        stderrBytes += slice.length;
        stderr += slice.toString('utf8');
      }
    };

    child.stdout?.on('data', (chunk: Buffer | string) => append(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)), 'out'));
    child.stderr?.on('data', (chunk: Buffer | string) => append(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)), 'err'));
    child.on('error', (err) => finish({ stdout, stderr, status: null, error: err }));
    child.on('close', (code) => finish({ stdout, stderr, status: code }));

    if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });
    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child?.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        finish({ stdout, stderr, status: null, error: new Error(`Command timed out after ${opts.timeoutMs} ms`) });
      }, opts.timeoutMs);
    }
  });
}

// Common alias groups for Arduino libraries whose package name differs from the
// include/header name users and prompts typically reference.
const LIBRARY_ALIASES: string[][] = [
  ['Adafruit GFX Library', 'Adafruit_GFX', 'Adafruit GFX'],
  ['Adafruit SSD1306', 'Adafruit_SSD1306'],
  ['Adafruit BusIO', 'Adafruit_BusIO'],
  ['Adafruit Unified Sensor', 'Adafruit_Sensor'],
  ['DHT sensor library', 'DHT_sensor_library', 'DHT sensor library for ESPx'],
  ['LiquidCrystal I2C', 'LiquidCrystal_I2C'],
  ['ArduinoJson', 'Arduino Json'],
];

// Libraries bundled with Arduino cores/platforms that `arduino-cli lib list`
// does not report as user-installed libraries.
const BUILTIN_CORE_LIBRARIES = [
  'Wire',
  'SPI',
  'EEPROM',
  'SoftwareSerial',
  'Ethernet',
  'SD',
  'WiFi',
  'WiFiClient',
  'WiFiServer',
  'WiFiUdp',
  'WiFiMulti',
  'FS',
  'LittleFS',
  'SPIFFS',
  'Preferences',
  'HTTPClient',
  'WebServer',
  'ESPmDNS',
  'Update',
  'Ticker',
  'BLEDevice',
  'BluetoothSerial',
  'USB',
  'HID',
  'Keyboard',
  'Mouse',
];

function normalizeLibName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const NORMALIZED_BUILTIN_LIBS = new Set(BUILTIN_CORE_LIBRARIES.map(normalizeLibName));

function libraryAliasGroup(name: string): string[] | undefined {
  const n = normalizeLibName(name);
  return LIBRARY_ALIASES.find((group) => group.some((alias) => normalizeLibName(alias) === n));
}

function isLibraryAvailable(required: string, available: Set<string>): boolean {
  const reqNorm = normalizeLibName(required);
  if (!reqNorm) return true;
  if (NORMALIZED_BUILTIN_LIBS.has(reqNorm)) return true;
  const reqGroup = libraryAliasGroup(required);
  for (const lib of available) {
    const libNorm = normalizeLibName(lib);
    if (libNorm === reqNorm) return true;
    if (reqGroup?.some((alias) => normalizeLibName(alias) === libNorm)) return true;
    const libGroup = libraryAliasGroup(lib);
    if (libGroup?.some((alias) => normalizeLibName(alias) === reqNorm)) return true;
  }
  return false;
}

function parseInstalledLibrariesJson(text: string): Set<string> | undefined {
  try {
    const parsed = JSON.parse(text) as any;
    const entries: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.installed_libraries)
        ? parsed.installed_libraries
        : Array.isArray(parsed?.libraries)
          ? parsed.libraries
          : parsed && typeof parsed === 'object'
            ? Object.values(parsed)
            : [];
    const names = new Set<string>();
    for (const entry of entries) {
      const lib = entry?.library ?? entry;
      const name = lib?.name ?? lib?.Name ?? (typeof lib === 'string' ? lib : undefined);
      if (typeof name === 'string' && name.trim()) names.add(name.trim());
    }
    if (entries.length === 0 || names.size > 0) return names;
    return undefined;
  } catch {
    return undefined;
  }
}

function parseInstalledLibrariesText(text: string): Set<string> | undefined {
  const names = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^Name\s+Installed/i.test(line)) continue;
    const spaced = line.match(/^(.+?)\s{2,}\S+/);
    if (spaced) {
      names.add(spaced[1].trim());
      continue;
    }
    const compact = line.match(/^(.+?)\s+\d+\.\d+[\w.\-+]*\s/);
    if (compact) names.add(compact[1].trim());
  }
  return names.size > 0 ? names : undefined;
}

const VALID_LIBRARY_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,127}$/;
/** Root-level legacy files copied into the sketch dir for backward compatibility. */
const LEGACY_ROOT_CODE_FILE_RE = /\.(?:h|hpp|hh|hxx|c|cpp|cc|cxx)$/i;

function isValidLibraryName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  return VALID_LIBRARY_NAME.test(trimmed);
}

let installedLibrariesCache: { cli: string; promise: Promise<Set<string> | undefined> } | undefined;

function getInstalledLibraries(cli: string): Promise<Set<string> | undefined> {
  if (installedLibrariesCache?.cli === cli) return installedLibrariesCache.promise;
  const promise = (async () => {
    const json = await runCommand(cli, ['lib', 'list', '--format', 'json'], { timeoutMs: 15_000 });
    if (!json.error && json.status === 0) {
      const parsed = parseInstalledLibrariesJson(json.stdout);
      if (parsed) return parsed;
    }
    const text = await runCommand(cli, ['lib', 'list'], { timeoutMs: 15_000 });
    if (!text.error && text.status === 0) {
      const parsed = parseInstalledLibrariesText(text.stdout);
      if (parsed) return parsed;
    }
    return undefined;
  })().then(
    (result) => {
      if (!result && installedLibrariesCache?.promise === promise) {
        installedLibrariesCache = undefined;
      }
      return result;
    },
    () => {
      if (installedLibrariesCache?.promise === promise) {
        installedLibrariesCache = undefined;
      }
      return undefined;
    },
  );
  installedLibrariesCache = { cli, promise };
  return promise;
}

function vfsLibraryNames(files: Record<string, string>, boardPrefix: string): Set<string> {
  const names = new Set<string>();
  const prefixes = [boardPrefix, 'firmware/', ''];
  for (const p of Object.keys(files)) {
    for (const prefix of prefixes) {
      if (!p.startsWith(prefix)) continue;
      const rel = p.slice(prefix.length);
      const m = rel.match(/^lib\/([^/]+)\//);
      if (m && m[1] && isValidLibraryName(m[1])) {
        names.add(m[1]);
        break;
      }
    }
  }
  return names;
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

const MAX_COMPILE_CACHE_ENTRIES = 32;
const MAX_COMPILE_CACHE_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_COMPILE_CACHE_BYTES = 64 * 1024 * 1024;
const cache = new Map<string, { result: CompileResult; bytes: number }>();
let cacheTotalBytes = 0;

function estimateCompileResultBytes(result: CompileResult): number {
  let bytes = result.stderr.length;
  for (const field of [result.hexBase64, result.binBase64, result.uf2Base64, result.pyBase64, result.esp32BootloaderBase64, result.esp32PartitionsBase64, result.esp32BootApp0Base64]) {
    if (field) bytes += field.length;
  }
  if (result.artifacts) {
    for (const a of result.artifacts) bytes += a.base64.length + a.name.length;
  }
  return bytes;
}

export function clearCompileCache(): void {
  cache.clear();
  cacheTotalBytes = 0;
}

function deleteCacheEntry(hash: string): void {
  const existing = cache.get(hash);
  if (!existing) return;
  cache.delete(hash);
  cacheTotalBytes = Math.max(0, cacheTotalBytes - existing.bytes);
}

function getCachedCompileResult(hash: string): CompileResult | undefined {
  const hit = cache.get(hash);
  if (!hit) return undefined;
  // Map iteration order is insertion order; reinsert hits to maintain LRU order.
  cache.delete(hash);
  cache.set(hash, hit);
  return hit.result;
}

function cacheCompileResult(hash: string, result: CompileResult): void {
  const bytes = estimateCompileResultBytes(result);
  if (bytes > MAX_COMPILE_CACHE_ENTRY_BYTES) return;
  deleteCacheEntry(hash);
  cache.set(hash, { result, bytes });
  cacheTotalBytes += bytes;
  while (cache.size > MAX_COMPILE_CACHE_ENTRIES || cacheTotalBytes > MAX_COMPILE_CACHE_BYTES) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    deleteCacheEntry(oldest);
  }
}

/** Resolve a user-controlled relative path without allowing it to escape its workspace root. */
function resolveWorkspacePath(root: string, relativePath: string): string | undefined {
  if (!relativePath || relativePath.includes('\0')) return undefined;
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, relativePath);
  if (target === resolvedRoot || !target.startsWith(resolvedRoot + sep)) return undefined;
  return target;
}

function sanitizeSketchName(entry: string): string {
  const raw = basename(entry || '').replace(/\.ino$/i, '');
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[_-]+/, '');
  return safe || 'sketch';
}

function invalidPathDiagnostic(path: string): Diagnostic {
  return {
    code: 'FW_INVALID_PATH',
    severity: 'error',
    title: 'Invalid firmware path',
    message: `Firmware path "${path}" resolves outside the temporary compile workspace.`,
    anchors: [],
    data: { file: basename(path) },
  };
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

async function compilePython(input: CompileInput, started: number, signal?: AbortSignal): Promise<CompileResult> {
  const boardId = input.boardInstanceId;
  const prefix = boardId ? `firmware/${boardId}/` : '';
  const pyFiles: Record<string, string> = {};
  for (const [path, content] of Object.entries(input.files)) {
    if (!path.endsWith('.py')) continue;
    if (prefix && path.startsWith(prefix)) pyFiles[path.slice(prefix.length)] = content;
    else if (!path.includes('/')) pyFiles[path] = content;
  }
  if (Object.keys(pyFiles).length === 0) {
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
  const diagnostics: Diagnostic[] = [];
  // Syntax-check every Python file with the real CPython parser.
  const work = mkdtempSync(join(tmpdir(), 'breadbox-py-'));
  const resolvedFiles: Array<{ rel: string; content: string; file: string }> = [];
  try {
    // Validate every path before writing any file or spawning python3.
    for (const [rel, content] of Object.entries(pyFiles)) {
      const file = resolveWorkspacePath(work, rel.replace(/[^a-zA-Z0-9_./-]/g, '_'));
      if (!file) {
        diagnostics.push(invalidPathDiagnostic(rel));
        continue;
      }
      resolvedFiles.push({ rel, content, file });
    }
    if (diagnostics.length > 0) {
      return {
        success: false,
        diagnostics,
        stderr: diagnostics.map((d) => d.message).join('\n'),
        cached: false,
        durationMs: Date.now() - started,
        language: 'python',
        framework: input.framework ?? 'micropython',
      };
    }
    for (const { content, file } of resolvedFiles) {
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, content, 'utf8');
    }
    for (const { rel, file } of resolvedFiles) {
      const check = await runCommand(
        'python3',
        ['-c', 'import ast,sys\nwith open(sys.argv[1],"r",encoding="utf-8") as f:\n ast.parse(f.read(), filename=sys.argv[1])', file],
        { timeoutMs: 15_000, signal },
      );
      if (check.error) {
        diagnostics.push({
          code: 'FW_COMPILER_UNAVAILABLE',
          severity: 'error',
          title: 'Python syntax check could not run',
          message: check.error.message,
          anchors: [],
        });
        if (signal?.aborted) break;
        continue;
      }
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
  const mainPath = resolvedFiles.find(({ rel }) => /(^|\/)main\.py$/.test(rel))?.rel ?? resolvedFiles[0]?.rel;
  if (!mainPath) {
    return {
      success: false,
      diagnostics,
      stderr: diagnostics.map((d) => d.message).join('\n'),
      cached: false,
      durationMs: Date.now() - started,
      language: 'python',
      framework: input.framework ?? 'micropython',
    };
  }
  const mainContent = pyFiles[mainPath];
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
    buildLog: success ? [`[python] syntax check passed: ${resolvedFiles.length} file(s), ${sizeBytes} bytes`] : diagnostics.map((d) => `[error] ${d.message}`),
  };
}

export async function compileFirmware(input: CompileInput, opts: { useCache?: boolean; signal?: AbortSignal } = {}): Promise<CompileResult> {
  const fqbn = Object.hasOwn(BOARD_FQBN, input.board) ? BOARD_FQBN[input.board] : undefined;
  const started = Date.now();
  const isPython = input.language === 'python' || input.framework === 'micropython' || input.framework === 'circuitpython';
  if (isPython) return await compilePython(input, started, opts.signal);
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
  const librariesKey = JSON.stringify([...(input.libraries ?? [])].sort());
  const hash = createHash('sha256')
    .update(`${fqbn}|${input.entry}|${input.boardInstanceId ?? ''}|${librariesKey}|${sortedFiles}`)
    .digest('hex');
  if (opts.useCache !== false) {
    const hit = getCachedCompileResult(hash);
    if (hit) return { ...hit, cached: true, durationMs: 0 };
  }

  const work = mkdtempSync(join(tmpdir(), 'breadbox-compile-'));
  const sketchName = sanitizeSketchName(input.entry);
  const sketchDir = resolveWorkspacePath(work, sketchName) ?? join(work, 'sketch');
  const outDir = join(work, 'out');
  const libsDir = join(work, 'libs');
  try {
    mkdirSync(sketchDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    const isVfs = !!input.vfs || Object.keys(input.files).some((k) => k.includes('/'));
    const boardPrefix = input.boardInstanceId ? `firmware/${input.boardInstanceId}/` : 'firmware/';
    let mainVfsPath: string | undefined;
    const vfsPathDiagnostics: Diagnostic[] = [];
    const legacyRootNames = new Set<string>();
    if (isVfs) {
      const vfs = input.files;
      const legacyRootFiles = new Map<string, string>();
      const copiedRootNames = new Set<string>();
      const writtenSketchContents: string[] = [];
      // Main source becomes <sketchName>.ino so arduino-cli recognizes the sketch.
      let mainContent: string | undefined;
      for (const [path, content] of Object.entries(vfs)) {
        // Resolve both the canonical board prefix (firmware/<boardInstanceId>/) and
        // legacy/agent-written firmware/<anything>/ include/src/lib trees.
        let rel: string;
        if (path.startsWith(boardPrefix)) {
          rel = path.slice(boardPrefix.length);
          // boardPrefix is only "firmware/" when boardInstanceId is absent: strip the
          // board instance segment from firmware/<board>/include|src|lib paths too.
          if (boardPrefix === 'firmware/' && /^[^/]+\/(include|src|lib)\//.test(rel)) rel = rel.split('/').slice(1).join('/');
        } else if (path.startsWith('firmware/')) rel = path.split('/').slice(2).join('/');
        else if (/^(include|src|lib)\//.test(path)) rel = path;
        else if (!path.includes('/')) {
          // Backward compatibility: legacy docs may keep extra headers/sources at the VFS
          // root (e.g. policy_weights.h next to rl_robot_spider.ino). Copy them into the
          // sketch directory so #include "..." resolves.
          if (path !== input.entry) {
            const name = basename(path);
            legacyRootFiles.set(name, content);
            if (LEGACY_ROOT_CODE_FILE_RE.test(name)) {
              const safeRel = resolveWorkspacePath(work, path);
              const target = safeRel ? resolveWorkspacePath(sketchDir, name) : undefined;
              if (!safeRel || !target) {
                vfsPathDiagnostics.push(invalidPathDiagnostic(path));
                continue;
              }
              writeFileSync(target, content, 'utf8');
              copiedRootNames.add(name);
              legacyRootNames.add(name);
              writtenSketchContents.push(content);
            }
          }
          continue;
        } else continue;
        if (/^src\/(main|sketch)\.(cpp|ino|c)$/i.test(rel)) {
          if (!resolveWorkspacePath(work, rel)) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(path));
            continue;
          }
          mainContent = content;
          mainVfsPath = path;
        } else if (/^src\/.*\.(cpp|c|h|hpp)$/i.test(rel)) {
          if (!resolveWorkspacePath(work, rel)) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(path));
            continue;
          }
          const target = resolveWorkspacePath(sketchDir, basename(rel));
          if (!target) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(path));
            continue;
          }
          writeFileSync(target, content, 'utf8');
          writtenSketchContents.push(content);
        } else if (/^(include|src)\//.test(rel) && /\.(h|hpp)$/i.test(rel)) {
          if (!resolveWorkspacePath(work, rel)) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(path));
            continue;
          }
          const target = resolveWorkspacePath(sketchDir, basename(rel));
          if (!target) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(path));
            continue;
          }
          writeFileSync(target, content, 'utf8');
          writtenSketchContents.push(content);
        } else if (/^lib\//.test(rel)) {
          const libRel = rel.slice(4);
          const libName = libRel.split('/')[0];
          if (/\.(h|hpp|cpp|c)$/i.test(libRel) && libName) {
            if (!isValidLibraryName(libName)) {
              vfsPathDiagnostics.push(invalidPathDiagnostic(path));
              continue;
            }
            const libDir = resolveWorkspacePath(libsDir, libName);
            const sub = libRel.split('/').slice(1).join('/') || basename(libRel);
            const target = libDir ? resolveWorkspacePath(libDir, sub) : undefined;
            if (!libDir || !target) {
              vfsPathDiagnostics.push(invalidPathDiagnostic(path));
              continue;
            }
            mkdirSync(libDir, { recursive: true });
            mkdirSync(join(target, '..'), { recursive: true });
            writeFileSync(target, content, 'utf8');
            if (/\.h$/i.test(libRel)) {
              const sketchHeader = resolveWorkspacePath(sketchDir, basename(libRel));
              if (sketchHeader) {
                writeFileSync(sketchHeader, content, 'utf8');
                writtenSketchContents.push(content);
              }
            }
          }
        }
      }
      if (vfsPathDiagnostics.length > 0) {
        return {
          success: false,
          diagnostics: vfsPathDiagnostics,
          stderr: vfsPathDiagnostics.map((d) => d.message).join('\n'),
          cached: false,
          durationMs: Date.now() - started,
          language: 'cpp',
          framework: input.framework ?? 'arduino',
        };
      }
      if (mainContent === undefined) {
        mainContent = vfs[input.entry] ?? '';
      }
      if (!mainVfsPath) {
        if (vfs[input.entry] !== undefined) mainVfsPath = input.entry;
        else if (vfs[boardPrefix + input.entry] !== undefined) mainVfsPath = boardPrefix + input.entry;
      }
      // VFS headers are flattened into the sketch directory; accept the common VFS-style
      // include prefixes agents write (e.g. "firmware/uno/include/breadbox_pins.h" or
      // "include/breadbox_pins.h") and resolve them to the flat header name.
      mainContent = mainContent.replace(
        /#include\s+"(?:firmware\/[^/"]+\/)?(?:include|src)\/([^"]+)"/g,
        (_m, rel) => `#include "${basename(rel)}"`,
      );
      // Also copy any remaining root-level legacy files that are #included by the sketch
      // or by headers flattened into the sketch directory.
      if (legacyRootFiles.size > 0) {
        const needed = new Set<string>();
        const scanIncludes = (text: string) => {
          const re = /#include\s+"([^"]+)"/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text))) needed.add(basename(m[1].replace(/\\/g, '/')));
        };
        scanIncludes(mainContent);
        for (const text of writtenSketchContents) scanIncludes(text);
        for (const [name, content] of legacyRootFiles) {
          if (copiedRootNames.has(name) || !needed.has(name)) continue;
          const target = resolveWorkspacePath(sketchDir, name);
          if (!target) {
            vfsPathDiagnostics.push(invalidPathDiagnostic(name));
            continue;
          }
          writeFileSync(target, content, 'utf8');
          copiedRootNames.add(name);
          legacyRootNames.add(name);
        }
        if (vfsPathDiagnostics.length > 0) {
          return {
            success: false,
            diagnostics: vfsPathDiagnostics,
            stderr: vfsPathDiagnostics.map((d) => d.message).join('\n'),
            cached: false,
            durationMs: Date.now() - started,
            language: 'cpp',
            framework: input.framework ?? 'arduino',
          };
        }
      }
      writeFileSync(join(sketchDir, `${sketchName}.ino`), mainContent, 'utf8');
    } else {
      for (const [name, content] of Object.entries(input.files)) {
        const safeRel = resolveWorkspacePath(work, name);
        const target = safeRel ? resolveWorkspacePath(sketchDir, basename(name)) : undefined;
        if (!target) {
          vfsPathDiagnostics.push(invalidPathDiagnostic(name));
          continue;
        }
        writeFileSync(target, content, 'utf8');
      }
      if (vfsPathDiagnostics.length > 0) {
        return {
          success: false,
          diagnostics: vfsPathDiagnostics,
          stderr: vfsPathDiagnostics.map((d) => d.message).join('\n'),
          cached: false,
          durationMs: Date.now() - started,
          language: 'cpp',
          framework: input.framework ?? 'arduino',
        };
      }
    }
    const cli = findArduinoCli();
    const args = ['compile', '--fqbn', fqbn, '--output-dir', outDir, '--warnings', 'all'];
    if (isVfs && existsSync(libsDir)) args.push('--libraries', libsDir);
    args.push(sketchDir);
    const res = await runCommand(cli, args, { timeoutMs: 120_000, signal: opts.signal });
    const stdout = res.stdout ?? '';
    const stderr = res.stderr ?? '';
    const diagnostics = parseCompilerOutput(stderr, stdout);
    if (isVfs) {
      const vfsNames = new Set<string>(legacyRootNames);
      for (const p of Object.keys(input.files)) vfsNames.add(basename(p));
      const mainFallback = input.language === 'python' ? 'main.py' : 'main.cpp';
      const mainPath = mainVfsPath ?? mainFallback;
      const generatedSketchFile = `${sketchName}.ino`;
      // Map arduino-cli's generated sketch filename back to the real VFS main source path.
      for (const d of diagnostics) {
        const data = d.data as any;
        if (!data?.file) continue;
        const file = String(data.file);
        if (/\.ino$/i.test(file) || file === generatedSketchFile || basename(file) === generatedSketchFile) {
          data.file = mainPath;
        }
      }
      // Suppress third-party core warnings (e.g. new.cpp) so Problems shows project diagnostics.
      const filtered = diagnostics.filter((d) => {
        if (d.severity === 'error') return true;
        const f = (d.data as any)?.file;
        return !f || vfsNames.has(String(f)) || String(f) === mainPath || String(f) === mainFallback || String(f) === generatedSketchFile;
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
    // Validate required libraries against the installed arduino-cli library list.
    if (Array.isArray(input.libraries) && input.libraries.length > 0 && res.error?.message !== 'Compilation aborted') {
      const validRequired: string[] = [];
      for (const lib of input.libraries) {
        if (typeof lib !== 'string' || !lib.trim()) continue;
        const required = lib.trim();
        if (!isValidLibraryName(required)) {
          diagnostics.push({
            code: 'FW_INVALID_LIBRARY',
            severity: 'error',
            title: 'Invalid library name',
            message: 'Required library name contains unsupported characters.',
            anchors: [],
          });
          continue;
        }
        validRequired.push(required);
      }
      if (validRequired.length > 0) {
        const installed = await getInstalledLibraries(cli);
        if (installed) {
          const available = new Set<string>([...installed, ...vfsLibraryNames(input.files, isVfs ? boardPrefix : '')]);
          for (const required of validRequired) {
            if (isLibraryAvailable(required, available)) continue;
            diagnostics.push({
              code: 'FW_LIBRARY_MISSING',
              severity: 'error',
              title: 'Library not installed',
              message: `Required library "${required}" is not installed. Install it with \`arduino-cli lib install "${required}"\`.`,
              anchors: [],
              data: { library: required },
            });
          }
        }
      }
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
        const sz = await runCommand(avrSize, ['-A', join(outDir, elfFile)], { timeoutMs: 15_000, signal: opts.signal });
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
    if (success) cacheCompileResult(hash, result);
    return result;
  } finally {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore cleanup errors */
    }
  }
}
