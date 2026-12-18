import type { ComponentInstance, Diagnostic, Net, Part, ProjectDoc, VerifyResponse, Wire } from '../types';
import { findNetOfPin, type PinRef } from '../wiring';

// ── Categories & part metadata ───────────────────────────────────────────────

export interface CategoryFilter {
  id: string;
  label: string;
}

export const CATEGORY_FILTERS: CategoryFilter[] = [
  { id: 'all', label: 'All' },
  { id: 'board', label: 'Boards' },
  { id: 'power', label: 'Power' },
  { id: 'motion', label: 'Motion' },
  { id: 'sensors', label: 'Sensors' },
  { id: 'connectivity', label: 'Connectivity' },
  { id: 'io', label: 'IO' },
  { id: 'mounts', label: 'Mounts' },
];

const CATEGORY_MEMBERS: Record<string, string[]> = {
  all: [],
  board: ['board'],
  power: ['power', 'passive'],
  motion: ['actuator', 'driver'],
  sensors: ['sensor'],
  connectivity: ['connectivity'],
  io: ['display'],
  mounts: ['mechanical'],
};

export function matchesCategory(part: Part, filter: string): boolean {
  if (filter === 'all') return true;
  return (CATEGORY_MEMBERS[filter] ?? [filter]).includes(part.category);
}

export function categoryLabel(category: string): string {
  const m: Record<string, string> = {
    board: 'Board',
    sensor: 'Sensor',
    actuator: 'Actuator',
    driver: 'Driver',
    display: 'Display',
    power: 'Power',
    passive: 'Passive',
    mechanical: 'Mount',
    connectivity: 'Connectivity',
  };
  return m[category] ?? category;
}

export function categoryIcon(category: string): 'cpu' | 'power' | 'motor' | 'sensor' | 'display' | 'mount' | 'wifi' {
  if (category === 'board') return 'cpu';
  if (category === 'power' || category === 'passive') return 'power';
  if (category === 'actuator' || category === 'driver') return 'motor';
  if (category === 'sensor') return 'sensor';
  if (category === 'display') return 'display';
  if (category === 'connectivity') return 'wifi';
  return 'mount';
}

const SPECS: Record<string, string> = {
  'arduino-uno-r3': '5V · 14 digital I/O',
  'arduino-nano-v3': '5V · compact ATmega328P',
  'esp32-devkit-v1': '3.3V · Wi-Fi + BT',
  'raspberry-pi-pico': '3.3V · RP2040 dual-core',
  'sg90-servo': '5V · 180° micro servo',
  'tt-gear-motor': '3–6V · yellow gear motor',
  'l298n-module': '5–12V · dual H-bridge',
  'tb6612fng-module': '2.7–5.5V · MOSFET H-bridge',
  'relay-module-5v': '5V · 1-channel relay',
  'piezo-buzzer': '3–5V · 30 mA tone',
  'pump-5v-mini': '5V · submersible pump',
  'hc-sr04': '5V · 4-pin ultrasonic',
  'ir-line-sensor': '3.3–5V · TCRT5000',
  dht11: '3.3–5V · temp + humidity',
  dht22: '3.3–5V · temp + humidity',
  'soil-moisture-sensor': '3.3–5V · analog + digital',
  'ldr-module': '3.3–5V · light sensor',
  'push-button': 'tactile · active-low',
  'ssd1306-oled-i2c': '3.3–5V · I²C 128×64',
  'lcd-16x2-i2c': '5V · I²C 16×2 LCD',
  'led-5mm': '2V · 20 mA red LED',
  'resistor-220': '220Ω · ¼W series',
  'capacitor-470uf': '470µF · 16V bulk',
  'battery-9v-pp3': '9V · PP3 (low current)',
  'battery-2s-18650': '7.4V · 2S Li-ion pack',
  'battery-4xaa': '6V · 4×AA holder',
  'usb-power-5v': '5V · 500 mA USB',
  'mini-breadboard': '400 tie-point · solderless',
  'caster-wheel': 'ball caster · third wheel',
};

export function partSpec(part: Part): string {
  return SPECS[part.id] ?? `${part.electrical.pins.length} pins · ${categoryLabel(part.category)}`;
}

