import {
  DEFAULT_ARENA_COLORS,
  FRICTION_PRESETS,
  boxObstacle,
  cylinderObstacle,
  defaultArena,
  defaultEnvironment,
  frictionPatch,
  rampObstacle,
  wallObstacle,
  type ArenaEnvironment,
  type ArenaObstacle,
  type ArenaPatch,
  type ArenaSpec,
  type Vec3,
} from '@breadbox/digital-twin';

export const ARENA_SCENARIO_VERSION = '1.0' as const;

/** Hard numeric and cardinality caps to keep malformed arena files from freezing the renderer. */
export const ARENA_LIMITS = {
  maxJsonBytes: 256 * 1024,
  maxObstacles: 64,
  maxPatches: 64,
  maxActors: 32,
  maxWaypointsPerActor: 32,
  maxKeyframes: 64,
  maxIdLength: 64,
  maxLabelLength: 120,
  maxDescriptionLength: 400,
  maxCoordM: 50,
  minSizeM: 0.01,
  maxSizeM: 20,
  minSpeedMps: 0,
  maxSpeedMps: 20,
  minPeriodS: 0.2,
  maxPeriodS: 300,
  minArmLengthM: 0.01,
  maxArmLengthM: 10,
  maxPauseS: 60,
  minDurationS: 0.5,
  maxDurationS: 600,
  frictionMin: 0.01,
  frictionMax: 5,
  reflectanceMin: 0,
  reflectanceMax: 1,
  lightMin: 0,
  lightMax: 1,
  tempCMin: -40,
  tempCMax: 85,
  windSpeedMin: 0,
  windSpeedMax: 40,
  windDirMin: -360,
  windDirMax: 360,
  gustinessMin: 0,
  gustinessMax: 1,
  waterLevelMin: 0,
  waterLevelMax: 5,
  rainMin: 0,
  rainMax: 1,
  waterFlowMin: -5,
  waterFlowMax: 5,
  yawMaxAbs: Math.PI * 4,
  tiltMaxAbs: Math.PI,
  rollMaxAbs: Math.PI,
  maxGravityAbs: 50,
} as const;

// ── Dynamic actor types ──────────────────────────────────────────────────────

export type ActorShape = 'box' | 'cylinder' | 'wall';

export interface LinearPatrolMotion {
  kind: 'linear_patrol';
  /** Start center position [x, y, z] in meters. */
  start: Vec3;
  /** End center position [x, y, z] in meters. */
  end: Vec3;
  /** Travel speed in m/s (0 holds at start). */
  speedMps: number;
  /** Optional dwell pause at each endpoint in seconds. */
  pauseS?: number;
  /** Optional time offset in seconds. */
  phaseOffsetS?: number;
  /** True (default): start -> end -> start. False: start -> end -> snap to start. */
  pingPong?: boolean;
}

export interface PendulumMotion {
  kind: 'pendulum';
  /** Pivot position [x, y, z] in meters. */
  pivot: Vec3;
  /** Arm length in meters. */
  armLengthM: number;
  /** Primary swing axis on the horizontal plane. */
  axis: 'x' | 'y';
  /** Peak swing angle in radians. */
  maxAngleRad: number;
  /** Full oscillation period in seconds. */
  periodS: number;
  /** Optional phase offset in radians. */
  phaseOffsetRad?: number;
  /** True (default): drops downward (-Z) from pivot like a swinging gate. False: planar XY oscillation. */
  verticalDrop?: boolean;
}

export interface WaypointLoopMotion {
  kind: 'waypoint_loop';
  /** Ordered world-frame positions [x, y, z] in meters (>= 2 points). */
  waypoints: Vec3[];
  /** Travel speed along segments in m/s. */
  speedMps: number;
  /** True (default): closes loop back to waypoints[0]. False: ping-pongs along polyline. */
  closed?: boolean;
  /** Optional time offset in seconds. */
  phaseOffsetS?: number;
  /** When true, yaw aligns with horizontal travel direction. */
  faceVelocity?: boolean;
}

export type ActorMotion = LinearPatrolMotion | PendulumMotion | WaypointLoopMotion;

export interface DynamicActor {
  id: string;
  label?: string;
  shape: ActorShape;
  /** Full extents [sx, sy, sz] in meters. cylinder: [diameter, diameter, height]. */
  size: Vec3;
  baseYaw?: number;
  color?: string;
  friction?: number;
  motion: ActorMotion;
}

export interface ActorPose {
  position: Vec3;
  yaw: number;
  velocity: Vec3;
}

// ── Environment keyframes ────────────────────────────────────────────────────

export interface EnvironmentKeyframe {
  /** Time from scenario start in seconds (>= 0). */
  atS: number;
  light?: number;
  temperatureC?: number;
  windSpeedMps?: number;
  windDirDeg?: number;
  gustiness?: number;
  waterEnabled?: boolean;
  waterLevelM?: number;
  rain?: number;
  flowX?: number;
  flowY?: number;
}

// ── Scenario document & presets ──────────────────────────────────────────────

export type ScenarioCategory = 'navigation' | 'obstacles' | 'environment' | 'irrigation' | 'terrain';

export interface ArenaScenarioDocument {
  version: typeof ARENA_SCENARIO_VERSION;
  id: string;
  name: string;
  description?: string;
  durationS: number;
  loop: boolean;
  arena: ArenaSpec;
  actors: DynamicActor[];
  keyframes: EnvironmentKeyframe[];
}

export interface ArenaScenarioPreset extends ArenaScenarioDocument {
  category: ScenarioCategory;
  tags: string[];
}

export interface ArenaValidationIssue {
  path: string;
  message: string;
}

export type ArenaValidationResult<T> =
  | { ok: true; value: T; warnings: string[] }
  | { ok: false; errors: ArenaValidationIssue[] };

// ── Math helpers ─────────────────────────────────────────────────────────────

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function posMod(value: number, period: number): number {
  if (!(period > 0) || !Number.isFinite(value)) return 0;
  const r = value % period;
  return r < 0 ? r + period : r;
}

