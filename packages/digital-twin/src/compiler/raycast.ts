import type { ArenaObstacle, ArenaSpec, Quat, Vec3 } from './schema.js';
import { obstacleQuat } from './arena.js';

/**
 * Analytic raycasting against the shared arena spec.  Mirrored 1:1 in Python
 * (`backend/rl_engine/rl_engine/raycast.py`) and locked with parity fixtures.
 * Coordinate frame: X forward, Y left, Z up; units are meters.
 */

export function quatConj(q: Quat): Quat {
  return [q[0], -q[1], -q[2], -q[3]];
}

export function quatMul(a: Quat, b: Quat): Quat {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
}

export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

export function quatFromYaw(yaw: number): Quat {
  return [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
}

export function normalizeQuat(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function normalize3(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

export type Collider =
  | {
      id: string;
      kind: 'box';
      center: Vec3;
      half: Vec3;
      quat: Quat;
      friction: number;
      reflectance: number;
      yaw: number;
    }
  | {
      id: string;
      kind: 'cylinder';
      center: Vec3;
      radius: number;
      halfHeight: number;
      quat: Quat;
      friction: number;
      reflectance: number;
      yaw: number;
    };

export interface RayHit {
  hit: boolean;
  distance: number;
  point: Vec3;
  normal: Vec3;
  colliderId: string | null;
  surface: 'ground' | 'obstacle' | 'none';
  friction?: number;
  reflectance?: number;
}

function obstacleToCollider(o: ArenaObstacle, arena: ArenaSpec): Collider {
  const friction = o.friction ?? arena.ground.friction;
  const reflectance = o.reflectance ?? 0.5;
  if (o.kind === 'cylinder') {
    return {
      id: o.id,
      kind: 'cylinder',
      center: o.position,
      radius: Math.max(o.size[0], o.size[1]) / 2,
      halfHeight: o.size[2] / 2,
      quat: quatFromYaw(o.yaw ?? 0),
      friction,
      reflectance,
      yaw: o.yaw ?? 0,
    };
  }
  return {
    id: o.id,
    kind: 'box',
    center: o.position,
    half: [o.size[0] / 2, o.size[1] / 2, o.size[2] / 2],
    quat: obstacleQuat(o),
    friction,
    reflectance,
    yaw: o.yaw ?? 0,
  };
}

export function arenaToColliders(arena: ArenaSpec): Collider[] {
  return arena.obstacles.map((o) => obstacleToCollider(o, arena));
}

/** Ray vs oriented box. Returns entry distance (>= 0) and world normal, or null. */
function rayBox(origin: Vec3, dir: Vec3, c: Extract<Collider, { kind: 'box' }>, maxDist: number): { t: number; normal: Vec3 } | null {
  const inv = quatConj(c.quat);
  const rel: Vec3 = [origin[0] - c.center[0], origin[1] - c.center[1], origin[2] - c.center[2]];
  const o = quatRotate(inv, rel);
  const d = quatRotate(inv, dir);
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis = -1;
  let sign = 0;
  for (let i = 0; i < 3; i++) {
    const oi = o[i];
    const di = d[i];
    const hi = c.half[i];
    if (Math.abs(di) < 1e-9) {
      if (oi < -hi || oi > hi) return null;
      continue;
    }
    let t1 = (-hi - oi) / di;
    let t2 = (hi - oi) / di;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis < 0 || tmax < 0) return null;
  const t = tmin >= 0 ? tmin : 0;
  if (t > maxDist) return null;
  const localNormal: Vec3 = [0, 0, 0];
  localNormal[axis] = sign;
  const normal = quatRotate(c.quat, localNormal);
  return { t, normal };
}

/** Ray vs finite cylinder (axis local Z). */
function rayCylinder(origin: Vec3, dir: Vec3, c: Extract<Collider, { kind: 'cylinder' }>, maxDist: number): { t: number; normal: Vec3 } | null {
  const inv = quatConj(c.quat);
  const rel: Vec3 = [origin[0] - c.center[0], origin[1] - c.center[1], origin[2] - c.center[2]];
  const o = quatRotate(inv, rel);
  const d = quatRotate(inv, dir);
  let bestT = Infinity;
  let bestNormal: Vec3 | null = null;
  const r = c.radius;
  const hh = c.halfHeight;
  const a = d[0] * d[0] + d[1] * d[1];
  const b = 2 * (o[0] * d[0] + o[1] * d[1]);
  const cc = o[0] * o[0] + o[1] * o[1] - r * r;
  if (a > 1e-12) {
    const disc = b * b - 4 * a * cc;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
        if (t < 0 || t > maxDist) continue;
        const z = o[2] + t * d[2];
        if (z >= -hh && z <= hh) {
          const nx = (o[0] + t * d[0]) / r;
          const ny = (o[1] + t * d[1]) / r;
          const n = normalize3([nx, ny, 0]);
          if (t < bestT) {
            bestT = t;
            bestNormal = quatRotate(c.quat, n);
          }
          break;
        }
      }
    }
  }
  // caps
  if (Math.abs(d[2]) > 1e-9) {
    for (const zc of [hh, -hh]) {
      const t = (zc - o[2]) / d[2];
      if (t < 0 || t > maxDist) continue;
      const x = o[0] + t * d[0];
      const y = o[1] + t * d[1];
      if (x * x + y * y <= r * r && t < bestT) {
        const nLocal: Vec3 = [0, 0, zc > 0 ? 1 : -1];
        bestT = t;
        bestNormal = quatRotate(c.quat, nLocal);
      }
    }
  }
  return bestNormal ? { t: bestT, normal: bestNormal } : null;
}

/** Ground surface (friction/reflectance) at world (x, y), considering patches on top of the base ground. */
export function surfaceAt(arena: ArenaSpec, x: number, y: number): { friction: number; reflectance: number; patchId: string | null; label?: string } {
  // later patches win if overlapping
  for (let i = arena.patches.length - 1; i >= 0; i--) {
    const p = arena.patches[i];
    const dx = x - p.position[0];
    const dy = y - p.position[1];
    const c = Math.cos(-p.yaw);
    const s = Math.sin(-p.yaw);
    const lx = dx * c - dy * s;
    const ly = dx * s + dy * c;
    if (Math.abs(lx) <= p.size[0] / 2 && Math.abs(ly) <= p.size[1] / 2) {
      return { friction: p.friction, reflectance: p.reflectance, patchId: p.id, ...(p.label ? { label: p.label } : {}) };
    }
  }
  return { friction: arena.ground.friction, reflectance: arena.ground.reflectance, patchId: null };
}

export interface RaycastOptions {
  /** Include the ground plane as a hit surface (default true). */
  includeGround?: boolean;
}

export function raycastArena(
  arena: ArenaSpec,
  origin: Vec3,
  dir: Vec3,
  maxDist = 10,
  opts: RaycastOptions = {},
  colliders?: Collider[],
): RayHit {
  const d = normalize3(dir);
  let best: RayHit = {
    hit: false,
    distance: maxDist,
    point: [origin[0] + d[0] * maxDist, origin[1] + d[1] * maxDist, origin[2] + d[2] * maxDist],
    normal: [-d[0], -d[1], -d[2]],
    colliderId: null,
    surface: 'none',
  };
  const includeGround = opts.includeGround !== false;
  if (includeGround && d[2] < -1e-9) {
    const t = -origin[2] / d[2];
    if (t >= 0 && t <= maxDist) {
      const px = origin[0] + d[0] * t;
      const py = origin[1] + d[1] * t;
      const surf = surfaceAt(arena, px, py);
      best = {
        hit: true,
        distance: t,
        point: [px, py, 0],
        normal: [0, 0, 1],
        colliderId: surf.patchId,
        surface: 'ground',
        friction: surf.friction,
        reflectance: surf.reflectance,
      };
    }
  }
  const list = colliders ?? arenaToColliders(arena);
  for (const c of list) {
    const hit = c.kind === 'box' ? rayBox(origin, d, c, best.hit ? best.distance : maxDist) : rayCylinder(origin, d, c, best.hit ? best.distance : maxDist);
    if (hit && (!best.hit || hit.t < best.distance)) {
      best = {
        hit: true,
        distance: hit.t,
        point: [origin[0] + d[0] * hit.t, origin[1] + d[1] * hit.t, origin[2] + d[2] * hit.t],
        normal: hit.normal,
        colliderId: c.id,
        surface: 'obstacle',
        friction: c.friction,
        reflectance: c.reflectance,
      };
    }
  }
  return best;
}

export interface UltrasonicParams {
  fovDeg: number;
  rayCount: number;
  minM: number;
  maxM: number;
  noiseSigmaM: number;
  latencyMs: number;
}

export function defaultUltrasonicParams(): UltrasonicParams {
  return { fovDeg: 15, rayCount: 9, minM: 0.02, maxM: 4.0, noiseSigmaM: 0.004, latencyMs: 30 };
}

/** Deterministic standard normal from uniform rng (Box-Muller). */
export function gaussian(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Build local ray directions (sensor frame: +X forward, Y left, Z up) for an ultrasonic cone. */
export function ultrasonicRayDirs(p: Pick<UltrasonicParams, 'fovDeg' | 'rayCount'>): Vec3[] {
  const n = Math.max(1, Math.floor(p.rayCount));
  if (n === 1) return [[1, 0, 0]];
  const halfH = ((p.fovDeg / 2) * Math.PI) / 180;
  const halfV = halfH * 0.5;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const dirs: Vec3[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (dirs.length >= n) break;
      const fy = cols === 1 ? 0 : (c / (cols - 1)) * 2 - 1;
      const fp = rows === 1 ? 0 : (r / (rows - 1)) * 2 - 1;
      const yaw = fy * halfH;
      const pitch = fp * halfV;
      dirs.push(normalize3([Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)]));
    }
  }
  return dirs;
}

