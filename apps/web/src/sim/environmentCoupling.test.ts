import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { compileDigitalTwin, normalizeEnvironment } from '@breadbox/digital-twin';
import { AvrSimulator, compileFirmware } from '@breadbox/sim';
import {
  bodyPhysicalDims,
  buildEnvironmentInput,
  envKeysForSensor,
  resolveAnalogEnvSensor,
  resolveDigitalEnvSensor,
  sensorMatchesEnvKey,
  waterForceForBody,
  windDragForBody,
} from './environmentModel';
import { SimEngineClient } from './SimEngineClient';

describe('virtual environment sensor + physics helpers', () => {
  it('normalizeEnvironment keeps the default sun only when no manual light/solar overrides it', () => {
    expect(normalizeEnvironment(undefined).sun?.altitudeDeg).toBe(50);
    expect(normalizeEnvironment({ light: 0.45 }).sun).toBeUndefined();
    expect(normalizeEnvironment({ solar: { timeOfDayH: 6 } }).sun).toBeUndefined();
    const explicit = normalizeEnvironment({
      sun: { altitudeDeg: 10, azimuthDeg: 90, irradianceWm2: 100, lux: 12_000 },
    });
    expect(explicit.sun?.altitudeDeg).toBe(10);
  });

  it('LDR/light sensor follows ArenaEnvironment.light and falls back to sun lux', () => {
    expect(resolveAnalogEnvSensor({ light: 0.92 }, 'ldr')).toBeCloseTo(0.92, 5);
    expect(resolveAnalogEnvSensor({ light: 0.08 }, 'ldr')).toBeCloseTo(0.08, 5);
    expect(resolveAnalogEnvSensor({ sun: { altitudeDeg: 45, azimuthDeg: 120, irradianceWm2: 800, lux: 50_000 } }, 'ldr')).toBeCloseTo(0.5, 5);
    expect(resolveAnalogEnvSensor({ light: 0.7, water: { enabled: true, levelM: 0.3, rain: 0.5, flowX: 0, flowY: 0 } }, 'rain')).toBe(0.5);
    expect(resolveAnalogEnvSensor({ light: 0.7, temperatureC: 30 }, 'lm35')).toBeCloseTo((30 + 10) / 60, 5);
  });

  it('normalizeEnvironment preserves gas, motion, power and air-quality fields', () => {
    const env = normalizeEnvironment({
      gas: 0.7,
      smoke: 0.4,
      motion: 0.9,
      flame: 0.6,
      sound: 0.3,
      tilt: 0.2,
      vibration: 0.5,
      currentA: 12,
      voltageV: 18,
      co2Ppm: 2700,
      pm25: 125,
      humidity: 60,
      pressureHpa: 1008,
      distanceM: 1.5,
    });
    expect(env.gas).toBe(0.7);
    expect(env.smoke).toBe(0.4);
    expect(env.motion).toBe(0.9);
    expect(env.flame).toBe(0.6);
    expect(env.sound).toBe(0.3);
    expect(env.tilt).toBe(0.2);
    expect(env.vibration).toBe(0.5);
    expect(env.currentA).toBe(12);
    expect(env.voltageV).toBe(18);
    expect(env.co2Ppm).toBe(2700);
    expect(env.pm25).toBe(125);
    expect(env.humidity).toBe(60);
    expect(env.pressureHpa).toBe(1008);
    expect(env.distanceM).toBe(1.5);
  });

  it('MQ135 gas sensor reading changes when env.gas changes', () => {
    expect(resolveAnalogEnvSensor({ gas: 0.12 }, 'mq135')).toBeCloseTo(0.12, 5);
    expect(resolveAnalogEnvSensor({ gas: 0.86 }, 'mq135')).toBeCloseTo(0.86, 5);
    expect(resolveAnalogEnvSensor({ gas: 0.55 }, 'mq2')).toBeCloseTo(0.55, 5);
    expect(resolveAnalogEnvSensor({ smoke: 0.63 }, 'mq2')).toBeCloseTo(0.63, 5);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'mq135' } }, 'gas')).toBe(true);
    expect(envKeysForSensor('mq135')).toContain('gas');
  });

  it('PIR motion and other digital sensors resolve to boolean thresholds', () => {
    expect(resolveAnalogEnvSensor({ motion: 0.8 }, 'pir')).toBeCloseTo(0.8, 5);
    expect(resolveDigitalEnvSensor({ motion: 0.8 }, 'pir')).toBe(1);
    expect(resolveDigitalEnvSensor({ motion: 0.2 }, 'pir')).toBe(0);
    expect(resolveDigitalEnvSensor({ flame: 0.9 }, 'flame')).toBe(0);
    expect(resolveDigitalEnvSensor({ tilt: 0.9 }, 'tilt')).toBe(1);
    expect(sensorMatchesEnvKey({ type: 'digital_env', params: { sensor: 'pir' } }, 'motion')).toBe(true);
  });

  it('ACS712 current and ZMPT101B voltage scale from physical units into 0..1', () => {
    expect(resolveAnalogEnvSensor({ currentA: 5 }, 'acs712')).toBeCloseTo(0.5, 5);
    expect(resolveAnalogEnvSensor({ currentA: 12 }, 'ina219')).toBe(1);
    expect(resolveAnalogEnvSensor({ currentA: 30 }, 'sct-013-030')).toBe(1);
    expect(resolveAnalogEnvSensor({ voltageV: 12 }, 'zmpt101b')).toBeCloseTo(0.5, 5);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'acs712' } }, 'currentA')).toBe(true);
  });

  it('SCD30/MH-Z19 CO2 and PMS/SDS PM2.5 sensors use their physical ranges', () => {
    expect(resolveAnalogEnvSensor({ co2Ppm: 2700 }, 'scd30')).toBeCloseTo(0.5, 5);
    expect(resolveAnalogEnvSensor({ co2Ppm: 400 }, 'mhz19b')).toBe(0);
    expect(resolveAnalogEnvSensor({ co2Ppm: 5000 }, 'ccs811')).toBe(1);
    expect(resolveAnalogEnvSensor({ pm25: 250 }, 'pms5003')).toBeCloseTo(0.5, 5);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'scd30' } }, 'co2Ppm')).toBe(true);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'pms5003' } }, 'pm25')).toBe(true);
  });

  it('sound, tilt, vibration, smoke and water-quality families map to the right keys', () => {
    expect(resolveAnalogEnvSensor({ sound: 0.7 }, 'max9814')).toBeCloseTo(0.7, 5);
    expect(resolveAnalogEnvSensor({ tilt: 0.4 }, 'adxl345')).toBeCloseTo(0.4, 5);
    expect(resolveAnalogEnvSensor({ vibration: 0.6 }, 'sw420')).toBeCloseTo(0.6, 5);
    const wet = { water: { enabled: true, levelM: 0.6, rain: 0, flowX: 0, flowY: 0 } };
    expect(resolveAnalogEnvSensor(wet, 'soil_capacitive')).toBeCloseTo(0.6, 5);
    expect(resolveAnalogEnvSensor(wet, 'water_level')).toBeCloseTo(1, 5);
    expect(resolveAnalogEnvSensor(wet, 'tds')).toBeCloseTo(0.6, 5);
    expect(resolveAnalogEnvSensor({ water: { enabled: true, levelM: 0.3, rain: 0.5, flowX: 0, flowY: 0 } }, 'rain')).toBe(0.5);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'ph' } }, 'waterLevel')).toBe(true);
    expect(sensorMatchesEnvKey({ type: 'analog_env', params: { sensor: 'photo' } }, 'waterLevel')).toBe(false);
  });

  it('builds wind, solar and water inputs from the arena environment', () => {
    const env = {
      light: 0.8,
      temperatureC: 25,
      wind: { speedMps: 6, dirDeg: 90, gustiness: 0 },
      water: { enabled: true, levelM: 0.2, rain: 0.4, flowX: 0.3, flowY: 0 },
    };
    const input = buildEnvironmentInput(env, { humidity: 60 }, 0, 1 / 240);
    expect(input.windVelocityMS?.x).toBeCloseTo(0, 5);
    expect(input.windVelocityMS?.y).toBeCloseTo(6, 5);
    expect(input.lux).toBeGreaterThan(70_000);
    expect(input.waterLevelM).toBeCloseTo(0.2, 5);
    expect(input.splashIntensity).toBeCloseTo(0.4, 5);
    expect(input.relativeHumidity).toBeCloseTo(0.6, 5);
  });

  it('computes per-body dimensions, wind drag and positive buoyancy underwater', () => {
    const dims = bodyPhysicalDims(
      {
        id: 'chassis',
        parent: null,
        pos: [0, 0, 0],
        quat: [1, 0, 0, 0],
        massKg: 0.3,
        geoms: [
          {
            name: 'box',
            type: 'box',
            pos: [0, 0, 0],
            quat: [1, 0, 0, 0],
            size: [0.05, 0.04, 0.015],
            role: 'chassis',
          },
        ],
        sites: [],
      },
      0.3,
    );
    expect(dims.massKg).toBeCloseTo(0.3, 5);
    expect(dims.volumeM3).toBeCloseTo(0.00024, 6);
    expect(dims.areaM2).toBeGreaterThan(0.001);
    expect(dims.heightM).toBeCloseTo(0.03, 5);

    const env = {
      light: 0.8,
      temperatureC: 24,
      wind: { speedMps: 8, dirDeg: 0, gustiness: 0 },
      water: { enabled: true, levelM: 0.15, rain: 0, flowX: 0, flowY: 0 },
    };
    const input = buildEnvironmentInput(env, {}, 0, 1 / 240);
    const wind = windDragForBody(input, [0, 0, 0], dims.areaM2, 1.1);
    expect(wind[0]).toBeGreaterThan(0);
    expect(Math.hypot(wind[0], wind[1], wind[2])).toBeGreaterThan(0.01);

    const water = waterForceForBody(env, input, dims, 0.0, [0, 0, 0]);
    expect(water.waterState.submergedFraction).toBeGreaterThan(0.9);
    expect(water.force[2]).toBeGreaterThan(0.5);
  });
});

