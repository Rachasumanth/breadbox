// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Watertight parametric CAD engine backed by manifold-3d (WASM).
 * Every boolean operation produces a guaranteed manifold solid; STL/3MF are
 * serialized from the resulting triangle mesh and verified for watertightness.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Module from 'manifold-3d';
import type { ManifoldToplevel, Manifold } from 'manifold-3d';
import {
  MAX_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_POSITION_MM,
  normalizeCustomSpec,
  type CustomCadSpec,
  type NormalizedPrimitive,
} from './custom.js';
import { analyzeStlDfm, primitiveToSolidBox, type CadSolidBox } from './dfm.js';
import {
  buildPrintability,
  evaluatePrintReadiness,
  PRINT_READY_DEFAULTS,
  summarizeCadParts,
  type CadPrintIssue,
  type CadPrintability,
} from './printReady.js';

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath =
  [
    resolve(here, '../../../node_modules/manifold-3d/manifold.wasm'),
    resolve(process.cwd(), 'node_modules/manifold-3d/manifold.wasm'),
    resolve(here, 'manifold.wasm'),
  ].find((p) => existsSync(p)) ?? resolve(process.cwd(), 'node_modules/manifold-3d/manifold.wasm');
const wasm: ManifoldToplevel = await Module({ locateFile: () => wasmPath });
wasm.setup();
const M = wasm.Manifold;
const CS = wasm.CrossSection;

type V3 = [number, number, number];

export interface EngineCutout {
  name?: string;
  widthMm?: number;
  heightMm?: number;
  depthMm?: number;
  target?: string;
  xMm?: number;
  zMm?: number;
}

export interface EngineOptions {
  thicknessMm?: number;
  marginMm?: number;
  wallMm?: number;
  clearanceMm?: number;
  holeDiameterMm?: number;
  filletMm?: number;
  slotCount?: number;
  targetComponentId?: string;
  pillarHeightMm?: number;
  ventCount?: number;
  cutouts?: EngineCutout[];
  /** Parametric custom model spec (used when kind === 'custom'). */
  custom?: CustomCadSpec;
  /** Allow multiple disconnected solid shells (e.g. enclosure + lid, standoffs). */
  multiPart?: boolean;
  name?: string;
}

export interface EngineComponent {
  id: string;
  name: string;
  bbox: [number, number, number];
  position: [number, number, number];
  category: string;
  partId?: string;
  frames: Array<{ id: string; type: string; position: [number, number, number] }>;
}

export interface EngineDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  why?: string;
  data?: Record<string, unknown>;
}

export interface MeshAnalysis {
  watertight: boolean;
  isVolume: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  bodies: number;
  triangles: number;
  vertices: number;
  volumeMm3: number;
  surfaceAreaMm2: number;
  overhangAreaPct: number;
  bboxMm: [number, number, number];
  minZ: number;
  flatBase: boolean;
  finite: boolean;
}

export interface EngineResult {
  ok: boolean;
  error?: string;
  kind: string;
  name?: string;
  printReady?: boolean;
  printIssues?: CadPrintIssue[];
  stlBase64?: string;
  threeMfBase64?: string;
  stepBase64?: string;
  /** Present when this kernel cannot provide an exact B-rep STEP payload. */
  stepUnavailableReason?: string;
  dfm?: MeshAnalysis & {
    minWallMm: number;
    measuredMinWallMm?: number | null;
    shellCount?: number;
    floatingShells?: number;
    printReady?: boolean;
    score?: number;
    multiPart?: boolean;
    fitToleranceMm: number;
  };
  printability?: CadPrintability;
  extra?: Record<string, unknown>;
  diagnostics: EngineDiagnostic[];
  options?: EngineOptions;
}

const DEFAULTS: Required<Pick<EngineOptions, 'thicknessMm' | 'marginMm' | 'wallMm' | 'clearanceMm' | 'holeDiameterMm' | 'filletMm' | 'slotCount' | 'ventCount'>> = {
  thicknessMm: 3.0,
  marginMm: 8.0,
  wallMm: 2.4,
  clearanceMm: 0.3,
  holeDiameterMm: 3.2,
  filletMm: 6.0,
  slotCount: 2,
  ventCount: 4,
};

const MAX_FEATURE_COUNT = 32;

export const STEP_EXPORT_UNAVAILABLE_REASON =
  'Exact STEP (B-rep) export is unavailable from the manifold-3d mesh pipeline. Use STL or 3MF instead; STEP requires a B-rep kernel such as build123d.';

interface DeletableHandle {
  delete(): void;
}

/**
 * Tracks every Manifold and CrossSection handle allocated during a single CAD
 * generation call and releases all WASM heap memory on dispose().
 */
class HandleScope {
  private readonly handles = new Set<DeletableHandle>();

  track<T extends DeletableHandle>(handle: T): T {
    if (handle) this.handles.add(handle);
    return handle;
  }

  dispose(): number {
    let count = 0;
    for (const handle of this.handles) {
      try {
        handle.delete();
        count++;
      } catch {
        // Never mask a generation error or throw during cleanup.
      }
    }
    this.handles.clear();
    return count;
  }
}

function diag(code: string, severity: EngineDiagnostic['severity'], title: string, message: string, why?: string, data?: Record<string, unknown>): EngineDiagnostic {
  return { code, severity, title, message, ...(why ? { why } : {}), ...(data ? { data } : {}) };
}

function box(scope: HandleScope, w: number, d: number, h: number, cx: number, cy: number, cz: number): Manifold {
  const cube = scope.track(M.cube([Math.max(0.2, w), Math.max(0.2, d), Math.max(0.2, h)], true));
  return scope.track(cube.translate([cx, cy, cz]));
}

function cylZ(scope: HandleScope, r: number, h: number, cx: number, cy: number, cz: number, segments = 32): Manifold {
  const cyl = scope.track(M.cylinder(h, r, r, segments, true));
  return scope.track(cyl.translate([cx, cy, cz]));
}

function roundedPrism(scope: HandleScope, w: number, d: number, h: number, r: number, cx: number, cy: number, cz: number): Manifold {
  const rr = Math.max(0, Math.min(r, w / 2 - 0.05, d / 2 - 0.05));
  if (rr < 0.2) return box(scope, w, d, h, cx, cy, cz);
  const parts: Manifold[] = [box(scope, w - 2 * rr, d, h, cx, cy, cz), box(scope, w, d - 2 * rr, h, cx, cy, cz)];
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    parts.push(cylZ(scope, rr, h, cx + sx * (w / 2 - rr), cy + sy * (d / 2 - rr), cz, 24));
  }
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) acc = scope.track(M.union(acc, parts[i]));
  return acc;
}

function subtractAll(scope: HandleScope, base: Manifold, cutters: Manifold[]): Manifold {
  const valid = cutters.filter((c) => c && !c.isEmpty());
  if (valid.length === 0) return base;
  let acc = base;
  for (const c of valid) acc = scope.track(M.difference(acc, c));
  return acc;
}

