import type { ComponentInstance, Part, ProjectDoc } from '../types';
import { footprintSize } from './footprints';

export interface Layout2D {
  x: number;
  y: number;
  rotationDeg: 0 | 90 | 180 | 270;
}

export const PX_PER_MM = 2.2;
export const GRID_SNAP = 10;

export function normalizeRotation(deg: number): 0 | 90 | 180 | 270 {
  const n = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return n as 0 | 90 | 180 | 270;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** World-space axis-aligned bounding box of a component footprint. */
export function compRect(layout: Layout2D, part: Part | undefined): Rect {
  const size = footprintSize(part);
  const rot = normalizeRotation(layout.rotationDeg);
  const w = rot === 90 || rot === 270 ? size.h : size.w;
  const h = rot === 90 || rot === 270 ? size.w : size.h;
  return { x: layout.x - w / 2, y: layout.y - h / 2, w, h };
}

function rectsOverlap(a: Rect, b: Rect, gutter: number): boolean {
  return !(
    a.x + a.w + gutter <= b.x ||
    b.x + b.w + gutter <= a.x ||
    a.y + a.h + gutter <= b.y ||
    b.y + b.h + gutter <= a.y
  );
}

/** Resolve overlapping 2D footprints by spiral push-apart with a minimum gutter. */
export function resolveOverlaps(
  entries: Array<{ id: string; layout: Layout2D; part?: Part }>,
  gutter = 48,
): Record<string, Layout2D> {
  const placed: Array<{ id: string; layout: Layout2D; rect: Rect }> = [];
  const out: Record<string, Layout2D> = {};
  for (const entry of entries) {
    const base = { ...entry.layout };
    let candidate = { ...base };
    const collides = (l: Layout2D) => {
      const r = compRect(l, entry.part);
      return placed.some((p) => rectsOverlap(r, p.rect, gutter));
    };
    if (collides(candidate)) {
      const stepX = Math.max(footprintSize(entry.part).w + gutter, 140);
      const stepY = Math.max(footprintSize(entry.part).h + gutter, 110);
      let found = false;
      // Spiral grid search outward from the projected position.
      for (let ring = 1; ring <= 40 && !found; ring++) {
        const offsets: Array<[number, number]> = [];
        for (let i = -ring; i <= ring; i++) {
          offsets.push([i, -ring], [i, ring], [-ring, i], [ring, i]);
        }
        for (const [gx, gy] of offsets) {
          const l: Layout2D = {
            ...base,
            x: base.x + gx * stepX * 0.72,
            y: base.y + gy * stepY * 0.72,
          };
          if (!collides(l)) {
            candidate = l;
            found = true;
            break;
          }
        }
      }
    }
    out[entry.id] = candidate;
    placed.push({ id: entry.id, layout: candidate, rect: compRect(candidate, entry.part) });
  }
  return out;
}

/** Project a component's 3D (x, z) into 2D space as an initial placement hint. */
export function project3DTo2D(comp: ComponentInstance): Layout2D {
  const [x, , z] = comp.transform.position;
  return {
    x: Math.round((x * 2.0) / GRID_SNAP) * GRID_SNAP,
    y: Math.round((z * 2.0 + 80) / GRID_SNAP) * GRID_SNAP,
    rotationDeg: 0,
  };
}

/**
 * Ensure every component has a non-overlapping layout2D.
 * Existing saved layouts are preserved; missing ones are projected and unstacked.
 */
export function ensureLayouts(doc: ProjectDoc, catalog: Part[]): { doc: ProjectDoc; changed: boolean } {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const allComps = Object.values(doc.components);
  if (allComps.length > 0 && allComps.every((c) => !c.layout2D)) {
    // Freshly opened template: use a logical signal-flow layout rather than
    // projecting scattered 3D coordinates and spiralling parts apart.
    return { doc: autoArrange2D(doc, catalog), changed: true };
  }
  const entries = allComps.map((comp) => {
    const existing = comp.layout2D;
    const layout: Layout2D = existing
      ? { x: existing.x, y: existing.y, rotationDeg: normalizeRotation(existing.rotationDeg ?? 0) }
      : project3DTo2D(comp);
    return { id: comp.id, layout, part: byId.get(comp.partId), had: !!existing };
  });
  // Unstack everything (including saved layouts that collide after 3D stacking).
  const resolved = resolveOverlaps(entries, 48);
  let changed = false;
  const next = structuredClone(doc);
  for (const entry of entries) {
    const l = resolved[entry.id];
    const cur = next.components[entry.id];
    if (!cur) continue;
    if (!entry.had || cur.layout2D?.x !== l.x || cur.layout2D?.y !== l.y || cur.layout2D?.rotationDeg !== l.rotationDeg) {
      cur.layout2D = l;
      changed = true;
    }
  }
  return { doc: changed ? next : doc, changed };
}

/** Logical signal-flow column for Auto-Arrange 2D. */
function isBoardPart(part: Part | undefined): boolean {
  return !!part && (!!part.electrical.boardRules || part.category === 'board');
}

function flowColumn(part: Part | undefined): number {
  if (!part) return 3;
  if (isBoardPart(part)) return 2;
  if (part.category === 'power') return 0;
  if (part.category === 'driver') return 1;
  if (part.category === 'sensor' || part.category === 'connectivity') return 3;
  if (part.category === 'actuator' || part.category === 'display' || part.category === 'mechanical') return 4;
  if (part.category === 'passive') {
    const id = part.id.toLowerCase();
    if (id.startsWith('capacitor') || id.includes('regulator') || id.includes('holder') || id.includes('switch')) return 0;
    return 3;
  }
  return 3;
}

const ARRANGE_COL_GAP = 120;
const ARRANGE_ROW_GAP = 48;

/** Rank every board pin by its horizontal position so connected parts align in flow order. */
function boardPinRanks(doc: ProjectDoc, byId: Map<string, Part>): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const comp of Object.values(doc.components)) {
    const part = byId.get(comp.partId);
    if (!part || !isBoardPart(part)) continue;
    const pins = [...part.electrical.pins].sort((a, b) => a.position[0] - b.position[0] || b.position[1] - a.position[1]);
    pins.forEach((pin, i) => ranks.set(`${comp.id}.${pin.id}`, i));
  }
  return ranks;
}

