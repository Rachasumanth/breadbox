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
  normalizeEnvironment,
  quatConj,
  quatRotate,
  recompileArena,
  ultrasonicRayDirs,
  type ArenaEnvironment,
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
import { AvrMcuBridge, isSupportedAvrBoard, unsupportedBoardMessage } from './engine/mcuBridge';
import { PolicyRuntime, buildObservation, getPolicyObsTerms, mapServoJointActions, normalizePolicySpec } from './engine/policyRuntime';
import { randomizeTwin, type RandomizationScales } from './engine/domainRandomizer';
import { computeSolarCoupling, computeTemperatureDerating } from '@breadbox/physics/environment';
import { computeSunState, type SunState } from '@breadbox/physics/sun';
import {
  applyEnvKeyToEnvironment,
  bodyPhysicalDims,
  buildEnvironmentInput,
  envKeyClamp,
  isActiveLowDigitalEnvSensor,
  normalizeEnvKeyForMcu,
  resolveAnalogEnvSensor,
  SCALAR_ENV_KEYS,
  sensorMatchesEnvKey as sensorMatchesEnvKeyHelper,
  waterForceForBody,
  windDragForBody,
  type BodyPhysicalDims,
} from './environmentModel';
import {
  FRAME_EVERY,
  STEP_DT,
  STEP_HZ,
  clampManualDrive,
  createEmptyManualControl,
  type ControllerMode,
  type FromWorker,
  type ManualControlState,
  type PolicySpec,
  type SensorRayViz,
  type SimEnvKey,
  type SimFaultSpec,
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
/** Queued bytes from the UI waiting to enter the simulated AVR USART RX buffer. */
let mcuSerialRxQueue: number[] = [];
const MAX_MCU_SERIAL_RX_BYTES = 4096;
let policy: PolicyRuntime | null = null;
let doc: any = null;
let catalogParts: any[] = [];
let catalogLookup: PartLookup | null = null;

let controllerMode: ControllerMode = 'firmware';
let manualControl: ManualControlState = createEmptyManualControl();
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
let lastRootAngVel: Vec3 = [0, 0, 0];
let lastRootPose = { pos: [0, 0, 0] as Vec3, quat: [1, 0, 0, 0] as Quat };
let lastImu = { accel: [0, 0, 9.81] as Vec3, gyro: [0, 0, 0] as Vec3 };
let lastServoTargets: Record<string, number> = {};
const lastServoDeg = new Map<string, number>();

const ultraState = new Map<string, { queue: Array<{ t: number; d: number }>; rays: number[]; hit: boolean; colliderId: string | null }>();
const servoStallState = new Map<string, { errTime: number; stalled: boolean }>();
const buttonInputs = new Map<string, boolean>();
const sensorOverrides = new Map<string, number>();
const activeFaults = new Map<string, SimFaultSpec>();
const stuckSensorValues = new Map<string, number>();
const stuckUltraValues = new Map<string, number>();
const envExtra: { humidity?: number; pressureHpa?: number; distanceM?: number } = {};
let goal = { x: 1.5, y: 0 };
let lastMoistureLevel = 0;
let lastThermalDerating = 1;
let waterIngressWarned = false;
let lastSunState: SunState | null = null;
let bodyDimsCache = new Map<string, BodyPhysicalDims>();

function envClamp(key: SimEnvKey, raw: number): number {
  return envKeyClamp(key, raw);
}

function sensorMatchesEnvKey(s: SensorDef, key: SimEnvKey): boolean {
  return sensorMatchesEnvKeyHelper(s, key);
}

/** Legacy humidity/pressure/distance overrides merged with the arena environment. */
function currentEnvExtra(): { humidity?: number; pressureHpa?: number; distanceM?: number } {
  const env = arena?.environment;
  return {
    ...envExtra,
    ...(env?.humidity !== undefined ? { humidity: env.humidity } : {}),
    ...(env?.pressureHpa !== undefined ? { pressureHpa: env.pressureHpa } : {}),
    ...(env?.distanceM !== undefined ? { distanceM: env.distanceM } : {}),
  };
}

function syncEnvExtraFromArena(): void {
  const env = arena?.environment;
  envExtra.humidity = env?.humidity;
  envExtra.pressureHpa = env?.pressureHpa;
  envExtra.distanceM = env?.distanceM;
}

function clearChangedEnvOverrides(prevEnv: ArenaEnvironment | undefined, nextEnv: ArenaEnvironment | undefined): void {
  if (!nextEnv) return;
  for (const key of SCALAR_ENV_KEYS) {
    if (nextEnv[key] !== undefined && nextEnv[key] !== prevEnv?.[key]) {
      clearConflictingOverrides(key);
    }
  }
  if (nextEnv.water?.rain !== undefined && nextEnv.water.rain !== prevEnv?.water?.rain) {
    clearConflictingOverrides('rain');
  }
  if (nextEnv.water?.levelM !== undefined && nextEnv.water.levelM !== prevEnv?.water?.levelM) {
    clearConflictingOverrides('waterLevel');
  }
  if (nextEnv.water?.enabled !== undefined && nextEnv.water.enabled !== prevEnv?.water?.enabled) {
    clearConflictingOverrides('waterLevel');
  }
}

function clearConflictingOverrides(key: SimEnvKey): void {
  if (!activeManifest) return;
  for (const s of activeManifest.sensors) {
    if (sensorMatchesEnvKey(s, key)) {
      sensorOverrides.delete(s.id);
      sensorOverrides.delete(s.componentId);
    }
  }
}

function faultFor(componentId: string, sensorId?: string): SimFaultSpec | undefined {
  return (sensorId ? activeFaults.get(sensorId) : undefined) ?? activeFaults.get(componentId);
}

function railSagTargetV(): number | undefined {
  let minV: number | undefined;
  for (const f of activeFaults.values()) {
    if (f.type === 'rail_sag') {
      const target = typeof f.value === 'number' && Number.isFinite(f.value) ? clamp(f.value, 0, 24) : 3.6;
      minV = minV === undefined ? target : Math.min(minV, target);
    }
  }
  return minV;
}

function pushEnvPhysicalToMcu(simAny: any, key: SimEnvKey, value: number): void {
  if (!simAny) return;
  if (typeof simAny.setSensorPhysical === 'function') {
    simAny.setSensorPhysical(key, value);
  }
  if (activeManifest && typeof simAny.setEnvironmentValue === 'function') {
    const norm = normalizeEnvKeyForMcu(key, value);
    for (const s of activeManifest.sensors) {
      if (sensorMatchesEnvKey(s, key)) {
        simAny.setEnvironmentValue(s.componentId, norm);
      }
    }
  }
}

function pushAllEnvPhysicalToMcu(): void {
  const simAny = mcu?.sim as any;
  if (!simAny || !arena?.environment) return;
  const env = arena.environment;
  const extra = currentEnvExtra();
  const light = env.light ?? (env.sun ? clamp(env.sun.lux / 100_000, 0, 1) : undefined);
  if (light !== undefined) pushEnvPhysicalToMcu(simAny, 'light', light);
  const sunLux = env.sun?.lux ?? lastSunState?.lux;
  if (sunLux !== undefined && typeof simAny.setSensorPhysical === 'function') {
    simAny.setSensorPhysical('lux', sunLux);
  }
  for (const key of SCALAR_ENV_KEYS) {
    if (key === 'light') continue;
    const value =
      key === 'humidity' ? (env.humidity ?? extra.humidity)
      : key === 'pressureHpa' ? (env.pressureHpa ?? extra.pressureHpa)
      : key === 'distanceM' ? (env.distanceM ?? extra.distanceM)
      : env[key];
    if (value !== undefined) pushEnvPhysicalToMcu(simAny, key, value);
  }
  if (env.water?.rain !== undefined) pushEnvPhysicalToMcu(simAny, 'rain', env.water.rain);
  if (env.water?.enabled && env.water.levelM !== undefined) pushEnvPhysicalToMcu(simAny, 'waterLevel', env.water.levelM);
}

/** Derive `sun` + `light` from `solar` when a caller supplied only the solar clock config. */
function ensureSunState(): void {
  if (!arena?.environment) return;
  const env = arena.environment;
  if (env.sun) {
    lastSunState = env.sun as SunState;
    return;
  }
  if (!env.solar) return;
  const sun = computeSunState(env.solar);
  lastSunState = sun;
  arena = { ...arena, environment: { ...env, sun, light: sun.light } };
  if (activeManifest) activeManifest = { ...activeManifest, arena };
}

function refreshBodyDims(): void {
  bodyDimsCache = new Map();
  if (!activeManifest) return;
  for (const b of activeManifest.robot.bodies) {
    bodyDimsCache.set(b.id, bodyPhysicalDims(b, b.massKg || 0.05));
  }
}

let prevAction: [number, number] = [0, 0];
let policyActions: number[] = [0, 0];
let policyServoTargets: Record<string, number> = {};
let policyStartSimTime = 0;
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

interface McuUsartLike {
  rxBusy?: boolean;
  rxEnable?: boolean;
  config?: { UCSRA?: number };
  cpu?: { data?: ArrayLike<number> };
  writeByte?: (value: number, immediate?: boolean) => boolean | undefined;
}

function enqueueMcuSerial(text: string): void {
  if (!mcu) {
    pushSerialLine('[serial] no simulated MCU running — serial input not delivered');
    emitFrame(performance.now(), 0, 0, true);
    return;
  }
  if (!text) return;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    if (mcuSerialRxQueue.length >= MAX_MCU_SERIAL_RX_BYTES) {
      pushSerialLine('[serial] simulated MCU RX buffer full — input truncated');
      emitFrame(performance.now(), 0, 0, true);
      break;
    }
    mcuSerialRxQueue.push(byte);
  }
}

