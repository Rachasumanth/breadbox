// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import type { ComponentPackage, Pin, ProjectDoc } from '@breadbox/schema';
import type { Catalog } from '@breadbox/catalog';

export type WireColorName =
  | 'red'
  | 'orange'
  | 'black'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'violet'
  | 'brown'
  | 'white'
  | 'gray';

export interface WireColor {
  name: WireColorName;
  hex: string;
  label: string;
}

export interface HarnessWire {
  wireId: string;
  netId: string;
  netName: string;
  kind: 'power' | 'ground' | 'signal';
  fromComponentId: string;
  fromComponentName: string;
  fromPinId: string;
  toComponentId: string;
  toComponentName: string;
  toPinId: string;
  estimatedCurrentMa: number;
  awg: number;
  color: WireColor;
  lengthMm: number;
  terminationHint: string;
  notes?: string;
}

export interface HarnessSummary {
  wireCount: number;
  totalLengthMm: number;
  byAwg: Record<string, { count: number; lengthMm: number }>;
  byColor: Record<string, { count: number; lengthMm: number }>;
  byKind: Record<'power' | 'ground' | 'signal', number>;
}

export interface HarnessSheet {
  projectId: string;
  projectName: string;
  board: string;
  catalogVersion: string;
  generatedAt?: string;
  checksumSha256: string;
  wires: HarnessWire[];
  summary: HarnessSummary;
  qrPayloadJson: string;
  qrPayloadUri: string;
}

export interface HarnessOptions {
  /** Routing slack multiplier applied to Manhattan/Euclidean distance (default 1.25). */
  slackFactor?: number;
  /** Minimum cut length in mm (default 60). */
  minLengthMm?: number;
  /** Fallback length when components lack usable coordinates (default 150). */
  defaultLengthMm?: number;
  /** Optional explicit per-net current overrides in mA. */
  netCurrentOverridesMa?: Record<string, number>;
  /** Optional fixed timestamp for deterministic output. */
  generatedAt?: string;
  /** Custom URI prefix for the bench lookup QR payload (default "breadbox://bench"). */
  qrBaseUri?: string;
}

const WIRE_COLORS: Record<WireColorName, WireColor> = {
  red: { name: 'red', hex: '#d32f2f', label: 'Red' },
  orange: { name: 'orange', hex: '#ef6c00', label: 'Orange' },
  black: { name: 'black', hex: '#212121', label: 'Black' },
  yellow: { name: 'yellow', hex: '#fbc02d', label: 'Yellow' },
  green: { name: 'green', hex: '#2e7d32', label: 'Green' },
  blue: { name: 'blue', hex: '#1565c0', label: 'Blue' },
  violet: { name: 'violet', hex: '#6a1b9a', label: 'Violet' },
  brown: { name: 'brown', hex: '#6d4c41', label: 'Brown' },
  white: { name: 'white', hex: '#e0e0e0', label: 'White' },
  gray: { name: 'gray', hex: '#616161', label: 'Gray' },
};

const SIGNAL_CYCLE: WireColorName[] = ['blue', 'green', 'yellow', 'violet', 'brown', 'white', 'gray'];

/** Conservative chassis/hookup wire ampacity table (single wire, free air, low-voltage bench use). */
const AWG_TABLE: ReadonlyArray<{ awg: number; maxMa: number; ohmPerMeter: number }> = [
  { awg: 28, maxMa: 350, ohmPerMeter: 0.213 },
  { awg: 26, maxMa: 600, ohmPerMeter: 0.134 },
  { awg: 24, maxMa: 1000, ohmPerMeter: 0.0842 },
  { awg: 22, maxMa: 1800, ohmPerMeter: 0.053 },
  { awg: 20, maxMa: 3000, ohmPerMeter: 0.0333 },
  { awg: 18, maxMa: 5000, ohmPerMeter: 0.021 },
  { awg: 16, maxMa: 8000, ohmPerMeter: 0.0132 },
  { awg: 14, maxMa: 12000, ohmPerMeter: 0.0083 },
  { awg: 12, maxMa: 18000, ohmPerMeter: 0.0052 },
];