/** Neat left-to-right signal-flow arrangement (Power → Drivers → MCU → Inputs/Passives → Outputs). */
export function autoArrange2D(doc: ProjectDoc, catalog: Part[]): ProjectDoc {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const pinRanks = boardPinRanks(doc, byId);
  const comps = Object.values(doc.components);

  // Component adjacency through nets, used to order parts by the MCU pin they serve.
  const compNets = new Map<string, Array<{ netId: string; kind: string; otherIds: string[] }>>();
  for (const net of Object.values(doc.nets)) {
    const ids = [...new Set(net.connections.map((c) => c.componentId))];
    for (const cid of ids) {
      const list = compNets.get(cid) ?? [];
      list.push({ netId: net.id, kind: net.kind, otherIds: ids.filter((x) => x !== cid) });
      compNets.set(cid, list);
    }
  }

  const signalKey = (cid: string): number => {
    const nets = compNets.get(cid) ?? [];
    let best = Number.POSITIVE_INFINITY;
    for (const net of nets) {
      if (net.kind === 'power' || net.kind === 'ground') continue;
      for (const conn of doc.nets[net.netId]?.connections ?? []) {
        if (conn.componentId === cid) continue;
        const rank = pinRanks.get(`${conn.componentId}.${conn.pinId}`);
        if (rank !== undefined) best = Math.min(best, rank);
      }
    }
    if (Number.isFinite(best)) return best;
    // One-hop through a driver (e.g. MCU → L298N → motor) so motors follow their driver.
    for (const net of nets) {
      if (net.kind === 'power' || net.kind === 'ground') continue;
      for (const other of net.otherIds) {
        for (const otherNet of compNets.get(other) ?? []) {
          if (otherNet.kind === 'power' || otherNet.kind === 'ground') continue;
          for (const conn of doc.nets[otherNet.netId]?.connections ?? []) {
            if (conn.componentId === other) continue;
            const rank = pinRanks.get(`${conn.componentId}.${conn.pinId}`);
            if (rank !== undefined) best = Math.min(best, rank);
          }
        }
      }
    }
    return best;
  };

  const cols = new Map<number, Array<{ id: string; comp: ComponentInstance; part?: Part; key: number }>>();
  for (const comp of comps) {
    const part = byId.get(comp.partId);
    const col = flowColumn(part);
    const list = cols.get(col) ?? [];
    list.push({ id: comp.id, comp, part, key: signalKey(comp.id) });
    cols.set(col, list);
  }

  const orderedCols = [...cols.keys()].sort((a, b) => a - b);
  for (const col of orderedCols) {
    const list = cols.get(col)!;
    if (col === 0) {
      const powerRank = (partId: string) => {
        if (/battery|18650|lipo|aa|usb|solar|adapter/i.test(partId)) return 0;
        if (/charger|buck|boost|bms|regulator/i.test(partId)) return 1;
        if (/cap/i.test(partId)) return 2;
        return 3;
      };
      list.sort((a, b) => powerRank(a.comp.partId) - powerRank(b.comp.partId) || a.id.localeCompare(b.id));
    } else {
      list.sort(
        (a, b) =>
          a.key - b.key ||
          footprintSize(b.part).h - footprintSize(a.part).h ||
          a.id.localeCompare(b.id),
      );
    }
  }

  interface ColItem {
    id: string;
    w: number;
    h: number;
    rot: 0 | 90 | 180 | 270;
  }
  const layoutInfo = new Map<number, { items: ColItem[]; maxW: number; height: number }>();
  for (const col of orderedCols) {
    const items: ColItem[] = cols.get(col)!.map((item) => {
      const size = footprintSize(item.part);
      const rot = normalizeRotation(item.comp.layout2D?.rotationDeg ?? 0);
      const w = rot === 90 || rot === 270 ? size.h : size.w;
      const h = rot === 90 || rot === 270 ? size.w : size.h;
      return { id: item.id, w, h, rot };
    });
    const maxW = Math.max(120, ...items.map((it) => it.w));
    const height = items.reduce((sum, it) => sum + it.h, 0) + Math.max(0, items.length - 1) * ARRANGE_ROW_GAP;
    layoutInfo.set(col, { items, maxW, height });
  }

  const maxHeight = Math.max(0, ...[...layoutInfo.values()].map((info) => info.height));
  const topY = 120;
  const next = structuredClone(doc);
  let cursorX = 140;
  for (const col of orderedCols) {
    const info = layoutInfo.get(col)!;
    let cursorY = topY + (maxHeight - info.height) / 2;
    for (const item of info.items) {
      const l: Layout2D = {
        x: Math.round((cursorX + info.maxW / 2) / 10) * 10,
        y: Math.round((cursorY + item.h / 2) / 10) * 10,
        rotationDeg: item.rot,
      };
      if (next.components[item.id]) next.components[item.id].layout2D = l;
      cursorY += item.h + ARRANGE_ROW_GAP;
    }
    cursorX += info.maxW + ARRANGE_COL_GAP;
  }
  return next;
}

/** Rotate a local footprint point around the component center. */
export function rotateLocal(p: { x: number; y: number }, deg: number): { x: number; y: number } {
  const r = normalizeRotation(deg);
  if (r === 0) return p;
  if (r === 90) return { x: -p.y, y: p.x };
  if (r === 180) return { x: -p.x, y: -p.y };
  return { x: p.y, y: -p.x };
}
