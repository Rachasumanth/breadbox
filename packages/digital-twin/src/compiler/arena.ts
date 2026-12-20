import type { ArenaEnvironment, ArenaObstacle, ArenaPatch, ArenaSpec, Quat } from './schema.js';

export const FRICTION_PRESETS = {
  tile: { friction: 0.7, reflectance: 0.9, color: '#E6E6E0', label: 'tile' },
  carpet: { friction: 0.95, reflectance: 0.35, color: '#C9BBA6', label: 'carpet' },
  gravel: { friction: 0.45, reflectance: 0.55, color: '#B8B2A6', label: 'gravel' },
  line: { friction: 0.72, reflectance: 0.05, color: '#1E1E1E', label: 'line' },
} as const;

export type FrictionPresetName = keyof typeof FRICTION_PRESETS;

export const DEFAULT_ARENA_COLORS = {
  wall: '#D9D4C7',
  box: '#F2B36B',
  cylinder: '#7FA8C9',
  ramp: '#B9C4A8',
  ground: '#ECECE7',
};

/**
 * Rotation convention (shared by raycast, MJCF and the renderer):
 *   R = Rz(yaw) * Ry(-tilt)
 * so a positive tilt raises the local +X end of a ramp.
 */
export function obstacleQuat(o: Pick<ArenaObstacle, 'yaw' | 'tilt' | 'roll'>): Quat {
  const yaw = o.yaw ?? 0;
  const tilt = o.tilt ?? 0;
  const roll = o.roll ?? 0;
  // q = qz(yaw) * qy(-tilt) * qx(roll)
  const cz = Math.cos(yaw / 2);
  const sz = Math.sin(yaw / 2);
  const cy = Math.cos(-tilt / 2);
  const sy = Math.sin(-tilt / 2);
  const q1w = cz * cy;
  const q1x = -sz * sy;
  const q1y = cz * sy;
  const q1z = sz * cy;
  if (roll === 0) return [q1w, q1x, q1y, q1z];
  const cx = Math.cos(roll / 2);
  const sx = Math.sin(roll / 2);
  return [
    q1w * cx - q1x * sx,
    q1w * sx + q1x * cx,
    q1y * cx + q1z * sx,
    q1z * cx - q1y * sx,
  ];
}

