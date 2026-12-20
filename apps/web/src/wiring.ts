import type { Part, ProjectDoc } from './types';

export interface PinRef {
  componentId: string;
  pinId: string;
}

export function pinLabel(ref: PinRef): string {
  return `${ref.componentId}.${ref.pinId}`;
}

export function findNetOfPin(doc: ProjectDoc, ref: PinRef): string | undefined {
  for (const [nid, net] of Object.entries(doc.nets)) {
    if (net.connections.some((c) => c.componentId === ref.componentId && c.pinId === ref.pinId)) return nid;
  }
  return undefined;
}

function nextId(prefix: string, existing: Record<string, unknown>): string {
  let i = 1;
  while (existing[`${prefix}-${i}`]) i++;
  return `${prefix}-${i}`;
}

export function removePinFromNet(doc: ProjectDoc, netId: string, ref: PinRef): void {
  const net = doc.nets[netId];
  if (!net) return;
  net.connections = net.connections.filter((c) => !(c.componentId === ref.componentId && c.pinId === ref.pinId));
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (
      w.netId === netId &&
      ((w.from.componentId === ref.componentId && w.from.pinId === ref.pinId) ||
        (w.to.componentId === ref.componentId && w.to.pinId === ref.pinId))
    ) {
      delete doc.wires[wid];
    }
  }
  if (net.connections.length === 0) delete doc.nets[netId];
}

export function connectPins(doc: ProjectDoc, catalog: Part[], a: PinRef, b: PinRef): ProjectDoc {
  const d = structuredClone(doc);
  const partOf = (componentId: string) => catalog.find((p) => p.id === d.components[componentId]?.partId);
  const pinOf = (ref: PinRef) => partOf(ref.componentId)?.electrical.pins.find((p) => p.id === ref.pinId);
  if (!pinOf(a) || !pinOf(b)) return doc;

  const netIdA = findNetOfPin(d, a);
  const netIdB = findNetOfPin(d, b);
  let target: string;

  if (netIdA && netIdB && netIdA !== netIdB) {
    const netA = d.nets[netIdA];
    const netB = d.nets[netIdB];
    for (const c of netB.connections) {
      if (!netA.connections.some((x) => x.componentId === c.componentId && x.pinId === c.pinId)) netA.connections.push(c);
    }
    for (const w of Object.values(d.wires)) if (w.netId === netIdB) w.netId = netIdA;
    delete d.nets[netIdB];
    target = netIdA;
  } else if (netIdA || netIdB) {
    target = (netIdA ?? netIdB)!;
    const net = d.nets[target];
    for (const ref of [a, b]) {
      if (!net.connections.some((c) => c.componentId === ref.componentId && c.pinId === ref.pinId)) {
        net.connections.push(ref);
      }
    }
  } else {
    const pa = pinOf(a)!;
    const pb = pinOf(b)!;
    const isGround = pa.role === 'ground' || pb.role === 'ground';
    const isPower = pa.role === 'power' || pb.role === 'power';
    target = nextId('net', d.nets);
    d.nets[target] = { id: target, kind: isGround ? 'ground' : isPower ? 'power' : 'signal', connections: [a, b] };
  }
  const wireId = nextId('wire', d.wires);
  d.wires[wireId] = { id: wireId, netId: target, from: a, to: b };
  return d;
}

export function disconnectPin(doc: ProjectDoc, ref: PinRef): ProjectDoc {
  const d = structuredClone(doc);
  const nid = findNetOfPin(d, ref);
  if (nid) removePinFromNet(d, nid, ref);
  return d;
}

export function removeComponent(doc: ProjectDoc, componentId: string): ProjectDoc {
  const d = structuredClone(doc);
  delete d.components[componentId];
  for (const [nid, net] of Object.entries(d.nets)) {
    net.connections = net.connections.filter((c) => c.componentId !== componentId);
    if (net.connections.length === 0) delete d.nets[nid];
  }
  for (const [wid, w] of Object.entries(d.wires)) {
    if (w.from.componentId === componentId || w.to.componentId === componentId || !d.nets[w.netId]) delete d.wires[wid];
  }
  return d;
}

