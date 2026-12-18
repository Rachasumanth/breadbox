#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Dynamic QA feature & interactive-control inventory scanner (no hardcoded paths).
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SKIP = new Set(['node_modules', '.git', 'dist', 'test-results', '.data', '.venv', '__pycache__', '.vite', 'public']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(ROOT);
const rel = (f) => relative(ROOT, f);
const text = (f) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

const pkg = JSON.parse(text(join(ROOT, 'package.json')) || '{}');
const srcFiles = files.filter((f) => /\.(ts|tsx|js|mjs|py)$/.test(f));

// 1. Backend HTTP + WebSocket endpoints
const endpoints = [];
for (const f of srcFiles) {
  const r = rel(f);
  if (!/^(apps\/api|backend\/|cloud\/|packages\/collab)/.test(r)) continue;
  const content = text(f);
  const re = /\b(?:app|fastify|server)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g;
  let m;
  while ((m = re.exec(content))) endpoints.push({ method: m[1].toUpperCase(), path: m[2], file: r });
  const pyRe = /@(?:app|router)\.(get|post|put|delete|websocket)\(\s*['"]([^'"]+)['"]/g;
  while ((m = pyRe.exec(content))) endpoints.push({ method: m[1].toUpperCase(), path: m[2], file: r, runtime: 'python' });
  const wsRe = /['"`](\/(?:collab|api\/rl\/[^'"`\s]*ws[^'"`\s]*))['"`]/g;
  while ((m = wsRe.exec(content))) endpoints.push({ method: 'WS', path: m[1], file: r });
}
const uniqEndpoints = [...new Map(endpoints.map((e) => [`${e.method} ${e.path} ${e.file}`, e])).values()].sort((a, b) => `${a.path}${a.method}`.localeCompare(`${b.path}${b.method}`));

// 2. JSX-aware UI control scanner
function findTagEnd(src, start) {
  let i = start;
  let brace = 0;
  let quote = null;
  while (i < src.length) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '>' && brace === 0) return i;
    i++;
  }
  return -1;
}

function stripJsx(inner) {
  let out = '';
  let brace = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '{') {
      brace++;
      continue;
    }
    if (ch === '}') {
      brace = Math.max(0, brace - 1);
      continue;
    }
    if (brace === 0) out += ch;
  }
  return out
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function attr(attrs, name) {
  const m = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*)["'\`]\\s*\\})`).exec(attrs);
  return m ? m[1] ?? m[2] ?? m[3] ?? null : null;
}

const components = [];
const rawControls = [];
for (const f of files.filter((f) => /\.(tsx|jsx)$/.test(f) && rel(f).startsWith('apps/web/src/'))) {
  const r = rel(f);
  const content = text(f);
  const compMatches = [...content.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)/g)].map((m) => m[1]);
  const arrowComp = [...content.matchAll(/export\s+const\s+([A-Z][A-Za-z0-9_]*)\s*=/g)].map((m) => m[1]);
  if (compMatches.length || arrowComp.length) components.push({ file: r, components: [...new Set([...compMatches, ...arrowComp])] });

  for (const tag of ['button', 'input', 'select', 'textarea']) {
    const openRe = new RegExp(`<${tag}\\b`, 'g');
    let m;
    while ((m = openRe.exec(content))) {
      const start = m.index;
      const tagEnd = findTagEnd(content, start + tag.length + 1);
      if (tagEnd < 0) continue;
      const attrs = content.slice(start + tag.length + 1, tagEnd);
      const closeIdx = content.indexOf(`</${tag}>`, tagEnd);
      const selfClosing = attrs.trimEnd().endsWith('/');
      const inner = !selfClosing && closeIdx >= 0 && closeIdx - tagEnd < 1200 ? content.slice(tagEnd + 1, closeIdx) : '';
      const aria = attr(attrs, 'aria-label');
      const title = attr(attrs, 'title');
      const placeholder = attr(attrs, 'placeholder');
      const testid = attr(attrs, 'data-testid');
      const type = attr(attrs, 'type');
      const visible = stripJsx(inner);
      const label = aria || title || placeholder || (visible ? visible.slice(0, 70) : '') || testid || (tag === 'button' ? '' : `${tag}${type ? `:${type}` : ''}`);
      if (!label) continue;
      if (tag === 'button' && /^set[A-Z]|^on[A-Z]|=>/.test(label)) continue;
      rawControls.push({ kind: tag, label, file: r, testid: testid ?? null });
    }
  }
  const tabRe = /role=["']tab["']/g;
  while (tabRe.exec(content)) rawControls.push({ kind: 'tab', label: 'tab', file: r, testid: null });
}