function unionAll(scope: HandleScope, parts: Manifold[]): Manifold {
  const valid = parts.filter((p) => p && !p.isEmpty());
  if (valid.length === 0) return scope.track(M.cube([0.1, 0.1, 0.1], true));
  if (valid.length === 1) return valid[0];
  let acc = valid[0];
  for (let i = 1; i < valid.length; i++) acc = scope.track(M.union(acc, valid[i]));
  return acc;
}

function validateEngineInputs(kind: string, components: EngineComponent[], opts: EngineOptions): string | null {
  const checkBound = (value: unknown, label: string, min: number, max: number): string | null => {
    if (value === undefined) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      return `${label} must be a finite number between ${min} and ${max}.`;
    }
    return null;
  };
  const checks = [
    checkBound(opts.thicknessMm, 'thicknessMm', 0.2, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.wallMm, 'wallMm', 0.2, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.marginMm, 'marginMm', 0, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.clearanceMm, 'clearanceMm', 0, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.holeDiameterMm, 'holeDiameterMm', 0.2, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.filletMm, 'filletMm', 0, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.pillarHeightMm, 'pillarHeightMm', 0.5, MAX_CUSTOM_PRIMITIVE_DIMENSION_MM),
    checkBound(opts.slotCount, 'slotCount', 0, MAX_FEATURE_COUNT),
    checkBound(opts.ventCount, 'ventCount', 0, MAX_FEATURE_COUNT),
  ];
  for (const err of checks) {
    if (err) return err;
  }
  const usesComponents = kind !== 'bracket-motor' && kind !== 'bracket-servo' && kind !== 'bracket-ultrasonic' && kind !== 'custom';
  if (usesComponents) {
    for (let i = 0; i < components.length; i++) {
      const c = components[i];
      if (!c || !Array.isArray(c.bbox) || c.bbox.length !== 3 || c.bbox.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > MAX_CUSTOM_PRIMITIVE_DIMENSION_MM)) {
        return `Component "${c?.id ?? i}" has invalid bbox dimensions (must be 3 finite numbers in (0, ${MAX_CUSTOM_PRIMITIVE_DIMENSION_MM}] mm).`;
      }
      if (!Array.isArray(c.position) || c.position.length !== 3 || c.position.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > MAX_CUSTOM_PRIMITIVE_POSITION_MM)) {
        return `Component "${c?.id ?? i}" has invalid position (must be 3 finite numbers within ±${MAX_CUSTOM_PRIMITIVE_POSITION_MM} mm).`;
      }
      for (const f of c.frames ?? []) {
        if (!Array.isArray(f.position) || f.position.length !== 3 || f.position.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > MAX_CUSTOM_PRIMITIVE_POSITION_MM)) {
          return `Component "${c.id}" frame "${f.id}" has invalid position.`;
        }
      }
    }
  }
  return null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface AppliedCutout {
  name: string;
  x: number;
  y: number;
  z: number;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  [key: string]: unknown;
}

interface NormalizedCutout {
  name: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  xMm?: number;
  zMm?: number;
}

function cutoutDim(value: number | undefined, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(MAX_CUSTOM_PRIMITIVE_DIMENSION_MM, Math.max(0.5, n));
}

function normalizeCutouts(cutouts: EngineCutout[] | undefined): NormalizedCutout[] {
  if (!Array.isArray(cutouts)) return [];
  return cutouts
    .filter((c) => c && typeof c === 'object')
    .map((c, i) => ({
      name: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : `cutout-${i + 1}`,
      widthMm: cutoutDim(c.widthMm, 14),
      heightMm: cutoutDim(c.heightMm, 6),
      depthMm: cutoutDim(c.depthMm, 4),
      ...(typeof c.xMm === 'number' && Number.isFinite(c.xMm) ? { xMm: c.xMm } : {}),
      ...(typeof c.zMm === 'number' && Number.isFinite(c.zMm) ? { zMm: c.zMm } : {}),
    }));
}

function isUsableSolid(shape: Manifold): boolean {
  try {
    if (!shape || String(shape.status()) !== 'NoError' || shape.isEmpty()) return false;
    const a = analyzeRawMesh(meshFromManifold(shape));
    return a.watertight && a.isVolume && a.finite;
  } catch {
    return false;
  }
}

function applyPlateCutouts(
  scope: HandleScope,
  plate: Manifold,
  cutouts: EngineCutout[] | undefined,
  fp: Footprint,
  t: number,
): { shape: Manifold; applied: AppliedCutout[] } {
  const specs = normalizeCutouts(cutouts);
  if (specs.length === 0) return { shape: plate, applied: [] };
  const cutters: Manifold[] = [];
  const applied: AppliedCutout[] = [];
  for (let i = 0; i < specs.length; i++) {
    const c = specs[i];
    const w = Math.min(c.widthMm, Math.max(1, fp.L - 2));
    const h = Math.min(c.heightMm, Math.max(1, fp.W - 2));
    const spanX = Math.max(0, fp.L - w - 2);
    const spread = specs.length > 1 ? (i / (specs.length - 1) - 0.5) * spanX * 0.8 : 0;
    const x =
      c.xMm !== undefined
        ? Math.min(fp.cx + fp.L / 2 - w / 2 - 0.5, Math.max(fp.cx - fp.L / 2 + w / 2 + 0.5, c.xMm))
        : fp.cx + spread;
    const y = fp.cy;
    cutters.push(box(scope, w, h, t + 2, x, y, t / 2));
    applied.push({
      name: c.name,
      kind: 'plate',
      x: round2(x),
      y: round2(y),
      z: round2(t / 2),
      widthMm: round2(w),
      heightMm: round2(h),
      depthMm: round2(t),
      through: 'plate',
    });
  }
  const candidate = subtractAll(scope, plate, cutters);
  if (!isUsableSolid(candidate)) return { shape: plate, applied: [] };
  return { shape: candidate, applied };
}

function applyEnclosureCutouts(
  scope: HandleScope,
  body: Manifold,
  cutouts: EngineCutout[] | undefined,
  fp: Footprint,
  L: number,
  W: number,
  H: number,
  wall: number,
): { shape: Manifold; applied: AppliedCutout[] } {
  const specs = normalizeCutouts(cutouts);
  if (specs.length === 0) return { shape: body, applied: [] };
  const cutters: Manifold[] = [];
  const applied: AppliedCutout[] = [];
  for (let i = 0; i < specs.length; i++) {
    const c = specs[i];
    const maxW = Math.max(1, W - 2 * wall - 2);
    const maxH = Math.max(1, H - 2 * wall - 1);
    const w = Math.min(c.widthMm, maxW);
    const h = Math.min(c.heightMm, maxH);
    const depth = Math.max(wall, c.depthMm) + 3;
    const ySpan = Math.max(0, maxW - w);
    const y = specs.length > 1 ? fp.cy + (i / (specs.length - 1) - 0.5) * ySpan : fp.cy;
    const z =
      c.zMm !== undefined
        ? Math.min(H - wall - h / 2 - 0.5, Math.max(wall + h / 2 + 0.5, c.zMm))
        : Math.min(H - wall - h / 2 - 0.5, Math.max(wall + h / 2 + 0.5, H * 0.55));
    const x = fp.cx + L / 2 - wall / 2;
    cutters.push(box(scope, depth, w, h, x, y, z));
    applied.push({
      name: c.name,
      kind: 'enclosure',
      side: '+x',
      x: round2(x),
      y: round2(y),
      z: round2(z),
      widthMm: round2(w),
      heightMm: round2(h),
      depthMm: round2(depth),
      wallThrough: true,
    });
  }
  const candidate = subtractAll(scope, body, cutters);
  if (!isUsableSolid(candidate)) return { shape: body, applied: [] };
  return { shape: candidate, applied };
}

