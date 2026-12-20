import type { ComponentInstance, Part, ProjectDoc, Vec3 } from '../types';
import { nextFreePosition } from '../wiring';

export interface EulerDeg {
  rx: number;
  ry: number;
  rz: number;
}

export type Quat = [number, number, number, number];

const DEG = Math.PI / 180;

/** Convert a unit quaternion [x, y, z, w] to intrinsic XYZ Euler angles in degrees. */
export function quatToEulerDeg(q: Quat): EulerDeg {
  const [x, y, z, w] = q;
  const sinrCosp = 2 * (w * x - y * z);
  const cosrCosp = 1 - 2 * (x * x + y * y);
  const rx = Math.atan2(sinrCosp, cosrCosp);
  const sinp = 2 * (w * y + x * z);
  const ry = Math.abs(sinp) >= 1 ? (Math.sign(sinp) * Math.PI) / 2 : Math.asin(sinp);
  const sinyCosp = 2 * (w * z - x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  const rz = Math.atan2(sinyCosp, cosyCosp);
  const norm = (v: number) => {
    let d = v / DEG;
    d = ((d + 180) % 360 + 360) % 360 - 180;
    return Math.abs(d) < 0.05 ? 0 : Math.round(d * 10) / 10;
  };
  return { rx: norm(rx), ry: norm(ry), rz: norm(rz) };
}

/** Convert XYZ Euler angles (degrees) to a quaternion [x, y, z, w]. */
export function eulerDegToQuat(rxDeg: number, ryDeg: number, rzDeg: number): Quat {
  const cx = Math.cos((rxDeg * DEG) / 2);
  const sx = Math.sin((rxDeg * DEG) / 2);
  const cy = Math.cos((ryDeg * DEG) / 2);
  const sy = Math.sin((ryDeg * DEG) / 2);
  const cz = Math.cos((rzDeg * DEG) / 2);
  const sz = Math.sin((rzDeg * DEG) / 2);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

/** Axis-aligned world extents of a component's bbox accounting for yaw rotation. */
export function worldExtents(comp: ComponentInstance, part: Part | undefined): { w: number; d: number; h: number; halfW: number; halfD: number; halfH: number } {
  const bbox = part?.mechanical.bbox ?? [40, 30, 12];
  const e = quatToEulerDeg(comp.transform.rotation);
  const yaw = Math.abs(e.ry) * DEG;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const w = bbox[0] * c + bbox[1] * s;
  const d = bbox[0] * s + bbox[1] * c;
  const h = bbox[2];
  return { w, d, h, halfW: w / 2, halfD: d / 2, halfH: h / 2 };
}

export interface Collision {
  a: string;
  b: string;
  penetrationMm: number;
  axis: 'x' | 'y' | 'z';
  message: string;
}

export function computeCollisions(doc: ProjectDoc, catalog: Part[]): Collision[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const entries = Object.values(doc.components).map((comp) => {
    const part = byId.get(comp.partId);
    const ext = worldExtents(comp, part);
    const p = comp.transform.position;
    return {
      id: comp.id,
      name: comp.label ?? part?.name ?? comp.partId,
      min: [p[0] - ext.halfW, p[1] - ext.halfD, p[2]] as Vec3,
      max: [p[0] + ext.halfW, p[1] + ext.halfD, p[2] + ext.h] as Vec3,
    };
  });
  const collisions: Collision[] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
      const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
      const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
      if (ox > 0.25 && oy > 0.25 && oz > 0.25) {
        const axis: 'x' | 'y' | 'z' = ox <= oy && ox <= oz ? 'x' : oy <= oz ? 'y' : 'z';
        const pen = Math.min(ox, oy, oz);
        collisions.push({
          a: a.id,
          b: b.id,
          penetrationMm: Math.round(pen * 10) / 10,
          axis,
          message: `Overlap: ${a.name} intersects ${b.name} by ${pen.toFixed(1)} mm`,
        });
      }
    }
  }
  return collisions;
}

function getPart(catalog: Part[], comp: ComponentInstance): Part | undefined {
  return catalog.find((p) => p.id === comp.partId);
}

export type AlignMode = 'left' | 'centerX' | 'right' | 'front' | 'centerY' | 'back';

export function alignComponents(doc: ProjectDoc, catalog: Part[], ids: string[], mode: AlignMode): ProjectDoc {
  const targets = ids.filter((id) => doc.components[id]);
  if (targets.length < 2) return doc;
  const next = structuredClone(doc);
  const bounds = targets.map((id) => {
    const comp = next.components[id];
    const ext = worldExtents(comp, getPart(catalog, comp));
    return { id, x: comp.transform.position[0], y: comp.transform.position[1], ext };
  });
  const minLeft = Math.min(...bounds.map((b) => b.x - b.ext.halfW));
  const maxRight = Math.max(...bounds.map((b) => b.x + b.ext.halfW));
  const minFront = Math.min(...bounds.map((b) => b.y - b.ext.halfD));
  const maxBack = Math.max(...bounds.map((b) => b.y + b.ext.halfD));
  const cx = (minLeft + maxRight) / 2;
  const cy = (minFront + maxBack) / 2;
  for (const b of bounds) {
    const comp = next.components[b.id];
    if (mode === 'left') comp.transform.position[0] = minLeft + b.ext.halfW;
    else if (mode === 'right') comp.transform.position[0] = maxRight - b.ext.halfW;
    else if (mode === 'centerX') comp.transform.position[0] = cx;
    else if (mode === 'front') comp.transform.position[1] = minFront + b.ext.halfD;
    else if (mode === 'back') comp.transform.position[1] = maxBack - b.ext.halfD;
    else if (mode === 'centerY') comp.transform.position[1] = cy;
  }
  return next;
}