describe('SimEngineClient environment state', () => {
  const originalWorker = globalThis.Worker;
  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  function makeClient(extraSensors: any[] = []) {
    const posted: any[] = [];
    globalThis.Worker = class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;
      postMessage = vi.fn((msg: any) => posted.push(msg));
      terminate = vi.fn();
    } as unknown as typeof Worker;
    const doc = getTemplate('light-traffic-system')!;
    const base = compileDigitalTwin(doc, catalog as any);
    const manifest = extraSensors.length ? { ...base, sensors: [...base.sensors, ...extraSensors] } : base;
    const client = new SimEngineClient();
    client.init(manifest, doc, catalog as any);
    return { client, posted, manifest };
  }

  const envSensor = (id: string, type: 'analog_env' | 'digital_env', sensor: string) => ({
    id,
    componentId: id,
    type,
    bodyId: 'root',
    siteName: `site_${id}`,
    pos: [0, 0, 0] as [number, number, number],
    quat: [1, 0, 0, 0] as [number, number, number, number],
    params: { sensor },
    pins: { signal: 'A0' },
  });

  it('default arena carries a complete environment block', () => {
    const { client, manifest } = makeClient();
    expect(manifest.arena.environment?.light).toBe(0.85);
    expect(manifest.arena.environment?.wind?.speedMps).toBe(0);
    expect(manifest.arena.environment?.water?.enabled).toBe(false);
    expect(client.state.arena?.environment?.temperatureC).toBe(24);
    client.dispose();
  });

  it('setEnvKey(light) clears the premade LDR override and updates arena light', () => {
    const { client, posted } = makeClient();
    client.applySensorValues({ ldr: 0.85 });
    expect(client.state.sensorValues.ldr).toBe(0.85);
    client.setEnvKey('light', 0.92);
    expect(client.state.arena?.environment?.light).toBeCloseTo(0.92, 5);
    expect(client.state.sensorValues.ldr).toBeUndefined();
    expect(posted.at(-1)).toMatchObject({ type: 'setEnvKey', key: 'light', value: 0.92 });
    client.dispose();
  });

  it('setEnvironment posts a lightweight environment patch and clears light overrides', () => {
    const { client, posted } = makeClient();
    client.applySensorValues({ ldr: 0.85 });
    client.setEnvironment({ light: 0.22, wind: { speedMps: 12, dirDeg: 45, gustiness: 0.6 } });
    expect(client.state.arena?.environment?.light).toBeCloseTo(0.22, 5);
    expect(client.state.arena?.environment?.wind?.speedMps).toBe(12);
    expect(client.state.sensorValues.ldr).toBeUndefined();
    expect(posted.at(-1)?.type).toBe('setEnvironment');
    expect(posted.at(-1)?.environment?.wind?.speedMps).toBe(12);
    client.dispose();
  });

  it('setEnvKey(gas) updates arena/envValues and clears MQ135 manual override', () => {
    const { client, posted } = makeClient([envSensor('mq135', 'analog_env', 'mq135')]);
    client.applySensorValues({ mq135: 0.1 });
    client.setEnvKey('gas', 0.72);
    expect(client.state.arena?.environment?.gas).toBeCloseTo(0.72, 5);
    expect(client.state.envValues.gas).toBeCloseTo(0.72, 5);
    expect(client.state.sensorValues.mq135).toBeUndefined();
    expect(posted.at(-1)).toMatchObject({ type: 'setEnvKey', key: 'gas', value: 0.72 });
    client.dispose();
  });

  it('setEnvironment forwards new sensor families and clears matching overrides', () => {
    const { client, posted } = makeClient([
      envSensor('mq135', 'analog_env', 'mq135'),
      envSensor('pir', 'digital_env', 'pir'),
      envSensor('acs', 'analog_env', 'acs712'),
      envSensor('co2', 'analog_env', 'scd30'),
    ]);
    client.applySensorValues({ mq135: 0.1, pir: 0.2, acs: 0.3, co2: 0.4 });
    client.setEnvironment({ gas: 0.8, motion: 0.9, currentA: 5, co2Ppm: 2700, pm25: 125, voltageV: 12 });
    const env = client.state.arena?.environment;
    expect(env?.gas).toBeCloseTo(0.8, 5);
    expect(env?.motion).toBeCloseTo(0.9, 5);
    expect(env?.currentA).toBe(5);
    expect(env?.co2Ppm).toBe(2700);
    expect(env?.pm25).toBe(125);
    expect(env?.voltageV).toBe(12);
    expect(client.state.envValues.gas).toBeCloseTo(0.8, 5);
    expect(client.state.envValues.motion).toBeCloseTo(0.9, 5);
    expect(client.state.envValues.currentA).toBe(5);
    expect(client.state.envValues.co2Ppm).toBe(2700);
    expect(client.state.sensorValues.mq135).toBeUndefined();
    expect(client.state.sensorValues.pir).toBeUndefined();
    expect(client.state.sensorValues.acs).toBeUndefined();
    expect(client.state.sensorValues.co2).toBeUndefined();
    const last = posted.at(-1);
    expect(last?.type).toBe('setEnvironment');
    expect(last?.environment?.gas).toBeCloseTo(0.8, 5);
    expect(last?.environment?.currentA).toBe(5);
    client.dispose();
  });

  it('setSolarTime computes sun altitude/azimuth/lux and drives env.light', () => {
    const { client, posted } = makeClient();
    client.applySensorValues({ ldr: 0.85 });
    client.setSolarTime({ date: '2026-06-21', timeOfDayH: 12, utcOffsetMin: 330, cloudTransmission: 1 });
    const env = client.state.arena?.environment;
    expect(env?.sun?.altitudeDeg).toBeGreaterThan(65);
    expect(env?.sun?.irradianceWm2).toBeGreaterThan(700);
    expect(env?.sun?.lux).toBeGreaterThan(80_000);
    expect(env?.light).toBeGreaterThan(0.8);
    expect(env?.solar?.timeOfDayH).toBe(12);
    expect(client.state.envValues.light).toBeGreaterThan(0.8);
    expect(client.state.sensorValues.ldr).toBeUndefined();
    expect(posted.at(-1)?.type).toBe('setEnvironment');

    client.setSolarTime({ timeOfDayH: 0 });
    expect(client.state.arena?.environment?.sun?.altitudeDeg).toBeLessThan(0);
    expect(client.state.arena?.environment?.light).toBeLessThan(0.05);
    client.dispose();
  });
});

