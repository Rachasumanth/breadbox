import type { DigitalTwinManifest } from '@breadbox/digital-twin';
import type { Part, ProjectDoc } from '../../types';
import type { SimEnvKey, SimFrame } from '../../sim/protocol';
import type { SimEngineClient } from '../../sim/SimEngineClient';

export type { SimEnvKey };
export type SimFault = 'open' | 'short_gnd' | 'stuck' | 'rail_sag' | 'stall';
export type SimFaultSpec = { type: SimFault; value?: number };

export type SimSubMode = 'sandbox' | 'scenarios' | 'rl';

export type ScenarioEventType = 'env' | 'button' | 'fault' | 'stall';

export interface SimScenarioEvent {
  id?: string;
  atMs: number;
  type: ScenarioEventType;
  componentId?: string;
  key?: SimEnvKey;
  value?: number;
  pressed?: boolean;
  stalled?: boolean;
  fault?: SimFault | 'clear';
}

export type ScenarioAssertionCheck =
  | 'no_brownout'
  | 'serial_contains'
  | 'serial_not_contains'
  | 'min_rail_v'
  | 'max_current_a'
  | 'pin_high'
  | 'pin_low'
  | 'pwm_range'
  | 'pump_on'
  | 'pump_off';

export interface SimScenarioAssertion {
  id?: string;
  description?: string;
  check: ScenarioAssertionCheck;
  target?: string;
  expected?: string;
  min?: number;
  max?: number;
}

export interface SimScenario {
  name: string;
  durationMs: number;
  environment?: Record<string, number>;
  events: SimScenarioEvent[];
  assertions: SimScenarioAssertion[];
}

export interface SimCapabilitiesSummary {
  isMobile: boolean;
  hasRl: boolean;
  hasBattery: boolean;
  hasMotors: boolean;
  hasServos: boolean;
  hasUltrasonic: boolean;
  hasRangeSensor: boolean;
  hasImu: boolean;
  hasTempSensor: boolean;
  hasHumiditySensor: boolean;
  hasPressureSensor: boolean;
  hasLightSensor: boolean;
  hasSoilOrWaterSensor: boolean;
  hasRainSensor: boolean;
  hasPumpOrRelay: boolean;
  hasDisplay: boolean;
  hasBuzzer: boolean;
  hasButton: boolean;
  hasMotionOrRange: boolean;
}

export interface SimFrameExt extends SimFrame {
  injectedFaults?: Record<string, SimFaultSpec>;
  electrical: SimFrame['electrical'] & {
    deviceCurrentsMa?: Record<string, number>;
  };
  mcu?: NonNullable<SimFrame['mcu']> & {
    rgbLeds?: Record<string, { r: number; g: number; b: number }>;
  };
}

export type SimEngineExt = SimEngineClient & {
  setFault?: (componentId: string, fault: SimFaultSpec | null) => void;
  setEnvKey?: (key: SimEnvKey, value: number) => void;
  clearSensorOverride?: (componentId: string) => void;
  state: SimEngineClient['state'] & {
    injectedFaults?: Record<string, SimFaultSpec>;
    envValues?: Partial<Record<SimEnvKey, number>>;
  };
};