interface Footprint {
  cx: number;
  cy: number;
  L: number;
  W: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  maxTop: number;
}

function computeFootprint(components: EngineComponent[], margin: number): Footprint {
  const minX = Math.min(...components.map((c) => c.position[0] - c.bbox[0] / 2));
  const maxX = Math.max(...components.map((c) => c.position[0] + c.bbox[0] / 2));
  const minY = Math.min(...components.map((c) => c.position[1] - c.bbox[1] / 2));
  const maxY = Math.max(...components.map((c) => c.position[1] + c.bbox[1] / 2));
  const maxTop = Math.max(...components.map((c) => c.position[2] + c.bbox[2]));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { cx, cy, L: maxX - minX + 2 * margin, W: maxY - minY + 2 * margin, minX, maxX, minY, maxY, maxTop };
}

// ── Mesh analysis + serialization ────────────────────────────────────────────

interface RawMesh {
  verts: number[][];
  tris: [number, number, number][];
}

function meshFromManifold(part: Manifold): RawMesh {
  const mesh = part.getMesh();
  const numProp = mesh.numProp;
  const verts: number[][] = [];
  for (let i = 0; i < mesh.numVert; i++) {
    verts.push([mesh.vertProperties[i * numProp], mesh.vertProperties[i * numProp + 1], mesh.vertProperties[i * numProp + 2]]);
  }
  const tris: [number, number, number][] = [];
  for (let i = 0; i < mesh.numTri; i++) {
    tris.push([mesh.triVerts[i * 3], mesh.triVerts[i * 3 + 1], mesh.triVerts[i * 3 + 2]]);
  }
  return { verts, tris };
}

export function analyzeRawMesh(raw: RawMesh): MeshAnalysis {
  const { verts, tris } = raw;
  let finite = verts.length > 0 && tris.length > 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const v of verts) {
    if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) finite = false;
    minX = Math.min(minX, v[0]);
    minY = Math.min(minY, v[1]);
    minZ = Math.min(minZ, v[2]);
    maxX = Math.max(maxX, v[0]);
    maxY = Math.max(maxY, v[1]);
    maxZ = Math.max(maxZ, v[2]);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    minZ = 0;
    maxX = 0;
    maxY = 0;
    maxZ = 0;
  }
  const edges = new Map<string, number>();
  const usedVerts = new Uint8Array(verts.length);
  const parent = new Int32Array(verts.length).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  let volume = 0;
  let area = 0;
  for (const [a, b, c] of tris) {
    const va = verts[a];
    const vb = verts[b];
    const vc = verts[c];
    if (!va || !vb || !vc) {
      finite = false;
      continue;
    }
    usedVerts[a] = 1;
    usedVerts[b] = 1;
    usedVerts[c] = 1;
    union(a, b);
    union(b, c);
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    const ab: V3 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const ac: V3 = [vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]];
    const nx = ab[1] * ac[2] - ab[2] * ac[1];
    const ny = ab[2] * ac[0] - ab[0] * ac[2];
    const nz = ab[0] * ac[1] - ab[1] * ac[0];
    const len = Math.hypot(nx, ny, nz);
    area += len / 2;
    // signed tetrahedron volume (origin at 0,0,0)
    volume += (va[0] * (vb[1] * vc[2] - vb[2] * vc[1]) - va[1] * (vb[0] * vc[2] - vb[2] * vc[0]) + va[2] * (vb[0] * vc[1] - vb[1] * vc[0])) / 6;
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) boundaryEdges++;
    else if (count !== 2) nonManifoldEdges++;
  }
  const roots = new Set<number>();
  for (let i = 0; i < verts.length; i++) {
    if (usedVerts[i]) roots.add(find(i));
  }
  const bodies = roots.size;
  // Overhang is computed per connected body, excluding faces resting on the build plate.
  const compMinZ = new Map<number, number>();
  for (let i = 0; i < verts.length; i++) {
    const root = find(i);
    const z = verts[i][2];
    const cur = compMinZ.get(root);
    if (cur === undefined || z < cur) compMinZ.set(root, z);
  }
  let overhangArea = 0;
  let totalArea = 0;
  const cos45 = Math.cos(Math.PI / 4);
  for (const [a, b, c] of tris) {
    const va = verts[a];
    const vb = verts[b];
    const vc = verts[c];
    if (!va || !vb || !vc) continue;
    const ab: V3 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const ac: V3 = [vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]];
    const nz = ab[0] * ac[1] - ab[1] * ac[0];
    const len = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], nz);
    const triArea = len / 2;
    totalArea += triArea;
    const unitNz = len > 0 ? nz / len : 0;
    const triMaxZ = Math.max(va[2], vb[2], vc[2]);
    const bedZ = compMinZ.get(find(a)) ?? minZ;
    if (unitNz < -cos45 && triMaxZ > bedZ + 0.25) overhangArea += triArea;
  }
  const watertight = finite && tris.length > 0 && boundaryEdges === 0 && nonManifoldEdges === 0;
  const isVolume = watertight && Math.abs(volume) > 1e-6;
  return {
    watertight,
    isVolume,
    boundaryEdges,
    nonManifoldEdges,
    bodies,
    triangles: tris.length,
    vertices: verts.length,
    volumeMm3: Math.round(Math.abs(volume) * 10) / 10,
    surfaceAreaMm2: Math.round(area * 10) / 10,
    overhangAreaPct: totalArea > 0 ? Math.round((overhangArea / totalArea) * 10000) / 100 : 0,
    bboxMm: [Math.round((maxX - minX) * 100) / 100, Math.round((maxY - minY) * 100) / 100, Math.round((maxZ - minZ) * 100) / 100],
    minZ: Math.round(minZ * 1000) / 1000,
    flatBase: Math.abs(minZ) < 0.05,
    finite,
  };
}

export function meshToBinaryStl(raw: RawMesh): Buffer {
  const { verts, tris } = raw;
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('Breadbox manifold-3d watertight STL', 0, 80, 'ascii');
  buf.writeUInt32LE(tris.length, 80);
  let off = 84;
  for (const [a, b, c] of tris) {
    const va = verts[a];
    const vb = verts[b];
    const vc = verts[c];
    const ab: V3 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const ac: V3 = [vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]];
    let nx = ab[1] * ac[2] - ab[2] * ac[1];
    let ny = ab[2] * ac[0] - ab[0] * ac[2];
    let nz = ab[0] * ac[1] - ab[1] * ac[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    buf.writeFloatLE(nx, off);
    buf.writeFloatLE(ny, off + 4);
    buf.writeFloatLE(nz, off + 8);
    off += 12;
    for (const v of [va, vb, vc]) {
      buf.writeFloatLE(v[0], off);
      buf.writeFloatLE(v[1], off + 4);
      buf.writeFloatLE(v[2], off + 8);
      off += 12;
    }
    buf.writeUInt16LE(0, off);
    off += 2;
  }
  return buf;
}

