import { describe, expect, it } from 'vitest';
import { computeSolarCoupling } from './environment.js';
import { computeSunState, formatSolarClock, luxToAmbientLight, NIGHT_AMBIENT_LIGHT } from './sun.js';

const BLR = { latitudeDeg: 12.9716, longitudeDeg: 77.5946, utcOffsetMin: 330, date: '2026-06-21' };

describe('solar position + irradiance model (suncalc)', () => {
  it('midday in Bengaluru produces high sun, strong irradiance, and full daylight', () => {
    const noon = computeSunState({ ...BLR, timeOfDayH: 12 });
    expect(noon.altitudeDeg).toBeGreaterThan(65);
    expect(noon.altitudeDeg).toBeLessThanOrEqual(90);
    expect(noon.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(noon.azimuthDeg).toBeLessThan(360);
    expect(noon.irradianceWm2).toBeGreaterThan(700);
    expect(noon.lux).toBeGreaterThan(80_000);
    expect(noon.light).toBeGreaterThan(0.8);
    expect(noon.isDay).toBe(true);
    expect(noon.ldrResistanceOhm).toBeGreaterThan(0);
    expect(noon.timeOfDayH).toBe(12);
  });

  it('midnight has the sun below the horizon and near-zero ambient light', () => {
    const midnight = computeSunState({ ...BLR, timeOfDayH: 0 });
    expect(midnight.altitudeDeg).toBeLessThan(0);
    expect(midnight.irradianceWm2).toBe(0);
    expect(midnight.lux).toBe(0);
    expect(midnight.light).toBeCloseTo(NIGHT_AMBIENT_LIGHT, 5);
    expect(midnight.isDay).toBe(false);
  });

  it('sun altitude and irradiance peak at noon and fall off in morning/evening', () => {
    const morning = computeSunState({ ...BLR, timeOfDayH: 9 });
    const noon = computeSunState({ ...BLR, timeOfDayH: 12 });
    const evening = computeSunState({ ...BLR, timeOfDayH: 16 });
    expect(morning.altitudeDeg).toBeGreaterThan(10);
    expect(noon.altitudeDeg).toBeGreaterThan(morning.altitudeDeg);
    expect(noon.altitudeDeg).toBeGreaterThan(evening.altitudeDeg);
    expect(noon.irradianceWm2).toBeGreaterThan(morning.irradianceWm2);
    expect(noon.irradianceWm2).toBeGreaterThan(evening.irradianceWm2);
    expect(evening.altitudeDeg).toBeLessThan(45);
  });

  it('cloud cover attenuates irradiance, lux and normalized light', () => {
    const clear = computeSunState({ ...BLR, timeOfDayH: 12, cloudTransmission: 1 });
    const overcast = computeSunState({ ...BLR, timeOfDayH: 12, cloudTransmission: 0.35 });
    expect(overcast.altitudeDeg).toBeCloseTo(clear.altitudeDeg, 2);
    expect(overcast.irradianceWm2).toBeLessThan(clear.irradianceWm2 * 0.5);
    expect(overcast.lux).toBeLessThan(clear.lux * 0.5);
    expect(overcast.light).toBeLessThan(clear.light);
  });

  it('explicit UTC instants override the local clock and retain azimuth/altitude bounds', () => {
    const dawnUtc = computeSunState({ ...BLR, date: '2026-06-21T00:30:00Z' });
    const noonUtc = computeSunState({ ...BLR, date: '2026-06-21T06:30:00Z' });
    expect(noonUtc.altitudeDeg).toBeGreaterThan(dawnUtc.altitudeDeg);
    expect(noonUtc.timeOfDayH).toBeCloseTo(12, 0);
    expect(dawnUtc.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(dawnUtc.azimuthDeg).toBeLessThan(360);
  });

  it('couples solar irradiance to LDR resistance monotonically (brighter → lower resistance)', () => {
    const dim = computeSolarCoupling({ solarIrradianceWM2: 50, cloudTransmission: 1, incidenceAngleDeg: 0 });
    const bright = computeSolarCoupling({ solarIrradianceWM2: 900, cloudTransmission: 1, incidenceAngleDeg: 0 });
    expect(bright.lux).toBeGreaterThan(dim.lux);
    expect(bright.ldrResistanceOhm).toBeLessThanOrEqual(dim.ldrResistanceOhm);
  });

  it('normalizes lux to ambient light with a night floor and formats clock hours', () => {
    expect(luxToAmbientLight(0)).toBeCloseTo(NIGHT_AMBIENT_LIGHT, 5);
    expect(luxToAmbientLight(100_000)).toBe(1);
    expect(luxToAmbientLight(25_000)).toBeCloseTo(0.25, 5);
    expect(luxToAmbientLight(250_000)).toBe(1);
    expect(formatSolarClock(0)).toBe('00:00');
    expect(formatSolarClock(6.5)).toBe('06:30');
    expect(formatSolarClock(18.25)).toBe('18:15');
    expect(formatSolarClock(23.99)).toBe('23:59');
    expect(formatSolarClock(23.999)).toBe('00:00');
  });
});