/**
 * Feed one queued byte into the AVR USART receiver when it can accept one.
 * AVRUSART has no RX FIFO, so wait for the previous frame to finish (rxBusy)
 * and for firmware to consume the previous byte (RXC cleared) before injecting
 * the next byte. This keeps `Serial.available()` / `Serial.read()` lossless.
 */
function feedMcuSerialRx(): void {
  if (!mcu || mcuSerialRxQueue.length === 0) return;
  const usart = (mcu.sim as unknown as { usart?: McuUsartLike }).usart;
  if (!usart || typeof usart.writeByte !== 'function') return;
  if (usart.rxBusy) return;
  if (usart.rxEnable === false) return;
  const ucsra = usart.config?.UCSRA ?? 0xc0;
  const data = usart.cpu?.data;
  if (data && (data[ucsra] & 0x80) !== 0) return;
  const next = mcuSerialRxQueue.shift();
  if (next === undefined) return;
  const accepted = usart.writeByte(next, false);
  if (accepted === false) mcuSerialRxQueue.unshift(next);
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
  refreshBodyDims();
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

function collectActiveInstrumentPins(manifest: DigitalTwinManifest | null): string[] {
  const pins = new Set<string>([
    'D0', 'D1',
    'A4', 'A5',
    'D10', 'D11', 'D12', 'D13',
    'D3', 'D5', 'D6', 'D9',
  ]);
  if (!manifest) return [...pins];
  for (const m of manifest.robot.motors) {
    if (m.pins.in1) pins.add(m.pins.in1);
    if (m.pins.in2) pins.add(m.pins.in2);
    if (m.pins.en) pins.add(m.pins.en);
  }
  for (const s of manifest.robot.servos) {
    if (s.signalPin) pins.add(s.signalPin);
  }
  for (const r of manifest.electrical.relays) {
    if (r.inputPin) pins.add(r.inputPin);
  }
  for (const s of manifest.sensors) {
    for (const p of Object.values(s.pins)) {
      if (typeof p === 'string' && p) pins.add(p);
    }
  }
  return [...pins];
}

function createMcu(): boolean {
  mcu = null;
  mcuSerialRxQueue = [];
  if (!firmwareInfo.hex || !doc || !catalogLookup) return false;
  const board = firmwareInfo.board ?? '';
  if (!isSupportedAvrBoard(board)) {
    firmwareInfo.error = unsupportedBoardMessage(board);
    return false;
  }
  try {
    mcu = new AvrMcuBridge(doc, catalogLookup, firmwareInfo.hex, board);
    mcu.setCapturedPins(collectActiveInstrumentPins(activeManifest));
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
  mcuSerialRxQueue = [];
  telemetryPending = [];
  simFpsEma = 0;
  stepAccumulator = 0;
  ultraState.clear();
  servoStallState.clear();
  stuckSensorValues.clear();
  stuckUltraValues.clear();
  manualControl = createEmptyManualControl();
  buttonInputs.clear();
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
  lastRootAngVel = [0, 0, 0];
  lastImu = { accel: [0, 0, 9.81], gyro: [0, 0, 0] };
  prevAction = [0, 0];
  policyActions = [0, 0];
  policyServoTargets = {};
  policyStartSimTime = 0;
  policyAccum = 0;
  policyInFlight = false;
  lastMoistureLevel = 0;
  lastThermalDerating = 1;
  waterIngressWarned = false;
  lastSunState = null;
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
  const rawArena = keepArena && arena ? arena : structuredClone(manifest.arena);
  arena = { ...rawArena, environment: normalizeEnvironment(rawArena.environment) };
  syncEnvExtraFromArena();
  ensureSunState();
  refreshActiveManifest();
  if (!activeManifest) return;
  solver = new ElectricalSolver(activeManifest, { initialSoc });
  const board = newDoc?.firmware?.board ?? firmwareInfo.board;
  if (firmwareInfo.board && newDoc?.firmware?.board && newDoc.firmware.board !== firmwareInfo.board) {
    mcu = null;
    firmwareInfo = {};
  }
  if (manifest.capabilities?.firmwareLoop === false || (board && !isSupportedAvrBoard(board))) {
    mcu = null;
    firmwareInfo = {
      board,
      entry: newDoc?.firmware?.entry ?? firmwareInfo.entry,
      error: manifest.capabilities?.firmwareReason ?? unsupportedBoardMessage(board),
    };
    if (controllerMode === 'firmware') controllerMode = 'idle';
  } else if (firmwareInfo.hex) {
    const ok = createMcu();
    if (!ok && controllerMode === 'firmware') controllerMode = 'idle';
  }
  if (mcu) {
    mcu.setCapturedPins(collectActiveInstrumentPins(activeManifest));
  }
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
  const simAny = mcu?.sim as any;
  const extra = currentEnvExtra();
  const readings: Record<string, { value: number; unit?: string; label?: string }> = {};
  const raysViz: Record<string, SensorRayViz> = {};
  let ultraM = lastUltrasonicM;

  // Always compute IMU body-frame accel/gyro so I2C MPU6050 firmware sees live 3D tilt/motion
  // even when no explicit manifest sensor row exists.
  const properImu: Vec3 = [lastRootAccel[0], lastRootAccel[1], lastRootAccel[2] + 9.81];
  const bodyAccel = quatRotate(quatConj(lastRootPose.quat as Quat), properImu);
  lastImu = { accel: bodyAccel, gyro: [0, 0, lastYawRate] };
  if (simAny && typeof simAny.setImuSample === 'function') {
    const tempC = ar.environment?.temperatureC ?? 25;
    simAny.setImuSample(
      bodyAccel[0], bodyAccel[1], bodyAccel[2],
      0, 0, lastYawRate,
      tempC,
    );
  }

  // Forward global physical environment values to protocol-level device emulators (BH1750, BMP/BME280, DHT, VL53L0X).
  if (simAny && typeof simAny.setSensorPhysical === 'function') {
    const env = ar.environment;
    const light = env?.light ?? (env?.sun ? clamp(env.sun.lux / 100_000, 0, 1) : undefined);
    if (light !== undefined) simAny.setSensorPhysical('light', light);
    if (env?.sun?.irradianceWm2 !== undefined) {
      const coupling = computeSolarCoupling({
        solarIrradianceWM2: env.sun.irradianceWm2,
        cloudTransmission: 1,
        incidenceAngleDeg: 0,
      });
      simAny.setSensorPhysical('lux', coupling.lux);
    } else if ((env?.sun?.lux ?? lastSunState?.lux) !== undefined) {
      simAny.setSensorPhysical('lux', (env?.sun?.lux ?? lastSunState?.lux)!);
    }
    if (env?.temperatureC !== undefined) simAny.setSensorPhysical('temperatureC', env.temperatureC);
    if (extra.humidity !== undefined) simAny.setSensorPhysical('humidity', extra.humidity);
    if (extra.pressureHpa !== undefined) simAny.setSensorPhysical('pressureHpa', extra.pressureHpa);
    if (extra.distanceM !== undefined) simAny.setSensorPhysical('distanceM', extra.distanceM);
    if (env?.water?.rain !== undefined) simAny.setSensorPhysical('rain', env.water.rain);
    if (env?.water?.enabled && env.water.levelM !== undefined) simAny.setSensorPhysical('waterLevel', env.water.levelM);
  }

  for (const s of activeManifest.sensors) {
    const fault = faultFor(s.componentId, s.id);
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
        const distOverride = sensorOverrides.get(s.id) ?? sensorOverrides.get(s.componentId);
        const rawDist = distOverride !== undefined
          ? clamp(params.minM + clamp(distOverride, 0, 1) * (params.maxM - params.minM), params.minM, params.maxM)
          : extra.distanceM !== undefined
            ? clamp(extra.distanceM, params.minM, params.maxM)
            : reading.distanceM;
        st.queue.push({ t: simTime, d: rawDist });
        while (st.queue.length > 64) st.queue.shift();
        const cutoff = simTime - params.latencyMs / 1000;
        let delayed = rawDist;
        for (let i = st.queue.length - 1; i >= 0; i--) {
          if (st.queue[i].t <= cutoff) {
            delayed = st.queue[i].d;
            break;
          }
        }
        let label = `${(delayed * 100).toFixed(1)} cm`;
        if (fault?.type === 'open') {
          delayed = params.maxM;
          label = 'OPEN';
        } else if (fault?.type === 'short_gnd') {
          delayed = 0;
          label = 'SHORT GND';
        } else if (fault?.type === 'stuck') {
          if (!stuckUltraValues.has(s.id)) stuckUltraValues.set(s.id, delayed);
          delayed = stuckUltraValues.get(s.id)!;
          label = `${(delayed * 100).toFixed(1)} cm (STUCK)`;
        }
        st.rays = reading.rays;
        st.hit = reading.hit;
        st.colliderId = reading.colliderId;
        mcu?.setDistanceCm(s.componentId, delayed * 100);
        if (simAny && typeof simAny.setSensorPhysical === 'function') {
          simAny.setSensorPhysical(s.componentId, delayed);
        }
        readings[s.id] = { value: Math.round(delayed * 1000) / 1000, unit: 'm', label };
        ultraM = delayed;
        const dirs = ultrasonicRayDirs(params);
        const ends: Vec3[] = [];
        const dists: number[] = [];
        for (let i = 0; i < dirs.length; i++) {
          const wd = quatRotate(pose.quat, dirs[i]);
          const d = (distOverride !== undefined || extra.distanceM !== undefined) ? delayed : (reading.rays[i] ?? params.maxM);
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
        const btnIr =
          buttonInputs.get(s.id) ??
          buttonInputs.get(s.componentId) ??
          manualControl.buttons[s.id] ??
          manualControl.buttons[s.componentId];
        const ovIr = sensorOverrides.get(s.id) ?? sensorOverrides.get(s.componentId);
        let dig = btnIr !== undefined ? (btnIr ? 1 : 0) : ovIr !== undefined ? (ovIr >= 0.5 ? 1 : 0) : reading.digital;
        let label = dig ? 'LINE' : 'FLOOR';
        if (fault?.type === 'open' || fault?.type === 'short_gnd') {
          dig = 0;
          label = fault.type === 'open' ? 'OPEN' : 'SHORT GND';
        } else if (fault?.type === 'stuck') {
          if (!stuckSensorValues.has(s.id)) stuckSensorValues.set(s.id, dig);
          dig = stuckSensorValues.get(s.id)! >= 0.5 ? 1 : 0;
          label = `${dig ? 'LINE' : 'FLOOR'} (STUCK)`;
        }
        if (s.pins.signal) mcu?.setBoardAnalog(s.pins.signal, dig ? 5 : 0);
        readings[s.id] = { value: dig, unit: '', label };
        break;
      }
      case 'imu': {
        // proper acceleration in body frame from finite-difference root acceleration
        const gNoise = num(s.params.gyroNoise, 0.01);
        const aNoise = num(s.params.accelNoise, 0.05);
        let accel: Vec3 = [bodyAccel[0] + gaussian(rng) * aNoise, bodyAccel[1] + gaussian(rng) * aNoise, bodyAccel[2] + gaussian(rng) * aNoise];
        let gyro: Vec3 = [gaussian(rng) * gNoise, gaussian(rng) * gNoise, lastYawRate + gaussian(rng) * gNoise];
        let label = `${gyro[2].toFixed(2)} rad/s`;
        if (fault?.type === 'open' || fault?.type === 'short_gnd') {
          accel = [0, 0, 0];
          gyro = [0, 0, 0];
          label = fault.type === 'open' ? 'OPEN' : 'SHORT GND';
        } else if (fault?.type === 'stuck') {
          if (!stuckSensorValues.has(s.id)) stuckSensorValues.set(s.id, gyro[2]);
          gyro[2] = stuckSensorValues.get(s.id)!;
          label = `${gyro[2].toFixed(2)} rad/s (STUCK)`;
        }
        lastImu = { accel, gyro };
        if (simAny && typeof simAny.setImuSample === 'function') {
          simAny.setImuSample(accel[0], accel[1], accel[2], gyro[0], gyro[1], gyro[2], ar.environment?.temperatureC ?? 25);
        }
        readings[s.id] = { value: Math.round(gyro[2] * 1000) / 1000, unit: 'rad/s', label };
        break;
      }
      case 'encoder': {
        const ang = runtime.jointQpos(String(s.params.jointId));
        let ticks = Math.round((ang / (2 * Math.PI)) * num(s.params.cpr, 20));
        let label = `${ticks} ticks`;
        if (fault?.type === 'open' || fault?.type === 'short_gnd') {
          ticks = 0;
          label = fault.type === 'open' ? 'OPEN' : 'SHORT GND';
        } else if (fault?.type === 'stuck') {
          if (!stuckSensorValues.has(s.id)) stuckSensorValues.set(s.id, ticks);
          ticks = stuckSensorValues.get(s.id)!;
          label = `${ticks} ticks (STUCK)`;
        }
        readings[s.id] = { value: ticks, unit: 'ticks', label };
        break;
      }
      case 'analog_env':
      case 'digital_env': {
        const sensorName = String(s.params.sensor ?? '').toLowerCase();
        // Derive fallback normalized reading from physical arena effects (light, water/rain,
        // temperature, humidity, pressure, distance, gas, motion, power, CO2, PM2.5, etc.).
        const envFallback = resolveAnalogEnvSensor(
          ar.environment,
          sensorName,
          { ...extra, moistureLevel: lastMoistureLevel },
          lastRootPose.pos[2],
        );
        const btnEnv =
          buttonInputs.get(s.id) ??
          buttonInputs.get(s.componentId) ??
          manualControl.buttons[s.id] ??
          manualControl.buttons[s.componentId];
        const manual = sensorOverrides.get(s.id) ?? sensorOverrides.get(s.componentId);
        // Digital switches default to inactive (0) rather than 0.5, so an unstimulated
        // PIR/reed/tilt module does not spuriously report a trigger.
        const defaultNorm = s.type === 'digital_env' ? 0 : num(s.params.defaultNormalized, 0.5);
        let n = btnEnv !== undefined ? (btnEnv ? 1 : 0) : clamp(manual ?? envFallback ?? defaultNorm, 0, 1);
        let label = n.toFixed(2);
        if (fault?.type === 'open') {
          n = 0;
          label = 'OPEN';
        } else if (fault?.type === 'short_gnd') {
          n = 0;
          label = 'SHORT GND';
        } else if (fault?.type === 'stuck') {
          if (!stuckSensorValues.has(s.id)) stuckSensorValues.set(s.id, n);
          n = stuckSensorValues.get(s.id)!;
          label = `${n.toFixed(2)} (STUCK)`;
        }
        let level: number;
        if (s.type === 'digital_env') {
          // Boolean threshold at 0.5. Active-low modules (IR obstacle, Hall, reed,
          // flame comparator, float switch) pull their output LOW when triggered.
          const active = n >= 0.5;
          level = isActiveLowDigitalEnvSensor(sensorName) ? (active ? 0 : 1) : (active ? 1 : 0);
        } else {
          // Soil/moisture modules invert their analog output: wetter soil → lower voltage.
          level = /soil|moisture/.test(sensorName) ? 1 - n : n;
        }
        if (fault?.type === 'short_gnd' || fault?.type === 'open') level = 0;
        // Update internal device state first, then drive the board pin directly so the
        // worker's threshold/polarity logic is authoritative.
        if (simAny && typeof simAny.setEnvironmentValue === 'function') {
          simAny.setEnvironmentValue(s.componentId, n);
        }
        if (s.pins.signal) mcu?.setBoardAnalog(s.pins.signal, level * 5);
        readings[s.id] = {
          value: s.type === 'digital_env' ? level : n,
          unit: '',
          label: s.type === 'digital_env' ? (level ? 'HIGH' : 'LOW') : label,
        };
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

function findServoJointMeta(name: string): { jointId: string; actuatorId: string; componentId: string; id: string } | null {
  if (!activeManifest) return null;
  for (const s of activeManifest.robot.servos) {
    if (s.id === name || s.componentId === name || s.jointId === name) {
      return { id: s.id, componentId: s.componentId, jointId: s.jointId, actuatorId: s.actuatorId };
    }
  }
  const extra = (activeManifest as unknown as { servoJoints?: Array<{ componentId: string; jointName: string; actuatorName: string }> }).servoJoints;
  if (Array.isArray(extra)) {
    for (const j of extra) {
      if (j.componentId === name || j.jointName === name) {
        return { id: j.componentId, componentId: j.componentId, jointId: j.jointName, actuatorId: j.actuatorName };
      }
    }
  }
  return null;
}

function featureValue(name: string, rootPose: { pos: Vec3; quat: Quat }, omega: Record<string, number>, e: SolverOutput | null): number {
  if (!activeManifest) return 0;
  // Spider / legged servo-joint RL observation terms (matches backend/rl_engine/spider/spider.xml)
  if (name.startsWith('joint_pos_')) {
    const jName = name.slice('joint_pos_'.length);
    const meta = findServoJointMeta(jName);
    if (runtime) return runtime.jointQpos(meta?.jointId ?? jName);
    return 0;
  }
  if (name.startsWith('joint_vel_')) {
    const jName = name.slice('joint_vel_'.length);
    const meta = findServoJointMeta(jName);
    if (runtime) return runtime.jointQvel(meta?.jointId ?? jName);
    return 0;
  }
  if (name === 'base_roll') {
    const [w, x, y, z] = rootPose.quat;
    return Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  }
  if (name === 'base_pitch') {
    const [w, x, y, z] = rootPose.quat;
    return Math.asin(clamp(2 * (w * y - z * x), -1, 1));
  }
  if (name === 'base_height') {
    return rootPose.pos[2];
  }
  if (name === 'base_vx_local' || name === 'base_vy_local') {
    const localVel = quatRotate(quatConj(rootPose.quat), lastRootVel);
    return name === 'base_vx_local' ? localVel[0] : localVel[1];
  }
  if (name === 'base_wx') return lastRootAngVel[0];
  if (name === 'base_wy') return lastRootAngVel[1];
  if (name === 'base_wz') return lastRootAngVel[2];
  if (name === 'phase_sin' || name === 'phase_cos') {
    const gaitHz = policy?.spec.gaitHz ?? policy?.spec.action?.gaitHz ?? 1.5;
    const phase = 2 * Math.PI * gaitHz * Math.max(0, simTime - policyStartSimTime);
    return name === 'phase_sin' ? Math.sin(phase) : Math.cos(phase);
  }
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
    feedMcuSerialRx();
    mcu.step(STEP_DT);
    ingestSerial(mcu.drainSerial());
    for (const m of motors) {
      const f = faultFor(m.componentId, m.id);
      if (f?.type === 'open' || f?.type === 'short_gnd') {
        out.duties[m.id] = { duty: 0, brake: false };
        continue;
      }
      const in1 = mcu.pin(m.pins.in1) > 0.5 ? 1 : 0;
      const in2 = mcu.pin(m.pins.in2) > 0.5 ? 1 : 0;
      const enDuty = m.pins.en ? mcu.duty(m.pins.en) : 1;
      let duty = (in1 - in2) * enDuty;
      if (Math.abs(duty) < 0.01) duty = 0;
      const brake = in1 === 1 && in2 === 1 && (m.pins.en ? enDuty > 0.02 : true);
      out.duties[m.id] = { duty, brake };
    }
    for (const s of servos) {
      const f = faultFor(s.componentId, s.id);
      const actual = actualServoDeg(s);
      if (f?.type === 'open' || f?.type === 'short_gnd') {
        out.servoInputs[s.id] = { targetDeg: actual, actualDeg: actual, stalled: false };
        continue;
      }
      const pulse = mcu.servoPulseUs(s.signalPin);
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
      out.servoInputs[s.id] = { targetDeg: target, actualDeg: actual, stalled: st.stalled || f?.type === 'stall' };
    }
    for (const r of activeManifest.electrical.relays) {
      const f = faultFor(r.componentId, r.id);
      const level = f?.type === 'open' || f?.type === 'short_gnd' ? false : mcu.pin(r.inputPin) > 0.5;
      out.relays[r.id] = level;
    }
    for (const p of activeManifest.electrical.pumps) {
      const f = faultFor(p.componentId, p.id);
      out.pumps[p.id] = f?.type === 'open' || f?.type === 'short_gnd' ? false : (p.relayId ? !!out.relays[p.relayId] : false);
    }
    return out;
  }

  if (controllerMode === 'policy' && policy) {
    policyAccum += STEP_DT;
    const hz = policy.spec.controlHz ?? policy.spec.action?.controlHz ?? 20;
    const interval = 1 / Math.max(1, hz);
    const isServoPolicy = policy.spec.action?.type === 'servo_joints';
    // Advance exact step cadence with a small epsilon so 12 * (1/240) === 1/20 never misses a tick from float rounding.
    if (policyAccum + 1e-9 >= interval && !policyInFlight) {
      policyAccum = Math.max(0, policyAccum - interval);
      try {
        const p = policy;
        const obs = buildObservation(p.spec, (name) => featureValue(name, rootPose, omega, e));
        policyInFlight = true;
        // ONNX Runtime Web inference is async; keep the latest action while the next one runs.
        p.run(obs)
          .then((act) => {
            if (policy !== p) return;
            if (p.spec.action?.type === 'servo_joints') {
              const fallbackNames = activeManifest?.robot.servos.map((s) => s.componentId) ?? [];
              const mapped = mapServoJointActions(p.spec, act, fallbackNames);
              const nextTargets: Record<string, number> = {};
              const nextActions: number[] = [];
              for (const t of mapped) {
                nextTargets[t.jointName] = t.targetDeg;
                nextActions.push(t.action);
              }
              policyServoTargets = nextTargets;
              policyActions = nextActions;
              prevAction = [nextActions[0] ?? 0, nextActions[1] ?? 0];
            } else {
              const sc = p.spec.action?.scale ?? 1;
              const a0 = clamp((act[0] ?? 0) * sc, -1, 1);
              const a1 = clamp((act[1] ?? 0) * sc, -1, 1);
              policyActions = [a0, a1];
              prevAction = [a0, a1];
            }
          })
          .catch((err) => {
            if (policy !== p) return;
            pushSerialLine(`[policy] inference error: ${(err as Error)?.message ?? String(err)}`);
            policyActions = isServoPolicy ? [] : [0, 0];
          })
          .finally(() => {
            if (policy === p) policyInFlight = false;
          });
      } catch (err) {
        policyInFlight = false;
        pushSerialLine(`[policy] inference error: ${(err as Error).message}`);
        policyActions = isServoPolicy ? [] : [0, 0];
      }
    }
    if (isServoPolicy) {
      for (const m of motors) out.duties[m.id] = { duty: 0, brake: false };
      for (let i = 0; i < servos.length; i++) {
        const s = servos[i];
        const actual = actualServoDeg(s);
        const neutral = typeof policy.spec.action?.neutralDeg === 'number'
          ? policy.spec.action.neutralDeg
          : Array.isArray(policy.spec.action?.neutralDeg)
            ? (policy.spec.action.neutralDeg[i] ?? 90)
            : (policy.spec.action?.defaultServoDeg ?? 90);
        const target =
          policyServoTargets[s.id] ??
          policyServoTargets[s.componentId] ??
          policyServoTargets[s.jointId] ??
          neutral;
        out.servoInputs[s.id] = { targetDeg: clamp(target, 0, 180), actualDeg: actual, stalled: false };
      }
    } else {
      motors.forEach((m, i) => {
        const a = m.side === 'right' ? (policyActions[1] ?? 0) : m.side === 'left' ? (policyActions[0] ?? 0) : (policyActions[i] ?? 0);
        out.duties[m.id] = { duty: a, brake: false };
      });
      for (const s of servos) {
        const actual = actualServoDeg(s);
        const target = clamp(policy.spec.action?.defaultServoDeg ?? 90, 0, 180);
        out.servoInputs[s.id] = { targetDeg: target, actualDeg: actual, stalled: false };
      }
    }
    for (const r of activeManifest.electrical.relays) out.relays[r.id] = false;
    for (const p of activeManifest.electrical.pumps) out.pumps[p.id] = false;
    return out;
  }

  if (controllerMode === 'manual') {
    const drive = manualControl.drive ? clampManualDrive(manualControl.drive.left, manualControl.drive.right) : null;
    motors.forEach((m, i) => {
      const f = faultFor(m.componentId, m.id);
      if (f?.type === 'open' || f?.type === 'short_gnd') {
        out.duties[m.id] = { duty: 0, brake: false };
        return;
      }
      let duty = 0;
      if (Object.prototype.hasOwnProperty.call(manualControl.motors, m.id)) {
        const raw = manualControl.motors[m.id];
        duty = Number.isFinite(raw) ? clamp(raw, -1, 1) : 0;
      } else if (drive) {
        const key = `${m.id} ${m.componentId}`.toLowerCase();
        const isLeft = m.side === 'left' || /\bleft\b|_l$|^l_/.test(key);
        const isRight = m.side === 'right' || /\bright\b|_r$|^r_/.test(key);
        duty = isRight ? drive.right : isLeft ? drive.left : i % 2 === 0 ? drive.left : drive.right;
      }
      if (Math.abs(duty) < 0.005) duty = 0;
      out.duties[m.id] = { duty, brake: false };
    });
    for (const s of servos) {
      const f = faultFor(s.componentId, s.id);
      const actual = actualServoDeg(s);
      if (f?.type === 'open' || f?.type === 'short_gnd') {
        out.servoInputs[s.id] = { targetDeg: actual, actualDeg: actual, stalled: false };
        continue;
      }
      const hasOverride = Object.prototype.hasOwnProperty.call(manualControl.servos, s.id);
      const rawDeg = hasOverride ? manualControl.servos[s.id] : (lastServoTargets[s.id] ?? lastServoDeg.get(s.id) ?? 90);
      const target = clamp(Number.isFinite(rawDeg) ? rawDeg : 90, 0, 180);
      lastServoDeg.set(s.id, target);
      out.servoInputs[s.id] = { targetDeg: target, actualDeg: actual, stalled: f?.type === 'stall' };
    }
    for (const r of activeManifest.electrical.relays) {
      const f = faultFor(r.componentId, r.id);
      const on = Object.prototype.hasOwnProperty.call(manualControl.relays, r.id) ? !!manualControl.relays[r.id] : false;
      out.relays[r.id] = f?.type === 'open' || f?.type === 'short_gnd' ? false : on;
    }
    for (const p of activeManifest.electrical.pumps) {
      const f = faultFor(p.componentId, p.id);
      const on = Object.prototype.hasOwnProperty.call(manualControl.pumps, p.id)
        ? !!manualControl.pumps[p.id]
        : p.relayId
          ? !!out.relays[p.relayId]
          : false;
      out.pumps[p.id] = f?.type === 'open' || f?.type === 'short_gnd' ? false : on;
    }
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
  lastRootAngVel = runtime.rootAngularVelocity();
  lastYawRate = lastRootAngVel[2];

  const omega: Record<string, number> = {};
  for (const m of twin.robot.motors) omega[m.id] = runtime.jointQvel(m.jointId);

  // 2. Sensors read the 3D world and feed the MCU
  readSensorsAndFeed();

  // 3. Controller (firmware / policy / idle)
  const ctrl = runControllerFull(rootPose, omega, lastElec);

  // 4. Electrical solver (uses wheel ω from the current physics state; 'stall' fault locks ω to 0 for true stall current)
  const solverOmega: Record<string, number> = { ...omega };
  for (const m of twin.robot.motors) {
    if (faultFor(m.componentId, m.id)?.type === 'stall') solverOmega[m.id] = 0;
  }
  const inputs: SolverInputs = {
    motors: ctrl.duties,
    wheels: solverOmega,
    servos: ctrl.servoInputs,
    relays: ctrl.relays,
    pumps: ctrl.pumps,
  };
  const elec = solver.step(STEP_DT, inputs);

  // 4b. Apply 'rail_sag' fault directly to solver output rails so real brownout reset/logging fires.
  const sagV = railSagTargetV();
  if (sagV !== undefined) {
    elec.brownoutNets = [];
    for (const [netId, rail] of Object.entries(elec.rails)) {
      if (rail.voltageV > sagV) rail.voltageV = sagV;
      rail.brownout = rail.voltageV < rail.brownoutV;
      if (rail.brownout) elec.brownoutNets.push(netId);
    }
    elec.brownout = elec.brownoutNets.length > 0;
  }

  // 5. Brownout → real MCU reset + hold
  let zeroTorque = false;
  if (elec.brownout && !brownoutActive) {
    brownoutActive = true;
    brownoutResets++;
    resetHold = 0.05;
    zeroTorque = true;
    mcuSerialRxQueue = [];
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

  // 5b. Temperature derating (reuse the physics thermal model)
  lastThermalDerating = computeTemperatureDerating(arena.environment?.temperatureC ?? 24).deratingFactor;

  // 6. Apply actuator commands to MuJoCo
  for (const m of twin.robot.motors) {
    const mf = faultFor(m.componentId, m.id);
    const stalledFault = mf?.type === 'stall';
    const openOrShort = mf?.type === 'open' || mf?.type === 'short_gnd';
    const baseTorque = holdTorque || stalledFault || openOrShort ? 0 : (elec.motors[m.id]?.torqueNm ?? 0);
    runtime.setCtrl(m.actuatorId, baseTorque * lastThermalDerating);
  }
  for (const s of twin.robot.servos) {
    const sf = faultFor(s.componentId, s.id);
    const inp = ctrl.servoInputs[s.id];
    let targetDeg = holdTorque || sf?.type === 'stall' || sf?.type === 'open' || sf?.type === 'short_gnd' ? (inp?.actualDeg ?? 90) : (inp?.targetDeg ?? 90);
    if (lastThermalDerating < 0.999 && !holdTorque) {
      const actual = inp?.actualDeg ?? 90;
      targetDeg = actual + (targetDeg - actual) * lastThermalDerating;
    }
    const rad = ((targetDeg - 90) * Math.PI) / 180;
    runtime.setCtrl(s.actuatorId, clamp(rad, -Math.PI, Math.PI));
  }

  // 6b. Physical environment forces: per-body wind drag/gusts + water buoyancy/drag/flow.
  // Reuses the shared @breadbox/physics models instead of ad-hoc constants.
  const envFx = arena.environment;
  runtime.clearExternalForces();
  if (envFx) {
    const envInput = buildEnvironmentInput(
      envFx,
      { ...currentEnvExtra(), moistureLevel: lastMoistureLevel },
      simTime,
      STEP_DT,
    );
    let rootMoisture: number | undefined;
    const rootId = twin.robot.rootBodyId;
    for (const body of twin.robot.bodies) {
      const pose = body.id === rootId ? rootPose : runtime.bodyPose(body.id);
      if (!pose) continue;
      const bodyVel = body.id === rootId ? lastRootVel : runtime.bodyLinearVelocity(body.id);
      const dims = bodyDimsCache.get(body.id) ?? bodyPhysicalDims(body, body.massKg || 0.05);
      // The main chassis gets the original 0.03 m² reference area so light robots
      // respond realistically to gusts; limbs/sensors use their own geometry area.
      const area = body.id === rootId ? Math.max(dims.areaM2, 0.03) : dims.areaM2;
      const windForce = windDragForBody(envInput, bodyVel, area, body.id === rootId ? 1.1 : 1.25);
      let force: Vec3 = [windForce[0], windForce[1], windForce[2]];
      const torque: Vec3 = [0, 0, 0];

      if (body.id === rootId && envFx.wind && envFx.wind.speedMps > 0.05 && envFx.wind.gustiness > 0.01) {
        const gustTorque = envFx.wind.gustiness * 0.008 * envFx.wind.speedMps;
        torque[0] += gustTorque * Math.sin(simTime * 3.7);
        torque[1] += gustTorque * Math.cos(simTime * 2.9);
        torque[2] += gustTorque * 0.6 * Math.sin(simTime * 4.3);
      }

      const bottomZ = pose.pos[2] + dims.minLocalZ;
      const waterFx = waterForceForBody(envFx, envInput, dims, bottomZ, bodyVel);
      force = [force[0] + waterFx.force[0], force[1] + waterFx.force[1], force[2] + waterFx.force[2]];
      if (body.id === rootId) {
        rootMoisture = waterFx.waterState.moistureLevel;
        const sub = waterFx.waterState.submergedFraction;
        if (sub > 0.001) {
          torque[0] -= lastRootAngVel[0] * 0.12 * sub;
          torque[1] -= lastRootAngVel[1] * 0.12 * sub;
          torque[2] -= lastRootAngVel[2] * 0.15 * sub;
        }
      }
      const fMag = Math.abs(force[0]) + Math.abs(force[1]) + Math.abs(force[2]) + Math.abs(torque[0]) + Math.abs(torque[1]) + Math.abs(torque[2]);
      if (fMag > 1e-5) runtime.applyExternalForceToBody(body.id, force, torque, STEP_DT);
    }
    lastMoistureLevel = clamp(rootMoisture ?? lastMoistureLevel, 0, 1);
    if (!waterIngressWarned && lastMoistureLevel >= 0.45) {
      waterIngressWarned = true;
      pushSerialLine(`[environment] water ingress risk ${(lastMoistureLevel * 100).toFixed(0)}% — enclosure not sealed`);
    } else if (lastMoistureLevel < 0.2) {
      waterIngressWarned = false;
    }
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

function makeTelemetrySample(elecOverride?: SolverOutput): TelemetrySample {
  const twin = activeManifest!;
  const e = elecOverride ?? lastElec;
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
  const jointAngles: Record<string, number> = {};
  const jointVelocities: Record<string, number> = {};
  for (const s of twin.robot.servos) {
    const rad = rt.jointQpos(s.jointId);
    const vel = rt.jointQvel(s.jointId);
    const deg = clamp((rad * 180) / Math.PI + 90, 0, 180);
    servoAngles[s.id] = rad;
    servoAngles[s.componentId] = rad;
    servoAnglesDeg[s.id] = deg;
    servoAnglesDeg[s.componentId] = deg;
    jointAngles[s.jointId] = rad;
    jointAngles[s.componentId] = rad;
    jointVelocities[s.jointId] = vel;
    jointVelocities[s.componentId] = vel;
  }
  const extraServoJoints = (twin as unknown as { servoJoints?: Array<{ componentId: string; jointName: string }> }).servoJoints;
  if (Array.isArray(extraServoJoints)) {
    for (const j of extraServoJoints) {
      if (!(j.jointName in jointAngles)) {
        const rad = rt.jointQpos(j.jointName);
        const vel = rt.jointQvel(j.jointName);
        jointAngles[j.jointName] = rad;
        jointVelocities[j.jointName] = vel;
        servoAngles[j.componentId] = rad;
        servoAnglesDeg[j.componentId] = clamp((rad * 180) / Math.PI + 90, 0, 180);
      }
    }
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
    jointAngles,
    jointVelocities,
    bodies,
    sites,
    sensorRays: lastSensorRays,
  };
}

function computeDeviceCurrentsMa(
  twin: DigitalTwinManifest,
  e: SolverOutput,
  mcuSnap: SimFrame['mcu'],
): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (cid: string | undefined, ma: number) => {
    if (!cid || !Number.isFinite(ma) || ma <= 0) return;
    out[cid] = Math.round(((out[cid] ?? 0) + ma) * 100) / 100;
  };
  const staticCids = new Set<string>();
  for (const l of twin.electrical.loads) {
    if (l.dynamic !== 'static' || l.currentA <= 0) continue;
    staticCids.add(l.componentId);
    add(l.componentId, l.currentA * 1000);
  }
  for (const m of twin.robot.motors) {
    add(m.componentId, Math.abs(e.motors[m.id]?.currentA ?? 0) * 1000);
  }
  for (const s of twin.robot.servos) {
    add(s.componentId, Math.abs(e.servos[s.id]?.currentA ?? 0) * 1000);
  }
  for (const p of twin.electrical.pumps) {
    add(p.componentId, (e.pumps[p.id]?.currentA ?? 0) * 1000);
  }
  for (const r of twin.electrical.relays) {
    if (lastRelays[r.id]) add(r.componentId, r.coilCurrentA * 1000);
  }
  if (mcuSnap?.leds) {
    for (const [cid, duty] of Object.entries(mcuSnap.leds)) {
      if (!staticCids.has(cid) && duty > 0.01) add(cid, clamp(duty, 0, 1) * 15);
    }
  }
  if (mcuSnap?.rgbLeds) {
    for (const [cid, rgb] of Object.entries(mcuSnap.rgbLeds)) {
      const sum = clamp(rgb.r, 0, 1) + clamp(rgb.g, 0, 1) + clamp(rgb.b, 0, 1);
      if (!staticCids.has(cid) && sum > 0.01) add(cid, sum * 15);
    }
  }
  if (mcuSnap?.buzzers) {
    for (const [cid, bz] of Object.entries(mcuSnap.buzzers)) {
      if (!staticCids.has(cid) && bz?.on) add(cid, 25);
    }
  }
  // Apply fault effects honestly
  for (const [cid, f] of activeFaults.entries()) {
    if (f.type === 'open') out[cid] = 0;
    else if (f.type === 'short_gnd') {
      const shortMa = (typeof f.value === 'number' && Number.isFinite(f.value) && f.value > 0 ? f.value : 2.5) * 1000;
      out[cid] = Math.round(shortMa * 100) / 100;
    }
  }
  return out;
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
  if (!lastElec) lastElec = e;
  const telemetry = telemetryPending.length ? telemetryPending.splice(0, telemetryPending.length) : [makeTelemetrySample(e)];
  if (telemetry.length > 30) telemetry.splice(0, telemetry.length - 30);

  const motorsFrame: SimFrame['electrical']['motors'] = {};
  for (const m of twin.robot.motors) {
    const mo = e.motors[m.id];
    const stalledFault = faultFor(m.componentId, m.id)?.type === 'stall';
    motorsFrame[m.id] = {
      duty: mo?.duty ?? 0,
      currentA: mo?.currentA ?? 0,
      torqueNm: mo?.torqueNm ?? 0,
      emfV: mo?.emfV ?? 0,
      appliedV: mo?.appliedV ?? 0,
      omega: lastOmega[m.id] ?? 0,
      stalled: !!mo?.stalled || stalledFault,
    };
  }
  const servosFrame: SimFrame['electrical']['servos'] = {};
  for (const s of twin.robot.servos) {
    const ls = lastServos[s.id];
    servosFrame[s.id] = {
      targetDeg: ls?.targetDeg ?? 90,
      actualDeg: ls?.actualDeg ?? 90,
      currentA: ls?.currentA ?? 0,
      stalled: !!ls?.stalled || faultFor(s.componentId, s.id)?.type === 'stall',
    };
  }
  const pumpsFrame: SimFrame['electrical']['pumps'] = {};
  for (const p of twin.electrical.pumps) {
    pumpsFrame[p.id] = { currentA: e.pumps[p.id]?.currentA ?? 0, on: !!lastPumps[p.id] };
  }
  const stalledMotors = twin.robot.motors
    .filter((m) => e.motors[m.id]?.stalled || faultFor(m.componentId, m.id)?.type === 'stall')
    .map((m) => m.id);
  const hasShortFault = Array.from(activeFaults.values()).some((f) => f.type === 'short_gnd');
  const overcurrent =
    hasShortFault ||
    Object.values(e.rails).some((r) => r.currentA > r.maxCurrentA) ||
    Object.values(e.motors).some((m) => m.stalled);

  let mcuSnap: SimFrame['mcu'];
  if (mcu) {
    try {
      const st = mcu.snapshot() as any;
      const simAny = mcu.sim as any;
      const rgbLeds: Record<string, { r: number; g: number; b: number }> | undefined =
        st?.rgbLeds ?? (typeof simAny?.getRgbLeds === 'function' ? simAny.getRgbLeds() : undefined);
      const adcValues: unknown = simAny?.adc?.channelValues;
      const adcRefV =
        typeof simAny?.adc?.referenceVoltage === 'number' && simAny.adc.referenceVoltage > 0
          ? simAny.adc.referenceVoltage
          : 5;
      let adc: Record<string, number> | undefined;
      if (Array.isArray(adcValues)) {
        adc = {};
        for (let i = 0; i < adcValues.length; i++) {
          const volts = adcValues[i];
          if (typeof volts === 'number' && Number.isFinite(volts)) {
            adc[`A${i}`] = Math.min(1023, Math.max(0, Math.floor((volts / adcRefV) * 1024)));
          }
        }
      }
      mcuSnap = {
        pins: st.pins,
        ...(adc && Object.keys(adc).length > 0 ? { adc } : {}),
        leds: st.leds,
        ...(rgbLeds ? { rgbLeds } : {}),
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

  const deviceCurrentsMa = computeDeviceCurrentsMa(twin, e, mcuSnap);
  const injectedFaults: Record<string, SimFaultSpec> = {};
  for (const [cid, f] of activeFaults.entries()) injectedFaults[cid] = { ...f };

  const serial = pendingSerial.splice(0, pendingSerial.length);
  const pinEdges = mcu?.drainPinEdges();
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
      deviceCurrentsMa,
    },
    sensors: lastSensors,
    faults: {
      brownout: e.brownout,
      brownoutNets: e.brownoutNets,
      collision: lastCollision.collision,
      stalledMotors,
      overcurrent,
    },
    injectedFaults,
    controller: {
      mode: controllerMode,
      firmwareLoaded: !!mcu && !firmwareInfo.error,
      firmwareRunning: !!mcu && controllerMode === 'firmware' && resetHold <= 0 && !firmwareInfo.error,
      ...(firmwareInfo.error ? { firmwareError: firmwareInfo.error } : {}),
      policyLoaded: !!policy,
      ...(policy ? { policyName: policy.spec.name } : {}),
      resetHold: resetHold > 0,
      brownoutResets,
    },
    serial,
    telemetry,
    ...(pinEdges ? { pinEdges } : {}),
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
        const board = msg.doc?.firmware?.board ?? '';
        const unsupportedBoard =
          msg.manifest.capabilities?.firmwareLoop === false ||
          (!!board && !isSupportedAvrBoard(board));
        firmwareInfo = unsupportedBoard
          ? {
              board,
              entry: msg.doc?.firmware?.entry,
              error: msg.manifest.capabilities?.firmwareReason ?? unsupportedBoardMessage(board),
            }
          : {};
        mcu = null;
        policy = null;
        sensorOverrides.clear();
        activeFaults.clear();
        stuckSensorValues.clear();
        stuckUltraValues.clear();
        delete envExtra.humidity;
        delete envExtra.pressureHpa;
        delete envExtra.distanceM;
        controllerMode = unsupportedBoard ? 'idle' : 'firmware';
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
        const prevEnv = arena?.environment;
        const nextArena = { ...msg.arena, environment: normalizeEnvironment(msg.arena.environment) };
        clearChangedEnvOverrides(prevEnv, nextArena.environment);
        arena = nextArena;
        ensureSunState();
        syncEnvExtraFromArena();
        refreshActiveManifest();
        if (msg.keepState === false) {
          resetSim();
        } else {
          rebuildRuntime(true);
          pushAllEnvPhysicalToMcu();
          readSensorsAndFeed();
          emitFrame(performance.now(), 0, 0, true);
        }
        break;
      }
      case 'setEnvironment': {
        if (!baseManifest || !arena) break;
        const prevEnv = arena.environment;
        const patch = msg.environment ?? {};
        const merged: ArenaEnvironment = {
          ...(arena.environment ?? {}),
          ...patch,
          ...(patch.wind ? { wind: { ...(arena.environment?.wind ?? {}), ...patch.wind } } : {}),
          ...(patch.water ? { water: { ...(arena.environment?.water ?? {}), ...patch.water } } : {}),
        };
        // Manual light wins over a previous solar snapshot; a fresh solar clock config
        // without an explicit sun snapshot is derived by ensureSunState().
        if (patch.light !== undefined && patch.solar === undefined && patch.sun === undefined) {
          delete merged.solar;
          delete merged.sun;
        } else if (patch.solar !== undefined && patch.sun === undefined) {
          delete merged.sun;
        }
        const nextEnv = normalizeEnvironment(merged);
        clearChangedEnvOverrides(prevEnv, nextEnv);
        if (patch.solar !== undefined || patch.sun !== undefined) clearConflictingOverrides('light');
        // Environment-only updates do not change robot/obstacle geometry, so skip
        // MuJoCo recompilation and just hot-swap the arena environment snapshot.
        arena = { ...arena, environment: nextEnv };
        ensureSunState();
        syncEnvExtraFromArena();
        if (activeManifest) activeManifest = { ...activeManifest, arena };
        pushAllEnvPhysicalToMcu();
        readSensorsAndFeed();
        emitFrame(performance.now(), 0, 0, true);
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
          if (controllerMode === 'firmware') controllerMode = 'idle';
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message: msg.error });
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        if (!isSupportedAvrBoard(msg.board)) {
          const message = unsupportedBoardMessage(msg.board);
          firmwareInfo = { error: message, board: msg.board, entry: msg.entry };
          mcu = null;
          if (controllerMode === 'firmware') controllerMode = 'idle';
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message });
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        if (!msg.hexBase64) {
          const message = 'No compiled firmware image';
          firmwareInfo = { error: message, board: msg.board, entry: msg.entry };
          mcu = null;
          if (controllerMode === 'firmware') controllerMode = 'idle';
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message });
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        let hex = '';
        try {
          hex = atob(msg.hexBase64);
        } catch {
          const message = 'Invalid base64 firmware image';
          firmwareInfo = { error: message, board: msg.board, entry: msg.entry };
          mcu = null;
          if (controllerMode === 'firmware') controllerMode = 'idle';
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message });
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        if (!hex) {
          const message = 'Empty firmware image';
          firmwareInfo = { error: message, board: msg.board, entry: msg.entry };
          mcu = null;
          if (controllerMode === 'firmware') controllerMode = 'idle';
          post({ type: 'firmwareLoaded', board: msg.board, ...(msg.entry ? { entry: msg.entry } : {}), ok: false, message });
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        firmwareInfo = { hex, board: msg.board, entry: msg.entry };
        const ok = createMcu();
        if (ok && controllerMode !== 'policy') controllerMode = 'firmware';
        else if (!ok && controllerMode === 'firmware') controllerMode = 'idle';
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
          const normalized = normalizePolicySpec(msg.spec);
          const res = await PolicyRuntime.create(msg.onnx, normalized);
          await policy?.dispose();
          policy = res.runtime;
          const shouldActivate = msg.autoActivate !== false;
          if (shouldActivate) controllerMode = 'policy';
          prevAction = [0, 0];
          policyActions = normalized.action?.type === 'servo_joints' ? [] : [0, 0];
          policyServoTargets = {};
          policyStartSimTime = simTime;
          policyAccum = 0;
          policyInFlight = false;
          const inputDim = getPolicyObsTerms(normalized).length;
          const outputDim = normalized.actionDim ?? (normalized.action?.jointNames?.length || 2);
          pushSerialLine(`[policy] loaded ${normalized.name} (${normalized.action?.type ?? 'differential_drive'}, ${inputDim}→${outputDim}, ${res.runtime.provider})`);
          post({
            type: 'policyLoaded',
            name: normalized.name,
            inputDim,
            outputDim,
            provider: res.runtime.provider,
            actionType: normalized.action?.type,
            ...(msg.source ? { source: msg.source } : {}),
            autoActivate: shouldActivate,
            ...(res.warning ? { warning: res.warning } : {}),
          });
          emitFrame(performance.now(), 0, 0, true);
        } catch (e) {
          post({ type: 'error', message: `Policy load failed: ${(e as Error).message}` });
        }
        break;
      }
      case 'loadPolicyFromUrl': {
        try {
          const [specRes, onnxRes] = await Promise.all([fetch(msg.policySpecUrl), fetch(msg.policyUrl)]);
          if (!specRes.ok) throw new Error(`Policy spec fetch failed (${specRes.status}): ${msg.policySpecUrl}`);
          if (!onnxRes.ok) throw new Error(`Policy ONNX fetch failed (${onnxRes.status}): ${msg.policyUrl}`);
          const rawSpec = await specRes.json();
          const onnx = await onnxRes.arrayBuffer();
          const normalized = normalizePolicySpec(rawSpec);
          const res = await PolicyRuntime.create(onnx, normalized);
          await policy?.dispose();
          policy = res.runtime;
          const shouldActivate = msg.autoActivate !== false;
          if (shouldActivate) controllerMode = 'policy';
          prevAction = [0, 0];
          policyActions = normalized.action?.type === 'servo_joints' ? [] : [0, 0];
          policyServoTargets = {};
          policyStartSimTime = simTime;
          policyAccum = 0;
          policyInFlight = false;
          const inputDim = getPolicyObsTerms(normalized).length;
          const outputDim = normalized.actionDim ?? (normalized.action?.jointNames?.length || 2);
          pushSerialLine(`[policy] loaded bundled ${normalized.name} (${normalized.action?.type ?? 'differential_drive'}, ${inputDim}→${outputDim}, ${res.runtime.provider})`);
          post({
            type: 'policyLoaded',
            name: normalized.name,
            inputDim,
            outputDim,
            provider: res.runtime.provider,
            actionType: normalized.action?.type,
            source: 'bundled',
            autoActivate: shouldActivate,
            ...(res.warning ? { warning: res.warning } : {}),
          });
          emitFrame(performance.now(), 0, 0, true);
        } catch (e) {
          post({ type: 'error', message: `Bundled policy load failed: ${(e as Error).message}` });
        }
        break;
      }
      case 'clearPolicy': {
        await policy?.dispose();
        policy = null;
        policyInFlight = false;
        policyActions = [0, 0];
        policyServoTargets = {};
        if (controllerMode === 'policy') controllerMode = mcu ? 'firmware' : 'idle';
        post({ type: 'policyCleared' });
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setController': {
        if (msg.mode === 'firmware' && !mcu && firmwareInfo.error) {
          controllerMode = 'idle';
          pushSerialLine(`[firmware] ${firmwareInfo.error}`);
          emitFrame(performance.now(), 0, 0, true);
          break;
        }
        if (controllerMode === 'manual' && msg.mode !== 'manual' && manualControl.drive) {
          manualControl = { ...manualControl, drive: null };
        }
        controllerMode = msg.mode;
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setManualControl': {
        const next = msg.state ?? createEmptyManualControl();
        const prevButtons = manualControl.buttons;
        const nextButtons = { ...(next.buttons ?? {}) };
        manualControl = {
          drive: next.drive ? clampManualDrive(next.drive.left, next.drive.right) : null,
          motors: { ...(next.motors ?? {}) },
          servos: { ...(next.servos ?? {}) },
          pumps: { ...(next.pumps ?? {}) },
          relays: { ...(next.relays ?? {}) },
          buttons: nextButtons,
        };
        const btnIds = new Set([...Object.keys(prevButtons), ...Object.keys(nextButtons)]);
        for (const cid of btnIds) {
          const pressed = !!nextButtons[cid];
          if (pressed === !!prevButtons[cid] && buttonInputs.has(cid) === Object.prototype.hasOwnProperty.call(nextButtons, cid)) {
            continue;
          }
          if (Object.prototype.hasOwnProperty.call(nextButtons, cid)) {
            buttonInputs.set(cid, pressed);
          } else {
            buttonInputs.delete(cid);
          }
          mcu?.pressButton(cid, pressed);
        }
        if (paused) emitFrame(performance.now(), 0, 0, true);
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
        manualControl = {
          ...manualControl,
          buttons: { ...manualControl.buttons, [msg.componentId]: !!msg.pressed },
        };
        mcu?.pressButton(msg.componentId, msg.pressed);
        break;
      }
      case 'setSensorValue': {
        sensorOverrides.set(msg.sensorId, clamp(msg.normalized, 0, 1));
        break;
      }
      case 'clearSensorOverride': {
        sensorOverrides.delete(msg.componentId);
        if (activeManifest) {
          for (const s of activeManifest.sensors) {
            if (s.id === msg.componentId || s.componentId === msg.componentId) {
              sensorOverrides.delete(s.id);
              sensorOverrides.delete(s.componentId);
            }
          }
        }
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setEnvKey': {
        const val = envClamp(msg.key, msg.value);
        clearConflictingOverrides(msg.key);
        if (arena) {
          const env = normalizeEnvironment(arena.environment);
          arena = { ...arena, environment: applyEnvKeyToEnvironment(env, msg.key, val) };
          syncEnvExtraFromArena();
          // Environment-only change: readSensorsAndFeed() and stepOnceInternal()
          // read activeManifest.arena / arena.environment directly, so no MJCF
          // recompile or MuJoCo runtime rebuild is required here.
          if (activeManifest) activeManifest = { ...activeManifest, arena };
        } else if (msg.key === 'humidity') {
          envExtra.humidity = val;
        } else if (msg.key === 'pressureHpa') {
          envExtra.pressureHpa = val;
        } else if (msg.key === 'distanceM') {
          envExtra.distanceM = val;
        }
        pushEnvPhysicalToMcu(mcu?.sim as any, msg.key, val);
        readSensorsAndFeed();
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'serialToMcu': {
        enqueueMcuSerial(msg.text);
        break;
      }
      case 'setFault': {
        const cid = msg.componentId;
        if (msg.fault === null) {
          activeFaults.delete(cid);
          stuckSensorValues.delete(cid);
          stuckUltraValues.delete(cid);
          if (activeManifest) {
            for (const s of activeManifest.sensors) {
              if (s.componentId === cid || s.id === cid) {
                stuckSensorValues.delete(s.id);
                stuckUltraValues.delete(s.id);
              }
            }
          }
        } else {
          activeFaults.set(cid, { ...msg.fault });
          if (msg.fault.type === 'stuck') {
            if (activeManifest) {
              for (const s of activeManifest.sensors) {
                if (s.componentId === cid || s.id === cid) {
                  const cur = lastSensors[s.id]?.value;
                  if (cur !== undefined) {
                    if (s.type === 'ultrasonic') stuckUltraValues.set(s.id, cur);
                    else stuckSensorValues.set(s.id, cur);
                  }
                }
              }
            }
          }
        }
        const simAny = mcu?.sim as any;
        if (simAny && typeof simAny.setFault === 'function') {
          simAny.setFault(cid, msg.fault);
        }
        emitFrame(performance.now(), 0, 0, true);
        break;
      }
      case 'setGoal': {
        goal = { x: msg.x, y: msg.y };
        break;
      }
      case 'setSpawnPose': {
        if (!arena) break;
        arena = { ...arena, spawn: { ...arena.spawn, ...msg.spawn } };
        if (runtime) {
          runtime.setSpawnPose(arena.spawn, msg.teleport !== false);
          emitFrame(performance.now(), 0, 0, true);
        }
        break;
      }
      default:
        break;
    }
  } catch (e) {
    post({ type: 'error', message: `${(e as Error).message ?? String(e)}` });
  }
}
