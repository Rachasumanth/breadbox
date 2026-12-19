// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalog } from '@breadbox/catalog';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from '@breadbox/sim';
import { AvrSimulator } from '@breadbox/sim/runtime';
import { generateCad, analyzeStlDfm, DEFAULT_BUILD_VOLUME_MM, DEFAULT_MIN_WALL_MM } from '@breadbox/cad';
import type { AgentProjectSnapshot, VerifierReport, VerifierResult } from './types.js';

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

type Vec3 = [number, number, number];

const MIN_WALL_MM = DEFAULT_MIN_WALL_MM;
const PENETRATION_TOL_MM = 0.5;
const SUPPORT_TOL_MM = 1.0;
const MOVING_CLEARANCE_MM = 1.5;
const OVERHANG_WARN_PCT = 15;
const OVERHANG_FAIL_PCT = 35;

/** Rotation matrix columns (local X/Y/Z axes) from a [x,y,z,w] quaternion. */
function quatAxes(q: number[] | undefined): [Vec3, Vec3, Vec3] {
  const raw = Array.isArray(q) && q.length === 4 ? q : [0, 0, 0, 1];
  const len = Math.hypot(raw[0], raw[1], raw[2], raw[3]) || 1;
  const x = raw[0] / len, y = raw[1] / len, z = raw[2] / len, w = raw[3] / len;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [
    [1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy)],
    [2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx)],
    [2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy)],
  ];
}

/**
 * Rotation matrix columns from Euler angles in degrees.
 * Uses extrinsic global XYZ order (rotate about global X, then Y, then Z; R = Rz * Ry * Rx),
 * matching `manifold-3d`'s `.rotate([x, y, z])` specification and `quatToEulerDeg`.
 */
export function eulerDegAxes(rotDeg: number[] | undefined): [Vec3, Vec3, Vec3] {
  const rx = ((rotDeg?.[0] ?? 0) * Math.PI) / 180;
  const ry = ((rotDeg?.[1] ?? 0) * Math.PI) / 180;
  const rz = ((rotDeg?.[2] ?? 0) * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Rz * Ry * Rx (matches manifold-3d extrinsic XYZ composition)
  const col0: Vec3 = [cy * cz, cy * sz, -sy];
  const col1: Vec3 = [cz * sx * sy - cx * sz, cx * cz + sx * sy * sz, cy * sx];
  const col2: Vec3 = [sx * sz + cx * cz * sy, cx * sy * sz - cz * sx, cx * cy];
  return [col0, col1, col2];
}

/**
 * Convert Euler angles in degrees to a [x, y, z, w] quaternion.
 * Uses extrinsic global XYZ order (`qz * qy * qx`, i.e. R = Rz * Ry * Rx) so placed components,
 * `eulerDegAxes`, `quatToEulerDeg`, and `manifold-3d` `.rotate([x, y, z])` agree 100%.
 */
export function eulerDegToQuaternion(deg: number[]): [number, number, number, number] {
  const rx = ((deg[0] ?? 0) * Math.PI) / 180;
  const ry = ((deg[1] ?? 0) * Math.PI) / 180;
  const rz = ((deg[2] ?? 0) * Math.PI) / 180;
  const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2);
  const cy = Math.cos(ry / 2), sy = Math.sin(ry / 2);
  const cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
  // q = qz * qy * qx
  return [
    cz * sx * cy - sz * cx * sy,
    cz * cx * sy + sz * sx * cy,
    sz * cx * cy - cz * sx * sy,
    cz * cx * cy + sz * sx * sy,
  ];
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r1 = (n: number) => Math.round(n * 10) / 10;

interface ObbEntry {
  id: string;
  name: string;
  partId: string;
  center: Vec3;
  half: Vec3;
  axes: [Vec3, Vec3, Vec3];
  min: Vec3;
  max: Vec3;
}

/** Separating-axis test between two oriented bounding boxes. Returns penetration depth (mm) or null when separated. */
function obbOverlap(a: ObbEntry, b: ObbEntry, tolerance = 0.25): number | null {
  const delta: Vec3 = [b.center[0] - a.center[0], b.center[1] - a.center[1], b.center[2] - a.center[2]];
  const candidates: Vec3[] = [...a.axes, ...b.axes];
  for (const ai of a.axes) {
    for (const bi of b.axes) {
      const c = cross3(ai, bi);
      const len = Math.hypot(c[0], c[1], c[2]);
      if (len > 1e-6) candidates.push([c[0] / len, c[1] / len, c[2] / len]);
    }
  }
  let minOverlap = Infinity;
  for (const axis of candidates) {
    const ra = a.half[0] * Math.abs(dot3(axis, a.axes[0])) + a.half[1] * Math.abs(dot3(axis, a.axes[1])) + a.half[2] * Math.abs(dot3(axis, a.axes[2]));
    const rb = b.half[0] * Math.abs(dot3(axis, b.axes[0])) + b.half[1] * Math.abs(dot3(axis, b.axes[1])) + b.half[2] * Math.abs(dot3(axis, b.axes[2]));
    const overlap = ra + rb - Math.abs(dot3(axis, delta));
    if (overlap < tolerance) return null;
    if (overlap < minOverlap) minOverlap = overlap;
  }
  return Number.isFinite(minOverlap) ? minOverlap : null;
}

function rotatedBounds(center: Vec3, half: Vec3, axes: [Vec3, Vec3, Vec3]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const p = center[k] + axes[0][k] * half[0] * sx + axes[1][k] * half[1] * sy + axes[2][k] * half[2] * sz;
      if (p < min[k]) min[k] = p;
      if (p > max[k]) max[k] = p;
    }
  }
  return { min, max };
}

export function quatToEulerDeg(q: number[] | undefined): Vec3 {
  const raw = Array.isArray(q) && q.length === 4 ? q : [0, 0, 0, 1];
  const len = Math.hypot(raw[0], raw[1], raw[2], raw[3]) || 1;
  const x = raw[0] / len, y = raw[1] / len, z = raw[2] / len, w = raw[3] / len;
  const rx = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const sinp = 2 * (w * y - z * x);
  const ry = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);
  const rz = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  const d = (v: number) => Math.round((v * 180) / Math.PI * 10) / 10;
  return [d(rx), d(ry), d(rz)];
}

export function computeComponentWorldBounds(
  comp: { partId: string; transform: { position: number[]; rotation?: number[] } },
  part: { name?: string; mechanical?: { bbox?: number[] } } | undefined,
): { center: Vec3; half: Vec3; axes: [Vec3, Vec3, Vec3]; min: Vec3; max: Vec3; rotDeg: Vec3 } {
  const bbox = part?.mechanical?.bbox ?? [40, 30, 12];
  const pos = comp.transform.position;
  const half: Vec3 = [bbox[0] / 2, bbox[1] / 2, bbox[2] / 2];
  const center: Vec3 = [pos[0], pos[1], pos[2] + half[2]];
  const axes = quatAxes(comp.transform.rotation);
  const { min, max } = rotatedBounds(center, half, axes);
  return { center, half, axes, min, max, rotDeg: quatToEulerDeg(comp.transform.rotation) };
}

// ── CAD Solid Geometry & Integration Helpers ──────────────────────────────────

export interface CadSolidBox {
  name: string;
  modelLabel: string;
  kind: string;
  primitiveType: string;
  min: Vec3;
  max: Vec3;
  topZ: number;
  isCutout?: boolean;
  isPlate?: boolean;
}

export interface CadModelSummary {
  label: string;
  kind: string;
  min: Vec3;
  max: Vec3;
  solids: CadSolidBox[];
  cutouts: CadSolidBox[];
  topFaces: number[];
  sideX: [number, number];
  sideY: [number, number];
  printReady?: boolean;
  watertight?: boolean;
  shells?: number;
  overhangPct?: number;
  minWallMm?: number;
}