function dist3(a: Vec3, b: Vec3): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.hypot(dx, dy, dz);
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function lerpAngleDeg(a: number, b: number, u: number): number {
  let delta = ((b - a + 540) % 360) - 180;
  if (delta < -180) delta += 360;
  return a + delta * u;
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function vec3Clone(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

// ── Deterministic pose sampling ──────────────────────────────────────────────

function sampleLinearPatrol(motion: LinearPatrolMotion, baseYaw: number, tSec: number): ActorPose {
  const d = dist3(motion.start, motion.end);
  const speed = clamp(finiteOr(motion.speedMps, 0), ARENA_LIMITS.minSpeedMps, ARENA_LIMITS.maxSpeedMps);
  const pause = clamp(finiteOr(motion.pauseS ?? 0, 0), 0, ARENA_LIMITS.maxPauseS);
  const phase = finiteOr(motion.phaseOffsetS ?? 0, 0);
  const pingPong = motion.pingPong !== false;

  if (d < 1e-9 || speed < 1e-9) {
    return { position: vec3Clone(motion.start), yaw: baseYaw, velocity: [0, 0, 0] };
  }

  const legS = d / speed;
  const ux = (motion.end[0] - motion.start[0]) / d;
  const uy = (motion.end[1] - motion.start[1]) / d;
  const uz = (motion.end[2] - motion.start[2]) / d;

  const period = pingPong ? 2 * (legS + pause) : legS + pause;
  const localT = posMod(tSec + phase, period);

  let frac = 0;
  let dir = 0;
  if (localT < legS) {
    frac = localT / legS;
    dir = 1;
  } else if (localT < legS + pause) {
    frac = 1;
    dir = 0;
  } else if (pingPong) {
    const backT = localT - (legS + pause);
    if (backT < legS) {
      frac = 1 - backT / legS;
      dir = -1;
    } else {
      frac = 0;
      dir = 0;
    }
  }

  const position: Vec3 = [
    lerp(motion.start[0], motion.end[0], frac),
    lerp(motion.start[1], motion.end[1], frac),
    lerp(motion.start[2], motion.end[2], frac),
  ];
  const velocity: Vec3 = [ux * speed * dir, uy * speed * dir, uz * speed * dir];
  return { position, yaw: baseYaw, velocity };
}

function samplePendulum(motion: PendulumMotion, baseYaw: number, tSec: number): ActorPose {
  const period = clamp(finiteOr(motion.periodS, 2), ARENA_LIMITS.minPeriodS, ARENA_LIMITS.maxPeriodS);
  const L = clamp(finiteOr(motion.armLengthM, 0.5), ARENA_LIMITS.minArmLengthM, ARENA_LIMITS.maxArmLengthM);
  const maxAngle = clamp(finiteOr(motion.maxAngleRad, 0.5), -ARENA_LIMITS.tiltMaxAbs, ARENA_LIMITS.tiltMaxAbs);
  const phase = finiteOr(motion.phaseOffsetRad ?? 0, 0);
  const verticalDrop = motion.verticalDrop !== false;

  const omega = (2 * Math.PI) / period;
  const arg = omega * tSec + phase;
  const theta = maxAngle * Math.sin(arg);
  const thetaDot = maxAngle * omega * Math.cos(arg);

  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const lateral = L * sinT;
  const lateralDot = L * cosT * thetaDot;

  const z = verticalDrop ? motion.pivot[2] - L * cosT : motion.pivot[2];
  const vz = verticalDrop ? L * sinT * thetaDot : 0;

  if (motion.axis === 'x') {
    return {
      position: [motion.pivot[0] + lateral, motion.pivot[1], z],
      yaw: baseYaw,
      velocity: [lateralDot, 0, vz],
    };
  }
  return {
    position: [motion.pivot[0], motion.pivot[1] + lateral, z],
    yaw: baseYaw,
    velocity: [0, lateralDot, vz],
  };
}

function sampleWaypointLoop(motion: WaypointLoopMotion, baseYaw: number, tSec: number): ActorPose {
  const pts = motion.waypoints;
  if (pts.length === 0) {
    return { position: [0, 0, 0], yaw: baseYaw, velocity: [0, 0, 0] };
  }
  const speed = clamp(finiteOr(motion.speedMps, 0), ARENA_LIMITS.minSpeedMps, ARENA_LIMITS.maxSpeedMps);
  if (pts.length === 1 || speed < 1e-9) {
    return { position: vec3Clone(pts[0]), yaw: baseYaw, velocity: [0, 0, 0] };
  }

  const closed = motion.closed !== false;
  const seq: Vec3[] = closed
    ? [...pts, pts[0]]
    : [...pts, ...pts.slice(1, -1).reverse(), pts[0]];

  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < seq.length - 1; i++) {
    const len = dist3(seq[i], seq[i + 1]);
    segLengths.push(len);
    totalLen += len;
  }

  if (totalLen < 1e-9) {
    return { position: vec3Clone(pts[0]), yaw: baseYaw, velocity: [0, 0, 0] };
  }

  const phase = finiteOr(motion.phaseOffsetS ?? 0, 0);
  const period = totalLen / speed;
  const distAlong = posMod(tSec + phase, period) * speed;

  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i];
    if (len < 1e-9) continue;
    if (distAlong <= accum + len || i === segLengths.length - 1) {
      const u = clamp((distAlong - accum) / len, 0, 1);
      const a = seq[i];
      const b = seq[i + 1];
      const vx = ((b[0] - a[0]) / len) * speed;
      const vy = ((b[1] - a[1]) / len) * speed;
      const vz = ((b[2] - a[2]) / len) * speed;
      const yaw =
        motion.faceVelocity && Math.hypot(vx, vy) > 1e-6
          ? Math.atan2(vy, vx)
          : baseYaw;
      return {
        position: [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)],
        yaw,
        velocity: [vx, vy, vz],
      };
    }
    accum += len;
  }

  return { position: vec3Clone(pts[0]), yaw: baseYaw, velocity: [0, 0, 0] };
}

/**
 * Pure, deterministic actor pose evaluation at simulation time `tSec` (seconds).
 * Non-finite `tSec` safely falls back to `0` so render loops never produce NaN transforms.
 */
export function sampleActorPose(actor: DynamicActor, tSec: number): ActorPose {
  const t = finiteOr(tSec, 0);
  const baseYaw = finiteOr(actor.baseYaw ?? 0, 0);
  switch (actor.motion.kind) {
    case 'linear_patrol':
      return sampleLinearPatrol(actor.motion, baseYaw, t);
    case 'pendulum':
      return samplePendulum(actor.motion, baseYaw, t);
    case 'waypoint_loop':
      return sampleWaypointLoop(actor.motion, baseYaw, t);
  }
}

export function sampleAllActorPoses(
  actors: readonly DynamicActor[],
  tSec: number,
): Record<string, ActorPose> {
  const out: Record<string, ActorPose> = {};
  for (const actor of actors) {
    out[actor.id] = sampleActorPose(actor, tSec);
  }
  return out;
}

// ── Environment keyframe interpolation ───────────────────────────────────────

type NumericKeyframeProp =
  | 'light'
  | 'temperatureC'
  | 'windSpeedMps'
  | 'windDirDeg'
  | 'gustiness'
  | 'waterLevelM'
  | 'rain'
  | 'flowX'
  | 'flowY';

function sampleNumericTrack(
  sorted: readonly EnvironmentKeyframe[],
  prop: NumericKeyframeProp,
  t: number,
  fallback: number,
  min: number,
  max: number,
  isAngleDeg = false,
): number {
  let prev: { atS: number; value: number } | null = null;
  let next: { atS: number; value: number } | null = null;

  for (const kf of sorted) {
    const val = kf[prop];
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    if (kf.atS <= t) {
      prev = { atS: kf.atS, value: val };
    } else {
      next = { atS: kf.atS, value: val };
      break;
    }
  }

  let result = fallback;
  if (prev && next) {
    const span = next.atS - prev.atS;
    const u = span > 1e-9 ? clamp((t - prev.atS) / span, 0, 1) : 1;
    result = isAngleDeg ? lerpAngleDeg(prev.value, next.value, u) : lerp(prev.value, next.value, u);
  } else if (prev) {
    result = prev.value;
  } else if (next) {
    result = next.value;
  }

  if (isAngleDeg) {
    // Normalize into [-180, 180]
    let norm = ((result + 180) % 360 + 360) % 360 - 180;
    if (norm === -180 && result > 0) norm = 180;
    return clamp(norm, min, max);
  }
  return clamp(result, min, max);
}

/**
 * Interpolate sparse environment keyframes at `tSec` seconds.
 * When `loopDurationS` is positive, `tSec` wraps smoothly within `[0, loopDurationS)`.
 */
