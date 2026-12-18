import type { Part, ProjectDoc } from '../types';
import { listBoardInstances, profileFor, type BoardInstance, type LanguageId } from './toolchains';

export interface PinDefine {
  name: string;
  value: string;
  numeric: string;
  componentId: string;
  partName: string;
  pinId: string;
  boardPinId: string;
  netId: string;
  netKind: string;
}

function shortName(part: Part): string {
  let s = part.id
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  s = s.replace(/_(MODULE|SENSOR|SERVO|DRIVER|BREAKOUT)$/g, '');
  s = s.replace(/_DEVKIT.*$/g, '').replace(/_V\d+$/g, '');
  s = s.replace(/^TT_GEAR_MOTOR$/, 'TT_MOTOR');
  return s.slice(0, 18);
}

/** Convert a board pin id (D9, GPIO21, GP5, A0) to the numeric/constant value used in code. */
export function boardPinValue(boardId: string, pinId: string): string | null {
  const d = pinId.match(/^D(\d+)$/);
  if (d) return String(Number(d[1]));
  const a = pinId.match(/^A(\d+)$/);
  if (a) return boardId.includes('mega') || boardId.includes('nano') ? String(54 + Number(a[1])) : `A${a[1]}`;
  const gpio = pinId.match(/^GPIO(\d+)$/);
  if (gpio) return String(Number(gpio[1]));
  const gp = pinId.match(/^GP(\d+)$/);
  if (gp) return String(Number(gp[1]));
  if (pinId === 'RX0') return '3';
  if (pinId === 'TX0') return '1';
  return null;
}

export function pinValueToPinId(boardId: string, value: string): string | null {
  const v = value.trim();
  if (/^A\d+$/.test(v)) return v;
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    if (boardId.includes('esp32') || boardId.includes('pico') || boardId.includes('rp2040') || boardId.includes('esp8266')) return `GPIO${n}`;
    if (n >= 0 && n <= 21) return `D${n}`;
    return null;
  }
  if (/^(GPIO|GP|D)\d+$/.test(v)) return v;
  return null;
}

export function buildPinDefines(doc: ProjectDoc, catalog: Part[], boardInstanceId: string): PinDefine[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const boardComp = doc.components[boardInstanceId];
  const boardPart = boardComp ? byId.get(boardComp.partId) : undefined;
  const boardId = boardComp?.partId ?? doc.firmware.board;
  const boardPinIds = new Set(boardPart?.electrical.pins.map((p) => p.id) ?? []);
  const defines: PinDefine[] = [];
  const seen = new Set<string>();
  for (const net of Object.values(doc.nets)) {
    const boardConns = net.connections.filter((c) => c.componentId === boardInstanceId);
    if (boardConns.length === 0) continue;
    for (const bc of boardConns) {
      if (!boardPinIds.has(bc.pinId)) continue;
      const boardPin = boardPart?.electrical.pins.find((p) => p.id === bc.pinId);
      if (boardPin && (boardPin.role === 'power' || boardPin.role === 'ground')) continue;
      const value = boardPinValue(boardId, bc.pinId);
      if (value === null) continue;
      for (const conn of net.connections) {
        if (conn.componentId === boardInstanceId) continue;
        const comp = doc.components[conn.componentId];
        const part = comp ? byId.get(comp.partId) : undefined;
        if (!part) continue;
        let name = `PIN_${shortName(part)}_${conn.pinId.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase()}`;
        if (seen.has(name)) name = `${name}_${net.id.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase()}`;
        if (seen.has(name)) continue;
        seen.add(name);
        defines.push({
          name,
          value,
          numeric: value,
          componentId: conn.componentId,
          partName: part.name,
          pinId: conn.pinId,
          boardPinId: bc.pinId,
          netId: net.id,
          netKind: net.kind,
        });
      }
    }
  }
  defines.sort((a, b) => a.name.localeCompare(b.name));
  return defines;
}

export function generatePinsHeader(doc: ProjectDoc, catalog: Part[], boardInstanceId: string, language: LanguageId = 'cpp'): { path: string; content: string } {
  const inst = listBoardInstances(doc, catalog).find((b) => b.id === boardInstanceId);
  const boardId = inst?.boardId ?? doc.firmware.board;
  const defines = buildPinDefines(doc, catalog, boardInstanceId);
  if (language === 'python') {
    const lines: string[] = [
      '# Auto-generated from the WIRE netlist by Breadbox — do not edit by hand.',
      `# Board: ${inst?.label ?? boardId}`,
      '',
    ];
    for (const d of defines) {
      lines.push(`${d.name} = ${d.numeric}  # ${d.partName} ${d.pinId} → ${d.boardPinId} (${d.netId})`);
    }
    if (defines.length === 0) lines.push('# No wired signal pins yet — connect pins in WIRE mode.');
    lines.push('');
    return { path: `firmware/${boardInstanceId}/include/breadbox_pins.py`, content: lines.join('\n') };
  }
  const lines: string[] = [
    '// Auto-generated from the WIRE netlist by Breadbox — do not edit by hand.',
    `// Board: ${inst?.label ?? boardId}`,
    '#pragma once',
    '',
    '#ifndef PIN_LED_BUILTIN',
    '#define PIN_LED_BUILTIN LED_BUILTIN',
    '#endif',
    '',
  ];
  for (const d of defines) {
    lines.push(`#define ${d.name} ${d.numeric}  // ${d.partName} ${d.pinId} → ${d.boardPinId} (${d.netId})`);
  }
  if (defines.length === 0) lines.push('// No wired signal pins yet — connect pins in WIRE mode.');
  lines.push('');
  return { path: `firmware/${boardInstanceId}/include/breadbox_pins.h`, content: lines.join('\n') };
}