export function getSimCapabilities(
  manifest: DigitalTwinManifest | null,
  doc: ProjectDoc | null,
  catalog: Part[],
): SimCapabilitiesSummary {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const comps = Object.values(doc?.components ?? {});
  const partIds = comps.map((c) => c.partId.toLowerCase());
  const behaviors = comps.map((c) => {
    const p = byId.get(c.partId) as any;
    return String(p?.sim?.behavior ?? p?.behavior ?? '').toLowerCase();
  });
  const sensors = manifest?.sensors ?? [];
  const sensorNames = sensors.map((s) => `${s.type} ${String(s.params?.sensor ?? '')} ${s.componentId}`.toLowerCase());

  const matchAny = (arr: string[], re: RegExp) => arr.some((s) => re.test(s));

  const isMobile = !!manifest?.robot?.mobile;
  const hasRl = !!manifest?.capabilities?.rl;
  const hasBattery = (manifest?.electrical?.sources ?? []).some((s: any) => (s.capacityMah ?? 0) > 0);
  const hasMotors = (manifest?.robot as any)?.motors?.length > 0 || matchAny(partIds, /motor|tt-yellow|l298|tb6612|drv8833|l9110/);
  const hasServos = !!manifest?.capabilities?.hasServo || matchAny(partIds, /servo|sg90|mg996/);
  const hasUltrasonic = !!manifest?.capabilities?.hasUltrasonic || matchAny(sensorNames, /ultrasonic|hc-sr04|hcsr04/);
  const hasRangeSensor = hasUltrasonic || matchAny(partIds, /vl53l0x|lidar|tof/) || matchAny(sensorNames, /vl53|lidar|tof|distance/);
  const hasImu = matchAny(partIds, /mpu6050|imu|gyro|accel/) || matchAny(sensorNames, /imu|mpu6050|gyro/);
  const hasTempSensor = matchAny(partIds, /dht|bmp280|bme280|lm35|ds18b20|tmp/) || matchAny(sensorNames, /temp|dht|bmp|bme|lm35/);
  const hasHumiditySensor = matchAny(partIds, /dht|bme280|humidity/) || matchAny(sensorNames, /humid|dht|bme/);
  const hasPressureSensor = matchAny(partIds, /bmp280|bme280|pressure/) || matchAny(sensorNames, /press|bmp|bme/);
  const hasLightSensor = matchAny(partIds, /ldr|bh1750|photoresistor|light/) || matchAny(sensorNames, /light|ldr|lux|bh1750/);
  const hasSoilOrWaterSensor = matchAny(partIds, /soil|moisture|water-level|water_level/) || matchAny(sensorNames, /soil|moist|water/);
  const hasRainSensor = matchAny(partIds, /rain|water/) || matchAny(sensorNames, /rain/);
  const hasPumpOrRelay = matchAny(partIds, /pump|relay|solenoid|mosfet|irf520/) || matchAny(behaviors, /pump|relay/);
  const hasDisplay = matchAny(partIds, /oled|ssd1306|lcd|display|7seg|tft/) || matchAny(behaviors, /ssd1306|lcd|display/);
  const hasBuzzer = matchAny(partIds, /buzzer|piezo|speaker/) || matchAny(behaviors, /buzzer/);
  const hasButton = matchAny(partIds, /button|switch|pushbutton|tact/) || matchAny(behaviors, /button/);

  return {
    isMobile,
    hasRl,
    hasBattery,
    hasMotors,
    hasServos,
    hasUltrasonic,
    hasRangeSensor,
    hasImu,
    hasTempSensor,
    hasHumiditySensor,
    hasPressureSensor,
    hasLightSensor,
    hasSoilOrWaterSensor,
    hasRainSensor,
    hasPumpOrRelay,
    hasDisplay,
    hasBuzzer,
    hasButton,
    hasMotionOrRange: isMobile || hasMotors || hasServos || hasRangeSensor || hasImu,
  };
}

export function getComponentMeta(doc: ProjectDoc | null, catalog: Part[], componentId: string) {
  const comp = doc?.components?.[componentId] ?? null;
  const part = comp ? catalog.find((p) => p.id === comp.partId) ?? null : null;
  const label = (comp as any)?.label || part?.name || componentId;
  const partId = comp?.partId ?? '';
  const behavior = String((part as any)?.sim?.behavior ?? (part as any)?.behavior ?? '').toLowerCase();
  const key = `${componentId} ${partId} ${label} ${behavior}`.toLowerCase();
  const isRgbLed = /rgb-led|rgb_led/.test(key);
  const isSingleLed = !isRgbLed && /\bled\b|neopixel|ws2812/.test(key);
  const isButton = /button|pushbutton|tact|switch/.test(key) && !/relay/.test(key);
  const isMotor = /motor|tt-yellow|nema|stepper/.test(key);
  const isServo = /servo|sg90|mg996/.test(key);
  const isPump = /pump/.test(key);
  const isRelay = /relay|irf520|mosfet/.test(key);
  const isBuzzer = /buzzer|piezo/.test(key);
  const isDisplay = /oled|ssd1306|lcd|display|tft/.test(key);
  const isMcu = /arduino|esp32|pico|rp2040|nano|uno|mega/.test(key);
  const isPower = /battery|18650|pp3|9v|power|usb|buck|lm2596/.test(key);
  const isSensor =
    !isMcu &&
    !isPower &&
    !isMotor &&
    !isServo &&
    !isRgbLed &&
    !isSingleLed &&
    !isButton &&
    !isPump &&
    !isRelay &&
    !isBuzzer &&
    !isDisplay &&
    /sensor|ldr|soil|moist|dht|bmp|bme|bh1750|vl53|ultrasonic|hc-sr04|gas|mq|rain|flame|sound|ir-|pir|pot|mpu|imu|temp|water/.test(key);
  return {
    comp,
    part,
    label,
    partId,
    behavior,
    isRgbLed,
    isSingleLed,
    isButton,
    isMotor,
    isServo,
    isPump,
    isRelay,
    isBuzzer,
    isDisplay,
    isMcu,
    isPower,
    isSensor,
  };
}