describe('premade ground placement', () => {
  it('static bench plate rests flush on the ground and components are not floating/below floor', () => {
    const doc = getTemplate('light-traffic-system')!;
    const manifest = compileDigitalTwin(doc, catalog as any);
    const root = manifest.robot.bodies.find((b) => b.id === manifest.robot.rootBodyId)!;
    const plate = root.geoms.find((g) => g.name === 'chassis_plate')!;
    expect(plate.pos[2] - plate.size[2]).toBeCloseTo(0, 4);
    expect(plate.pos[2]).toBeCloseTo(0.002, 4);
    for (const [cid, pl] of Object.entries(manifest.robot.placements)) {
      const bottom = pl.pos[2] - pl.bboxMm[2] / 2000;
      expect(bottom, `${cid} bottom`).toBeGreaterThanOrEqual(-0.001);
      // Authored flat components should sit on the ground, not hover above the plate.
      expect(bottom, `${cid} resting height`).toBeLessThanOrEqual(0.006);
    }
  });

  it('smart dustbin servo + ultrasonic rest on the ground plane', () => {
    const doc = getTemplate('smart-dustbin')!;
    const manifest = compileDigitalTwin(doc, catalog as any);
    for (const cid of ['servo', 'ultrasonic', 'uno', 'battery']) {
      const pl = manifest.robot.placements[cid];
      expect(pl, cid).toBeTruthy();
      const bottom = pl.pos[2] - pl.bboxMm[2] / 2000;
      expect(bottom, `${cid} bottom`).toBeGreaterThanOrEqual(-0.001);
      expect(bottom, `${cid} resting height`).toBeLessThanOrEqual(0.006);
    }
  });

  it('robot dog/spider fallback electronics sit on top of the chassis, not inside it', () => {
    for (const id of ['robot-dog', 'rl-robot-spider']) {
      const doc = getTemplate(id)!;
      const manifest = compileDigitalTwin(doc, catalog as any);
      const fallbackIds = Object.keys(doc.components).filter(
        (cid) => !/^servo_/.test(cid) && cid !== 'ultrasonic',
      );
      for (const cid of fallbackIds) {
        const pl = manifest.robot.placements[cid];
        expect(pl, `${id}:${cid}`).toBeTruthy();
        const bottom = pl.pos[2] - pl.bboxMm[2] / 2000;
        expect(bottom, `${id}:${cid} bottom`).toBeGreaterThan(0.01);
      }
    }
  });
});

