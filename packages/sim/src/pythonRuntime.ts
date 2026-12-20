// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sandboxed MicroPython & CircuitPython static validation and mock-machine adapter.
 *
 * Pure TypeScript with zero subprocess spawning, zero real filesystem access,
 * and zero network egress. Never claims real hardware or CPython/MicroPython VM
 * execution — always reports `executionMode: 'static-mock-analysis'`.
 */

export type PythonFramework = 'micropython' | 'circuitpython' | 'unknown';

export type PythonDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface PythonDiagnostic {
  severity: PythonDiagnosticSeverity;
  code: string;
  message: string;
  line: number;
  column?: number;
}

export interface ParsedPythonImport {
  kind: 'import' | 'from';
  module: string;
  rootModule: string;
  names: string[];
  line: number;
  allowed: boolean;
  reason?: string;
}

export interface DetectedPythonPeripheral {
  variable: string;
  kind: 'pin' | 'adc' | 'pwm' | 'i2c' | 'spi' | 'uart' | 'neopixel';
  target: string;
  line: number;
}

export interface SimulatedPinState {
  pin: string;
  mode: 'input' | 'output' | 'pwm' | 'adc' | 'unknown';
  value: number | boolean | null;
  dutyCycle?: number;
  lastLine: number;
}

export interface SimulatedPythonAction {
  step: number;
  line: number;
  kind: 'pin_write' | 'pwm_write' | 'sleep' | 'print';
  target?: string;
  value: string | number | boolean;
}

export interface PythonRuntimeOptions {
  /** Optional explicit hint if user/project already knows the target framework. */
  frameworkHint?: 'micropython' | 'circuitpython';
  /** Virtual workspace path for the script (validated for containment inside sandboxRoot). */
  filePath?: string;
  /** Logical root directory for containment checks (never touches real host FS). */
  sandboxRoot?: string;
  /** Maximum UTF-8 source size in bytes (default 64 KiB). */
  maxSourceBytes?: number;
  /** Maximum line count (default 2000). */
  maxLines?: number;
  /** Maximum path string length (default 256). */
  maxPathLength?: number;
  /** Maximum static trace steps (default 500). */
  maxSteps?: number;
  /** Maximum simulated sleep time in ms (default 60_000). */
  maxSimulatedMs?: number;
  /** Allow `import network` strictly as a virtual mock binding (default false). */
  allowMockNetwork?: boolean;
  /** Allow `open()` on safe relative filenames contained inside sandboxRoot (default true). */
  allowVirtualFs?: boolean;
}

export interface PythonRuntimeResult {
  ok: boolean;
  framework: PythonFramework;
  frameworkConfidence: number;
  frameworkIndicators: string[];
  executionMode: 'static-mock-analysis';
  hardwareExecuted: false;
  realSubprocessUsed: false;
  honestNotice: string;
  imports: ParsedPythonImport[];
  blockedImports: ParsedPythonImport[];
  diagnostics: PythonDiagnostic[];
  peripherals: DetectedPythonPeripheral[];
  mockState: {
    pins: Record<string, SimulatedPinState>;
    simulatedTimeMs: number;
    printOutput: string[];
    actions: SimulatedPythonAction[];
    truncated: boolean;
  };
  sourceBytes: number;
  sourceLines: number;
}

export const SHARED_SAFE_MODULES = new Set([
  'time',
  'math',
  'json',
  'random',
  'gc',
  're',
  'struct',
  'collections',
  'array',
  'binascii',
  'hashlib',
  'functools',
  'itertools',
  'typing',
]);

export const MICROPYTHON_SAFE_MODULES = new Set([
  ...SHARED_SAFE_MODULES,
  'machine',
  'utime',
  'ujson',
  'umath',
  'urandom',
  'ure',
  'ustruct',
  'ubinascii',
  'ucollections',
  'uarray',
  'micropython',
  'neopixel',
  'framebuf',
  'dht',
  'onewire',
  'ds18x20',
  'ssd1306',
  'esp32',
  'rp2',
]);

export const CIRCUITPYTHON_SAFE_MODULES = new Set([
  ...SHARED_SAFE_MODULES,
  'board',
  'digitalio',
  'analogio',
  'pwmio',
  'busio',
  'neopixel',
  'adafruit_neopixel',
  'displayio',
  'terminalio',
  'touchio',
  'pulseio',
  'rotaryio',
  'countio',
  'rgbmatrix',
  'framebufferio',
  'ulab',
]);

export const BLOCKED_PYTHON_MODULES = new Set([
  'os',
  'uos',
  'subprocess',
  'socket',
  'usocket',
  'socketpool',
  'ssl',
  'ussl',
  'urllib',
  'http',
  'requests',
  'urequests',
  'ftplib',
  'smtplib',
  'telnetlib',
  'ctypes',
  'cffi',
  'mmap',
  'signal',
  'pty',
  'tty',
  'fcntl',
  'termios',
  'resource',
  'shutil',
  'pathlib',
  'tempfile',
  'glob',
  'pickle',
  'marshal',
  'shelve',
  'importlib',
  'runpy',
  'code',
  'codeop',
  'multiprocessing',
  'threading',
  'concurrent',
  'asyncio',
  'sys',
  'usys',
  'builtins',
  'inspect',
  'webbrowser',
  'sqlite3',
  'pdb',
  'bdb',
]);