// Deduplicate identical controls rendered across files/components (keep first location + all files).
const controlMap = new Map();
for (const c of rawControls) {
  const key = `${c.kind}:${c.label.toLowerCase()}`;
  if (controlMap.has(key)) {
    const ex = controlMap.get(key);
    if (!ex.files.includes(c.file)) ex.files.push(c.file);
  } else {
    controlMap.set(key, { ...c, files: [c.file] });
  }
}
const controls = [...controlMap.values()].map((c, i) => ({ id: `ctl_${i + 1}`, kind: c.kind, label: c.label, file: c.file, files: c.files, testid: c.testid }));

// 3. Browser API usage / client condition dependencies
const browserApis = [
  ['WebGPU', /navigator\.gpu\b/],
  ['WebGL2', /getContext\(['"]webgl2['"]|WebGL2RenderingContext/],
  ['WebGL', /getContext\(['"]webgl['"]/],
  ['WebSerial', /navigator\.serial\b/],
  ['WebUSB', /navigator\.usb\b/],
  ['SharedArrayBuffer', /\bSharedArrayBuffer\b/],
  ['IndexedDB', /\bindexedDB\b/],
  ['FileSystemAccess', /showOpenFilePicker|showSaveFilePicker/],
  ['WebWorker', /\bnew Worker\(/],
  ['PointerEvents', /onPointerDown|pointerdown/],
  ['TouchEvents', /onTouchStart|touchstart/],
  ['SpeechRecognition', /SpeechRecognition|webkitSpeechRecognition/],
  ['Clipboard', /navigator\.clipboard/],
  ['WebSocket', /\bnew WebSocket\(/],
];
const apiUsage = browserApis.map(([name, re]) => ({
  api: name,
  files: files
    .filter((f) => /\.(ts|tsx)$/.test(f) && rel(f).startsWith('apps/web/src/') && re.test(text(f)))
    .map(rel)
    .slice(0, 20),
}));

const routes = ['/', '/join/:token', '/share/:token'];
const modes = ['DESIGN', 'WIRE', 'CODE', 'SIMULATE'];
const modals = files
  .filter((f) => /\.tsx$/.test(f) && rel(f).startsWith('apps/web/src/'))
  .filter((f) => /modal|drawer|ExportKit|AuthModal|ShareModal|JoinPage|Welcome/i.test(rel(f)))
  .map(rel);

const specs = files
  .filter((f) => /tests\/e2e\/.*\.spec\.ts$/.test(rel(f)) || /\.test\.ts$/.test(rel(f)))
  .map((f) => ({ file: rel(f), tests: [...text(f).matchAll(/\b(?:test|it)\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]) }));

const inventory = {
  generatedAt: new Date().toISOString(),
  project: { name: pkg.name, version: pkg.version, workspaces: pkg.workspaces ?? [], scripts: pkg.scripts ?? {} },
  architecture: {
    frontend: { framework: 'React + Vite', entry: rel(files.find((f) => /apps\/web\/src\/main\.tsx$/.test(f)) ?? ''), modes, routes, modals, components },
    backend: { api: 'Fastify (apps/api/src/server.ts)', compiler: 'backend/compiler + arduino-cli', rlEngine: 'FastAPI + PPO + MuJoCo (backend/rl_engine)', agentRuntime: 'backend/agent-runtime (Breadbox Agent SDK SSE)', collab: 'Yjs WebSocket hub (/collab/:projectId)' },
    endpoints: uniqEndpoints,
    clientBrowserApis: apiUsage,
  },
  summary: {
    endpoints: uniqEndpoints.length,
    uiComponents: components.reduce((s, c) => s + c.components.length, 0),
    discoveredControls: controls.length,
    testFiles: specs.length,
    tests: specs.reduce((s, x) => s + x.tests.length, 0),
  },
  controls,
  tests: specs,
};

mkdirSync(join(ROOT, 'test-results'), { recursive: true });
writeFileSync(join(ROOT, 'test-results/qa-inventory.json'), JSON.stringify(inventory, null, 2));
console.log(`QA inventory written: ${inventory.summary.endpoints} endpoints, ${inventory.summary.discoveredControls} unique controls, ${inventory.summary.uiComponents} components, ${inventory.summary.tests} tests`);