describe('LDR virtual light → AVR ADC → traffic-light LEDs', () => {
  it('day 0.92 → ADC 942 / green LED; night 0.08 → ADC 81 / amber caution', async () => {
    const doc = structuredClone(getTemplate('light-traffic-system')!);
    const compiled = await compileFirmwareForTest(doc);
    const sim = new AvrSimulator(doc, catalog as any, compiled);
    sim.runMs(800);
    expect(sim.readSerial()).toContain('Light-detected traffic system ready');

    // Bright virtual world → LDR resolves 0.92 → board A0 = 4.6 V → ADC ≈ 942.
    const bright = resolveAnalogEnvSensor({ light: 0.92 }, 'ldr');
    expect(bright).toBeCloseTo(0.92, 5);
    sim.setBoardAnalog('A0', bright! * 5);
    sim.clearSerial();
    sim.runMs(800);
    const brightSerial = sim.readSerial();
    expect(brightSerial).toContain('ADC=942');
    expect(brightSerial).toContain('MODE=DAY');
    let brightLeds = sim.state().leds;
    expect(brightLeds['led-green']).toBeGreaterThan(0.5);
    expect(brightLeds['led-yellow']).toBeLessThan(0.1);
    expect(brightLeds['led-red']).toBeLessThan(0.1);

    // Dark virtual world → LDR resolves 0.08 → board A0 = 0.4 V → ADC ≈ 81.
    const dark = resolveAnalogEnvSensor({ light: 0.08 }, 'ldr');
    expect(dark).toBeCloseTo(0.08, 5);
    sim.setBoardAnalog('A0', dark! * 5);
    sim.clearSerial();
    let sawNight = false;
    let sawAmber = false;
    for (let i = 0; i < 12; i++) {
      sim.runMs(100);
      const s = sim.readSerial();
      if (s.includes('MODE=NIGHT')) sawNight = true;
      const leds = sim.state().leds;
      if ((leds['led-yellow'] ?? 0) > 0.5) sawAmber = true;
    }
    expect(sawNight).toBe(true);
    expect(sawAmber).toBe(true);
    const darkLeds = sim.state().leds;
    expect(darkLeds['led-green']).toBeLessThan(0.1);
    expect(darkLeds['led-red']).toBeLessThan(0.1);
    const allDarkSerial = sim.state().serial;
    expect(allDarkSerial).toContain('ADC=81');
  }, 45_000);
});

async function compileFirmwareForTest(doc: ReturnType<typeof getTemplate> & object): Promise<string> {
  const res = await compileFirmware({
    board: doc.firmware.board,
    files: doc.firmware.files,
    entry: doc.firmware.entry,
  });
  expect(res.success, res.diagnostics?.map((d) => d.message).join('\n')).toBe(true);
  return Buffer.from(res.hexBase64!, 'base64').toString('utf8');
}