export function sampleEnvironmentAt(
  keyframes: readonly EnvironmentKeyframe[],
  tSec: number,
  base?: ArenaEnvironment,
  loopDurationS?: number,
): ArenaEnvironment {
  const defaults = defaultEnvironment();
  const safeBase: ArenaEnvironment = {
    light: base?.light ?? defaults.light,
    temperatureC: base?.temperatureC ?? defaults.temperatureC,
    wind: {
      speedMps: base?.wind?.speedMps ?? defaults.wind.speedMps,
      dirDeg: base?.wind?.dirDeg ?? defaults.wind.dirDeg,
      gustiness: base?.wind?.gustiness ?? defaults.wind.gustiness,
    },
    water: {
      enabled: base?.water?.enabled ?? defaults.water.enabled,
      levelM: base?.water?.levelM ?? defaults.water.levelM,
      rain: base?.water?.rain ?? defaults.water.rain,
      flowX: base?.water?.flowX ?? defaults.water.flowX,
      flowY: base?.water?.flowY ?? defaults.water.flowY,
    },
  };

  if (keyframes.length === 0) return safeBase;

  const rawT = finiteOr(tSec, 0);
  const t =
    typeof loopDurationS === 'number' && Number.isFinite(loopDurationS) && loopDurationS > 0
      ? posMod(rawT, loopDurationS)
      : Math.max(0, rawT);

  const sorted = [...keyframes]
    .filter((k) => Number.isFinite(k.atS))
    .sort((a, b) => a.atS - b.atS);

  if (sorted.length === 0) return safeBase;

  // Step-hold boolean waterEnabled
  let waterEnabled = safeBase.water?.enabled ?? false;
  for (const kf of sorted) {
    if (typeof kf.waterEnabled === 'boolean' && kf.atS <= t) {
      waterEnabled = kf.waterEnabled;
    }
  }

  return {
    light: sampleNumericTrack(sorted, 'light', t, safeBase.light ?? 0.85, ARENA_LIMITS.lightMin, ARENA_LIMITS.lightMax),
    temperatureC: sampleNumericTrack(
      sorted,
      'temperatureC',
      t,
      safeBase.temperatureC ?? 24,
      ARENA_LIMITS.tempCMin,
      ARENA_LIMITS.tempCMax,
    ),
    wind: {
      speedMps: sampleNumericTrack(
        sorted,
        'windSpeedMps',
        t,
        safeBase.wind?.speedMps ?? 0,
        ARENA_LIMITS.windSpeedMin,
        ARENA_LIMITS.windSpeedMax,
      ),
      dirDeg: sampleNumericTrack(
        sorted,
        'windDirDeg',
        t,
        safeBase.wind?.dirDeg ?? 0,
        ARENA_LIMITS.windDirMin,
        ARENA_LIMITS.windDirMax,
        true,
      ),
      gustiness: sampleNumericTrack(
        sorted,
        'gustiness',
        t,
        safeBase.wind?.gustiness ?? 0.2,
        ARENA_LIMITS.gustinessMin,
        ARENA_LIMITS.gustinessMax,
      ),
    },
    water: {
      enabled: waterEnabled,
      levelM: sampleNumericTrack(
        sorted,
        'waterLevelM',
        t,
        safeBase.water?.levelM ?? 0.12,
        ARENA_LIMITS.waterLevelMin,
        ARENA_LIMITS.waterLevelMax,
      ),
      rain: sampleNumericTrack(
        sorted,
        'rain',
        t,
        safeBase.water?.rain ?? 0,
        ARENA_LIMITS.rainMin,
        ARENA_LIMITS.rainMax,
      ),
      flowX: sampleNumericTrack(
        sorted,
        'flowX',
        t,
        safeBase.water?.flowX ?? 0,
        ARENA_LIMITS.waterFlowMin,
        ARENA_LIMITS.waterFlowMax,
      ),
      flowY: sampleNumericTrack(
        sorted,
        'flowY',
        t,
        safeBase.water?.flowY ?? 0,
        ARENA_LIMITS.waterFlowMin,
        ARENA_LIMITS.waterFlowMax,
      ),
    },
  };
}

// ── Curated scenario presets ─────────────────────────────────────────────────

function baseArena(obstacles: ArenaObstacle[], patches: ArenaPatch[], environment?: ArenaEnvironment): ArenaSpec {
  return {
    version: '0.1',
    gravity: [0, 0, -9.81],
    ground: {
      friction: FRICTION_PRESETS.tile.friction,
      reflectance: FRICTION_PRESETS.tile.reflectance,
      color: DEFAULT_ARENA_COLORS.ground,
    },
    spawn: { x: 0, y: 0, yaw: 0 },
    obstacles,
    patches,
    environment: environment ?? defaultEnvironment(),
  };
}

