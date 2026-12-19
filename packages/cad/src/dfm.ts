// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Strict Print-Readiness / DFM Analyzer & Solid-Level Component-vs-CAD Geometry Helpers.
 *
 * All coordinates and dimensions are in millimeters (mm), Z-up, build plate at Z = 0.
 * Zero external runtime dependencies — works directly on binary STLs, raw triangle meshes,
 * and parametric CustomCadSpec primitives.
 */
import type { CadBooleanOperation, CadPrimitive, CadPrimitiveType, CustomCadSpec } from './custom.js';

export type Vec3 = [number, number, number];

export interface RawTriangleMesh {
  verts: number[][];
  tris: [number, number, number][];
}

export interface CadShellInfo {
  id: number;
  triangles: number;
  vertices: number;
  volumeMm3: number;
  signedVolumeMm3: number;
  surfaceAreaMm2: number;
  min: Vec3;
  max: Vec3;
  bboxMm: Vec3;
  zGapToBedMm: number;
  zGapToNearestLowerShellMm: number | null;
  bedContactAreaMm2: number;
  floating: boolean;
}

export interface CadOverhangRegion {
  center: Vec3;
  minZ: number;
  maxZ: number;
  angleDeg: number;
  areaMm2: number;
}

export interface CadSolidBox {
  name: string;
  index: number;
  type: CadPrimitiveType | 'shell';
  operation: CadBooleanOperation;
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
  topZ: number;
  bottomZ: number;
  rotationDeg?: Vec3;
  sizeParams?: number[];
}

export interface CadDfmOptions {
  /** Printer build volume [X, Y, Z] in mm. Default [220, 220, 250]. */
  buildVolumeMm?: Vec3;
  /** Minimum structural wall thickness in mm. Default 1.6. */
  minWallMm?: number;
  /** Maximum overhang angle from vertical in degrees before flagging supports. Default 45. */
  maxOverhangDeg?: number;
  /** Percentage of surface area that can be overhang before warning. Default 5. */
  overhangWarnPct?: number;
  /** Allow more than one disconnected solid shell (e.g. enclosure + lid). Default false. */
  allowMultiPart?: boolean;
  /** Tolerance for build plate contact (minZ ± tol) in mm. Default 0.3. */
  bedContactToleranceMm?: number;
  /** Max rays cast for wall thickness estimation. Default 400. */
  wallSampleRays?: number;
  /** Optional explicit spec minimum wall thickness (e.g. from parametric wallMm). */
  specMinWallMm?: number;
  /** Optional parametric primitives to inspect for thin features / solid boxes. */
  primitives?: CadPrimitive[];
  /** Disable wall-thickness raycasting (for huge meshes when already validated). */
  skipWallRaycast?: boolean;
}

export interface CadDfmMetrics {
  watertight: boolean;
  isVolume: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  inconsistentWindingEdges: number;
  invertedNormals: boolean;
  shellCount: number;
  floatingShells: number;
  triangles: number;
  vertices: number;
  volumeMm3: number;
  surfaceAreaMm2: number;
  bboxMm: Vec3;
  boundsMin: Vec3;
  boundsMax: Vec3;
  minZ: number;
  flatBase: boolean;
  bedContactAreaMm2: number;
  stabilityRatio: number;
  overhangAreaMm2: number;
  overhangAreaPct: number;
  maxOverhangAngleDeg: number;
  needsSupports: boolean;
  worstOverhangRegion: CadOverhangRegion | null;
  minWallMm: number;
  measuredMinWallMm: number | null;
  buildVolumeMm: Vec3;
  fitsBuildVolume: boolean;
}

export interface CadDfmReport {
  printReady: boolean;
  score: number;
  errors: string[];
  warnings: string[];
  metrics: CadDfmMetrics;
  shells: CadShellInfo[];
  solidBoxes?: CadSolidBox[];
}

export interface ComponentAabbInput {
  id?: string;
  name?: string;
  min: Vec3;
  max: Vec3;
}

export interface CadGeometryInput {
  stlBase64?: string;
  stl?: Buffer | Uint8Array;
  mesh?: RawTriangleMesh;
  primitives?: CadPrimitive[];
  custom?: CustomCadSpec;
  solidBoxes?: CadSolidBox[];
}

export interface CadCollisionFix {
  axis: 'x' | 'y' | 'z';
  deltaMm: number;
  description: string;
}

export interface CadCollisionDetail {
  solidName: string;
  solidIndex: number;
  solidMin: Vec3;
  solidMax: Vec3;
  penetrationMm: number;
  overlapMm: Vec3;
  suggestedFix: CadCollisionFix;
}

export interface ComponentCadCheckOptions {
  /** Penetration depth (mm) above which solid overlap is a collision (not flush contact). Default 0.5. */
  penetrationToleranceMm?: number;
  /** Vertical/side gap tolerance (mm) for considering a component supported. Default 1.0. */
  supportToleranceMm?: number;
  /** Treat Z <= supportToleranceMm as resting on the build plate / floor. Default true. */
  allowBedSupport?: boolean;
  /** Check wall-face proximity for side-mounted components. Default true. */
  allowWallMount?: boolean;
}

export interface ComponentCadCheckResult {
  componentId?: string;
  componentName?: string;
  collides: boolean;
  maxPenetrationMm: number;
  penetrationByAxisMm: Vec3;
  collisions: CadCollisionDetail[];
  supported: boolean;
  supportType: 'bed' | 'solid_top' | 'wall_mount' | 'none';
  supportZMm: number | null;
  supportSolidName: string | null;
  gapMm: number;
  nearestWallClearanceMm: number | null;
  nearestSolidName: string | null;
}

export interface CadSolidsAnalysis {
  solids: CadSolidBox[];
  cutouts: CadSolidBox[];
  boundsMin: Vec3;
  boundsMax: Vec3;
  bboxMm: Vec3;
}

export const DEFAULT_BUILD_VOLUME_MM: Vec3 = [220, 220, 250];
export const DEFAULT_MIN_WALL_MM = 1.6;
export const DEFAULT_MAX_OVERHANG_DEG = 45;
export const DEFAULT_BED_CONTACT_TOLERANCE_MM = 0.3;

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

// ── Binary STL Parser ────────────────────────────────────────────────────────

/**
 * Parse a binary STL (Buffer, Uint8Array, or base64 string) into a vertex-welded RawTriangleMesh.
 * Quantizes vertex coordinates to 1e-4 mm so shared edges across STL triangles are merged accurately.
 */