export interface CadCollisionInfo {
  componentId: string;
  componentName: string;
  solidName: string;
  modelLabel: string;
  penetrationMm: Vec3;
  maxAxis: 'x' | 'y' | 'z';
  minAxis: 'x' | 'y' | 'z';
  fixHint: string;
}

export interface CadSupportInfo {
  componentId: string;
  supported: boolean;
  supportedBy?: string;
  supportZMm?: number;
  gapMm: number;
  sideMounted?: boolean;
}

export interface CadClearanceWarning {
  componentId: string;
  componentName: string;
  solidName: string;
  clearanceMm: number;
  axis: 'x' | 'y';
  message: string;
}

export interface ComponentCadIntegration {
  models: CadModelSummary[];
  solids: CadSolidBox[];
  cutouts: CadSolidBox[];
  collisions: CadCollisionInfo[];
  supports: Record<string, CadSupportInfo>;
  clearanceWarnings: CadClearanceWarning[];
}

function primitiveHalfExtents(type: string, size: number[]): Vec3 {
  if (type === 'box') return [(size[0] ?? 10) / 2, (size[1] ?? 10) / 2, (size[2] ?? 10) / 2];
  if (type === 'cylinder' || type === 'cone') {
    const r = size[0] ?? 5;
    const h = size[1] ?? 10;
    return [r, r, h / 2];
  }
  if (type === 'sphere') {
    const r = size[0] ?? 5;
    return [r, r, r];
  }
  if (type === 'torus') {
    const major = size[0] ?? 10;
    const minor = size[1] ?? 2;
    return [major + minor, major + minor, minor];
  }
  return [5, 5, 5];
}

function computeAabbGap(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): number {
  const dx = Math.max(0, aMin[0] - bMax[0], bMin[0] - aMax[0]);
  const dy = Math.max(0, aMin[1] - bMax[1], bMin[1] - aMax[1]);
  const dz = Math.max(0, aMin[2] - bMax[2], bMin[2] - aMax[2]);
  return Math.hypot(dx, dy, dz);
}

function aabbContainsBox(outer: { min: Vec3; max: Vec3 }, inner: { min: Vec3; max: Vec3 }, tol = 0.25): boolean {
  return (
    outer.min[0] - tol <= inner.min[0] && inner.max[0] <= outer.max[0] + tol &&
    outer.min[1] - tol <= inner.min[1] && inner.max[1] <= outer.max[1] + tol &&
    outer.min[2] - tol <= inner.min[2] && inner.max[2] <= outer.max[2] + tol
  );
}

function computeOverlapRegion(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): { min: Vec3; max: Vec3; size: Vec3 } | null {
  const min: Vec3 = [Math.max(aMin[0], bMin[0]), Math.max(aMin[1], bMin[1]), Math.max(aMin[2], bMin[2])];
  const max: Vec3 = [Math.min(aMax[0], bMax[0]), Math.min(aMax[1], bMax[1]), Math.min(aMax[2], bMax[2])];
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (size[0] <= 0 || size[1] <= 0 || size[2] <= 0) return null;
  return { min, max, size };
}

function isMovingPart(partId: string, name: string): boolean {
  return /\b(wheel|tire|tyre|motor|tt[-_ ]?gear|servo|fan|prop|propeller|rotor)\b/i.test(`${partId} ${name}`);
}