/** Find a non-overlapping workbench position for a newly added part. */
export function nextFreePosition(doc: ProjectDoc, catalog: Part[], partId: string): [number, number, number] {
  const part = catalog.find((p) => p.id === partId);
  const isBoard = !!part?.electrical.boardRules;
  if (isBoard && !Object.values(doc.components).some((c) => catalog.find((p) => p.id === c.partId)?.electrical.boardRules)) {
    return [0, 0, 0];
  }
  const comps = Object.values(doc.components);
  const spots: Array<[number, number]> = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      spots.push([-150 + col * 75, -130 + row * 72]);
    }
  }
  for (const [x, y] of spots) {
    const collides = comps.some((c) => {
      const p = catalog.find((pp) => pp.id === c.partId);
      const r = Math.max(p?.mechanical.bbox[0] ?? 40, p?.mechanical.bbox[1] ?? 40) / 2 + 35;
      return Math.hypot(c.transform.position[0] - x, c.transform.position[1] - y) < r;
    });
    if (!collides) return [x, y, 0];
  }
  return [150, 150, 0];
}

export function nextComponentId(doc: ProjectDoc, partId: string): string {
  const base = partId.split('-')[0];
  let i = 1;
  while (doc.components[`${base}-${i}`]) i++;
  return `${base}-${i}`;
}

// ── Smart Wiring Assist helpers (shared by Wire2D, Inspector & App) ─────────

export type PinMatchKind =
  | 'self'
  | 'same-component'
  | 'already-connected'
  | 'warning-short'
  | 'recommended'
  | 'compatible';

export interface PinSuggestion {
  target: PinRef;
  label: string;
  reason: string;
  score: number;
}

type ElectricalPin = Part['electrical']['pins'][number];

function pinBusTag(pin: ElectricalPin): 'ground' | 'power-3v3' | 'power-5v' | 'power' | 'i2c-sda' | 'i2c-scl' | 'spi-sck' | 'spi-mosi' | 'spi-miso' | 'spi-cs' | 'uart-tx' | 'uart-rx' | 'pwm' | 'analog' | 'gpio' | 'motor_out' {
  const id = pin.id.toUpperCase();
  const caps = new Set((pin.capabilities ?? []).map((c) => c.toLowerCase()));
  if (pin.role === 'ground' || id === 'GND' || id === 'MINUS' || id === 'NEG') return 'ground';
  if (pin.role === 'motor_out') return 'motor_out';
  if (pin.role === 'power' || /^(VCC|5V|3V3|3\.3V|VIN|PLUS|POS|BAT|VM|12V)$/.test(id)) {
    if (/3V3|3\.3/.test(id)) return 'power-3v3';
    if (/5V|VCC/.test(id)) return 'power-5v';
    return 'power';
  }
  if (/^SDA/.test(id) || (caps.has('i2c') && id.includes('SDA'))) return 'i2c-sda';
  if (/^SCL/.test(id) || (caps.has('i2c') && id.includes('SCL'))) return 'i2c-scl';
  if (/^(SCK|SCLK|CLK)$/.test(id)) return 'spi-sck';
  if (/^(MOSI|SDI|DIN|COPI)$/.test(id)) return 'spi-mosi';
  if (/^(MISO|SDO|DOUT|CIPO)$/.test(id)) return 'spi-miso';
  if (/^(CS|SS|CE|NSS)/.test(id)) return 'spi-cs';
  if (/^(TX|TXD|TX0|TX1)$/.test(id)) return 'uart-tx';
  if (/^(RX|RXD|RX0|RX1)$/.test(id)) return 'uart-rx';
  if (pin.role === 'pwm' || /^(PWM|SIG|SERVO|ENA|ENB|STEP)$/.test(id) || caps.has('pwm')) return 'pwm';
  if (pin.role === 'analog' || /^A\d+$/.test(id) || caps.has('adc')) return 'analog';
  return 'gpio';
}