export function partVoltage(part: Part): string {
  const p = part.behavioral?.params ?? {};
  if (typeof p.nominalV === 'number') return `${p.nominalV} V`;
  if (typeof p.vocV === 'number') return `${p.vocV} V`;
  const powerPin = part.electrical?.pins?.find((x) => x.role === 'power');
  if (powerPin) return `${powerPin.voltageDomain} V`;
  if (part.id === 'l298n-module') return '5–12 V';
  if (part.id === 'tb6612fng-module') return '2.7–5.5 V';
  if (part.id === 'battery-2s-18650') return '7.4 V';
  return '—';
}

export function partCurrent(part: Part): string {
  const p = part.behavioral?.params ?? {};
  if (typeof p.stallCurrentA === 'number') return `${p.stallCurrentA} A stall`;
  if (typeof p.stallCurrentA === 'number') return `${p.stallCurrentA} A`;
  if (typeof p.maxCurrentA === 'number') return `${p.maxCurrentA} A max`;
  if (typeof p.capacityMah === 'number') return `${(p.capacityMah / 1000).toFixed(1)} Ah · ${p.maxDischargeA ?? '?'} A max`;
  if (part.electrical.typicalCurrentMa) return `${part.electrical.typicalCurrentMa} mA`;
  return '—';
}

export function shortPartName(part: Part | undefined, fallback = 'Part'): string {
  if (!part) return fallback;
  const id = part.id;
  const short: Record<string, string> = {
    'arduino-uno-r3': 'Uno',
    'arduino-nano-v3': 'Nano',
    'esp32-devkit-v1': 'ESP32',
    'raspberry-pi-pico': 'Pico',
    'sg90-servo': 'SG90 Servo',
    'tt-gear-motor': 'TT Motor',
    'l298n-module': 'L298N',
    'tb6612fng-module': 'TB6612',
    'relay-module-5v': 'Relay',
    'piezo-buzzer': 'Buzzer',
    'pump-5v-mini': 'Pump',
    'hc-sr04': 'HC-SR04',
    'ir-line-sensor': 'IR Sensor',
    dht11: 'DHT11',
    dht22: 'DHT22',
    'soil-moisture-sensor': 'Soil Sensor',
    'ldr-module': 'LDR',
    'push-button': 'Button',
    'ssd1306-oled-i2c': 'OLED',
    'lcd-16x2-i2c': 'LCD 16×2',
    'led-5mm': 'LED',
    'resistor-220': '220Ω',
    'capacitor-470uf': '470µF Cap',
    'battery-9v-pp3': '9V Battery',
    'battery-2s-18650': '18650 Pack',
    'battery-4xaa': '4×AA Pack',
    'usb-power-5v': 'USB 5V',
    'mini-breadboard': 'Breadboard',
    'caster-wheel': 'Caster',
  };
  return short[id] ?? part.name.split('(')[0].trim();
}

export function compShort(doc: ProjectDoc, catalog: Part[], componentId: string): string {
  const comp = doc.components[componentId];
  if (!comp) return componentId;
  if (comp.label) return comp.label;
  const part = catalog.find((p) => p.id === comp.partId);
  return shortPartName(part, componentId);
}

export function compFull(doc: ProjectDoc, catalog: Part[], componentId: string): string {
  const comp = doc.components[componentId];
  if (!comp) return componentId;
  const part = catalog.find((p) => p.id === comp.partId);
  return comp.label ?? part?.name ?? componentId;
}

export function boardLabel(catalog: Part[], boardId: string): string {
  const p = catalog.find((x) => x.id === boardId);
  return p ? p.name.replace(/\s*\(.*\)\s*$/, '') : boardId;
}

