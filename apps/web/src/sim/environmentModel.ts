import type { ArenaEnvironment, BodyDef, Vec3 } from '@breadbox/digital-twin';
import type { SimEnvKey } from './protocol';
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

export type ScalarEnvKey = Exclude<SimEnvKey, 'rain' | 'waterLevel'>;

/** Scalar arena environment keys (rain/waterLevel live under environment.water). */
export const SCALAR_ENV_KEYS: readonly ScalarEnvKey[] = [
  'light',
  'temperatureC',
  'humidity',
  'pressureHpa',
  'distanceM',
  'gas',
  'smoke',
  'motion',
  'flame',
  'sound',
  'tilt',
  'vibration',
  'currentA',
  'voltageV',
  'co2Ppm',
  'pm25',
];

export interface EnvSensorLike {
  type?: string;
  params?: Record<string, unknown>;
}

const ENV_KEY_PATTERNS: Record<SimEnvKey, RegExp> = {
  light: /light|ldr|photo|lux|solar|sun|uv|bh1750|tsl2561|tsl2591|veml7700|veml6070|apds9960|as7262|as7341|guva-s12sd|si1145/,
  temperatureC: /temp|dht|lm35|ds18|bme|bmp|therm|mpu|ntc|sht|aht|am2320|htu21|si7021|mcp9808|mlx90614|max6675|max31865/,
  humidity: /humid|dht|bme280|bme680|sht|aht|am2320|htu21|si7021|shtc3/,
  pressureHpa: /press|bmp|bme|baro|ms5611|dps310|mpx5010|pressure_05mpa/,
  distanceM: /ultra|hc-?sr04|vl53|tof|dist|lidar|range|gp2y|tfmini|us100|jsn-?sr04t/,
  rain: /rain|yfs201|raingauge/,
  waterLevel: /water[_-]?level|float|soil|moisture|tds|turbidity|orp|(^|[^a-z0-9])ph([^a-z0-9]|$)|(^|[^a-z0-9])ec([^a-z0-9]|$)|(^|[^a-z0-9])water([^a-z0-9]|$)/,
  gas: /mq2|mq3|mq5|mq7|mq8|mq9|mq135|mics5524|mics6814|bme680|(^|[^a-z0-9])gas([^a-z0-9]|$)|(^|[^a-z0-9])smoke([^a-z0-9]|$)|(^|[^a-z0-9])air([^a-z0-9]|$)/,
  smoke: /smoke|mq2|mq135|mics5524|mics6814/,
  motion: /pir|rcwl0516|am312|ld2410|motion|presence|e18d80nk|lj12a3/,
  flame: /flame|ky-?026/,
  sound: /sound|max9814|max4466|inmp441|sph0645|mics5524/,
  tilt: /tilt|adxl335|adxl345|lis3dh|mpu9250|bno055|icm-?20948|bmi160|lsm6ds3/,
  vibration: /vibration|sw420|hb100/,
  currentA: /acs712|ina219|ina226|ina3221|sct-?013|pzem|current/,
  voltageV: /zmpt101b|voltage/,
  co2Ppm: /scd30|scd40|scd41|mhz19b|ze08ch2o|sgp30|sgp40|sgp41|ccs811|co2|cm1106|senseairs8/,
  pm25: /pms5003|pms7003|sds011|sps30|pm25|senseairs8/,
};