function isPowerTag(t: ReturnType<typeof pinBusTag>): boolean {
  return t === 'power' || t === 'power-3v3' || t === 'power-5v';
}

/** Auto-picks standard electronics wire color based on the connected pins. */
export function pickSmartWireColor(
  doc: ProjectDoc,
  catalog: Part[],
  a: PinRef,
  b: PinRef,
  fallbackHex = '#0070F3',
): string {
  const pinOf = (ref: PinRef): ElectricalPin | undefined => {
    const comp = doc.components[ref.componentId];
    if (!comp) return undefined;
    const part = catalog.find((p) => p.id === comp.partId);
    return part?.electrical.pins.find((p) => p.id === ref.pinId);
  };
  const pa = pinOf(a);
  const pb = pinOf(b);
  const tags = [pa ? pinBusTag(pa) : null, pb ? pinBusTag(pb) : null].filter(Boolean) as Array<ReturnType<typeof pinBusTag>>;
  if (tags.includes('ground')) return '#1A1A1A';
  if (tags.includes('power-3v3')) return '#F97316';
  if (tags.includes('power-5v') || tags.includes('power')) return '#E02424';
  if (tags.some((t) => t === 'i2c-sda' || t === 'i2c-scl')) return '#7C3AED';
  if (tags.some((t) => t.startsWith('spi-'))) return '#0891B2';
  if (tags.some((t) => t.startsWith('uart-'))) return '#00A651';
  if (tags.includes('pwm')) return '#E8B100';
  return fallbackHex;
}