function footprintFromComponents(entries: ObbEntry[], marginMm: number): { minX: number; maxX: number; minY: number; maxY: number; maxZ: number } {
  if (entries.length === 0) return { minX: -50, maxX: 50, minY: -40, maxY: 40, maxZ: 20 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = 0;
  for (const e of entries) {
    if (e.min[0] < minX) minX = e.min[0];
    if (e.max[0] > maxX) maxX = e.max[0];
    if (e.min[1] < minY) minY = e.min[1];
    if (e.max[1] > maxY) maxY = e.max[1];
    if (e.max[2] > maxZ) maxZ = e.max[2];
  }
  return { minX: minX - marginMm, maxX: maxX + marginMm, minY: minY - marginMm, maxY: maxY + marginMm, maxZ };
}

/** Extract solid boxes & cutouts from doc.build.cad and snapshot.cadSolids (accounting for custom primitives, plates, and enclosures). */
export function extractCadSolids(snapshot: AgentProjectSnapshot, compEntries: ObbEntry[]): CadModelSummary[] {
  const doc = snapshot.doc;
  const cadPlan = ((doc as any).build?.cad ?? []) as Array<{ kind?: string; options?: Record<string, any> }>;
  const cachedSolids = (snapshot.cadSolids ?? []) as Array<any>;
  const models: CadModelSummary[] = [];

  for (const planItem of cadPlan) {
    const kind = planItem.kind ?? 'plate';
    const opts = planItem.options ?? {};
    const customSpec = opts.custom;
    const customName = kind === 'custom' ? String(opts.name ?? customSpec?.name ?? 'custom') : '';
    const label = kind === 'custom' ? `custom:${customName}` : kind;
    const cached = cachedSolids.find(
      (s) => s?.kind === kind && (kind !== 'custom' || (s?.options?.name ?? s?.options?.custom?.name ?? s?.name) === customName),
    );
    const dfm = cached?.dfm;
    const printability = cached?.printability;

    const solids: CadSolidBox[] = [];
    const cutouts: CadSolidBox[] = [];

    if (Array.isArray(cached?.solidBoxes) && cached.solidBoxes.length > 0) {
      for (const sb of cached.solidBoxes) {
        if (!Array.isArray(sb.min) || !Array.isArray(sb.max)) continue;
        const box: CadSolidBox = {
          name: String(sb.name ?? `${label}:solid`),
          modelLabel: label,
          kind,
          primitiveType: String(sb.type ?? sb.primitiveType ?? 'box'),
          min: [Number(sb.min[0]), Number(sb.min[1]), Number(sb.min[2])],
          max: [Number(sb.max[0]), Number(sb.max[1]), Number(sb.max[2])],
          topZ: Number(sb.max[2]),
          isCutout: Boolean(sb.isCutout),
        };
        if (box.isCutout) cutouts.push(box);
        else solids.push(box);
      }
    } else if (kind === 'custom' && Array.isArray(customSpec?.primitives)) {
      const prims = customSpec.primitives as Array<{
        name?: string;
        type: string;
        size: number[];
        position?: number[];
        rotationDeg?: number[];
        operation?: string;
      }>;
      prims.forEach((p, idx) => {
        const half = primitiveHalfExtents(p.type, p.size ?? []);
        const center: Vec3 = [p.position?.[0] ?? 0, p.position?.[1] ?? 0, p.position?.[2] ?? 0];
        const axes = eulerDegAxes(p.rotationDeg);
        const b = rotatedBounds(center, half, axes);
        const op = p.operation ?? 'add';
        const pName = p.name ? `${customName}:${p.name}` : `${customName}:${p.type}_${idx}`;
        const box: CadSolidBox = {
          name: pName,
          modelLabel: label,
          kind,
          primitiveType: p.type,
          min: b.min,
          max: b.max,
          topZ: b.max[2],
          isCutout: op === 'subtract',
        };
        if (op === 'subtract') cutouts.push(box);
        else if (op !== 'intersect') solids.push(box);
      });
    } else if (kind === 'plate') {
      const t = Number(opts.thicknessMm ?? 3);
      const margin = Number(opts.marginMm ?? 8);
      const fp = footprintFromComponents(compEntries, margin);
      // Canonical manifold-engine convention: baseplate always spans [0, t].
      const zMin = 0;
      const zMax = t;
      solids.push({
        name: 'plate:deck',
        modelLabel: label,
        kind,
        primitiveType: 'box',
        min: [fp.minX, fp.minY, zMin],
        max: [fp.maxX, fp.maxY, zMax],
        topZ: zMax,
        isPlate: true,
      });
      // Include explicit plate cutouts if configured
      const rawCutouts = Array.isArray(opts.cutouts) ? opts.cutouts : [];
      rawCutouts.forEach((co: any, idx: number) => {
        const w = Number(co.widthMm ?? 10);
        const h = Number(co.heightMm ?? 10);
        const cx = Number(co.xMm ?? 0);
        const cy = Number(co.yMm ?? 0);
        cutouts.push({
          name: `plate:cutout_${co.name ?? idx}`,
          modelLabel: label,
          kind,
          primitiveType: 'box',
          min: [cx - w / 2, cy - h / 2, zMin - 1],
          max: [cx + w / 2, cy + h / 2, zMax + 1],
          topZ: zMax + 1,
          isCutout: true,
        });
      });
    } else if (kind === 'enclosure') {
      const wall = Number(opts.wallMm ?? 2.4);
      const margin = Number(opts.marginMm ?? 6);
      const clearance = Number(opts.clearanceMm ?? 4);
      const fp = footprintFromComponents(compEntries, margin);
      const outerMinX = fp.minX - wall;
      const outerMaxX = fp.maxX + wall;
      const outerMinY = fp.minY - wall;
      const outerMaxY = fp.maxY + wall;
      const height = Math.max(wall + 10, fp.maxZ + clearance + wall);
      solids.push(
        { name: 'enclosure:floor', modelLabel: label, kind, primitiveType: 'box', min: [outerMinX, outerMinY, 0], max: [outerMaxX, outerMaxY, wall], topZ: wall },
        { name: 'enclosure:wall_left', modelLabel: label, kind, primitiveType: 'box', min: [outerMinX, outerMinY, wall], max: [fp.minX, outerMaxY, height], topZ: height },
        { name: 'enclosure:wall_right', modelLabel: label, kind, primitiveType: 'box', min: [fp.maxX, outerMinY, wall], max: [outerMaxX, outerMaxY, height], topZ: height },
        { name: 'enclosure:wall_front', modelLabel: label, kind, primitiveType: 'box', min: [fp.minX, outerMinY, wall], max: [fp.maxX, fp.minY, height], topZ: height },
        { name: 'enclosure:wall_back', modelLabel: label, kind, primitiveType: 'box', min: [fp.minX, fp.maxY, wall], max: [fp.maxX, outerMaxY, height], topZ: height },
      );
    }

    // Do not fabricate origin-centered collision boxes for standalone unplaced brackets/standoffs
    // unless explicitly positioned via options.position / options.transform.
    const isUnplacedStandalone =
      (kind === 'bracket-motor' || kind === 'bracket-servo' || kind === 'bracket-ultrasonic' || kind === 'standoffs') &&
      !Array.isArray(opts.position) &&
      !opts.transform;
    if (!isUnplacedStandalone && solids.length === 0 && Array.isArray(dfm?.bboxMm) && dfm.bboxMm.length === 3) {
      const [bx, by, bz] = dfm.bboxMm as Vec3;
      solids.push({
        name: `${label}:body`,
        modelLabel: label,
        kind,
        primitiveType: 'box',
        min: [-bx / 2, -by / 2, 0],
        max: [bx / 2, by / 2, bz],
        topZ: bz,
      });
    }

    if (solids.length === 0) continue;

    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const topSet = new Set<number>();
    for (const s of solids) {
      for (let k = 0; k < 3; k++) {
        if (s.min[k] < min[k]) min[k] = s.min[k];
        if (s.max[k] > max[k]) max[k] = s.max[k];
      }
      topSet.add(r1(s.topZ));
    }

    const watertight = dfm?.watertight ?? printability?.watertight;
    const shells = typeof dfm?.bodies === 'number' ? dfm.bodies : typeof dfm?.shells === 'number' ? dfm.shells : undefined;
    const overhangPct = typeof dfm?.overhangAreaPct === 'number' ? dfm.overhangAreaPct : typeof dfm?.metrics?.overhangAreaPct === 'number' ? dfm.metrics.overhangAreaPct : undefined;
    const minWallMm = typeof dfm?.minWallMm === 'number' ? dfm.minWallMm : typeof printability?.minWallMm === 'number' ? printability.minWallMm : undefined;
    const printReady =
      typeof cached?.printReady === 'boolean'
        ? cached.printReady
        : watertight !== undefined
          ? Boolean(watertight) && (shells === undefined || shells <= 1) && (minWallMm === undefined || minWallMm >= MIN_WALL_MM)
          : undefined;

    models.push({
      label,
      kind,
      min,
      max,
      solids,
      cutouts,
      topFaces: Array.from(topSet).sort((a, b) => a - b),
      sideX: [r1(min[0]), r1(max[0])],
      sideY: [r1(min[1]), r1(max[1])],
      printReady,
      watertight,
      shells,
      overhangPct,
      minWallMm,
    });
  }

  return models;
}

/** Check connectivity among custom CAD `add` primitives; returns disconnected pairs with exact gaps (mm). */
function checkCustomPrimitiveConnectivity(
  spec: { name?: string; primitives?: Array<{ name?: string; type: string; size: number[]; position?: number[]; rotationDeg?: number[]; operation?: string }>; multiPart?: boolean } | undefined,
  label: string,
): string[] {
  if (!spec || !Array.isArray(spec.primitives) || spec.multiPart) return [];
  const adds: Array<{ name: string; min: Vec3; max: Vec3 }> = [];
  spec.primitives.forEach((p, idx) => {
    if ((p.operation ?? 'add') !== 'add') return;
    const half = primitiveHalfExtents(p.type, p.size ?? []);
    const center: Vec3 = [p.position?.[0] ?? 0, p.position?.[1] ?? 0, p.position?.[2] ?? 0];
    const b = rotatedBounds(center, half, eulerDegAxes(p.rotationDeg));
    adds.push({ name: p.name ?? `${p.type}_${idx}`, min: b.min, max: b.max });
  });
  if (adds.length <= 1) return [];

  // Union-find with 0.25 mm contact tolerance
  const parent = adds.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let i = 0; i < adds.length; i++) {
    for (let j = i + 1; j < adds.length; j++) {
      if (computeAabbGap(adds[i].min, adds[i].max, adds[j].min, adds[j].max) <= 0.25) union(i, j);
    }
  }
  const groups = new Map<number, typeof adds>();
  for (let i = 0; i < adds.length; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(adds[i]);
  }
  if (groups.size <= 1) return [];

  const groupList = Array.from(groups.values());
  const errors: string[] = [];
  for (let g = 1; g < groupList.length; g++) {
    let bestGap = Infinity;
    let pairA = groupList[0][0].name;
    let pairB = groupList[g][0].name;
    for (const a of groupList[0]) {
      for (const b of groupList[g]) {
        const gap = computeAabbGap(a.min, a.max, b.min, b.max);
        if (gap < bestGap) {
          bestGap = gap;
          pairA = a.name;
          pairB = b.name;
        }
      }
    }
    errors.push(
      `CAD ${label} has disconnected floating sub-solid: "${pairB}" is separated from "${pairA}" by ${r1(bestGap)} mm gap (join them with overlap >= 0.2 mm or mark multiPart: true).`,
    );
  }
  return errors;
}