export interface UltrasonicReading {
  /** Measured distance in meters (clamped, with optional noise). */
  distanceM: number;
  /** Raw (noise-free) nearest distance in meters, clamped. */
  rawM: number;
  hit: boolean;
  /** Closest obstacle id, if any. */
  colliderId: string | null;
  /** Individual ray hit distances (meters, maxM when no hit). */
  rays: number[];
}

/**
 * Cast an ultrasonic cone from `origin` with sensor orientation `quat` (+X forward).
 * Ground-plane hits are ignored (a horizontal ultrasonic sensor does not range the floor).
 */
export function castUltrasonic(
  arena: ArenaSpec,
  origin: Vec3,
  quat: Quat,
  params: UltrasonicParams,
  rng?: () => number,
  colliders?: Collider[],
): UltrasonicReading {
  const dirs = ultrasonicRayDirs(params);
  const list = colliders ?? arenaToColliders(arena);
  let minD = params.maxM;
  let closest: string | null = null;
  let hit = false;
  const rays: number[] = [];
  for (const local of dirs) {
    const worldDir = quatRotate(quat, local);
    const h = raycastArena(arena, origin, worldDir, params.maxM, { includeGround: false }, list);
    const d = h.hit ? Math.max(params.minM, Math.min(params.maxM, h.distance)) : params.maxM;
    rays.push(d);
    if (h.hit && h.distance < minD) {
      minD = h.distance;
      closest = h.colliderId;
      hit = true;
    }
  }
  const rawM = Math.max(params.minM, Math.min(params.maxM, hit ? minD : params.maxM));
  let distanceM = rawM;
  if (rng && params.noiseSigmaM > 0) {
    distanceM = rawM + gaussian(rng) * params.noiseSigmaM;
    distanceM = Math.max(params.minM, Math.min(params.maxM, distanceM));
  }
  return { distanceM, rawM, hit, colliderId: closest, rays };
}

export interface IrLineParams {
  threshold: number;
  digitalHighOnDark: boolean;
}

export function defaultIrLineParams(): IrLineParams {
  return { threshold: 0.5, digitalHighOnDark: true };
}

export interface IrLineReading {
  reflectance: number;
  /** Digital output level (1 = HIGH). */
  digital: number;
  patchId: string | null;
  label?: string;
}

/** Downward-looking IR reflectance sensor: reads the ground/line patch under its world XY. */
export function castIrLine(arena: ArenaSpec, origin: Vec3, params: IrLineParams = defaultIrLineParams()): IrLineReading {
  const surf = surfaceAt(arena, origin[0], origin[1]);
  const dark = surf.reflectance < params.threshold;
  const digital = params.digitalHighOnDark ? (dark ? 1 : 0) : dark ? 0 : 1;
  return { reflectance: surf.reflectance, digital, patchId: surf.patchId, ...(surf.label ? { label: surf.label } : {}) };
}
