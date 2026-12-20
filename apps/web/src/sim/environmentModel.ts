import type { ArenaEnvironment, BodyDef, Vec3 } from '@breadbox/digital-twin';
import {
  DAYLIGHT_LUX_PER_WM2,
  computeWaterState,
  computeWindDrag,
  type EnvironmentInput,
  type WaterStateResult,
} from '@breadbox/physics/environment';

export interface EnvExtra {
  humidity?: number;
  pressureHpa?: number;
  distanceM?: number;
  moistureLevel?: number;
}

export interface BodyPhysicalDims {
  massKg: number;
  volumeM3: number;
  areaM2: number;
  minLocalZ: number;
  maxLocalZ: number;
  heightM: number;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Resolve a legacy/partial arena environment to the current world values. */
export function resolveAmbientLight(env: ArenaEnvironment | undefined): number {
  if (env?.light !== undefined) return clamp(env.light, 0, 1);
  if (env?.sun?.lux !== undefined) return clamp(env.sun.lux / 100_000, 0, 1);
  return 0.85;
}

/** Build the physics-model input from the arena environment (gusts applied deterministically). */
export function buildEnvironmentInput(
  env: ArenaEnvironment | undefined,
  extra: EnvExtra = {},
  simTime = 0,
  dtS = 0,
): EnvironmentInput {
  const light = resolveAmbientLight(env);
  const lux = env?.sun?.lux !== undefined ? Math.max(0, env.sun.lux) : light * 100_000;
  const irradiance = env?.sun?.irradianceWm2 !== undefined ? Math.max(0, env.sun.irradianceWm2) : lux / DAYLIGHT_LUX_PER_WM2;
  const wind = env?.wind;
  const dirRad = ((wind?.dirDeg ?? 0) * Math.PI) / 180;
  const gust = 1 + (wind?.gustiness ?? 0) * (0.55 * Math.sin(simTime * 2.1) + 0.35 * Math.sin(simTime * 5.7 + 1.3));
  const windSpeed = Math.max(0, (wind?.speedMps ?? 0) * gust);
  const water = env?.water;
  return {
    ambientTempC: env?.temperatureC ?? 24,
    altitudeM: 0,
    relativeHumidity: extra.humidity !== undefined ? clamp(extra.humidity / 100, 0, 1) : 0.45,
    windVelocityMS: {
      x: windSpeed * Math.cos(dirRad),
      y: windSpeed * Math.sin(dirRad),
      z: 0,
    },
    solarIrradianceWM2: irradiance,
    lux,
    incidenceAngleDeg: 0,
    cloudTransmission: env?.solar?.cloudTransmission ?? 1,
    waterLevelM: water?.enabled ? water.levelM : -100,
    waterDensityKgM3: 998,
    splashIntensity: water?.rain ?? 0,
    moistureLevel: extra.moistureLevel ?? 0,
    dtS,
  };
}

/**
 * Resolve the normalized analog environment reading for a generic sensor
 * (LDR/light, rain, water level, temperature, humidity, pressure, distance).
 * Returns undefined when the sensor has no environment coupling.
 */
export function resolveAnalogEnvSensor(
  env: ArenaEnvironment | undefined,
  sensorName: string,
  extra: EnvExtra = {},
  rootZ = 0,
): number | undefined {
  const name = sensorName.toLowerCase();
  if (/light|ldr|photo|lux|solar|sun|uv|bh1750/.test(name)) {
    if (env?.light !== undefined) return clamp(env.light, 0, 1);
    if (env?.sun?.lux !== undefined) return clamp(env.sun.lux / 100_000, 0, 1);
  }
  if (/humid|dht|bme280/.test(name) && extra.humidity !== undefined) {
    return clamp(extra.humidity / 100, 0, 1);
  }
  if (/press|bmp|bme|baro/.test(name) && extra.pressureHpa !== undefined) {
    return clamp((extra.pressureHpa - 300) / 800, 0, 1);
  }
  if (/dist|tof|vl53|ultra|range/.test(name) && extra.distanceM !== undefined) {
    return clamp(extra.distanceM / 4, 0, 1);
  }
  if (env?.water?.rain !== undefined && env.water.rain > 0 && /rain|water|moisture|soil|flood|humid|wet/.test(name)) {
    return Math.min(1, env.water.rain);
  }
  if (env?.water?.enabled && /water|flood|level|submerg|liquid/.test(name)) {
    return clamp((env.water.levelM - rootZ) / 0.15, 0, 1);
  }
  if (env?.temperatureC !== undefined && /temp|dht|lm35|ds18|bme|bmp|therm/.test(name)) {
    return clamp((env.temperatureC + 10) / 60, 0, 1);
  }
  return undefined;
}

/** Approximate mass, volume, frontal area and local Z extents of a physics body. */
export function bodyPhysicalDims(body: BodyDef, fallbackMassKg = 0.05): BodyPhysicalDims {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let volumeM3 = 0;
  let geomMassKg = 0;

  for (const g of body.geoms ?? []) {
    const size = g.size ?? [0.01, 0.01, 0.01];
    let hx = size[0];
    let hy = size[1];
    let hz = size[2];
    let vol = 0;
    if (g.type === 'box') {
      vol = 8 * hx * hy * hz;
    } else if (g.type === 'cylinder') {
      const r = Math.max(0, size[0]);
      const hh = Math.max(0, size[1]);
      hx = r;
      hy = r;
      hz = Math.max(r, hh);
      vol = Math.PI * r * r * 2 * hh;
    } else if (g.type === 'sphere') {
      const r = Math.max(0, size[0]);
      hx = hy = hz = r;
      vol = (4 / 3) * Math.PI * r * r * r;
    } else if (g.type === 'capsule') {
      const r = Math.max(0, size[0]);
      let halfLen = Math.max(0, size[1]);
      if (Array.isArray(g.fromto) && g.fromto.length === 6) {
        const x1 = g.fromto[0];
        const y1 = g.fromto[1];
        const z1 = g.fromto[2];
        const x2 = g.fromto[3];
        const y2 = g.fromto[4];
        const z2 = g.fromto[5];
        halfLen = Math.hypot(x2 - x1, y2 - y1, z2 - z1) / 2;
        hx = Math.abs(x2 - x1) / 2 + r;
        hy = Math.abs(y2 - y1) / 2 + r;
        hz = Math.abs(z2 - z1) / 2 + r;
      } else {
        hx = hy = hz = r + halfLen;
      }
      vol = Math.PI * r * r * (2 * halfLen) + (4 / 3) * Math.PI * r * r * r;
    } else {
      vol = 8 * Math.abs(hx) * Math.abs(hy) * Math.abs(hz);
    }
    let cx = g.pos?.[0] ?? 0;
    let cy = g.pos?.[1] ?? 0;
    let cz = g.pos?.[2] ?? 0;
    if (g.type === 'capsule' && Array.isArray(g.fromto) && g.fromto.length === 6) {
      // MuJoCo `fromto` endpoints are in the body frame (pos/quat are ignored).
      cx = (g.fromto[0] + g.fromto[3]) / 2;
      cy = (g.fromto[1] + g.fromto[4]) / 2;
      cz = (g.fromto[2] + g.fromto[5]) / 2;
    }
    minX = Math.min(minX, cx - Math.abs(hx));
    maxX = Math.max(maxX, cx + Math.abs(hx));
    minY = Math.min(minY, cy - Math.abs(hy));
    maxY = Math.max(maxY, cy + Math.abs(hy));
    minZ = Math.min(minZ, cz - Math.abs(hz));
    maxZ = Math.max(maxZ, cz + Math.abs(hz));
    volumeM3 += Math.max(0, vol);
    geomMassKg += Math.max(0, num(g.massKg, 0));
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) {
    const fallbackHeight = 0.04;
    return {
      massKg: Math.max(0.001, body.massKg || fallbackMassKg),
      volumeM3: Math.max(1e-5, (body.massKg || fallbackMassKg) / 500),
      areaM2: 0.01,
      minLocalZ: -fallbackHeight / 2,
      maxLocalZ: fallbackHeight / 2,
      heightM: fallbackHeight,
    };
  }

  const massKg = Math.max(0.001, body.massKg || geomMassKg || fallbackMassKg);
  const bx = Math.max(0.002, maxX - minX);
  const by = Math.max(0.002, maxY - minY);
  const bz = Math.max(0.002, maxZ - minZ);
  const volume = volumeM3 > 1e-9 ? volumeM3 : Math.max(1e-6, massKg / 500);
  // Frontal area for horizontal airflow (use the larger of the X/Z and Y/Z silhouettes).
  const areaM2 = Math.max(0.0008, Math.max(bx * bz, by * bz));
  return {
    massKg,
    volumeM3: volume,
    areaM2,
    minLocalZ: minZ,
    maxLocalZ: maxZ,
    heightM: bz,
  };
}

/** Quadratic aerodynamic drag force on a body (N, world frame). */
export function windDragForBody(envInput: EnvironmentInput, velocity: Vec3, areaM2: number, dragCoeff = 1.1): Vec3 {
  const res = computeWindDrag(envInput, {
    velocityMS: { x: velocity[0], y: velocity[1], z: velocity[2] },
    dragCoeff,
    areaM2,
  });
  return [res.dragForceN.x, res.dragForceN.y, res.dragForceN.z];
}

export interface WaterBodyForceResult {
  force: Vec3;
  waterState: WaterStateResult;
}

/** Archimedes buoyancy + quadratic water drag/current force for one submerged body. */
export function waterForceForBody(
  env: ArenaEnvironment | undefined,
  envInput: EnvironmentInput,
  dims: BodyPhysicalDims,
  bottomZ: number,
  velocity: Vec3,
  waterDensityKgM3 = 998,
): WaterBodyForceResult {
  const water = env?.water;
  if (!water?.enabled) {
    const dry = computeWaterState({ ...envInput, waterLevelM: -100 }, {
      bottomZM: bottomZ,
      heightM: dims.heightM,
      volumeM3: dims.volumeM3,
      massKg: dims.massKg,
      sealFactor: 0.3,
    });
    return { force: [0, 0, 0], waterState: dry };
  }
  const waterState = computeWaterState(envInput, {
    bottomZM: bottomZ,
    heightM: dims.heightM,
    volumeM3: dims.volumeM3,
    massKg: dims.massKg,
    sealFactor: 0.3,
  });
  if (waterState.submergedFraction <= 0.001) {
    return { force: [0, 0, 0], waterState };
  }
  const relX = (water.flowX ?? 0) - velocity[0];
  const relY = (water.flowY ?? 0) - velocity[1];
  const relZ = -velocity[2];
  const relSpeed = Math.hypot(relX, relY, relZ);
  const dragK = 0.5 * waterDensityKgM3 * 1.0 * dims.areaM2 * relSpeed * waterState.submergedFraction;
  return {
    force: [
      dragK * relX,
      dragK * relY,
      waterState.buoyancyForceN + dragK * relZ * 1.2,
    ],
    waterState,
  };
}
