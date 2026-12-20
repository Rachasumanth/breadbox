import type { PartLookup, ProjectDoc } from '@breadbox/schema';
import type { ElectricalBuildResult } from './electrical.js';
import { quatConj, quatMul, quatRotate } from './raycast.js';
import type {
  ActuatorDef,
  BodyDef,
  GeomDef,
  JointDef,
  MotorDef,
  Placement,
  Quat,
  RigType,
  ServoDef,
  ServoJointMeta,
  SiteDef,
  Vec3,
  WheelDef,
} from './schema.js';

const Q_ID: Quat = [1, 0, 0, 0];
// Basis change matching apps/web/src/sim/render/robotAssembly.ts:
// physics (X forward, Y left, Z up) -> Three.js (X right, Y up, Z back):
// (x, y, z)_phys -> (x, z, -y)_three == Rx(-90 deg).
const BASIS_WXYZ: Quat = [Math.SQRT1_2, -Math.SQRT1_2, 0, 0];
const BASIS_INV_WXYZ: Quat = quatConj(BASIS_WXYZ);
const DECK_TOP_Z = 0.022; // chassis plate top relative to root origin (wheel axle height)
const PLATE_HALF_T = 0.002;
const PLATE_CENTER_Z = DECK_TOP_Z - PLATE_HALF_T;
const WHEEL_WIDTH_M = 0.02;
const CASTER_RADIUS_M = 0.012;
const CASTER_X_M = 0.095;
const DEFAULT_MOTOR_MASS_KG = 0.035;
const VIRTUAL_PLATE_MASS_KG = 0.06;
const STATIC_PLATE_MASS_KG = 0.05;

export interface MountInfo {
  bodyId: string;
  /** Pose relative to that body. */
  pos: Vec3;
  quat: Quat;
  /** Root-relative pose at rest (for placements / rendering). */
  rootPos: Vec3;
  jointId?: string;
}

export interface MechanicalBuildResult {
  kind: 'mobile_rover' | 'static_bench';
  mobile: boolean;
  hasCustomCad: boolean;
  rootBodyId: string;
  bodies: BodyDef[];
  joints: JointDef[];
  actuators: ActuatorDef[];
  motors: MotorDef[];
  servos: ServoDef[];
  servoJoints: ServoJointMeta[];
  wheels: WheelDef[];
  placements: Record<string, Placement>;
  totalMassKg: number;
  com: Vec3;
  spawnZ: number;
  mounts: Record<string, MountInfo>;
  warnings: Array<{ code: string; message: string }>;
}

interface PackItem {
  cid: string;
  fx: number;
  fy: number;
  fz: number;
  massKg: number;
}

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Convert a Three.js world-space quaternion [x, y, z, w] (used by Scene3D and
 * ProjectDoc.components[].transform.rotation) into the physics frame [w, x, y, z].
 */
function threeQuatToPhys(t: readonly [number, number, number, number]): Quat {
  const norm = Math.hypot(t[0], t[1], t[2], t[3]);
  const tq: Quat = norm > 1e-9 ? [t[3] / norm, t[0] / norm, t[1] / norm, t[2] / norm] : Q_ID;
  const pq = quatMul(quatMul(BASIS_INV_WXYZ, tq), BASIS_WXYZ);
  const pnorm = Math.hypot(pq[0], pq[1], pq[2], pq[3]) || 1;
  return [r4(pq[0] / pnorm), r4(pq[1] / pnorm), r4(pq[2] / pnorm), r4(pq[3] / pnorm)];
}

/**
 * Convert an authored component transform (bottom-center in mm, Three.js quat
 * [x, y, z, w]) into the physics placement frame (bbox center in meters,
 * physics quat [w, x, y, z]).
 */
function authoredTransformToPhys(
  transform: { position: readonly [number, number, number]; rotation: readonly [number, number, number, number] },
  heightM: number,
): { pos: Vec3; quat: Quat } {
  const quat = threeQuatToPhys(transform.rotation);
  const up = quatRotate(quat, [0, 0, heightM / 2]);
  const pos: Vec3 = [
    r4(transform.position[0] / 1000 + up[0]),
    r4(transform.position[1] / 1000 + up[1]),
    r4(transform.position[2] / 1000 + up[2]),
  ];
  return { pos, quat };
}

function boxInertia(m: number, sx: number, sy: number, sz: number): Vec3 {
  return [(m / 12) * (sy * sy + sz * sz), (m / 12) * (sx * sx + sz * sz), (m / 12) * (sx * sx + sy * sy)];
}

