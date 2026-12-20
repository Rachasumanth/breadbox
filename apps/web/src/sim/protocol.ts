import type { DigitalTwinManifest, ArenaSpec } from '@breadbox/digital-twin';

export type ControllerMode = 'firmware' | 'policy' | 'manual' | 'idle';

export type SimRigType = 'traffic-light' | 'robot-dog' | 'rl-robot-spider' | 'smart-dustbin';

export interface ServoJointMeta {
  componentId: string;
  jointName: string;
  actuatorName: string;
  pin?: string | null;
  neutralDeg?: number;
  minDeg?: number;
  maxDeg?: number;
}

export interface ManualControlState {
  /** Normalized differential drive commands in [-1, 1]. null/undefined = stop. */
  drive?: { left: number; right: number } | null;
  /** Per-motor normalized duty overrides in [-1, 1] (overrides drive for that motor). */
  motors: Record<string, number>;
  /** Per-servo target angle overrides in degrees [0, 180]. */
  servos: Record<string, number>;
  /** Per-pump ON/OFF overrides. */
  pumps: Record<string, boolean>;
  /** Per-relay ON/OFF overrides. */
  relays: Record<string, boolean>;
  /** Per-component pressed state for input buttons/switches (componentId -> pressed). */
  buttons: Record<string, boolean>;
}

export function createEmptyManualControl(): ManualControlState {
  return {
    drive: null,
    motors: {},
    servos: {},
    pumps: {},
    relays: {},
    buttons: {},
  };
}

export function clampManualDrive(left: number, right: number): { left: number; right: number } {
  const clampAxis = (v: number) => {
    if (!Number.isFinite(v)) return 0;
    const c = Math.max(-1, Math.min(1, v));
    return c === 0 ? 0 : c;
  };
  return { left: clampAxis(left), right: clampAxis(right) };
}

export type SimFault = 'open' | 'short_gnd' | 'stuck' | 'rail_sag' | 'stall';

export interface SimFaultSpec {
  type: SimFault;
  /** Optional parameter (e.g. target sagged rail voltage in V for 'rail_sag', or short current in A for 'short_gnd'). */
  value?: number;
}

/** A validated, browser-agnostic simulation command staged by the agent. */
export interface AgentSimulationCommand {
  action?: 'play' | 'pause' | 'reset' | 'step';
  steps?: number;
  timeScale?: number;
  initialSoc?: number;
  randomization?: boolean;
  lowPower?: boolean;
  controllerMode?: ControllerMode;
  clearManual?: boolean;
  drive?: { left: number; right: number } | null;
  motors?: Record<string, number | null>;
  servos?: Record<string, number | null>;
  pumps?: Record<string, boolean | null>;
  relays?: Record<string, boolean | null>;
  buttons?: Record<string, boolean>;
  clearFaults?: boolean;
  faults?: Record<string, SimFaultSpec | null>;
  goal?: { x: number; y: number };
}

export type SimEnvKey =
  | 'light'
  | 'temperatureC'
  | 'humidity'
  | 'rain'
  | 'waterLevel'
  | 'pressureHpa'
  | 'distanceM'
  | 'gas'
  | 'smoke'
  | 'motion'
  | 'flame'
  | 'sound'
  | 'tilt'
  | 'vibration'
  | 'currentA'
  | 'voltageV'
  | 'co2Ppm'
  | 'pm25';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface BodyPose {
  pos: Vec3;
  quat: Quat;
}

export interface SensorRayViz {
  origin: Vec3;
  /** End point of each ray (hit point or max range). */
  ends: Vec3[];
  /** Hit distances (m); max range means no hit. */
  distances: number[];
  hit: boolean;
  colliderId: string | null;
}

export interface RobotPoseFrame {
  rootPos: Vec3;
  rootQuat: Quat;
  /** Joint angles (rad) keyed by motor component id. */
  wheelAngles: Record<string, number>;
  /** Joint angular velocities (rad/s) keyed by motor component id. */
  wheelOmega: Record<string, number>;
  /** Servo pan joint angle relative to center (rad) keyed by servo component id. */
  servoAngles: Record<string, number>;
  /** Servo angle 0..180 for visual horns keyed by servo component id. */
  servoAnglesDeg: Record<string, number>;
  /** Raw servo joint angles (rad) keyed by MuJoCo joint name when available. */
  jointAngles?: Record<string, number>;
  /** Raw servo joint velocities (rad/s) keyed by MuJoCo joint name when available. */
  jointVelocities?: Record<string, number>;
  bodies: Record<string, BodyPose>;
  sites: Record<string, BodyPose>;
  sensorRays: Record<string, SensorRayViz>;
}

