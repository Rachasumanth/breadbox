import * as THREE from 'three/webgpu';
import { Fn, Loop, If, float, instancedArray, instanceIndex, max, min, select, uniform } from 'three/tsl';
import { obstacleQuat, type ArenaSpec, type Collider } from '@breadbox/digital-twin';

const MAX_RAYS = 128;
const MAX_COLLIDERS = 24;

interface RayInput {
  origin: [number, number, number];
  dir: [number, number, number];
  maxDist: number;
}

/** Conservative world AABB for a collider (yaw/tilt aware for boxes). */
function colliderAabb(c: Collider): { center: [number, number, number]; half: [number, number, number] } {
  if (c.kind === 'cylinder') {
    return { center: c.center, half: [c.radius, c.radius, c.halfHeight] };
  }
  // rotate the 8 corners by the collider quaternion
  const q = c.quat;
  const [w, x, y, z] = q;
  const rotate = (v: [number, number, number]): [number, number, number] => {
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  };
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = rotate([sx * c.half[0], sy * c.half[1], sz * c.half[2]]);
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]);
        maxY = Math.max(maxY, p[1]);
        minZ = Math.min(minZ, p[2]);
        maxZ = Math.max(maxZ, p[2]);
      }
    }
  }
  return {
    center: [c.center[0], c.center[1], c.center[2]],
    half: [(maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2],
  };
}

/**
 * Batched sensor raycasting on the GPU with TSL compute shaders (WebGPU).
 * Casts up to 128 rays against AABB-approximated arena colliders and returns
 * hit distances for high-rate scan/depth visualisation.  Numeric sensor values
 * in the physics loop always come from the exact analytic raycast in the
 * worker; when WebGPU is unavailable this class stays disabled and the UI
 * draws the worker's exact rays instead.
 */
export class GpuRaycastBatch {
  available = false;
  reason = 'WebGPU not available';
  private renderer: any;
  private rayOrigin: any;
  private rayDir: any;
  private rayMax: any;
  private rayHit: any;
  private colCenter: any;
  private colHalf: any;
  private uRayCount: any;
  private uColCount: any;
  private kernel: any = null;
  private colliderCount = 0;

  constructor(renderer: any) {
    this.renderer = renderer;
    try {
      const backend = renderer?.backend;
      if (!backend?.isWebGPUBackend) {
        this.reason = 'WebGL2 fallback active — using CPU raycast';
        return;
      }
      this.rayOrigin = instancedArray(MAX_RAYS, 'vec3');
      this.rayDir = instancedArray(MAX_RAYS, 'vec3');
      this.rayMax = instancedArray(MAX_RAYS, 'float');
      this.rayHit = instancedArray(MAX_RAYS, 'float');
      this.colCenter = instancedArray(MAX_COLLIDERS, 'vec3');
      this.colHalf = instancedArray(MAX_COLLIDERS, 'vec3');
      this.uRayCount = uniform(0);
      this.uColCount = uniform(0);

      const rayOrigin = this.rayOrigin;
      const rayDir = this.rayDir;
      const rayMax = this.rayMax;
      const rayHit = this.rayHit;
      const colCenter = this.colCenter;
      const colHalf = this.colHalf;
      const uRayCount = this.uRayCount;
      const uColCount = this.uColCount;

      const kernelFn = Fn(() => {
        const idx = instanceIndex;
        const o = rayOrigin.element(idx);
        const d = rayDir.element(idx);
        const md = rayMax.element(idx);
        const best = float(1e9).toVar();
        If(idx.lessThan(uRayCount), () => {
          // ground plane z = 0
          If(d.z.lessThan(-1e-5), () => {
            const tg = o.z.negate().div(d.z);
            If(tg.greaterThan(0).and(tg.lessThan(best)), () => {
              best.assign(tg);
            });
          });
          // axis-aligned box colliders (slab test)
          Loop(MAX_COLLIDERS, ({ i }: any) => {
            If(i.lessThan(uColCount), () => {
              const c = colCenter.element(i);
              const h = colHalf.element(i);
              const inv: any = float(1).div(select(d.abs().lessThan(1e-6), float(1e-6), d) as any);
              const t1: any = c.sub(h).sub(o).mul(inv);
              const t2: any = c.add(h).sub(o).mul(inv);
              const tsmall: any = min(t1, t2) as any;
              const tbig: any = max(t1, t2) as any;
              const tmin: any = max(max(tsmall.x, tsmall.y) as any, tsmall.z) as any;
              const tmax: any = min(min(tbig.x, tbig.y) as any, tbig.z) as any;
              const hit: any = tmax.greaterThanEqual(max(tmin, 0) as any);
              const t: any = select(tmin.greaterThan(0) as any, tmin, float(0)) as any;
              If(hit.and(t.greaterThan(0)).and(t.lessThan(best)), () => {
                best.assign(t);
              });
            });
          });
          rayHit.element(idx).assign(min(best, md));
        }).Else(() => {
          rayHit.element(idx).assign(md);
        });
      });
      this.kernel = kernelFn().compute(MAX_RAYS);
      this.available = true;
      this.reason = 'TSL compute raycast active';
    } catch (e) {
      this.available = false;
      this.reason = `TSL compute init failed: ${(e as Error).message}`;
    }
  }