export function programBytes(boardId: string): number {
  if (boardId.includes('esp32')) return 1310720;
  if (boardId.includes('pico')) return 2097152;
  if (boardId.includes('nano')) return 30720;
  return 32256;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatBytes(n: number): string {
  return `${Math.round(n).toLocaleString('en-US')} bytes`;
}

export function formatInr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'recently';
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── Nets & wires ─────────────────────────────────────────────────────────────

export const WIRE_COLORS = [
  { id: 'red', label: 'Red (+5V)', hex: '#E02424' },
  { id: 'black', label: 'Black (GND)', hex: '#1A1A1A' },
  { id: 'yellow', label: 'Yellow (Signal)', hex: '#E8B100' },
  { id: 'green', label: 'Green (Signal)', hex: '#00A651' },
  { id: 'blue', label: 'Blue (PWM - Active)', hex: '#0070F3' },
  { id: 'white', label: 'White (Logic)', hex: '#9CA3AF' },
] as const;

export function netWireColor(net: Net | undefined, netId = ''): { hex: string; name: string } {
  if (!net) return { hex: '#0070F3', name: 'Blue' };
  if (net.kind === 'ground') return { hex: '#1A1A1A', name: 'Black' };
  if (net.kind === 'power') return { hex: '#E02424', name: 'Red' };
  const palette = [
    { hex: '#E8B100', name: 'Yellow' },
    { hex: '#00A651', name: 'Green' },
    { hex: '#0070F3', name: 'Blue' },
    { hex: '#FF7A00', name: 'Orange' },
    { hex: '#9CA3AF', name: 'White' },
  ];
  let h = 0;
  for (let i = 0; i < netId.length; i++) h = (h * 31 + netId.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

export function pinAbsPosition(doc: ProjectDoc, catalog: Part[], ref: PinRef): [number, number, number] | null {
  const comp = doc.components[ref.componentId];
  if (!comp) return null;
  const part = catalog.find((p) => p.id === comp.partId);
  const pin = part?.electrical.pins.find((p) => p.id === ref.pinId);
  if (!pin) return null;
  return [
    comp.transform.position[0] + pin.position[0],
    comp.transform.position[1] + pin.position[1],
    comp.transform.position[2] + pin.position[2],
  ];
}

export function wireLengthMm(doc: ProjectDoc, catalog: Part[], wire: Wire): number {
  const a = pinAbsPosition(doc, catalog, wire.from);
  const b = pinAbsPosition(doc, catalog, wire.to);
  if (!a || !b) return 0;
  const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return Math.round(d + 12 + Math.abs(a[2] - b[2]) * 0.5);
}

export function estimateResistanceOhm(lengthMm: number): number {
  // 24 AWG copper ≈ 0.084 Ω/m + two crimp contacts.
  return round2((lengthMm / 1000) * 0.084 + 0.02);
}

export function netSignalType(net: Net, doc: ProjectDoc, catalog: Part[]): string {
  if (net.kind === 'power') return 'Power rail (DC)';
  if (net.kind === 'ground') return 'Ground return';
  let hasPwm = false;
  for (const c of net.connections) {
    const part = catalog.find((p) => p.id === doc.components[c.componentId]?.partId);
    const pin = part?.electrical.pins.find((p) => p.id === c.pinId);
    if (pin?.capabilities?.includes('pwm') || pin?.role === 'pwm') hasPwm = true;
  }
  return hasPwm ? 'PWM / Logic Output' : 'Digital logic';
}

export function netSummary(doc: ProjectDoc, catalog: Part[], net: Net): string {
  const conns = net.connections;
  if (conns.length === 0) return net.name ?? net.id;
  if (net.kind === 'ground') {
    const names = [...new Set(conns.map((c) => compShort(doc, catalog, c.componentId)))];
    return `Common GND (${names.join(', ')})`;
  }
  if (net.kind === 'power') {
    const source = conns.find((c) => {
      const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
      return p?.behavioral?.kind === 'power_source' || p?.id === 'usb-power-5v';
    });
    const first = source ?? conns[0];
    const rest = conns.filter((c) => c !== first).map((c) => `${compShort(doc, catalog, c.componentId)} ${c.pinId}`);
    return `${compShort(doc, catalog, first.componentId)} ${first.pinId} → ${rest.slice(0, 2).join(' + ')}${rest.length > 2 ? ' +…' : ''}`;
  }
  // signal: put the non-board pin first, board pin second
  const boardConn = conns.find((c) => {
    const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
    return !!p?.electrical.boardRules;
  });
  const other = conns.find((c) => c !== boardConn) ?? conns[0];
  const otherPart = catalog.find((p) => p.id === doc.components[other.componentId]?.partId);
  const otherIsBoard = !!otherPart?.electrical.boardRules;
  const a = otherIsBoard && boardConn ? boardConn : other;
  const b = a === other ? (boardConn ?? conns.find((c) => c !== a)) : other;
  if (!b) return `${compShort(doc, catalog, a.componentId)} ${a.pinId}`;
  const bPart = catalog.find((p) => p.id === doc.components[b.componentId]?.partId);
  const bIsBoard = !!bPart?.electrical.boardRules;
  const bLabel = bIsBoard ? `${shortPartName(bPart)} ${b.pinId}` : `${compShort(doc, catalog, b.componentId)} ${b.pinId}`;
  return `${compShort(doc, catalog, a.componentId)} ${a.pinId} → ${bLabel}`;
}

export interface NetRow {
  id: string;
  title: string;
  sub: string;
  status: 'connected' | 'active' | 'floating';
  netId?: string;
  componentId?: string;
  pinId?: string;
}

export interface NetGroup {
  id: string;
  title: string;
  rows: NetRow[];
}

export function buildNetGroups(doc: ProjectDoc, catalog: Part[], selectedNetId: string | null): NetGroup[] {
  const groups: Record<string, NetGroup> = {
    power: { id: 'power', title: 'POWER RAIL', rows: [] },
    ground: { id: 'ground', title: 'GROUND', rows: [] },
    driver: { id: 'driver', title: 'MOTOR DRIVER LOGIC', rows: [] },
    sensors: { id: 'sensors', title: 'SENSORS', rows: [] },
    io: { id: 'io', title: 'ACTUATORS & IO', rows: [] },
    logic: { id: 'logic', title: 'LOGIC SIGNALS', rows: [] },
    floating: { id: 'floating', title: 'FLOATING PINS', rows: [] },
  };
  for (const [nid, net] of Object.entries(doc.nets)) {
    const partKinds = net.connections.map((c) => catalog.find((p) => p.id === doc.components[c.componentId]?.partId));
    const hasDriver = partKinds.some((p) => p?.category === 'driver' || p?.behavioral?.kind === 'motor_driver');
    const hasSensor = partKinds.some((p) => p?.category === 'sensor');
    const hasIo = partKinds.some((p) => ['actuator', 'display'].includes(p?.category ?? ''));
    let gid = 'logic';
    if (net.kind === 'power') gid = 'power';
    else if (net.kind === 'ground') gid = 'ground';
    else if (hasDriver) gid = 'driver';
    else if (hasSensor) gid = 'sensors';
    else if (hasIo) gid = 'io';
    const status: NetRow['status'] = selectedNetId === nid ? 'active' : net.connections.length >= 2 ? 'connected' : 'floating';
    const wireCount = Object.values(doc.wires).filter((w) => w.netId === nid).length;
    groups[gid].rows.push({
      id: nid,
      title: netSummary(doc, catalog, net),
      sub: `${net.connections.length} pin${net.connections.length === 1 ? '' : 's'} · ${wireCount} wire${wireCount === 1 ? '' : 's'}`,
      status,
      netId: nid,
    });
  }
  // Floating pins on non-board parts (e.g. disconnected battery terminals)
  const connected = new Set<string>();
  for (const net of Object.values(doc.nets)) for (const c of net.connections) connected.add(`${c.componentId}.${c.pinId}`);
  for (const [cid, comp] of Object.entries(doc.components)) {
    const part = catalog.find((p) => p.id === comp.partId);
    if (!part || part.electrical.boardRules) continue;
    for (const pin of part.electrical.pins) {
      if (connected.has(`${cid}.${pin.id}`)) continue;
      groups.floating.rows.push({
        id: `pin:${cid}.${pin.id}`,
        title: `${compShort(doc, catalog, cid)} ${pin.id} → Unconnected`,
        sub: `${part.name} · ${pin.role}`,
        status: 'floating',
        componentId: cid,
        pinId: pin.id,
      });
    }
  }
  return Object.values(groups).filter((g) => g.rows.length > 0);
}

export function diagnosticComponentIds(diags: Diagnostic[]): Set<string> {
  const s = new Set<string>();
  for (const d of diags) for (const a of d.anchors ?? []) if (a.componentId) s.add(a.componentId);
  return s;
}

export function powerSnapshot(verifyRes: VerifyResponse | null) {
  const stall = verifyRes?.power?.find((p) => p.scenario === 'motor_stall') ?? verifyRes?.power?.[0];
  const rail = stall?.rail5V;
  const source = stall?.sources?.[0];
  const currentMa = rail?.currentMa ?? 0;
  const maxMa = rail?.maxMa ?? 500;
  const pct = maxMa > 0 ? (currentMa / maxMa) * 100 : 0;
  const overload = pct > 100;
  return {
    scenario: stall?.scenario ?? 'motor_stall',
    railCurrentMa: currentMa,
    railMaxMa: maxMa,
    railVoltageV: rail?.voltageV ?? 5,
    pct,
    overload,
    batteryV: source?.vUnderLoad ?? 0,
    batteryCurrentA: source?.currentA ?? currentMa / 1000,
    sourceName: source?.name ?? '',
    sourceId: source?.componentId ?? '',
  };
}

// ── Demo: broken rover wiring ────────────────────────────────────────────────

export function isBrokenRover(doc: ProjectDoc): boolean {
  const rail = doc.nets['rail-5v'];
  const driverOn5v = !!rail?.connections.some((c) => c.componentId === 'driver' && c.pinId === '12V');
  const hasVin = !!doc.nets['vin'];
  const battery = doc.components['battery'];
  return driverOn5v && !hasVin && !!battery;
}

export function makeBrokenRover(doc: ProjectDoc): ProjectDoc {
  const d = structuredClone(doc);
  if (!d.components['driver'] || !d.components['uno'] || !d.nets['rail-5v']) return d;
  // Remove the dedicated battery feed net
  delete d.nets['vin'];
  for (const net of Object.values(d.nets)) {
    net.connections = net.connections.filter((c) => c.componentId !== 'battery');
  }
  // Motors now draw from the board's 5V logic rail instead of the battery pack
  const rail = d.nets['rail-5v'];
  if (!rail.connections.some((c) => c.componentId === 'driver' && c.pinId === '12V')) {
    rail.connections.push({ componentId: 'driver', pinId: '12V' });
  }
  for (const [wid, w] of Object.entries(d.wires)) {
    if (w.netId === 'vin' || w.from.componentId === 'battery' || w.to.componentId === 'battery') delete d.wires[wid];
  }
  const exists = Object.values(d.wires).some(
    (w) =>
      w.netId === 'rail-5v' &&
      ((w.from.componentId === 'uno' && w.from.pinId === '5V' && w.to.componentId === 'driver' && w.to.pinId === '12V') ||
        (w.to.componentId === 'uno' && w.to.pinId === '5V' && w.from.componentId === 'driver' && w.from.pinId === '12V')),
  );
  if (!exists) {
    d.wires['rail-5v-w4'] = {
      id: 'rail-5v-w4',
      netId: 'rail-5v',
      from: { componentId: 'uno', pinId: '5V' },
      to: { componentId: 'driver', pinId: '12V' },
    };
  }
  return d;
}

export function restoreHealthyRover(template: ProjectDoc, current: ProjectDoc): ProjectDoc {
  const d = structuredClone(template);
  d.id = current.id;
  d.meta = {
    ...current.meta,
    name: current.meta.name,
    description: current.meta.description ?? template.meta.description,
  };
  return d;
}

// ── Assembly steps (Export Kit wiring guide) ─────────────────────────────────

export interface AssemblyWire {
  wireId: string;
  text: string;
  tag: string;
  colorName: string;
  colorHex: string;
  from: PinRef;
  to: PinRef;
}

export interface AssemblyStep {
  id: string;
  title: string;
  subtitle: string;
  wires: AssemblyWire[];
  parts: string[];
  placement?: string[];
}

function boardPin(part: Part | undefined): boolean {
  return !!part?.electrical.boardRules;
}

function pinRefLabel(doc: ProjectDoc, catalog: Part[], ref: PinRef): string {
  return `${compShort(doc, catalog, ref.componentId)} ${ref.pinId}`;
}

function wireToAssembly(doc: ProjectDoc, catalog: Part[], wire: Wire): AssemblyWire {
  const net = doc.nets[wire.netId];
  const color = netWireColor(net, wire.netId);
  const fromPart = catalog.find((p) => p.id === doc.components[wire.from.componentId]?.partId);
  const toPart = catalog.find((p) => p.id === doc.components[wire.to.componentId]?.partId);
  const fromIsBoard = boardPin(fromPart);
  const toIsBoard = boardPin(toPart);
  let tag: string;
  if (fromIsBoard && !toIsBoard) tag = `${wire.to.pinId} → ${wire.from.pinId}`;
  else if (toIsBoard && !fromIsBoard) tag = `${wire.from.pinId} → ${wire.to.pinId}`;
  else tag = `${wire.from.pinId} → ${wire.to.pinId}`;
  return {
    wireId: wire.id,
    text: `Connect ${pinRefLabel(doc, catalog, wire.from)} to ${pinRefLabel(doc, catalog, wire.to)} (${color.name} wire)`,
    tag,
    colorName: color.name,
    colorHex: color.hex,
    from: wire.from,
    to: wire.to,
  };
}

export function buildAssemblySteps(doc: ProjectDoc, catalog: Part[]): AssemblyStep[] {
  const steps: Array<AssemblyStep & { order: number }> = [];
  const placement: string[] = [];
  const partsForPlacement: string[] = [];
  for (const [cid, comp] of Object.entries(doc.components)) {
    const part = catalog.find((p) => p.id === comp.partId);
    if (!part) continue;
    partsForPlacementPush(partsForPlacement, comp, part, placement);
  }
  if (Object.keys(doc.components).length > 0) {
    steps.push({
      id: 'place',
      title: 'Place components on the chassis',
      subtitle: 'Mount every board, motor and sensor before wiring.',
      wires: [],
      parts: partsForPlacement,
      placement,
      order: 0,
    });
  }

  const wiresByNet = new Map<string, Wire[]>();
  for (const w of Object.values(doc.wires)) {
    const arr = wiresByNet.get(w.netId) ?? [];
    arr.push(w);
    wiresByNet.set(w.netId, arr);
  }

  // Power nets first, then ground, then driver logic, motors, sensors, other signals
  const driverSignalWires: AssemblyWire[] = [];
  const driverSignalParts = new Set<string>();
  const driverSignalNets: string[] = [];
  const motorWires: AssemblyWire[] = [];
  const motorParts = new Set<string>();

  let powerOrder = 10;
  let groundOrder = 20;
  let driverOrder = 30;
  let motorOrder = 40;
  let signalOrder = 50;
  for (const [nid, net] of Object.entries(doc.nets)) {
    const wires = wiresByNet.get(nid) ?? [];
    if (wires.length === 0) continue;
    const aw = wires.map((w) => wireToAssembly(doc, catalog, w));
    const partNames = new Set<string>();
    for (const c of net.connections) partNames.add(compShort(doc, catalog, c.componentId));
    const hasDriver = net.connections.some((c) => {
      const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
      return p?.category === 'driver' || p?.behavioral?.kind === 'motor_driver';
    });
    const hasBattery = net.connections.some((c) => {
      const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
      return p?.behavioral?.kind === 'power_source';
    });
    const hasMotor = net.connections.some((c) => {
      const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
      return p?.behavioral?.kind === 'dc_motor';
    });
    const driverPinOnly = net.connections.some((c) => {
      const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
      return p?.category === 'driver' && ['OUT1', 'OUT2', 'OUT3', 'OUT4'].includes(c.pinId);
    });
    if (net.kind === 'power') {
      let title = `Connect the ${nid} power rail`;
      if (hasBattery) title = 'Connect battery power to the motor driver';
      else if (net.connections.some((c) => c.pinId === '5V' || c.pinId === '3V3')) title = 'Connect the logic power rail';
      steps.push({ id: nid, title, subtitle: `Power rail · ${aw.length} wire${aw.length > 1 ? 's' : ''}`, wires: aw, parts: [...partNames], order: powerOrder++ });
    } else if (net.kind === 'ground') {
      steps.push({ id: nid, title: 'Connect common ground (GND)', subtitle: `Ground return · ${aw.length} wire${aw.length > 1 ? 's' : ''}`, wires: aw, parts: [...partNames], order: groundOrder++ });
    } else if (driverPinOnly) {
      motorWires.push(...aw);
      partNames.forEach((n) => motorParts.add(n));
    } else if (hasDriver && !hasMotor) {
      driverSignalWires.push(...aw);
      partNames.forEach((n) => driverSignalParts.add(n));
      driverSignalNets.push(nid);
    } else if (hasMotor) {
      motorWires.push(...aw);
      partNames.forEach((n) => motorParts.add(n));
    } else {
      const sensor = net.connections.find((c) => {
        const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
        return p?.category === 'sensor';
      });
      const io = net.connections.find((c) => {
        const p = catalog.find((x) => x.id === doc.components[c.componentId]?.partId);
        return ['actuator', 'display'].includes(p?.category ?? '');
      });
      const anchor = sensor ?? io;
      let title = `Connect signal net ${nid}`;
      if (anchor) {
        const p = catalog.find((x) => x.id === doc.components[anchor.componentId]?.partId);
        title = `Connect ${shortPartName(p)} ${anchor.pinId} signal`;
      }
      steps.push({ id: nid, title, subtitle: `Signal · ${aw.length} wire${aw.length > 1 ? 's' : ''}`, wires: aw, parts: [...partNames], order: signalOrder++ });
    }
  }

  if (driverSignalWires.length > 0) {
    // Split driver logic into chunks of 3 wires (matches classroom-sized steps)
    for (let i = 0; i < driverSignalWires.length; i += 3) {
      const chunk = driverSignalWires.slice(i, i + 3);
      steps.push({
        id: `driver-logic-${i}`,
        title: i === 0 ? 'Connect motor driver logic to controller pins' : 'Connect motor driver logic (continued)',
        subtitle: `Signal · ${chunk.length} wire${chunk.length > 1 ? 's' : ''}`,
        wires: chunk,
        parts: [...driverSignalParts],
        order: driverOrder++,
      });
    }
  }
  if (motorWires.length > 0) {
    steps.push({
      id: 'motor-outputs',
      title: 'Connect motors to driver outputs',
      subtitle: `Motor drive · ${motorWires.length} wire${motorWires.length > 1 ? 's' : ''}`,
      wires: motorWires,
      parts: [...motorParts],
      order: motorOrder++,
    });
  }
  steps.sort((a, b) => a.order - b.order);
  return steps.map(({ order: _order, ...rest }) => rest);
}

function partsForPlacementPush(parts: string[], comp: ComponentInstance, part: Part, placement: string[]): void {
  const short = comp.label ?? shortPartName(part);
  parts.push(short);
  placement.push(`Mount ${part.name} at (${comp.transform.position[0]}, ${comp.transform.position[1]}, ${comp.transform.position[2]}) mm`);
}

// ── Code helpers ─────────────────────────────────────────────────────────────

export interface PinDefine {
  line: number;
  name: string;
  value: number;
}

export function parsePinDefines(code: string): PinDefine[] {
  const out: PinDefine[] = [];
  const lines = code.split('\n');
  lines.forEach((line, idx) => {
    let m = /^\s*#define\s+([A-Za-z_]\w*)\s+(\d+)\b/.exec(line);
    if (m) {
      out.push({ line: idx, name: m[1], value: Number(m[2]) });
      return;
    }
    m = /^\s*(?:static\s+)?(?:const\s+)?(?:uint8_t|int|unsigned int|byte)\s+(.+);/.exec(line);
    if (m) {
      const re = /([A-Za-z_]\w*)\s*=\s*(\d+)/g;
      let mm: RegExpExecArray | null;
      while ((mm = re.exec(m[1]))) out.push({ line: idx, name: mm[1], value: Number(mm[2]) });
    }
  });
  return out;
}

export function resolvePinDefine(
  doc: ProjectDoc,
  catalog: Part[],
  boardId: string,
  value: number,
  defineName: string,
): { pinId: string; componentId?: string; targetPinId?: string; label: string } | null {
  const board = catalog.find((p) => p.id === boardId);
  if (!board) return null;
  const candidates = [`D${value}`, `GPIO${value}`, `IO${value}`, `GP${value}`, `A${value}`];
  const pin = board.electrical.pins.find((p) => candidates.includes(p.id));
  if (!pin) return null;
  const netId = findNetOfPin(doc, { componentId: boardId, pinId: pin.id });
  const net = netId ? doc.nets[netId] : undefined;
  const other = net?.connections.find((c) => !(c.componentId === boardId && c.pinId === pin.id));
  const pinNumber = pin.id.replace(/^[A-Z]+/, '') || String(value);
  return {
    pinId: pin.id,
    componentId: other?.componentId,
    targetPinId: other?.pinId,
    label: `Pin ${pinNumber} (${other?.pinId ?? defineName})`,
  };
}

const CPP_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'sizeof', 'true', 'false', 'nullptr',
  'HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
]);
const CPP_TYPES = new Set(['void', 'int', 'long', 'short', 'float', 'double', 'char', 'bool', 'byte', 'unsigned', 'const', 'static', 'uint8_t', 'uint16_t', 'uint32_t', 'String', 'Servo']);

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function highlightCode(code: string): string {
  const lines = code.split('\n');
  let inBlock = false;
  const htmlLines: string[] = [];
  for (const line of lines) {
    let out = '';
    let i = 0;
    if (inBlock) {
      const end = line.indexOf('*/');
      if (end === -1) {
        htmlLines.push(`<span class="tok-com">${esc(line)}</span>`);
        continue;
      }
      out += `<span class="tok-com">${esc(line.slice(0, end + 2))}</span>`;
      i = end + 2;
      inBlock = false;
    }
    let plainStart = i;
    const flushPlain = (upto: number) => {
      if (upto > plainStart) out += esc(line.slice(plainStart, upto));
    };
    while (i < line.length) {
      const rest = line.slice(i);
      if (rest.startsWith('//')) {
        flushPlain(i);
        out += `<span class="tok-com">${esc(rest)}</span>`;
        i = line.length;
        plainStart = i;
        break;
      }
      if (rest.startsWith('/*')) {
        flushPlain(i);
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          out += `<span class="tok-com">${esc(rest)}</span>`;
          inBlock = true;
          i = line.length;
          plainStart = i;
          break;
        }
        out += `<span class="tok-com">${esc(line.slice(i, end + 2))}</span>`;
        i = end + 2;
        plainStart = i;
        continue;
      }
      const ch = line[i];
      if (ch === '"' || ch === "'") {
        const q = ch;
        let j = i + 1;
        while (j < line.length) {
          if (line[j] === '\\') j += 2;
          else if (line[j] === q) {
            j++;
            break;
          } else j++;
        }
        flushPlain(i);
        out += `<span class="tok-str">${esc(line.slice(i, j))}</span>`;
        i = j;
        plainStart = i;
        continue;
      }
      if (ch === '#' && /^\s*#/.test(line.slice(plainStart, i + 1)) && line.slice(plainStart, i).trim() === '') {
        const m = /^#\s*\w+/.exec(rest);
        if (m) {
          flushPlain(i);
          out += `<span class="tok-pre">${esc(m[0])}</span>`;
          i += m[0].length;
          plainStart = i;
          continue;
        }
      }
      if (/[0-9]/.test(ch) && !/[A-Za-z_]/.test(line[i - 1] ?? '')) {
        const m = /^\d+(?:\.\d+)?/.exec(rest);
        if (m) {
          flushPlain(i);
          out += `<span class="tok-num">${esc(m[0])}</span>`;
          i += m[0].length;
          plainStart = i;
          continue;
        }
      }
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_]\w*/.exec(rest)!;
        const word = m[0];
        flushPlain(i);
        if (CPP_KEYWORDS.has(word)) out += `<span class="tok-kw">${esc(word)}</span>`;
        else if (CPP_TYPES.has(word)) out += `<span class="tok-type">${esc(word)}</span>`;
        else if (/^\s*\(/.test(rest.slice(word.length))) out += `<span class="tok-fn">${esc(word)}</span>`;
        else if (/^[A-Z][A-Z0-9_]+$/.test(word)) out += `<span class="tok-const">${esc(word)}</span>`;
        else out += esc(word);
        i += word.length;
        plainStart = i;
        continue;
      }
      i++;
    }
    flushPlain(line.length);
    htmlLines.push(out.length > 0 ? out : '\u200b');
  }
  return htmlLines.join('\n');
}

