import loadMujoco from '@mujoco/mujoco';
import type { DigitalTwinManifest, Vec3, Quat } from '@breadbox/digital-twin';

export type MujocoModule = Awaited<ReturnType<typeof loadMujoco>>;
type RobotModel = DigitalTwinManifest['robot'];

export interface Pose {
  pos: Vec3;
  quat: Quat;
}

/** R = Rz(yaw) * Ry(pitch) * Rx(roll) as [w,x,y,z] quaternion. */
function eulerToQuatWxyz(yaw: number, pitch: number, roll: number): Quat {
  const cz = Math.cos(yaw / 2);
  const sz = Math.sin(yaw / 2);
  const cy = Math.cos(pitch / 2);
  const sy = Math.sin(pitch / 2);
  const cx = Math.cos(roll / 2);
  const sx = Math.sin(roll / 2);
  return [
    cz * cy * cx + sz * sy * sx,
    cz * cy * sx - sz * sy * cx,
    cz * sy * cx + sz * cy * sx,
    sz * cy * cx - cz * sy * sx,
  ];
}

/**
 * Thin, allocation-conscious wrapper around the official MuJoCo WASM bindings.
 * One instance owns one compiled MjModel + MjData pair; call dispose() before
 * replacing it (embind objects live on the WASM heap).
 */
export class MujocoRuntime {
  readonly mj: MujocoModule;
  readonly model: any;
  readonly data: any;
  readonly robot: RobotModel;

  private actuatorIdx = new Map<string, number>();
  private jointInfo = new Map<string, { jid: number; qposAdr: number; dofAdr: number }>();
  private bodyIdx = new Map<string, number>();
  private siteIdx = new Map<string, number>();
  private obstacleGeoms = new Set<number>();
  private spawnPos: Vec3;
  private spawnQuat: Quat;
  private disposed = false;

  constructor(
    mj: MujocoModule,
    mjcf: string,
    robot: RobotModel,
    spawn: { x: number; y: number; yaw: number; z?: number; pitch?: number; roll?: number },
  ) {
    this.mj = mj;
    this.robot = robot;
    this.model = mj.MjModel.from_xml_string(mjcf);
    this.data = new mj.MjData(this.model);

    for (let i = 0; i < robot.actuators.length; i++) this.actuatorIdx.set(robot.actuators[i].id, i);
    for (const j of robot.joints) {
      const obj = this.model.jnt(j.id);
      const jid = obj.id;
      this.jointInfo.set(j.id, {
        jid,
        qposAdr: Number(this.model.jnt_qposadr[jid]),
        dofAdr: Number(this.model.jnt_dofadr[jid]),
      });
    }
    for (const b of robot.bodies) {
      try {
        this.bodyIdx.set(b.id, this.model.body(b.id).id);
      } catch {
        /* body missing in model (should not happen) */
      }
    }
    for (const b of robot.bodies) {
      for (const s of b.sites) {
        try {
          this.siteIdx.set(s.name, this.model.site(s.name).id);
        } catch {
          /* ignore */
        }
      }
    }
    const ngeom = Number(this.model.ngeom);
    for (let g = 0; g < ngeom; g++) {
      const name: string = this.model.geom(g).name;
      if (name.startsWith('obs_')) this.obstacleGeoms.add(g);
    }

    const root = robot.bodies.find((b) => b.id === robot.rootBodyId);
    const baseZ = (root?.pos[2] ?? robot.spawnZ) + Math.max(0, spawn.z ?? 0);
    this.spawnPos = [spawn.x, spawn.y, baseZ];
    this.spawnQuat = eulerToQuatWxyz(spawn.yaw, spawn.pitch ?? 0, spawn.roll ?? 0);
    this.resetToSpawn();
  }

  /** Apply an external world-frame force (N) and torque (N·m) to the free root body for one step. */
  applyExternalForce(force: Vec3, torque: Vec3, dt: number): void {
    this.clearExternalForces();
    this.applyExternalForceToBody(this.robot.rootBodyId, force, torque, dt);
  }