// ── Minimal ZIP writer (stored) for 3MF ──────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, entry.data);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function meshTo3mf(raw: RawMesh, name = 'Breadbox part'): Buffer {
  const { verts, tris } = raw;
  const vertexXml = verts.map((v) => `<vertex x="${v[0].toFixed(4)}" y="${v[1].toFixed(4)}" z="${v[2].toFixed(4)}"/>`).join('');
  const triXml = tris.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('');
  const safeTitle = name.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f<>&"']/g, '');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <metadata name="Title">${safeTitle}</metadata>
 <metadata name="Application">Breadbox manifold-3d</metadata>
 <resources><object id="1" type="model"><mesh><vertices>${vertexXml}</vertices><triangles>${triXml}</triangles></mesh></object></resources>
 <build><item objectid="1"/></build>
</model>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  return zipStore([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: '3D/3dmodel.model', data: Buffer.from(model, 'utf8') },
  ]);
}

// ── Part generators ──────────────────────────────────────────────────────────

function generatePlate(scope: HandleScope, components: EngineComponent[], opts: EngineOptions): { shape: Manifold; extra: Record<string, unknown>; holes: any[]; skipped: string[] } {
  const t = Math.max(0.2, opts.thicknessMm ?? DEFAULTS.thicknessMm);
  const margin = opts.marginMm ?? DEFAULTS.marginMm;
  const holeD = opts.holeDiameterMm ?? DEFAULTS.holeDiameterMm;
  const fillet = opts.filletMm ?? DEFAULTS.filletMm;
  const slotCount = Math.max(0, Math.round(opts.slotCount ?? DEFAULTS.slotCount));
  const fp = computeFootprint(components, margin);
  let plate = roundedPrism(scope, fp.L, fp.W, t, fillet, fp.cx, fp.cy, t / 2);
  const cutters: Manifold[] = [];
  const holes: any[] = [];
  const skipped: string[] = [];
  for (const c of components) {
    for (const f of c.frames ?? []) {
      if ((f.type ?? 'mount') !== 'mount') continue;
      const hx = c.position[0] + f.position[0];
      const hy = c.position[1] + f.position[1];
      if (!(fp.minX - margin + 2 <= hx && hx <= fp.maxX + margin - 2 && fp.minY - margin + 2 <= hy && hy <= fp.maxY + margin - 2)) {
        skipped.push(`${c.id}.${f.id}`);
        continue;
      }
      cutters.push(cylZ(scope, holeD / 2, t + 2, hx, hy, t / 2));
      holes.push({ componentId: c.id, frameId: f.id, x: Math.round(hx * 100) / 100, y: Math.round(hy * 100) / 100 });
    }
  }
  const inset = Math.max(6, fillet * 0.7 + 2, holeD + 2);
  const corners: Array<[number, number]> = [
    [fp.cx - fp.L / 2 + inset, fp.cy - fp.W / 2 + inset],
    [fp.cx + fp.L / 2 - inset, fp.cy - fp.W / 2 + inset],
    [fp.cx + fp.L / 2 - inset, fp.cy + fp.W / 2 - inset],
    [fp.cx - fp.L / 2 + inset, fp.cy + fp.W / 2 - inset],
  ];
  for (const [hx, hy] of corners) {
    cutters.push(cylZ(scope, holeD / 2, t + 2, hx, hy, t / 2));
    holes.push({ componentId: 'corner', frameId: 'corner', x: Math.round(hx * 100) / 100, y: Math.round(hy * 100) / 100 });
  }
  // Wire routing slots along the front/back edges, inset so outer rim wall >= 3.0 mm.
  const slotW = 5;
  const slotRimInset = 3.0 + slotW / 2;
  if (fp.W > 2 * (slotRimInset + slotW / 2) && fp.L > 28) {
    for (let i = 0; i < slotCount; i++) {
      const sx = slotCount === 1 ? fp.cx : fp.cx - fp.L / 4 + (i / (slotCount - 1)) * (fp.L / 2);
      const sy = i % 2 === 0 ? fp.cy - fp.W / 2 + slotRimInset : fp.cy + fp.W / 2 - slotRimInset;
      cutters.push(box(scope, 16, slotW, t + 2, sx, sy, t / 2));
    }
  }
  plate = subtractAll(scope, plate, cutters);
  const userCutouts = applyPlateCutouts(scope, plate, opts.cutouts, fp, t);
  plate = userCutouts.shape;
  const extra = {
    holes,
    skippedHoles: skipped,
    sizeMm: [Math.round(fp.L * 100) / 100, Math.round(fp.W * 100) / 100, Math.round(t * 100) / 100],
    filletMm: fillet,
    slotCount,
    cutouts: userCutouts.applied,
    footprint: { cx: fp.cx, cy: fp.cy, L: fp.L, W: fp.W },
  };
  return { shape: plate, extra, holes, skipped };
}