export function basicFormat(code: string): string {
  // Lightweight tidy: trim trailing whitespace and collapse >2 blank lines.
  return code
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

export function diagnosticHeadline(d: Diagnostic): string {
  const map: Record<string, string> = {
    PWR_REGULATOR_OVERLOAD: 'CRITICAL: 5V RAIL OVERLOAD',
    PWR_BROWNOUT_RISK: 'CRITICAL: BROWNOUT RISK',
    PWR_MOTOR_STALL_SAG: 'WARNING: MOTOR STALL SAG',
    PWR_VIN_SAG: 'WARNING: BATTERY SAG',
    PWR_BATTERY_DISCHARGE_RATE: 'WARNING: BATTERY OVERLOAD',
    PWR_REGULATOR_DROPOUT: 'WARNING: REGULATOR DROPOUT',
    ERC_GPIO_OVERLOAD: 'CRITICAL: GPIO OVERCURRENT',
  };
  return map[d.code] ?? `${d.severity === 'error' ? 'CRITICAL' : 'WARNING'}: ${d.title.toUpperCase()}`;
}

export function diagnosticCalloutBody(d: Diagnostic): string {
  if (d.code === 'PWR_REGULATOR_OVERLOAD') {
    const m = /draws (\d+) mA, above the (\d+) mA limit/.exec(d.message);
    if (m) return `5V rail draws ${(Number(m[1]) / 1000).toFixed(2)}A · limit ${(Number(m[2]) / 1000).toFixed(2)}A`;
  }
  if (d.code === 'PWR_MOTOR_STALL_SAG') {
    const m = /see ([\d.]+) V/.exec(d.message);
    if (m) return `Motors see only ${m[1]}V while stalled`;
  }
  return d.message;
}

export function findComponent(doc: ProjectDoc, id: string | undefined): ComponentInstance | undefined {
  return id ? doc.components[id] : undefined;
}

export function stripMd(s: string): string {
  return s.replace(/\*\*/g, '').replace(/`/g, '').replace(/^#+\s*/gm, '');
}