/** Shared component ↔ CAD integration check used by both `verifyMechanical` and `ContextManager`. */
export function inspectComponentCadIntegration(snapshot: AgentProjectSnapshot, catalog: Catalog): ComponentCadIntegration {
  const doc = snapshot.doc;
  const entries: ObbEntry[] = Object.entries(doc.components).map(([id, c]) => {
    const part = catalog.get(c.partId);
    const b = computeComponentWorldBounds(c as any, part);
    return { id, name: part?.name ?? c.partId, partId: c.partId, center: b.center, half: b.half, axes: b.axes, min: b.min, max: b.max };
  });

  const models = extractCadSolids(snapshot, entries);
  const solids = models.flatMap((m) => m.solids);
  const cutouts = models.flatMap((m) => m.cutouts);
  const collisions: CadCollisionInfo[] = [];
  const clearanceWarnings: CadClearanceWarning[] = [];
  const supports: Record<string, CadSupportInfo> = {};

  for (const e of entries) {
    const hasCollisionSet = new Set<string>();
    // 1. Check component world AABB against every actual CAD solid primitive
    for (const s of solids) {
      const ov = computeOverlapRegion(e.min, e.max, s.min, s.max);
      if (!ov) {
        // Not penetrating — check moving-part clearance to CAD solid wall when Z ranges overlap
        if (isMovingPart(e.partId, e.name)) {
          const zOverlap = Math.min(e.max[2], s.max[2]) - Math.max(e.min[2], s.min[2]);
          if (zOverlap > PENETRATION_TOL_MM) {
            const dx = Math.max(0, e.min[0] - s.max[0], s.min[0] - e.max[0]);
            const dy = Math.max(0, e.min[1] - s.max[1], s.min[1] - e.max[1]);
            const horizGap = Math.hypot(dx, dy);
            if (horizGap >= 0 && horizGap < MOVING_CLEARANCE_MM) {
              const axis: 'x' | 'y' = dx >= dy ? 'x' : 'y';
              clearanceWarnings.push({
                componentId: e.id,
                componentName: e.name,
                solidName: s.name,
                clearanceMm: r1(horizGap),
                axis,
                message: `Tight clearance: moving part ${e.name} (${e.id}) is only ${r1(horizGap)} mm from CAD solid "${s.name}" (recommended >= ${MOVING_CLEARANCE_MM} mm).`,
              });
            }
          }
        }
        continue;
      }

      // Skip if the overlap region is completely contained inside a subtract cutout/hole
      const modelCutouts = cutouts.filter((c) => c.modelLabel === s.modelLabel);
      if (modelCutouts.some((c) => aabbContainsBox(c, ov, 0.3))) continue;

      const [px, py, pz] = ov.size;
      if (px > PENETRATION_TOL_MM && py > PENETRATION_TOL_MM && pz > PENETRATION_TOL_MM) {
        const axes: Array<{ axis: 'x' | 'y' | 'z'; val: number }> = [
          { axis: 'x', val: px },
          { axis: 'y', val: py },
          { axis: 'z', val: pz },
        ];
        axes.sort((a, b) => a.val - b.val);
        const minAxis = axes[0].axis;
        const maxAxis = axes[2].axis;

        const axisIdx = minAxis === 'x' ? 0 : minAxis === 'y' ? 1 : 2;
        const compCenter = (e.min[axisIdx] + e.max[axisIdx]) / 2;
        const solidCenter = (s.min[axisIdx] + s.max[axisIdx]) / 2;
        const dirSign = compCenter >= solidCenter ? '+' : '-';
        const axisLabel = minAxis.toUpperCase();
        const fixHint =
          minAxis === 'z' && compCenter >= solidCenter
            ? `raise Z by +${r1(pz)} mm (to sit flush on "${s.name}" topZ=${r1(s.max[2])} mm)`
            : `move ${dirSign}${axisLabel} by ${dirSign}${r1(axes[0].val + 0.5)} mm (outside "${s.name}") or add a cutout`;

        hasCollisionSet.add(s.name);
        collisions.push({
          componentId: e.id,
          componentName: e.name,
          solidName: s.name,
          modelLabel: s.modelLabel,
          penetrationMm: [r1(px), r1(py), r1(pz)],
          maxAxis,
          minAxis,
          fixHint,
        });
      }
    }

    // 2. Support / floating check against actual CAD solids & other components
    if (e.min[2] <= SUPPORT_TOL_MM) {
      const underPlate = solids.find(
        (s) => Math.abs(e.min[2] - s.topZ) <= SUPPORT_TOL_MM && e.max[0] > s.min[0] && e.min[0] < s.max[0] && e.max[1] > s.min[1] && e.min[1] < s.max[1],
      );
      supports[e.id] = {
        componentId: e.id,
        supported: true,
        supportedBy: underPlate ? underPlate.name : 'build-plate',
        supportZMm: 0,
        gapMm: 0,
      };
      continue;
    }

    let bestSupport: { name: string; z: number; gap: number; sideMounted?: boolean } | null = null;
    // Check CAD solid top faces underneath component
    for (const s of solids) {
      const xyOverlap = e.max[0] > s.min[0] + 0.1 && e.min[0] < s.max[0] - 0.1 && e.max[1] > s.min[1] + 0.1 && e.min[1] < s.max[1] - 0.1;
      if (xyOverlap && e.min[2] >= s.topZ - SUPPORT_TOL_MM) {
        const gap = Math.max(0, e.min[2] - s.topZ);
        if (!bestSupport || gap < bestSupport.gap) {
          bestSupport = { name: s.name, z: s.topZ, gap };
        }
      }
    }
    // Check other components top faces underneath component
    for (const other of entries) {
      if (other.id === e.id) continue;
      const xyOverlap = e.max[0] > other.min[0] + 0.1 && e.min[0] < other.max[0] - 0.1 && e.max[1] > other.min[1] + 0.1 && e.min[1] < other.max[1] - 0.1;
      if (xyOverlap && e.min[2] >= other.max[2] - SUPPORT_TOL_MM) {
        const gap = Math.max(0, e.min[2] - other.max[2]);
        if (!bestSupport || gap < bestSupport.gap) {
          bestSupport = { name: `component:${other.id}`, z: other.max[2], gap };
        }
      }
    }
    // Check side-mount contact against vertical CAD wall faces (within ±1.0 mm)
    let sideMountedBy: string | undefined;
    for (const s of solids) {
      const zOverlap = Math.min(e.max[2], s.max[2]) - Math.max(e.min[2], s.min[2]);
      if (zOverlap <= 1.0) continue;
      const xTouch = (Math.abs(e.min[0] - s.max[0]) <= SUPPORT_TOL_MM || Math.abs(e.max[0] - s.min[0]) <= SUPPORT_TOL_MM) && e.max[1] > s.min[1] && e.min[1] < s.max[1];
      const yTouch = (Math.abs(e.min[1] - s.max[1]) <= SUPPORT_TOL_MM || Math.abs(e.max[1] - s.min[1]) <= SUPPORT_TOL_MM) && e.max[0] > s.min[0] && e.min[0] < s.max[0];
      if (xTouch || yTouch) {
        sideMountedBy = s.name;
        break;
      }
    }

    if (sideMountedBy) {
      supports[e.id] = {
        componentId: e.id,
        supported: true,
        supportedBy: sideMountedBy,
        supportZMm: r1(e.min[2]),
        gapMm: 0,
        sideMounted: true,
      };
    } else if (bestSupport && bestSupport.gap <= SUPPORT_TOL_MM) {
      supports[e.id] = {
        componentId: e.id,
        supported: true,
        supportedBy: bestSupport.name,
        supportZMm: r1(bestSupport.z),
        gapMm: r1(bestSupport.gap),
      };
    } else if (hasCollisionSet.size > 0) {
      // Already flagged as a collision error; record colliding solid as reference
      supports[e.id] = {
        componentId: e.id,
        supported: false,
        supportedBy: undefined,
        supportZMm: bestSupport ? r1(bestSupport.z) : 0,
        gapMm: bestSupport ? r1(bestSupport.gap) : r1(e.min[2]),
      };
    } else {
      const nearestZ = bestSupport ? bestSupport.z : 0;
      const gap = bestSupport ? bestSupport.gap : e.min[2];
      supports[e.id] = {
        componentId: e.id,
        supported: false,
        supportedBy: bestSupport?.name,
        supportZMm: r1(nearestZ),
        gapMm: r1(gap),
      };
    }
  }

  return { models, solids, cutouts, collisions, supports, clearanceWarnings };
}