const KIND_ORDER: Record<'power' | 'ground' | 'signal', number> = {
  power: 0,
  ground: 1,
  signal: 2,
};

/** Strictly escape text for HTML/XML/SVG element content and quoted attributes. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape arbitrary text for safe inclusion inside Markdown tables and inline spans. */
export function escapeMarkdown(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([*_`[\]])/g, '\\$1');
}

/** RFC 4180 CSV escaping with spreadsheet formula-injection neutralization. */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Recommend a hookup wire AWG gauge from expected load current (mA) and optional
 * run length (mm) / max voltage drop (V, round-trip 2x length).
 * Returns smaller AWG numbers (thicker wire) for higher current or excessive voltage drop.
 */
export function recommendAwg(currentMa: number, lengthMm = 0, maxDropV = 0.25): number {
  const ampsInput = Number.isFinite(currentMa) && currentMa > 0 ? currentMa / 1000 : 0;
  const effectiveMa = Math.max(0, ampsInput * 1000);
  const metersOneWay = Number.isFinite(lengthMm) && lengthMm > 0 ? lengthMm / 1000 : 0;
  const dropBudget = Number.isFinite(maxDropV) && maxDropV > 0 ? maxDropV : 0.25;

  for (const row of AWG_TABLE) {
    if (effectiveMa > row.maxMa) continue;
    if (metersOneWay > 0 && ampsInput > 0) {
      const dropV = ampsInput * (row.ohmPerMeter * metersOneWay * 2);
      if (dropV > dropBudget) continue;
    }
    return row.awg;
  }
  return 12;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function displayComponentName(doc: ProjectDoc, catalog: Catalog, compId: string): string {
  const comp = doc.components[compId];
  if (!comp) return compId;
  const part = catalog.get(comp.partId);
  return comp.label ?? part?.name ?? comp.partId;
}

function findPin(part: ComponentPackage | undefined, pinId: string): Pin | undefined {
  return part?.electrical.pins.find((p) => p.id === pinId);
}

function estimateSegmentCurrentMa(
  kind: 'power' | 'ground' | 'signal',
  netName: string,
  fromPart: ComponentPackage | undefined,
  fromPin: Pin | undefined,
  toPart: ComponentPackage | undefined,
  toPin: Pin | undefined,
  overrideMa?: number,
): number {
  if (overrideMa !== undefined && Number.isFinite(overrideMa) && overrideMa >= 0) {
    return Math.round(overrideMa);
  }
  if (kind === 'signal') {
    const pinMax = Math.min(fromPin?.maxCurrentMa ?? 20, toPin?.maxCurrentMa ?? 20);
    return Math.max(10, Math.round(Math.min(pinMax, 40)));
  }

  const candidates: number[] = [];
  for (const part of [fromPart, toPart]) {
    if (typeof part?.electrical.typicalCurrentMa === 'number' && Number.isFinite(part.electrical.typicalCurrentMa)) {
      candidates.push(part.electrical.typicalCurrentMa);
    }
    const kindTag = part?.behavioral?.kind;
    if (kindTag === 'dc_motor' || kindTag === 'pump' || kindTag === 'stepper' || kindTag === 'solenoid') {
      candidates.push(1200);
    } else if (kindTag === 'motor_driver') {
      candidates.push(2000);
    } else if (kindTag === 'servo') {
      candidates.push(650);
    } else if (kindTag === 'ws2812b') {
      candidates.push(800);
    }
  }
  for (const pin of [fromPin, toPin]) {
    if (typeof pin?.maxCurrentMa === 'number' && Number.isFinite(pin.maxCurrentMa) && pin.maxCurrentMa >= 200) {
      candidates.push(pin.maxCurrentMa);
    }
  }
  if (candidates.length > 0) {
    return Math.max(50, Math.round(Math.max(...candidates)));
  }
  if (/\b(12v|vin|vbat|vmot|motor)\b/i.test(netName)) return 1500;
  if (/\b(5v|vcc|gnd)\b/i.test(netName)) return 500;
  return 250;
}

function selectWireColor(kind: 'power' | 'ground' | 'signal', netName: string, signalIndex: number): WireColor {
  if (kind === 'ground') return WIRE_COLORS.black;
  if (kind === 'power') {
    if (/3v3|3\.3/i.test(netName)) return WIRE_COLORS.orange;
    return WIRE_COLORS.red;
  }
  if (/sda/i.test(netName)) return WIRE_COLORS.blue;
  if (/scl/i.test(netName)) return WIRE_COLORS.yellow;
  if (/tx/i.test(netName)) return WIRE_COLORS.green;
  if (/rx/i.test(netName)) return WIRE_COLORS.white;
  if (/pwm|en[ab]?/i.test(netName)) return WIRE_COLORS.violet;
  return WIRE_COLORS[SIGNAL_CYCLE[signalIndex % SIGNAL_CYCLE.length]];
}

function worldPinMm(doc: ProjectDoc, catalog: Catalog, compId: string, pinId: string): [number, number, number] | null {
  const comp = doc.components[compId];
  if (!comp) return null;
  const part = catalog.get(comp.partId);
  const pin = findPin(part, pinId);
  const base = comp.transform?.position;
  if (base && base.every((v) => Number.isFinite(v))) {
    // Component transforms in ProjectDoc are typically in meters or mm; detect scale heuristically.
    const maxAbs = Math.max(Math.abs(base[0]), Math.abs(base[1]), Math.abs(base[2]));
    const scale = maxAbs > 0 && maxAbs < 2 ? 1000 : 1;
    const px = pin?.position?.[0] ?? 0;
    const py = pin?.position?.[1] ?? 0;
    const pz = pin?.position?.[2] ?? 0;
    const pinMaxAbs = Math.max(Math.abs(px), Math.abs(py), Math.abs(pz));
    const pinScale = pinMaxAbs > 0 && pinMaxAbs < 2 ? 1000 : 1;
    return [
      base[0] * scale + px * pinScale,
      base[1] * scale + py * pinScale,
      base[2] * scale + pz * pinScale,
    ];
  }
  if (comp.layout2D && Number.isFinite(comp.layout2D.x) && Number.isFinite(comp.layout2D.y)) {
    return [comp.layout2D.x, comp.layout2D.y, 0];
  }
  return null;
}

function estimateLengthMm(
  doc: ProjectDoc,
  catalog: Catalog,
  fromCompId: string,
  fromPinId: string,
  toCompId: string,
  toPinId: string,
  slackFactor: number,
  minLengthMm: number,
  defaultLengthMm: number,
): number {
  const a = worldPinMm(doc, catalog, fromCompId, fromPinId);
  const b = worldPinMm(doc, catalog, toCompId, toPinId);
  if (!a || !b) return minLengthMm > defaultLengthMm ? minLengthMm : defaultLengthMm;
  const manhattan = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  if (!Number.isFinite(manhattan) || manhattan <= 0) {
    return Math.max(minLengthMm, defaultLengthMm);
  }
  const rounded = Math.ceil((manhattan * slackFactor) / 5) * 5;
  return Math.max(minLengthMm, rounded);
}

function terminationHintFor(
  fromPart: ComponentPackage | undefined,
  toPart: ComponentPackage | undefined,
  awg: number,
  kind: 'power' | 'ground' | 'signal',
): string {
  const kinds = new Set([fromPart?.behavioral?.kind, toPart?.behavioral?.kind]);
  const categories = new Set([fromPart?.category, toPart?.category]);
  const hasScrewTerm =
    kinds.has('motor_driver') ||
    kinds.has('power_source') ||
    kinds.has('relay') ||
    kinds.has('power_module') ||
    categories.has('power');
  const hasMotor = kinds.has('dc_motor') || kinds.has('pump') || kinds.has('solenoid');
  const hasBoard = categories.has('board');

  if (hasMotor && awg <= 22) {
    return `Solder + heat-shrink (motor tab) to ferrule/tinned end (${awg} AWG)`;
  }
  if (hasScrewTerm && !hasBoard) {
    return `Bootlace ferrule into screw terminal, torque snugly (${awg} AWG)`;
  }
  if (hasScrewTerm && hasBoard) {
    return `Bootlace ferrule (terminal) to Dupont 2.54mm female (header)`;
  }
  if (kind === 'power' || kind === 'ground') {
    return awg <= 22
      ? `Silicone stranded ${awg} AWG with ferrule/JST-XH crimp & strain relief`
      : `Dupont 2.54mm F-F or M-F crimp (${awg} AWG), tug-test`;
  }
  return `Dupont 2.54mm jumper (${awg} AWG), verify keying & continuity`;
}

function wireNote(kind: 'power' | 'ground' | 'signal', netName: string, awg: number, lengthMm: number): string | undefined {
  if (kind === 'power' && awg <= 20) {
    return 'High-current rail: route away from analog/I2C leads; fuse recommended.';
  }
  if (/sda|scl/i.test(netName) && lengthMm > 250) {
    return 'I2C lead >250mm: consider lower pull-ups (2.2k-4.7k) or twisting with GND.';
  }
  if (/tx|rx/i.test(netName)) {
    return 'Confirm TX-to-RX crossover and matching logic voltage.';
  }
  return undefined;
}

/** Generate canonical compact JSON payload suitable for encoding into a bench-lookup QR code. */
export function buildBenchQrJson(
  sheet: Pick<HarnessSheet, 'projectId' | 'board' | 'checksumSha256' | 'summary' | 'wires'>,
): string {
  const payload = {
    v: 1,
    t: 'bb-harness',
    p: sheet.projectId,
    b: sheet.board,
    w: sheet.summary.wireCount,
    l: sheet.summary.totalLengthMm,
    c: sheet.checksumSha256.slice(0, 16),
    n: [...new Set(sheet.wires.map((w) => w.netName))].slice(0, 12),
  };
  return JSON.stringify(payload);
}

/** Generate a compact URI payload for offline bench QR lookup (no external CDN URL required). */
export function buildBenchQrUri(
  sheet: Pick<HarnessSheet, 'projectId' | 'board' | 'checksumSha256' | 'summary'>,
  baseUri = 'breadbox://bench',
): string {
  const cleanBase = baseUri.replace(/\/+$/, '');
  const params = new URLSearchParams({
    v: '1',
    p: sheet.projectId,
    b: sheet.board,
    w: String(sheet.summary.wireCount),
    l: String(sheet.summary.totalLengthMm),
    c: sheet.checksumSha256.slice(0, 16),
  });
  return `${cleanBase}?${params.toString()}`;
}

/**
 * Build a deterministic, printable wiring harness schedule from a Breadbox ProjectDoc.
 */
export function buildHarnessSchedule(
  doc: ProjectDoc,
  catalog: Catalog,
  options?: HarnessOptions,
): HarnessSheet {
  const slackFactor =
    options?.slackFactor !== undefined && Number.isFinite(options.slackFactor) && options.slackFactor >= 1
      ? options.slackFactor
      : 1.25;
  const minLengthMm =
    options?.minLengthMm !== undefined && Number.isFinite(options.minLengthMm) && options.minLengthMm > 0
      ? Math.round(options.minLengthMm)
      : 60;
  const defaultLengthMm =
    options?.defaultLengthMm !== undefined && Number.isFinite(options.defaultLengthMm) && options.defaultLengthMm > 0
      ? Math.round(options.defaultLengthMm)
      : 150;

  const sortedNets = Object.values(doc.nets).sort((a, b) => {
    const ka = KIND_ORDER[a.kind];
    const kb = KIND_ORDER[b.kind];
    if (ka !== kb) return ka - kb;
    return compareStrings(a.name ?? a.id, b.name ?? b.id) || compareStrings(a.id, b.id);
  });

  const wires: HarnessWire[] = [];
  let wireNum = 1;
  let signalColorIdx = 0;

  for (const net of sortedNets) {
    const netName = net.name ?? net.id;
    const conns = net.connections;
    if (conns.length < 2) continue;
    const color = selectWireColor(net.kind, netName, signalColorIdx);
    if (net.kind === 'signal') signalColorIdx++;

    const override =
      options?.netCurrentOverridesMa?.[net.id] ?? options?.netCurrentOverridesMa?.[netName];

    for (let i = 0; i + 1 < conns.length; i++) {
      const a = conns[i];
      const b = conns[i + 1];
      const fromPart = catalog.get(doc.components[a.componentId]?.partId ?? '');
      const toPart = catalog.get(doc.components[b.componentId]?.partId ?? '');
      const fromPin = findPin(fromPart, a.pinId);
      const toPin = findPin(toPart, b.pinId);
      const lengthMm = estimateLengthMm(
        doc,
        catalog,
        a.componentId,
        a.pinId,
        b.componentId,
        b.pinId,
        slackFactor,
        minLengthMm,
        defaultLengthMm,
      );
      const estimatedCurrentMa = estimateSegmentCurrentMa(
        net.kind,
        netName,
        fromPart,
        fromPin,
        toPart,
        toPin,
        override,
      );
      const awg = recommendAwg(estimatedCurrentMa, net.kind === 'signal' ? 0 : lengthMm);
      const wireId = `W${String(wireNum++).padStart(2, '0')}`;
      const notes = wireNote(net.kind, netName, awg, lengthMm);

      wires.push({
        wireId,
        netId: net.id,
        netName,
        kind: net.kind,
        fromComponentId: a.componentId,
        fromComponentName: displayComponentName(doc, catalog, a.componentId),
        fromPinId: a.pinId,
        toComponentId: b.componentId,
        toComponentName: displayComponentName(doc, catalog, b.componentId),
        toPinId: b.pinId,
        estimatedCurrentMa,
        awg,
        color,
        lengthMm,
        terminationHint: terminationHintFor(fromPart, toPart, awg, net.kind),
        ...(notes ? { notes } : {}),
      });
    }
  }

  const byAwg: Record<string, { count: number; lengthMm: number }> = {};
  const byColor: Record<string, { count: number; lengthMm: number }> = {};
  const byKind: Record<'power' | 'ground' | 'signal', number> = { power: 0, ground: 0, signal: 0 };
  let totalLengthMm = 0;

  for (const w of wires) {
    totalLengthMm += w.lengthMm;
    byKind[w.kind]++;
    const awgKey = `${w.awg}AWG`;
    byAwg[awgKey] = byAwg[awgKey]
      ? { count: byAwg[awgKey].count + 1, lengthMm: byAwg[awgKey].lengthMm + w.lengthMm }
      : { count: 1, lengthMm: w.lengthMm };
    byColor[w.color.name] = byColor[w.color.name]
      ? { count: byColor[w.color.name].count + 1, lengthMm: byColor[w.color.name].lengthMm + w.lengthMm }
      : { count: 1, lengthMm: w.lengthMm };
  }

  const summary: HarnessSummary = {
    wireCount: wires.length,
    totalLengthMm,
    byAwg,
    byColor,
    byKind,
  };

  const checksumSha256 = createHash('sha256')
    .update(
      JSON.stringify({
        projectId: doc.id,
        board: doc.firmware.board,
        wires: wires.map((w) => [
          w.wireId,
          w.netId,
          w.fromComponentId,
          w.fromPinId,
          w.toComponentId,
          w.toPinId,
          w.awg,
          w.color.name,
          w.lengthMm,
        ]),
      }),
    )
    .digest('hex');

  const partial = {
    projectId: doc.id,
    projectName: doc.meta.name,
    board: doc.firmware.board,
    catalogVersion: doc.catalogVersion,
    ...(options?.generatedAt ? { generatedAt: options.generatedAt } : {}),
    checksumSha256,
    wires,
    summary,
  };

  return {
    ...partial,
    qrPayloadJson: buildBenchQrJson(partial),
    qrPayloadUri: buildBenchQrUri(partial, options?.qrBaseUri),
  };
}

/** Export the wire harness schedule to formula-safe RFC 4180 CSV. */
export function harnessToCsv(sheet: HarnessSheet): string {
  const header = [
    'wireId',
    'net',
    'kind',
    'fromComponent',
    'fromPin',
    'toComponent',
    'toPin',
    'currentMa',
    'awg',
    'color',
    'lengthMm',
    'terminationHint',
    'notes',
  ];
  const rows = sheet.wires.map((w) =>
    [
      w.wireId,
      w.netName,
      w.kind,
      `${w.fromComponentName} (${w.fromComponentId})`,
      w.fromPinId,
      `${w.toComponentName} (${w.toComponentId})`,
      w.toPinId,
      w.estimatedCurrentMa,
      w.awg,
      w.color.label,
      w.lengthMm,
      w.terminationHint,
      w.notes ?? '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [header.join(','), ...rows].join('\n');
}

/** Format the wire harness schedule as a strictly escaped Markdown bench sheet. */
export function harnessToMarkdown(sheet: HarnessSheet): string {
  const lines: string[] = [];
  lines.push(`# ${escapeMarkdown(sheet.projectName)} — Wiring Harness Sheet`, '');
  lines.push(
    `- **Project ID:** \`${escapeMarkdown(sheet.projectId)}\``,
    `- **Board:** \`${escapeMarkdown(sheet.board)}\``,
    `- **Wires:** ${sheet.summary.wireCount} | **Total Length:** ${sheet.summary.totalLengthMm} mm`,
    `- **Checksum (SHA-256):** \`${escapeMarkdown(sheet.checksumSha256.slice(0, 16))}\``,
  );
  if (sheet.generatedAt) lines.push(`- **Generated:** ${escapeMarkdown(sheet.generatedAt)}`);
  lines.push('', '## Wire Schedule', '');
  lines.push('| ID | Net | Kind | From | To | Current (mA) | AWG | Color | Length (mm) | Termination | Notes |');
  lines.push('|---|---|---|---|---|---:|---:|---|---:|---|---|');
  for (const w of sheet.wires) {
    lines.push(
      `| ${escapeMarkdown(w.wireId)} | ${escapeMarkdown(w.netName)} | ${escapeMarkdown(w.kind)} | ${escapeMarkdown(`${w.fromComponentName} (${w.fromComponentId}).${w.fromPinId}`)} | ${escapeMarkdown(`${w.toComponentName} (${w.toComponentId}).${w.toPinId}`)} | ${w.estimatedCurrentMa} | ${w.awg} | ${escapeMarkdown(w.color.label)} | ${w.lengthMm} | ${escapeMarkdown(w.terminationHint)} | ${escapeMarkdown(w.notes ?? '—')} |`,
    );
  }
  lines.push('', '## Cut Summary by Gauge', '', '| Gauge | Count | Total Length (mm) |', '|---|---:|---:|');
  for (const key of Object.keys(sheet.summary.byAwg).sort(compareStrings)) {
    const stat = sheet.summary.byAwg[key];
    lines.push(`| ${escapeMarkdown(key)} | ${stat.count} | ${stat.lengthMm} |`);
  }
  lines.push(
    '',
    '## Bench Lookup QR Payload (Offline)',
    '',
    `- **URI:** \`${escapeMarkdown(sheet.qrPayloadUri)}\``,
    '',
    '```json',
    sheet.qrPayloadJson.replace(/```/g, '\\`\\`\\`'),
    '```',
    '',
  );
  return lines.join('\n');
}

/**
 * Render a self-contained, zero-external-dependency SVG schematic diagram of the harness.
 * All dynamic text and attributes are strictly XML-escaped.
 */
export function harnessToSvg(sheet: HarnessSheet): string {
  const rowH = 34;
  const headerH = 68;
  const footerH = 44;
  const width = 920;
  const height = headerH + Math.max(1, sheet.wires.length) * rowH + footerH;
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeHtml(`${sheet.projectName} wiring harness diagram`)}">`,
    '<style>',
    'text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:#1a1d21}',
    '.title{font-size:16px;font-weight:700}',
    '.meta{font-size:11px;fill:#4b5563}',
    '.lbl{font-size:11px}',
    '.id{font-size:11px;font-weight:700}',
    '.chip{fill:#f3f4f6;stroke:#9ca3af;stroke-width:1}',
    '</style>',
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="20" y="28" class="title">${escapeHtml(sheet.projectName)} — Harness Diagram</text>`,
    `<text x="20" y="48" class="meta">Board: ${escapeHtml(sheet.board)} · Wires: ${sheet.summary.wireCount} · Total: ${sheet.summary.totalLengthMm} mm · SHA: ${escapeHtml(sheet.checksumSha256.slice(0, 12))}</text>`,
    `<line x1="20" y1="${headerH - 8}" x2="${width - 20}" y2="${headerH - 8}" stroke="#e5e7eb" stroke-width="1"/>`,
  );

  if (sheet.wires.length === 0) {
    parts.push(`<text x="20" y="${headerH + 22}" class="meta">No wires defined in harness.</text>`);
  } else {
    sheet.wires.forEach((w, idx) => {
      const y = headerH + idx * rowH + 17;
      const stroke = w.color.name === 'white' ? '#9ca3af' : w.color.hex;
      const strokeW = w.awg <= 18 ? 4.5 : w.awg <= 22 ? 3.5 : 2.2;
      const fromText = `${w.fromComponentId}.${w.fromPinId}`;
      const toText = `${w.toComponentId}.${w.toPinId}`;
      const midLabel = `${w.netName} · ${w.awg}AWG · ${w.color.label} · ${w.lengthMm}mm`;

      parts.push(
        `<text x="20" y="${y + 4}" class="id">${escapeHtml(w.wireId)}</text>`,
        `<rect x="64" y="${y - 11}" width="210" height="22" rx="4" class="chip"/>`,
        `<text x="72" y="${y + 4}" class="lbl">${escapeHtml(fromText.slice(0, 28))}</text>`,
        `<line x1="274" y1="${y}" x2="646" y2="${y}" stroke="${escapeHtml(stroke)}" stroke-width="${strokeW}" stroke-linecap="round"/>`,
        `<circle cx="274" cy="${y}" r="3.5" fill="${escapeHtml(stroke)}"/>`,
        `<circle cx="646" cy="${y}" r="3.5" fill="${escapeHtml(stroke)}"/>`,
        `<rect x="340" y="${y - 10}" width="240" height="19" rx="3" fill="#ffffff" stroke="#e5e7eb" stroke-width="0.75"/>`,
        `<text x="460" y="${y + 3}" text-anchor="middle" class="meta">${escapeHtml(midLabel.slice(0, 38))}</text>`,
        `<rect x="646" y="${y - 11}" width="254" height="22" rx="4" class="chip"/>`,
        `<text x="654" y="${y + 4}" class="lbl">${escapeHtml(toText.slice(0, 34))}</text>`,
      );
    });
  }

  parts.push(
    `<text x="20" y="${height - 16}" class="meta">Bench URI: ${escapeHtml(sheet.qrPayloadUri)}</text>`,
    '</svg>',
  );
  return parts.join('\n');
}

/**
 * Render a standalone printable HTML production sheet with inline SVG diagram,
 * color/gauge cut summary, and offline bench QR lookup payload.
 * Contains zero external scripts, stylesheets, fonts, or QR CDN URLs.
 */
export function harnessToHtml(sheet: HarnessSheet): string {
  const rowsHtml = sheet.wires
    .map((w) => {
      const swatchBorder = w.color.name === 'white' ? '#6b7280' : w.color.hex;
      return [
        '<tr>',
        `<td class="mono bold">${escapeHtml(w.wireId)}</td>`,
        `<td class="mono">${escapeHtml(w.netName)}</td>`,
        `<td>${escapeHtml(w.kind)}</td>`,
        `<td class="mono">${escapeHtml(`${w.fromComponentName} (${w.fromComponentId}).${w.fromPinId}`)}</td>`,
        `<td class="mono">${escapeHtml(`${w.toComponentName} (${w.toComponentId}).${w.toPinId}`)}</td>`,
        `<td class="num">${escapeHtml(w.estimatedCurrentMa)}</td>`,
        `<td class="num">${escapeHtml(w.awg)}</td>`,
        `<td><span class="swatch" style="background:${escapeHtml(w.color.hex)};border-color:${escapeHtml(swatchBorder)}"></span>${escapeHtml(w.color.label)}</td>`,
        `<td class="num">${escapeHtml(w.lengthMm)}</td>`,
        `<td>${escapeHtml(w.terminationHint)}</td>`,
        `<td>${escapeHtml(w.notes ?? '—')}</td>`,
        '</tr>',
      ].join('');
    })
    .join('\n');

  const awgRows = Object.keys(sheet.summary.byAwg)
    .sort(compareStrings)
    .map((key) => {
      const s = sheet.summary.byAwg[key];
      return `<tr><td class="mono">${escapeHtml(key)}</td><td class="num">${s.count}</td><td class="num">${s.lengthMm} mm</td></tr>`;
    })
    .join('\n');

  const svg = harnessToSvg(sheet);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(sheet.projectName)} — Wiring Harness Sheet</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111827;margin:24px;background:#fff}
  h1{font-size:20px;margin:0 0 6px}
  h2{font-size:15px;margin:22px 0 8px}
  .meta{color:#4b5563;font-size:12px;margin-bottom:16px}
  table{border-collapse:collapse;width:100%;font-size:12px}
  th,td{border:1px solid #d1d5db;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f3f4f6;font-weight:600}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .bold{font-weight:700}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .swatch{display:inline-block;width:10px;height:10px;border:1px solid #444;border-radius:2px;margin-right:6px;vertical-align:middle}
  .diagram{overflow:auto;border:1px solid #e5e7eb;border-radius:6px;padding:8px;margin-top:8px}
  .qrbox{background:#f9fafb;border:1px dashed #9ca3af;border-radius:6px;padding:10px;font-size:11px;overflow-wrap:anywhere}
  @media print{body{margin:8mm}.diagram{break-inside:avoid}table{page-break-inside:auto}tr{page-break-inside:avoid}}
</style>
</head>
<body>
  <h1>${escapeHtml(sheet.projectName)} — Wiring Harness Sheet</h1>
  <div class="meta">
    Project: <span class="mono">${escapeHtml(sheet.projectId)}</span> &middot;
    Board: <span class="mono">${escapeHtml(sheet.board)}</span> &middot;
    Wires: <strong>${sheet.summary.wireCount}</strong> &middot;
    Total Length: <strong>${sheet.summary.totalLengthMm} mm</strong> &middot;
    SHA-256: <span class="mono">${escapeHtml(sheet.checksumSha256.slice(0, 16))}</span>${sheet.generatedAt ? ` &middot; Generated: ${escapeHtml(sheet.generatedAt)}` : ''}
  </div>

  <h2>Wire Schedule</h2>
  <table>
    <thead>
      <tr>
        <th>ID</th><th>Net</th><th>Kind</th><th>From</th><th>To</th>
        <th class="num">mA</th><th class="num">AWG</th><th>Color</th>
        <th class="num">mm</th><th>Termination</th><th>Notes</th>
      </tr>
    </thead>
    <tbody>
${rowsHtml}
    </tbody>
  </table>

  <h2>Cut Summary by Gauge</h2>
  <table style="max-width:360px">
    <thead><tr><th>Gauge</th><th class="num">Wires</th><th class="num">Total Length</th></tr></thead>
    <tbody>
${awgRows}
    </tbody>
  </table>

  <h2>Harness Diagram</h2>
  <div class="diagram">
${svg}
  </div>

  <h2>Offline Bench Lookup QR Payload</h2>
  <div class="qrbox mono">
    <div><strong>URI:</strong> ${escapeHtml(sheet.qrPayloadUri)}</div>
    <div><strong>JSON:</strong> ${escapeHtml(sheet.qrPayloadJson)}</div>
  </div>
</body>
</html>`;
}