function shelfPack(
  items: PackItem[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  gap = 0.004,
): { placements: Record<string, { x: number; y: number }>; ok: boolean } {
  const sorted = [...items].sort((a, b) => b.fx * b.fy - a.fx * a.fy || a.cid.localeCompare(b.cid));
  const out: Record<string, { x: number; y: number }> = {};
  let laneY = yMin;
  let rowDepth = 0;
  let cursorX = xMin;
  let ok = true;
  for (const it of sorted) {
    if (cursorX > xMin + 1e-9 && cursorX + it.fx > xMax) {
      laneY += rowDepth + gap;
      cursorX = xMin;
      rowDepth = 0;
    }
    if (laneY + it.fy > yMax + 1e-9) {
      ok = false;
      break;
    }
    out[it.cid] = { x: cursorX + it.fx / 2, y: laneY + it.fy / 2 };
    cursorX += it.fx + gap;
    rowDepth = Math.max(rowDepth, it.fy);
  }
  return { placements: out, ok };
}

function yawQuat(rad: number): Quat {
  return [r4(Math.cos(rad / 2)), 0, 0, r4(Math.sin(rad / 2))];
}

function buildServoJointMeta(s: ServoDef, jointName: string, actuatorName: string, minDeg?: number, maxDeg?: number): ServoJointMeta {
  const half = s.electrical.angleRangeDeg / 2;
  return {
    componentId: s.componentId,
    jointName,
    actuatorName,
    pin: s.signalPin,
    neutralDeg: 90,
    minDeg: minDeg ?? Math.max(0, 90 - half),
    maxDeg: maxDeg ?? Math.min(180, 90 + half),
  };
}

/**
 * Exact 8-DOF quadruped spider matching backend/rl_engine/spider/spider.xml so
 * PPO policies trained in Python transfer 1:1 to MuJoCo WASM in the browser.
 */
function buildSpiderMechanical(
  doc: ProjectDoc,
  catalog: PartLookup,
  electrical: ElectricalBuildResult,
  warnings: Array<{ code: string; message: string }>,
): MechanicalBuildResult {
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const kindOf = (cid: string) => partOf(cid)?.behavioral?.kind ?? 'other';
  const comps = Object.entries(doc.components);
  const ultrasonicComp = comps.find(([cid]) => kindOf(cid) === 'hc_sr04')?.[0] ?? null;
  const hasCustomCad = Array.isArray(doc.build?.cad) && doc.build.cad.length > 0;
  const rootBodyId = 'chassis';
  const spawnZ = 0.086;

  const servoById = new Map(electrical.servos.map((s) => [s.componentId, s]));
  const hipRangeRad = 0.52359878; // ±30 deg
  const kneeRangeRad = 0.61086524; // ±35 deg
  const hipRangeDeg = 30;
  const kneeRangeDeg = 35;

  const legs: Array<{ id: 'fl' | 'fr' | 'rl' | 'rr'; pos: Vec3; az: number }> = [
    { id: 'fl', pos: [0.05, 0.046, 0], az: Math.PI / 4 },
    { id: 'fr', pos: [0.05, -0.046, 0], az: -Math.PI / 4 },
    { id: 'rl', pos: [-0.05, 0.046, 0], az: (3 * Math.PI) / 4 },
    { id: 'rr', pos: [-0.05, -0.046, 0], az: (-3 * Math.PI) / 4 },
  ];

  const chassisSites: SiteDef[] = [{ name: 'ultrasonic_site', pos: [0.072, 0, 0.006], quat: Q_ID }];
  if (ultrasonicComp) {
    chassisSites.push({ name: `site_ultrasonic_${ultrasonicComp}`, pos: [0.072, 0, 0.006], quat: Q_ID });
  }

  const bodies: BodyDef[] = [
    {
      id: rootBodyId,
      parent: null,
      pos: [0, 0, spawnZ],
      quat: Q_ID,
      massKg: 0.265,
      geoms: [
        {
          name: 'chassis_body',
          type: 'box',
          pos: [-0.001, 0, -0.004],
          quat: Q_ID,
          size: [0.056, 0.048, 0.017],
          massKg: 0.26,
          role: 'chassis',
          contype: 2,
          conaffinity: 1,
          rgba: '0.16 0.18 0.23 1',
        },
        {
          name: 'front_pod',
          type: 'box',
          pos: [0.06, 0, 0.006],
          quat: Q_ID,
          size: [0.012, 0.024, 0.01],
          massKg: 0.005,
          role: 'chassis',
          contype: 2,
          conaffinity: 1,
          rgba: '0.18 0.72 0.92 1',
        },
      ],
      sites: chassisSites,
    },
  ];

  const joints: JointDef[] = [
    { id: 'root', bodyId: rootBodyId, type: 'free', axis: [0, 0, 1], range: null, damping: 0, frictionloss: 0, armature: 0 },
  ];
  const actuators: ActuatorDef[] = [];
  const servoDefs: ServoDef[] = [];
  const servoJoints: ServoJointMeta[] = [];
  const placements: Record<string, Placement> = {};
  const mounts: Record<string, MountInfo> = {};

  if (ultrasonicComp) {
    const upart = partOf(ultrasonicComp);
    placements[ultrasonicComp] = {
      componentId: ultrasonicComp,
      partId: upart?.id ?? 'hc-sr04',
      bodyId: rootBodyId,
      pos: [0.06, 0, 0.006],
      quat: Q_ID,
      ...(upart?.mechanical.model ? { model: upart.mechanical.model } : {}),
      bboxMm: upart ? [upart.mechanical.bbox[0], upart.mechanical.bbox[1], upart.mechanical.bbox[2]] : [45, 20, 15],
      role: 'sensor',
    };
    mounts[ultrasonicComp] = { bodyId: rootBodyId, pos: [0.072, 0, 0.006], quat: Q_ID, rootPos: [0.072, 0, 0.006] };
  }

  for (const leg of legs) {
    const hipCid = `servo_${leg.id}_hip`;
    const kneeCid = `servo_${leg.id}_knee`;
    const hipEl = servoById.get(hipCid);
    const kneeEl = servoById.get(kneeCid);
    const coxaBodyId = `leg_${leg.id}_coxa`;
    const femurBodyId = `leg_${leg.id}_femur`;
    const hipJointId = hipCid;
    const kneeJointId = kneeCid;
    const hipActId = `act_${hipCid}`;
    const kneeActId = `act_${kneeCid}`;
    const coxaQuat = yawQuat(leg.az);

    bodies.push({
      id: coxaBodyId,
      parent: rootBodyId,
      pos: leg.pos,
      quat: coxaQuat,
      massKg: 0.015,
      geoms: [
        {
          name: `${leg.id}_coxa_geom`,
          type: 'capsule',
          pos: [0.016, 0, 0],
          quat: Q_ID,
          size: [0.009, 0, 0],
          fromto: [0, 0, 0, 0.032, 0, 0],
          massKg: 0.015,
          role: 'leg',
          ...(hipEl ? { componentId: hipCid } : {}),
          contype: 2,
          conaffinity: 1,
          rgba: '0.26 0.30 0.38 1',
        },
      ],
      sites: [],
    });
    joints.push({
      id: hipJointId,
      bodyId: coxaBodyId,
      type: 'hinge',
      axis: [0, 0, 1],
      range: [-hipRangeRad, hipRangeRad],
      damping: 0.08,
      frictionloss: 0,
      armature: 0.002,
    });
    actuators.push({
      id: hipActId,
      kind: 'position',
      jointId: hipJointId,
      ...(hipEl ? { componentId: hipCid } : {}),
      ctrlRange: [-hipRangeRad, hipRangeRad],
      forceRange: [-0.75, 0.75],
      kp: 2.8,
      kv: 0,
      gear: 1,
    });

    bodies.push({
      id: femurBodyId,
      parent: coxaBodyId,
      pos: [0.032, 0, 0],
      quat: Q_ID,
      massKg: 0.028,
      geoms: [
        {
          name: `${leg.id}_femur_geom`,
          type: 'capsule',
          pos: [0.0225, 0, 0.012],
          quat: Q_ID,
          size: [0.0075, 0, 0],
          fromto: [0, 0, 0, 0.045, 0, 0.024],
          massKg: 0.013,
          role: 'leg',
          ...(kneeEl ? { componentId: kneeCid } : {}),
          contype: 2,
          conaffinity: 1,
          rgba: '0.34 0.39 0.48 1',
        },
        {
          name: `${leg.id}_tibia_geom`,
          type: 'capsule',
          pos: [0.0625, 0, -0.024],
          quat: Q_ID,
          size: [0.006, 0, 0],
          fromto: [0.045, 0, 0.024, 0.08, 0, -0.072],
          massKg: 0.01,
          role: 'leg',
          contype: 2,
          conaffinity: 1,
          rgba: '0.18 0.72 0.92 1',
        },
        {
          name: `${leg.id}_foot`,
          type: 'sphere',
          pos: [0.08, 0, -0.072],
          quat: Q_ID,
          size: [0.011, 0, 0],
          massKg: 0.005,
          friction: 1.6,
          frictionVec: [1.6, 0.02, 0.005],
          priority: 2,
          role: 'foot',
          contype: 2,
          conaffinity: 1,
          rgba: '0.10 0.12 0.15 1',
        },
      ],
      sites: [],
    });
    joints.push({
      id: kneeJointId,
      bodyId: femurBodyId,
      type: 'hinge',
      axis: [0, -1, 0],
      range: [-kneeRangeRad, kneeRangeRad],
      damping: 0.08,
      frictionloss: 0,
      armature: 0.002,
    });
    actuators.push({
      id: kneeActId,
      kind: 'position',
      jointId: kneeJointId,
      ...(kneeEl ? { componentId: kneeCid } : {}),
      ctrlRange: [-kneeRangeRad, kneeRangeRad],
      forceRange: [-0.75, 0.75],
      kp: 2.8,
      kv: 0,
      gear: 1,
    });

    if (hipEl) {
      const sDef: ServoDef = {
        id: hipCid,
        componentId: hipCid,
        actuatorId: hipActId,
        jointId: hipJointId,
        signalPin: hipEl.signalPin,
        supplyNetId: hipEl.supplyNetId,
        electrical: hipEl.electrical,
      };
      servoDefs.push(sDef);
      servoJoints.push(buildServoJointMeta(sDef, hipJointId, hipActId, 90 - hipRangeDeg, 90 + hipRangeDeg));
      const hp = partOf(hipCid);
      placements[hipCid] = {
        componentId: hipCid,
        partId: hp?.id ?? 'mg90s-micro-servo',
        bodyId: coxaBodyId,
        pos: leg.pos,
        quat: coxaQuat,
        ...(hp?.mechanical.model ? { model: hp.mechanical.model } : {}),
        bboxMm: hp ? [hp.mechanical.bbox[0], hp.mechanical.bbox[1], hp.mechanical.bbox[2]] : [23, 12, 29],
        role: 'servo',
      };
      mounts[hipCid] = { bodyId: coxaBodyId, pos: [0, 0, 0], quat: coxaQuat, rootPos: leg.pos, jointId: hipJointId };
    }
    if (kneeEl) {
      const sDef: ServoDef = {
        id: kneeCid,
        componentId: kneeCid,
        actuatorId: kneeActId,
        jointId: kneeJointId,
        signalPin: kneeEl.signalPin,
        supplyNetId: kneeEl.supplyNetId,
        electrical: kneeEl.electrical,
      };
      servoDefs.push(sDef);
      servoJoints.push(buildServoJointMeta(sDef, kneeJointId, kneeActId, 90 - kneeRangeDeg, 90 + kneeRangeDeg));
      const kp = partOf(kneeCid);
      const kneeRootOffset = quatRotate(coxaQuat, [0.032, 0, 0]);
      const kneeRoot: Vec3 = [r4(leg.pos[0] + kneeRootOffset[0]), r4(leg.pos[1] + kneeRootOffset[1]), r4(leg.pos[2] + kneeRootOffset[2])];
      placements[kneeCid] = {
        componentId: kneeCid,
        partId: kp?.id ?? 'mg90s-micro-servo',
        bodyId: femurBodyId,
        pos: kneeRoot,
        quat: coxaQuat,
        ...(kp?.mechanical.model ? { model: kp.mechanical.model } : {}),
        bboxMm: kp ? [kp.mechanical.bbox[0], kp.mechanical.bbox[1], kp.mechanical.bbox[2]] : [23, 12, 29],
        role: 'servo',
      };
      mounts[kneeCid] = { bodyId: femurBodyId, pos: [0.032, 0, 0], quat: Q_ID, rootPos: kneeRoot, jointId: kneeJointId };
    }
  }

  // Chassis top is z = -0.004 + 0.017 = 0.013 m (root local); rest remaining
  // electronics on the top deck instead of embedding them inside the hull.
  const spiderDeckTopZ = 0.013;
  const spiderFallbackParts = comps.filter(([cid]) => !placements[cid]);
  spiderFallbackParts.forEach(([cid, comp], idx) => {
    const part = partOf(cid);
    const fz = (part?.mechanical.bbox[2] ?? 10) / 1000;
    const fx = (part?.mechanical.bbox[0] ?? 20) / 1000;
    const fy = (part?.mechanical.bbox[1] ?? 20) / 1000;
    // Simple two-column shelf on the carapace so components do not stack on one point.
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const pos: Vec3 = [
      r4(col === 0 ? -0.012 - fx / 2 : 0.012 + fx / 2),
      r4(-0.02 + row * 0.022 + fy / 2),
      r4(spiderDeckTopZ + fz / 2),
    ];
    placements[cid] = {
      componentId: cid,
      partId: comp.partId,
      bodyId: rootBodyId,
      pos,
      quat: Q_ID,
      ...(part?.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: part ? [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]] : [20, 20, 10],
      role: 'component',
    };
    mounts[cid] = { bodyId: rootBodyId, pos, quat: Q_ID, rootPos: pos };
  });

  const totalMassKg = r4(0.26 + 0.005 + 4 * (0.015 + 0.013 + 0.01 + 0.005));
  return {
    kind: 'mobile_rover',
    mobile: true,
    hasCustomCad,
    rootBodyId,
    bodies,
    joints,
    actuators,
    motors: [],
    servos: servoDefs,
    servoJoints,
    wheels: [],
    placements,
    totalMassKg,
    com: [0, 0, -0.004],
    spawnZ,
    mounts,
    warnings,
  };
}

/**
 * Physically stable 8-DOF quadruped robot dog (4 vertical legs × hip pitch +
 * knee pitch, freejoint chassis, balanced center of mass, front ultrasonic).
 */
function buildRobotDogMechanical(
  doc: ProjectDoc,
  catalog: PartLookup,
  electrical: ElectricalBuildResult,
  warnings: Array<{ code: string; message: string }>,
): MechanicalBuildResult {
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const kindOf = (cid: string) => partOf(cid)?.behavioral?.kind ?? 'other';
  const comps = Object.entries(doc.components);
  const ultrasonicComp = comps.find(([cid]) => kindOf(cid) === 'hc_sr04')?.[0] ?? null;
  const hasCustomCad = Array.isArray(doc.build?.cad) && doc.build.cad.length > 0;
  const rootBodyId = 'chassis';

  const hipZ = -0.01;
  const thighLen = 0.052;
  const shinLen = 0.052;
  const footRadius = 0.01;
  const spawnZ = r4(Math.abs(hipZ) + thighLen + shinLen + footRadius + 0.002); // 0.126 m

  const servoById = new Map(electrical.servos.map((s) => [s.componentId, s]));
  const legs: Array<{ id: 'fl' | 'fr' | 'rl' | 'rr'; pos: Vec3 }> = [
    { id: 'fl', pos: [0.068, 0.055, hipZ] },
    { id: 'fr', pos: [0.068, -0.055, hipZ] },
    { id: 'rl', pos: [-0.068, 0.055, hipZ] },
    { id: 'rr', pos: [-0.068, -0.055, hipZ] },
  ];

  const chassisSites: SiteDef[] = [{ name: 'ultrasonic_site', pos: [0.12, 0, 0.02], quat: Q_ID }];
  if (ultrasonicComp) {
    chassisSites.push({ name: `site_ultrasonic_${ultrasonicComp}`, pos: [0.12, 0, 0.02], quat: Q_ID });
  }

  const bodies: BodyDef[] = [
    {
      id: rootBodyId,
      parent: null,
      pos: [0, 0, spawnZ],
      quat: Q_ID,
      massKg: 0.26,
      geoms: [
        {
          name: 'chassis_body',
          type: 'box',
          pos: [0, 0, 0],
          quat: Q_ID,
          size: [0.085, 0.042, 0.022],
          massKg: 0.24,
          role: 'chassis',
          contype: 2,
          conaffinity: 1,
          rgba: '0.88 0.90 0.94 1',
        },
        {
          name: 'head_pod',
          type: 'box',
          pos: [0.095, 0, 0.02],
          quat: Q_ID,
          size: [0.024, 0.028, 0.018],
          massKg: 0.02,
          role: 'chassis',
          contype: 2,
          conaffinity: 1,
          rgba: '0.22 0.25 0.30 1',
        },
      ],
      sites: chassisSites,
    },
  ];

  const joints: JointDef[] = [
    { id: 'root', bodyId: rootBodyId, type: 'free', axis: [0, 0, 1], range: null, damping: 0, frictionloss: 0, armature: 0 },
  ];
  const actuators: ActuatorDef[] = [];
  const servoDefs: ServoDef[] = [];
  const servoJoints: ServoJointMeta[] = [];
  const placements: Record<string, Placement> = {};
  const mounts: Record<string, MountInfo> = {};

  if (ultrasonicComp) {
    const upart = partOf(ultrasonicComp);
    placements[ultrasonicComp] = {
      componentId: ultrasonicComp,
      partId: upart?.id ?? 'hc-sr04',
      bodyId: rootBodyId,
      pos: [0.105, 0, 0.02],
      quat: Q_ID,
      ...(upart?.mechanical.model ? { model: upart.mechanical.model } : {}),
      bboxMm: upart ? [upart.mechanical.bbox[0], upart.mechanical.bbox[1], upart.mechanical.bbox[2]] : [45, 20, 15],
      role: 'sensor',
    };
    mounts[ultrasonicComp] = { bodyId: rootBodyId, pos: [0.12, 0, 0.02], quat: Q_ID, rootPos: [0.12, 0, 0.02] };
  }

  for (const leg of legs) {
    const hipCid = `servo_${leg.id}_hip`;
    const kneeCid = `servo_${leg.id}_knee`;
    const hipEl = servoById.get(hipCid);
    const kneeEl = servoById.get(kneeCid);
    const hipBodyId = `leg_${leg.id}_hip`;
    const kneeBodyId = `leg_${leg.id}_knee`;
    const hipJointId = hipCid;
    const kneeJointId = kneeCid;
    const hipActId = `act_${hipCid}`;
    const kneeActId = `act_${kneeCid}`;
    const hipHalfRad = r4((((hipEl?.electrical.angleRangeDeg ?? 180) / 2) * Math.PI) / 180);
    const kneeHalfRad = r4((((kneeEl?.electrical.angleRangeDeg ?? 180) / 2) * Math.PI) / 180);

    bodies.push({
      id: hipBodyId,
      parent: rootBodyId,
      pos: leg.pos,
      quat: Q_ID,
      massKg: 0.016,
      geoms: [
        {
          name: `${leg.id}_thigh`,
          type: 'capsule',
          pos: [0, 0, r4(-thighLen / 2)],
          quat: Q_ID,
          size: [0.0085, 0, 0],
          fromto: [0, 0, 0, 0, 0, -thighLen],
          massKg: 0.016,
          role: 'leg',
          ...(hipEl ? { componentId: hipCid } : {}),
          contype: 2,
          conaffinity: 1,
          rgba: '0.32 0.36 0.44 1',
        },
      ],
      sites: [],
    });
    joints.push({
      id: hipJointId,
      bodyId: hipBodyId,
      type: 'hinge',
      axis: [0, 1, 0],
      range: [-hipHalfRad, hipHalfRad],
      damping: 0.08,
      frictionloss: 0.005,
      armature: 0.002,
    });
    actuators.push({
      id: hipActId,
      kind: 'position',
      jointId: hipJointId,
      ...(hipEl ? { componentId: hipCid } : {}),
      ctrlRange: [-hipHalfRad, hipHalfRad],
      forceRange: [-0.65, 0.65],
      kp: 6,
      kv: 0.2,
      gear: 1,
    });

    bodies.push({
      id: kneeBodyId,
      parent: hipBodyId,
      pos: [0, 0, -thighLen],
      quat: Q_ID,
      massKg: 0.018,
      geoms: [
        {
          name: `${leg.id}_shin`,
          type: 'capsule',
          pos: [0, 0, r4(-shinLen / 2)],
          quat: Q_ID,
          size: [0.0065, 0, 0],
          fromto: [0, 0, 0, 0, 0, -shinLen],
          massKg: 0.012,
          role: 'leg',
          ...(kneeEl ? { componentId: kneeCid } : {}),
          contype: 2,
          conaffinity: 1,
          rgba: '0.95 0.55 0.16 1',
        },
        {
          name: `${leg.id}_foot`,
          type: 'sphere',
          pos: [0, 0, -shinLen],
          quat: Q_ID,
          size: [footRadius, 0, 0],
          massKg: 0.006,
          friction: 1.4,
          frictionVec: [1.4, 0.02, 0.005],
          priority: 2,
          role: 'foot',
          contype: 2,
          conaffinity: 1,
          rgba: '0.12 0.14 0.18 1',
        },
      ],
      sites: [],
    });
    joints.push({
      id: kneeJointId,
      bodyId: kneeBodyId,
      type: 'hinge',
      axis: [0, 1, 0],
      range: [-kneeHalfRad, kneeHalfRad],
      damping: 0.08,
      frictionloss: 0.005,
      armature: 0.002,
    });
    actuators.push({
      id: kneeActId,
      kind: 'position',
      jointId: kneeJointId,
      ...(kneeEl ? { componentId: kneeCid } : {}),
      ctrlRange: [-kneeHalfRad, kneeHalfRad],
      forceRange: [-0.65, 0.65],
      kp: 6,
      kv: 0.2,
      gear: 1,
    });

    if (hipEl) {
      const sDef: ServoDef = {
        id: hipCid,
        componentId: hipCid,
        actuatorId: hipActId,
        jointId: hipJointId,
        signalPin: hipEl.signalPin,
        supplyNetId: hipEl.supplyNetId,
        electrical: hipEl.electrical,
      };
      servoDefs.push(sDef);
      servoJoints.push(buildServoJointMeta(sDef, hipJointId, hipActId));
      const hp = partOf(hipCid);
      placements[hipCid] = {
        componentId: hipCid,
        partId: hp?.id ?? 'sg90-servo',
        bodyId: hipBodyId,
        pos: leg.pos,
        quat: Q_ID,
        ...(hp?.mechanical.model ? { model: hp.mechanical.model } : {}),
        bboxMm: hp ? [hp.mechanical.bbox[0], hp.mechanical.bbox[1], hp.mechanical.bbox[2]] : [23, 12, 29],
        role: 'servo',
      };
      mounts[hipCid] = { bodyId: hipBodyId, pos: [0, 0, 0], quat: Q_ID, rootPos: leg.pos, jointId: hipJointId };
    }
    if (kneeEl) {
      const sDef: ServoDef = {
        id: kneeCid,
        componentId: kneeCid,
        actuatorId: kneeActId,
        jointId: kneeJointId,
        signalPin: kneeEl.signalPin,
        supplyNetId: kneeEl.supplyNetId,
        electrical: kneeEl.electrical,
      };
      servoDefs.push(sDef);
      servoJoints.push(buildServoJointMeta(sDef, kneeJointId, kneeActId));
      const kp = partOf(kneeCid);
      const kneeRoot: Vec3 = [leg.pos[0], leg.pos[1], r4(leg.pos[2] - thighLen)];
      placements[kneeCid] = {
        componentId: kneeCid,
        partId: kp?.id ?? 'sg90-servo',
        bodyId: kneeBodyId,
        pos: kneeRoot,
        quat: Q_ID,
        ...(kp?.mechanical.model ? { model: kp.mechanical.model } : {}),
        bboxMm: kp ? [kp.mechanical.bbox[0], kp.mechanical.bbox[1], kp.mechanical.bbox[2]] : [23, 12, 29],
        role: 'servo',
      };
      mounts[kneeCid] = { bodyId: kneeBodyId, pos: [0, 0, 0], quat: Q_ID, rootPos: kneeRoot, jointId: kneeJointId };
    }
  }

  // Torso top is z = 0.022 m (root local); rest remaining electronics on it.
  const dogDeckTopZ = 0.022;
  const dogFallbackParts = comps.filter(([cid]) => !placements[cid]);
  dogFallbackParts.forEach(([cid, comp], idx) => {
    const part = partOf(cid);
    const fz = (part?.mechanical.bbox[2] ?? 10) / 1000;
    const fx = (part?.mechanical.bbox[0] ?? 20) / 1000;
    const fy = (part?.mechanical.bbox[1] ?? 20) / 1000;
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const pos: Vec3 = [
      r4(col === 0 ? -0.018 - fx / 2 : 0.018 + fx / 2),
      r4(-0.03 + row * 0.024 + fy / 2),
      r4(dogDeckTopZ + fz / 2),
    ];
    placements[cid] = {
      componentId: cid,
      partId: comp.partId,
      bodyId: rootBodyId,
      pos,
      quat: Q_ID,
      ...(part?.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: part ? [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]] : [20, 20, 10],
      role: 'component',
    };
    mounts[cid] = { bodyId: rootBodyId, pos, quat: Q_ID, rootPos: pos };
  });

  const totalMassKg = r4(0.24 + 0.02 + 4 * (0.016 + 0.012 + 0.006));
  return {
    kind: 'mobile_rover',
    mobile: true,
    hasCustomCad,
    rootBodyId,
    bodies,
    joints,
    actuators,
    motors: [],
    servos: servoDefs,
    servoJoints,
    wheels: [],
    placements,
    totalMassKg,
    com: [0.007, 0, 0.001],
    spawnZ,
    mounts,
    warnings,
  };
}

export function buildMechanical(
  doc: ProjectDoc,
  catalog: PartLookup,
  electrical: ElectricalBuildResult,
): MechanicalBuildResult {
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const kindOf = (cid: string) => partOf(cid)?.behavioral?.kind ?? 'other';
  const comps = Object.entries(doc.components);
  const warnings: Array<{ code: string; message: string }> = [];
  const rigType = (doc.build as { rigType?: RigType } | undefined)?.rigType;

  if (rigType === 'rl-robot-spider') {
    return buildSpiderMechanical(doc, catalog, electrical, warnings);
  }
  if (rigType === 'robot-dog') {
    return buildRobotDogMechanical(doc, catalog, electrical, warnings);
  }

  const motors = electrical.motors;
  const servos = electrical.servos;
  const hasMotors = motors.length > 0;
  const mobile = hasMotors;
  const hasCustomCad = Array.isArray(doc.build?.cad) && doc.build.cad.length > 0;
  const hasAuthored3D = comps.some(([, c]) => {
    const z = c.transform.position[2] ?? 0;
    const [rx, ry, rz, rw] = c.transform.rotation;
    const nonFlatZ = Math.abs(z) > 1;
    const nonIdentityRot = Math.abs(rx) > 1e-3 || Math.abs(ry) > 1e-3 || Math.abs(rz) > 1e-3 || Math.abs(Math.abs(rw) - 1) > 1e-3;
    return nonFlatZ || nonIdentityRot;
  });
  const useAuthoredLayout = !mobile || hasCustomCad;
  const hidePlaceholderPlate = hasCustomCad || (!mobile && hasAuthored3D);

  // ── Wheels / track ─────────────────────────────────────────────────────────
  const leftMotor = motors.find((m) => m.side === 'left');
  const rightMotor = motors.find((m) => m.side === 'right');
  const wheelRadius = motors[0]?.electrical.wheelRadiusM ?? 0.0325;
  let track = 0.155;
  if (leftMotor && rightMotor) {
    const lx = doc.components[leftMotor.id]?.transform.position[0] ?? -55;
    const rx = doc.components[rightMotor.id]?.transform.position[0] ?? 55;
    // wheels sit outside the chassis plate: motor layout spacing + wheel/motor offset
    track = Math.max(0.14, Math.min(0.22, Math.abs(lx - rx) / 1000 + 0.045));
  }

  const chassisKit = comps.find(([cid]) => doc.components[cid]?.partId === 'robot-chassis-2wd-kit');
  const hasCaster = comps.some(([cid]) => kindOf(cid) === 'mechanical' && /caster/.test(doc.components[cid]?.partId ?? ''));

  // ── Deck / plate geometry ──────────────────────────────────────────────────
  let deckCenterX = 0.02;
  let deckHalfLen = 0.09;
  // plate sits between the wheels (wheels are outside the plate)
  const baseHalfW = mobile ? Math.max(track / 2 - 0.016, 0.058) : 0.085;
  let deckHalfW = baseHalfW;
  const plateMassKg = chassisKit ? ((partOf(chassisKit[0])?.mechanical.massGrams ?? 250) / 1000) : mobile ? VIRTUAL_PLATE_MASS_KG : STATIC_PLATE_MASS_KG;

  const servoComp = servos[0]?.componentId ?? null;
  const ultrasonicComp = comps.find(([cid]) => kindOf(cid) === 'hc_sr04')?.[0] ?? null;
  const ultrasonicOnServo = rigType !== 'smart-dustbin' && !!(servoComp && ultrasonicComp);
  const irComps = comps.filter(([cid]) => kindOf(cid) === 'analog_sensor' && /ir_line/.test(String(partOf(cid)?.behavioral?.params?.sensor ?? ''))).map(([cid]) => cid);

  // Components that get their own body or special mounting instead of deck packing.
  const special = new Set<string>();
  for (const m of motors) special.add(m.id);
  if (chassisKit) special.add(chassisKit[0]);
  if (hasCaster) for (const [cid] of comps) if (/caster/.test(doc.components[cid]?.partId ?? '')) special.add(cid);
  for (const s of servos) special.add(s.componentId);
  if (ultrasonicComp && (mobile || ultrasonicOnServo)) special.add(ultrasonicComp);
  if (mobile) for (const cid of irComps) special.add(cid);

  // The pan servo gets a reserved strip at the front of the deck.
  const servoPart = servoComp ? partOf(servoComp) : undefined;
  const servoWidth = servoPart ? servoPart.mechanical.bbox[0] / 1000 : 0;
  const reserveFront = servoComp ? servoWidth + 0.012 : 0;

  const packItems: PackItem[] = [];
  for (const [cid] of comps) {
    if (special.has(cid)) continue;
    const part = partOf(cid);
    if (!part) continue;
    packItems.push({
      cid,
      fx: part.mechanical.bbox[0] / 1000,
      fy: part.mechanical.bbox[1] / 1000,
      fz: part.mechanical.bbox[2] / 1000,
      massKg: (part.mechanical.massGrams ?? 10) / 1000,
    });
  }

  let packed: Record<string, { x: number; y: number }> = {};
  let deckCenterY = 0;
  let plateCenterZ = PLATE_CENTER_Z;
  if (mobile) {
    let fitted = false;
    outer: for (const extraLen of [0, 0.02, 0.04, 0.06]) {
      for (const extraW of [0, 0.012, 0.024, 0.036]) {
        const halfLen = 0.09 + extraLen / 2;
        const halfW = baseHalfW + extraW / 2;
        const xMin = deckCenterX - halfLen + 0.004;
        const xMax = deckCenterX + halfLen - 0.004 - reserveFront;
        const yMin = -halfW + 0.004;
        const yMax = halfW - 0.004;
        const res = shelfPack(packItems, xMin, xMax, yMin, yMax);
        if (res.ok) {
          packed = res.placements;
          deckHalfLen = halfLen;
          deckHalfW = halfW;
          fitted = true;
          break outer;
        }
      }
    }
    if (!fitted) {
      // place with the largest deck; overflow items are clamped to the plate
      deckHalfLen = 0.12;
      deckHalfW = Math.max(baseHalfW + 0.02, 0.08);
      packed = shelfPack(packItems, deckCenterX - deckHalfLen + 0.004, deckCenterX + deckHalfLen - 0.004 - reserveFront, -deckHalfW + 0.004, deckHalfW - 0.004).placements;
      warnings.push({ code: 'DECK_OVERFLOW', message: 'Some components did not fit on the virtual chassis deck; consider a larger chassis kit.' });
    }
  } else if (useAuthoredLayout) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const it of packItems) {
      const comp = doc.components[it.cid];
      if (!comp) continue;
      const cx = comp.transform.position[0] / 1000;
      const cy = comp.transform.position[1] / 1000;
      minX = Math.min(minX, cx - it.fx / 2);
      maxX = Math.max(maxX, cx + it.fx / 2);
      minY = Math.min(minY, cy - it.fy / 2);
      maxY = Math.max(maxY, cy + it.fy / 2);
    }
    if (Number.isFinite(minX)) {
      deckCenterX = (minX + maxX) / 2;
      deckCenterY = (minY + maxY) / 2;
      deckHalfLen = Math.max(0.06, (maxX - minX) / 2 + 0.008);
      deckHalfW = Math.max(0.05, (maxY - minY) / 2 + 0.008);
    } else {
      deckCenterX = 0;
      deckHalfLen = 0.11;
      deckHalfW = 0.085;
    }
    // Static bench root is fixed at Z=0: keep the support plate flush on the ground
    // (world Z = 0..2*PLATE_HALF_T) instead of hovering at mobile deck height.
    plateCenterZ = PLATE_HALF_T;
  } else {
    deckCenterX = 0;
    deckHalfLen = 0.11;
    deckHalfW = 0.085;
    packed = shelfPack(packItems, -deckHalfLen + 0.004, deckHalfLen - 0.004, -deckHalfW + 0.004, deckHalfW - 0.004).placements;
    // place any overflow in a second row beyond the plate
    for (const it of packItems) {
      if (!packed[it.cid]) packed[it.cid] = { x: 0, y: 0 };
    }
  }

  const deckMinX = deckCenterX - deckHalfLen;
  const deckMaxX = deckCenterX + deckHalfLen;

  // ── Bodies / joints / actuators / placements ───────────────────────────────
  const bodies: BodyDef[] = [];
  const joints: JointDef[] = [];
  const actuators: ActuatorDef[] = [];
  const motorDefs: MotorDef[] = [];
  const servoDefs: ServoDef[] = [];
  const servoJoints: ServoJointMeta[] = [];
  const wheels: WheelDef[] = [];
  const placements: Record<string, Placement> = {};
  const mounts: Record<string, MountInfo> = {};
  const sitesByBody = new Map<string, SiteDef[]>();
  const addSite = (bodyId: string, site: SiteDef) => {
    const list = sitesByBody.get(bodyId) ?? [];
    list.push(site);
    sitesByBody.set(bodyId, list);
  };

  const rootBodyId = 'chassis';
  const spawnZ = mobile ? wheelRadius : 0;
  const rootPos: Vec3 = mobile ? [0, 0, r4(spawnZ)] : [0, 0, 0];

  const chassisGeoms: GeomDef[] = [];
  // chassis plate collision geom (placeholder when custom CAD / 3D layout replaces the flat deck)
  chassisGeoms.push({
    name: 'chassis_plate',
    type: 'box',
    pos: [r4(deckCenterX), r4(deckCenterY), r4(plateCenterZ)],
    quat: Q_ID,
    size: [r4(deckHalfLen), r4(deckHalfW), PLATE_HALF_T],
    friction: 0.6,
    priority: 0,
    role: hidePlaceholderPlate ? 'chassis_placeholder' : 'chassis',
    contype: 2,
    conaffinity: 1,
    group: 3,
  });

  const partMass = (cid: string): number => (partOf(cid)?.mechanical.massGrams ?? 10) / 1000;
  const partBboxM = (cid: string): Vec3 => {
    const b = partOf(cid)?.mechanical.bbox ?? [20, 20, 10];
    return [b[0] / 1000, b[1] / 1000, b[2] / 1000];
  };

  // mass accumulation for composite inertial (in root frame)
  interface MassPoint {
    mass: number;
    pos: Vec3;
    inertia: Vec3; // about own CoM
  }
  const massPoints: MassPoint[] = []; // rigidly attached to the chassis body
  const childMassPoints: MassPoint[] = []; // wheel / caster / servo / ultrasonic bodies
  massPoints.push({ mass: plateMassKg, pos: [r4(deckCenterX), r4(deckCenterY), r4(plateCenterZ)], inertia: boxInertia(plateMassKg, deckHalfLen * 2, deckHalfW * 2, PLATE_HALF_T * 2) });

  // deck-packed or authored-3D components
  for (const it of packItems) {
    const part = partOf(it.cid);
    const comp = doc.components[it.cid];
    if (!part || !comp) continue;
    let pos: Vec3;
    let quat: Quat;
    if (useAuthoredLayout) {
      const a = authoredTransformToPhys(comp.transform, it.fz);
      pos = a.pos;
      quat = a.quat;
    } else {
      const p = packed[it.cid] ?? { x: 0, y: 0 };
      pos = [r4(p.x), r4(p.y), r4(DECK_TOP_Z + it.fz / 2)];
      quat = Q_ID;
    }
    placements[it.cid] = {
      componentId: it.cid,
      partId: part.id,
      bodyId: rootBodyId,
      pos,
      quat,
      ...(part.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]],
      role: 'component',
    };
    mounts[it.cid] = { bodyId: rootBodyId, pos, quat, rootPos: pos };
    if (it.cid === ultrasonicComp) {
      // static bench ultrasonic: site at front face (+X rotated by component orientation)
      const fwd = quatRotate(quat, [it.fx / 2 + 0.002, 0, 0]);
      const sitePos: Vec3 = [r4(pos[0] + fwd[0]), r4(pos[1] + fwd[1]), r4(pos[2] + fwd[2])];
      addSite(rootBodyId, { name: `site_ultrasonic_${it.cid}`, pos: sitePos, quat });
      mounts[it.cid] = { bodyId: rootBodyId, pos: sitePos, quat, rootPos: pos };
    }
    chassisGeoms.push({
      name: `comp_${it.cid}`,
      type: 'box',
      pos,
      quat,
      size: [r4(it.fx / 2), r4(it.fy / 2), r4(it.fz / 2)],
      role: 'component',
      componentId: it.cid,
      contype: 2,
      conaffinity: 1,
      group: 3,
    });
    massPoints.push({ mass: it.massKg, pos, inertia: boxInertia(it.massKg, it.fx, it.fy, it.fz) });
  }

  // ── Wheels ─────────────────────────────────────────────────────────────────
  for (const m of motors) {
    const comp = doc.components[m.id];
    const part = partOf(m.id);
    const bodyId = `wheel_${m.id}`;
    const jointId = `wheel_${m.id}_joint`;
    const y = m.side === 'left' ? track / 2 : m.side === 'right' ? -track / 2 : 0;
    const pos: Vec3 = [0, r4(y), 0];
    const massKg = partMass(m.id) || DEFAULT_MOTOR_MASS_KG;
    const wm: MotorDef = {
      id: m.id,
      componentId: m.id,
      actuatorId: `motor_${m.id}`,
      jointId,
      driverId: m.driverId,
      channel: m.channel,
      side: m.side,
      supplyNetId: m.supplyNetId,
      pins: m.pins,
      electrical: m.electrical,
    };
    motorDefs.push(wm);
    const wheelGeom: GeomDef = {
      name: `wheel_${m.id}_geom`,
      type: 'cylinder',
      pos: [0, 0, 0],
      // cylinder default axis is Z; rotate 90° about X to align with Y (wheel axle)
      quat: [Math.SQRT1_2, Math.SQRT1_2, 0, 0],
      size: [r4(wheelRadius), WHEEL_WIDTH_M / 2, 0],
      massKg,
      friction: 1.0,
      priority: 0,
      role: 'wheel',
      componentId: m.id,
      contype: 2,
      conaffinity: 1,
      group: 0,
    };
    bodies.push({ id: bodyId, parent: rootBodyId, pos, quat: Q_ID, massKg, geoms: [wheelGeom], sites: [] });
    joints.push({ id: jointId, bodyId, type: 'hinge', axis: [0, 1, 0], range: null, damping: 0.0005, frictionloss: 0.002, armature: 0 });
    actuators.push({
      id: `motor_${m.id}`,
      kind: 'motor',
      jointId,
      componentId: m.id,
      ctrlRange: [-m.electrical.stallTorqueNm, m.electrical.stallTorqueNm],
      forceRange: [-m.electrical.stallTorqueNm * 1.5, m.electrical.stallTorqueNm * 1.5],
      gear: 1,
    });
    wheels.push({ componentId: m.id, side: m.side === 'center' ? 'left' : m.side, jointId, bodyId, radiusM: wheelRadius, widthM: WHEEL_WIDTH_M, trackM: track });
    placements[m.id] = {
      componentId: m.id,
      partId: comp?.partId ?? part?.id ?? 'tt-gear-motor',
      bodyId,
      pos,
      quat: Q_ID,
      ...(part?.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: part ? [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]] : [70, 36, 65],
      role: 'wheel',
    };
    mounts[m.id] = { bodyId, pos: [0, 0, 0], quat: Q_ID, rootPos: pos, jointId };
    // wheel inertia about own CoM (cylinder axis Y)
    const iy = 0.5 * massKg * wheelRadius * wheelRadius;
    const ixz = (massKg / 12) * (3 * wheelRadius * wheelRadius + WHEEL_WIDTH_M * WHEEL_WIDTH_M);
    childMassPoints.push({ mass: massKg, pos, inertia: [ixz, iy, ixz] });
  }

  // ── Caster ─────────────────────────────────────────────────────────────────
  if (mobile && hasCaster) {
    const casterCid = comps.find(([cid]) => /caster/.test(doc.components[cid]?.partId ?? ''))![0];
    const part = partOf(casterCid);
    const pos: Vec3 = [CASTER_X_M, 0, r4(-(wheelRadius - CASTER_RADIUS_M))];
    const massKg = partMass(casterCid) || 0.015;
    const geom: GeomDef = {
      name: 'caster_geom',
      type: 'sphere',
      pos: [0, 0, 0],
      quat: Q_ID,
      size: [CASTER_RADIUS_M, 0, 0],
      massKg,
      friction: 0.05,
      priority: 3,
      role: 'caster',
      componentId: casterCid,
      contype: 2,
      conaffinity: 1,
      group: 0,
    };
    bodies.push({ id: 'caster', parent: rootBodyId, pos, quat: Q_ID, massKg, geoms: [geom], sites: [] });
    placements[casterCid] = {
      componentId: casterCid,
      partId: part?.id ?? 'caster-wheel',
      bodyId: 'caster',
      pos,
      quat: Q_ID,
      ...(part?.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: part ? [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]] : [30, 30, 20],
      role: 'caster',
    };
    mounts[casterCid] = { bodyId: 'caster', pos: [0, 0, 0], quat: Q_ID, rootPos: pos };
    const i = (2 / 5) * massKg * CASTER_RADIUS_M * CASTER_RADIUS_M;
    childMassPoints.push({ mass: massKg, pos, inertia: [i, i, i] });
  }

  // ── Servo pan + ultrasonic ─────────────────────────────────────────────────
  let ultrasonicMount: MountInfo | null = null;
  if (servoComp) {
    const s = servos[0];
    const part = partOf(servoComp)!;
    const [sx, sy, sz] = partBboxM(servoComp);
    const servoCompDoc = doc.components[servoComp];
    const authoredServo = !mobile && useAuthoredLayout && servoCompDoc ? authoredTransformToPhys(servoCompDoc.transform, sz) : null;
    const p = mobile
      ? { x: r4(deckCenterX + deckHalfLen - 0.006 - sx / 2), y: 0 }
      : (packed[servoComp] ?? { x: deckCenterX, y: deckCenterY });
    const servoPos: Vec3 = authoredServo
      ? authoredServo.pos
      : mobile
        ? [r4(p.x), r4(p.y), r4(DECK_TOP_Z + sz / 2)]
        : [r4(p.x), r4(p.y), r4(plateCenterZ + PLATE_HALF_T + sz / 2)];
    const servoQuat: Quat = authoredServo ? authoredServo.quat : Q_ID;
    const bodyId = `servo_${servoComp}`;
    const jointId = `servo_${servoComp}_joint`;
    const halfRange = ((s.electrical.angleRangeDeg / 2) * Math.PI) / 180;
    const massKg = partMass(servoComp) || 0.009;
    const geoms: GeomDef[] = [
      {
        name: `servo_${servoComp}_geom`,
        type: 'box',
        pos: [0, 0, 0],
        quat: Q_ID,
        size: [r4(sx / 2), r4(sy / 2), r4(sz / 2)],
        massKg,
        role: 'servo',
        componentId: servoComp,
        contype: rigType === 'smart-dustbin' ? 0 : 2,
        conaffinity: rigType === 'smart-dustbin' ? 0 : 1,
        group: 3,
      },
    ];
    const sites: SiteDef[] = [];
    let ultraBody: BodyDef | null = null;
    let ultraZOffset = 0;

    if (ultrasonicOnServo && ultrasonicComp) {
      const upart = partOf(ultrasonicComp)!;
      const [ux, uy, uz] = partBboxM(ultrasonicComp);
      ultraZOffset = sz / 2 + uz / 2 + 0.002;
      ultraBody = {
        id: 'ultrasonic',
        parent: bodyId,
        pos: [0, 0, r4(ultraZOffset)],
        quat: Q_ID,
        massKg: partMass(ultrasonicComp) || 0.008,
        geoms: [
          {
            name: 'ultrasonic_geom',
            type: 'box',
            pos: [0, 0, 0],
            quat: Q_ID,
            size: [r4(ux / 2), r4(uy / 2), r4(uz / 2)],
            massKg: partMass(ultrasonicComp) || 0.008,
            role: 'sensor',
            componentId: ultrasonicComp,
            contype: 2,
            conaffinity: 1,
            group: 3,
          },
        ],
        sites: [{ name: `site_ultrasonic_${ultrasonicComp}`, pos: [r4(ux / 2 + 0.002), 0, 0], quat: Q_ID }],
      };
      const rootP: Vec3 = [r4(servoPos[0]), r4(servoPos[1]), r4(servoPos[2] + ultraZOffset)];
      placements[ultrasonicComp] = {
        componentId: ultrasonicComp,
        partId: upart.id,
        bodyId: 'ultrasonic',
        pos: [0, 0, r4(ultraZOffset)],
        quat: Q_ID,
        ...(upart.mechanical.model ? { model: upart.mechanical.model } : {}),
        bboxMm: [upart.mechanical.bbox[0], upart.mechanical.bbox[1], upart.mechanical.bbox[2]],
        role: 'sensor',
      };
      ultrasonicMount = {
        bodyId: 'ultrasonic',
        pos: [r4(ux / 2 + 0.002), 0, 0],
        quat: Q_ID,
        rootPos: [r4(rootP[0] + ux / 2 + 0.002), rootP[1], rootP[2]],
      };
      mounts[ultrasonicComp] = { bodyId: 'ultrasonic', pos: [0, 0, r4(ultraZOffset)], quat: Q_ID, rootPos: rootP, jointId };
      childMassPoints.push({ mass: partMass(ultrasonicComp) || 0.008, pos: rootP, inertia: boxInertia(partMass(ultrasonicComp) || 0.008, ux, uy, uz) });
    }

    bodies.push({ id: bodyId, parent: rootBodyId, pos: servoPos, quat: servoQuat, massKg, geoms, sites });
    if (ultraBody) bodies.push(ultraBody);
    const primaryAxis: Vec3 = rigType === 'smart-dustbin' ? [0, 1, 0] : [0, 0, 1];
    joints.push({ id: jointId, bodyId, type: 'hinge', axis: primaryAxis, range: [-halfRange, halfRange], damping: 0.01, frictionloss: 0.002, armature: 0.002 });
    const actuatorId = `servo_${servoComp}`;
    actuators.push({
      id: actuatorId,
      kind: 'position',
      jointId,
      componentId: servoComp,
      ctrlRange: [-halfRange, halfRange],
      forceRange: [-s.electrical.stallTorqueNm, s.electrical.stallTorqueNm],
      kp: 20.0,
      kv: 0.6,
      gear: 1,
    });
    const sDef: ServoDef = {
      id: servoComp,
      componentId: servoComp,
      actuatorId,
      jointId,
      signalPin: s.signalPin,
      supplyNetId: s.supplyNetId,
      electrical: s.electrical,
    };
    servoDefs.push(sDef);
    servoJoints.push(buildServoJointMeta(sDef, jointId, actuatorId));
    placements[servoComp] = {
      componentId: servoComp,
      partId: part.id,
      bodyId,
      pos: servoPos,
      quat: servoQuat,
      ...(part.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]],
      role: 'servo',
    };
    mounts[servoComp] = { bodyId, pos: servoPos, quat: servoQuat, rootPos: servoPos, jointId };
    childMassPoints.push({ mass: massKg, pos: servoPos, inertia: boxInertia(massKg, sx, sy, sz) });
  }

  // ── Additional servos (compile ALL servos in electrical.servos) ────────────
  for (let i = 1; i < servos.length; i++) {
    const s = servos[i];
    const cid = s.componentId;
    const part = partOf(cid);
    if (!part) continue;
    const [sx, sy, sz] = partBboxM(cid);
    const compDoc = doc.components[cid];
    const authored = !mobile && useAuthoredLayout && compDoc ? authoredTransformToPhys(compDoc.transform, sz) : null;
    const servoPos: Vec3 = authored
      ? authored.pos
      : [r4(deckCenterX - deckHalfLen + 0.02 + (i % 4) * 0.035), r4(i < 4 ? 0.045 : -0.045), r4(plateCenterZ + PLATE_HALF_T + sz / 2)];
    const servoQuat: Quat = authored ? authored.quat : Q_ID;
    const bodyId = `servo_${cid}`;
    const jointId = `servo_${cid}_joint`;
    const actuatorId = `servo_${cid}`;
    const halfRange = ((s.electrical.angleRangeDeg / 2) * Math.PI) / 180;
    const massKg = partMass(cid) || 0.009;
    bodies.push({
      id: bodyId,
      parent: rootBodyId,
      pos: servoPos,
      quat: servoQuat,
      massKg,
      geoms: [
        {
          name: `servo_${cid}_geom`,
          type: 'box',
          pos: [0, 0, 0],
          quat: Q_ID,
          size: [r4(sx / 2), r4(sy / 2), r4(sz / 2)],
          massKg,
          role: 'servo',
          componentId: cid,
          contype: 0,
          conaffinity: 0,
          group: 3,
        },
      ],
      sites: [],
    });
    joints.push({ id: jointId, bodyId, type: 'hinge', axis: [0, 1, 0], range: [-halfRange, halfRange], damping: 0.01, frictionloss: 0.002, armature: 0.002 });
    actuators.push({
      id: actuatorId,
      kind: 'position',
      jointId,
      componentId: cid,
      ctrlRange: [-halfRange, halfRange],
      forceRange: [-s.electrical.stallTorqueNm, s.electrical.stallTorqueNm],
      kp: 20.0,
      kv: 0.6,
      gear: 1,
    });
    const sDef: ServoDef = {
      id: cid,
      componentId: cid,
      actuatorId,
      jointId,
      signalPin: s.signalPin,
      supplyNetId: s.supplyNetId,
      electrical: s.electrical,
    };
    servoDefs.push(sDef);
    servoJoints.push(buildServoJointMeta(sDef, jointId, actuatorId));
    placements[cid] = {
      componentId: cid,
      partId: part.id,
      bodyId,
      pos: servoPos,
      quat: servoQuat,
      ...(part.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]],
      role: 'servo',
    };
    mounts[cid] = { bodyId, pos: servoPos, quat: servoQuat, rootPos: servoPos, jointId };
    childMassPoints.push({ mass: massKg, pos: servoPos, inertia: boxInertia(massKg, sx, sy, sz) });
  }

  // ── Fixed ultrasonic (mobile, no servo) ────────────────────────────────────
  if (ultrasonicComp && !ultrasonicOnServo && mobile) {
    const part = partOf(ultrasonicComp)!;
    const [ux, uy, uz] = partBboxM(ultrasonicComp);
    const pos: Vec3 = [r4(deckMaxX - Math.max(0.02, ux / 2 + 0.004)), 0, r4(DECK_TOP_Z + uz / 2 + 0.006)];
    const geom: GeomDef = {
      name: 'ultrasonic_geom',
      type: 'box',
      pos,
      quat: Q_ID,
      size: [r4(ux / 2), r4(uy / 2), r4(uz / 2)],
      role: 'sensor',
      componentId: ultrasonicComp,
      contype: 2,
      conaffinity: 1,
      group: 3,
    };
    chassisGeoms.push(geom);
    const sitePos: Vec3 = [r4(pos[0] + ux / 2 + 0.002), pos[1], pos[2]];
    addSite(rootBodyId, { name: `site_ultrasonic_${ultrasonicComp}`, pos: sitePos, quat: Q_ID });
    placements[ultrasonicComp] = {
      componentId: ultrasonicComp,
      partId: part.id,
      bodyId: rootBodyId,
      pos,
      quat: Q_ID,
      ...(part.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]],
      role: 'sensor',
    };
    ultrasonicMount = { bodyId: rootBodyId, pos: sitePos, quat: Q_ID, rootPos: sitePos };
    mounts[ultrasonicComp] = { bodyId: rootBodyId, pos, quat: Q_ID, rootPos: pos };
    massPoints.push({ mass: partMass(ultrasonicComp) || 0.008, pos, inertia: boxInertia(partMass(ultrasonicComp) || 0.008, ux, uy, uz) });
  }

  // ── IR line sensors (front underside) ──────────────────────────────────────
  if (mobile && irComps.length > 0) {
    irComps.forEach((cid, idx) => {
      const part = partOf(cid);
      if (!part) return;
      const y = irComps.length === 1 ? 0 : (idx === 0 ? 1 : -1) * Math.min(0.04, deckHalfW - 0.02);
      const pos: Vec3 = [r4(deckMaxX - 0.02), r4(y), r4(-(wheelRadius - 0.02))];
      const [ix, iy, iz] = partBboxM(cid);
      chassisGeoms.push({
        name: `comp_${cid}`,
        type: 'box',
        pos,
        quat: Q_ID,
        size: [r4(ix / 2), r4(iy / 2), r4(iz / 2)],
        role: 'sensor',
        componentId: cid,
        contype: 2,
        conaffinity: 1,
        group: 3,
      });
      addSite(rootBodyId, { name: `site_ir_${cid}`, pos: [pos[0], pos[1], r4(pos[2] - iz / 2)], quat: Q_ID });
      placements[cid] = {
        componentId: cid,
        partId: part.id,
        bodyId: rootBodyId,
        pos,
        quat: Q_ID,
        ...(part.mechanical.model ? { model: part.mechanical.model } : {}),
        bboxMm: [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]],
        role: 'sensor',
      };
      mounts[cid] = { bodyId: rootBodyId, pos, quat: Q_ID, rootPos: pos };
      const m = partMass(cid) || 0.003;
      massPoints.push({ mass: m, pos, inertia: boxInertia(m, ix, iy, iz) });
    });
  }

  // ── IMU site on chassis ────────────────────────────────────────────────────
  const imuComp = comps.find(([cid]) => kindOf(cid) === 'analog_sensor' && /mpu6050/.test(String(partOf(cid)?.behavioral?.params?.sensor ?? '')))?.[0];
  if (imuComp) {
    const existing = mounts[imuComp];
    const imuPos: Vec3 = existing?.pos ?? [0, 0, 0.05];
    const imuQuat: Quat = existing?.quat ?? Q_ID;
    addSite(rootBodyId, { name: `site_imu_${imuComp}`, pos: imuPos, quat: imuQuat });
    mounts[imuComp] = { bodyId: rootBodyId, pos: imuPos, quat: imuQuat, rootPos: existing?.rootPos ?? imuPos };
  }

  // ── Composite inertial ─────────────────────────────────────────────────────
  const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
  const allPoints = [...massPoints, ...childMassPoints];
  let totalMass = 0;
  const totalCom: Vec3 = [0, 0, 0];
  for (const mp of allPoints) {
    totalMass += mp.mass;
    totalCom[0] += mp.mass * mp.pos[0];
    totalCom[1] += mp.mass * mp.pos[1];
    totalCom[2] += mp.mass * mp.pos[2];
  }
  totalMass = Math.max(totalMass, 0.001);
  totalCom[0] /= totalMass;
  totalCom[1] /= totalMass;
  totalCom[2] /= totalMass;

  // Chassis body inertial covers only mass rigidly welded to it (children carry their own mass).
  let chassisMass = 0;
  const chassisCom: Vec3 = [0, 0, 0];
  for (const mp of massPoints) {
    chassisMass += mp.mass;
    chassisCom[0] += mp.mass * mp.pos[0];
    chassisCom[1] += mp.mass * mp.pos[1];
    chassisCom[2] += mp.mass * mp.pos[2];
  }
  chassisMass = Math.max(chassisMass, 0.001);
  chassisCom[0] /= chassisMass;
  chassisCom[1] /= chassisMass;
  chassisCom[2] /= chassisMass;
  const inertia: Vec3 = [0, 0, 0];
  for (const mp of massPoints) {
    const dx = mp.pos[0] - chassisCom[0];
    const dy = mp.pos[1] - chassisCom[1];
    const dz = mp.pos[2] - chassisCom[2];
    inertia[0] += mp.inertia[0] + mp.mass * (dy * dy + dz * dz);
    inertia[1] += mp.inertia[1] + mp.mass * (dx * dx + dz * dz);
    inertia[2] += mp.inertia[2] + mp.mass * (dx * dx + dy * dy);
  }
  const chassisComR: Vec3 = [r4(chassisCom[0]), r4(chassisCom[1]), r4(chassisCom[2])];
  const diagR: Vec3 = [r6(Math.max(inertia[0], 1e-6)), r6(Math.max(inertia[1], 1e-6)), r6(Math.max(inertia[2], 1e-6))];
  const comR: Vec3 = [r4(totalCom[0]), r4(totalCom[1]), r4(totalCom[2])];

  const rootBody: BodyDef = {
    id: rootBodyId,
    parent: null,
    pos: rootPos,
    quat: Q_ID,
    massKg: r4(chassisMass),
    inertial: { pos: chassisComR, massKg: r4(chassisMass), diagInertia: diagR },
    geoms: chassisGeoms,
    sites: sitesByBody.get(rootBodyId) ?? [],
  };
  // attach sites to other bodies
  for (const b of bodies) {
    if (b.sites.length === 0) {
      const extra = sitesByBody.get(b.id);
      if (extra) b.sites = extra;
    }
  }
  bodies.unshift(rootBody);
  if (mobile) {
    joints.unshift({ id: 'root', bodyId: rootBodyId, type: 'free', axis: [0, 0, 1], range: null, damping: 0, frictionloss: 0, armature: 0 });
  }

  // ── Every component must have a placement (renderer contract) ──────────────
  for (const [cid, comp] of comps) {
    if (placements[cid]) continue;
    const part = partOf(cid);
    const fz = (part?.mechanical.bbox[2] ?? 10) / 1000;
    const fallback = useAuthoredLayout
      ? authoredTransformToPhys(comp.transform, fz)
      : { pos: [r4(deckCenterX), 0, r4(DECK_TOP_Z + fz / 2)] as Vec3, quat: Q_ID };
    placements[cid] = {
      componentId: cid,
      partId: comp.partId,
      bodyId: rootBodyId,
      pos: fallback.pos,
      quat: fallback.quat,
      ...(part?.mechanical.model ? { model: part.mechanical.model } : {}),
      bboxMm: part ? [part.mechanical.bbox[0], part.mechanical.bbox[1], part.mechanical.bbox[2]] : [20, 20, 10],
      role: 'component',
    };
    mounts[cid] = { bodyId: rootBodyId, pos: fallback.pos, quat: fallback.quat, rootPos: fallback.pos };
  }

  return {
    kind: mobile ? 'mobile_rover' : 'static_bench',
    mobile,
    hasCustomCad,
    rootBodyId,
    bodies,
    joints,
    actuators,
    motors: motorDefs,
    servos: servoDefs,
    servoJoints,
    wheels,
    placements,
    totalMassKg: r4(totalMass),
    com: comR,
    spawnZ: r4(spawnZ),
    mounts,
    warnings,
  };
}
