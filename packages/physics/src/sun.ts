import { getPosition, getTimes } from 'suncalc';
import { DAYLIGHT_LUX_PER_WM2, computeSolarCoupling } from './environment.js';

/**
 * Solar position + clear-sky irradiance model used by the simulation worker,
 * the UI time-of-day control, and the WebGPU/WebGL scene lighting.
 *
 * `suncalc` provides the astronomical sun altitude/azimuth (degrees, azimuth
 * north-based clockwise).  We then apply a standard clear-sky air-mass model
 * (Kasten-Young air mass + Meinel attenuation) to obtain horizontal
 * irradiance, daylight illuminance (lux), and a normalized `light` value
 * compatible with `ArenaEnvironment.light` and the premade LDR sketches.
 */

export const DEFAULT_LATITUDE_DEG = 12.9716;
export const DEFAULT_LONGITUDE_DEG = 77.5946;
export const DEFAULT_CLOUD_TRANSMISSION = 1;
export const NIGHT_AMBIENT_LIGHT = 0.02;
/** Horizontal illuminance at which `ArenaEnvironment.light` reaches 1.0. */
export const FULL_DAYLIGHT_LUX = 100_000;

export interface SolarClockInput {
  latitudeDeg?: number;
  longitudeDeg?: number;
  /** UTC instant (Date or ISO string). A date-only string may be combined with `timeOfDayH`. */
  date?: Date | string;
  /** Local clock time in hours (0..24), interpreted with `utcOffsetMin`. */
  timeOfDayH?: number;
  /** Minutes east of UTC (e.g. +330 for IST). Defaults to the host local offset. */
  utcOffsetMin?: number;
  /** Cloud/atmosphere transmission in [0, 1] where 1 = clear sky. */
  cloudTransmission?: number;
}

export interface SunState {
  /** Apparent solar altitude above the horizon in degrees (-90..90). */
  altitudeDeg: number;
  /** Solar azimuth in degrees, north-based clockwise (0 = N, 90 = E, 180 = S, 270 = W). */
  azimuthDeg: number;
  /** Horizontal clear-sky irradiance (GHI) in W/m² after cloud attenuation. */
  irradianceWm2: number;
  /** Direct normal irradiance (DNI) in W/m² before cloud attenuation. */
  directNormalIrradianceWm2: number;
  /** Horizontal daylight illuminance in lux. */
  lux: number;
  /** Normalized ambient light 0..1 (matches `ArenaEnvironment.light`). */
  light: number;
  /** LDR module resistance at the current illuminance (ohms). */
  ldrResistanceOhm: number;
  isDay: boolean;
  /** Local clock hour when the state was computed, if known. */
  timeOfDayH?: number;
  sunriseIso?: string;
  sunsetIso?: string;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Convert horizontal illuminance (lux) into normalized `ArenaEnvironment.light` (0..1). */
export function luxToAmbientLight(lux: number): number {
  const lx = Math.max(0, finiteOr(lux, 0));
  if (lx <= 0) return NIGHT_AMBIENT_LIGHT;
  return clamp(lx / FULL_DAYLIGHT_LUX, NIGHT_AMBIENT_LIGHT, 1);
}

function resolveClockDate(input: SolarClockInput): { date: Date; timeOfDayH?: number } {
  const rawDate = input.date;
  const now = new Date();
  const offsetMin = finiteOr(input.utcOffsetMin, -now.getTimezoneOffset());
  const rawTime = input.timeOfDayH;

  // Full UTC instant (Date or ISO timestamp) takes precedence.
  if (rawDate instanceof Date && Number.isFinite(rawDate.getTime())) {
    const localH = (((rawDate.getTime() + offsetMin * 60_000) / 3_600_000) % 24 + 24) % 24;
    return { date: rawDate, timeOfDayH: rawTime !== undefined ? clamp(rawTime, 0, 24) : localH };
  }
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const text = rawDate.trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (dateOnly) {
      const y = Number(dateOnly[1]);
      const m = Number(dateOnly[2]);
      const d = Number(dateOnly[3]);
      const h = clamp(finiteOr(rawTime, 12), 0, 24);
      const date = new Date(Date.UTC(y, m - 1, d) + h * 3_600_000 - offsetMin * 60_000);
      return { date, timeOfDayH: h };
    }
    const parsed = new Date(text);
    if (Number.isFinite(parsed.getTime())) {
      const localH = (((parsed.getTime() + offsetMin * 60_000) / 3_600_000) % 24 + 24) % 24;
      return { date: parsed, timeOfDayH: rawTime !== undefined ? clamp(rawTime, 0, 24) : localH };
    }
  }