export function parseBinaryStl(input: Buffer | Uint8Array | string, weldToleranceMm = 1e-4): RawTriangleMesh {
  const buf =
    typeof input === 'string'
      ? Buffer.from(input, 'base64')
      : Buffer.isBuffer(input)
        ? input
        : Buffer.from(input.buffer, input.byteOffset, input.byteLength);

  if (buf.length < 84) {
    throw new Error(`Invalid binary STL: buffer too short (${buf.length} bytes).`);
  }
  const triCount = buf.readUInt32LE(80);
  const expectedBytes = 84 + triCount * 50;
  if (buf.length < expectedBytes) {
    throw new Error(`Invalid binary STL: expected ${expectedBytes} bytes for ${triCount} triangles, got ${buf.length}.`);
  }

  const invTol = 1 / Math.max(1e-7, weldToleranceMm);
  const vertMap = new Map<string, number>();
  const verts: number[][] = [];
  const tris: [number, number, number][] = [];

  const getVert = (x: number, y: number, z: number): number => {
    const qx = Math.round(x * invTol);
    const qy = Math.round(y * invTol);
    const qz = Math.round(z * invTol);
    const key = `${qx},${qy},${qz}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = verts.length;
    verts.push([x, y, z]);
    vertMap.set(key, idx);
    return idx;
  };

  let off = 84;
  for (let i = 0; i < triCount; i++) {
    off += 12; // skip stored facet normal; compute from vertex winding
    const a = getVert(buf.readFloatLE(off), buf.readFloatLE(off + 4), buf.readFloatLE(off + 8));
    off += 12;
    const b = getVert(buf.readFloatLE(off), buf.readFloatLE(off + 4), buf.readFloatLE(off + 8));
    off += 12;
    const c = getVert(buf.readFloatLE(off), buf.readFloatLE(off + 4), buf.readFloatLE(off + 8));
    off += 12;
    off += 2; // attribute byte count
    tris.push([a, b, c]);
  }

  return { verts, tris };
}

// ── Primitive → World-Space Solid Box Conversion ─────────────────────────────

/**
 * Rotate a point by Euler angles in degrees using extrinsic XYZ order (`Rz * Ry * Rx`:
 * global X, then global Y, then global Z; equivalently intrinsic z-y'-x").
 * Matches `manifold-3d` `.rotate([rx, ry, rz])` in degrees.
 */
function rotatePointXYZ(p: Vec3, rotDeg: Vec3): Vec3 {
  let [x, y, z] = p;
  const rx = (rotDeg[0] * Math.PI) / 180;
  const ry = (rotDeg[1] * Math.PI) / 180;
  const rz = (rotDeg[2] * Math.PI) / 180;
  if (rx !== 0) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    [y, z] = [y * c - z * s, y * s + z * c];
  }
  if (ry !== 0) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    [x, z] = [x * c + z * s, -x * s + z * c];
  }
  if (rz !== 0) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    [x, y] = [x * c - y * s, x * s + y * c];
  }
  return [x, y, z];
}

/** Inverse of `rotatePointXYZ` (`Rx^-1 * Ry^-1 * Rz^-1`). */
function inverseRotatePointXYZ(p: Vec3, rotDeg: Vec3): Vec3 {
  let [x, y, z] = p;
  const rx = -(rotDeg[0] * Math.PI) / 180;
  const ry = -(rotDeg[1] * Math.PI) / 180;
  const rz = -(rotDeg[2] * Math.PI) / 180;
  if (rz !== 0) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    [x, y] = [x * c - y * s, x * s + y * c];
  }
  if (ry !== 0) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    [x, z] = [x * c + z * s, -x * s + z * c];
  }
  if (rx !== 0) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    [y, z] = [y * c - z * s, y * s + z * c];
  }
  return [x, y, z];
}

function primitiveLocalHalfExtents(p: CadPrimitive): Vec3 {
  switch (p.type) {
    case 'box':
      return [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
    case 'cylinder':
    case 'cone':
      return [p.size[0], p.size[0], p.size[1] / 2];
    case 'sphere':
      return [p.size[0], p.size[0], p.size[0]];
    case 'torus':
      return [p.size[0] + p.size[1], p.size[0] + p.size[1], p.size[1]];
  }
}

export function primitiveToSolidBox(p: CadPrimitive, index: number): CadSolidBox {
  const pos: Vec3 = p.position ?? [0, 0, 0];
  const rotDeg: Vec3 = p.rotationDeg ?? [0, 0, 0];
  const op: CadBooleanOperation = p.operation ?? 'add';
  const [hx, hy, hz] = primitiveLocalHalfExtents(p);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  if (rotDeg[0] === 0 && rotDeg[1] === 0 && rotDeg[2] === 0) {
    minX = pos[0] - hx;
    maxX = pos[0] + hx;
    minY = pos[1] - hy;
    maxY = pos[1] + hy;
    minZ = pos[2] - hz;
    maxZ = pos[2] + hz;
  } else {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const r = rotatePointXYZ([sx * hx, sy * hy, sz * hz], rotDeg);
          const wx = pos[0] + r[0];
          const wy = pos[1] + r[1];
          const wz = pos[2] + r[2];
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz;
          if (wz > maxZ) maxZ = wz;
        }
      }
    }
  }

  const rawName = (p as { name?: unknown }).name;
  const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : `${p.type}-${index + 1}`;
  const min: Vec3 = [r3(minX), r3(minY), r3(minZ)];
  const max: Vec3 = [r3(maxX), r3(maxY), r3(maxZ)];
  const size: Vec3 = [r3(maxX - minX), r3(maxY - minY), r3(maxZ - minZ)];
  const center: Vec3 = [r3((minX + maxX) / 2), r3((minY + maxY) / 2), r3((minZ + maxZ) / 2)];
  return {
    name,
    index,
    type: p.type,
    operation: op,
    min,
    max,
    size,
    center,
    topZ: max[2],
    bottomZ: min[2],
    rotationDeg: [rotDeg[0], rotDeg[1], rotDeg[2]],
    sizeParams: [...p.size],
  };
}

/**
 * Extract solid boxes and cutouts from parametric CAD primitives or a triangle mesh.
 */
export function analyzeCadSolids(input: CadGeometryInput): CadSolidsAnalysis {
  const solids: CadSolidBox[] = [];
  const cutouts: CadSolidBox[] = [];

  const primitives = input.primitives ?? input.custom?.primitives;
  if (input.solidBoxes && input.solidBoxes.length > 0) {
    for (const sb of input.solidBoxes) {
      if (sb.operation === 'subtract') cutouts.push(sb);
      else solids.push(sb);
    }
  } else if (primitives && primitives.length > 0) {
    for (let i = 0; i < primitives.length; i++) {
      const sb = primitiveToSolidBox(primitives[i], i);
      if (sb.operation === 'subtract') cutouts.push(sb);
      else if (sb.operation === 'add') solids.push(sb);
      // intersect trims the existing solid; keep it out of additive solid list
    }
  } else {
    const mesh = resolveMesh(input);
    if (mesh) {
      const shells = computeShells(mesh, DEFAULT_BED_CONTACT_TOLERANCE_MM);
      for (const sh of shells) {
        solids.push({
          name: `shell-${sh.id + 1}`,
          index: sh.id,
          type: 'shell',
          operation: 'add',
          min: sh.min,
          max: sh.max,
          size: sh.bboxMm,
          center: [r3((sh.min[0] + sh.max[0]) / 2), r3((sh.min[1] + sh.max[1]) / 2), r3((sh.min[2] + sh.max[2]) / 2)],
          topZ: sh.max[2],
          bottomZ: sh.min[2],
        });
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const s of solids) {
    minX = Math.min(minX, s.min[0]);
    minY = Math.min(minY, s.min[1]);
    minZ = Math.min(minZ, s.min[2]);
    maxX = Math.max(maxX, s.max[0]);
    maxY = Math.max(maxY, s.max[1]);
    maxZ = Math.max(maxZ, s.max[2]);
  }
  if (!Number.isFinite(minX)) {
    return { solids, cutouts, boundsMin: [0, 0, 0], boundsMax: [0, 0, 0], bboxMm: [0, 0, 0] };
  }
  return {
    solids,
    cutouts,
    boundsMin: [r3(minX), r3(minY), r3(minZ)],
    boundsMax: [r3(maxX), r3(maxY), r3(maxZ)],
    bboxMm: [r2(maxX - minX), r2(maxY - minY), r2(maxZ - minZ)],
  };
}

// ── Mesh Geometry Helpers ────────────────────────────────────────────────────

function resolveMesh(input: CadGeometryInput): RawTriangleMesh | null {
  if (input.mesh) return input.mesh;
  if (input.stl) return parseBinaryStl(input.stl);
  if (input.stlBase64) return parseBinaryStl(input.stlBase64);
  return null;
}

interface TriData {
  a: number;
  b: number;
  c: number;
  va: number[];
  vb: number[];
  vc: number[];
  normal: Vec3;
  area: number;
  centroid: Vec3;
  signedVol: number;
  minZ: number;
  maxZ: number;
  degenerate: boolean;
}

function buildTriData(mesh: RawTriangleMesh): TriData[] {
  const out: TriData[] = [];
  for (const [a, b, c] of mesh.tris) {
    const va = mesh.verts[a];
    const vb = mesh.verts[b];
    const vc = mesh.verts[c];
    if (!va || !vb || !vc) continue;
    const abx = vb[0] - va[0];
    const aby = vb[1] - va[1];
    const abz = vb[2] - va[2];
    const acx = vc[0] - va[0];
    const acy = vc[1] - va[1];
    const acz = vc[2] - va[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    const area = len * 0.5;
    const degenerate = a === b || b === c || c === a || !Number.isFinite(len) || area < 1e-6;
    const normal: Vec3 = len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
    const centroid: Vec3 = [(va[0] + vb[0] + vc[0]) / 3, (va[1] + vb[1] + vc[1]) / 3, (va[2] + vb[2] + vc[2]) / 3];
    const signedVol =
      (va[0] * (vb[1] * vc[2] - vb[2] * vc[1]) -
        va[1] * (vb[0] * vc[2] - vb[2] * vc[0]) +
        va[2] * (vb[0] * vc[1] - vb[1] * vc[0])) /
      6;
    out.push({
      a,
      b,
      c,
      va,
      vb,
      vc,
      normal,
      area,
      centroid,
      signedVol,
      minZ: Math.min(va[2], vb[2], vc[2]),
      maxZ: Math.max(va[2], vb[2], vc[2]),
      degenerate,
    });
  }
  return out;
}

function computeShells(mesh: RawTriangleMesh, bedContactTolMm: number): CadShellInfo[] {
  const { verts } = mesh;
  if (verts.length === 0 || mesh.tris.length === 0) return [];
  const tris = buildTriData(mesh);

  const parent = new Int32Array(verts.length);
  for (let i = 0; i < verts.length; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (x: number, y: number) => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent[rx] = ry;
  };

  for (const t of tris) {
    union(t.a, t.b);
    union(t.b, t.c);
  }

  interface ShellAccum {
    vertCount: number;
    triCount: number;
    signedVol: number;
    area: number;
    min: Vec3;
    max: Vec3;
    bedContactArea: number;
  }

  const acc = new Map<number, ShellAccum>();
  const ensure = (root: number): ShellAccum => {
    let s = acc.get(root);
    if (!s) {
      s = {
        vertCount: 0,
        triCount: 0,
        signedVol: 0,
        area: 0,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        bedContactArea: 0,
      };
      acc.set(root, s);
    }
    return s;
  };

  // Only track vertices belonging to triangles
  const usedVerts = new Uint8Array(verts.length);
  for (const t of tris) {
    usedVerts[t.a] = 1;
    usedVerts[t.b] = 1;
    usedVerts[t.c] = 1;
  }
  for (let i = 0; i < verts.length; i++) {
    if (!usedVerts[i]) continue;
    const v = verts[i];
    const s = ensure(find(i));
    s.vertCount++;
    if (v[0] < s.min[0]) s.min[0] = v[0];
    if (v[1] < s.min[1]) s.min[1] = v[1];
    if (v[2] < s.min[2]) s.min[2] = v[2];
    if (v[0] > s.max[0]) s.max[0] = v[0];
    if (v[1] > s.max[1]) s.max[1] = v[1];
    if (v[2] > s.max[2]) s.max[2] = v[2];
  }

  for (const t of tris) {
    const s = ensure(find(t.a));
    s.triCount++;
    s.signedVol += t.signedVol;
    s.area += t.area;
  }

  // Second pass for bed contact per shell
  for (const t of tris) {
    if (t.degenerate) continue;
    const s = acc.get(find(t.a));
    if (!s) continue;
    if (t.normal[2] < -0.7 && t.maxZ <= s.min[2] + bedContactTolMm) {
      s.bedContactArea += t.area;
    }
  }

  const globalMinZ = Math.min(...Array.from(acc.values()).map((s) => s.min[2]));
  const rawShells = Array.from(acc.values()).sort((a, b) => Math.abs(b.signedVol) - Math.abs(a.signedVol));

  return rawShells.map((s, idx) => {
    const zGapToBed = Math.max(0, s.min[2] - globalMinZ);
    let nearestLowerGap: number | null = null;
    for (let j = 0; j < rawShells.length; j++) {
      if (j === idx) continue;
      const other = rawShells[j];
      const xyOverlap =
        s.min[0] <= other.max[0] + 0.5 &&
        s.max[0] >= other.min[0] - 0.5 &&
        s.min[1] <= other.max[1] + 0.5 &&
        s.max[1] >= other.min[1] - 0.5;
      if (xyOverlap && other.max[2] <= s.min[2] + 0.1) {
        const gap = Math.max(0, s.min[2] - other.max[2]);
        if (nearestLowerGap === null || gap < nearestLowerGap) nearestLowerGap = gap;
      }
    }
    const floating = s.min[2] > globalMinZ + 0.5 && (nearestLowerGap === null || nearestLowerGap > 0.5);
    return {
      id: idx,
      triangles: s.triCount,
      vertices: s.vertCount,
      volumeMm3: r2(Math.abs(s.signedVol)),
      signedVolumeMm3: r2(s.signedVol),
      surfaceAreaMm2: r2(s.area),
      min: [r3(s.min[0]), r3(s.min[1]), r3(s.min[2])],
      max: [r3(s.max[0]), r3(s.max[1]), r3(s.max[2])],
      bboxMm: [r2(s.max[0] - s.min[0]), r2(s.max[1] - s.min[1]), r2(s.max[2] - s.min[2])],
      zGapToBedMm: r2(zGapToBed),
      zGapToNearestLowerShellMm: nearestLowerGap !== null ? r2(nearestLowerGap) : null,
      bedContactAreaMm2: r2(s.bedContactArea),
      floating,
    };
  });
}

// ── Ray-Triangle Intersection (Möller–Trumbore) for Wall Thickness ───────────

function rayTriangleHit(origin: Vec3, dir: Vec3, t: TriData): number | null {
  const EPS = 1e-7;
  const e1x = t.vb[0] - t.va[0];
  const e1y = t.vb[1] - t.va[1];
  const e1z = t.vb[2] - t.va[2];
  const e2x = t.vc[0] - t.va[0];
  const e2y = t.vc[1] - t.va[1];
  const e2z = t.vc[2] - t.va[2];

  const px = dir[1] * e2z - dir[2] * e2y;
  const py = dir[2] * e2x - dir[0] * e2z;
  const pz = dir[0] * e2y - dir[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -EPS && det < EPS) return null;

  const invDet = 1 / det;
  const tx = origin[0] - t.va[0];
  const ty = origin[1] - t.va[1];
  const tz = origin[2] - t.va[2];
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -EPS || u > 1 + EPS) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * invDet;
  if (v < -EPS || u + v > 1 + EPS) return null;

  const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return dist > 0.05 ? dist : null;
}

function estimateMinWallThickness(tris: TriData[], maxSamples: number): number | null {
  const valid = tris.filter((t) => !t.degenerate && t.area > 0.05);
  if (valid.length === 0) return null;
  const step = Math.max(1, Math.floor(valid.length / maxSamples));
  const samples: number[] = [];

  for (let i = 0; i < valid.length; i += step) {
    const src = valid[i];
    const dir: Vec3 = [-src.normal[0], -src.normal[1], -src.normal[2]];
    const ox = src.centroid[0] + dir[0] * 0.01;
    const oy = src.centroid[1] + dir[1] * 0.01;
    const oz = src.centroid[2] + dir[2] * 0.01;
    const origin: Vec3 = [ox, oy, oz];

    let best = Infinity;
    for (let j = 0; j < valid.length; j++) {
      const dst = valid[j];
      if (dst === src) continue;
      // Opposite wall faces outward nearly parallel to ray direction (dot(dst.normal, dir) > 0.75)
      // so corner fillets, chamfers and adjacent hole facets aren't misreported as thin walls.
      const align = dst.normal[0] * dir[0] + dst.normal[1] * dir[1] + dst.normal[2] * dir[2];
      if (align < 0.75) continue;
      const dist = rayTriangleHit(origin, dir, dst);
      if (dist !== null && dist < best) best = dist;
    }
    if (Number.isFinite(best)) samples.push(best);
  }

  if (samples.length === 0) return null;
  samples.sort((a, b) => a - b);
  return r2(samples[0]);
}

function primitiveNominalThickness(p: CadPrimitive): number {
  switch (p.type) {
    case 'box':
      return Math.min(p.size[0], p.size[1], p.size[2]);
    case 'cylinder':
    case 'cone':
      return Math.min(p.size[0] * 2, p.size[1]);
    case 'sphere':
      return p.size[0] * 2;
    case 'torus':
      return p.size[1] * 2;
  }
}

function isBoxEnclosedInPrimitive(innerBox: CadSolidBox, outer: CadPrimitive, outerBox: CadSolidBox, tol = 0.05): boolean {
  const pos: Vec3 = outer.position ?? [0, 0, 0];
  const rot: Vec3 = outer.rotationDeg ?? [0, 0, 0];
  const unrotated = rot[0] === 0 && rot[1] === 0 && rot[2] === 0;
  if (outer.type === 'box') {
    if (unrotated) return boxContainsBox(outerBox.min, outerBox.max, innerBox.min, innerBox.max, tol);
    const [hx, hy, hz] = [outer.size[0] / 2 + tol, outer.size[1] / 2 + tol, outer.size[2] / 2 + tol];
    for (const x of [innerBox.min[0], innerBox.max[0]]) {
      for (const y of [innerBox.min[1], innerBox.max[1]]) {
        for (const z of [innerBox.min[2], innerBox.max[2]]) {
          const lp = inverseRotatePointXYZ([x - pos[0], y - pos[1], z - pos[2]], rot);
          if (Math.abs(lp[0]) > hx || Math.abs(lp[1]) > hy || Math.abs(lp[2]) > hz) return false;
        }
      }
    }
    return true;
  }
  if (outer.type === 'cylinder' && unrotated) {
    const r = outer.size[0] + tol;
    const hz = outer.size[1] / 2 + tol;
    if (innerBox.min[2] < pos[2] - hz || innerBox.max[2] > pos[2] + hz) return false;
    for (const x of [innerBox.min[0], innerBox.max[0]]) {
      for (const y of [innerBox.min[1], innerBox.max[1]]) {
        if (Math.hypot(x - pos[0], y - pos[1]) > r) return false;
      }
    }
    return true;
  }
  if (outer.type === 'sphere') {
    const r = outer.size[0] + tol;
    for (const x of [innerBox.min[0], innerBox.max[0]]) {
      for (const y of [innerBox.min[1], innerBox.max[1]]) {
        for (const z of [innerBox.min[2], innerBox.max[2]]) {
          if (Math.hypot(x - pos[0], y - pos[1], z - pos[2]) > r) return false;
        }
      }
    }
    return true;
  }
  return false;
}

function minPrimitiveWallMm(primitives: CadPrimitive[] | undefined): number | null {
  if (!primitives || primitives.length === 0) return null;
  const entries = primitives.map((p, i) => ({
    p,
    op: p.operation ?? 'add',
    box: primitiveToSolidBox(p, i),
    thickness: primitiveNominalThickness(p),
  }));
  let minVal = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (cur.op !== 'add') continue;
    // Skip additive decorative/fillet primitives fully enclosed inside a thicker additive solid
    // (unless a subtract cutout overlaps them, in which case they could form an exposed thin rib).
    const hitByCutout = entries.some(
      (other) => other.op === 'subtract' && computeBoxOverlap(cur.box.min, cur.box.max, other.box.min, other.box.max) !== null,
    );
    if (!hitByCutout) {
      const enclosed = entries.some(
        (other, j) =>
          j !== i &&
          other.op === 'add' &&
          other.thickness > cur.thickness &&
          isBoxEnclosedInPrimitive(cur.box, other.p, other.box),
      );
      if (enclosed) continue;
    }
    if (cur.thickness < minVal) minVal = cur.thickness;
  }
  return Number.isFinite(minVal) ? r2(minVal) : null;
}

// ── Strict DFM / Print-Readiness Analyzer ────────────────────────────────────

/**
 * Perform a strict print-readiness & DFM analysis on a triangle mesh.
 */
export function analyzeMeshDfm(mesh: RawTriangleMesh, options: CadDfmOptions = {}): CadDfmReport {
  const buildVolumeMm: Vec3 = options.buildVolumeMm ?? DEFAULT_BUILD_VOLUME_MM;
  const minWallThreshold = options.minWallMm ?? DEFAULT_MIN_WALL_MM;
  const maxOverhangDeg = options.maxOverhangDeg ?? DEFAULT_MAX_OVERHANG_DEG;
  const overhangWarnPct = options.overhangWarnPct ?? 5;
  const bedContactTol = options.bedContactToleranceMm ?? DEFAULT_BED_CONTACT_TOLERANCE_MM;
  const allowMultiPart = options.allowMultiPart ?? false;
  const wallSampleRays = options.wallSampleRays ?? 400;

  const errors: string[] = [];
  const warnings: string[] = [];

  const { verts } = mesh;
  const triData = buildTriData(mesh);
  let finite = verts.length > 0 && triData.length > 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const v of verts) {
    if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) finite = false;
    if (v[0] < minX) minX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[2] < minZ) minZ = v[2];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] > maxY) maxY = v[1];
    if (v[2] > maxZ) maxZ = v[2];
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    minZ = 0;
    maxX = 0;
    maxY = 0;
    maxZ = 0;
  }

  // Topology: undirected edge counts + directed half-edge orientation check
  const edges = new Map<string, number>();
  const directedEdges = new Map<string, number>();
  let degenerateTriangles = 0;
  let totalArea = 0;
  let signedVolume = 0;

  for (const t of triData) {
    if (t.degenerate) {
      degenerateTriangles++;
      continue;
    }
    totalArea += t.area;
    signedVolume += t.signedVol;
    for (const [i, j] of [
      [t.a, t.b],
      [t.b, t.c],
      [t.c, t.a],
    ] as const) {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      const dKey = `${i}>${j}`;
      directedEdges.set(dKey, (directedEdges.get(dKey) ?? 0) + 1);
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) boundaryEdges++;
    else if (count !== 2) nonManifoldEdges++;
  }

  let inconsistentWindingEdges = 0;
  for (const count of directedEdges.values()) {
    if (count > 1) inconsistentWindingEdges += count - 1;
  }

  const watertight =
    finite &&
    triData.length > 0 &&
    boundaryEdges === 0 &&
    nonManifoldEdges === 0 &&
    inconsistentWindingEdges === 0;
  const invertedNormals = watertight && signedVolume < -1e-4;
  const isVolume = watertight && Math.abs(signedVolume) > 1e-6;

  // Connected components / floating islands
  const shells = computeShells(mesh, bedContactTol);
  const floatingShells = shells.filter((s) => s.floating).length;

  // Bed contact (global minZ ± tolerance)
  let bedContactArea = 0;
  for (const t of triData) {
    if (t.degenerate) continue;
    if (t.normal[2] < -0.7 && t.maxZ <= minZ + bedContactTol) {
      bedContactArea += t.area;
    }
  }
  const heightMm = maxZ - minZ;
  const stabilityRatio =
    bedContactArea > 1e-3 ? r2(heightMm / Math.sqrt(bedContactArea)) : heightMm > 0 ? Infinity : 0;

  // Overhangs: downward-facing triangles steeper than maxOverhangDeg above minZ + 0.5mm
  // For a surface normal nz < 0: angle from horizontal = asin(|nz|) -> steeper than θ° from vertical means |nz| > sin(θ).
  // Wait: vertical wall has nz = 0 (0° overhang), horizontal ceiling has nz = -1 (90° overhang).
  // Threshold 45° overhang corresponds to nz < -cos(45°) = -sin(45°) = -0.7071.
  const overhangCos = Math.sin((maxOverhangDeg * Math.PI) / 180);
  let overhangArea = 0;
  let maxOverhangAngleDeg = 0;
  let worstOverhangRegion: CadOverhangRegion | null = null;
  let ovSumX = 0;
  let ovSumY = 0;
  let ovSumZ = 0;
  let ovMinZ = Infinity;
  let ovMaxZ = -Infinity;

  for (const t of triData) {
    if (t.degenerate) continue;
    if (t.normal[2] < -overhangCos && t.maxZ > minZ + 0.5) {
      overhangArea += t.area;
      const clampedNz = Math.max(-1, Math.min(1, -t.normal[2]));
      const angleDeg = (Math.asin(clampedNz) * 180) / Math.PI;
      if (angleDeg > maxOverhangAngleDeg) maxOverhangAngleDeg = angleDeg;
      ovSumX += t.centroid[0] * t.area;
      ovSumY += t.centroid[1] * t.area;
      ovSumZ += t.centroid[2] * t.area;
      if (t.minZ < ovMinZ) ovMinZ = t.minZ;
      if (t.maxZ > ovMaxZ) ovMaxZ = t.maxZ;
    }
  }
  const overhangAreaPct = totalArea > 0 ? r2((overhangArea / totalArea) * 100) : 0;
  if (overhangArea > 0) {
    worstOverhangRegion = {
      center: [r2(ovSumX / overhangArea), r2(ovSumY / overhangArea), r2(ovSumZ / overhangArea)],
      minZ: r2(ovMinZ),
      maxZ: r2(ovMaxZ),
      angleDeg: r2(maxOverhangAngleDeg),
      areaMm2: r2(overhangArea),
    };
  }
  const needsSupports = overhangAreaPct > overhangWarnPct || overhangArea > 100;

  // Build volume
  const bboxMm: Vec3 = [r2(maxX - minX), r2(maxY - minY), r2(maxZ - minZ)];
  const fitsBuildVolume =
    bboxMm[0] <= buildVolumeMm[0] + 0.05 &&
    bboxMm[1] <= buildVolumeMm[1] + 0.05 &&
    bboxMm[2] <= buildVolumeMm[2] + 0.05;

  // Wall thickness estimation
  const measuredMinWallMm = options.skipWallRaycast ? null : estimateMinWallThickness(triData, wallSampleRays);
  const primMinWall = minPrimitiveWallMm(options.primitives);
  const specMinWall = typeof options.specMinWallMm === 'number' && Number.isFinite(options.specMinWallMm)
    ? r2(options.specMinWallMm)
    : null;
  const candidateWalls = [measuredMinWallMm, primMinWall, specMinWall].filter((v): v is number => v !== null && v > 0);
  const effectiveMinWallMm = candidateWalls.length > 0 ? Math.min(...candidateWalls) : minWallThreshold;

  // Solid boxes if primitives supplied
  const solidBoxes =
    options.primitives && options.primitives.length > 0
      ? options.primitives.map((p, i) => primitiveToSolidBox(p, i))
      : undefined;

  // ── Assemble errors, warnings & score ──────────────────────────────────────
  let score = 100;

  if (!finite || triData.length === 0) {
    errors.push('Mesh is empty or contains non-finite vertex coordinates.');
    score -= 100;
  }
  if (boundaryEdges > 0) {
    errors.push(`Mesh is not watertight: ${boundaryEdges} open boundary edge(s) found.`);
    score -= 40;
  }
  if (nonManifoldEdges > 0) {
    errors.push(`Mesh has ${nonManifoldEdges} non-manifold edge(s) shared by != 2 faces.`);
    score -= 35;
  }
  if (inconsistentWindingEdges > 0) {
    errors.push(`Mesh has ${inconsistentWindingEdges} inconsistently wound edge(s) (flipped adjacent triangles).`);
    score -= 25;
  }
  if (invertedNormals) {
    errors.push('Mesh normals appear inverted (negative enclosed volume).');
    score -= 25;
  }
  if (degenerateTriangles > 0) {
    warnings.push(`Mesh contains ${degenerateTriangles} degenerate zero-area triangle(s).`);
    score -= Math.min(10, degenerateTriangles);
  }
  if (!isVolume && finite && triData.length > 0 && boundaryEdges === 0 && nonManifoldEdges === 0) {
    errors.push('Mesh does not enclose a valid positive volume.');
    score -= 30;
  }

  if (shells.length > 1 && !allowMultiPart) {
    const floatingDesc = floatingShells > 0 ? ` (${floatingShells} floating)` : '';
    errors.push(
      `Mesh has ${shells.length} disconnected solid shells${floatingDesc}. Union/join all parts into a single printable solid or mark as multi-part.`,
    );
    score -= 35;
  } else if (floatingShells > 0 && !allowMultiPart) {
    errors.push(`Mesh contains ${floatingShells} floating island shell(s) not resting on the build plate.`);
    score -= 30;
  }

  if (effectiveMinWallMm < minWallThreshold) {
    errors.push(
      `Minimum wall thickness ${effectiveMinWallMm} mm is below the printable threshold of ${minWallThreshold} mm.`,
    );
    score -= 25;
  }

  if (!fitsBuildVolume) {
    errors.push(
      `Part size ${bboxMm.join('×')} mm exceeds build volume ${buildVolumeMm.join('×')} mm. Scale down, rotate, or split the part.`,
    );
    score -= 30;
  }

  const flatBase = Math.abs(minZ) <= bedContactTol;
  if (bedContactArea < 1.0 && triData.length > 0) {
    warnings.push(
      `Very low or zero flat bed contact (${r2(bedContactArea)} mm² at Z=${r2(minZ)} mm). Add a flat base, brim, or rotate part for adhesion.`,
    );
    score -= 15;
  } else if (heightMm > 20 && Number.isFinite(stabilityRatio) && stabilityRatio > 8) {
    warnings.push(
      `Part is tall relative to its bed contact area (height ${r2(heightMm)} mm, contact ${r2(bedContactArea)} mm², stability ratio ${stabilityRatio}). Consider a wider base or brim.`,
    );
    score -= 10;
  }

  if (!flatBase && triData.length > 0) {
    warnings.push(`Lowest point is at Z=${r2(minZ)} mm (not seated at Z=0 build plate).`);
    score -= 5;
  }

  if (needsSupports) {
    warnings.push(
      `${overhangAreaPct}% of surface area (${r2(overhangArea)} mm²) is unsupported overhang steeper than ${maxOverhangDeg}° (max ${r2(maxOverhangAngleDeg)}°). Enable supports, add chamfers, or reorient.`,
    );
    score -= Math.min(20, Math.max(5, Math.round(overhangAreaPct / 2)));
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const printReady = errors.length === 0;

  return {
    printReady,
    score,
    errors,
    warnings,
    metrics: {
      watertight,
      isVolume,
      boundaryEdges,
      nonManifoldEdges,
      degenerateTriangles,
      inconsistentWindingEdges,
      invertedNormals,
      shellCount: shells.length,
      floatingShells,
      triangles: triData.length,
      vertices: verts.length,
      volumeMm3: r2(Math.abs(signedVolume)),
      surfaceAreaMm2: r2(totalArea),
      bboxMm,
      boundsMin: [r3(minX), r3(minY), r3(minZ)],
      boundsMax: [r3(maxX), r3(maxY), r3(maxZ)],
      minZ: r3(minZ),
      flatBase,
      bedContactAreaMm2: r2(bedContactArea),
      stabilityRatio: Number.isFinite(stabilityRatio) ? stabilityRatio : 999,
      overhangAreaMm2: r2(overhangArea),
      overhangAreaPct,
      maxOverhangAngleDeg: r2(maxOverhangAngleDeg),
      needsSupports,
      worstOverhangRegion,
      minWallMm: effectiveMinWallMm,
      measuredMinWallMm,
      buildVolumeMm,
      fitsBuildVolume,
    },
    shells,
    ...(solidBoxes ? { solidBoxes } : {}),
  };
}

/**
 * Convenience wrapper to run strict DFM analysis directly on a binary STL (Buffer, Uint8Array, or base64 string).
 */
export function analyzeStlDfm(stl: Buffer | Uint8Array | string, options: CadDfmOptions = {}): CadDfmReport {
  try {
    const mesh = parseBinaryStl(stl);
    return analyzeMeshDfm(mesh, options);
  } catch (e) {
    const buildVolumeMm: Vec3 = options.buildVolumeMm ?? DEFAULT_BUILD_VOLUME_MM;
    const msg = `Failed to parse STL: ${(e as Error).message}`;
    return {
      printReady: false,
      score: 0,
      errors: [msg],
      warnings: [],
      metrics: {
        watertight: false,
        isVolume: false,
        boundaryEdges: 0,
        nonManifoldEdges: 0,
        degenerateTriangles: 0,
        inconsistentWindingEdges: 0,
        invertedNormals: false,
        shellCount: 0,
        floatingShells: 0,
        triangles: 0,
        vertices: 0,
        volumeMm3: 0,
        surfaceAreaMm2: 0,
        bboxMm: [0, 0, 0],
        boundsMin: [0, 0, 0],
        boundsMax: [0, 0, 0],
        minZ: 0,
        flatBase: false,
        bedContactAreaMm2: 0,
        stabilityRatio: 0,
        overhangAreaMm2: 0,
        overhangAreaPct: 0,
        maxOverhangAngleDeg: 0,
        needsSupports: false,
        worstOverhangRegion: null,
        minWallMm: 0,
        measuredMinWallMm: null,
        buildVolumeMm,
        fitsBuildVolume: false,
      },
      shells: [],
    };
  }
}

// ── Component vs CAD Solid Collision / Support / Clearance Check ─────────────

function boxContainsPoint(min: Vec3, max: Vec3, p: Vec3, tol = 0.01): boolean {
  return (
    p[0] >= min[0] - tol &&
    p[0] <= max[0] + tol &&
    p[1] >= min[1] - tol &&
    p[1] <= max[1] + tol &&
    p[2] >= min[2] - tol &&
    p[2] <= max[2] + tol
  );
}

function boxContainsBox(outerMin: Vec3, outerMax: Vec3, innerMin: Vec3, innerMax: Vec3, tol = 0.01): boolean {
  return (
    innerMin[0] >= outerMin[0] - tol &&
    innerMax[0] <= outerMax[0] + tol &&
    innerMin[1] >= outerMin[1] - tol &&
    innerMax[1] <= outerMax[1] + tol &&
    innerMin[2] >= outerMin[2] - tol &&
    innerMax[2] <= outerMax[2] + tol
  );
}

function computeBoxOverlap(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): Vec3 | null {
  const ox = Math.min(aMax[0], bMax[0]) - Math.max(aMin[0], bMin[0]);
  const oy = Math.min(aMax[1], bMax[1]) - Math.max(aMin[1], bMin[1]);
  const oz = Math.min(aMax[2], bMax[2]) - Math.max(aMin[2], bMin[2]);
  if (ox <= 0 || oy <= 0 || oz <= 0) return null;
  return [ox, oy, oz];
}

function suggestAxisFix(compMin: Vec3, compMax: Vec3, solidMin: Vec3, solidMax: Vec3, overlap: Vec3): CadCollisionFix {
  // Minimum translation vector along the axis of smallest penetration.
  const axes: Array<{ axis: 'x' | 'y' | 'z'; pen: number; negDelta: number; posDelta: number }> = [
    { axis: 'x', pen: overlap[0], negDelta: solidMin[0] - compMax[0], posDelta: solidMax[0] - compMin[0] },
    { axis: 'y', pen: overlap[1], negDelta: solidMin[1] - compMax[1], posDelta: solidMax[1] - compMin[1] },
    { axis: 'z', pen: overlap[2], negDelta: solidMin[2] - compMax[2], posDelta: solidMax[2] - compMin[2] },
  ];
  axes.sort((a, b) => a.pen - b.pen);
  const best = axes[0];
  const delta = Math.abs(best.posDelta) <= Math.abs(best.negDelta) ? best.posDelta : best.negDelta;
  const d = r2(delta);
  const sign = d >= 0 ? '+' : '';
  return {
    axis: best.axis,
    deltaMm: d,
    description: `Move ${best.axis.toUpperCase()} by ${sign}${d} mm to clear solid`,
  };
}

function xyClearanceDistance(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): number {
  const dx = Math.max(0, aMin[0] - bMax[0], bMin[0] - aMax[0]);
  const dy = Math.max(0, aMin[1] - bMax[1], bMin[1] - aMax[1]);
  return Math.hypot(dx, dy);
}

/**
 * Check a component's world-space AABB (mm, Z-up) against actual CAD solids (primitives with cutouts or STL shells).
 *
 * Distinguishes **resting flush on a top face** (overlap <= penetrationToleranceMm) from **clipping inside a wall/solid**.
 * Computes exact penetration depth (mm), suggested separation vector, support status, gapMm, and nearest wall clearance.
 */
export function checkComponentAgainstCad(
  component: ComponentAabbInput,
  cad: CadGeometryInput,
  options: ComponentCadCheckOptions = {},
): ComponentCadCheckResult {
  const penTol = options.penetrationToleranceMm ?? 0.5;
  const supportTol = options.supportToleranceMm ?? 1.0;
  const allowBedSupport = options.allowBedSupport ?? true;
  const allowWallMount = options.allowWallMount ?? true;

  const { solids, cutouts } = analyzeCadSolids(cad);
  const cMin = component.min;
  const cMax = component.max;

  const collisions: CadCollisionDetail[] = [];
  let maxPenetrationMm = 0;
  let worstAxisPen: Vec3 = [0, 0, 0];

  // Track best horizontal support (top face of a solid below component bottom)
  let bestSupportZ: number | null = null;
  let bestSupportSolidName: string | null = null;
  let bestSupportGap = Infinity;

  // Track wall-mount contact (component side touches a vertical solid side face)
  let wallMountSolidName: string | null = null;

  // Track nearest solid wall clearance in XY (for vertically overlapping solids)
  let nearestWallClearance: number | null = null;
  let nearestSolidName: string | null = null;

  for (const s of solids) {
    // 1. Check solid collision
    const overlap = computeBoxOverlap(cMin, cMax, s.min, s.max);
    if (overlap) {
      // Check whether a cutout fully clears the intersection region
      const iMin: Vec3 = [
        Math.max(cMin[0], s.min[0]),
        Math.max(cMin[1], s.min[1]),
        Math.max(cMin[2], s.min[2]),
      ];
      const iMax: Vec3 = [
        Math.min(cMax[0], s.max[0]),
        Math.min(cMax[1], s.max[1]),
        Math.min(cMax[2], s.max[2]),
      ];
      const iCenter: Vec3 = [(iMin[0] + iMax[0]) / 2, (iMin[1] + iMax[1]) / 2, (iMin[2] + iMax[2]) / 2];
      const clearedByCutout = cutouts.some(
        (cut) => boxContainsBox(cut.min, cut.max, iMin, iMax, 0.05) || (boxContainsBox(cut.min, cut.max, cMin, cMax, 0.05) && boxContainsPoint(cut.min, cut.max, iCenter, 0.05)),
      );

      if (!clearedByCutout) {
        const minPen = Math.min(overlap[0], overlap[1], overlap[2]);
        if (minPen > penTol) {
          const fix = suggestAxisFix(cMin, cMax, s.min, s.max, overlap);
          collisions.push({
            solidName: s.name,
            solidIndex: s.index,
            solidMin: s.min,
            solidMax: s.max,
            penetrationMm: r2(minPen),
            overlapMm: [r2(overlap[0]), r2(overlap[1]), r2(overlap[2])],
            suggestedFix: fix,
          });
          if (minPen > maxPenetrationMm) {
            maxPenetrationMm = r2(minPen);
            worstAxisPen = [r2(overlap[0]), r2(overlap[1]), r2(overlap[2])];
          }
        }
      }
    }

    // 2. Check horizontal support: component XY overlaps solid XY, and solid topZ <= component bottom + penTol
    const xyOverlap =
      cMin[0] < s.max[0] - 0.1 &&
      cMax[0] > s.min[0] + 0.1 &&
      cMin[1] < s.max[1] - 0.1 &&
      cMax[1] > s.min[1] + 0.1;
    if (xyOverlap && s.topZ <= cMin[2] + penTol) {
      const gap = Math.max(0, cMin[2] - s.topZ);
      if (gap < bestSupportGap) {
        bestSupportGap = gap;
        bestSupportZ = s.topZ;
        bestSupportSolidName = s.name;
      }
    }

    // 3. Check vertical overlap for wall-mount contact & horizontal clearance
    const zOverlap = cMin[2] < s.max[2] - 0.1 && cMax[2] > s.min[2] + 0.1;
    if (zOverlap) {
      const xyDist = xyClearanceDistance(cMin, cMax, s.min, s.max);
      if (nearestWallClearance === null || xyDist < nearestWallClearance) {
        nearestWallClearance = xyDist;
        nearestSolidName = s.name;
      }
      if (allowWallMount && xyDist <= supportTol && !overlap) {
        wallMountSolidName = s.name;
      } else if (overlap && xyDist === 0) {
        nearestWallClearance = 0;
        nearestSolidName = s.name;
      }
    }
  }

  collisions.sort((a, b) => b.penetrationMm - a.penetrationMm);
  const collides = collisions.length > 0;

  let supported = false;
  let supportType: ComponentCadCheckResult['supportType'] = 'none';
  let supportZMm: number | null = null;
  let supportSolidName: string | null = null;
  let gapMm = 0;

  if (allowBedSupport && cMin[2] <= supportTol) {
    supported = true;
    supportType = 'bed';
    supportZMm = 0;
    gapMm = r2(Math.max(0, cMin[2]));
  } else if (bestSupportZ !== null && bestSupportGap <= supportTol) {
    supported = true;
    supportType = 'solid_top';
    supportZMm = r2(bestSupportZ);
    supportSolidName = bestSupportSolidName;
    gapMm = r2(bestSupportGap);
  } else if (allowWallMount && wallMountSolidName !== null) {
    supported = true;
    supportType = 'wall_mount';
    supportSolidName = wallMountSolidName;
    gapMm = 0;
  } else if (bestSupportZ !== null) {
    supportType = 'none';
    supportZMm = r2(bestSupportZ);
    supportSolidName = bestSupportSolidName;
    gapMm = r2(bestSupportGap);
  } else {
    supportType = 'none';
    supportZMm = allowBedSupport ? 0 : null;
    gapMm = r2(Math.max(0, cMin[2]));
  }

  return {
    ...(component.id !== undefined ? { componentId: component.id } : {}),
    ...(component.name !== undefined ? { componentName: component.name } : {}),
    collides,
    maxPenetrationMm,
    penetrationByAxisMm: worstAxisPen,
    collisions,
    supported,
    supportType,
    supportZMm,
    supportSolidName,
    gapMm,
    nearestWallClearanceMm: nearestWallClearance !== null ? r2(nearestWallClearance) : null,
    nearestSolidName,
  };
}