export function mirrorComponents(doc: ProjectDoc, catalog: Part[], ids: string[], axis: 'x' | 'y' = 'x'): ProjectDoc {
  const targets = ids.filter((id) => doc.components[id]);
  if (targets.length === 0) return doc;
  const next = structuredClone(doc);
  const bounds = targets.map((id) => {
    const comp = next.components[id];
    const ext = worldExtents(comp, getPart(catalog, comp));
    return { id, pos: comp.transform.position, ext };
  });
  const center = axis === 'x'
    ? (Math.min(...bounds.map((b) => b.pos[0] - b.ext.halfW)) + Math.max(...bounds.map((b) => b.pos[0] + b.ext.halfW))) / 2
    : (Math.min(...bounds.map((b) => b.pos[1] - b.ext.halfD)) + Math.max(...bounds.map((b) => b.pos[1] + b.ext.halfD))) / 2;
  // Also mirror the 2D layout around its own selection center so WIRE stays symmetric.
  const layouts = targets.map((id) => next.components[id].layout2D).filter(Boolean) as Array<{ x: number; y: number; rotationDeg: 0 | 90 | 180 | 270 }>;
  const layoutCenter = layouts.length
    ? axis === 'x'
      ? (Math.min(...layouts.map((l) => l.x)) + Math.max(...layouts.map((l) => l.x))) / 2
      : (Math.min(...layouts.map((l) => l.y)) + Math.max(...layouts.map((l) => l.y))) / 2
    : 0;
  for (const b of bounds) {
    const comp = next.components[b.id];
    const e = quatToEulerDeg(comp.transform.rotation);
    if (axis === 'x') {
      comp.transform.position[0] = Math.round((2 * center - b.pos[0]) * 10) / 10;
      comp.transform.rotation = eulerDegToQuat(e.rx, -e.ry, -e.rz);
      if (comp.layout2D) comp.layout2D = { ...comp.layout2D, x: Math.round(2 * layoutCenter - comp.layout2D.x) };
    } else {
      comp.transform.position[1] = Math.round((2 * center - b.pos[1]) * 10) / 10;
      comp.transform.rotation = eulerDegToQuat(e.rx, -e.ry, 180 - e.rz);
      if (comp.layout2D) comp.layout2D = { ...comp.layout2D, y: Math.round(2 * layoutCenter - comp.layout2D.y) };
    }
  }
  return next;
}

export function duplicateComponents(doc: ProjectDoc, catalog: Part[], ids: string[]): { doc: ProjectDoc; newIds: string[] } {
  const next = structuredClone(doc);
  const newIds: string[] = [];
  for (const id of ids) {
    const comp = next.components[id];
    if (!comp) continue;
    const part = getPart(catalog, comp);
    const base = comp.partId.replace(/[^a-z0-9]+/gi, '-').slice(0, 10) || 'part';
    let i = 1;
    while (next.components[`${base}-copy-${i}`]) i++;
    const nid = `${base}-copy-${i}`;
    const copy = structuredClone(comp);
    copy.id = nid;
    copy.label = comp.label ? `${comp.label} copy` : undefined;
    // Find a genuinely free workbench position instead of a fixed 25 mm nudge
    // (which immediately overlaps boards wider than 25 mm).
    copy.transform.position = nextFreePosition(next, catalog, comp.partId);
    if (comp.layout2D) copy.layout2D = { ...comp.layout2D, x: comp.layout2D.x + 40, y: comp.layout2D.y + 40 };
    next.components[nid] = copy;
    newIds.push(nid);
    void part;
  }
  return { doc: next, newIds };
}

export function dropToFloor(doc: ProjectDoc, ids: string[]): ProjectDoc {
  const next = structuredClone(doc);
  for (const id of ids) {
    const comp = next.components[id];
    if (comp && !comp.locked) comp.transform.position[2] = 0;
  }
  return next;
}

export function resetOrientation(doc: ProjectDoc, ids: string[]): ProjectDoc {
  const next = structuredClone(doc);
  for (const id of ids) {
    const comp = next.components[id];
    if (comp && !comp.locked) comp.transform.rotation = [0, 0, 0, 1];
  }
  return next;
}

/** Snap a component down onto the floor or the top surface of the tallest part underneath it. */
export function snapToSurface(doc: ProjectDoc, catalog: Part[], id: string): ProjectDoc {
  const next = structuredClone(doc);
  const comp = next.components[id];
  if (!comp || comp.locked) return doc;
  const ext = worldExtents(comp, getPart(catalog, comp));
  let top = 0;
  for (const other of Object.values(next.components)) {
    if (other.id === id) continue;
    const oext = worldExtents(other, getPart(catalog, other));
    const dx = Math.abs(other.transform.position[0] - comp.transform.position[0]);
    const dy = Math.abs(other.transform.position[1] - comp.transform.position[1]);
    if (dx < ext.halfW + oext.halfW && dy < ext.halfD + oext.halfD) {
      top = Math.max(top, other.transform.position[2] + oext.h);
    }
  }
  comp.transform.position[2] = Math.round(top * 10) / 10;
  return next;
}

/** Shortest human-readable collision summary for banners. */
export function collisionSummary(collisions: Collision[]): string | null {
  if (collisions.length === 0) return null;
  const first = collisions[0];
  return collisions.length > 1 ? `${first.message} (+${collisions.length - 1} more)` : first.message;
}