export const SCENARIO_PRESETS: readonly ArenaScenarioPreset[] = [
  {
    version: ARENA_SCENARIO_VERSION,
    id: 'line-follower-track',
    name: 'Line-Follower Track',
    category: 'navigation',
    description: 'High-contrast IR line path with high/low friction sections and a crossing gate obstacle.',
    durationS: 12,
    loop: true,
    tags: ['line', 'ir', 'navigation'],
    arena: baseArena(
      [
        wallObstacle('guard-left', 1.4, -0.75, 2.8, 0.2, 0.05, Math.PI / 2, { label: 'North Guard' }),
        wallObstacle('guard-right', 1.4, 0.75, 2.8, 0.2, 0.05, Math.PI / 2, { label: 'South Guard' }),
      ],
      [
        frictionPatch('line-straight-1', 'line', 0.85, 0, 1.4, 0.035),
        frictionPatch('line-bend-1', 'line', 1.55, 0.2, 0.45, 0.035, Math.PI / 4),
        frictionPatch('line-straight-2', 'line', 2.2, 0.35, 1.1, 0.035),
        frictionPatch('patch-carpet-turn', 'carpet', 1.55, 0.2, 0.55, 0.4),
      ],
      {
        light: 0.9,
        temperatureC: 23,
        wind: { speedMps: 0.3, dirDeg: 15, gustiness: 0.1 },
        water: { enabled: false, levelM: 0, rain: 0, flowX: 0, flowY: 0 },
      },
    ),
    actors: [
      {
        id: 'crossing-gate',
        label: 'Crossing Blocker',
        shape: 'box',
        size: [0.16, 0.16, 0.2],
        color: '#E07A5F',
        friction: 0.6,
        motion: {
          kind: 'linear_patrol',
          start: [1.9, -0.55, 0.1],
          end: [1.9, 0.55, 0.1],
          speedMps: 0.45,
          pauseS: 0.8,
          pingPong: true,
        },
      },
    ],
    keyframes: [
      { atS: 0, light: 0.9, temperatureC: 23 },
      { atS: 6, light: 0.82, temperatureC: 24 },
      { atS: 12, light: 0.9, temperatureC: 23 },
    ],
  },
  {
    version: ARENA_SCENARIO_VERSION,
    id: 'obstacle-corridor',
    name: 'Obstacle Corridor',
    category: 'obstacles',
    description: 'Slalom corridor with patrolling sliders, a swinging pendulum gate, and a looping rover blocker.',
    durationS: 15,
    loop: true,
    tags: ['corridor', 'dynamic', 'ultrasonic'],
    arena: baseArena(
      [
        wallObstacle('corridor-north', 1.5, 0.72, 3.0, 0.35, 0.06, Math.PI / 2, { label: 'North Wall' }),
        wallObstacle('corridor-south', 1.5, -0.72, 3.0, 0.35, 0.06, Math.PI / 2, { label: 'South Wall' }),
        wallObstacle('corridor-end', 3.0, 0, 1.5, 0.35, 0.06, 0, { label: 'Finish Wall' }),
        cylinderObstacle('pillar-mid', 1.45, 0, 0.16, 0.28, { label: 'Center Pillar' }),
      ],
      [
        frictionPatch('gravel-mid', 'gravel', 1.45, -0.35, 0.6, 0.35),
      ],
      defaultEnvironment(),
    ),
    actors: [
      {
        id: 'slider-a',
        label: 'Sliding Barrier A',
        shape: 'box',
        size: [0.12, 0.38, 0.28],
        color: '#D95D39',
        friction: 0.7,
        motion: {
          kind: 'linear_patrol',
          start: [0.85, -0.45, 0.14],
          end: [0.85, 0.45, 0.14],
          speedMps: 0.5,
          pauseS: 0.3,
          pingPong: true,
        },
      },
      {
        id: 'pendulum-gate',
        label: 'Pendulum Gate',
        shape: 'cylinder',
        size: [0.14, 0.14, 0.22],
        color: '#5B8E7D',
        friction: 0.5,
        motion: {
          kind: 'pendulum',
          pivot: [1.9, 0, 0.65],
          armLengthM: 0.5,
          axis: 'y',
          maxAngleRad: 0.85,
          periodS: 3.2,
          verticalDrop: true,
        },
      },
      {
        id: 'loop-blocker',
        label: 'Patrol Cone',
        shape: 'cylinder',
        size: [0.14, 0.14, 0.2],
        color: '#3D5A80',
        friction: 0.6,
        motion: {
          kind: 'waypoint_loop',
          waypoints: [
            [2.25, -0.42, 0.1],
            [2.68, -0.42, 0.1],
            [2.68, 0.42, 0.1],
            [2.25, 0.42, 0.1],
          ],
          speedMps: 0.55,
          closed: true,
          faceVelocity: true,
        },
      },
    ],
    keyframes: [
      { atS: 0, light: 0.85, windSpeedMps: 0.5, windDirDeg: 0 },
      { atS: 7.5, light: 0.75, windSpeedMps: 2.2, windDirDeg: 90 },
      { atS: 15, light: 0.85, windSpeedMps: 0.5, windDirDeg: 0 },
    ],
  },
  {
    version: ARENA_SCENARIO_VERSION,
    id: 'daylight-night-transition',
    name: 'Daylight → Night Transition',
    category: 'environment',
    description: 'Outdoor light, temperature, and shifting wind cycle for LDR, solar, and thermal validation.',
    durationS: 20,
    loop: true,
    tags: ['outdoor', 'light', 'wind', 'ldr'],
    arena: baseArena(
      [
        boxObstacle('shelter-box', 0.85, 0.55, 0.28, 0.22, 0.24, { label: 'Solar Post' }),
        cylinderObstacle('tree-trunk', 1.75, -0.5, 0.18, 0.48, { label: 'Marker Pole' }),
      ],
      [
        frictionPatch('outdoor-carpet', 'carpet', 1.1, 0, 1.2, 0.7),
      ],
      {
        light: 0.95,
        temperatureC: 28,
        wind: { speedMps: 2.0, dirDeg: 350, gustiness: 0.25 },
        water: { enabled: false, levelM: 0, rain: 0, flowX: 0, flowY: 0 },
      },
    ),
    actors: [
      {
        id: 'shadow-sweeper',
        label: 'Moving Shade Panel',
        shape: 'wall',
        size: [0.05, 0.65, 0.32],
        color: '#4A5568',
        motion: {
          kind: 'waypoint_loop',
          waypoints: [
            [0.6, -0.75, 0.16],
            [1.6, -0.75, 0.16],
            [1.6, 0.75, 0.16],
            [0.6, 0.75, 0.16],
          ],
          speedMps: 0.32,
          closed: true,
          faceVelocity: true,
        },
      },
    ],
    keyframes: [
      { atS: 0, light: 0.95, temperatureC: 28, windSpeedMps: 2.0, windDirDeg: 350, gustiness: 0.2 },
      { atS: 5, light: 0.55, temperatureC: 23, windSpeedMps: 3.5, windDirDeg: 10, gustiness: 0.35 },
      { atS: 10, light: 0.08, temperatureC: 14, windSpeedMps: 4.8, windDirDeg: 45, gustiness: 0.45 },
      { atS: 15, light: 0.42, temperatureC: 18, windSpeedMps: 2.8, windDirDeg: 20, gustiness: 0.3 },
      { atS: 20, light: 0.95, temperatureC: 28, windSpeedMps: 2.0, windDirDeg: 350, gustiness: 0.2 },
    ],
  },
  {
    version: ARENA_SCENARIO_VERSION,
    id: 'wet-dry-irrigation-cycle',
    name: 'Wet / Dry Irrigation Cycle',
    category: 'irrigation',
    description: 'Alternates dry soil and active rain/flood phases to validate moisture thresholds and pump cutoff.',
    durationS: 16,
    loop: true,
    tags: ['water', 'rain', 'soil', 'irrigation'],
    arena: baseArena(
      [
        boxObstacle('planter-north', 0.9, 0.45, 0.45, 0.25, 0.16, { label: 'Planter Bed' }),
        boxObstacle('pump-box', 0.9, -0.45, 0.26, 0.22, 0.18, { label: 'Pump Housing' }),
      ],
      [
        frictionPatch('soil-dry-bed', 'gravel', 0.95, 0, 0.9, 0.55),
        frictionPatch('moss-carpet', 'carpet', 1.75, 0, 0.5, 0.55),
      ],
      {
        light: 0.88,
        temperatureC: 30,
        wind: { speedMps: 1.0, dirDeg: 180, gustiness: 0.15 },
        water: { enabled: false, levelM: 0.02, rain: 0, flowX: 0, flowY: 0 },
      },
    ),
    actors: [
      {
        id: 'sprinkler-arm',
        label: 'Sprinkler Boom',
        shape: 'box',
        size: [0.08, 0.48, 0.08],
        color: '#2A9D8F',
        motion: {
          kind: 'pendulum',
          pivot: [1.0, 0, 0.35],
          armLengthM: 0.35,
          axis: 'y',
          maxAngleRad: 1.0,
          periodS: 4.0,
          verticalDrop: false,
        },
      },
    ],
    keyframes: [
      { atS: 0, light: 0.9, temperatureC: 31, waterEnabled: false, waterLevelM: 0.02, rain: 0, flowX: 0, flowY: 0 },
      { atS: 4, light: 0.65, temperatureC: 27, waterEnabled: true, waterLevelM: 0.14, rain: 0.75, flowX: 0.2, flowY: 0 },
      { atS: 8, light: 0.45, temperatureC: 22, waterEnabled: true, waterLevelM: 0.28, rain: 0.95, flowX: 0.35, flowY: 0.05 },
      { atS: 12, light: 0.75, temperatureC: 25, waterEnabled: true, waterLevelM: 0.09, rain: 0.2, flowX: 0.05, flowY: 0 },
      { atS: 16, light: 0.9, temperatureC: 31, waterEnabled: false, waterLevelM: 0.02, rain: 0, flowX: 0, flowY: 0 },
    ],
  },
  {
    version: ARENA_SCENARIO_VERSION,
    id: 'slope-ramp-climb',
    name: 'Slope Ramp Climb',
    category: 'terrain',
    description: 'Progressive 8° and 16° ramps with mixed traction patches and headwind load.',
    durationS: 14,
    loop: true,
    tags: ['ramp', 'traction', 'torque', 'wind'],
    arena: baseArena(
      [
        rampObstacle('ramp-easy', 0.5, 0, 0.55, 0.42, (8 * Math.PI) / 180, { label: 'Ramp 8°' }),
        boxObstacle('deck-mid', 1.25, 0, 0.42, 0.42, 0.09, { label: 'Mid Deck' }),
        rampObstacle('ramp-steep', 1.46, 0, 0.6, 0.42, (16 * Math.PI) / 180, { label: 'Ramp 16°' }),
        wallObstacle('summit-stop', 2.45, 0, 0.8, 0.45, 0.06, 0, { label: 'Backstop' }),
      ],
      [
        frictionPatch('approach-carpet', 'carpet', 0.25, 0, 0.4, 0.46),
        frictionPatch('descent-gravel', 'gravel', 2.2, 0, 0.45, 0.46),
      ],
      {
        light: 0.86,
        temperatureC: 22,
        wind: { speedMps: 3.0, dirDeg: 180, gustiness: 0.3 },
        water: { enabled: false, levelM: 0, rain: 0, flowX: 0, flowY: 0 },
      },
    ),
    actors: [
      {
        id: 'summit-marker',
        label: 'Summit Pendulum',
        shape: 'cylinder',
        size: [0.12, 0.12, 0.22],
        color: '#E9C46A',
        motion: {
          kind: 'pendulum',
          pivot: [2.05, 0, 0.62],
          armLengthM: 0.3,
          axis: 'y',
          maxAngleRad: 0.7,
          periodS: 2.6,
          verticalDrop: true,
        },
      },
    ],
    keyframes: [
      { atS: 0, light: 0.86, temperatureC: 22, windSpeedMps: 3.0, windDirDeg: 180, gustiness: 0.25 },
      { atS: 7, light: 0.78, temperatureC: 20, windSpeedMps: 7.5, windDirDeg: 180, gustiness: 0.55 },
      { atS: 14, light: 0.86, temperatureC: 22, windSpeedMps: 3.0, windDirDeg: 180, gustiness: 0.25 },
    ],
  },
];