/** More specific sensor families are resolved before broad multi-sensor fallbacks. */
const ENV_KEY_PRIORITY: readonly SimEnvKey[] = [
  'gas',
  'smoke',
  'motion',
  'flame',
  'sound',
  'tilt',
  'vibration',
  'currentA',
  'voltageV',
  'co2Ppm',
  'pm25',
  'light',
  'rain',
  'waterLevel',
  'distanceM',
  'pressureHpa',
  'humidity',
  'temperatureC',
];

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function hasToken(name: string, token: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${token}([^a-z0-9]|$)`).test(name);
}

/** Clamp a physical environment value to the valid range for its key. */
export function envKeyClamp(key: SimEnvKey, raw: number): number {
  const v = Number.isFinite(raw) ? raw : 0;
  switch (key) {
    case 'light':
    case 'rain':
    case 'gas':
    case 'smoke':
    case 'motion':
    case 'flame':
    case 'sound':
    case 'tilt':
    case 'vibration':
      return clamp(v, 0, 1);
    case 'humidity':
      return clamp(v, 0, 100);
    case 'temperatureC':
      return clamp(v, -40, 85);
    case 'waterLevel':
      return clamp(v, 0, 5);
    case 'pressureHpa':
      return clamp(v, 300, 1100);
    case 'distanceM':
      return clamp(v, 0, 10);
    case 'currentA':
      return clamp(v, 0, 30);
    case 'voltageV':
      return clamp(v, 0, 24);
    case 'co2Ppm':
      return clamp(v, 400, 5000);
    case 'pm25':
      return clamp(v, 0, 500);
  }
}

/** Normalize a physical env value to the 0..1 range used by the MCU device bridge. */
export function normalizeEnvKeyForMcu(key: SimEnvKey, value: number): number {
  switch (key) {
    case 'temperatureC':
      return clamp((value + 10) / 60, 0, 1);
    case 'humidity':
      return clamp(value / 100, 0, 1);
    case 'pressureHpa':
      return clamp((value - 300) / 800, 0, 1);
    case 'distanceM':
      return clamp(value / 4, 0, 1);
    case 'waterLevel':
      return clamp(value / 0.5, 0, 1);
    case 'currentA':
      return clamp(value / 10, 0, 1);
    case 'voltageV':
      return clamp(value / 24, 0, 1);
    case 'co2Ppm':
      return clamp((value - 400) / 4600, 0, 1);
    case 'pm25':
      return clamp(value / 500, 0, 1);
    default:
      return clamp(value, 0, 1);
  }
}

/** Return true when a sensor (name or manifest sensor row) belongs to an env key. */
export function sensorMatchesEnvKey(sensor: EnvSensorLike | string, key: SimEnvKey): boolean {
  if (typeof sensor === 'string') return ENV_KEY_PATTERNS[key].test(sensor.toLowerCase());
  if (key === 'distanceM' && sensor.type === 'ultrasonic') return true;
  const name = String(sensor.params?.sensor ?? '').toLowerCase();
  return ENV_KEY_PATTERNS[key].test(name);
}

/** Ordered env keys that can drive a sensor name (specific families first). */
export function envKeysForSensor(sensorName: string): SimEnvKey[] {
  const name = sensorName.toLowerCase();
  return ENV_KEY_PRIORITY.filter((key) => ENV_KEY_PATTERNS[key].test(name));
}

/** Write one env key into an arena environment snapshot, preserving the rest of the world. */
export function applyEnvKeyToEnvironment(env: ArenaEnvironment, key: SimEnvKey, value: number): ArenaEnvironment {
  const next: ArenaEnvironment = { ...env };
  switch (key) {
    case 'light':
      next.light = value;
      delete next.solar;
      delete next.sun;
      break;
    case 'temperatureC':
      next.temperatureC = value;
      break;
    case 'humidity':
      next.humidity = value;
      break;
    case 'pressureHpa':
      next.pressureHpa = value;
      break;
    case 'distanceM':
      next.distanceM = value;
      break;
    case 'rain':
      next.water = {
        enabled: next.water?.enabled ?? false,
        levelM: next.water?.levelM ?? 0.12,
        rain: value,
        flowX: next.water?.flowX ?? 0,
        flowY: next.water?.flowY ?? 0,
      };
      break;
    case 'waterLevel':
      next.water = {
        enabled: value > 0 ? true : (next.water?.enabled ?? false),
        levelM: value,
        rain: next.water?.rain ?? 0,
        flowX: next.water?.flowX ?? 0,
        flowY: next.water?.flowY ?? 0,
      };
      break;
    case 'gas':
      next.gas = value;
      break;
    case 'smoke':
      next.smoke = value;
      break;
    case 'motion':
      next.motion = value;
      break;
    case 'flame':
      next.flame = value;
      break;
    case 'sound':
      next.sound = value;
      break;
    case 'tilt':
      next.tilt = value;
      break;
    case 'vibration':
      next.vibration = value;
      break;
    case 'currentA':
      next.currentA = value;
      break;
    case 'voltageV':
      next.voltageV = value;
      break;
    case 'co2Ppm':
      next.co2Ppm = value;
      break;
    case 'pm25':
      next.pm25 = value;
      break;
  }
  return next;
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
  const humidity = env?.humidity ?? extra.humidity;
  return {
    ambientTempC: env?.temperatureC ?? 24,
    altitudeM: 0,
    relativeHumidity: humidity !== undefined ? clamp(humidity / 100, 0, 1) : 0.45,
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

function resolveEnvKeyValue(
  env: ArenaEnvironment | undefined,
  key: ScalarEnvKey,
  extra: EnvExtra,
): number | undefined {
  switch (key) {
    case 'light': {
      if (env?.light !== undefined) return clamp(env.light, 0, 1);
      if (env?.sun?.lux !== undefined) return clamp(env.sun.lux / 100_000, 0, 1);
      return undefined;
    }
    case 'temperatureC':
      return env?.temperatureC !== undefined ? clamp((env.temperatureC + 10) / 60, 0, 1) : undefined;
    case 'humidity': {
      const h = env?.humidity ?? extra.humidity;
      return h !== undefined ? clamp(h / 100, 0, 1) : undefined;
    }
    case 'pressureHpa': {
      const p = env?.pressureHpa ?? extra.pressureHpa;
      return p !== undefined ? clamp((p - 300) / 800, 0, 1) : undefined;
    }
    case 'distanceM': {
      const d = env?.distanceM ?? extra.distanceM;
      return d !== undefined ? clamp(d / 4, 0, 1) : undefined;
    }
    default: {
      const raw = env?.[key];
      return raw !== undefined ? normalizeEnvKeyForMcu(key, raw) : undefined;
    }
  }
}

function resolveRainSensor(env: ArenaEnvironment | undefined, sensorName: string): number | undefined {
  const water = env?.water;
  if (!water) return undefined;
  const rain = water.rain;
  // YF-S201 is an inline flow meter: couple it to water current as well as rainfall.
  const flow = /yfs201/.test(sensorName)
    ? clamp(Math.hypot(water.flowX ?? 0, water.flowY ?? 0) / 5, 0, 1)
    : 0;
  if (rain !== undefined || flow > 0) return clamp(Math.max(rain ?? 0, flow), 0, 1);
  return undefined;
}

function resolveWaterLevelSensor(
  env: ArenaEnvironment | undefined,
  sensorName: string,
  extra: EnvExtra,
  rootZ: number,
): number | undefined {
  const water = env?.water;
  const rain = water?.rain ?? 0;
  const levelM = water?.levelM ?? 0;
  if (/soil|moisture/.test(sensorName)) {
    if (water?.enabled || rain > 0) return clamp(Math.max(levelM, rain), 0, 1);
    // Water ingress from the physics model only applies once the body is actually wet.
    if (extra.moistureLevel !== undefined && extra.moistureLevel > 0) return clamp(extra.moistureLevel, 0, 1);
    return undefined;
  }
  const quality = /tds|turbidity|orp/.test(sensorName) || hasToken(sensorName, 'ph') || hasToken(sensorName, 'ec');
  if (quality) {
    if (water?.enabled) return clamp(Math.max(levelM, rain), 0, 1);
    if (rain > 0) return clamp(rain, 0, 1);
    return undefined;
  }
  // water_level, float, flood, submerge, liquid: use immersion depth relative to the root.
  if (water?.enabled) return clamp((levelM - rootZ) / 0.15, 0, 1);
  return undefined;
}

/**
 * Resolve the normalized analog environment reading for a generic sensor.
 * Supports light/LDR, temperature, humidity, pressure, distance, rain/water,
 * gas/smoke, motion, flame, sound, tilt, vibration, current, voltage, CO2 and PM2.5.
 * Returns undefined when the sensor has no environment coupling.
 */
export function resolveAnalogEnvSensor(
  env: ArenaEnvironment | undefined,
  sensorName: string,
  extra: EnvExtra = {},
  rootZ = 0,
): number | undefined {
  const name = sensorName.toLowerCase();
  for (const key of envKeysForSensor(name)) {
    let value: number | undefined;
    if (key === 'waterLevel') value = resolveWaterLevelSensor(env, name, extra, rootZ);
    else if (key === 'rain') value = resolveRainSensor(env, name);
    else value = resolveEnvKeyValue(env, key, extra);
    if (value !== undefined) return clamp(value, 0, 1);
  }
  return undefined;
}

/** Modules whose digital output goes LOW when the event is active. */
export function isActiveLowDigitalEnvSensor(sensorName: string): boolean {
  return /ir_obstacle|hall|ir_line|flame|ky-?026|reed|float/.test(sensorName.toLowerCase());
}

/** Convert a normalized environment event into a digital pin level (0/1). */
export function resolveDigitalEnvSensor(
  env: ArenaEnvironment | undefined,
  sensorName: string,
  extra: EnvExtra = {},
  rootZ = 0,
): 0 | 1 | undefined {
  const normalized = resolveAnalogEnvSensor(env, sensorName, extra, rootZ);
  if (normalized === undefined) return undefined;
  const active = normalized >= 0.5;
  if (isActiveLowDigitalEnvSensor(sensorName)) return active ? 0 : 1;
  return active ? 1 : 0;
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