const DANGEROUS_ATTR_CALLS: Array<{ pattern: RegExp; code: string; message: string }> = [
  { pattern: /\bos\.system\b/, code: 'BLOCKED_OS_CALL', message: 'Blocked call to os.system()' },
  { pattern: /\bos\.popen\b/, code: 'BLOCKED_OS_CALL', message: 'Blocked call to os.popen()' },
  { pattern: /\bos\.(?:exec\w*|spawn\w*)\b/, code: 'BLOCKED_OS_CALL', message: 'Blocked process execution via os.exec*/spawn*' },
  { pattern: /\bos\.(?:remove|unlink|rmdir|removedirs|chmod|chown|symlink|link|environ)\b/, code: 'BLOCKED_OS_CALL', message: 'Blocked host filesystem/env access via os.*' },
  { pattern: /\buos\.(?:remove|unlink|rmdir|rename|mkdir)\b/, code: 'BLOCKED_OS_CALL', message: 'Blocked filesystem mutation via uos.*' },
  { pattern: /\bsubprocess\.[A-Za-z_]\w*\b/, code: 'BLOCKED_SUBPROCESS', message: 'Blocked subprocess execution' },
  { pattern: /\bctypes\.[A-Za-z_]\w*\b/, code: 'BLOCKED_CTYPES', message: 'Blocked native FFI access via ctypes' },
  { pattern: /\bsocket\.[A-Za-z_]\w*\b/, code: 'BLOCKED_SOCKET', message: 'Blocked raw socket access' },
  { pattern: /\busocket\.[A-Za-z_]\w*\b/, code: 'BLOCKED_SOCKET', message: 'Blocked raw usocket access' },
];

const DANGEROUS_BUILTINS = /\b(eval|exec|compile|__import__|globals|locals|vars)\s*\(/g;

const DANGEROUS_DUNDERS =
  /\b(__builtins__|__subclasses__|__class__|__bases__|__mro__|__globals__|__code__|__closure__|__dict__|__loader__|__spec__|__getattribute__|__reduce__|__reduce_ex__)\b/g;

const BLOCK_HEADER_RE = /^(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with)\b/;

const utf8Encoder = new TextEncoder();

interface StringToken {
  line: number;
  column: number;
  start: number;
  end: number;
  value: string;
  raw: string;
}

interface ScannedSource {
  /** Source with comments and string contents blanked out (preserving newlines & offsets). */
  codeOnly: string;
  strings: StringToken[];
  unclosedStringLine: number | null;
}

/** Comment- and string-aware scanner preserving exact line/column offsets. */
function scanPythonSource(source: string): ScannedSource {
  const out: string[] = new Array<string>(source.length);
  const strings: StringToken[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  let unclosedStringLine: number | null = null;

  while (i < source.length) {
    const ch = source[i];

    // Comment to end of line
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') {
        out[i] = ' ';
        i += 1;
        col += 1;
      }
      continue;
    }

    // String literal (including optional r/b/u/f prefixes)
    if (ch === '"' || ch === "'") {
      const start = i;
      const startLine = line;
      const startCol = col;
      const quote = ch;
      const isTriple = source[i + 1] === quote && source[i + 2] === quote;
      const delimLen = isTriple ? 3 : 1;

      for (let k = 0; k < delimLen; k++) {
        out[i] = ' ';
        i += 1;
        col += 1;
      }

      let closed = false;
      const valChars: string[] = [];
      while (i < source.length) {
        const c = source[i];
        if (c === '\\' && i + 1 < source.length) {
          valChars.push(c, source[i + 1]);
          out[i] = source[i] === '\n' ? '\n' : ' ';
          if (source[i] === '\n') {
            line += 1;
            col = 1;
          } else {
            col += 1;
          }
          i += 1;
          out[i] = source[i] === '\n' ? '\n' : ' ';
          if (source[i] === '\n') {
            line += 1;
            col = 1;
          } else {
            col += 1;
          }
          i += 1;
          continue;
        }
        if (
          isTriple
            ? c === quote && source[i + 1] === quote && source[i + 2] === quote
            : c === quote
        ) {
          for (let k = 0; k < delimLen; k++) {
            out[i] = ' ';
            i += 1;
            col += 1;
          }
          closed = true;
          break;
        }
        if (c === '\n') {
          if (!isTriple) {
            break;
          }
          out[i] = '\n';
          valChars.push('\n');
          line += 1;
          col = 1;
          i += 1;
          continue;
        }
        out[i] = ' ';
        valChars.push(c);
        i += 1;
        col += 1;
      }

      if (!closed && unclosedStringLine === null) {
        unclosedStringLine = startLine;
      }

      strings.push({
        line: startLine,
        column: startCol,
        start,
        end: i,
        value: decodeBasicEscapes(valChars.join('')),
        raw: source.slice(start, i),
      });
      continue;
    }

    out[i] = ch;
    if (ch === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
    i += 1;
  }

  return {
    codeOnly: out.join(''),
    strings,
    unclosedStringLine,
  };
}

function decodeBasicEscapes(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\0/g, '\0')
    .replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(["'\\])/g, '$1');
}

function lineColAtOffset(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lastNewline = -1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: limit - lastNewline };
}

function normalizePosixPath(input: string): string {
  const isAbs = input.startsWith('/');
  const parts = input.replace(/\\/g, '/').split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      } else if (!isAbs) {
        resolved.push('..');
      }
      continue;
    }
    resolved.push(part);
  }
  const joined = resolved.join('/');
  return isAbs ? `/${joined}` : joined;
}