export interface ParsedDefine {
  name: string;
  value: string;
  line: number;
}

export function parsePinHeaderContent(content: string): ParsedDefine[] {
  const out: ParsedDefine[] = [];
  content.split('\n').forEach((line, idx) => {
    const c = line.match(/^\s*#define\s+(PIN_[A-Z0-9_]+)\s+([A-Za-z0-9_]+)/);
    if (c) {
      if (c[1] === 'PIN_LED_BUILTIN') return;
      out.push({ name: c[1], value: c[2], line: idx });
      return;
    }
    const py = line.match(/^\s*(PIN_[A-Z0-9_]+)\s*=\s*([A-Za-z0-9_]+)/);
    if (py) out.push({ name: py[1], value: py[2], line: idx });
  });
  return out;
}

export interface PinDrift {
  path: string;
  line: number;
  defineName: string;
  codePinId: string;
  wirePinId: string;
  codeValue: string;
  wireValue: string;
  componentId: string;
  pinId: string;
  netId: string;
  message: string;
}

/** Compare pin defines in the VFS against the canonical WIRE netlist. */
export function detectPinDrift(doc: ProjectDoc, catalog: Part[], boardInstanceId: string): PinDrift[] {
  const inst = listBoardInstances(doc, catalog).find((b) => b.id === boardInstanceId);
  const boardId = inst?.boardId ?? doc.firmware.board;
  const canonical = new Map(buildPinDefines(doc, catalog, boardInstanceId).map((d) => [d.name, d]));
  const drifts: PinDrift[] = [];
  for (const [path, content] of Object.entries(doc.firmware.files ?? {})) {
    if (!path.startsWith(`firmware/${boardInstanceId}/include/breadbox_pins.`)) continue;
    for (const parsed of parsePinHeaderContent(content)) {
      const canon = canonical.get(parsed.name);
      if (!canon) continue;
      if (parsed.value === canon.value) continue;
      const codePinId = pinValueToPinId(boardId, parsed.value) ?? parsed.value;
      if (codePinId === canon.boardPinId) continue;
      drifts.push({
        path,
        line: parsed.line,
        defineName: parsed.name,
        codePinId,
        wirePinId: canon.boardPinId,
        codeValue: parsed.value,
        wireValue: canon.value,
        componentId: canon.componentId,
        pinId: canon.pinId,
        netId: canon.netId,
        message: `Code uses ${codePinId} (${parsed.value}), Wiring connects ${canonOr(canon.boardPinId)} (${canon.value})`,
      });
    }
  }
  return drifts;
}

function canonOr(v: string): string {
  return v;
}

/** Extract pin references from executable code lines for live 3D pin tracing. */
export function traceCodePin(doc: ProjectDoc, catalog: Part[], boardInstanceId: string, lineText: string, lineIdx: number, filePath: string): {
  line: number;
  defineName: string;
  pinId: string;
  componentId?: string;
  targetPinId?: string;
  label: string;
  file: string;
} | null {
  const inst = listBoardInstances(doc, catalog).find((b) => b.id === boardInstanceId);
  const boardId = inst?.boardId ?? doc.firmware.board;
  const defines = buildPinDefines(doc, catalog, boardInstanceId);
  const byName = new Map(defines.map((d) => [d.name, d]));
  const text = lineText.replace(/\/\/.*$/, '');
  // 1. Direct define reference (e.g. PIN_L298N_ENA) or macro use
  for (const [name, d] of byName) {
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      return {
        line: lineIdx,
        defineName: name,
        pinId: d.boardPinId,
        componentId: d.componentId,
        targetPinId: d.pinId,
        label: `${d.partName} ${d.pinId} ↔ ${inst?.profile.label ?? boardId} ${d.boardPinId}`,
        file: filePath,
      };
    }
  }
  // 2. Literal pin numbers in common APIs: pinMode(9, ...), digitalWrite(9, ...), analogWrite(9, ...), Pin(9)
  const api = text.match(/\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead|Pin)\s*\(\s*([A-Za-z0-9_]+)/);
  if (api) {
    const raw = api[1];
    const pinId = pinValueToPinId(boardId, raw) ?? (/^A\d+$/.test(raw) ? raw : null);
    if (pinId) {
      const d = defines.find((x) => x.boardPinId === pinId);
      return {
        line: lineIdx,
        defineName: d?.name ?? pinId,
        pinId,
        componentId: d?.componentId,
        targetPinId: d?.pinId,
        label: d ? `${d.partName} ${d.pinId} ↔ ${inst?.profile.label ?? boardId} ${pinId}` : `${inst?.profile.label ?? boardId} ${pinId} (unconnected)`,
        file: filePath,
      };
    }
  }
  // 3. #define PIN_X 9 in any file
  const def = text.match(/^\s*#define\s+(PIN_[A-Z0-9_]+)\s+([A-Za-z0-9_]+)/) || text.match(/^\s*(PIN_[A-Z0-9_]+)\s*=\s*([A-Za-z0-9_]+)/);
  if (def) {
    const d = byName.get(def[1]);
    const pinId = d?.boardPinId ?? pinValueToPinId(boardId, def[2]);
    if (pinId) {
      return {
        line: lineIdx,
        defineName: def[1],
        pinId,
        componentId: d?.componentId,
        targetPinId: d?.pinId,
        label: d ? `${d.partName} ${d.pinId} ↔ ${inst?.profile.label ?? boardId} ${pinId}` : `${inst?.profile.label ?? boardId} ${pinId}`,
        file: filePath,
      };
    }
  }
  return null;
}