function generateEnclosure(scope: HandleScope, components: EngineComponent[], opts: EngineOptions): { shape: Manifold; extra: Record<string, unknown> } {
  const wall = Math.max(0.2, opts.wallMm ?? DEFAULTS.wallMm);
  const margin = Math.max(opts.marginMm ?? DEFAULTS.marginMm, 6);
  const clearance = opts.clearanceMm ?? DEFAULTS.clearanceMm;
  const fillet = opts.filletMm ?? 5;
  const ventCount = Math.max(0, Math.round(opts.ventCount ?? DEFAULTS.ventCount));
  const fp = computeFootprint(components, margin);
  const innerHeight = Math.max(wall + 2, fp.maxTop + 4.0 + clearance);
  const H = innerHeight + wall;
  const L = Math.max(fp.L, 30);
  const W = Math.max(fp.W, 24);
  if (L - 2 * wall < 2 || W - 2 * wall < 2) {
    throw new Error(`wallMm (${wall} mm) is too thick for the ${round2(L)}×${round2(W)} mm enclosure footprint.`);
  }
  let body = roundedPrism(scope, L, W, H, fillet, fp.cx, fp.cy, H / 2);
  const cavity = roundedPrism(scope, L - 2 * wall, W - 2 * wall, H - wall + 1, Math.max(0, fillet - wall), fp.cx, fp.cy, (wall + H + 1) / 2);
  body = scope.track(M.difference(body, cavity));
  const add: Manifold[] = [body];
  const cutters: Manifold[] = [];

  // USB / cable cutout on the wall closest to the controller board
  const board = components.find((c) => c.category === 'board');
  const cutouts: any[] = [];
  const topRim = Math.max(wall, 2.5);
  if (board) {
    const bx = board.position[0];
    const usbH = 6;
    const minBz = wall + usbH / 2;
    const maxBz = H - topRim - usbH / 2;
    const bz = maxBz >= minBz ? Math.min(maxBz, Math.max(minBz, board.position[2] + 3.5)) : Math.max(usbH / 2 + 1, H / 2);
    cutters.push(box(scope, 14, wall + 3, usbH, bx, fp.minY - margin, bz));
    cutouts.push({ name: 'usb', x: Math.round(bx * 100) / 100, y: Math.round((fp.minY - margin) * 100) / 100, z: Math.round(bz * 100) / 100 });
  }
  // Ventilation slots on both long walls, keeping top/bottom rims >= max(wall, 2.5) mm.
  const ventH = Math.min(10, H - 2 * topRim);
  if (ventH >= 3) {
    const vz = H - topRim - ventH / 2;
    for (let i = 0; i < ventCount; i++) {
      const frac = ventCount === 1 ? 0.5 : i / (ventCount - 1);
      const vx = fp.cx - L / 3 + frac * ((2 * L) / 3);
      cutters.push(box(scope, 3, wall + 3, ventH, vx, fp.cy + W / 2 - wall / 2, vz));
      cutters.push(box(scope, 3, wall + 3, ventH, vx, fp.cy - W / 2 + wall / 2, vz));
    }
  }

  // Screw bosses + matching lid holes
  const inset = Math.max(wall + 4, 7);
  const bossH = Math.max(2, H - wall - 1.5);
  const bossR = 3.5;
  const bossHoleR = 1.4;
  const lidHoleR = 1.6;
  const bossCenters: Array<[number, number]> = [
    [fp.cx - L / 2 + inset, fp.cy - W / 2 + inset],
    [fp.cx + L / 2 - inset, fp.cy - W / 2 + inset],
    [fp.cx + L / 2 - inset, fp.cy + W / 2 - inset],
    [fp.cx - L / 2 + inset, fp.cy + W / 2 - inset],
  ];
  for (const [bx, by] of bossCenters) {
    add.push(cylZ(scope, bossR, bossH, bx, by, wall + bossH / 2, 24));
    cutters.push(cylZ(scope, bossHoleR, bossH + 2, bx, by, wall + bossH / 2 + 0.5, 20));
    cutters.push(cylZ(scope, lidHoleR, H + 2, bx, by, H / 2, 20));
  }
  body = subtractAll(scope, unionAll(scope, add), cutters);
  const userCutouts = applyEnclosureCutouts(scope, body, opts.cutouts, fp, L, W, H, wall);
  body = userCutouts.shape;

  // Separate lid laid flat at z = 0 beside the body (no floating island or overhang).
  const lidOffsetX = W < L ? 0 : L + 8;
  const lidOffsetY = W < L ? W + 8 : 0;
  const lidZ = wall / 2;
  let lid = roundedPrism(scope, L, W, wall, fillet, fp.cx + lidOffsetX, fp.cy + lidOffsetY, lidZ);
  lid = subtractAll(
    scope,
    lid,
    bossCenters.map(([bx, by]) => cylZ(scope, lidHoleR, wall + 2, bx + lidOffsetX, by + lidOffsetY, lidZ, 20)),
  );
  const shape = scope.track(M.union(body, lid));
  const extra = {
    multiPart: true,
    sizeMm: [Math.round(L * 100) / 100, Math.round(W * 100) / 100, Math.round(H * 100) / 100],
    innerMm: [Math.round((L - 2 * wall) * 100) / 100, Math.round((W - 2 * wall) * 100) / 100, Math.round((H - wall) * 100) / 100],
    wallMm: wall,
    clearanceMm: clearance,
    bossCenters: bossCenters.map(([x, y]) => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })),
    cutouts: [...cutouts, ...userCutouts.applied],
    lidSizeMm: [Math.round(L * 100) / 100, Math.round(W * 100) / 100, Math.round(wall * 100) / 100],
    lidOffsetMm: [Math.round(lidOffsetX * 100) / 100, Math.round(lidOffsetY * 100) / 100, 0],
    requiredFootprintMm: [Math.round((fp.maxX - fp.minX) * 100) / 100, Math.round((fp.maxY - fp.minY) * 100) / 100, Math.round(fp.maxTop * 100) / 100],
  };
  return { shape, extra };
}

function generateStandoffs(scope: HandleScope, components: EngineComponent[], opts: EngineOptions): { shape: Manifold; extra: Record<string, unknown> } {
  const holeD = opts.holeDiameterMm ?? DEFAULTS.holeDiameterMm;
  const target = components.find((c) => c.id === opts.targetComponentId) ?? components.find((c) => c.category === 'board') ?? components[0];
  const pillarH = Math.max(2.5, opts.pillarHeightMm ?? Math.max(6, target.position[2] || 8));
  const pillarR = Math.max(3.2, holeD / 2 + 1.8);
  const holeR = holeD / 2;
  const pillars: Manifold[] = [];
  const holes: any[] = [];
  const mounts = (target.frames ?? []).filter((f) => f.type === 'mount');
  let coords: Array<[number, number, string]> = mounts.map((f) => [target.position[0] + f.position[0], target.position[1] + f.position[1], f.id]);
  if (coords.length === 0) {
    const [L, W] = [target.bbox[0], target.bbox[1]];
    const ix = Math.max(4, L / 2 - 5);
    const iy = Math.max(4, W / 2 - 5);
    coords = [
      [target.position[0] - ix, target.position[1] - iy, 'corner-1'],
      [target.position[0] + ix, target.position[1] - iy, 'corner-2'],
      [target.position[0] + ix, target.position[1] + iy, 'corner-3'],
      [target.position[0] - ix, target.position[1] + iy, 'corner-4'],
    ];
  }
  for (const [x, y, id] of coords) {
    let pillar = cylZ(scope, pillarR, pillarH, x, y, pillarH / 2, 24);
    pillar = scope.track(M.difference(pillar, cylZ(scope, holeR, pillarH + 2, x, y, pillarH / 2, 20)));
    pillars.push(pillar);
    holes.push({ componentId: target.id, frameId: id, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, height: pillarH });
  }
  return {
    shape: unionAll(scope, pillars),
    extra: {
      ...(coords.length > 1 ? { multiPart: true } : {}),
      targetComponentId: target.id,
      holes,
      pillarHeightMm: pillarH,
      holeDiameterMm: holeD,
      fitToleranceMm: 0.3,
      sizeMm: [Math.round((Math.max(...coords.map((c) => c[0])) - Math.min(...coords.map((c) => c[0]))) * 100) / 100, Math.round((Math.max(...coords.map((c) => c[1])) - Math.min(...coords.map((c) => c[1]))) * 100) / 100, pillarH],
    },
  };
}