export function verifyMechanical(snapshot: AgentProjectSnapshot, catalog: Catalog): VerifierResult {
  const started = now();
  const errors: string[] = [];
  const warnings: string[] = [];
  const doc = snapshot.doc;
  const entries: (ObbEntry & { rotDeg: Vec3 })[] = Object.entries(doc.components).map(([id, c]) => {
    const part = catalog.get(c.partId);
    const b = computeComponentWorldBounds(c as any, part);
    return { id, name: part?.name ?? c.partId, partId: c.partId, center: b.center, half: b.half, axes: b.axes, min: b.min, max: b.max, rotDeg: b.rotDeg };
  });

  // 1. Component-to-component rotated OBB overlaps
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      const pen = obbOverlap(a, b);
      if (pen !== null) {
        errors.push(
          `Overlap: ${a.name} (${a.id}, rot=[${a.rotDeg.join(',')}], x[${r1(a.min[0])}..${r1(a.max[0])}] y[${r1(a.min[1])}..${r1(a.max[1])}] z[${r1(a.min[2])}..${r1(a.max[2])}]) intersects ${b.name} (${b.id}, rot=[${b.rotDeg.join(',')}], x[${r1(b.min[0])}..${r1(b.max[0])}] y[${r1(b.min[1])}..${r1(b.max[1])}] z[${r1(b.min[2])}..${r1(b.max[2])}]) by ${pen.toFixed(1)} mm`,
        );
      }
    }
  }

  // 2. Non-finite coordinates & below build plane
  for (const e of entries) {
    if (!e.min.every(Number.isFinite) || !e.max.every(Number.isFinite)) errors.push(`Component ${e.id} has non-finite coordinates.`);
    if (e.min[2] < -0.5) warnings.push(`Component ${e.id} is below the build plane (z=${e.min[2].toFixed(1)} mm).`);
  }

  // 3. Component ↔ CAD solid collisions, support/floating checks, and moving-part clearances
  const integration = inspectComponentCadIntegration(snapshot, catalog);
  const cadPlan = ((doc as any).build?.cad ?? []) as Array<{ kind?: string }>;
  const hasCad = cadPlan.length > 0 || integration.solids.length > 0;

  for (const col of integration.collisions) {
    errors.push(
      `CAD collision: ${col.componentName} (${col.componentId}) clips into "${col.solidName}" [${col.modelLabel}] — penetration x=${col.penetrationMm[0]}mm, y=${col.penetrationMm[1]}mm, z=${col.penetrationMm[2]}mm. Fix: ${col.fixHint}.`,
    );
  }

  for (const e of entries) {
    const sup = integration.supports[e.id];
    if (!sup || sup.supported) continue;
    // Only skip if already reported as colliding directly with a CAD solid
    const alreadyColliding = integration.collisions.some((c) => c.componentId === e.id);
    if (alreadyColliding) continue;
    const msg = `Floating component: ${e.name} (${e.id}) is suspended ${sup.gapMm.toFixed(1)} mm above nearest support (Z=${(sup.supportZMm ?? 0).toFixed(1)} mm${sup.supportedBy ? `, "${sup.supportedBy}"` : ''}). Lower Z by -${sup.gapMm.toFixed(1)} mm or add a CAD mount/standoff.`;
    if (hasCad) errors.push(msg);
    else warnings.push(msg);
  }

  for (const cw of integration.clearanceWarnings) {
    warnings.push(cw.message);
  }

  const pass = errors.length === 0;
  return {
    id: 'mechanical',
    label: 'Mechanical & Collision',
    pass,
    summary: pass
      ? `${entries.length} components · no overlaps${integration.solids.length ? ` · ${integration.solids.length} CAD solid(s) checked` : ''}`
      : `${errors.length} collision/mechanical error(s)`,
    errors,
    warnings,
    data: {
      components: entries.length,
      overlaps: errors.length,
      cadCollisions: integration.collisions,
      supports: integration.supports,
      clearanceWarnings: integration.clearanceWarnings,
      bounds: entries.map((e) => ({
        id: e.id,
        rotDeg: e.rotDeg,
        min: e.min.map(r1),
        max: e.max.map(r1),
      })),
    },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export function verifyCadPrintability(
  snapshot: AgentProjectSnapshot,
  catalog: Catalog,
  opts: { kind?: 'plate' | 'enclosure' | 'standoffs' | 'bracket-motor' | 'bracket-servo' | 'bracket-ultrasonic' | 'custom'; buildVolumeMm?: Vec3 } = {},
): VerifierResult {
  const started = now();
  const errors: string[] = [];
  const warnings: string[] = [];
  const doc = snapshot.doc;
  const buildVol = opts.buildVolumeMm ?? DEFAULT_BUILD_VOLUME_MM;
  const cadPlan = (doc as any).build?.cad as Array<{ kind?: string; options?: Record<string, any> }> | undefined;
  const targets: Array<{ kind: string; options: Record<string, any>; label: string }> = [];

  if (opts.kind) {
    const plan = cadPlan?.find((c) => (c.kind ?? 'plate') === opts.kind);
    targets.push({ kind: opts.kind, options: plan?.options ?? {}, label: opts.kind });
  } else if (cadPlan && cadPlan.length > 0) {
    const seen = new Set<string>();
    for (const c of cadPlan) {
      const kind = c.kind ?? 'plate';
      const customName = kind === 'custom' ? String(c.options?.name ?? c.options?.custom?.name ?? 'custom') : '';
      const key = customName ? `${kind}:${customName}` : kind;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ kind, options: c.options ?? {}, label: customName ? `custom:${customName}` : kind });
    }
  } else if (Object.keys(doc.components ?? {}).length === 0) {
    return {
      id: 'cad',
      label: 'CAD Printability',
      pass: true,
      summary: 'No CAD models defined yet',
      errors: [],
      warnings: [],
      data: { parts: [], printReady: true },
      durationMs: Math.round((now() - started) * 10) / 10,
    };
  } else {
    targets.push({ kind: 'plate', options: {}, label: 'plate' });
  }

  const details: any[] = [];
  const cachedSolids = (snapshot.cadSolids ?? []) as Array<any>;

  for (const target of targets) {
    const { kind, label } = target;
    const waiveThinWall = Boolean(target.options?.waiveThinWall ?? target.options?.custom?.waiveThinWall);
    const customName = kind === 'custom' ? String(target.options?.name ?? target.options?.custom?.name ?? 'custom') : '';

    // 1. Primitive-level unjoined gap / floating sub-solid check for custom CAD models
    const preMultiPart = Boolean(
      target.options?.multiPart ??
        target.options?.custom?.multiPart ??
        (kind === 'enclosure' || kind === 'standoffs'),
    );
    if (kind === 'custom' && target.options?.custom) {
      const gapErrors = checkCustomPrimitiveConnectivity({ ...target.options.custom, multiPart: preMultiPart }, label);
      errors.push(...gapErrors);
    }

    // 2. Always regenerate via manifold engine so stale cache never masks invalid CAD or outdated metrics.
    const cached = cachedSolids.find(
      (s) => s?.kind === kind && (kind !== 'custom' || (s?.options?.name ?? s?.options?.custom?.name ?? s?.name) === customName),
    );

    let res: any = null;
    try {
      res = generateCad(doc, catalog, kind as any, { ...target.options });
    } catch (e) {
      errors.push(`CAD ${label} failed: ${(e as Error).message}`);
      continue;
    }

    if (res && !res.ok) {
      errors.push(`CAD ${label}: ${res.error ?? 'generation failed'}`);
      continue;
    }

    const dfm = res?.dfm ?? cached?.dfm ?? {};
    const printability = res?.printability ?? cached?.printability ?? {};
    const isMultiPart = Boolean(
      target.options?.multiPart ??
        target.options?.custom?.multiPart ??
        res?.dfm?.multiPart ??
        cached?.dfm?.multiPart ??
        (kind === 'enclosure' || kind === 'standoffs'),
    );

    const stlBase64: string | undefined = res?.stlBase64 ?? cached?.stlBase64;
    const stlReport = stlBase64
      ? (() => {
          try {
            return analyzeStlDfm(stlBase64, {
              buildVolumeMm: buildVol,
              minWallMm: MIN_WALL_MM,
              allowMultiPart: isMultiPart,
              primitives: kind === 'custom' ? target.options?.custom?.primitives : undefined,
            });
          } catch {
            return null;
          }
        })()
      : null;
    const stlMetrics = stlReport?.metrics;

    const watertight = stlMetrics?.watertight ?? dfm.watertight ?? printability.watertight ?? false;
    const nonManifoldEdges = stlMetrics?.nonManifoldEdges ?? dfm.nonManifoldEdges ?? 0;
    const openEdges = stlMetrics?.boundaryEdges ?? dfm.boundaryEdges ?? 0;
    const degenerate = stlMetrics?.degenerateTriangles ?? 0;
    const volumeMm3 = typeof stlMetrics?.volumeMm3 === 'number' ? stlMetrics.volumeMm3 : typeof dfm.volumeMm3 === 'number' ? dfm.volumeMm3 : 0;
    const shells = typeof stlMetrics?.shellCount === 'number' ? stlMetrics.shellCount : typeof dfm.bodies === 'number' ? dfm.bodies : typeof dfm.shells === 'number' ? dfm.shells : 1;
    const minWallMm = typeof stlMetrics?.minWallMm === 'number' ? stlMetrics.minWallMm : typeof dfm.minWallMm === 'number' ? dfm.minWallMm : typeof printability.minWallMm === 'number' ? printability.minWallMm : undefined;
    const bboxMm: Vec3 = stlMetrics?.bboxMm ?? (Array.isArray(dfm.bboxMm) && dfm.bboxMm.length === 3 ? (dfm.bboxMm as Vec3) : [0, 0, 0]);
    const overhangPct = typeof stlMetrics?.overhangAreaPct === 'number' ? stlMetrics.overhangAreaPct : typeof dfm.overhangAreaPct === 'number' ? dfm.overhangAreaPct : 0;
    const flatBase = stlMetrics?.flatBase ?? dfm.flatBase ?? printability.flatBase;
    const bedContactMm2 = stlMetrics?.bedContactAreaMm2 ?? dfm.bedContactMm2;

    if (!watertight || openEdges > 0 || nonManifoldEdges > 0) {
      errors.push(
        `CAD ${label} is not watertight/manifold (openEdges=${openEdges}, nonManifoldEdges=${nonManifoldEdges}). Fix overlapping or open faces before printing.`,
      );
    }
    if (volumeMm3 < 0) {
      errors.push(`CAD ${label} has inverted normals (negative volume ${r1(volumeMm3)} mm³). Flip face winding outward.`);
    } else if (stlMetrics && (stlMetrics.triangles === 0 || Math.abs(volumeMm3) < 1e-3)) {
      errors.push(`CAD ${label} is degenerate / zero-volume (${stlMetrics.triangles} triangles, ${volumeMm3.toFixed(3)} mm³).`);
    }
    if (degenerate > 0) {
      warnings.push(`CAD ${label} contains ${degenerate} degenerate zero-area triangle(s).`);
    }
    if (shells > 1 && !isMultiPart) {
      errors.push(
        `CAD ${label} has ${shells} disconnected floating island(s) (shells). Join all sub-solids into one watertight body or mark multiPart: true.`,
      );
    }
    if (minWallMm !== undefined && minWallMm < MIN_WALL_MM && !waiveThinWall) {
      errors.push(
        `CAD ${label} wall thickness ${r1(minWallMm)} mm is below minimum printable ${MIN_WALL_MM} mm. Thicken walls to >= ${MIN_WALL_MM} mm (recommended 2.0+ mm).`,
      );
    } else if (minWallMm !== undefined && minWallMm < 2.0 && !waiveThinWall) {
      warnings.push(`CAD ${label} wall thickness ${r1(minWallMm)} mm < 2.0 mm recommended.`);
    }
    if (bboxMm[0] > buildVol[0] || bboxMm[1] > buildVol[1] || bboxMm[2] > buildVol[2]) {
      errors.push(
        `CAD ${label} exceeds printer build volume (${r1(bboxMm[0])}×${r1(bboxMm[1])}×${r1(bboxMm[2])} mm > ${buildVol[0]}×${buildVol[1]}×${buildVol[2]} mm). Scale down or split into printable parts.`,
      );
    }
    if (overhangPct > OVERHANG_FAIL_PCT) {
      errors.push(
        `CAD ${label} has severe unsupported overhangs (${r1(overhangPct)}% > ${OVERHANG_FAIL_PCT}% surface area steeper than 45°). Fix: add chamfer/fillet, rotate orientation, split part, or add gusset/support.`,
      );
    } else if (overhangPct > OVERHANG_WARN_PCT) {
      warnings.push(
        `CAD ${label} has unsupported overhangs (${r1(overhangPct)}% surface area > 45°). Fix: add chamfer/fillet, rotate orientation, split part, or add gusset/support.`,
      );
    }
    if (printability.fitToleranceMm !== undefined && printability.fitToleranceMm < 0.2) {
      warnings.push(`CAD ${label} fit tolerance ${printability.fitToleranceMm} mm is tight.`);
    }
    if (flatBase === false || (bedContactMm2 !== undefined && bedContactMm2 < 1.0 && (stlMetrics?.triangles ?? 0) > 0)) {
      warnings.push(`CAD ${label} bottom is not flat on the build plate (bed contact ${r1(bedContactMm2 ?? 0)} mm²).`);
    }
    for (const d of res?.diagnostics ?? []) {
      if (d.severity === 'error') errors.push(`CAD ${label}: ${d.message}`);
      else if (d.severity === 'warning') warnings.push(`CAD ${label}: ${d.message}`);
    }

    details.push({
      kind,
      name: customName || undefined,
      printReady: watertight && (shells <= 1 || isMultiPart) && (minWallMm === undefined || minWallMm >= MIN_WALL_MM || waiveThinWall) && volumeMm3 > 0,
      dfm: {
        ...dfm,
        watertight,
        shells,
        overhangAreaPct: r1(overhangPct),
        minWallMm,
        bboxMm: bboxMm.map(r1),
        volumeMm3: r1(volumeMm3),
        openEdges,
        nonManifoldEdges,
      },
      printability,
    });
  }

  const pass = errors.length === 0;
  return {
    id: 'cad',
    label: 'CAD Printability',
    pass,
    summary: pass ? `${targets.map((t) => t.label).join(', ')} watertight · print-ready` : errors[0],
    errors,
    warnings,
    data: { parts: details, printReady: pass },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export function verifyElectricalErc(snapshot: AgentProjectSnapshot, catalog: Catalog): VerifierResult {
  const started = now();
  const report = verifyProject(snapshot.doc, catalog);
  const errors = report.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
  const warnings = report.diagnostics.filter((d) => d.severity === 'warning').map((d) => `${d.code}: ${d.message}`);
  return {
    id: 'erc',
    label: 'Electrical ERC',
    pass: report.errors === 0,
    summary: report.errors === 0 ? `0 errors · ${report.warnings} warning(s)` : `${report.errors} ERC error(s)`,
    errors,
    warnings,
    data: { diagnostics: report.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export async function verifyFirmwareCompile(snapshot: AgentProjectSnapshot, catalog: Catalog): Promise<VerifierResult> {
  const started = now();
  const doc = snapshot.doc;
  const fw = doc.firmware as any;
  const activeBoard = fw.activeBoardId ?? Object.keys(doc.components).find((id) => catalog.get(doc.components[id].partId)?.electrical.boardRules);
  const errors: string[] = [];
  const warnings: string[] = [];
  // Pin drift check: header defines vs canonical nets
  try {
    const headerPath = Object.keys(fw.files ?? {}).find((p: string) => p.endsWith('/include/breadbox_pins.h'));
    if (headerPath) {
      const content: string = fw.files[headerPath];
      const headerDefines = new Map<string, string>();
      for (const line of content.split('\n')) {
        const m = line.match(/^\s*#define\s+(PIN_[A-Z0-9_]+)\s+([A-Za-z0-9_]+)/);
        if (m && m[1] !== 'PIN_LED_BUILTIN') headerDefines.set(m[1], m[2]);
      }
      if (headerDefines.size > 0) {
        const boardPart = activeBoard ? catalog.get(doc.components[activeBoard]?.partId) : undefined;
        const boardPinIds = new Set(boardPart?.electrical.pins.map((p) => p.id) ?? []);
        for (const net of Object.values(doc.nets)) {
          const boardConn = net.connections.find((c) => c.componentId === activeBoard && boardPinIds.has(c.pinId));
          if (!boardConn) continue;
          const m = boardConn.pinId.match(/^D(\d+)$/) ?? boardConn.pinId.match(/^GPIO(\d+)$/) ?? boardConn.pinId.match(/^GP(\d+)$/);
          if (!m) continue;
          const expectedVal = m[1];
          const other = net.connections.find((c) => c.componentId !== activeBoard);
          if (!other) continue;
          const part = catalog.get(doc.components[other.componentId]?.partId);
          if (!part) continue;
          const short = part.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
          for (const [name, val] of headerDefines) {
            if (name.includes(other.pinId.replace(/[^A-Z0-9]/gi, '_').toUpperCase()) && name.startsWith('PIN_') && name.includes(short.slice(0, 4))) {
              if (val !== expectedVal && /^\d+$/.test(val) && /^\d+$/.test(expectedVal)) {
                errors.push(`Pin drift: ${name}=${val} in code but wiring connects ${boardConn.pinId} (${expectedVal})`);
              }
            }
          }
        }
      }
    }
  } catch {
    /* non-fatal */
  }
  const compiled = await compileFirmware({
    board: doc.firmware.board,
    files: doc.firmware.files,
    entry: doc.firmware.entry,
    libraries: doc.firmware.libraries,
    boardInstanceId: activeBoard,
    language: (fw.language as any) ?? ((doc.firmware.framework as any) === 'micropython' || (doc.firmware.framework as any) === 'circuitpython' ? 'python' : 'cpp'),
    framework: doc.firmware.framework,
    vfs: !!fw.vfs || Object.keys(doc.firmware.files ?? {}).some((k) => k.includes('/')),
  });
  for (const d of compiled.diagnostics ?? []) {
    if (d.severity === 'error') errors.push(`${d.code}: ${d.message}`);
    else if (d.severity === 'warning') warnings.push(d.message);
  }
  if (!compiled.success && errors.length === 0) errors.push('Firmware compilation failed.');
  return {
    id: 'compile',
    label: 'Firmware Compile',
    pass: compiled.success && errors.length === 0,
    summary: compiled.success ? `compiled · ${compiled.sizeBytes ?? 0} B${compiled.memory ? ` · ${compiled.memory.flashPct}% flash` : ''}` : errors[0] ?? 'compile failed',
    errors,
    warnings,
    data: { sizeBytes: compiled.sizeBytes, memory: compiled.memory, artifactFormat: compiled.artifactFormat, diagnostics: compiled.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

type SmokeEnvKey = 'light' | 'temperatureC' | 'humidity' | 'rain' | 'waterLevel' | 'pressureHpa' | 'distanceM';

const clamp01Smoke = (v: number): number => Math.max(0, Math.min(1, v));

function smokeSensorMatchesEnvKey(key: SmokeEnvKey, partId: string, behavioralKind: string, sensorParam: string, label: string): boolean {
  const hay = `${partId} ${behavioralKind} ${sensorParam} ${label}`.toLowerCase();
  switch (key) {
    case 'light':
      return sensorParam === 'ldr' || hay.includes('ldr') || hay.includes('bh1750') || hay.includes('photoresistor') || hay.includes('light');
    case 'temperatureC':
      return hay.includes('lm35') || hay.includes('dht11') || hay.includes('dht22') || hay.includes('dht') || hay.includes('bmp280') || hay.includes('bme280') || hay.includes('ds18b20') || hay.includes('temperature') || /\btemp\b/.test(hay);
    case 'humidity':
      return hay.includes('dht11') || hay.includes('dht22') || hay.includes('dht') || hay.includes('bme280') || hay.includes('humidity');
    case 'rain':
      return hay.includes('rain') || hay.includes('water-level') || hay.includes('water_level') || hay.includes('water level');
    case 'waterLevel':
      return sensorParam === 'soil_moisture' || hay.includes('soil') || hay.includes('water-level') || hay.includes('water_level') || hay.includes('water level');
    case 'pressureHpa':
      return hay.includes('bmp280') || hay.includes('bme280') || hay.includes('pressure') || hay.includes('barometer');
    case 'distanceM':
      return behavioralKind === 'hc_sr04' || hay.includes('hc-sr04') || hay.includes('hc_sr04') || hay.includes('ultrasonic') || hay.includes('vl53l0x') || hay.includes('tof') || hay.includes('distance');
  }
}

function smokeEnvNormalized(key: SmokeEnvKey, value: number): number {
  switch (key) {
    case 'light':
      return value > 1 ? clamp01Smoke(value / 1000) : clamp01Smoke(value);
    case 'rain':
    case 'waterLevel':
      return clamp01Smoke(value);
    case 'humidity':
      return value > 1 ? clamp01Smoke(value / 100) : clamp01Smoke(value);
    case 'temperatureC':
      return clamp01Smoke((value + 40) / 125);
    case 'pressureHpa':
      return clamp01Smoke((value - 300) / 800);
    case 'distanceM':
      return clamp01Smoke(value / 4);
  }
}

/** Apply `doc.build.arena.environment` defaults consistently with `run_simulation`. */
export function applyArenaEnvironmentDefaults(doc: any, catalog: Catalog, sim: AvrSimulator, arenaEnv: Record<string, any> | undefined): void {
  if (!arenaEnv || typeof arenaEnv !== 'object') return;
  const applyKey = (key: SmokeEnvKey, value: number) => {
    const simAny = sim as any;
    if (typeof simAny.setSensorPhysical === 'function') {
      try {
        simAny.setSensorPhysical(key === 'light' && value > 1 ? 'lux' : key, value);
      } catch {
        /* ignore signature mismatch */
      }
    }
    for (const [cid, comp] of Object.entries<any>(doc.components ?? {})) {
      const part = catalog.get(comp.partId);
      const kind = String(part?.behavioral?.kind ?? '');
      const sensorParam = String(part?.behavioral?.params?.sensor ?? '');
      const label = String(comp.label ?? '');
      if (!smokeSensorMatchesEnvKey(key, comp.partId, kind, sensorParam, label)) continue;
      const partId = String(comp.partId ?? '').toLowerCase();
      if (typeof simAny.setSensorPhysical === 'function') {
        const cidVal =
          key === 'light'
            ? partId.includes('bh1750')
              ? value <= 1 ? value * 65535 : value
              : value > 1 ? clamp01Smoke(value / 1000) : clamp01Smoke(value)
            : value;
        simAny.setSensorPhysical(cid, cidVal);
      }
      if (kind === 'hc_sr04' || partId.includes('hc-sr04')) {
        const cm = key === 'distanceM' ? value * 100 : value > 4 ? value : value * 100;
        sim.setDistanceCm(cid, Math.max(2, Math.min(400, cm)));
        continue;
      }
      if (key === 'temperatureC' && partId.includes('lm35')) {
        const volts = Math.max(0, Math.min(5, value * 0.01));
        for (const pin of ['OUT', 'AO', 'S', 'SIG', 'VOUT']) {
          if (sim.setAnalogInput(cid, pin, volts)) break;
        }
        continue;
      }
      sim.setEnvironmentValue(cid, smokeEnvNormalized(key, value));
    }
  };
  if (typeof arenaEnv.light === 'number') applyKey('light', arenaEnv.light);
  if (typeof arenaEnv.temperatureC === 'number') applyKey('temperatureC', arenaEnv.temperatureC);
  if (typeof arenaEnv.humidity === 'number') applyKey('humidity', arenaEnv.humidity);
  if (typeof arenaEnv.pressureHpa === 'number') applyKey('pressureHpa', arenaEnv.pressureHpa);
  if (typeof arenaEnv.distanceM === 'number') applyKey('distanceM', arenaEnv.distanceM);
  if (arenaEnv.water && typeof arenaEnv.water === 'object') {
    if (typeof arenaEnv.water.rain === 'number') applyKey('rain', arenaEnv.water.rain);
    if (arenaEnv.water.enabled && typeof arenaEnv.water.levelM === 'number') applyKey('waterLevel', clamp01Smoke(arenaEnv.water.levelM));
  }
}

export async function verifySimSmokeTest(snapshot: AgentProjectSnapshot, catalog: Catalog, opts: { durationMs?: number } = {}): Promise<VerifierResult> {
  const started = now();
  const doc = snapshot.doc;
  const fw = doc.firmware as any;
  const boardId = doc.firmware.board;
  const isAvr = ['arduino-uno-r3', 'arduino-nano-v3', 'arduino-mega-2560'].includes(boardId);
  if (!isAvr) {
    return {
      id: 'sim',
      label: 'Simulation Smoke Test',
      pass: true,
      skipped: true,
      summary: `${boardId} not AVR-emulated — sim skipped, not verified`,
      errors: [],
      warnings: [`Simulation for ${boardId} was skipped and NOT verified.`],
      data: { skipped: true, verified: false, boardId },
      durationMs: Math.round((now() - started) * 10) / 10,
    };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  try {
    const activeBoard = fw.activeBoardId;
    const compiled = await compileFirmware({
      board: boardId,
      files: doc.firmware.files,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
      boardInstanceId: activeBoard,
      language: 'cpp',
      framework: doc.firmware.framework,
      vfs: !!fw.vfs || Object.keys(doc.firmware.files ?? {}).some((k) => k.includes('/')),
    });
    if (!compiled.success || !compiled.hexBase64) {
      errors.push('Firmware failed to compile for simulation.');
    } else {
      const hex = Buffer.from(compiled.hexBase64, 'base64').toString('utf8');
      const sim = new AvrSimulator(doc, catalog as any, hex);
      const arenaEnv =
        ((snapshot.simConfig?.arena as any)?.environment && typeof (snapshot.simConfig?.arena as any).environment === 'object'
          ? (snapshot.simConfig?.arena as any).environment
          : undefined) ??
        ((doc as any).build?.arena?.environment && typeof (doc as any).build.arena.environment === 'object'
          ? (doc as any).build.arena.environment
          : undefined);
      applyArenaEnvironmentDefaults(doc, catalog, sim, arenaEnv);
      const env = snapshot.simConfig?.environment;
      if (env && typeof env === 'object') {
        for (const [cid, raw] of Object.entries(env as Record<string, unknown>)) {
          if (typeof raw === 'number' && Number.isFinite(raw)) sim.setEnvironmentValue(cid, raw);
        }
      }
      const durationMs = opts.durationMs ?? 3000;
      const sliceMs = 120;
      for (let ran = 0; ran < durationMs; ran += sliceMs) {
        sim.runMs(Math.min(sliceMs, durationMs - ran));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      const st = sim.state();
      const serial = st.serial ?? '';
      const power = (st as any).power;
      if (power?.brownoutCount > 0) errors.push(`Simulation brownout detected (${power.brownoutCount} reset(s), rail ${Number(power.railV ?? 0).toFixed(2)} V).`);
      if (!Number.isFinite(power?.railV ?? 5) || !Number.isFinite(power?.currentA ?? 0)) errors.push('Non-finite power telemetry detected in simulation.');
      const summary = `ran ${durationMs} ms · serial ${serial.length} B${power ? ` · rail ${Number(power.railV).toFixed(2)} V / ${Number(power.currentA).toFixed(2)} A` : ''}`;
      return {
        id: 'sim',
        label: 'Simulation Smoke Test',
        pass: errors.length === 0,
        summary,
        errors,
        warnings,
        data: { timeMs: st.timeMs, serialTail: serial.slice(-300), power, leds: st.leds, motors: st.motors },
        durationMs: Math.round((now() - started) * 10) / 10,
      };
    }
  } catch (e) {
    errors.push(`Simulation failed: ${(e as Error).message}`);
  }
  return {
    id: 'sim',
    label: 'Simulation Smoke Test',
    pass: false,
    summary: errors[0] ?? 'simulation failed',
    errors,
    warnings,
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export async function runVerifiers(
  snapshot: AgentProjectSnapshot,
  catalog: Catalog,
  which: Array<'mechanical' | 'cad' | 'erc' | 'compile' | 'sim'> = ['mechanical', 'cad', 'erc', 'compile', 'sim'],
  opts: { skip?: string[]; simDurationMs?: number } = {},
): Promise<VerifierReport> {
  const active = which.filter((w) => !opts.skip?.includes(w));
  const results: VerifierResult[] = [];
  if (active.includes('mechanical')) results.push(verifyMechanical(snapshot, catalog));
  if (active.includes('cad')) results.push(verifyCadPrintability(snapshot, catalog));
  if (active.includes('erc')) results.push(verifyElectricalErc(snapshot, catalog));
  if (active.includes('compile')) results.push(await verifyFirmwareCompile(snapshot, catalog));
  if (active.includes('sim')) results.push(await verifySimSmokeTest(snapshot, catalog, { durationMs: opts.simDurationMs }));
  const errors = results.flatMap((r) => r.errors.map((e) => `[${r.id}] ${e}`));
  const warnings = results.flatMap((r) => r.warnings.map((w) => `[${r.id}] ${w}`));
  const summary =
    results.length === 0
      ? 'No verifiers requested.'
      : results.map((r) => `${r.id}:${r.skipped ? 'SKIPPED(not verified)' : r.pass ? 'PASS' : 'FAIL'}`).join(' · ');
  return { pass: errors.length === 0, results, errors, warnings, summary };
}