  /**
   * Accumulate an external world-frame force (N) and torque (N·m) on any body.
   * Forces are written to MuJoCo's `xfrc_applied` (world frame); if that array
   * is unavailable on a given WASM build, only the free root body falls back
   * to a semi-implicit Euler impulse.
   */
  applyExternalForceToBody(bodyId: string, force: Vec3, torque: Vec3, dt = 0): boolean {
    const bid = this.bodyIdx.get(bodyId);
    if (bid === undefined) return false;
    const xfrc = (this.data as any).xfrc_applied as Float64Array | undefined;
    if (xfrc && xfrc.length >= (bid + 1) * 6) {
      const o = bid * 6;
      xfrc[o + 0] += force[0];
      xfrc[o + 1] += force[1];
      xfrc[o + 2] += force[2];
      xfrc[o + 3] += torque[0];
      xfrc[o + 4] += torque[1];
      xfrc[o + 5] += torque[2];
      return true;
    }
    if (bodyId !== this.robot.rootBodyId || this.data.qvel.length < 6) return false;
    const mass = Math.max(0.05, Number(this.model.body_mass[bid]) || this.robot.totalMassKg || 0.3);
    this.data.qvel[0] += (force[0] / mass) * dt;
    this.data.qvel[1] += (force[1] / mass) * dt;
    this.data.qvel[2] += (force[2] / mass) * dt;
    this.data.qvel[3] += (torque[0] / (mass * 0.01)) * dt;
    this.data.qvel[4] += (torque[1] / (mass * 0.01)) * dt;
    this.data.qvel[5] += (torque[2] / (mass * 0.01)) * dt;
    return true;
  }

  /** Clear external forces on every robot body (called before rebuilding per-step environment forces). */
  clearExternalForces(): void {
    const xfrc = (this.data as any).xfrc_applied as Float64Array | undefined;
    if (!xfrc) return;
    for (const bid of this.bodyIdx.values()) {
      const o = bid * 6;
      if (o + 5 >= xfrc.length) continue;
      for (let i = 0; i < 6; i++) xfrc[o + i] = 0;
    }
  }

  /** World-frame linear velocity (m/s) of a body's center of mass. */
  bodyLinearVelocity(bodyId: string): Vec3 {
    const bid = this.bodyIdx.get(bodyId);
    if (bid === undefined) return [0, 0, 0];
    const cvel = (this.data as any).cvel as Float64Array | undefined;
    if (cvel && cvel.length >= (bid + 1) * 6) {
      const o = bid * 6;
      return [cvel[o + 3], cvel[o + 4], cvel[o + 5]];
    }
    if (bodyId === this.robot.rootBodyId && this.data.qvel.length >= 3) {
      return [this.data.qvel[0], this.data.qvel[1], this.data.qvel[2]];
    }
    return [0, 0, 0];
  }

  /** Set the 3D robot spawn pose immediately (and optionally teleport the live body there). */
  setSpawnPose(spawn: { x: number; y: number; yaw: number; z?: number; pitch?: number; roll?: number }, teleport = false): void {
    const root = this.robot.bodies.find((b) => b.id === this.robot.rootBodyId);
    const baseZ = (root?.pos[2] ?? this.robot.spawnZ) + Math.max(0, spawn.z ?? 0);
    this.spawnPos = [spawn.x, spawn.y, baseZ];
    this.spawnQuat = eulerToQuatWxyz(spawn.yaw, spawn.pitch ?? 0, spawn.roll ?? 0);
    if (teleport) this.resetToSpawn();
  }

  resetToSpawn(): void {
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;
    for (let i = 0; i < qpos.length; i++) qpos[i] = 0;
    for (let i = 0; i < qvel.length; i++) qvel[i] = 0;
    if (qpos.length >= 7) {
      qpos[0] = this.spawnPos[0];
      qpos[1] = this.spawnPos[1];
      qpos[2] = this.spawnPos[2];
      qpos[3] = this.spawnQuat[0];
      qpos[4] = this.spawnQuat[1];
      qpos[5] = this.spawnQuat[2];
      qpos[6] = this.spawnQuat[3];
    }
    const ctrl = this.data.ctrl;
    for (let i = 0; i < ctrl.length; i++) ctrl[i] = 0;
    this.mj.mj_forward(this.model, this.data);
  }

  /** Copy qpos/qvel from another runtime with identical DOF layout (used on arena recompiles). */
  copyStateFrom(other: MujocoRuntime): boolean {
    const srcQ = other.data.qpos;
    const srcV = other.data.qvel;
    if (srcQ.length !== this.data.qpos.length || srcV.length !== this.data.qvel.length) return false;
    for (let i = 0; i < srcQ.length; i++) this.data.qpos[i] = srcQ[i];
    for (let i = 0; i < srcV.length; i++) this.data.qvel[i] = srcV[i];
    this.mj.mj_forward(this.model, this.data);
    return true;
  }

