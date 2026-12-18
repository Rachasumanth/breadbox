/// <reference lib="webworker" />
/**
 * Breadbox Sandbox simulation worker.
 *
 * Closed loop at 240 Hz physics substeps:
 *   1. Raycast sensors against real arena geometry (MuJoCo site poses).
 *   2. Controller runs: AVR firmware (avr8js) or an ONNX RL policy (ORT Web).
 *   3. Electromechanical solver: battery OCV(SoC)+Rint, regulator foldback,
 *      L298N drop, back-EMF, stall current, brownout detection.
 *   4. MuJoCo WASM steps; electromagnetic torque + servo targets applied.
 *   5. Real telemetry samples + 60 Hz frames streamed to the UI.
 */
import loadMujoco from '@mujoco/mujoco';
import {
  ElectricalSolver,
  arenaToColliders,
  castIrLine,
  castUltrasonic,
  defaultUltrasonicParams,
  gaussian,
  mulberry32,
  quatConj,
  quatRotate,
  recompileArena,
  ultrasonicRayDirs,
  type ArenaSpec,
  type Collider,
  type DigitalTwinManifest,
  type Quat,
  type SensorDef,
  type SolverInputs,
  type SolverOutput,
  type UltrasonicParams,
  type Vec3,
} from '@breadbox/digital-twin';
import type { PartLookup } from '@breadbox/schema';
import { MujocoRuntime, type MujocoModule } from './engine/mujocoRuntime';
import { AvrMcuBridge } from './engine/mcuBridge';
import { PolicyRuntime, buildObservation } from './engine/policyRuntime';
import { randomizeTwin, type RandomizationScales } from './engine/domainRandomizer';
import {
  FRAME_EVERY,
  STEP_DT,
  STEP_HZ,
  type ControllerMode,
  type FromWorker,
  type PolicySpec,
  type SensorRayViz,
  type SimFrame,
  type TelemetrySample,
  type ToWorker,
} from './protocol';

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function yawOf(q: Quat): number {
  const [w, x, y, z] = q;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

function post(msg: FromWorker): void {
  (self as unknown as { postMessage: (m: FromWorker) => void }).postMessage(msg);
}

// ── Module state ─────────────────────────────────────────────────────────────

let mj: MujocoModule | null = null;
let mjPromise: Promise<MujocoModule> | null = null;

let baseManifest: DigitalTwinManifest | null = null;
let activeManifest: DigitalTwinManifest | null = null;
let arena: ArenaSpec | null = null;
let colliders: Collider[] = [];
let runtime: MujocoRuntime | null = null;
let solver: ElectricalSolver | null = null;
let mcu: AvrMcuBridge | null = null;
let policy: PolicyRuntime | null = null;
let doc: any = null;
let catalogParts: any[] = [];
let catalogLookup: PartLookup | null = null;

let controllerMode: ControllerMode = 'firmware';
let paused = false;
let timeScale = 1;
let initialSoc = 0.85;
let randomization = { enabled: false, seed: 1 };
let lowPower = false;
let scales: RandomizationScales = { mass: 1, friction: 1, torque: 1, noise: 1 };
let rng = mulberry32(0x5eed);

let simTime = 0;
let seq = 0;
let resetHold = 0;
let brownoutActive = false;
let brownoutResets = 0;
let firmwareInfo: { hex?: string; board?: string; entry?: string; error?: string } = {};
let simFpsEma = 0;

let lastElec: SolverOutput | null = null;
let lastDuties: Record<string, { duty: number; brake: boolean }> = {};
let lastOmega: Record<string, number> = {};
let lastServos: Record<string, { targetDeg: number; actualDeg: number; stalled: boolean; currentA: number }> = {};
let lastPumps: Record<string, boolean> = {};
let lastRelays: Record<string, boolean> = {};
let lastSensors: Record<string, { value: number; unit?: string; label?: string }> = {};
let lastSensorRays: Record<string, SensorRayViz> = {};
let lastCollision: { collision: boolean; colliderId: string | null } = { collision: false, colliderId: null };
let lastUltrasonicM = 4;
let lastRootVel: Vec3 = [0, 0, 0];
let lastRootPose = { pos: [0, 0, 0] as Vec3, quat: [1, 0, 0, 0] as Quat };
let lastImu = { accel: [0, 0, 9.81] as Vec3, gyro: [0, 0, 0] as Vec3 };
let lastServoTargets: Record<string, number> = {};
const lastServoDeg = new Map<string, number>();

const ultraState = new Map<string, { queue: Array<{ t: number; d: number }>; rays: number[]; hit: boolean; colliderId: string | null }>();
const servoStallState = new Map<string, { errTime: number; stalled: boolean }>();
const buttonInputs = new Map<string, boolean>();
const sensorOverrides = new Map<string, number>();
let goal = { x: 1.5, y: 0 };

let prevAction: [number, number] = [0, 0];
let policyActions: [number, number] = [0, 0];
let policyAccum = 0;
let policyInFlight = false;

let pendingSerial: string[] = [];
let serialPartial = '';
let telemetryPending: TelemetrySample[] = [];
let lastFrameWall = 0;
let loopStarted = false;
let lastLoopWall = 0;
let stepAccumulator = 0;

// ── Serial helpers ───────────────────────────────────────────────────────────

function pushSerialLine(line: string): void {
  if (!line) return;
  pendingSerial.push(line);
  if (pendingSerial.length > 100) pendingSerial.shift();
}

function ingestSerial(text: string): void {
  if (!text) return;
  serialPartial += text;
  const parts = serialPartial.split(/\r?\n/);
  serialPartial = parts.pop() ?? '';
  for (const p of parts) {
    const t = p.trim();
    if (t) pushSerialLine(t);
  }
  if (serialPartial.length > 4000) {
    // flush long partial output (e.g. Serial.print without newline)
    pushSerialLine(serialPartial.trim());
    serialPartial = '';
  }
}

// ── Manifest / runtime lifecycle ─────────────────────────────────────────────

function refreshActiveManifest(): void {
  if (!baseManifest || !arena) return;
  if (randomization.enabled) {
    const r = randomizeTwin(baseManifest, arena, randomization.seed);
    activeManifest = r.manifest;
    scales = r.scales;
  } else {
    activeManifest = recompileArena(baseManifest, arena);
    scales = { mass: 1, friction: 1, torque: 1, noise: 1 };
  }
}

function rebuildRuntime(keepState: boolean): void {
  if (!mj || !activeManifest || !arena) return;
  const prev = runtime;
  const next = new MujocoRuntime(mj, activeManifest.mjcf, activeManifest.robot, arena.spawn);
  if (keepState && prev) next.copyStateFrom(prev);
  prev?.dispose();
  runtime = next;
  colliders = arenaToColliders(arena);
}

function createMcu(): boolean {
  mcu = null;
  if (!firmwareInfo.hex || !doc || !catalogLookup) return false;
  const board = firmwareInfo.board ?? '';
  if (!['arduino-uno-r3', 'arduino-nano-v3'].includes(board)) {
    firmwareInfo.error = `${board || 'This board'} has no in-browser firmware loop yet — load an RL policy or use an Arduino Uno/Nano.`;
    return false;
  }
  try {
    mcu = new AvrMcuBridge(doc, catalogLookup, firmwareInfo.hex, board);
    firmwareInfo.error = undefined;
    return true;
  } catch (e) {
    firmwareInfo.error = (e as Error).message;
    return false;
  }
}

function resetSim(): void {
  if (!activeManifest || !arena || !solver) return;
  refreshActiveManifest();
  if (!activeManifest) return;
  rebuildRuntime(false);
  solver = new ElectricalSolver(activeManifest, { initialSoc });
  simTime = 0;
  resetHold = 0;
  brownoutActive = false;
  brownoutResets = 0;
  serialPartial = '';
  pendingSerial = [];
  telemetryPending = [];
  simFpsEma = 0;
  stepAccumulator = 0;
  ultraState.clear();
  servoStallState.clear();
  lastServoDeg.clear();
  lastServoTargets = {};
  lastServos = {};
  lastDuties = {};
  lastOmega = {};
  lastPumps = {};
  lastRelays = {};
  lastElec = null;
  lastSensors = {};
  lastSensorRays = {};
  lastCollision = { collision: false, colliderId: null };
  lastUltrasonicM = 4;
  lastRootVel = [0, 0, 0];
  lastImu = { accel: [0, 0, 9.81], gyro: [0, 0, 0] };
  prevAction = [0, 0];
  policyActions = [0, 0];
  policyAccum = 0;
  policyInFlight = false;
  if (mcu) {
    mcu.reset();
    mcu.drainSerial();
  } else if (firmwareInfo.hex) {
    createMcu();
  }
  pushSerialLine(`[sandbox] reset — ${activeManifest.meta.name} · physics 240 Hz · MuJoCo WASM`);
  if (firmwareInfo.error) pushSerialLine(`[firmware] ${firmwareInfo.error}`);
  else if (mcu) pushSerialLine(`[firmware] running ${firmwareInfo.entry ?? 'firmware'} on ${firmwareInfo.board}`);
  emitFrame(performance.now(), 0, 0, true);
}

function applyTwin(manifest: DigitalTwinManifest, newDoc: any, parts: any[], keepArena: boolean, reset: boolean): void {
  baseManifest = manifest;
  doc = newDoc;
  catalogParts = parts;
  const byId = new Map<string, any>();
  for (const p of parts) byId.set(p.id, p);
  catalogLookup = { version: '0.1.0', get: (id: string) => byId.get(id), all: () => parts };
  arena = keepArena && arena ? arena : structuredClone(manifest.arena);
  refreshActiveManifest();
  if (!activeManifest) return;
  solver = new ElectricalSolver(activeManifest, { initialSoc });
  if (firmwareInfo.hex) createMcu();
  rebuildRuntime(false);
  if (reset) {
    resetSim();
  } else {
    emitFrame(performance.now(), 0, 0, true);
  }
}

// ── Sensors ──────────────────────────────────────────────────────────────────

function readSensorsAndFeed(): void {
  if (!runtime || !activeManifest) return;
  const ar = activeManifest.arena;
  const readings: Record<string, { value: number; unit?: string; label?: string }> = {};
  const raysViz: Record<string, SensorRayViz> = {};
  let ultraM = lastUltrasonicM;

  for (const s of activeManifest.sensors) {
    switch (s.type) {
      case 'ultrasonic': {
        const pose = runtime.sitePose(s.siteName);
        if (!pose) break;
        const params: UltrasonicParams = {
          fovDeg: num(s.params.fovDeg, 15),
          rayCount: num(s.params.rayCount, 9),
          minM: num(s.params.minM, 0.02),
          maxM: num(s.params.maxM, 4),
          noiseSigmaM: num(s.params.noiseSigmaM, 0.004) * scales.noise,
          latencyMs: num(s.params.latencyMs, 30),
        };
        const reading = castUltrasonic(ar, pose.pos, pose.quat, params, rng, colliders);
        let st = ultraState.get(s.id);
        if (!st) {
          st = { queue: [], rays: reading.rays, hit: reading.hit, colliderId: reading.colliderId };
          ultraState.set(s.id, st);
        }
        st.queue.push({ t: simTime, d: reading.distanceM });
        while (st.queue.length > 64) st.queue.shift();
        const cutoff = simTime - params.latencyMs / 1000;
        let delayed = reading.distanceM;
        for (let i = st.queue.length - 1; i >= 0; i--) {
          if (st.queue[i].t <= cutoff) {
            delayed = st.queue[i].d;
            break;
          }
        }
        st.rays = reading.rays;
        st.hit = reading.hit;
        st.colliderId = reading.colliderId;
        mcu?.setDistanceCm(s.componentId, delayed * 100);
        readings[s.id] = { value: Math.round(delayed * 1000) / 1000, unit: 'm', label: `${(delayed * 100).toFixed(1)} cm` };
        ultraM = delayed;
        const dirs = ultrasonicRayDirs(params);
        const ends: Vec3[] = [];
        const dists: number[] = [];
        for (let i = 0; i < dirs.length; i++) {
          const wd = quatRotate(pose.quat, dirs[i]);
          const d = reading.rays[i] ?? params.maxM;
          dists.push(d);
          ends.push([pose.pos[0] + wd[0] * d, pose.pos[1] + wd[1] * d, pose.pos[2] + wd[2] * d]);
        }
        raysViz[s.id] = { origin: pose.pos, ends, distances: dists, hit: reading.hit, colliderId: reading.colliderId };
        break;
      }
      case 'ir_line': {
        const pose = runtime.sitePose(s.siteName) ?? { pos: [0, 0, 0.01] as Vec3, quat: [1, 0, 0, 0] as Quat };
        const reading = castIrLine(ar, pose.pos, {
          threshold: num(s.params.threshold, 0.5),
          digitalHighOnDark: s.params.digitalHighOnDark !== false,
        });
        if (s.pins.signal) mcu?.setBoardAnalog(s.pins.signal, reading.digital ? 5 : 0);
        readings[s.id] = { value: reading.digital, unit: '', label: reading.digital ? 'LINE' : 'FLOOR' };
        break;
      }
      case 'imu': {
        // proper acceleration in body frame from finite-difference root acceleration
        const a = lastRootAccel;
        const proper: Vec3 = [a[0], a[1], a[2] + 9.81];
        const body = quatRotate(quatConj(lastRootPose.quat as Quat), proper);
        const gNoise = num(s.params.gyroNoise, 0.01);
        const aNoise = num(s.params.accelNoise, 0.05);
        const accel: Vec3 = [body[0] + gaussian(rng) * aNoise, body[1] + gaussian(rng) * aNoise, body[2] + gaussian(rng) * aNoise];
        const gyro: Vec3 = [gaussian(rng) * gNoise, gaussian(rng) * gNoise, lastYawRate + gaussian(rng) * gNoise];
        lastImu = { accel, gyro };
        readings[s.id] = { value: Math.round(gyro[2] * 1000) / 1000, unit: 'rad/s', label: `${gyro[2].toFixed(2)} rad/s` };
        break;
      }
      case 'encoder': {
        const ang = runtime.jointQpos(String(s.params.jointId));
        const ticks = Math.round((ang / (2 * Math.PI)) * num(s.params.cpr, 20));
        readings[s.id] = { value: ticks, unit: 'ticks', label: `${ticks} ticks` };
        break;
      }
      case 'analog_env':
      case 'digital_env': {
        const n = clamp(sensorOverrides.get(s.id) ?? num(s.params.defaultNormalized, 0.5), 0, 1);
        const level = s.type === 'digital_env' ? (n >= 0.5 ? 1 : 0) : n;
        if (s.pins.signal) mcu?.setBoardAnalog(s.pins.signal, s.type === 'digital_env' ? level * 5 : level * 5);
        readings[s.id] = { value: level, unit: '', label: level.toFixed(2) };
        break;
      }
      default:
        break;
    }
  }
  lastSensors = readings;
  lastSensorRays = raysViz;
  lastUltrasonicM = ultraM;
}

let lastRootAccel: Vec3 = [0, 0, 0];
let lastYawRate = 0;
let prevRootVelForAccel: Vec3 = [0, 0, 0];

// ── Controller ───────────────────────────────────────────────────────────────

interface ControlOut {
  duties: Record<string, { duty: number; brake: boolean }>;
  servoInputs: Record<string, { targetDeg: number; actualDeg: number; stalled: boolean }>;
  relays: Record<string, boolean>;
  pumps: Record<string, boolean>;
}

function featureValue(name: string, rootPose: { pos: Vec3; quat: Quat }, omega: Record<string, number>, e: SolverOutput | null): number {
  if (!activeManifest) return 0;
  const motors = activeManifest.robot.motors;
  const left = motors.find((m) => m.side === 'left') ?? motors[0];
  const right = motors.find((m) => m.side === 'right') ?? motors[1] ?? left;
  const yaw = yawOf(rootPose.quat);
  const vx = lastRootVel[0];
  const vy = lastRootVel[1];
  const speedBody = vx * Math.cos(yaw) + vy * Math.sin(yaw);
  const dx = goal.x - rootPose.pos[0];
  const dy = goal.y - rootPose.pos[1];
  const gFwd = dx * Math.cos(yaw) + dy * Math.sin(yaw);
  const gLeft = -dx * Math.sin(yaw) + dy * Math.cos(yaw);
  const mainRail = e ? Object.values(e.rails)[0] : undefined;
  switch (name) {
    case 'ultrasonic':
      return lastUltrasonicM / 4;
    case 'ultrasonic_cm':
      return (lastUltrasonicM * 100) / 400;
    case 'speed':
      return speedBody / 2;
    case 'yaw_rate':
      return lastYawRate / 4;
    case 'wheel_l':
      return (left ? omega[left.id] ?? 0 : 0) / 50;
    case 'wheel_r':
      return (right ? omega[right.id] ?? 0 : 0) / 50;
    case 'duty_l':
      return prevAction[0];
    case 'duty_r':
      return prevAction[1];
    case 'battery_v':
      return ((e?.batteryV ?? 7.4) - 7.4) / 1.0;
    case 'rail_v':
      return ((mainRail?.voltageV ?? 5) - 5) / 0.5;
    case 'soc':
      return e?.soc ?? 0;
    case 'goal_x':
      return gFwd / 2;
    case 'goal_y':
      return gLeft / 2;
    case 'goal_dist':
      return Math.hypot(dx, dy) / 2;
    case 'goal_angle':
      return Math.atan2(gLeft, gFwd) / Math.PI;
    case 'bias':
      return 1;
    case 'obstacle_front':
    case 'obstacle_left':
    case 'obstacle_right': {
      if (!arena) return 0;
      const off = name === 'obstacle_left' ? Math.PI / 6 : name === 'obstacle_right' ? -Math.PI / 6 : 0;
      const y2 = yaw + off;
      const q: Quat = [Math.cos(y2 / 2), 0, 0, Math.sin(y2 / 2)];
      const origin: Vec3 = [rootPose.pos[0], rootPose.pos[1], rootPose.pos[2] + 0.05];
      const r = castUltrasonic(arena, origin, q, { ...defaultUltrasonicParams(), rayCount: 1, noiseSigmaM: 0 }, undefined, colliders);
      return r.distanceM / 4;
    }
    case 'imu_ax':
      return lastImu.accel[0] / 9.81;
    case 'imu_ay':
      return lastImu.accel[1] / 9.81;
    case 'imu_az':
      return lastImu.accel[2] / 9.81;
    case 'gyro_z':
      return lastImu.gyro[2] / 4;
    default:
      if (name.startsWith('ultra_ray_')) {
        const idx = Number(name.slice('ultra_ray_'.length));
        const sensor = activeManifest.sensors.find((s) => s.type === 'ultrasonic');
        const st = sensor ? ultraState.get(sensor.id) : undefined;
        const d = st?.rays?.[idx];
        return d === undefined ? 1 : d / 4;
      }
      return 0;
  }
}

function runControllerFull(rootPose: { pos: Vec3; quat: Quat }, omega: Record<string, number>, e: SolverOutput | null): ControlOut {
  const out: ControlOut = { duties: {}, servoInputs: {}, relays: {}, pumps: {} };
  if (!activeManifest) return out;
  const motors = activeManifest.robot.motors;
  const servos = activeManifest.robot.servos;
  const actualServoDeg = (s: (typeof servos)[number]) => clamp(((runtime ? runtime.jointQpos(s.jointId) : 0) * 180) / Math.PI + 90, 0, 180);

  if (resetHold > 0) {
    for (const m of motors) out.duties[m.id] = { duty: 0, brake: false };
    for (const s of servos) {
      const a = actualServoDeg(s);
      out.servoInputs[s.id] = { targetDeg: a, actualDeg: a, stalled: false };
    }
    for (const r of activeManifest.electrical.relays) out.relays[r.id] = false;
    for (const p of activeManifest.electrical.pumps) out.pumps[p.id] = false;
    return out;
  }

  if (controllerMode === 'firmware' && mcu) {
    mcu.step(STEP_DT);
    ingestSerial(mcu.drainSerial());
    for (const m of motors) {
      const in1 = mcu.pin(m.pins.in1) > 0.5 ? 1 : 0;
      const in2 = mcu.pin(m.pins.in2) > 0.5 ? 1 : 0;
      const enDuty = m.pins.en ? mcu.duty(m.pins.en) : 1;
      let duty = (in1 - in2) * enDuty;
      if (Math.abs(duty) < 0.01) duty = 0;
      const brake = in1 === 1 && in2 === 1 && (m.pins.en ? enDuty > 0.02 : true);
      out.duties[m.id] = { duty, brake };
    }
    for (const s of servos) {
      const pulse = mcu.servoPulseUs(s.signalPin);
      const actual = actualServoDeg(s);
      if (pulse !== undefined && pulse >= 50 && pulse <= 5000) {
        const frac = clamp((pulse - s.electrical.minPulseUs) / (s.electrical.maxPulseUs - s.electrical.minPulseUs), 0, 1);
        lastServoDeg.set(s.id, frac * s.electrical.angleRangeDeg);
      }
      const target = lastServoDeg.get(s.id) ?? 90;
      const err = Math.abs(target - actual);
      const servoVel = Math.abs(runtime ? runtime.jointQvel(s.jointId) : 0);
      const st = servoStallState.get(s.id) ?? { errTime: 0, stalled: false };
      // A blocked servo has a large persistent error AND is not moving (normal
      // 45-135° sweeps take ~0.15-0.3 s and must not count as a stall).
      if (err > 10 && servoVel < 0.8) st.errTime += STEP_DT;
      else if (err < 4) {
        st.errTime = 0;
        st.stalled = false;
      } else if (err > 10) {
        st.errTime = Math.max(0, st.errTime - STEP_DT * 0.5);
      }
      if (st.errTime > 0.2) st.stalled = true;
      servoStallState.set(s.id, st);
      out.servoInputs[s.id] = { targetDeg: target, actualDeg: actual, stalled: st.stalled };
    }
    for (const r of activeManifest.electrical.relays) {
      const level = mcu.pin(r.inputPin) > 0.5;
      out.relays[r.id] = level;
    }
    for (const p of activeManifest.electrical.pumps) {
      out.pumps[p.id] = p.relayId ? !!out.relays[p.relayId] : false;
    }
    return out;
  }

  if (controllerMode === 'policy' && policy) {
    policyAccum += STEP_DT;
    const interval = 1 / Math.max(1, policy.spec.controlHz || 20);
    if (policyAccum >= interval && !policyInFlight) {
      policyAccum = policyAccum % interval;
      try {
        const p = policy;
        const obs = buildObservation(p.spec, (name) => featureValue(name, rootPose, omega, e));
        policyInFlight = true;
        // ONNX Runtime Web inference is async; keep the latest action while the next one runs.
        p.run(obs)
          .then((act) => {
            if (policy !== p) return;
            const sc = p.spec.action?.scale ?? 1;
            policyActions = [clamp((act[0] ?? 0) * sc, -1, 1), clamp((act[1] ?? 0) * sc, -1, 1)];
            prevAction = [policyActions[0], policyActions[1]];
          })
          .catch((err) => {
            pushSerialLine(`[policy] inference error: ${(err as Error)?.message ?? String(err)}`);
            policyActions = [0, 0];
          })
          .finally(() => {
            policyInFlight = false;
          });
      } catch (err) {
        policyInFlight = false;
        pushSerialLine(`[policy] inference error: ${(err as Error).message}`);
        policyActions = [0, 0];
      }
    }
    motors.forEach((m, i) => {
      const a = m.side === 'right' ? policyActions[1] : m.side === 'left' ? policyActions[0] : policyActions[i] ?? 0;
      out.duties[m.id] = { duty: a, brake: false };
    });
    for (const s of servos) {
      const actual = actualServoDeg(s);
      const target = clamp(policy.spec.action?.defaultServoDeg ?? 90, 0, 180);
      out.servoInputs[s.id] = { targetDeg: target, actualDeg: actual, stalled: false };
    }
    for (const r of activeManifest.electrical.relays) out.relays[r.id] = false;
    for (const p of activeManifest.electrical.pumps) out.pumps[p.id] = false;
    return out;
  }

  // Idle / no controller: coast, center servo.
  for (const m of motors) out.duties[m.id] = { duty: 0, brake: false };
  for (const s of servos) {
    const actual = actualServoDeg(s);
    out.servoInputs[s.id] = { targetDeg: 90, actualDeg: actual, stalled: false };
  }
  for (const r of activeManifest.electrical.relays) out.relays[r.id] = false;
  for (const p of activeManifest.electrical.pumps) out.pumps[p.id] = false;
  return out;
}

// ── Physics step ─────────────────────────────────────────────────────────────

function stepOnceInternal(): void {
  if (!runtime || !activeManifest || !solver || !arena) return;
  const twin = activeManifest;

  // 1. Physics state read
  const rootPose = runtime.rootPose();
  lastRootPose = rootPose;
  const vel = runtime.rootVelocity();
  const accel: Vec3 = [(vel[0] - prevRootVelForAccel[0]) / STEP_DT, (vel[1] - prevRootVelForAccel[1]) / STEP_DT, (vel[2] - prevRootVelForAccel[2]) / STEP_DT];
  // smooth the finite-difference acceleration (MuJoCo contacts create spikes)
  lastRootAccel = [lastRootAccel[0] * 0.7 + accel[0] * 0.3, lastRootAccel[1] * 0.7 + accel[1] * 0.3, lastRootAccel[2] * 0.7 + accel[2] * 0.3];
  prevRootVelForAccel = vel;
  lastRootVel = vel;
  lastYawRate = runtime.rootYawRate();

  const omega: Record<string, number> = {};
  for (const m of twin.robot.motors) omega[m.id] = runtime.jointQvel(m.jointId);

  // 2. Sensors read the 3D world and feed the MCU
  readSensorsAndFeed();

  // 3. Controller (firmware / policy / idle)
  const ctrl = runControllerFull(rootPose, omega, lastElec);

  // 4. Electrical solver (uses wheel ω from the current physics state)
  const inputs: SolverInputs = {
    motors: ctrl.duties,
    wheels: omega,
    servos: ctrl.servoInputs,
    relays: ctrl.relays,
    pumps: ctrl.pumps,
  };
  const elec = solver.step(STEP_DT, inputs);

  // 5. Brownout → real MCU reset + hold
  let zeroTorque = false;
  if (elec.brownout && !brownoutActive) {
    brownoutActive = true;
    brownoutResets++;
    resetHold = 0.05;
    zeroTorque = true;
    mcu?.reset();
    const badRail = Object.entries(elec.rails).find(([, r]) => r.brownout);
    if (badRail) {
      const [netId, rail] = badRail;
      pushSerialLine(`[breadbox] BROWNOUT: ${netId} ${rail.voltageV.toFixed(2)} V < ${rail.brownoutV.toFixed(2)} V — MCU reset (#${brownoutResets})`);
    }
  } else if (!elec.brownout) {
    brownoutActive = false;
  }
  const holdTorque = resetHold > 0 || zeroTorque;

  // 6. Apply actuator commands to MuJoCo
  for (const m of twin.robot.motors) {
    const torque = holdTorque ? 0 : elec.motors[m.id]?.torqueNm ?? 0;
    runtime.setCtrl(m.actuatorId, torque);
  }
  for (const s of twin.robot.servos) {
    const inp = ctrl.servoInputs[s.id];
    const targetDeg = holdTorque ? (inp?.actualDeg ?? 90) : (inp?.targetDeg ?? 90);
    const rad = ((targetDeg - 90) * Math.PI) / 180;
    runtime.setCtrl(s.actuatorId, clamp(rad, -Math.PI, Math.PI));
  }

  // 7. Physics step
  runtime.step();

  // 8. Contacts / faults
  lastCollision = runtime.collidesWithObstacle();

  // 9. Bookkeeping
  lastElec = elec;
  lastDuties = ctrl.duties;
  lastOmega = omega;
  lastPumps = ctrl.pumps;
  lastRelays = ctrl.relays;
  lastServos = {};
  for (const s of twin.robot.servos) {
    const inp = ctrl.servoInputs[s.id];
    lastServos[s.id] = {
      targetDeg: inp?.targetDeg ?? 90,
      actualDeg: inp?.actualDeg ?? 90,
      stalled: !!inp?.stalled,
      currentA: elec.servos[s.id]?.currentA ?? 0,
    };
  }
  lastServoTargets = {};
  for (const s of twin.robot.servos) lastServoTargets[s.id] = ctrl.servoInputs[s.id]?.targetDeg ?? 90;
  if (resetHold > 0) resetHold = Math.max(0, resetHold - STEP_DT);
  simTime += STEP_DT;
}

// ── Frame building ───────────────────────────────────────────────────────────

function makeTelemetrySample(): TelemetrySample {
  const twin = activeManifest!;
  const e = lastElec;
  const motors = twin.robot.motors;
  const left = motors.find((m) => m.side === 'left') ?? motors[0];
  const right = motors.find((m) => m.side === 'right') ?? motors[1] ?? left;
  const mL = left ? e?.motors[left.id] : undefined;
  const mR = right ? e?.motors[right.id] : undefined;
  const mainRail = e ? Object.values(e.rails)[0] : undefined;
  const rpm = (w: number) => (w * 60) / (2 * Math.PI);
  return {
    t: simTime,
    batteryV: e?.batteryV ?? 0,
    batteryA: e?.batteryCurrentA ?? 0,
    soc: e?.soc ?? 0,
    railV: mainRail?.voltageV ?? 0,
    railA: mainRail?.currentA ?? 0,
    motorA: mL?.currentA ?? 0,
    motorA2: mR?.currentA ?? 0,
    torqueNm: mL?.torqueNm ?? 0,
    torqueNm2: mR?.torqueNm ?? 0,
    wheelRpm: rpm(left ? lastOmega[left.id] ?? 0 : 0),
    wheelRpm2: rpm(right ? lastOmega[right.id] ?? 0 : 0),
    ultrasonicM: lastUltrasonicSafe(),
    speedMps: Math.hypot(lastRootVel[0], lastRootVel[1]),
    brownout: e?.brownout ? 1 : 0,
    collision: lastCollision.collision ? 1 : 0,
  };
}

function lastUltrasonicSafe(): number {
  return Number.isFinite(lastUltrasonicM) ? lastUltrasonicM : 4;
}

function buildPoseFrame() {
  const twin = activeManifest!;
  const rt = runtime!;
  const rootPose = rt.rootPose();
  const wheelAngles: Record<string, number> = {};
  const wheelOmega: Record<string, number> = {};
  for (const m of twin.robot.motors) {
    wheelAngles[m.id] = rt.jointQpos(m.jointId);
    wheelOmega[m.id] = rt.jointQvel(m.jointId);
  }
  const servoAngles: Record<string, number> = {};
  const servoAnglesDeg: Record<string, number> = {};
  for (const s of twin.robot.servos) {
    const rad = rt.jointQpos(s.jointId);
    servoAngles[s.id] = rad;
    servoAnglesDeg[s.id] = clamp((rad * 180) / Math.PI + 90, 0, 180);
  }
  const bodies: Record<string, { pos: Vec3; quat: Quat }> = {};
  for (const b of twin.robot.bodies) {
    const p = rt.bodyPose(b.id);
    if (p) bodies[b.id] = p;
  }
  const sites: Record<string, { pos: Vec3; quat: Quat }> = {};
  for (const b of twin.robot.bodies) {
    for (const s of b.sites) {
      const p = rt.sitePose(s.name);
      if (p) sites[s.name] = p;
    }
  }
  return {
    rootPos: rootPose.pos,
    rootQuat: rootPose.quat,
    wheelAngles,
    wheelOmega,
    servoAngles,
    servoAnglesDeg,
    bodies,
    sites,
    sensorRays: lastSensorRays,
  };
}

function emitFrame(now: number, wallDt: number, steps: number, force = false): void {
  if (!activeManifest || !runtime || !solver) return;
  if (!force && now - lastFrameWall < 14) return;
  lastFrameWall = now;
  if (wallDt > 0 && steps > 0) {
    const inst = steps / wallDt;
    simFpsEma = simFpsEma ? simFpsEma * 0.9 + inst * 0.1 : inst;
  }
  seq++;
  const twin = activeManifest;
  const e = lastElec ?? solver.step(0, {});
  const telemetry = telemetryPending.length ? telemetryPending.splice(0, telemetryPending.length) : [makeTelemetrySample()];
  if (telemetry.length > 30) telemetry.splice(0, telemetry.length - 30);

  const motorsFrame: SimFrame['electrical']['motors'] = {};
  for (const m of twin.robot.motors) {
    const mo = e.motors[m.id];
    motorsFrame[m.id] = {
      duty: mo?.duty ?? 0,
      currentA: mo?.currentA ?? 0,
      torqueNm: mo?.torqueNm ?? 0,
      emfV: mo?.emfV ?? 0,
      appliedV: mo?.appliedV ?? 0,
      omega: lastOmega[m.id] ?? 0,
      stalled: !!mo?.stalled,
    };
  }
  const servosFrame: SimFrame['electrical']['servos'] = {};
  for (const s of twin.robot.servos) {
    const ls = lastServos[s.id];
    servosFrame[s.id] = {
      targetDeg: ls?.targetDeg ?? 90,
      actualDeg: ls?.actualDeg ?? 90,
      currentA: ls?.currentA ?? 0,
      stalled: !!ls?.stalled,
    };
  }
  const pumpsFrame: SimFrame['electrical']['pumps'] = {};
  for (const p of twin.electrical.pumps) {
    pumpsFrame[p.id] = { currentA: e.pumps[p.id]?.currentA ?? 0, on: !!lastPumps[p.id] };
  }
  const stalledMotors = twin.robot.motors.filter((m) => e.motors[m.id]?.stalled).map((m) => m.id);
  const overcurrent = Object.values(e.rails).some((r) => r.currentA > r.maxCurrentA) || Object.values(e.motors).some((m) => m.stalled);

  let mcuSnap: SimFrame['mcu'];
  if (mcu) {
    try {
      const st = mcu.snapshot();
      mcuSnap = {
        pins: st.pins,
        leds: st.leds,
        buzzers: st.buzzers,
        servos: st.servos,
        motors: st.motors,
        relays: st.relays,
        sensors: st.sensors,
        activity: st.activity,
        displays: st.displays,
      };
    } catch {
      mcuSnap = undefined;
    }
  }

  const serial = pendingSerial.splice(0, pendingSerial.length);
  const frame: SimFrame = {
    type: 'frame',
    seq,
    simTime,
    wallMs: now,
    simFps: Math.round(simFpsEma),
    status: paused ? 'paused' : 'running',
    pose: buildPoseFrame(),
    electrical: {
      batteryV: e.batteryV,
      batteryA: e.batteryCurrentA,
      soc: e.soc,
      brownout: e.brownout,
      brownoutCount: brownoutResets,
      rails: e.rails,
      motors: motorsFrame,
      servos: servosFrame,
      pumps: pumpsFrame,
      totalCurrentA: e.totalCurrentA,
    },
    sensors: lastSensors,
    faults: {
      brownout: e.brownout,
      brownoutNets: e.brownoutNets,
      collision: lastCollision.collision,
      stalledMotors,
      overcurrent,
    },
    controller: {
      mode: controllerMode,
      firmwareLoaded: !!firmwareInfo.hex,
      firmwareRunning: !!mcu && controllerMode === 'firmware' && resetHold <= 0 && !firmwareInfo.error,
      ...(firmwareInfo.error ? { firmwareError: firmwareInfo.error } : {}),
      policyLoaded: !!policy,
      ...(policy ? { policyName: policy.spec.name } : {}),
      resetHold: resetHold > 0,
      brownoutResets,
    },
    serial,
    telemetry,
    ...(mcuSnap ? { mcu: mcuSnap } : {}),
    engine: { physics: 'mujoco-wasm', stepHz: STEP_HZ, wallDtMs: Math.round(wallDt * 10000) / 10 },
  };
  post({ type: 'frame', frame });
}

// ── Main loop ────────────────────────────────────────────────────────────────

function loop(): void {
  const now = performance.now();
  const wallDt = Math.min(0.1, (now - lastLoopWall) / 1000);
  lastLoopWall = now;
  if (!runtime || !activeManifest || !solver) return;
  if (paused) return;
  stepAccumulator += wallDt * STEP_HZ * timeScale;
  const maxSteps = Math.ceil((STEP_HZ * timeScale) / 30) + 8;
  const steps = Math.min(maxSteps, Math.floor(stepAccumulator));
  stepAccumulator -= steps;
  if (steps <= 0) return;
  for (let i = 0; i < steps; i++) stepOnceInternal();
  // telemetry sample per render frame (~60 Hz), regardless of physics steps
  if (now - lastFrameWall >= (lowPower ? 34 : 14)) {
    telemetryPending.push(makeTelemetrySample());
    emitFrame(now, wallDt, steps);
  }
}

function startLoop(): void {
  if (loopStarted) return;
  loopStarted = true;
  lastLoopWall = performance.now();
  setInterval(loop, 8);
}

async function ensureMujoco(): Promise<MujocoModule> {
  if (mj) return mj;
  let p: Promise<MujocoModule> | null = mjPromise;
  if (!p) {
    p = (loadMujoco as any)({ locateFile: (path: string) => `/wasm/${path}` }) as Promise<MujocoModule>;
    mjPromise = p;
  }
  const mod = await p;
  mj = mod;
  return mod;
}

// ── Message handling ─────────────────────────────────────────────────────────

let messageChain: Promise<void> = Promise.resolve();

// Messages are processed strictly in order (init/loadTwin await WASM + MuJoCo model
// creation; setFirmware/loadPolicy must not run concurrently with them).
self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as ToWorker;
  messageChain = messageChain.then(() => handleMessage(msg)).catch((e) => {
    post({ type: 'error', message: `${(e as Error)?.message ?? String(e)}` });
  });
};