  // Local clock time on today's calendar date.
  const h = clamp(finiteOr(rawTime, 12), 0, 24);
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + h * 3_600_000 - offsetMin * 60_000);
  return { date, timeOfDayH: h };
}

/** Compute sun altitude/azimuth, clear-sky irradiance, lux and normalized light. */
export function computeSunState(input: SolarClockInput = {}): SunState {
  const lat = clamp(finiteOr(input.latitudeDeg, DEFAULT_LATITUDE_DEG), -90, 90);
  const lon = clamp(finiteOr(input.longitudeDeg, DEFAULT_LONGITUDE_DEG), -180, 180);
  const cloud = clamp(finiteOr(input.cloudTransmission, DEFAULT_CLOUD_TRANSMISSION), 0, 1);
  const { date, timeOfDayH } = resolveClockDate(input);

  const pos = getPosition(date, lat, lon);
  const altitudeDeg = clamp(finiteOr(pos.altitude, -90), -90, 90);
  const azimuthDeg = ((finiteOr(pos.azimuth, 0) % 360) + 360) % 360;

  let dni = 0;
  let ghi = 0;
  let lux = 0;
  let light = NIGHT_AMBIENT_LIGHT;
  let ldrResistanceOhm = 10_000_000;
  const isDay = altitudeDeg > -0.833;

  if (altitudeDeg > 0 && cloud > 0) {
    const altRad = (altitudeDeg * Math.PI) / 180;
    const cosZ = Math.sin(altRad);
    // Kasten-Young (1989) relative optical air mass, valid for positive altitudes.
    const airMass = 1 / (cosZ + 0.50572 * Math.pow(altitudeDeg + 6.07995, -1.6364));
    // Meinel clear-sky direct normal irradiance attenuation.
    dni = 1361 * Math.pow(0.7, Math.pow(Math.max(1, airMass), 0.678));
    ghi = Math.max(0, dni * cosZ * cloud);
    lux = ghi * DAYLIGHT_LUX_PER_WM2;
    light = luxToAmbientLight(lux);
    const coupling = computeSolarCoupling({
      solarIrradianceWM2: ghi,
      cloudTransmission: 1,
      incidenceAngleDeg: 0,
    });
    ldrResistanceOhm = coupling.ldrResistanceOhm;
  } else if (altitudeDeg > 0) {
    // Sun is up but heavy overcast/cloud transmission is zero.
    light = NIGHT_AMBIENT_LIGHT;
  }

  let sunriseIso: string | undefined;
  let sunsetIso: string | undefined;
  try {
    const times = getTimes(date, lat, lon);
    if (times.sunrise && Number.isFinite(times.sunrise.getTime())) sunriseIso = times.sunrise.toISOString();
    if (times.sunset && Number.isFinite(times.sunset.getTime())) sunsetIso = times.sunset.toISOString();
  } catch {
    /* polar day/night or invalid clock — omit sun times */
  }

  return {
    altitudeDeg: Math.round(altitudeDeg * 100) / 100,
    azimuthDeg: Math.round(azimuthDeg * 100) / 100,
    irradianceWm2: Math.round(ghi * 10) / 10,
    directNormalIrradianceWm2: Math.round(dni * 10) / 10,
    lux: Math.round(lux),
    light: Math.round(light * 10000) / 10000,
    ldrResistanceOhm: Math.round(ldrResistanceOhm * 10) / 10,
    isDay,
    ...(timeOfDayH !== undefined ? { timeOfDayH: Math.round(timeOfDayH * 100) / 100 } : {}),
    ...(sunriseIso ? { sunriseIso } : {}),
    ...(sunsetIso ? { sunsetIso } : {}),
  };
}

/** Format a local clock hour (0..24) as HH:MM. */
export function formatSolarClock(hours: number): string {
  const h = ((finiteOr(hours, 12) % 24) + 24) % 24;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  const hh = mins >= 60 ? (whole + 1) % 24 : whole;
  const mm = mins >= 60 ? 0 : mins;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