export function getScenarioPreset(id: string): ArenaScenarioPreset | undefined {
  return SCENARIO_PRESETS.find((p) => p.id === id);
}

export function cloneScenarioPreset(id: string): ArenaScenarioPreset | undefined {
  const preset = getScenarioPreset(id);
  return preset ? structuredClone(preset) : undefined;
}

/** Convenience wrapper returning a cloned ArenaSpec from a default preset. */
export function createEmptyScenario(name = 'Custom Arena Scenario'): ArenaScenarioDocument {
  return {
    version: ARENA_SCENARIO_VERSION,
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-scenario',
    name,
    durationS: 10,
    loop: true,
    arena: defaultArena(),
    actors: [],
    keyframes: [],
  };
}

// ── Strict JSON Import / Export Validation ───────────────────────────────────

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 16 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = hasForbiddenKey(value[i], depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return key;
    const hit = hasForbiddenKey((value as Record<string, unknown>)[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function checkNum(
  errors: ArenaValidationIssue[],
  path: string,
  val: unknown,
  min: number,
  max: number,
  required = true,
): number | undefined {
  if (val === undefined) {
    if (required) errors.push({ path, message: 'required finite number' });
    return undefined;
  }
  if (!isFiniteNum(val)) {
    errors.push({ path, message: 'must be a finite number' });
    return undefined;
  }
  if (val < min || val > max) {
    errors.push({ path, message: `must be between ${min} and ${max} (got ${val})` });
    return undefined;
  }
  return val;
}

function checkStr(
  errors: ArenaValidationIssue[],
  path: string,
  val: unknown,
  maxLen: number,
  required = true,
): string | undefined {
  if (val === undefined) {
    if (required) errors.push({ path, message: 'required string' });
    return undefined;
  }
  if (typeof val !== 'string') {
    errors.push({ path, message: 'must be a string' });
    return undefined;
  }
  const trimmed = val.trim();
  if (required && trimmed.length === 0) {
    errors.push({ path, message: 'must not be empty' });
    return undefined;
  }
  if (val.length > maxLen) {
    errors.push({ path, message: `exceeds max length ${maxLen}` });
    return undefined;
  }
  return trimmed;
}

function checkVec3(
  errors: ArenaValidationIssue[],
  path: string,
  val: unknown,
  min: number,
  max: number,
): Vec3 | undefined {
  if (!Array.isArray(val) || val.length !== 3) {
    errors.push({ path, message: 'must be a 3-number tuple [x, y, z]' });
    return undefined;
  }
  const x = checkNum(errors, `${path}[0]`, val[0], min, max);
  const y = checkNum(errors, `${path}[1]`, val[1], min, max);
  const z = checkNum(errors, `${path}[2]`, val[2], min, max);
  if (x === undefined || y === undefined || z === undefined) return undefined;
  return [x, y, z];
}

function validateEnvironment(
  errors: ArenaValidationIssue[],
  path: string,
  raw: unknown,
): ArenaEnvironment | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const out: ArenaEnvironment = {};
  const light = checkNum(errors, `${path}.light`, raw.light, ARENA_LIMITS.lightMin, ARENA_LIMITS.lightMax, false);
  if (light !== undefined) out.light = light;
  const temperatureC = checkNum(
    errors,
    `${path}.temperatureC`,
    raw.temperatureC,
    ARENA_LIMITS.tempCMin,
    ARENA_LIMITS.tempCMax,
    false,
  );
  if (temperatureC !== undefined) out.temperatureC = temperatureC;

  if (raw.wind !== undefined) {
    if (!isPlainObject(raw.wind)) {
      errors.push({ path: `${path}.wind`, message: 'must be an object' });
    } else {
      out.wind = {
        speedMps:
          checkNum(errors, `${path}.wind.speedMps`, raw.wind.speedMps, ARENA_LIMITS.windSpeedMin, ARENA_LIMITS.windSpeedMax, false) ?? 0,
        dirDeg:
          checkNum(errors, `${path}.wind.dirDeg`, raw.wind.dirDeg, ARENA_LIMITS.windDirMin, ARENA_LIMITS.windDirMax, false) ?? 0,
        gustiness:
          checkNum(errors, `${path}.wind.gustiness`, raw.wind.gustiness, ARENA_LIMITS.gustinessMin, ARENA_LIMITS.gustinessMax, false) ?? 0,
      };
    }
  }

  if (raw.water !== undefined) {
    if (!isPlainObject(raw.water)) {
      errors.push({ path: `${path}.water`, message: 'must be an object' });
    } else {
      if (raw.water.enabled !== undefined && typeof raw.water.enabled !== 'boolean') {
        errors.push({ path: `${path}.water.enabled`, message: 'must be a boolean' });
      }
      out.water = {
        enabled: raw.water.enabled === true,
        levelM:
          checkNum(errors, `${path}.water.levelM`, raw.water.levelM, ARENA_LIMITS.waterLevelMin, ARENA_LIMITS.waterLevelMax, false) ?? 0.12,
        rain: checkNum(errors, `${path}.water.rain`, raw.water.rain, ARENA_LIMITS.rainMin, ARENA_LIMITS.rainMax, false) ?? 0,
        flowX:
          checkNum(errors, `${path}.water.flowX`, raw.water.flowX, ARENA_LIMITS.waterFlowMin, ARENA_LIMITS.waterFlowMax, false) ?? 0,
        flowY:
          checkNum(errors, `${path}.water.flowY`, raw.water.flowY, ARENA_LIMITS.waterFlowMin, ARENA_LIMITS.waterFlowMax, false) ?? 0,
      };
    }
  }

  return out;
}

function validateObstacle(errors: ArenaValidationIssue[], path: string, raw: unknown): ArenaObstacle | undefined {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const id = checkStr(errors, `${path}.id`, raw.id, ARENA_LIMITS.maxIdLength);
  const kind = raw.kind;
  if (kind !== 'wall' && kind !== 'box' && kind !== 'cylinder' && kind !== 'ramp') {
    errors.push({ path: `${path}.kind`, message: 'must be one of wall, box, cylinder, ramp' });
    return undefined;
  }
  const position = checkVec3(errors, `${path}.position`, raw.position, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
  const size = checkVec3(errors, `${path}.size`, raw.size, ARENA_LIMITS.minSizeM, ARENA_LIMITS.maxSizeM);
  const yaw = checkNum(errors, `${path}.yaw`, raw.yaw ?? 0, -ARENA_LIMITS.yawMaxAbs, ARENA_LIMITS.yawMaxAbs, false) ?? 0;
  const tilt = checkNum(errors, `${path}.tilt`, raw.tilt ?? 0, -ARENA_LIMITS.tiltMaxAbs, ARENA_LIMITS.tiltMaxAbs, false) ?? 0;
  const roll = checkNum(errors, `${path}.roll`, raw.roll, -ARENA_LIMITS.rollMaxAbs, ARENA_LIMITS.rollMaxAbs, false);
  const friction = checkNum(errors, `${path}.friction`, raw.friction, ARENA_LIMITS.frictionMin, ARENA_LIMITS.frictionMax, false);
  const reflectance = checkNum(errors, `${path}.reflectance`, raw.reflectance, ARENA_LIMITS.reflectanceMin, ARENA_LIMITS.reflectanceMax, false);
  const color = checkStr(errors, `${path}.color`, raw.color, 32, false);
  const label = checkStr(errors, `${path}.label`, raw.label, ARENA_LIMITS.maxLabelLength, false);

  if (!id || !position || !size) return undefined;
  return {
    id,
    kind,
    position,
    size,
    yaw,
    tilt,
    ...(roll !== undefined ? { roll } : {}),
    ...(friction !== undefined ? { friction } : {}),
    ...(reflectance !== undefined ? { reflectance } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

function validatePatch(errors: ArenaValidationIssue[], path: string, raw: unknown): ArenaPatch | undefined {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const id = checkStr(errors, `${path}.id`, raw.id, ARENA_LIMITS.maxIdLength);
  let position: [number, number] | undefined;
  if (!Array.isArray(raw.position) || raw.position.length !== 2) {
    errors.push({ path: `${path}.position`, message: 'must be a 2-number tuple [x, y]' });
  } else {
    const x = checkNum(errors, `${path}.position[0]`, raw.position[0], -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
    const y = checkNum(errors, `${path}.position[1]`, raw.position[1], -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
    if (x !== undefined && y !== undefined) position = [x, y];
  }
  let size: [number, number] | undefined;
  if (!Array.isArray(raw.size) || raw.size.length !== 2) {
    errors.push({ path: `${path}.size`, message: 'must be a 2-number tuple [sx, sy]' });
  } else {
    const sx = checkNum(errors, `${path}.size[0]`, raw.size[0], ARENA_LIMITS.minSizeM, ARENA_LIMITS.maxSizeM);
    const sy = checkNum(errors, `${path}.size[1]`, raw.size[1], ARENA_LIMITS.minSizeM, ARENA_LIMITS.maxSizeM);
    if (sx !== undefined && sy !== undefined) size = [sx, sy];
  }
  const yaw = checkNum(errors, `${path}.yaw`, raw.yaw ?? 0, -ARENA_LIMITS.yawMaxAbs, ARENA_LIMITS.yawMaxAbs, false) ?? 0;
  const friction = checkNum(errors, `${path}.friction`, raw.friction, ARENA_LIMITS.frictionMin, ARENA_LIMITS.frictionMax);
  const reflectance = checkNum(errors, `${path}.reflectance`, raw.reflectance, ARENA_LIMITS.reflectanceMin, ARENA_LIMITS.reflectanceMax);
  const color = checkStr(errors, `${path}.color`, raw.color, 32, false);
  const label = checkStr(errors, `${path}.label`, raw.label, ARENA_LIMITS.maxLabelLength, false);

  if (!id || !position || !size || friction === undefined || reflectance === undefined) return undefined;
  return {
    id,
    position,
    size,
    yaw,
    friction,
    reflectance,
    ...(color !== undefined ? { color } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

function validateMotion(errors: ArenaValidationIssue[], path: string, raw: unknown): ActorMotion | undefined {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  if (raw.kind === 'linear_patrol') {
    const start = checkVec3(errors, `${path}.start`, raw.start, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
    const end = checkVec3(errors, `${path}.end`, raw.end, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
    const speedMps = checkNum(errors, `${path}.speedMps`, raw.speedMps, ARENA_LIMITS.minSpeedMps, ARENA_LIMITS.maxSpeedMps);
    const pauseS = checkNum(errors, `${path}.pauseS`, raw.pauseS, 0, ARENA_LIMITS.maxPauseS, false);
    const phaseOffsetS = checkNum(errors, `${path}.phaseOffsetS`, raw.phaseOffsetS, -ARENA_LIMITS.maxDurationS, ARENA_LIMITS.maxDurationS, false);
    if (raw.pingPong !== undefined && typeof raw.pingPong !== 'boolean') {
      errors.push({ path: `${path}.pingPong`, message: 'must be a boolean' });
    }
    if (!start || !end || speedMps === undefined) return undefined;
    return {
      kind: 'linear_patrol',
      start,
      end,
      speedMps,
      ...(pauseS !== undefined ? { pauseS } : {}),
      ...(phaseOffsetS !== undefined ? { phaseOffsetS } : {}),
      ...(raw.pingPong !== undefined ? { pingPong: raw.pingPong === true } : {}),
    };
  }
  if (raw.kind === 'pendulum') {
    const pivot = checkVec3(errors, `${path}.pivot`, raw.pivot, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
    const armLengthM = checkNum(errors, `${path}.armLengthM`, raw.armLengthM, ARENA_LIMITS.minArmLengthM, ARENA_LIMITS.maxArmLengthM);
    const axis = raw.axis;
    if (axis !== 'x' && axis !== 'y') {
      errors.push({ path: `${path}.axis`, message: 'must be "x" or "y"' });
      return undefined;
    }
    const maxAngleRad = checkNum(errors, `${path}.maxAngleRad`, raw.maxAngleRad, -ARENA_LIMITS.tiltMaxAbs, ARENA_LIMITS.tiltMaxAbs);
    const periodS = checkNum(errors, `${path}.periodS`, raw.periodS, ARENA_LIMITS.minPeriodS, ARENA_LIMITS.maxPeriodS);
    const phaseOffsetRad = checkNum(errors, `${path}.phaseOffsetRad`, raw.phaseOffsetRad, -ARENA_LIMITS.yawMaxAbs, ARENA_LIMITS.yawMaxAbs, false);
    if (raw.verticalDrop !== undefined && typeof raw.verticalDrop !== 'boolean') {
      errors.push({ path: `${path}.verticalDrop`, message: 'must be a boolean' });
    }
    if (!pivot || armLengthM === undefined || maxAngleRad === undefined || periodS === undefined) return undefined;
    return {
      kind: 'pendulum',
      pivot,
      armLengthM,
      axis,
      maxAngleRad,
      periodS,
      ...(phaseOffsetRad !== undefined ? { phaseOffsetRad } : {}),
      ...(raw.verticalDrop !== undefined ? { verticalDrop: raw.verticalDrop === true } : {}),
    };
  }
  if (raw.kind === 'waypoint_loop') {
    if (!Array.isArray(raw.waypoints)) {
      errors.push({ path: `${path}.waypoints`, message: 'must be an array of [x, y, z] tuples' });
      return undefined;
    }
    if (raw.waypoints.length < 2) {
      errors.push({ path: `${path}.waypoints`, message: 'must contain at least 2 waypoints' });
      return undefined;
    }
    if (raw.waypoints.length > ARENA_LIMITS.maxWaypointsPerActor) {
      errors.push({
        path: `${path}.waypoints`,
        message: `exceeds max ${ARENA_LIMITS.maxWaypointsPerActor} waypoints (got ${raw.waypoints.length})`,
      });
      return undefined;
    }
    const waypoints: Vec3[] = [];
    for (let i = 0; i < raw.waypoints.length; i++) {
      const pt = checkVec3(errors, `${path}.waypoints[${i}]`, raw.waypoints[i], -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
      if (pt) waypoints.push(pt);
    }
    const speedMps = checkNum(errors, `${path}.speedMps`, raw.speedMps, ARENA_LIMITS.minSpeedMps, ARENA_LIMITS.maxSpeedMps);
    const phaseOffsetS = checkNum(errors, `${path}.phaseOffsetS`, raw.phaseOffsetS, -ARENA_LIMITS.maxDurationS, ARENA_LIMITS.maxDurationS, false);
    if (raw.closed !== undefined && typeof raw.closed !== 'boolean') {
      errors.push({ path: `${path}.closed`, message: 'must be a boolean' });
    }
    if (raw.faceVelocity !== undefined && typeof raw.faceVelocity !== 'boolean') {
      errors.push({ path: `${path}.faceVelocity`, message: 'must be a boolean' });
    }
    if (waypoints.length < 2 || speedMps === undefined) return undefined;
    return {
      kind: 'waypoint_loop',
      waypoints,
      speedMps,
      ...(raw.closed !== undefined ? { closed: raw.closed === true } : {}),
      ...(phaseOffsetS !== undefined ? { phaseOffsetS } : {}),
      ...(raw.faceVelocity !== undefined ? { faceVelocity: raw.faceVelocity === true } : {}),
    };
  }
  errors.push({ path: `${path}.kind`, message: 'must be linear_patrol, pendulum, or waypoint_loop' });
  return undefined;
}

function validateActor(errors: ArenaValidationIssue[], path: string, raw: unknown): DynamicActor | undefined {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const id = checkStr(errors, `${path}.id`, raw.id, ARENA_LIMITS.maxIdLength);
  const label = checkStr(errors, `${path}.label`, raw.label, ARENA_LIMITS.maxLabelLength, false);
  const shape = raw.shape;
  if (shape !== 'box' && shape !== 'cylinder' && shape !== 'wall') {
    errors.push({ path: `${path}.shape`, message: 'must be box, cylinder, or wall' });
    return undefined;
  }
  const size = checkVec3(errors, `${path}.size`, raw.size, ARENA_LIMITS.minSizeM, ARENA_LIMITS.maxSizeM);
  const baseYaw = checkNum(errors, `${path}.baseYaw`, raw.baseYaw, -ARENA_LIMITS.yawMaxAbs, ARENA_LIMITS.yawMaxAbs, false);
  const color = checkStr(errors, `${path}.color`, raw.color, 32, false);
  const friction = checkNum(errors, `${path}.friction`, raw.friction, ARENA_LIMITS.frictionMin, ARENA_LIMITS.frictionMax, false);
  const motion = validateMotion(errors, `${path}.motion`, raw.motion);

  if (!id || !size || !motion) return undefined;
  return {
    id,
    shape,
    size,
    motion,
    ...(label !== undefined ? { label } : {}),
    ...(baseYaw !== undefined ? { baseYaw } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(friction !== undefined ? { friction } : {}),
  };
}

function validateKeyframe(
  errors: ArenaValidationIssue[],
  path: string,
  raw: unknown,
): EnvironmentKeyframe | undefined {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const atS = checkNum(errors, `${path}.atS`, raw.atS, 0, ARENA_LIMITS.maxDurationS);
  const out: EnvironmentKeyframe = { atS: atS ?? 0 };
  const light = checkNum(errors, `${path}.light`, raw.light, ARENA_LIMITS.lightMin, ARENA_LIMITS.lightMax, false);
  if (light !== undefined) out.light = light;
  const temperatureC = checkNum(errors, `${path}.temperatureC`, raw.temperatureC, ARENA_LIMITS.tempCMin, ARENA_LIMITS.tempCMax, false);
  if (temperatureC !== undefined) out.temperatureC = temperatureC;
  const windSpeedMps = checkNum(errors, `${path}.windSpeedMps`, raw.windSpeedMps, ARENA_LIMITS.windSpeedMin, ARENA_LIMITS.windSpeedMax, false);
  if (windSpeedMps !== undefined) out.windSpeedMps = windSpeedMps;
  const windDirDeg = checkNum(errors, `${path}.windDirDeg`, raw.windDirDeg, ARENA_LIMITS.windDirMin, ARENA_LIMITS.windDirMax, false);
  if (windDirDeg !== undefined) out.windDirDeg = windDirDeg;
  const gustiness = checkNum(errors, `${path}.gustiness`, raw.gustiness, ARENA_LIMITS.gustinessMin, ARENA_LIMITS.gustinessMax, false);
  if (gustiness !== undefined) out.gustiness = gustiness;
  if (raw.waterEnabled !== undefined) {
    if (typeof raw.waterEnabled !== 'boolean') {
      errors.push({ path: `${path}.waterEnabled`, message: 'must be a boolean' });
    } else {
      out.waterEnabled = raw.waterEnabled;
    }
  }
  const waterLevelM = checkNum(errors, `${path}.waterLevelM`, raw.waterLevelM, ARENA_LIMITS.waterLevelMin, ARENA_LIMITS.waterLevelMax, false);
  if (waterLevelM !== undefined) out.waterLevelM = waterLevelM;
  const rain = checkNum(errors, `${path}.rain`, raw.rain, ARENA_LIMITS.rainMin, ARENA_LIMITS.rainMax, false);
  if (rain !== undefined) out.rain = rain;
  const flowX = checkNum(errors, `${path}.flowX`, raw.flowX, ARENA_LIMITS.waterFlowMin, ARENA_LIMITS.waterFlowMax, false);
  if (flowX !== undefined) out.flowX = flowX;
  const flowY = checkNum(errors, `${path}.flowY`, raw.flowY, ARENA_LIMITS.waterFlowMin, ARENA_LIMITS.waterFlowMax, false);
  if (flowY !== undefined) out.flowY = flowY;
  return atS === undefined ? undefined : out;
}

/** Validate an unknown parsed object as an `ArenaScenarioDocument`. */
export function validateArenaScenario(input: unknown): ArenaValidationResult<ArenaScenarioDocument> {
  const errors: ArenaValidationIssue[] = [];
  const warnings: string[] = [];

  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '$', message: 'scenario root must be a JSON object' }] };
  }

  const badKey = hasForbiddenKey(input);
  if (badKey) {
    return { ok: false, errors: [{ path: '$', message: `forbidden key "${badKey}" detected` }] };
  }

  if (input.version !== ARENA_SCENARIO_VERSION) {
    errors.push({ path: 'version', message: `expected version "${ARENA_SCENARIO_VERSION}"` });
  }

  const id = checkStr(errors, 'id', input.id, ARENA_LIMITS.maxIdLength);
  const name = checkStr(errors, 'name', input.name, ARENA_LIMITS.maxLabelLength);
  const description = checkStr(errors, 'description', input.description, ARENA_LIMITS.maxDescriptionLength, false);
  const durationS = checkNum(errors, 'durationS', input.durationS, ARENA_LIMITS.minDurationS, ARENA_LIMITS.maxDurationS);

  if (typeof input.loop !== 'boolean') {
    errors.push({ path: 'loop', message: 'must be a boolean' });
  }

  // Arena
  let arena: ArenaSpec | undefined;
  if (!isPlainObject(input.arena)) {
    errors.push({ path: 'arena', message: 'must be an object' });
  } else {
    const a = input.arena;
    if (a.version !== '0.1') {
      errors.push({ path: 'arena.version', message: 'expected arena version "0.1"' });
    }
    const gravity = checkVec3(errors, 'arena.gravity', a.gravity, -ARENA_LIMITS.maxGravityAbs, ARENA_LIMITS.maxGravityAbs);

    let ground: ArenaSpec['ground'] | undefined;
    if (!isPlainObject(a.ground)) {
      errors.push({ path: 'arena.ground', message: 'must be an object' });
    } else {
      const gf = checkNum(errors, 'arena.ground.friction', a.ground.friction, ARENA_LIMITS.frictionMin, ARENA_LIMITS.frictionMax);
      const gr = checkNum(errors, 'arena.ground.reflectance', a.ground.reflectance, ARENA_LIMITS.reflectanceMin, ARENA_LIMITS.reflectanceMax);
      const gc = checkStr(errors, 'arena.ground.color', a.ground.color, 32);
      if (gf !== undefined && gr !== undefined && gc !== undefined) {
        ground = { friction: gf, reflectance: gr, color: gc };
      }
    }

    let spawn: ArenaSpec['spawn'] | undefined;
    if (!isPlainObject(a.spawn)) {
      errors.push({ path: 'arena.spawn', message: 'must be an object' });
    } else {
      const sx = checkNum(errors, 'arena.spawn.x', a.spawn.x, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
      const sy = checkNum(errors, 'arena.spawn.y', a.spawn.y, -ARENA_LIMITS.maxCoordM, ARENA_LIMITS.maxCoordM);
      const syaw = checkNum(errors, 'arena.spawn.yaw', a.spawn.yaw, -ARENA_LIMITS.yawMaxAbs, ARENA_LIMITS.yawMaxAbs);
      const sz = checkNum(errors, 'arena.spawn.z', a.spawn.z, 0, 10, false);
      const spitch = checkNum(errors, 'arena.spawn.pitch', a.spawn.pitch, -Math.PI, Math.PI, false);
      const sroll = checkNum(errors, 'arena.spawn.roll', a.spawn.roll, -Math.PI, Math.PI, false);
      if (sx !== undefined && sy !== undefined && syaw !== undefined) {
        spawn = {
          x: sx,
          y: sy,
          yaw: syaw,
          ...(sz !== undefined ? { z: sz } : {}),
          ...(spitch !== undefined ? { pitch: spitch } : {}),
          ...(sroll !== undefined ? { roll: sroll } : {}),
        };
      }
    }

    const obstacles: ArenaObstacle[] = [];
    const seenObstacleIds = new Set<string>();
    if (!Array.isArray(a.obstacles)) {
      errors.push({ path: 'arena.obstacles', message: 'must be an array' });
    } else if (a.obstacles.length > ARENA_LIMITS.maxObstacles) {
      errors.push({
        path: 'arena.obstacles',
        message: `exceeds max ${ARENA_LIMITS.maxObstacles} obstacles (got ${a.obstacles.length})`,
      });
    } else {
      for (let i = 0; i < a.obstacles.length; i++) {
        const obs = validateObstacle(errors, `arena.obstacles[${i}]`, a.obstacles[i]);
        if (obs) {
          if (seenObstacleIds.has(obs.id)) {
            errors.push({ path: `arena.obstacles[${i}].id`, message: `duplicate obstacle id "${obs.id}"` });
          } else {
            seenObstacleIds.add(obs.id);
            obstacles.push(obs);
          }
        }
      }
    }

    const patches: ArenaPatch[] = [];
    const seenPatchIds = new Set<string>();
    if (!Array.isArray(a.patches)) {
      errors.push({ path: 'arena.patches', message: 'must be an array' });
    } else if (a.patches.length > ARENA_LIMITS.maxPatches) {
      errors.push({
        path: 'arena.patches',
        message: `exceeds max ${ARENA_LIMITS.maxPatches} patches (got ${a.patches.length})`,
      });
    } else {
      for (let i = 0; i < a.patches.length; i++) {
        const patch = validatePatch(errors, `arena.patches[${i}]`, a.patches[i]);
        if (patch) {
          if (seenPatchIds.has(patch.id)) {
            errors.push({ path: `arena.patches[${i}].id`, message: `duplicate patch id "${patch.id}"` });
          } else {
            seenPatchIds.add(patch.id);
            patches.push(patch);
          }
        }
      }
    }

    const environment = validateEnvironment(errors, 'arena.environment', a.environment);

    if (gravity && ground && spawn) {
      arena = {
        version: '0.1',
        gravity,
        ground,
        spawn,
        obstacles,
        patches,
        ...(environment ? { environment } : {}),
      };
    }
  }

  // Actors
  const actors: DynamicActor[] = [];
  const seenActorIds = new Set<string>();
  if (!Array.isArray(input.actors)) {
    errors.push({ path: 'actors', message: 'must be an array' });
  } else if (input.actors.length > ARENA_LIMITS.maxActors) {
    errors.push({ path: 'actors', message: `exceeds max ${ARENA_LIMITS.maxActors} actors (got ${input.actors.length})` });
  } else {
    for (let i = 0; i < input.actors.length; i++) {
      const actor = validateActor(errors, `actors[${i}]`, input.actors[i]);
      if (actor) {
        if (seenActorIds.has(actor.id)) {
          errors.push({ path: `actors[${i}].id`, message: `duplicate actor id "${actor.id}"` });
        } else {
          seenActorIds.add(actor.id);
          actors.push(actor);
        }
      }
    }
  }

  // Keyframes
  const keyframes: EnvironmentKeyframe[] = [];
  if (!Array.isArray(input.keyframes)) {
    errors.push({ path: 'keyframes', message: 'must be an array' });
  } else if (input.keyframes.length > ARENA_LIMITS.maxKeyframes) {
    errors.push({
      path: 'keyframes',
      message: `exceeds max ${ARENA_LIMITS.maxKeyframes} keyframes (got ${input.keyframes.length})`,
    });
  } else {
    for (let i = 0; i < input.keyframes.length; i++) {
      const kf = validateKeyframe(errors, `keyframes[${i}]`, input.keyframes[i]);
      if (kf) {
        if (durationS !== undefined && kf.atS > durationS) {
          warnings.push(`keyframes[${i}].atS (${kf.atS}s) exceeds scenario durationS (${durationS}s)`);
        }
        keyframes.push(kf);
      }
    }
    keyframes.sort((a, b) => a.atS - b.atS);
  }

  if (errors.length > 0 || !id || !name || durationS === undefined || !arena) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    warnings,
    value: {
      version: ARENA_SCENARIO_VERSION,
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      durationS,
      loop: input.loop as boolean,
      arena,
      actors,
      keyframes,
    },
  };
}

/** Parse and strictly validate an arena scenario JSON string. */
export function importArenaScenario(raw: string): ArenaValidationResult<ArenaScenarioDocument> {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, errors: [{ path: '$', message: 'JSON input must be a non-empty string' }] };
  }
  const byteLen = new TextEncoder().encode(raw).byteLength;
  if (byteLen > ARENA_LIMITS.maxJsonBytes) {
    return {
      ok: false,
      errors: [{ path: '$', message: `input exceeds max size ${ARENA_LIMITS.maxJsonBytes} bytes (got ${byteLen})` }],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'invalid JSON syntax';
    return { ok: false, errors: [{ path: '$', message: `invalid JSON: ${msg}` }] };
  }
  return validateArenaScenario(parsed);
}

/** Validate and serialize an arena scenario document to formatted JSON. */
export function exportArenaScenario(doc: ArenaScenarioDocument): string {
  const result = validateArenaScenario(doc);
  if (!result.ok) {
    const summary = result.errors.map((e) => `${e.path}: ${e.message}`).join('; ');
    throw new Error(`Cannot export invalid arena scenario: ${summary}`);
  }
  return JSON.stringify(result.value, null, 2);
}