export interface TelemetrySample {
  t: number;
  batteryV: number;
  batteryA: number;
  soc: number;
  railV: number;
  railA: number;
  motorA: number;
  motorA2: number;
  torqueNm: number;
  torqueNm2: number;
  wheelRpm: number;
  wheelRpm2: number;
  ultrasonicM: number;
  speedMps: number;
  brownout: number; // 1 = active brownout, 0 = ok
  collision: number; // 1 = touching obstacle
}

export interface PinEdge {
  /** Timestamp in seconds (MCU cycle clock when available). */
  t: number;
  /** Digital logic level after transition. */
  level: 0 | 1;
}

/** Maximum raw pin edge transitions retained per channel in a single SimFrame. */
export const MAX_PIN_EDGES_PER_FRAME = 128;

export interface SimFrame {
  type: 'frame';
  seq: number;
  simTime: number;
  wallMs: number;
  simFps: number;
  status: 'idle' | 'running' | 'paused' | 'error';
  pose: RobotPoseFrame;
  electrical: {
    batteryV: number;
    batteryA: number;
    soc: number;
    brownout: boolean;
    brownoutCount: number;
    rails: Record<string, { voltageV: number; currentA: number; maxCurrentA: number; brownoutV: number; brownout: boolean }>;
    motors: Record<string, { duty: number; currentA: number; torqueNm: number; emfV: number; appliedV: number; omega: number; stalled: boolean }>;
    servos: Record<string, { targetDeg: number; actualDeg: number; currentA: number; stalled: boolean }>;
    pumps: Record<string, { currentA: number; on: boolean }>;
    totalCurrentA: number;
    /** Per-component live current draw in mA (solver loads, actuators, dynamic LED/RGB/buzzer draw, faults). */
    deviceCurrentsMa?: Record<string, number>;
  };
  sensors: Record<string, { value: number; unit?: string; label?: string }>;
  faults: {
    brownout: boolean;
    brownoutNets: string[];
    collision: boolean;
    stalledMotors: string[];
    overcurrent: boolean;
  };
  /** Active user/scenario injected faults keyed by componentId. */
  injectedFaults?: Record<string, SimFaultSpec>;
  controller: {
    mode: ControllerMode;
    firmwareLoaded: boolean;
    firmwareRunning: boolean;
    firmwareError?: string;
    policyLoaded: boolean;
    policyName?: string;
    resetHold: boolean;
    brownoutResets: number;
  };
  serial: string[];
  telemetry: TelemetrySample[];
  /** Bounded per-channel digital pin transition edges emitted since the previous frame. */
  pinEdges?: Record<string, PinEdge[]>;
  mcu?: {
    pins?: Record<string, number>;
    /** Simulated ADC channel readings (A0..A5, 10-bit counts 0..1023). */
    adc?: Record<string, number>;
    leds?: Record<string, number>;
    /** Per-channel 0..1 PWM duties for RGB LED modules from AvrSimulator. */
    rgbLeds?: Record<string, { r: number; g: number; b: number }>;
    buzzers?: Record<string, { on: boolean; freqHz: number }>;
    servos?: Record<string, number>;
    motors?: Record<string, { speed: number; duty: number; direction: number }>;
    relays?: Record<string, { on: boolean }>;
    sensors?: Record<string, { value: number; unit?: string; label?: string }>;
    activity?: Record<string, { signal: number; powered: boolean }>;
    displays?: Record<string, any>;
  };
  engine: { physics: 'mujoco-wasm'; stepHz: number; wallDtMs: number };
}

export interface PolicyObsTerm {
  name: string;
  scale?: number;
  clip?: number;
  /** Optional index metadata used by spider obsLayout specs. */
  index?: number;
}

export interface PolicyActionSpec {
  type: 'differential_drive' | 'duty' | 'servo_joints';
  scale?: number;
  defaultServoDeg?: number;
  /** Ordered MuJoCo joint / component IDs for `servo_joints` policies. */
  jointNames?: string[];
  /** Neutral servo angle in degrees (default 90). */
  neutralDeg?: number | number[];
  /** Symmetric range in degrees around neutralDeg for act in [-1, 1] (default 45). */
  rangeDeg?: number | number[];
  /** Optional min/max servo angle bounds in degrees (default [0, 180]). */
  minDeg?: number | number[];
  maxDeg?: number | number[];
  /** Optional per-spec control frequency when nested under action. */
  controlHz?: number;
  /** Optional gait phase frequency (Hz) for rhythmic locomotion policies. */
  gaitHz?: number;
}