  private writeArray(node: any, data: Float32Array): boolean {
    try {
      const target = node?.value;
      const arr = target?.array ?? target;
      if (arr && typeof arr.set === 'function') {
        arr.set(data);
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  }

  setColliders(colliders: Collider[]): void {
    if (!this.available) return;
    const n = Math.min(MAX_COLLIDERS, colliders.length);
    const centers = new Float32Array(MAX_COLLIDERS * 3);
    const halves = new Float32Array(MAX_COLLIDERS * 3);
    for (let i = 0; i < n; i++) {
      const aabb = colliderAabb(colliders[i]);
      centers.set(aabb.center, i * 3);
      halves.set(aabb.half, i * 3);
    }
    this.writeArray(this.colCenter, centers);
    this.writeArray(this.colHalf, halves);
    this.uColCount.value = n;
    this.colliderCount = n;
  }

  /** Run a batch of rays on the GPU; returns hit distances (m) or null if unavailable/failed. */
  async run(rays: RayInput[]): Promise<Float32Array | null> {
    if (!this.available || this.colliderCount === 0) return null;
    try {
      const n = Math.min(MAX_RAYS, rays.length);
      const origins = new Float32Array(MAX_RAYS * 3);
      const dirs = new Float32Array(MAX_RAYS * 3);
      const maxes = new Float32Array(MAX_RAYS);
      for (let i = 0; i < n; i++) {
        origins.set(rays[i].origin, i * 3);
        dirs.set(rays[i].dir, i * 3);
        maxes[i] = rays[i].maxDist;
      }
      this.writeArray(this.rayOrigin, origins);
      this.writeArray(this.rayDir, dirs);
      this.writeArray(this.rayMax, maxes);
      this.uRayCount.value = n;
      await this.renderer.computeAsync(this.kernel);
      const ab = await this.renderer.getArrayBufferAsync(this.rayHit.value);
      return new Float32Array(ab).slice(0, n);
    } catch {
      this.available = false;
      this.reason = 'TSL compute failed at runtime — using CPU raycast';
      return null;
    }
  }

  /** Build a horizontal scan fan for visualising the GPU depth buffer. */
  static fanRays(origin: [number, number, number], yaw: number, count: number, maxDist: number, fovRad = Math.PI): RayInput[] {
    const out: RayInput[] = [];
    for (let i = 0; i < count; i++) {
      const a = yaw + (count === 1 ? 0 : (i / (count - 1) - 0.5) * fovRad);
      out.push({ origin, dir: [Math.cos(a), Math.sin(a), 0], maxDist });
    }
    return out;
  }
}

/** Build AABB colliders from arena obstacles (exposed for tests/debug). */
export function arenaColliderAabbs(arena: ArenaSpec): Array<{ center: [number, number, number]; half: [number, number, number] }> {
  return arena.obstacles.map((o) => {
    if (o.kind === 'cylinder') {
      return { center: o.position, half: [Math.max(o.size[0], o.size[1]) / 2, Math.max(o.size[0], o.size[1]) / 2, o.size[2] / 2] };
    }
    const q = obstacleQuat(o);
    const [w, x, y, z] = q;
    const rotate = (v: [number, number, number]): [number, number, number] => {
      const tx = 2 * (y * v[2] - z * v[1]);
      const ty = 2 * (z * v[0] - x * v[2]);
      const tz = 2 * (x * v[1] - y * v[0]);
      return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
    };
    const h = [o.size[0] / 2, o.size[1] / 2, o.size[2] / 2] as [number, number, number];
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const p = rotate([sx * h[0], sy * h[1], sz * h[2]]);
      mx = Math.max(mx, Math.abs(p[0]));
      my = Math.max(my, Math.abs(p[1]));
      mz = Math.max(mz, Math.abs(p[2]));
    }
    return { center: o.position, half: [mx, my, mz] };
  });
}