/** Build a ramp whose low edge center sits on the ground at (anchorX, anchorY). */
export function rampObstacle(
  id: string,
  anchorX: number,
  anchorY: number,
  length: number,
  width: number,
  tiltRad: number,
  opts: { thickness?: number; yaw?: number; friction?: number; color?: string; label?: string } = {},
): ArenaObstacle {
  const thickness = opts.thickness ?? 0.02;
  const yaw = opts.yaw ?? 0;
  const localX = length / 2;
  const localZ = thickness / 2;
  // low-edge anchor in the ramp's yaw-rotated frame, then lifted by tilt along the ramp plane
  const c = Math.cos(tiltRad);
  const s = Math.sin(tiltRad);
  // R = Rz(yaw) * Ry(-tilt); local +X -> (c,0,s), local +Z -> (-s,0,c), then yaw about Z
  const px = localX * c + localZ * -s;
  const pz = localX * s + localZ * c;
  const cx = anchorX + px * Math.cos(yaw);
  const cy = anchorY + px * Math.sin(yaw);
  return {
    id,
    kind: 'ramp',
    position: [round4(cx), round4(cy), round4(pz)],
    size: [length, width, thickness],
    yaw,
    tilt: tiltRad,
    friction: opts.friction ?? 0.75,
    color: opts.color ?? DEFAULT_ARENA_COLORS.ramp,
    ...(opts.label ? { label: opts.label } : {}),
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** A wall spanning local Y (length) at position (x, y); thickness along local X. */
export function wallObstacle(
  id: string,
  x: number,
  y: number,
  length: number,
  height: number,
  thickness = 0.06,
  yaw = 0,
  opts: { color?: string; label?: string; friction?: number } = {},
): ArenaObstacle {
  return {
    id,
    kind: 'wall',
    position: [x, y, height / 2],
    size: [thickness, length, height],
    yaw,
    tilt: 0,
    friction: opts.friction ?? 0.6,
    color: opts.color ?? DEFAULT_ARENA_COLORS.wall,
    ...(opts.label ? { label: opts.label } : {}),
  };
}

export function boxObstacle(
  id: string,
  x: number,
  y: number,
  sx: number,
  sy: number,
  sz: number,
  opts: { yaw?: number; color?: string; label?: string; friction?: number } = {},
): ArenaObstacle {
  return {
    id,
    kind: 'box',
    position: [x, y, sz / 2],
    size: [sx, sy, sz],
    yaw: opts.yaw ?? 0,
    tilt: 0,
    friction: opts.friction ?? 0.6,
    color: opts.color ?? DEFAULT_ARENA_COLORS.box,
    ...(opts.label ? { label: opts.label } : {}),
  };
}

export function cylinderObstacle(
  id: string,
  x: number,
  y: number,
  diameter: number,
  height: number,
  opts: { color?: string; label?: string; friction?: number } = {},
): ArenaObstacle {
  return {
    id,
    kind: 'cylinder',
    position: [x, y, height / 2],
    size: [diameter, diameter, height],
    yaw: 0,
    tilt: 0,
    friction: opts.friction ?? 0.6,
    color: opts.color ?? DEFAULT_ARENA_COLORS.cylinder,
    ...(opts.label ? { label: opts.label } : {}),
  };
}

export function frictionPatch(
  id: string,
  preset: FrictionPresetName,
  x: number,
  y: number,
  sx: number,
  sy: number,
  yaw = 0,
): ArenaPatch {
  const p = FRICTION_PRESETS[preset];
  return {
    id,
    position: [x, y],
    size: [sx, sy],
    yaw,
    friction: p.friction,
    reflectance: p.reflectance,
    color: p.color,
    label: preset,
  };
}

export interface DefaultEnvironment {
  light: number;
  temperatureC: number;
  wind: { speedMps: number; dirDeg: number; gustiness: number };
  water: { enabled: boolean; levelM: number; rain: number; flowX: number; flowY: number };
  sun: {
    altitudeDeg: number;
    azimuthDeg: number;
    irradianceWm2: number;
    lux: number;
    light: number;
    isDay: boolean;
  };
}

/** Default physical environment (bright daylight, calm wind, dry ground, 24°C). */
export function defaultEnvironment(): DefaultEnvironment {
  return {
    light: 0.85,
    temperatureC: 24,
    wind: { speedMps: 0, dirDeg: 0, gustiness: 0.2 },
    water: { enabled: false, levelM: 0.12, rain: 0, flowX: 0, flowY: 0 },
    // Midday clear-sky snapshot so the sun disc, sky tint and sun readout are
    // present immediately; moving the Sun time control replaces it with the
    // suncalc-derived position for the observer's date/location.
    sun: {
      altitudeDeg: 50,
      azimuthDeg: 135,
      irradianceWm2: 720,
      lux: 86_000,
      light: 0.85,
      isDay: true,
    },
  };
}

/** Merge a partial/legacy arena environment with the default world so no field is ever undefined. */
export function normalizeEnvironment(env?: Partial<ArenaEnvironment> | null): ArenaEnvironment {
  const d = defaultEnvironment();
  const out: ArenaEnvironment = {
    ...d,
    ...(env ?? {}),
    wind: {
      speedMps: env?.wind?.speedMps ?? d.wind.speedMps,
      dirDeg: env?.wind?.dirDeg ?? d.wind.dirDeg,
      gustiness: env?.wind?.gustiness ?? d.wind.gustiness,
    },
    water: {
      enabled: env?.water?.enabled ?? d.water.enabled,
      levelM: env?.water?.levelM ?? d.water.levelM,
      rain: env?.water?.rain ?? d.water.rain,
      flowX: env?.water?.flowX ?? d.water.flowX,
      flowY: env?.water?.flowY ?? d.water.flowY,
    },
  };
  // Never let the static default sun mask a real solar clock or a manual light value.
  if (env?.sun) return out;
  if (env?.solar || (env?.light !== undefined && Math.abs(env.light - d.light) > 0.05)) {
    delete out.sun;
  }
  return out;
}

/** Default rover obstacle course: wall ahead, box, cylinder, ramp, carpet + gravel patches. */
export function defaultArena(): ArenaSpec {
  return {
    version: '0.1',
    gravity: [0, 0, -9.81],
    ground: { friction: FRICTION_PRESETS.tile.friction, reflectance: FRICTION_PRESETS.tile.reflectance, color: DEFAULT_ARENA_COLORS.ground },
    spawn: { x: 0, y: 0, yaw: 0 },
    obstacles: [
      wallObstacle('wall-ahead', 0.95, 0, 0.9, 0.32, 0.06, 0, { label: 'Wall' }),
      boxObstacle('box-right', 0.55, 0.42, 0.18, 0.18, 0.18, { label: 'Box' }),
      cylinderObstacle('cylinder-left', 0.38, -0.4, 0.14, 0.22, { label: 'Cylinder' }),
      rampObstacle('ramp', 1.35, -0.45, 0.5, 0.36, (12 * Math.PI) / 180, { label: 'Ramp 12°' }),
      wallObstacle('wall-far', 2.15, 0, 2.2, 0.35, 0.06, 0, { label: 'Far wall' }),
    ],
    patches: [
      frictionPatch('patch-carpet', 'carpet', 0.35, -0.45, 0.34, 0.34),
      frictionPatch('patch-gravel', 'gravel', 1.0, 0.5, 0.36, 0.3),
    ],
    environment: defaultEnvironment(),
  };
}

/** Arena with a dark line along +X for line-follower tasks (line starts at x=0.15, width 3 cm). */
export function lineArena(): ArenaSpec {
  const arena = defaultArena();
  arena.obstacles = arena.obstacles.filter((o) => o.id !== 'wall-ahead' && o.id !== 'box-right');
  arena.patches.push(frictionPatch('line-center', 'line', 1.15, 0, 2.0, 0.03));
  return arena;
}

/** Deterministic seeded RNG (mulberry32) for reproducible noise/domain randomization. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