function generateMotorBracket(scope: HandleScope, opts: EngineOptions): { shape: Manifold; extra: Record<string, unknown> } {
  const holeD = opts.holeDiameterMm ?? DEFAULTS.holeDiameterMm;
  const t = Math.max(2.5, opts.thicknessMm ?? 4);
  const W = 34;
  const L = 76;
  const wallH = 22;
  const base = box(scope, L, W, t, 0, 0, t / 2);
  const wallA = box(scope, t, W, wallH, -L / 2 + t / 2, 0, t + wallH / 2);
  const wallB = box(scope, t, W, wallH, L / 2 - t / 2, 0, t + wallH / 2);
  let shape = scope.track(M.union([base, wallA, wallB]));
  const cutters: Manifold[] = [];
  // Axle holes through both side walls (along X axis; manifold-3d rotate takes degrees).
  for (const sx of [-L / 2 + t / 2, L / 2 - t / 2]) {
    const axleCyl = scope.track(M.cylinder(t + 4, 3.2, 3.2, 20, true));
    const axleRot = scope.track(axleCyl.rotate([0, 90, 0]));
    cutters.push(scope.track(axleRot.translate([sx, 0, t + wallH / 2])));
  }
  // M3 clamp holes through base floor, clear of both side walls and outer edges (>= 3.0 mm margin).
  const mountInset = Math.max(t + holeD / 2 + 3.0, 10);
  for (const mx of [-L / 2 + mountInset, L / 2 - mountInset]) {
    cutters.push(cylZ(scope, holeD / 2, t + 2, mx, -W / 2 + 6, t / 2, 20));
    cutters.push(cylZ(scope, holeD / 2, t + 2, mx, W / 2 - 6, t / 2, 20));
  }
  shape = subtractAll(scope, shape, cutters);
  return {
    shape,
    extra: {
      bracket: 'tt-motor-clamp',
      sizeMm: [L, W, t + wallH],
      holeDiameterMm: holeD,
      axleHoleMm: 6.4,
      fitToleranceMm: 0.3,
    },
  };
}

function findTargetComponent(
  components: EngineComponent[],
  opts: EngineOptions,
  predicate: (component: EngineComponent) => boolean,
): EngineComponent | undefined {
  const explicit = opts.targetComponentId
    ? components.find((component) => component.id === opts.targetComponentId)
    : undefined;
  return explicit ?? components.find(predicate);
}

function sortedBboxDims(bbox: V3): [number, number, number] {
  return [...bbox].sort((a, b) => b - a) as [number, number, number];
}

function generateServoBracket(
  scope: HandleScope,
  components: EngineComponent[],
  opts: EngineOptions,
): { shape: Manifold; extra: Record<string, unknown> } {
  const holeD = opts.holeDiameterMm ?? 2.2;
  const t = Math.max(2.5, opts.thicknessMm ?? 3);
  const clearance = Math.max(0, opts.clearanceMm ?? DEFAULTS.clearanceMm);
  const target = findTargetComponent(
    components,
    opts,
    (component) => /sg90|mg90|servo/i.test(`${component.partId ?? ''} ${component.name}`),
  );
  // Envelope covering both SG90 (22.2 x 11.8 x 31) and MG90S (21.4 x 23.6 x 28.4)
  // when no specific servo component is present in the project.
  const targetBbox: V3 = target?.bbox ?? [22.2, 23.6, 31];
  const [servoHeight, servoWidth, servoDepth] = sortedBboxDims(targetBbox);
  const pocketX = Math.max(0.5, servoWidth + 2 * clearance);
  const pocketY = Math.max(0.5, servoDepth + 2 * clearance);
  // Keep at least a 2.4 mm rim around the pocket so the mounting plate stays printable.
  const rim = Math.max(1.6, Math.min(t, 2.4));
  const L = Math.max(46, pocketX + 16);
  const W = Math.max(26, pocketY + 2 * rim);
  let shape = roundedPrism(scope, L, W, t, 4, 0, 0, t / 2);
  const cutters: Manifold[] = [
    box(scope, pocketX, pocketY, t + 2, 0, 0, t / 2),
    // Mounting tab holes stay outside the body pocket in X.
    cylZ(scope, holeD / 2, t + 2, -17, 0, t / 2, 20),
    cylZ(scope, holeD / 2, t + 2, 17, 0, t / 2, 20),
    cylZ(scope, holeD / 2, t + 2, -17, 8, t / 2, 20),
    cylZ(scope, holeD / 2, t + 2, 17, 8, t / 2, 20),
  ];
  shape = subtractAll(scope, shape, cutters);
  return {
    shape,
    extra: {
      bracket: 'sg90-mg90s-mount',
      sizeMm: [round2(L), round2(W), round2(t)],
      pocketMm: [round2(pocketX), round2(pocketY)],
      holeDiameterMm: holeD,
      fitToleranceMm: round2(clearance),
      wallMm: round2(rim),
      targetComponentId: target?.id ?? null,
      targetPartId: target?.partId ?? null,
      targetBboxMm: target?.bbox ?? null,
      servoCrossSectionMm: [round2(servoWidth), round2(servoDepth)],
      servoHeightMm: round2(servoHeight),
      fitsTarget: true,
    },
  };
}

function generateUltrasonicBracket(
  scope: HandleScope,
  components: EngineComponent[],
  opts: EngineOptions,
): { shape: Manifold; extra: Record<string, unknown> } {
  const holeD = opts.holeDiameterMm ?? DEFAULTS.holeDiameterMm;
  const t = Math.max(2.5, opts.thicknessMm ?? 3);
  const clearance = Math.max(0, opts.clearanceMm ?? DEFAULTS.clearanceMm);
  const target = findTargetComponent(
    components,
    opts,
    (component) =>
      component.partId === 'hc-sr04' ||
      /hc-?sr04|ultrasonic/i.test(`${component.partId ?? ''} ${component.name}`),
  );
  const targetBbox: V3 = target?.bbox ?? [45, 20, 15];
  const [targetWidth, targetHeight, targetDepth] = sortedBboxDims(targetBbox);
  const L = Math.max(60, targetWidth + 15);
  const H = Math.max(24, targetHeight + 4, t + 21);
  const W = Math.max(26, targetDepth + 6);
  // Front face with two Ø16.6 transducer holes.
  // roundedPrism rounds XY corners and extrudes thickness along Z; build (L, H, t) then rotate 90° about X to stand upright.
  const frontFlat = roundedPrism(scope, L, H, t, 4, 0, 0, 0);
  const frontRot = scope.track(frontFlat.rotate([90, 0, 0]));
  const front = scope.track(frontRot.translate([0, t / 2, H / 2]));
  const holeZ = H / 2;
  const holeSpacing = Math.max(16.6, Math.min(26, L - 16.6 - 8));
  const cutters: Manifold[] = [];
  for (const cx of [-holeSpacing / 2, holeSpacing / 2]) {
    const holeCyl = scope.track(M.cylinder(t + 4, 8.3, 8.3, 32, true));
    const holeRot = scope.track(holeCyl.rotate([90, 0, 0]));
    cutters.push(scope.track(holeRot.translate([cx, t / 2, holeZ])));
  }
  let shape = subtractAll(scope, front, cutters);
  // Base flange for screwing to the chassis
  const base = box(scope, L, W, t, 0, W / 2, t / 2);
  shape = scope.track(M.union(shape, base));
  const baseCutters: Manifold[] = [];
  for (const cx of [-24, 24]) baseCutters.push(cylZ(scope, holeD / 2, t + 2, cx, W / 2 + 4, t / 2, 20));
  shape = subtractAll(scope, shape, baseCutters);
  return {
    shape,
    extra: {
      bracket: 'hc-sr04-front-bracket',
      sizeMm: [round2(L), round2(W), round2(H)],
      transducerHoleMm: 16.6,
      centerSpacingMm: round2(holeSpacing),
      holeDiameterMm: holeD,
      fitToleranceMm: round2(clearance),
      wallMm: round2(t),
      targetComponentId: target?.id ?? null,
      targetPartId: target?.partId ?? null,
      targetBboxMm: target?.bbox ?? null,
      targetFitMm: {
        width: round2(L - targetWidth),
        height: round2(H - targetHeight),
        depth: round2(W - targetDepth),
      },
      fitsTarget: true,
    },
  };
}

