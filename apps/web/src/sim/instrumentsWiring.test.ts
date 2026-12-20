import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPwmFallbackEdges,
  deriveInstrumentChannels,
  deriveInstrumentLogic,
  MAX_LOGIC_EDGES_PER_CHANNEL,
  SimEngineClient,
} from './SimEngineClient';
import { MAX_PIN_EDGES_PER_FRAME, type PinEdge, type SimFrame, type TelemetrySample } from './protocol';
import { decodeI2c, decodePwm, decodeSpi, decodeUart } from '../ui/sim/protocolDecoders';
import { OscilloscopeEngine } from '../ui/sim/oscilloscope';

function makeTelemetry(t: number, overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    t,
    batteryV: 7.4,
    batteryA: 0.45,
    soc: 0.85,
    railV: 4.98,
    railA: 0.22,
    motorA: 0.35,
    motorA2: 0.3,
    torqueNm: 0.04,
    torqueNm2: 0.038,
    wheelRpm: 120,
    wheelRpm2: 118,
    ultrasonicM: 0.82,
    speedMps: 0.4,
    brownout: 0,
    collision: 0,
    ...overrides,
  };
}

function makeFrame(overrides: Partial<SimFrame> = {}): SimFrame {
  return {
    type: 'frame',
    seq: 1,
    simTime: 1.0,
    wallMs: 1000,
    simFps: 240,
    status: 'running',
    pose: {
      rootPos: [0, 0, 0],
      rootQuat: [1, 0, 0, 0],
      wheelAngles: {},
      wheelOmega: {},
      servoAngles: {},
      servoAnglesDeg: {},
      bodies: {},
      sites: {},
      sensorRays: {},
    },
    electrical: {
      batteryV: 7.4,
      batteryA: 0.45,
      soc: 0.85,
      brownout: false,
      brownoutCount: 0,
      rails: { '5V': { voltageV: 4.98, currentA: 0.22, maxCurrentA: 1, brownoutV: 4.3, brownout: false } },
      motors: {},
      servos: {},
      pumps: {},
      totalCurrentA: 0.45,
    },
    sensors: {},
    faults: {
      brownout: false,
      brownoutNets: [],
      collision: false,
      stalledMotors: [],
      overcurrent: false,
    },
    controller: {
      mode: 'firmware',
      firmwareLoaded: true,
      firmwareRunning: true,
      policyLoaded: false,
      resetHold: false,
      brownoutResets: 0,
    },
    serial: [],
    telemetry: [],
    engine: { physics: 'mujoco-wasm', stepHz: 240, wallDtMs: 4 },
    ...overrides,
  };
}