function evaluatePinPair(
  doc: ProjectDoc,
  catalog: Part[],
  source: PinRef,
  target: PinRef,
): { kind: PinMatchKind; score: number; reason: string } {
  if (source.componentId === target.componentId && source.pinId === target.pinId) {
    return { kind: 'self', score: -1000, reason: 'Same pin' };
  }
  if (source.componentId === target.componentId) {
    return { kind: 'same-component', score: -500, reason: 'Same component' };
  }
  const srcNet = findNetOfPin(doc, source);
  const dstNet = findNetOfPin(doc, target);
  if (srcNet && dstNet && srcNet === dstNet) {
    return { kind: 'already-connected', score: -300, reason: 'Already connected' };
  }

  const srcComp = doc.components[source.componentId];
  const dstComp = doc.components[target.componentId];
  const srcPart = srcComp ? catalog.find((p) => p.id === srcComp.partId) : undefined;
  const dstPart = dstComp ? catalog.find((p) => p.id === dstComp.partId) : undefined;
  const srcPin = srcPart?.electrical.pins.find((p) => p.id === source.pinId);
  const dstPin = dstPart?.electrical.pins.find((p) => p.id === target.pinId);
  if (!srcPart || !dstPart || !srcPin || !dstPin) {
    return { kind: 'compatible', score: 0, reason: 'Compatible' };
  }

  const ta = pinBusTag(srcPin);
  const tb = pinBusTag(dstPin);
  const dstIsBoard = !!dstPart.electrical.boardRules;
  const boardBonus = dstIsBoard ? 20 : 0;
  const freeBonus = dstNet ? 0 : 12;

  // Hard danger: power to ground short!
  if ((isPowerTag(ta) && tb === 'ground') || (ta === 'ground' && isPowerTag(tb))) {
    return { kind: 'warning-short', score: -900, reason: 'Short circuit (Power ↔ GND)' };
  }

  // Ground ↔ Ground (shared rail ok)
  if (ta === 'ground' && tb === 'ground') {
    return { kind: 'recommended', score: 100 + boardBonus, reason: 'Shared GND' };
  }

  // Power rails (shared rail ok, prefer matching voltage)
  if (isPowerTag(ta) && isPowerTag(tb)) {
    const exactMatch =
      (ta === 'power-3v3' && tb === 'power-3v3') ||
      (ta === 'power-5v' && tb === 'power-5v');
    const idBias = /^(5V|3V3)$/i.test(dstPin.id) ? 8 : 0;
    const isVinMismatch = (ta === 'power-3v3' && dstPin.id.toUpperCase() === 'VIN') || (ta === 'power-5v' && tb === 'power-3v3');
    if (isVinMismatch) return { kind: 'compatible', score: 5, reason: 'Voltage mismatch' };
    return {
      kind: 'recommended',
      score: (exactMatch ? 98 : 84) + boardBonus + idBias,
      reason: exactMatch ? `${tb === 'power-3v3' ? '3.3V' : '5V'} rail` : 'Power rail',
    };
  }

  // I2C shared bus (multiple modules can share SDA/SCL!)
  if (ta === 'i2c-sda' && (tb === 'i2c-sda' || dstPin.capabilities?.includes('i2c'))) {
    if (dstPin.id.toUpperCase().includes('SDA') || tb === 'i2c-sda') {
      return { kind: 'recommended', score: 96 + boardBonus, reason: 'I2C SDA bus' };
    }
  }
  if (ta === 'i2c-scl' && (tb === 'i2c-scl' || dstPin.capabilities?.includes('i2c'))) {
    if (dstPin.id.toUpperCase().includes('SCL') || tb === 'i2c-scl') {
      return { kind: 'recommended', score: 96 + boardBonus, reason: 'I2C SCL bus' };
    }
  }

  // SPI shared bus (SCK/MOSI/MISO shared; CS prefers free pin)
  if ((ta === 'spi-sck' && tb === 'spi-sck') || (ta === 'spi-mosi' && tb === 'spi-mosi') || (ta === 'spi-miso' && tb === 'spi-miso')) {
    return { kind: 'recommended', score: 92 + boardBonus, reason: ta.toUpperCase().replace('-', ' ') };
  }
  if (ta === 'spi-cs' && (tb === 'spi-cs' || tb === 'gpio') && !dstNet) {
    return { kind: 'recommended', score: 78 + boardBonus + freeBonus, reason: 'Free CS pin' };
  }

  // UART crossover (TX ↔ RX)
  if ((ta === 'uart-tx' && tb === 'uart-rx') || (ta === 'uart-rx' && tb === 'uart-tx')) {
    return { kind: 'recommended', score: 88 + boardBonus + freeBonus, reason: 'UART crossover' };
  }

  // PWM signals prefer free PWM pins
  if (ta === 'pwm' && (tb === 'pwm' || dstPin.capabilities?.includes('pwm')) && !dstNet) {
    const isSerialPin = /^(D0|D1|RX0|TX0)$/i.test(dstPin.id);
    if (!isSerialPin) {
      return { kind: 'recommended', score: 82 + boardBonus + freeBonus, reason: 'Free PWM pin' };
    }
  }

  // Analog sensors prefer free ADC pins
  if (ta === 'analog' && (tb === 'analog' || dstPin.capabilities?.includes('adc')) && !dstNet) {
    return { kind: 'recommended', score: 82 + boardBonus + freeBonus, reason: 'Free analog pin' };
  }

  // Motor outputs ↔ motor terminals
  if (ta === 'motor_out' && tb === 'motor_out') {
    return { kind: 'recommended', score: 86 + freeBonus, reason: 'Motor drive' };
  }

  // General signal pins prefer free non-serial board GPIOs
  if (
    !isPowerTag(ta) &&
    ta !== 'ground' &&
    !isPowerTag(tb) &&
    tb !== 'ground' &&
    tb !== 'motor_out' &&
    !dstNet &&
    !/^(D0|D1|RX0|TX0)$/i.test(dstPin.id)
  ) {
    return { kind: dstIsBoard ? 'recommended' : 'compatible', score: 50 + boardBonus + freeBonus, reason: 'Free GPIO' };
  }

  if (isPowerTag(ta) || ta === 'ground' || isPowerTag(tb) || tb === 'ground') {
    return { kind: 'compatible', score: -20, reason: 'Role mismatch' };
  }

  return { kind: 'compatible', score: 10 + (dstIsBoard ? 5 : 0), reason: 'Compatible' };
}