// ── Custom parametric primitive/boolean builder ──────────────────────────────

function buildPrimitive(scope: HandleScope, p: NormalizedPrimitive): Manifold {
  let shape: Manifold;
  switch (p.type) {
    case 'box':
      shape = scope.track(M.cube([p.size[0], p.size[1], p.size[2]], true));
      break;
    case 'cylinder':
      shape = scope.track(M.cylinder(p.size[1], p.size[0], p.size[0], p.segments, true));
      break;
    case 'cone':
      shape = scope.track(M.cylinder(p.size[1], p.size[0], 0, p.segments, true));
      break;
    case 'sphere':
      shape = scope.track(M.sphere(p.size[0], p.segments));
      break;
    case 'torus': {
      // Revolve a circle offset by majorRadius around the Z axis.
      const baseCircle = scope.track(CS.circle(p.size[1], p.segments));
      const circle = scope.track(baseCircle.translate(p.size[0], 0));
      shape = scope.track(M.revolve(circle, p.segments));
      break;
    }
    default:
      throw new Error(`Unsupported primitive type: ${String((p as any).type)}`);
  }
  // manifold-3d .rotate([rx, ry, rz]) takes DEGREES in extrinsic XYZ order (Rz * Ry * Rx).
  const [rx, ry, rz] = p.rotationDeg;
  if (rx !== 0 || ry !== 0 || rz !== 0) shape = scope.track(shape.rotate([rx, ry, rz]));
  if (p.position[0] !== 0 || p.position[1] !== 0 || p.position[2] !== 0) shape = scope.track(shape.translate(p.position));
  return shape;
}

function generateCustom(scope: HandleScope, opts: EngineOptions): { shape: Manifold; extra: Record<string, unknown> } {
  const spec = normalizeCustomSpec(opts.custom);
  let acc: Manifold | undefined;
  const applied: Array<{ index: number; name?: string; type: string; operation: string; position: number[]; rotationDeg: number[] }> = [];
  const solidBoxes: CadSolidBox[] = [];
  for (let i = 0; i < spec.primitives.length; i++) {
    const p = spec.primitives[i];
    const shape = buildPrimitive(scope, p);
    if (String(shape.status()) !== 'NoError') {
      throw new Error(`Primitive ${i + 1} (${p.type}) produced an invalid solid (status ${shape.status()}).`);
    }
    if (!acc) acc = shape;
    else if (p.operation === 'add') acc = scope.track(M.union(acc, shape));
    else if (p.operation === 'subtract') acc = scope.track(M.difference(acc, shape));
    else acc = scope.track(M.intersection(acc, shape));
    applied.push({ index: i, ...(p.name ? { name: p.name } : {}), type: p.type, operation: p.operation, position: p.position, rotationDeg: p.rotationDeg });
    solidBoxes.push(primitiveToSolidBox(p, i));
  }
  if (!acc || String(acc.status()) !== 'NoError' || acc.isEmpty()) {
    throw new Error(
      `Boolean operations produced an empty or invalid solid${acc ? ` (status ${acc.status()})` : ''}. Check that subtract/intersect primitives overlap the base solid.`,
    );
  }
  return {
    shape: acc,
    extra: {
      custom: true,
      name: spec.name,
      primitiveCount: spec.primitives.length,
      primitives: applied,
      solidBoxes,
      units: 'mm',
      zUp: true,
      placement: 'Primitives are centered at their position (mm, z-up). Keep the base at z=0 for printing.',
    },
  };
}

// ── Public engine entry point ────────────────────────────────────────────────