function makeFakeWorkerEnv() {
  let createdWorker: {
    onmessage: ((ev: MessageEvent) => void) | null;
    onerror: ((ev: ErrorEvent) => void) | null;
    onmessageerror: ((ev: MessageEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  } | null = null;

  globalThis.Worker = class FakeWorker {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;
    onmessageerror: ((ev: MessageEvent) => void) | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      createdWorker = this;
    }
  } as unknown as typeof Worker;

  return () => createdWorker;
}

describe('instruments wiring & ring buffer', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  it('bounds logicEdges ring buffer to MAX_LOGIC_EDGES_PER_CHANNEL and resets on reset/init/loadTwin', () => {
    const getWorker = makeFakeWorkerEnv();
    const client = new SimEngineClient();
    // Trigger worker creation
    client.reset();
    const worker = getWorker()!;

    // Push 12 frames × 100 edges = 1200 edges on D5 (must clamp to 900 newest)
    for (let f = 0; f < 12; f++) {
      const batch: PinEdge[] = [];
      for (let i = 0; i < 100; i++) {
        const idx = f * 100 + i;
        batch.push({ t: idx * 1e-4, level: (idx % 2) as 0 | 1 });
      }
      worker.onmessage?.({
        data: {
          type: 'frame',
          frame: makeFrame({
            seq: f + 1,
            simTime: (f + 1) * 0.01,
            telemetry: [makeTelemetry((f + 1) * 0.01)],
            pinEdges: { D5: batch },
          }),
        },
      } as MessageEvent);
    }

    expect(client.logicEdges.D5).toHaveLength(MAX_LOGIC_EDGES_PER_CHANNEL);
    // Oldest kept edge is index 300 (1200 - 900)
    expect(client.logicEdges.D5[0].t).toBeCloseTo(300 * 1e-4, 9);
    expect(client.logicEdges.D5[MAX_LOGIC_EDGES_PER_CHANNEL - 1].t).toBeCloseTo(1199 * 1e-4, 9);

    // Reset clears logicEdges
    client.reset();
    expect(client.logicEdges).toEqual({});

    // Re-populate and verify loadTwin clears logicEdges
    worker.onmessage?.({
      data: {
        type: 'frame',
        frame: makeFrame({ pinEdges: { D1: [{ t: 0.01, level: 0 }] } }),
      },
    } as MessageEvent);
    expect(client.logicEdges.D1).toHaveLength(1);
    client.loadTwin({ meta: { name: 't' }, arena: {} } as any, {}, [], true);
    expect(client.logicEdges).toEqual({});

    // Re-populate and verify init clears logicEdges
    worker.onmessage?.({
      data: {
        type: 'frame',
        frame: makeFrame({ pinEdges: { A4: [{ t: 0.02, level: 0 }] } }),
      },
    } as MessageEvent);
    expect(client.logicEdges.A4).toHaveLength(1);
    client.init({ meta: { name: 't' }, arena: {} } as any, {}, []);
    expect(client.logicEdges).toEqual({});

    client.dispose();
  });

  it('respects MAX_PIN_EDGES_PER_FRAME constant bound', () => {
    expect(MAX_PIN_EDGES_PER_FRAME).toBe(128);
    expect(MAX_LOGIC_EDGES_PER_CHANNEL).toBe(900);
  });

  it('maps telemetry samples into oscilloscope InstrumentChannelInput[]', () => {
    const samples = [
      makeTelemetry(0.1, { railV: 5.0, batteryV: 7.5, batteryA: 0.4, motorA: 0.3, ultrasonicM: 1.2 }),
      makeTelemetry(0.2, { railV: 4.4, batteryV: 7.1, batteryA: 0.9, motorA: 0.8, ultrasonicM: 0.5 }),
    ];
    const channels = deriveInstrumentChannels(samples);
    expect(channels.map((c) => c.id)).toEqual(['railV', 'batteryV', 'batteryA', 'motorA', 'ultrasonicM']);

    const byId = Object.fromEntries(channels.map((c) => [c.id, c]));
    expect(byId.railV.unit).toBe('V');
    expect(byId.railV.samples).toEqual([
      { t: 0.1, v: 5.0 },
      { t: 0.2, v: 4.4 },
    ]);
    expect(byId.batteryV.samples.map((s) => s.v)).toEqual([7.5, 7.1]);
    expect(byId.batteryA.samples.map((s) => s.v)).toEqual([0.4, 0.9]);
    expect(byId.motorA.samples.map((s) => s.v)).toEqual([0.3, 0.8]);
    expect(byId.ultrasonicM.samples.map((s) => s.v)).toEqual([1.2, 0.5]);
  });

  it('decodes real UART, I2C, SPI, and PWM pin edges via deriveInstrumentLogic', () => {
    // UART 'A' (0x41 = 0b01000001 LSB first) at 9600 baud on D1
    const bitT = 1 / 9600;
    const uartEdges: PinEdge[] = [{ t: 0, level: 1 }];
    let t = bitT;
    const pushUart = (lvl: 0 | 1) => {
      if (uartEdges[uartEdges.length - 1].level !== lvl) uartEdges.push({ t, level: lvl });
      t += bitT;
    };
    pushUart(0); // start
    for (let i = 0; i < 8; i++) pushUart(((0x41 >> i) & 1) as 0 | 1);
    pushUart(1); // stop

    // I2C START + addr 0x3C W ACK + STOP on A4 (SDA) / A5 (SCL)
    const dt = 1e-5;
    const sda: PinEdge[] = [{ t: 0, level: 1 }];
    const scl: PinEdge[] = [{ t: 0, level: 1 }];
    let ti = dt;
    const setSda = (lvl: 0 | 1) => {
      if (sda[sda.length - 1].level !== lvl) sda.push({ t: ti, level: lvl });
    };
    const setScl = (lvl: 0 | 1) => {
      if (scl[scl.length - 1].level !== lvl) scl.push({ t: ti, level: lvl });
    };
    // START
    setSda(0); ti += dt * 0.5; setScl(0); ti += dt * 0.5;
    const addrByte = (0x3c << 1) | 0;
    const bits: (0 | 1)[] = [];
    for (let i = 7; i >= 0; i--) bits.push(((addrByte >> i) & 1) as 0 | 1);
    bits.push(0); // ACK
    for (const b of bits) {
      setSda(b); ti += dt * 0.25; setScl(1); ti += dt * 0.5; setScl(0); ti += dt * 0.25;
    }
    // STOP
    setSda(0); ti += dt * 0.25; setScl(1); ti += dt * 0.25; setSda(1);

    // SPI Mode 0 MSB byte 0xA5 on D13 (SCK), D11 (MOSI), D10 (CS)
    const sck: PinEdge[] = [{ t: 0, level: 0 }];
    const mosi: PinEdge[] = [{ t: 0, level: 0 }];
    const cs: PinEdge[] = [{ t: 0, level: 1 }];
    let ts = 1e-6;
    const setEdge = (arr: PinEdge[], lvl: 0 | 1) => {
      if (arr[arr.length - 1].level !== lvl) arr.push({ t: ts, level: lvl });
    };
    setEdge(cs, 0); ts += 5e-7;
    for (let i = 7; i >= 0; i--) {
      setEdge(mosi, ((0xa5 >> i) & 1) as 0 | 1);
      ts += 2.5e-7; setEdge(sck, 1); ts += 5e-7; setEdge(sck, 0); ts += 2.5e-7;
    }
    setEdge(cs, 1);

    // PWM 1 kHz, 40% duty on manifest motor EN pin D6
    const pwmEdges: PinEdge[] = [];
    for (let i = 0; i < 4; i++) {
      const p0 = i * 1e-3;
      pwmEdges.push({ t: p0, level: 1 });
      pwmEdges.push({ t: p0 + 0.4e-3, level: 0 });
    }
    pwmEdges.push({ t: 4e-3, level: 1 });

    const manifest = {
      robot: {
        motors: [{ id: 'mL', pins: { en: 'D6', in1: 'D7', in2: 'D8' } }],
        servos: [],
      },
    } as any;

    const logic = deriveInstrumentLogic(
      { D1: uartEdges, A4: sda, A5: scl, D13: sck, D11: mosi, D10: cs, D6: pwmEdges },
      null,
      [],
      manifest,
      { uartBaud: 9600 },
    );

    expect(logic.uart?.label).toBe('D1 (TX)');
    const uartDecoded = decodeUart(logic.uart!.edges, logic.uart!.config);
    expect(uartDecoded).toHaveLength(1);
    expect(uartDecoded[0].value).toBe(0x41);
    expect(uartDecoded[0].ascii).toBe('A');

    expect(logic.i2c?.label).toBe('A4/A5');
    const i2cDecoded = decodeI2c(logic.i2c!.sda, logic.i2c!.scl);
    expect(i2cDecoded).toHaveLength(1);
    expect(i2cDecoded[0].address).toBe(0x3c);
    expect(i2cDecoded[0].rw).toBe('W');
    expect(i2cDecoded[0].addressAck).toBe(true);

    expect(logic.spi?.label).toBe('D10-D13');
    const spiDecoded = decodeSpi(logic.spi!, logic.spi!.config);
    expect(spiDecoded).toHaveLength(1);
    expect(spiDecoded[0].mosi).toEqual([0xa5]);

    expect(logic.pwm?.label).toBe('Pin D6');
    const pwmDecoded = decodePwm(logic.pwm!.edges);
    expect(pwmDecoded.cycleCount).toBe(4);
    expect(pwmDecoded.avgFreqHz!).toBeCloseTo(1000, 0);
    expect(pwmDecoded.avgDutyPct!).toBeCloseTo(40, 1);
  });

  it('derives PWM fallback edges from motor duty or telemetry when raw pin edges are absent', () => {
    const direct = buildPwmFallbackEdges(0.35, { endTimeS: 1.0, freqHz: 500, cycles: 6 });
    const directSummary = decodePwm(direct);
    expect(directSummary.cycleCount).toBe(6);
    expect(directSummary.avgFreqHz!).toBeCloseTo(500, 1);
    expect(directSummary.avgDutyPct!).toBeCloseTo(35, 1);

    // Fallback from electrical.motors duty
    const frameWithMotor = makeFrame({
      simTime: 2.0,
      electrical: {
        ...makeFrame().electrical,
        motors: {
          left: { duty: 0.6, currentA: 0.4, torqueNm: 0.05, emfV: 1.2, appliedV: 3.6, omega: 10, stalled: false },
        },
      },
    });
    const fromMotor = deriveInstrumentLogic({}, frameWithMotor, [], null);
    expect(fromMotor.pwm?.label).toContain('left');
    expect(fromMotor.pwm?.label).toContain('60%');
    const motorPwm = decodePwm(fromMotor.pwm!.edges);
    expect(motorPwm.avgDutyPct!).toBeCloseTo(60, 1);
    expect(motorPwm.avgFreqHz!).toBeCloseTo(490, 1);

    // Fallback from telemetry motorA when no motors map or raw pin edges exist
    const fromTelemetry = deriveInstrumentLogic({}, null, [makeTelemetry(1.0, { motorA: 0.5, motorA2: 0.1 })], null);
    expect(fromTelemetry.pwm?.label).toContain('telemetry');
    const telPwm = decodePwm(fromTelemetry.pwm!.edges);
    expect(telPwm.avgDutyPct!).toBeCloseTo(50, 1);

    // No PWM emitted when everything is idle / zero
    const idle = deriveInstrumentLogic({}, makeFrame(), [makeTelemetry(1.0, { motorA: 0, motorA2: 0 })], null);
    expect(idle.pwm).toBeUndefined();
  });

  it('preserves a latched single-shot capture across repeated setTrigger({ mode: "single" }) calls and re-arms on armSingle()', () => {
    const scope = new OscilloscopeEngine({ capacity: 128, timebaseSec: 0.05 });
    scope.addChannel({ id: 'railV', label: 'Rail V', color: '#F5C542', enabled: true });
    scope.setTrigger({ channelId: 'railV', mode: 'single', edge: 'rising', levelV: 2.5, hysteresisV: 0.2 });

    // First rising edge triggers and latches single-shot capture
    scope.pushBatch('railV', [
      { t: 0.0, v: 0.5 },
      { t: 0.01, v: 4.5 },
      { t: 0.02, v: 4.5 },
    ]);
    const latched = scope.capture();
    expect(latched.triggered).toBe(true);
    expect(latched.waitingForTrigger).toBe(false);
    expect(scope.isSingleLatched).toBe(true);
    const latchedTime = latched.triggerTime;

    // Repeated setTrigger({ mode: 'single' }) (e.g., on React tick) must NOT clear the latch
    scope.pushBatch('railV', [
      { t: 0.03, v: 0.2 },
      { t: 0.04, v: 4.9 },
    ]);
    scope.setTrigger({ channelId: 'railV', mode: 'single', edge: 'rising', levelV: 2.5, hysteresisV: 0.2 });
    expect(scope.isSingleLatched).toBe(true);
    const stillLatched = scope.capture();
    expect(stillLatched.triggerTime).toBe(latchedTime);
    expect(stillLatched.triggered).toBe(true);

    // Explicit armSingle() clears the latch and lets the engine capture a fresh trigger
    scope.armSingle();
    expect(scope.isSingleLatched).toBe(false);
    scope.clear('railV');
    scope.pushBatch('railV', [
      { t: 0.10, v: 0.2 },
      { t: 0.11, v: 4.8 },
    ]);
    const retriggered = scope.capture();
    expect(retriggered.triggered).toBe(true);
    expect(scope.isSingleLatched).toBe(true);
    expect(retriggered.triggerTime).toBeGreaterThan(0.10);

    // Switching mode away from 'single' clears the latch
    scope.setTrigger({ mode: 'auto' });
    expect(scope.isSingleLatched).toBe(false);
  });
});