  step(): void {
    this.mj.mj_step(this.model, this.data);
  }

  forward(): void {
    this.mj.mj_forward(this.model, this.data);
  }

  applyPokeImpulse(dir: Vec3, magnitude: number): void {
    // Apply an instantaneous linear impulse to the free root body (N·s → Δv = J/m).
    const root = this.robot.rootBodyId;
    const bid = this.bodyIdx.get(root);
    if (bid === undefined || this.data.qvel.length < 6) return;
    const mass = Number(this.model.body_mass[bid]) || this.robot.totalMassKg || 0.3;
    const dv = magnitude / Math.max(0.05, mass);
    this.data.qvel[0] += dir[0] * dv;
    this.data.qvel[1] += dir[1] * dv;
    this.data.qvel[2] += Math.max(0, dir[2]) * dv;
  }

  setCtrl(actuatorId: string, value: number): void {
    const idx = this.actuatorIdx.get(actuatorId);
    if (idx !== undefined) this.data.ctrl[idx] = value;
  }

  jointQpos(jointId: string): number {
    const j = this.jointInfo.get(jointId);
    if (!j) return 0;
    return this.data.qpos[j.qposAdr];
  }

  jointQvel(jointId: string): number {
    const j = this.jointInfo.get(jointId);
    if (!j) return 0;
    return this.data.qvel[j.dofAdr];
  }

  rootPose(): Pose {
    const q = this.data.qpos;
    if (q.length < 7) return { pos: [0, 0, 0], quat: [1, 0, 0, 0] };
    return { pos: [q[0], q[1], q[2]], quat: [q[3], q[4], q[5], q[6]] };
  }

  rootVelocity(): Vec3 {
    const v = this.data.qvel;
    if (v.length < 3) return [0, 0, 0];
    return [v[0], v[1], v[2]];
  }

  rootYawRate(): number {
    const v = this.data.qvel;
    return v.length >= 6 ? v[5] : 0;
  }

  rootAngularVelocity(): Vec3 {
    const v = this.data.qvel;
    if (v.length < 6) return [0, 0, 0];
    return [v[3], v[4], v[5]];
  }

  sitePose(siteName: string): Pose | null {
    const sid = this.siteIdx.get(siteName);
    if (sid === undefined) return null;
    const p = this.data.site_xpos;
    const q = this.data.site_xquat;
    return { pos: [p[3 * sid], p[3 * sid + 1], p[3 * sid + 2]], quat: [q[4 * sid], q[4 * sid + 1], q[4 * sid + 2], q[4 * sid + 3]] };
  }

  bodyPose(bodyId: string): Pose | null {
    const bid = this.bodyIdx.get(bodyId);
    if (bid === undefined) return null;
    const p = this.data.xpos;
    const q = this.data.xquat;
    return { pos: [p[3 * bid], p[3 * bid + 1], p[3 * bid + 2]], quat: [q[4 * bid], q[4 * bid + 1], q[4 * bid + 2], q[4 * bid + 3]] };
  }

  /** True when any robot geom is in contact with an obstacle geom (not floor/patches). */
  collidesWithObstacle(): { collision: boolean; colliderId: string | null } {
    const contacts = this.data.contact;
    const n = typeof contacts.size === 'function' ? contacts.size() : this.data.ncon;
    for (let i = 0; i < n; i++) {
      const c = contacts.get(i);
      if (!c) continue;
      const g1 = c.geom1;
      const g2 = c.geom2;
      let obsGeom = -1;
      if (this.obstacleGeoms.has(g1)) obsGeom = g1;
      else if (this.obstacleGeoms.has(g2)) obsGeom = g2;
      if (obsGeom < 0) continue;
      if (c.dist < 0.004) {
        return { collision: true, colliderId: this.model.geom(obsGeom).name.replace(/^obs_/, '') };
      }
    }
    return { collision: false, colliderId: null };
  }

  /** Normalized qpos snapshot (for rollout/telemetry). */
  qposArray(): number[] {
    return Array.from(this.data.qpos as ArrayLike<number>);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.model.delete();
      this.data.delete();
    } catch {
      /* ignore double delete */
    }
  }
}