export interface PolicySpec {
  schemaVersion?: string;
  id?: string;
  name: string;
  obs?: PolicyObsTerm[];
  /** Alternative observation descriptor emitted by multi-joint trainers. */
  obsLayout?: Array<string | PolicyObsTerm>;
  obsDim?: number;
  actionDim?: number;
  action: PolicyActionSpec;
  controlHz?: number;
  inputName?: string;
  outputName?: string;
  hidden?: number[];
  task?: string;
  trainedSteps?: number;
  /** Optional gait frequency (Hz) if specified at top level. */
  gaitHz?: number;
  /** Optional mean/std normalization computed by the trainer (if obs is normalized inside the ONNX graph these are omitted). */
  obsMean?: number[];
  obsStd?: number[];
  metrics?: Record<string, unknown>;
}

export interface EngineOptions {
  initialSoc?: number;
  timeScale?: number;
  paused?: boolean;
  domainRandomization?: boolean;
  seed?: number;
  lowPower?: boolean;
}

export type ToWorker =
  | {
      type: 'init';
      manifest: DigitalTwinManifest;
      arena?: ArenaSpec;
      doc: any;
      catalogParts: any[];
      options?: EngineOptions;
    }
  | {
      type: 'loadTwin';
      manifest: DigitalTwinManifest;
      doc: any;
      catalogParts: any[];
      /** Keep the current arena (sandbox experimentation) — default true. */
      keepArena?: boolean;
      keepState?: boolean;
    }
  | { type: 'setArena'; arena: ArenaSpec; keepState?: boolean }
  | { type: 'setEnvironment'; environment: NonNullable<ArenaSpec['environment']> }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'stepOnce'; steps?: number }
  | { type: 'setTimeScale'; scale: number }
  | { type: 'reset'; initialSoc?: number; seed?: number }
  | { type: 'setInitialSoc'; soc: number }
  | { type: 'setRandomization'; enabled: boolean; seed?: number }
  | { type: 'setLowPower'; enabled: boolean }
  | { type: 'setFirmware'; hexBase64?: string; board: string; entry?: string; error?: string }
  | { type: 'loadPolicy'; onnx: ArrayBuffer; spec: PolicySpec; source?: 'bundled' | 'uploaded'; autoActivate?: boolean }
  | { type: 'loadPolicyFromUrl'; policyUrl: string; policySpecUrl: string; autoActivate?: boolean }
  | { type: 'clearPolicy' }
  | { type: 'setController'; mode: ControllerMode }
  | { type: 'setManualControl'; state: ManualControlState }
  | { type: 'poke'; point: Vec3; dir: Vec3; magnitude: number }
  | { type: 'setButton'; componentId: string; pressed: boolean }
  | { type: 'setSensorValue'; sensorId: string; normalized: number }
  | { type: 'clearSensorOverride'; componentId: string }
  | { type: 'setEnvKey'; key: SimEnvKey; value: number }
  | { type: 'serialToMcu'; text: string }
  | { type: 'setFault'; componentId: string; fault: SimFaultSpec | null }
  | { type: 'setGoal'; x: number; y: number }
  | { type: 'setSpawnPose'; spawn: { x: number; y: number; yaw: number; z?: number; pitch?: number; roll?: number }; teleport?: boolean };

export type FromWorker =
  | { type: 'ready'; manifest: DigitalTwinManifest; arena: ArenaSpec; stepHz: number; physicsVersion?: string }
  | { type: 'frame'; frame: SimFrame }
  | { type: 'status'; status: 'idle' | 'running' | 'paused' | 'error'; message?: string }
  | { type: 'error'; message: string }
  | { type: 'serial'; lines: string[] }
  | {
      type: 'policyLoaded';
      name: string;
      inputDim: number;
      outputDim: number;
      provider: string;
      actionType?: PolicyActionSpec['type'];
      source?: 'bundled' | 'uploaded';
      autoActivate?: boolean;
      warning?: string;
    }
  | { type: 'policyCleared' }
  | { type: 'firmwareLoaded'; board: string; entry?: string; ok: boolean; message?: string }
  | { type: 'manifestCompiled'; manifest: DigitalTwinManifest };

export const STEP_HZ = 240;
export const STEP_DT = 1 / STEP_HZ;
export const FRAME_EVERY = 4; // 60 Hz render frames