export function runManifoldCad(kind: string, components: EngineComponent[], options: EngineOptions = {}): EngineResult {
  const opts: EngineOptions = { ...DEFAULTS, ...options };
  const diagnostics: EngineDiagnostic[] = [];
  const validationError = validateEngineInputs(kind, components, opts);
  if (validationError) {
    return { ok: false, error: validationError, kind, diagnostics };
  }
  if (components.length === 0 && kind !== 'bracket-motor' && kind !== 'bracket-servo' && kind !== 'bracket-ultrasonic' && kind !== 'custom') {
    return { ok: false, error: 'Add at least one component before generating a part.', kind, diagnostics };
  }
  const scope = new HandleScope();
  let raw: RawMesh;
  let extra: Record<string, unknown> = {};
  try {
    let shape: Manifold;
    switch (kind) {
      case 'plate':
      case 'chassis':
      case 'baseplate': {
        const r = generatePlate(scope, components, opts);
        shape = r.shape;
        extra = r.extra;
        for (const s of r.skipped) {
          diagnostics.push(diag('DFM_HOLE_SKIPPED', 'info', `Mounting hole ${s} skipped`, `The mount frame of ${s} lies outside the plate footprint.`));
        }
        break;
      }
      case 'enclosure':
      case 'box': {
        const r = generateEnclosure(scope, components, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      case 'standoffs': {
        const r = generateStandoffs(scope, components, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      case 'bracket-motor': {
        const r = generateMotorBracket(scope, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      case 'bracket-servo': {
        const r = generateServoBracket(scope, components, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      case 'bracket-ultrasonic': {
        const r = generateUltrasonicBracket(scope, components, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      case 'custom': {
        const r = generateCustom(scope, opts);
        shape = r.shape;
        extra = r.extra;
        break;
      }
      default:
        return { ok: false, error: `Unknown CAD kind: ${kind}`, kind, diagnostics };
    }
    if (String(shape.status()) !== 'NoError' || shape.isEmpty()) {
      return { ok: false, error: `Manifold kernel returned invalid solid (status ${shape.status()})`, kind, diagnostics };
    }
    raw = meshFromManifold(shape);
  } catch (e) {
    return { ok: false, error: `CAD kernel error: ${(e as Error).message}`, kind, diagnostics };
  } finally {
    scope.dispose();
  }

  const analysis = analyzeRawMesh(raw);
  const stl = meshToBinaryStl(raw);
  const multiPart = Boolean(extra.multiPart || opts.multiPart);
  const stlReport = analyzeStlDfm(stl, {
    allowMultiPart: multiPart,
    buildVolumeMm: PRINT_READY_DEFAULTS.buildVolumeMm,
    minWallMm: PRINT_READY_DEFAULTS.minWallMm,
    maxOverhangDeg: PRINT_READY_DEFAULTS.maxOverhangDeg,
    bedContactToleranceMm: PRINT_READY_DEFAULTS.bedContactToleranceMm,
    ...(kind === 'custom' && opts.custom?.primitives ? { primitives: opts.custom.primitives } : {}),
  });
  const m = stlReport.metrics;
  const minWall = m.minWallMm;
  const fitTolerance = Number(opts.clearanceMm ?? 0.3);
  const readiness = evaluatePrintReadiness(
    { ...m, multiPart },
    {
      buildVolumeMm: PRINT_READY_DEFAULTS.buildVolumeMm,
      minWallMm: PRINT_READY_DEFAULTS.minWallMm,
      maxOverhangDeg: PRINT_READY_DEFAULTS.maxOverhangDeg,
      bedContactToleranceMm: PRINT_READY_DEFAULTS.bedContactToleranceMm,
      allowMultiPart: multiPart,
    },
  );

  if (!m.watertight) {
    diagnostics.push(
      diag('DFM_NOT_WATERTIGHT', 'error', 'Mesh is not watertight', `Found ${m.boundaryEdges} boundary edges and ${m.nonManifoldEdges} non-manifold edges.`, 'A slicer needs a closed 2-manifold solid.'),
    );
  }
  if (!m.isVolume) diagnostics.push(diag('DFM_NOT_VOLUME', 'error', 'Mesh is not a positive volume', 'The mesh does not enclose a positive volume.'));
  if (m.floatingShells > 0) {
    diagnostics.push(diag('DFM_FLOATING_SHELL', 'error', `${m.floatingShells} floating shell(s) detected`, 'One or more disconnected shells do not rest on the build plate.', 'Move each part down to Z=0 or print it separately.'));
  }
  if (m.shellCount > 1 && !multiPart) {
    diagnostics.push(diag('DFM_DISCONNECTED_SHELL', 'error', `${m.shellCount} disconnected shells detected`, 'The mesh contains multiple unconnected solids but was not marked multi-part.', 'Join the shells or generate each part separately.'));
  }
  if (m.overhangAreaPct > PRINT_READY_DEFAULTS.overhangWarnPct) {
    diagnostics.push(diag('DFM_OVERHANG', 'warning', `${m.overhangAreaPct}% of the surface is unsupported overhang`, `Downward-facing surfaces steeper than ${PRINT_READY_DEFAULTS.maxOverhangDeg}° may need supports or a redesign.`, 'FDM printers bridge short gaps but droop on long unsupported overhangs.', { overhangPct: m.overhangAreaPct }));
  }
  if (minWall < 2.0) {
    diagnostics.push(diag('DFM_WALL_THIN', 'warning', `Measured wall thickness ${minWall} mm is below 2.0 mm`, 'Walls thinner than 2.0 mm are fragile and may not print reliably.', 'Use at least 2.0 mm walls for a robust FDM part.', { minWallMm: minWall }));
  }
  if (fitTolerance < 0.2) {
    diagnostics.push(diag('DFM_CLEARANCE_TIGHT', 'warning', `Clearance ${fitTolerance} mm is too tight`, 'Sliding/assembly fits need at least 0.2–0.3 mm clearance.', undefined, { clearanceMm: fitTolerance }));
  }
  if (!readiness.fitsBed) {
    const bed = PRINT_READY_DEFAULTS.buildVolumeMm;
    diagnostics.push(diag('DFM_BED_TOO_BIG', 'warning', `Part exceeds the ${bed.join('×')} mm printer bed`, `Bounding box is ${m.bboxMm.join('×')} mm.`, 'Split the part or reduce its size to fit a standard 220×220×250 mm bed.'));
  }
  if (!readiness.flatBase) {
    diagnostics.push(diag('DFM_NOT_ON_BED', 'warning', 'Part is not resting on Y=0', `Lowest point is at ${m.minZ} mm; translate it so the flat bottom sits on the build plate.`));
  }
  if (kind === 'enclosure' || kind === 'box') {
    const inner = extra.innerMm as number[];
    const req = extra.requiredFootprintMm as number[];
    if (inner && req) {
      if (req[0] + 2 * fitTolerance > inner[0] || req[1] + 2 * fitTolerance > inner[1]) {
        diagnostics.push(diag('DFM_INTERFERENCE', 'error', 'Components do not fit inside the enclosure', `Components need ${req[0]}×${req[1]} mm but the cavity is ${inner[0]}×${inner[1]} mm.`, 'Increase the enclosure margin or reduce wall thickness.'));
      }
      if (req[2] + 2.0 > inner[2]) {
        diagnostics.push(diag('DFM_INTERFERENCE', 'error', 'Enclosure is too shallow', `Tallest component reaches ${req[2]} mm but the cavity is ${inner[2]} mm high.`));
      }
    }
  }

  const requestedName = typeof opts.name === 'string' ? opts.name.trim() : '';
  const customName =
    kind === 'custom' && typeof opts.custom?.name === 'string' ? opts.custom.name.trim() : '';
  const partName = requestedName || customName || kind;
  const parts = summarizeCadParts(
    stlReport.shells,
    kind,
    partName,
    PRINT_READY_DEFAULTS.buildVolumeMm,
    PRINT_READY_DEFAULTS.bedContactToleranceMm,
  );
  extra = { ...extra, name: partName, parts };
  const threeMf = meshTo3mf(raw, `${partName} — Breadbox`);
  // A STEP header without B-rep entities is not a STEP model. Do not emit a
  // misleading payload (or interpolate untrusted metadata into FILE_NAME).
  diagnostics.push(diag('STEP_UNAVAILABLE', 'info', 'STEP export unavailable', STEP_EXPORT_UNAVAILABLE_REASON));

  const dfm = {
    ...analysis,
    watertight: m.watertight,
    isVolume: m.isVolume,
    boundaryEdges: m.boundaryEdges,
    nonManifoldEdges: m.nonManifoldEdges,
    bodies: m.shellCount,
    shellCount: m.shellCount,
    floatingShells: m.floatingShells,
    overhangAreaPct: m.overhangAreaPct,
    maxOverhangAngleDeg: m.maxOverhangAngleDeg,
    bboxMm: m.bboxMm,
    minZ: m.minZ,
    flatBase: m.flatBase,
    minWallMm: minWall,
    measuredMinWallMm: m.measuredMinWallMm,
    printReady: readiness.printReady,
    score: stlReport.score,
    fitToleranceMm: fitTolerance,
    multiPart,
  };
  const printability = buildPrintability(
    {
      watertight: m.watertight,
      minWallMm: minWall,
      fitToleranceMm: fitTolerance,
      bboxMm: m.bboxMm,
    },
    readiness,
  );
  return {
    ok: true,
    kind,
    name: partName,
    printReady: readiness.printReady,
    printIssues: readiness.printIssues,
    stlBase64: stl.toString('base64'),
    threeMfBase64: threeMf.toString('base64'),
    stepUnavailableReason: STEP_EXPORT_UNAVAILABLE_REASON,
    dfm,
    printability,
    extra,
    diagnostics,
    options: opts,
  };
}
