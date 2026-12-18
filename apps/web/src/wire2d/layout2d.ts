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
  const entries = Object.values(doc.components).map((comp) => {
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
function flowColumn(part: Part | undefined): number {
  if (!part) return 2;
  if (part.category === 'power' || part.category === 'passive') return 0;
  if (part.category === 'driver') return 1;
  if (part.electrical.boardRules) return 2;
  if (part.category === 'sensor' || part.category === 'connectivity') return 3;
  if (part.category === 'actuator' || part.category === 'display') return 4;
  return 3;
}

/** Neat left-to-right signal-flow arrangement (Power → Drivers → MCU → Sensors/Actuators). */
export function autoArrange2D(doc: ProjectDoc, catalog: Part[]): ProjectDoc {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const cols = new Map<number, Array<{ id: string; comp: ComponentInstance; part?: Part; layout: Layout2D }>>();
  for (const comp of Object.values(doc.components)) {
    const part = byId.get(comp.partId);
    const col = flowColumn(part);
    const list = cols.get(col) ?? [];
    const size = footprintSize(part);
    list.push({
      id: comp.id,
      comp,
      part,
      layout: { x: 0, y: 0, rotationDeg: normalizeRotation(comp.layout2D?.rotationDeg ?? 0) },
    });
    // Sort within column by height so tall boards sit neatly.
    list.sort((a, b) => footprintSize(b.part).h - footprintSize(a.part).h || a.id.localeCompare(b.id));
    cols.set(col, list);
  }
  const next = structuredClone(doc);
  const orderedCols = [...cols.keys()].sort((a, b) => a - b);
  let cursorX = 140;
  for (const col of orderedCols) {
    const items = cols.get(col)!;
    let maxW = 120;
    let cursorY = 120;
    for (const item of items) {
      const size = footprintSize(item.part);
      const rot = item.layout.rotationDeg;
      const w = rot === 90 || rot === 270 ? size.h : size.w;
      const h = rot === 90 || rot === 270 ? size.w : size.h;
      maxW = Math.max(maxW, w);
      const l: Layout2D = { x: Math.round((cursorX + w / 2) / 10) * 10, y: Math.round((cursorY + h / 2) / 10) * 10, rotationDeg: rot };
      if (next.components[item.id]) next.components[item.id].layout2D = l;
      cursorY += h + 56;
    }
    cursorX += maxW + 90;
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
