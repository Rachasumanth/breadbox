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
  ServoDef,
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

export function buildMechanical(
  doc: ProjectDoc,
  catalog: PartLookup,
  electrical: ElectricalBuildResult,
): MechanicalBuildResult {
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const kindOf = (cid: string) => partOf(cid)?.behavioral?.kind ?? 'other';
  const comps = Object.entries(doc.components);
  const warnings: Array<{ code: string; message: string }> = [];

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
  const ultrasonicOnServo = !!(servoComp && ultrasonicComp);
  const irComps = comps.filter(([cid]) => kindOf(cid) === 'analog_sensor' && /ir_line/.test(String(partOf(cid)?.behavioral?.params?.sensor ?? ''))).map(([cid]) => cid);

  // Components that get their own body or special mounting instead of deck packing.
  const special = new Set<string>();
  for (const m of motors) special.add(m.id);
  if (chassisKit) special.add(chassisKit[0]);
  if (hasCaster) for (const [cid] of comps) if (/caster/.test(doc.components[cid]?.partId ?? '')) special.add(cid);
  if (servoComp) special.add(servoComp);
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
    // Keep the static placeholder support flush at world Z=0..2*PLATE_HALF_T.
    plateCenterZ = hidePlaceholderPlate ? PLATE_HALF_T : PLATE_CENTER_Z;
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
        contype: 2,
        conaffinity: 1,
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
    joints.push({ id: jointId, bodyId, type: 'hinge', axis: [0, 0, 1], range: [-halfRange, halfRange], damping: 0.01, frictionloss: 0.002, armature: 0.002 });
    actuators.push({
      id: `servo_${servoComp}`,
      kind: 'position',
      jointId,
      componentId: servoComp,
      ctrlRange: [-halfRange, halfRange],
      forceRange: [-s.electrical.stallTorqueNm, s.electrical.stallTorqueNm],
      kp: 20.0,
      kv: 0.6,
      gear: 1,
    });
    servoDefs.push({
      id: servoComp,
      componentId: servoComp,
      actuatorId: `servo_${servoComp}`,
      jointId,
      signalPin: s.signalPin,
      supplyNetId: s.supplyNetId,
      electrical: s.electrical,
    });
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
      : { pos: [r4(deckCenterX), 0, r4(DECK_TOP_Z + 0.02)] as Vec3, quat: Q_ID };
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
    wheels,
    placements,
    totalMassKg: r4(totalMass),
    com: comR,
    spawnZ: r4(spawnZ),
    mounts,
    warnings,
  };
}