export function classifyPinMatch(doc: ProjectDoc, catalog: Part[], source: PinRef, target: PinRef): PinMatchKind {
  return evaluatePinPair(doc, catalog, source, target).kind;
}

export function suggestConnectionsForPin(doc: ProjectDoc, catalog: Part[], source: PinRef, limit = 3): PinSuggestion[] {
  const candidates: PinSuggestion[] = [];
  for (const [cid, comp] of Object.entries(doc.components)) {
    if (cid === source.componentId) continue;
    const part = catalog.find((p) => p.id === comp.partId);
    if (!part) continue;
    for (const pin of part.electrical.pins) {
      const target: PinRef = { componentId: cid, pinId: pin.id };
      const res = evaluatePinPair(doc, catalog, source, target);
      if (res.kind !== 'recommended') continue;
      candidates.push({
        target,
        label: `${cid}.${pin.id}`,
        reason: res.reason,
        score: res.score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return candidates.slice(0, Math.max(0, limit));
}

/**
 * Smart Auto-Wire for a module: properly SHARES power/ground/I2C/SPI rails
 * and allocates free PWM/ADC/GPIO pins with standard electrical wire colors.
 */
export function autoWireComponent(
  doc: ProjectDoc,
  catalog: Part[],
  componentId: string,
): { doc: ProjectDoc; count: number; skipped: number } {
  const comp = doc.components[componentId];
  if (!comp) return { doc, count: 0, skipped: 0 };
  const part = catalog.find((p) => p.id === comp.partId);
  if (!part || part.electrical.boardRules) return { doc, count: 0, skipped: 0 };

  const boardEntry = Object.values(doc.components).find(
    (c) => !!catalog.find((p) => p.id === c.partId)?.electrical.boardRules,
  );
  if (!boardEntry) return { doc, count: 0, skipped: part.electrical.pins.length };

  let d = structuredClone(doc);
  let count = 0;
  let skipped = 0;

  for (const pin of part.electrical.pins) {
    const ref: PinRef = { componentId, pinId: pin.id };
    if (findNetOfPin(d, ref)) continue;
    if (pin.role === 'motor_out') {
      skipped++;
      continue;
    }
    if (part.category === 'driver' && ['12V', '5V'].includes(pin.id.toUpperCase())) {
      skipped++;
      continue;
    }
    const boardPart = catalog.find((p) => p.id === boardEntry.partId)!;
    const tag = pinBusTag(pin);
    const isSharedBus =
      tag === 'ground' ||
      isPowerTag(tag) ||
      tag === 'i2c-sda' ||
      tag === 'i2c-scl' ||
      tag === 'spi-sck' ||
      tag === 'spi-mosi' ||
      tag === 'spi-miso';

    let bestPin: ElectricalPin | undefined;
    let bestScore = -Infinity;
    for (const bp of boardPart.electrical.pins) {
      const target: PinRef = { componentId: boardEntry.id, pinId: bp.id };
      if (!isSharedBus && findNetOfPin(d, target)) continue;
      if (/^(D0|D1|RX0|TX0)$/i.test(bp.id) && tag !== 'uart-tx' && tag !== 'uart-rx') continue;
      const ev = evaluatePinPair(d, catalog, ref, target);
      if (ev.kind !== 'recommended') continue;
      if (ev.score > bestScore) {
        bestScore = ev.score;
        bestPin = bp;
      }
    }
    if (!bestPin) {
      skipped++;
      continue;
    }
    const target: PinRef = { componentId: boardEntry.id, pinId: bestPin.id };
    const before = new Set(Object.keys(d.wires));
    d = connectPins(d, catalog, ref, target);
    const addedId = Object.keys(d.wires).find((wid) => !before.has(wid));
    if (addedId && d.wires[addedId]) {
      d.wires[addedId].color = pickSmartWireColor(d, catalog, ref, target);
    }
    count++;
  }
  return { doc: d, count, skipped };
}
