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