async function handleMessage(msg: ToWorker): Promise<void> {
  try {
    switch (msg.type) {
      case 'init': {
        await ensureMujoco();
        initialSoc = clamp(msg.options?.initialSoc ?? 0.85, 0, 1);
        timeScale = clamp(msg.options?.timeScale ?? 1, 0.25, 4);
        paused = !!msg.options?.paused;
        randomization = { enabled: !!msg.options?.domainRandomization, seed: msg.options?.seed ?? 1 };
    lowPower = !!msg.options?.lowPower;
        firmwareInfo = {};
        mcu = null;
        policy = null;
        controllerMode = 'firmware';
        applyTwin(msg.manifest, msg.doc, msg.catalogParts, false, true);
        post({ type: 'ready', manifest: activeManifest!, arena: arena!, stepHz: STEP_HZ });
        startLoop();
        break;
      }
      case 'loadTwin': {
        applyTwin(msg.manifest, msg.doc, msg.catalogParts, msg.keepArena !== false, true);
        post({ type: 'ready', manifest: activeManifest!, arena: arena!, stepHz: STEP_HZ });
        break;
      }
      case 'setArena': {
        if (!baseManifest) break;
        arena = msg.arena;
        refreshActiveManifest();
        if (msg.keepState === false) {
          resetSim();
        } else {
          rebuildRuntime(true);
          emitFrame(performance.now(), 0, 0, true);
        }
        break;
      }
      case 'setPaused': {
        paused = msg.paused;
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'stepOnce': {
        if (!runtime || !activeManifest || !solver) break;
        const n = Math.max(1, Math.min(240, msg.steps ?? FRAME_EVERY));
        for (let i = 0; i < n; i++) stepOnceInternal();
        telemetryPending.push(makeTelemetrySample());
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setTimeScale': {
        timeScale = clamp(msg.scale, 0.25, 4);
        break;
      }
      case 'setLowPower': {
        lowPower = !!msg.enabled;
        break;
      }
      case 'reset': {
        if (typeof msg.initialSoc === 'number') initialSoc = clamp(msg.initialSoc, 0, 1);
        if (typeof msg.seed === 'number') randomization.seed = msg.seed;
        rng = mulberry32(randomization.seed ^ 0x9e3779b9);
        resetSim();
        break;
      }
      case 'setInitialSoc': {
        initialSoc = clamp(msg.soc, 0, 1);
        solver?.setSoc(initialSoc);
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setRandomization': {
        randomization.enabled = msg.enabled;
        if (typeof msg.seed === 'number') randomization.seed = msg.seed;
        resetSim();
        break;
      }
      case 'setFirmware': {
        if (msg.error) {
          firmwareInfo = { error: msg.error, board: msg.board, entry: msg.entry };
          mcu = null;
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message: msg.error });
          break;
        }
        if (!msg.hexBase64) {
          firmwareInfo = { error: 'No compiled firmware image', board: msg.board, entry: msg.entry };
          mcu = null;
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message: 'No compiled firmware image' });
          break;
        }
        let hex = '';
        try {
          hex = atob(msg.hexBase64);
        } catch {
          hex = '';
        }
        firmwareInfo = { hex, board: msg.board, entry: msg.entry };
        const ok = createMcu();
        if (ok && controllerMode !== 'policy') controllerMode = 'firmware';
        resetSim();
        post({
          type: 'firmwareLoaded',
          board: msg.board,
          ...(msg.entry ? { entry: msg.entry } : {}),
          ok,
          ...(firmwareInfo.error ? { message: firmwareInfo.error } : {}),
        });
        break;
      }
      case 'loadPolicy': {
        try {
          const res = await PolicyRuntime.create(msg.onnx, msg.spec as PolicySpec);
          await policy?.dispose();
          policy = res.runtime;
          controllerMode = 'policy';
          prevAction = [0, 0];
          policyActions = [0, 0];
          policyAccum = 0;
          policyInFlight = false;
          post({
            type: 'policyLoaded',
            name: msg.spec.name,
            inputDim: msg.spec.obs.length,
            outputDim: 2,
            provider: res.runtime.provider,
            ...(res.warning ? { warning: res.warning } : {}),
          });
          emitFrame(performance.now(), 0, 0, true);
        } catch (e) {
          post({ type: 'error', message: `Policy load failed: ${(e as Error).message}` });
        }
        break;
      }
      case 'clearPolicy': {
        await policy?.dispose();
        policy = null;
        policyInFlight = false;
        policyActions = [0, 0];
        if (controllerMode === 'policy') controllerMode = mcu ? 'firmware' : 'idle';
        post({ type: 'policyCleared' });
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setController': {
        controllerMode = msg.mode;
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'poke': {
        if (!runtime) break;
        const d = msg.dir;
        const len = Math.hypot(d[0], d[1], d[2]) || 1;
        runtime.applyPokeImpulse([d[0] / len, d[1] / len, d[2] / len], Math.max(0, Math.min(2, msg.magnitude)));
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setButton': {
        buttonInputs.set(msg.componentId, msg.pressed);
        mcu?.pressButton(msg.componentId, msg.pressed);
        break;
      }
      case 'setSensorValue': {
        sensorOverrides.set(msg.sensorId, clamp(msg.normalized, 0, 1));
        break;
      }
      case 'setGoal': {
        goal = { x: msg.x, y: msg.y };
        break;
      }
      default:
        break;
    }
  } catch (e) {
    post({ type: 'error', message: `${(e as Error).message ?? String(e)}` });
  }
}