export interface PinConnectionInfo {
  pinId: string;
  netId: string;
  mcuPin?: string;
}

export function getComponentPins(doc: ProjectDoc | null, componentId: string): PinConnectionInfo[] {
  if (!doc?.nets) return [];
  const rows: PinConnectionInfo[] = [];
  for (const [netId, net] of Object.entries(doc.nets)) {
    const mine = net.connections.filter((c) => c.componentId === componentId);
    if (mine.length === 0) continue;
    const otherMcu = net.connections.find((c) => c.componentId !== componentId && /^[DA]\d+$|^GPIO\d+|^GP\d+/i.test(c.pinId));
    for (const m of mine) {
      rows.push({ pinId: m.pinId, netId, mcuPin: otherMcu?.pinId });
    }
  }
  return rows.sort((a, b) => a.pinId.localeCompare(b.pinId));
}

export function applyEnvKeyCompat(engine: SimEngineExt, key: SimEnvKey, value: number): void {
  if (typeof engine.setEnvKey === 'function') {
    engine.setEnvKey(key, value);
    return;
  }
  const env = engine.state.arena?.environment;
  switch (key) {
    case 'light':
      engine.setEnvironment({ light: value });
      break;
    case 'temperatureC':
      engine.setEnvironment({ temperatureC: value });
      break;
    case 'rain':
      engine.setEnvironment({
        water: {
          enabled: env?.water?.enabled ?? false,
          levelM: env?.water?.levelM ?? 0.14,
          rain: value,
          flowX: env?.water?.flowX ?? 0,
          flowY: env?.water?.flowY ?? 0,
        },
      });
      break;
    case 'waterLevel':
      engine.setEnvironment({
        water: {
          enabled: value > 0.01,
          levelM: Math.max(0.02, Math.min(1, value)),
          rain: env?.water?.rain ?? 0,
          flowX: env?.water?.flowX ?? 0,
          flowY: env?.water?.flowY ?? 0,
        },
      });
      break;
    case 'humidity':
    case 'pressureHpa':
    case 'distanceM':
    case 'gas':
    case 'smoke':
    case 'motion':
    case 'flame':
    case 'sound':
    case 'tilt':
    case 'vibration':
    case 'currentA':
    case 'voltageV':
    case 'co2Ppm':
    case 'pm25':
      engine.setEnvironment({ [key]: value } as any);
      break;
  }
}

export function applyFaultCompat(engine: SimEngineExt, componentId: string, fault: SimFaultSpec | null): void {
  if (typeof engine.setFault === 'function') {
    engine.setFault(componentId, fault);
  }
}

export function clearOverrideCompat(engine: SimEngineExt, componentId: string): void {
  if (typeof engine.clearSensorOverride === 'function') {
    engine.clearSensorOverride(componentId);
  }
}

export function formatRgbCss(rgb: { r: number; g: number; b: number }): string {
  const r = Math.round(Math.max(0, Math.min(1, rgb.r)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgb.g)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgb.b)) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

export function extractRgbFromPins(
  frame: SimFrameExt | null,
  doc: ProjectDoc | null,
  componentId: string,
): { r: number; g: number; b: number } | null {
  const explicit = frame?.mcu?.rgbLeds?.[componentId];
  if (explicit) return explicit;
  const pins = frame?.mcu?.pins;
  if (!pins || !doc) return null;
  const conns = getComponentPins(doc, componentId);
  let r = 0;
  let g = 0;
  let b = 0;
  let found = false;
  for (const c of conns) {
    const pName = c.pinId.toUpperCase();
    const targetPin = c.mcuPin ?? c.pinId;
    const raw = pins[targetPin];
    if (raw === undefined) continue;
    const v = Math.max(0, Math.min(1, Number(raw)));
    if (pName === 'R' || pName === 'RED') {
      r = v;
      found = true;
    } else if (pName === 'G' || pName === 'GREEN') {
      g = v;
      found = true;
    } else if (pName === 'B' || pName === 'BLUE') {
      b = v;
      found = true;
    }
  }
  return found ? { r, g, b } : null;
}