/** Validate that a virtual script/file path stays strictly inside `sandboxRoot`. */
export function validateContainedPath(
  candidate: string,
  sandboxRoot = '/workspace',
  maxPathLength = 256,
): { ok: boolean; normalized?: string; reason?: string } {
  if (!candidate || candidate.trim().length === 0) {
    return { ok: false, reason: 'Path must not be empty' };
  }
  if (candidate.length > maxPathLength) {
    return { ok: false, reason: `Path exceeds max length (${candidate.length} > ${maxPathLength})` };
  }
  if (candidate.includes('\0')) {
    return { ok: false, reason: 'Path contains a null byte' };
  }
  if (candidate.startsWith('~')) {
    return { ok: false, reason: 'Home-directory expansion (~) is blocked outside sandbox' };
  }
  if (/^[a-zA-Z]:[\\/]/.test(candidate)) {
    return { ok: false, reason: `Windows absolute path "${candidate}" escapes sandbox` };
  }
  const normalizedRoot = normalizePosixPath(sandboxRoot.startsWith('/') ? sandboxRoot : `/${sandboxRoot}`);
  const rootPrefix = normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`;

  if (candidate.startsWith('/') || candidate.startsWith('\\')) {
    const normalized = normalizePosixPath(candidate.replace(/\\/g, '/'));
    if (normalized === normalizedRoot || normalized.startsWith(rootPrefix)) {
      return { ok: true, normalized };
    }
    return { ok: false, reason: `Absolute path "${candidate}" is outside sandbox root "${normalizedRoot}"` };
  }

  const normalizedRel = normalizePosixPath(candidate);
  if (normalizedRel === '..' || normalizedRel.startsWith('../')) {
    return { ok: false, reason: `Path traversal "${candidate}" escapes sandbox root` };
  }
  const combined = normalizePosixPath(`${rootPrefix}${normalizedRel}`);
  if (!combined.startsWith(rootPrefix)) {
    return { ok: false, reason: `Resolved path "${combined}" escapes sandbox root "${normalizedRoot}"` };
  }
  return { ok: true, normalized: combined };
}

export function detectPythonFramework(
  source: string,
  hint?: 'micropython' | 'circuitpython',
): { framework: PythonFramework; confidence: number; indicators: string[] } {
  const scanned = scanPythonSource(source);
  const code = scanned.codeOnly;

  const mpIndicators: string[] = [];
  const cpIndicators: string[] = [];

  const mpRules: Array<[string, RegExp]> = [
    ['machine', /\bmachine\b/],
    ['utime', /\butime\b/],
    ['ujson', /\bujson\b/],
    ['ubinascii', /\bubinascii\b/],
    ['micropython', /\bmicropython\b/],
    ['esp32', /\besp32\b/],
    ['rp2', /\brp2\b/],
    ['network', /\bnetwork\b/],
    ['Pin()', /\bPin\s*\(/],
    ['sleep_ms()', /\bsleep_ms\s*\(/],
    ['ticks_ms()', /\bticks_ms\s*\(/],
    ['SoftI2C', /\bSoftI2C\b/],
  ];
  const cpRules: Array<[string, RegExp]> = [
    ['board', /\bboard\b/],
    ['digitalio', /\bdigitalio\b/],
    ['analogio', /\banalogio\b/],
    ['pwmio', /\bpwmio\b/],
    ['busio', /\bbusio\b/],
    ['displayio', /\bdisplayio\b/],
    ['terminalio', /\bterminalio\b/],
    ['touchio', /\btouchio\b/],
    ['pulseio', /\bpulseio\b/],
    ['rotaryio', /\brotaryio\b/],
    ['adafruit_*', /\badafruit_[A-Za-z0-9_]+\b/],
    ['supervisor', /\bsupervisor\b/],
    ['microcontroller', /\bmicrocontroller\b/],
  ];

  for (const [label, re] of mpRules) {
    if (re.test(code)) mpIndicators.push(label);
  }
  for (const [label, re] of cpRules) {
    if (re.test(code)) cpIndicators.push(label);
  }

  if (mpIndicators.length === 0 && cpIndicators.length === 0) {
    if (hint) {
      return { framework: hint, confidence: 0.6, indicators: [`hint:${hint}`] };
    }
    return { framework: 'unknown', confidence: 0, indicators: [] };
  }

  if (mpIndicators.length > cpIndicators.length) {
    const conf = Math.min(1, mpIndicators.length / (mpIndicators.length + cpIndicators.length));
    return { framework: 'micropython', confidence: Number(conf.toFixed(2)), indicators: mpIndicators };
  }
  if (cpIndicators.length > mpIndicators.length) {
    const conf = Math.min(1, cpIndicators.length / (mpIndicators.length + cpIndicators.length));
    return { framework: 'circuitpython', confidence: Number(conf.toFixed(2)), indicators: cpIndicators };
  }
  // Tie-break with hint if available, otherwise prefer micropython conservatively.
  const chosen: PythonFramework = hint ?? 'micropython';
  return {
    framework: chosen,
    confidence: 0.5,
    indicators: chosen === 'micropython' ? mpIndicators : cpIndicators,
  };
}

function isModuleAllowed(
  rootModule: string,
  framework: PythonFramework,
  allowMockNetwork: boolean,
): { allowed: boolean; reason?: string; code?: string } {
  if (rootModule === 'network') {
    if (allowMockNetwork) {
      return { allowed: true };
    }
    return {
      allowed: false,
      code: 'BLOCKED_NETWORK_EGRESS',
      reason: 'Module "network" is blocked by default to prevent raw network egress (set allowMockNetwork=true for virtual mock binding).',
    };
  }
  if (BLOCKED_PYTHON_MODULES.has(rootModule)) {
    return {
      allowed: false,
      code: 'BLOCKED_IMPORT',
      reason: `Import "${rootModule}" is blocked in the sandbox.`,
    };
  }
  if (SHARED_SAFE_MODULES.has(rootModule)) {
    return { allowed: true };
  }
  if (framework === 'micropython' && MICROPYTHON_SAFE_MODULES.has(rootModule)) {
    return { allowed: true };
  }
  if (framework === 'circuitpython' && CIRCUITPYTHON_SAFE_MODULES.has(rootModule)) {
    return { allowed: true };
  }
  if (
    framework === 'unknown' &&
    (MICROPYTHON_SAFE_MODULES.has(rootModule) || CIRCUITPYTHON_SAFE_MODULES.has(rootModule))
  ) {
    return { allowed: true };
  }
  return {
    allowed: false,
    code: 'UNALLOWLISTED_IMPORT',
    reason: `Import "${rootModule}" is not in the safe ${framework === 'unknown' ? 'MicroPython/CircuitPython' : framework} allowlist.`,
  };
}

function parseImports(
  codeOnly: string,
  framework: PythonFramework,
  allowMockNetwork: boolean,
  diagnostics: PythonDiagnostic[],
): ParsedPythonImport[] {
  const results: ParsedPythonImport[] = [];
  const lines = codeOnly.split('\n');

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const trimmed = lines[idx].trim();
    if (!trimmed) continue;

    // `import a, b.c as d`
    const importMatch = /^import\s+(.+)$/.exec(trimmed);
    if (importMatch) {
      const specs = importMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      for (const spec of specs) {
        const modName = spec.split(/\s+as\s+/)[0].trim();
        const rootModule = modName.split('.')[0];
        if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(modName)) continue;
        const check = isModuleAllowed(rootModule, framework, allowMockNetwork);
        const entry: ParsedPythonImport = {
          kind: 'import',
          module: modName,
          rootModule,
          names: [],
          line: lineNum,
          allowed: check.allowed,
          ...(check.reason ? { reason: check.reason } : {}),
        };
        results.push(entry);
        if (!check.allowed) {
          diagnostics.push({
            severity: 'error',
            code: check.code ?? 'BLOCKED_IMPORT',
            message: check.reason ?? `Blocked import "${modName}"`,
            line: lineNum,
          });
        } else if (rootModule === 'network' && allowMockNetwork) {
          diagnostics.push({
            severity: 'info',
            code: 'MOCK_NETWORK_BINDING',
            message: 'Module "network" bound to virtual mock Wi-Fi/MQTT only (no real egress).',
            line: lineNum,
          });
        }
      }
      continue;
    }

    // `from a.b import c, d as e`
    const fromMatch = /^from\s+(\.*([A-Za-z_][A-Za-z0-9_.]*)?)\s+import\s+(.+)$/.exec(trimmed);
    if (fromMatch) {
      const fullMod = fromMatch[1];
      const namesRaw = fromMatch[3].replace(/[()]/g, '');
      const names = namesRaw
        .split(',')
        .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
        .filter(Boolean);

      if (fullMod.startsWith('.')) {
        const entry: ParsedPythonImport = {
          kind: 'from',
          module: fullMod,
          rootModule: fullMod,
          names,
          line: lineNum,
          allowed: false,
          reason: 'Relative imports are blocked in single-file sandbox mode.',
        };
        results.push(entry);
        diagnostics.push({
          severity: 'error',
          code: 'BLOCKED_RELATIVE_IMPORT',
          message: `Relative import "${fullMod}" is blocked in the sandbox.`,
          line: lineNum,
        });
        continue;
      }

      const rootModule = fullMod.split('.')[0];
      const check = isModuleAllowed(rootModule, framework, allowMockNetwork);
      const entry: ParsedPythonImport = {
        kind: 'from',
        module: fullMod,
        rootModule,
        names,
        line: lineNum,
        allowed: check.allowed,
        ...(check.reason ? { reason: check.reason } : {}),
      };
      results.push(entry);
      if (!check.allowed) {
        diagnostics.push({
          severity: 'error',
          code: check.code ?? 'BLOCKED_IMPORT',
          message: check.reason ?? `Blocked import from "${fullMod}"`,
          line: lineNum,
        });
      } else if (rootModule === 'network' && allowMockNetwork) {
        diagnostics.push({
          severity: 'info',
          code: 'MOCK_NETWORK_BINDING',
          message: 'Module "network" bound to virtual mock Wi-Fi/MQTT only (no real egress).',
          line: lineNum,
        });
      }
    }
  }

  return results;
}

function checkOpenCalls(
  source: string,
  scanned: ScannedSource,
  sandboxRoot: string,
  maxPathLength: number,
  allowVirtualFs: boolean,
  diagnostics: PythonDiagnostic[],
): void {
  const openRe = /\bopen\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(scanned.codeOnly)) !== null) {
    const pos = lineColAtOffset(source, match.index);
    const argsStart = match.index + match[0].length;
    // Locate first string token immediately following `open(` using original source (not blanked codeOnly).
    const between = source.slice(argsStart);
    const wsLen = /^\s*(?:[rRbBuUfF]{0,2})/.exec(between)?.[0].length ?? 0;
    const expectedStart = argsStart + wsLen;
    const token = scanned.strings.find((s) => s.start === expectedStart);

    if (!token) {
      diagnostics.push({
        severity: 'error',
        code: 'BLOCKED_DYNAMIC_OPEN',
        message: 'open() requires a static literal path contained within the sandbox workspace.',
        line: pos.line,
        column: pos.column,
      });
      continue;
    }

    const contained = validateContainedPath(token.value, sandboxRoot, maxPathLength);
    if (!contained.ok) {
      diagnostics.push({
        severity: 'error',
        code: 'BLOCKED_FILE_ACCESS',
        message: `Blocked open("${token.value}"): ${contained.reason}`,
        line: pos.line,
        column: pos.column,
      });
      continue;
    }

    if (!allowVirtualFs) {
      diagnostics.push({
        severity: 'error',
        code: 'BLOCKED_FILE_ACCESS',
        message: `File access via open("${token.value}") is disabled by sandbox policy.`,
        line: pos.line,
        column: pos.column,
      });
    } else {
      diagnostics.push({
        severity: 'info',
        code: 'VIRTUAL_FS_PATH',
        message: `open("${token.value}") validated as virtual path "${contained.normalized}" (no host FS access).`,
        line: pos.line,
        column: pos.column,
      });
    }
  }
}

function checkSyntaxBasics(
  codeOnly: string,
  unclosedStringLine: number | null,
  diagnostics: PythonDiagnostic[],
): void {
  if (unclosedStringLine !== null) {
    diagnostics.push({
      severity: 'error',
      code: 'SYNTAX_UNCLOSED_STRING',
      message: 'Unterminated string literal.',
      line: unclosedStringLine,
    });
  }

  // Balanced brackets/parentheses/braces
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let line = 1;
  let col = 1;
  for (let i = 0; i < codeOnly.length; i++) {
    const ch = codeOnly[i];
    if (ch === '\n') {
      line += 1;
      col = 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push({ ch, line, col });
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const top = stack.pop();
      if (!top || top.ch !== pairs[ch]) {
        diagnostics.push({
          severity: 'error',
          code: 'SYNTAX_UNMATCHED_BRACKET',
          message: `Unmatched closing "${ch}".`,
          line,
          column: col,
        });
      }
    }
    col += 1;
  }
  for (const leftover of stack) {
    diagnostics.push({
      severity: 'error',
      code: 'SYNTAX_UNMATCHED_BRACKET',
      message: `Unclosed "${leftover.ch}".`,
      line: leftover.line,
      column: leftover.col,
    });
  }

  const lines = codeOnly.split('\n');
  let sawTabs = false;
  let sawSpaces = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const indent = /^[ \t]+/.exec(raw)?.[0] ?? '';
    if (indent.includes('\t')) sawTabs = true;
    if (indent.includes(' ')) sawSpaces = true;
    const trimmed = raw.trim();
    if (
      trimmed &&
      BLOCK_HEADER_RE.test(trimmed) &&
      !trimmed.includes(':') &&
      !trimmed.endsWith('\\') &&
      !trimmed.endsWith('(') &&
      !trimmed.endsWith('[') &&
      !trimmed.endsWith('{')
    ) {
      // Skip single-line ternary `x = a if c else b`
      if (!/^(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(trimmed)) {
        continue;
      }
      diagnostics.push({
        severity: 'error',
        code: 'SYNTAX_MISSING_COLON',
        message: `Expected ":" at end of block header.`,
        line: i + 1,
      });
    }
  }
  if (sawTabs && sawSpaces) {
    diagnostics.push({
      severity: 'warning',
      code: 'STYLE_MIXED_INDENT',
      message: 'Mixed tabs and spaces detected in indentation.',
      line: 1,
    });
  }
}

function extractPeripheralsAndTrace(
  source: string,
  scanned: ScannedSource,
  maxSteps: number,
  maxSimulatedMs: number,
): {
  peripherals: DetectedPythonPeripheral[];
  pins: Record<string, SimulatedPinState>;
  simulatedTimeMs: number;
  printOutput: string[];
  actions: SimulatedPythonAction[];
  truncated: boolean;
} {
  const peripherals: DetectedPythonPeripheral[] = [];
  const pins: Record<string, SimulatedPinState> = {};
  const printOutput: string[] = [];
  const actions: SimulatedPythonAction[] = [];
  let simulatedTimeMs = 0;
  let truncated = false;

  const lines = source.split('\n');
  const recordAction = (action: Omit<SimulatedPythonAction, 'step'>) => {
    if (actions.length >= maxSteps) {
      truncated = true;
      return;
    }
    actions.push({ step: actions.length + 1, ...action });
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    // Strip trailing comment naively only after verifying not inside string (use simple split for trace clarity)
    const line = stripInlineComment(raw).trim();
    if (!line) continue;

    // MicroPython Pin: `led = Pin(2, Pin.OUT)` or `led = machine.Pin(2, machine.Pin.OUT)`
    const mpPin = /^([A-Za-z_]\w*)\s*=\s*(?:machine\.)?Pin\(\s*([^,)]+)(?:\s*,\s*([^,)]+))?/.exec(line);
    if (mpPin) {
      const [, variable, target, modeExpr] = mpPin;
      const mode: SimulatedPinState['mode'] = modeExpr?.includes('OUT')
        ? 'output'
        : modeExpr?.includes('IN')
          ? 'input'
          : 'unknown';
      peripherals.push({ variable, kind: 'pin', target: target.trim(), line: lineNum });
      pins[variable] = { pin: target.trim(), mode, value: mode === 'output' ? 0 : null, lastLine: lineNum };
      continue;
    }

    // MicroPython ADC / PWM / I2C / SPI / UART / NeoPixel
    const mpAdc = /^([A-Za-z_]\w*)\s*=\s*(?:machine\.)?ADC\(\s*(?:(?:machine\.)?Pin\(\s*([^)]+)\)|([^)]+))/.exec(line);
    if (mpAdc) {
      const target = (mpAdc[2] ?? mpAdc[3] ?? '').trim();
      peripherals.push({ variable: mpAdc[1], kind: 'adc', target, line: lineNum });
      pins[mpAdc[1]] = { pin: target, mode: 'adc', value: null, lastLine: lineNum };
      continue;
    }
    const mpPwm = /^([A-Za-z_]\w*)\s*=\s*(?:machine\.)?PWM\(\s*(?:(?:machine\.)?Pin\(\s*([^)]+)\)|([^,)]+))/.exec(line);
    if (mpPwm) {
      const target = (mpPwm[2] ?? mpPwm[3] ?? '').trim();
      peripherals.push({ variable: mpPwm[1], kind: 'pwm', target, line: lineNum });
      pins[mpPwm[1]] = { pin: target, mode: 'pwm', value: 0, dutyCycle: 0, lastLine: lineNum };
      continue;
    }
    const mpBus = /^([A-Za-z_]\w*)\s*=\s*(?:machine\.)?(SoftI2C|I2C|SoftSPI|SPI|UART)\(([^)]*)\)/.exec(line);
    if (mpBus) {
      const kind = mpBus[2].toLowerCase().includes('i2c')
        ? 'i2c'
        : mpBus[2].toLowerCase().includes('spi')
          ? 'spi'
          : 'uart';
      peripherals.push({ variable: mpBus[1], kind, target: mpBus[3].trim() || mpBus[2], line: lineNum });
      continue;
    }
    const neo = /^([A-Za-z_]\w*)\s*=\s*(?:neopixel\.)?NeoPixel\(\s*([^,)]+)/.exec(line);
    if (neo) {
      peripherals.push({ variable: neo[1], kind: 'neopixel', target: neo[2].trim(), line: lineNum });
      continue;
    }

    // CircuitPython digitalio / analogio / pwmio / busio
    const cpDio = /^([A-Za-z_]\w*)\s*=\s*digitalio\.DigitalInOut\(\s*([^)]+)\)/.exec(line);
    if (cpDio) {
      peripherals.push({ variable: cpDio[1], kind: 'pin', target: cpDio[2].trim(), line: lineNum });
      pins[cpDio[1]] = { pin: cpDio[2].trim(), mode: 'unknown', value: null, lastLine: lineNum };
      continue;
    }
    const cpAio = /^([A-Za-z_]\w*)\s*=\s*analogio\.AnalogIn\(\s*([^)]+)\)/.exec(line);
    if (cpAio) {
      peripherals.push({ variable: cpAio[1], kind: 'adc', target: cpAio[2].trim(), line: lineNum });
      pins[cpAio[1]] = { pin: cpAio[2].trim(), mode: 'adc', value: null, lastLine: lineNum };
      continue;
    }
    const cpPwm = /^([A-Za-z_]\w*)\s*=\s*pwmio\.PWMOut\(\s*([^,)]+)/.exec(line);
    if (cpPwm) {
      peripherals.push({ variable: cpPwm[1], kind: 'pwm', target: cpPwm[2].trim(), line: lineNum });
      pins[cpPwm[1]] = { pin: cpPwm[2].trim(), mode: 'pwm', value: 0, dutyCycle: 0, lastLine: lineNum };
      continue;
    }
    const cpBus = /^([A-Za-z_]\w*)\s*=\s*busio\.(I2C|SPI|UART)\(([^)]*)\)/.exec(line);
    if (cpBus) {
      const kind = cpBus[2].toLowerCase() as 'i2c' | 'spi' | 'uart';
      peripherals.push({ variable: cpBus[1], kind, target: cpBus[3].trim() || cpBus[2], line: lineNum });
      continue;
    }

    // CircuitPython direction assignment: `led.direction = digitalio.Direction.OUTPUT`
    const cpDir = /^([A-Za-z_]\w*)\.direction\s*=\s*(?:digitalio\.)?Direction\.(OUTPUT|INPUT)/.exec(line);
    if (cpDir && pins[cpDir[1]]) {
      pins[cpDir[1]].mode = cpDir[2] === 'OUTPUT' ? 'output' : 'input';
      pins[cpDir[1]].lastLine = lineNum;
      continue;
    }

    // Simple literal writes / calls for deterministic trace
    const onOff = /^([A-Za-z_]\w*)\.(on|off)\(\s*\)$/.exec(line);
    if (onOff && pins[onOff[1]]) {
      const val = onOff[2] === 'on' ? 1 : 0;
      pins[onOff[1]].value = val;
      pins[onOff[1]].lastLine = lineNum;
      recordAction({ line: lineNum, kind: 'pin_write', target: onOff[1], value: val });
      continue;
    }
    const valCall = /^([A-Za-z_]\w*)\.value\(\s*(0|1|True|False)\s*\)$/.exec(line);
    if (valCall && pins[valCall[1]]) {
      const val = valCall[2] === '1' || valCall[2] === 'True' ? 1 : 0;
      pins[valCall[1]].value = val;
      pins[valCall[1]].lastLine = lineNum;
      recordAction({ line: lineNum, kind: 'pin_write', target: valCall[1], value: val });
      continue;
    }
    const valAssign = /^([A-Za-z_]\w*)\.value\s*=\s*(0|1|True|False)$/.exec(line);
    if (valAssign && pins[valAssign[1]]) {
      const val = valAssign[2] === 'True' || valAssign[2] === '1';
      pins[valAssign[1]].value = val;
      pins[valAssign[1]].lastLine = lineNum;
      recordAction({ line: lineNum, kind: 'pin_write', target: valAssign[1], value: val });
      continue;
    }
    const pwmDuty = /^([A-Za-z_]\w*)\.(duty_u16|duty)\(\s*(\d+)\s*\)$/.exec(line);
    if (pwmDuty && pins[pwmDuty[1]]) {
      const rawVal = Number(pwmDuty[3]);
      const duty = pwmDuty[2] === 'duty_u16' ? Math.min(1, rawVal / 65535) : Math.min(1, rawVal / 1023);
      pins[pwmDuty[1]].value = rawVal;
      pins[pwmDuty[1]].dutyCycle = Number(duty.toFixed(4));
      pins[pwmDuty[1]].lastLine = lineNum;
      recordAction({ line: lineNum, kind: 'pwm_write', target: pwmDuty[1], value: rawVal });
      continue;
    }
    const sleepMatch = /^(?:u?time\.)?(sleep_ms|sleep_us|sleep)\(\s*(\d+(?:\.\d+)?)\s*\)$/.exec(line);
    if (sleepMatch) {
      const num = Number(sleepMatch[2]);
      const ms = sleepMatch[1] === 'sleep' ? num * 1000 : sleepMatch[1] === 'sleep_us' ? num / 1000 : num;
      if (simulatedTimeMs + ms > maxSimulatedMs) {
        simulatedTimeMs = maxSimulatedMs;
        truncated = true;
      } else {
        simulatedTimeMs += ms;
      }
      recordAction({ line: lineNum, kind: 'sleep', value: ms });
      continue;
    }
    const printMatch = /^print\(\s*(['"])(.*)\1\s*\)$/.exec(line);
    if (printMatch) {
      const text = decodeBasicEscapes(printMatch[2]);
      printOutput.push(text);
      recordAction({ line: lineNum, kind: 'print', value: text });
    }
  }

  // Silence unused parameter warning if future AST hook uses scanned.strings
  void scanned;

  return { peripherals, pins, simulatedTimeMs, printOutput, actions, truncated };
}

function stripInlineComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#') return line.slice(0, i);
  }
  return line;
}

/**
 * Validate and statically simulate a MicroPython or CircuitPython script inside
 * an explicit allowlist sandbox. Honest by design: never claims hardware execution.
 */
export function runSandboxedPython(
  source: string,
  options: PythonRuntimeOptions = {},
): PythonRuntimeResult {
  const maxSourceBytes = Math.max(1, Math.floor(options.maxSourceBytes ?? 64 * 1024));
  const maxLines = Math.max(1, Math.floor(options.maxLines ?? 2000));
  const maxPathLength = Math.max(1, Math.floor(options.maxPathLength ?? 256));
  const maxSteps = Math.max(1, Math.floor(options.maxSteps ?? 500));
  const maxSimulatedMs = Math.max(0, Math.floor(options.maxSimulatedMs ?? 60_000));
  const sandboxRoot = options.sandboxRoot ?? '/workspace';
  const allowMockNetwork = options.allowMockNetwork ?? false;
  const allowVirtualFs = options.allowVirtualFs ?? true;

  const diagnostics: PythonDiagnostic[] = [];
  const sourceBytes = utf8Encoder.encode(source).byteLength;
  const sourceLines = source.length === 0 ? 0 : source.split('\n').length;

  const honestNotice =
    'Static allowlist validation and mock-machine trace only; no physical microcontroller or host Python subprocess was executed.';

  const emptyResult = (framework: PythonFramework = options.frameworkHint ?? 'unknown'): PythonRuntimeResult => ({
    ok: false,
    framework,
    frameworkConfidence: 0,
    frameworkIndicators: [],
    executionMode: 'static-mock-analysis',
    hardwareExecuted: false,
    realSubprocessUsed: false,
    honestNotice,
    imports: [],
    blockedImports: [],
    diagnostics,
    peripherals: [],
    mockState: {
      pins: {},
      simulatedTimeMs: 0,
      printOutput: [],
      actions: [],
      truncated: false,
    },
    sourceBytes,
    sourceLines,
  });

  if (options.filePath !== undefined) {
    const pathCheck = validateContainedPath(options.filePath, sandboxRoot, maxPathLength);
    if (!pathCheck.ok) {
      diagnostics.push({
        severity: 'error',
        code: 'PATH_CONTAINMENT_VIOLATION',
        message: pathCheck.reason ?? `Invalid script path "${options.filePath}"`,
        line: 1,
      });
      return emptyResult();
    }
  }

  if (source.includes('\0')) {
    diagnostics.push({
      severity: 'error',
      code: 'NULL_BYTE_DETECTED',
      message: 'Source code must not contain null bytes (U+0000).',
      line: 1,
    });
    return emptyResult();
  }

  if (sourceBytes > maxSourceBytes) {
    diagnostics.push({
      severity: 'error',
      code: 'SOURCE_TOO_LARGE',
      message: `Source exceeds maximum size (${sourceBytes} > ${maxSourceBytes} bytes).`,
      line: 1,
    });
    return emptyResult();
  }

  if (sourceLines > maxLines) {
    diagnostics.push({
      severity: 'error',
      code: 'SOURCE_TOO_MANY_LINES',
      message: `Source exceeds maximum line count (${sourceLines} > ${maxLines} lines).`,
      line: 1,
    });
    return emptyResult();
  }

  const detected = detectPythonFramework(source, options.frameworkHint);
  const scanned = scanPythonSource(source);

  const imports = parseImports(scanned.codeOnly, detected.framework, allowMockNetwork, diagnostics);
  const blockedImports = imports.filter((i) => !i.allowed);

  // Check dangerous attribute calls outside comments/strings
  for (const rule of DANGEROUS_ATTR_CALLS) {
    const match = rule.pattern.exec(scanned.codeOnly);
    if (match) {
      const pos = lineColAtOffset(source, match.index);
      diagnostics.push({
        severity: 'error',
        code: rule.code,
        message: rule.message,
        line: pos.line,
        column: pos.column,
      });
    }
  }

  // Check dangerous builtins (eval, exec, compile, __import__, globals, locals, vars)
  DANGEROUS_BUILTINS.lastIndex = 0;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = DANGEROUS_BUILTINS.exec(scanned.codeOnly)) !== null) {
    const pos = lineColAtOffset(source, bMatch.index);
    diagnostics.push({
      severity: 'error',
      code: 'BLOCKED_BUILTIN',
      message: `Blocked dynamic/reflection builtin "${bMatch[1]}()"`,
      line: pos.line,
      column: pos.column,
    });
  }

  // Check dunder sandbox escapes
  DANGEROUS_DUNDERS.lastIndex = 0;
  let dMatch: RegExpExecArray | null;
  while ((dMatch = DANGEROUS_DUNDERS.exec(scanned.codeOnly)) !== null) {
    const pos = lineColAtOffset(source, dMatch.index);
    diagnostics.push({
      severity: 'error',
      code: 'BLOCKED_DUNDER_ESCAPE',
      message: `Blocked dunder attribute "${dMatch[1]}"`,
      line: pos.line,
      column: pos.column,
    });
  }

  // Check open() path containment
  checkOpenCalls(source, scanned, sandboxRoot, maxPathLength, allowVirtualFs, diagnostics);

  // Basic syntax checks
  checkSyntaxBasics(scanned.codeOnly, scanned.unclosedStringLine, diagnostics);

  const trace = extractPeripheralsAndTrace(source, scanned, maxSteps, maxSimulatedMs);

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  return {
    ok: !hasErrors,
    framework: detected.framework,
    frameworkConfidence: detected.confidence,
    frameworkIndicators: detected.indicators,
    executionMode: 'static-mock-analysis',
    hardwareExecuted: false,
    realSubprocessUsed: false,
    honestNotice,
    imports,
    blockedImports,
    diagnostics,
    peripherals: trace.peripherals,
    mockState: {
      pins: trace.pins,
      simulatedTimeMs: trace.simulatedTimeMs,
      printOutput: trace.printOutput,
      actions: trace.actions,
      truncated: trace.truncated,
    },
    sourceBytes,
    sourceLines,
  };
}