export function listVfsTestScripts(doc: ProjectDoc | null): Array<{ path: string; scenario: SimScenario }> {
  const files = doc?.firmware?.files ?? {};
  const out: Array<{ path: string; scenario: SimScenario }> = [];
  for (const [path, content] of Object.entries(files)) {
    if (!path.startsWith('tests/') || !path.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === 'object') {
        const rawAssertions = Array.isArray(parsed.assertions) ? parsed.assertions : [];
        const assertions: SimScenarioAssertion[] = rawAssertions.map((a: any, idx: number) => {
          const check = (a.check ?? a.type ?? 'no_brownout') as ScenarioAssertionCheck;
          const expected =
            a.expected !== undefined
              ? String(a.expected)
              : typeof a.value === 'string'
                ? a.value
                : undefined;
          const numericVal = typeof a.value === 'number' ? a.value : undefined;
          return {
            id: a.id ?? `a${idx + 1}`,
            description: a.description,
            check,
            target: a.target ?? (check === 'pin_high' || check === 'pin_low' || check === 'pwm_range' ? a.pin : undefined),
            expected,
            min: a.min !== undefined ? Number(a.min) : check === 'min_rail_v' ? numericVal : undefined,
            max: a.max !== undefined ? Number(a.max) : check === 'max_current_a' ? numericVal : undefined,
          };
        });
        const rawEvents = Array.isArray(parsed.events) ? parsed.events : [];
        const events: SimScenarioEvent[] = rawEvents.map((e: any, idx: number) => ({
          id: e.id ?? `e${idx + 1}`,
          atMs: Number(e.atMs ?? e.tMs ?? 0),
          type: (e.type ?? 'env') as ScenarioEventType,
          componentId: e.componentId,
          key: e.key,
          value: e.value !== undefined ? Number(e.value) : undefined,
          pressed: e.pressed,
          stalled: e.stalled,
          fault: e.fault,
        }));
        out.push({
          path,
          scenario: {
            name: String(parsed.name ?? path.replace(/^tests\/|\.json$/g, '')),
            durationMs: Math.max(200, Math.min(30000, Number(parsed.durationMs ?? 4000))),
            environment: parsed.environment && typeof parsed.environment === 'object' ? parsed.environment : {},
            events,
            assertions,
          },
        });
      }
    } catch {
      /* ignore invalid json */
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export const ENV_KEYS: Array<{ id: SimEnvKey; label: string; unit: string; min: number; max: number; step: number }> = [
  { id: 'light', label: 'Light', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'temperatureC', label: 'Temp', unit: '°C', min: -10, max: 60, step: 1 },
  { id: 'humidity', label: 'Humidity', unit: '%', min: 0, max: 100, step: 1 },
  { id: 'rain', label: 'Rain', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'waterLevel', label: 'Water', unit: 'm', min: 0, max: 1, step: 0.01 },
  { id: 'pressureHpa', label: 'Pressure', unit: 'hPa', min: 850, max: 1100, step: 1 },
  { id: 'distanceM', label: 'Distance', unit: 'm', min: 0.02, max: 4, step: 0.02 },
  { id: 'gas', label: 'Gas', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'smoke', label: 'Smoke', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'motion', label: 'Motion', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'flame', label: 'Flame', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'sound', label: 'Sound', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'tilt', label: 'Tilt', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'vibration', label: 'Vibration', unit: '%', min: 0, max: 1, step: 0.01 },
  { id: 'currentA', label: 'Current', unit: 'A', min: 0, max: 30, step: 0.1 },
  { id: 'voltageV', label: 'Voltage', unit: 'V', min: 0, max: 24, step: 0.1 },
  { id: 'co2Ppm', label: 'CO2', unit: 'ppm', min: 400, max: 5000, step: 10 },
  { id: 'pm25', label: 'PM2.5', unit: 'µg/m³', min: 0, max: 500, step: 1 },
];

export const FAULT_OPTIONS: Array<{ id: SimFault; label: string; hint: string }> = [
  { id: 'open', label: 'Open', hint: 'Disconnect pin / open wire (reads floating 0 or actuator off)' },
  { id: 'short_gnd', label: 'Short GND', hint: 'Short signal/load to ground (0V, current spike)' },
  { id: 'stuck', label: 'Stuck', hint: 'Freeze sensor at its current reading' },
  { id: 'rail_sag', label: 'Rail Sag', hint: 'Inject supply voltage sag to test brownout recovery' },
  { id: 'stall', label: 'Stall', hint: 'Mechanically lock motor/servo shaft' },
];
