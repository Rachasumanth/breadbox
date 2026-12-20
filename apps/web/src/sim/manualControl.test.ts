import { afterEach, describe, expect, it, vi } from 'vitest';
import { clampManualDrive, createEmptyManualControl } from './protocol';
import { SimEngineClient } from './SimEngineClient';

function makeFakeWorkerEnv() {
  let createdWorker: {
    onmessage: ((ev: MessageEvent) => void) | null;
    onerror: ((ev: ErrorEvent) => void) | null;
    onmessageerror: ((ev: ErrorEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  } | null = null;

  globalThis.Worker = class FakeWorker {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;
    onmessageerror: ((ev: ErrorEvent) => void) | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      createdWorker = this;
    }
  } as unknown as typeof Worker;

  return () => createdWorker!;
}

describe('manual control protocol helpers', () => {
  it('creates an empty, isolated ManualControlState', () => {
    const a = createEmptyManualControl();
    const b = createEmptyManualControl();
    expect(a).toEqual({
      drive: null,
      motors: {},
      servos: {},
      pumps: {},
      relays: {},
      buttons: {},
    });
    a.motors.mL = 0.5;
    a.buttons.btn1 = true;
    expect(b.motors).toEqual({});
    expect(b.buttons).toEqual({});
  });

  it('clamps differential drive axes to [-1, 1] and guards non-finite inputs', () => {
    expect(clampManualDrive(0.5, -0.25)).toEqual({ left: 0.5, right: -0.25 });
    expect(clampManualDrive(2.4, -5.0)).toEqual({ left: 1, right: -1 });
    expect(clampManualDrive(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ left: 0, right: 0 });
    expect(clampManualDrive(Number.NEGATIVE_INFINITY, -0)).toEqual({ left: 0, right: 0 });
  });
});

describe('SimEngineClient manual control state & Worker messaging', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  it('updates, clamps, deletes, and posts setManualControl for all actuator/input setters', () => {
    const getWorker = makeFakeWorkerEnv();
    const client = new SimEngineClient();
    const stateListener = vi.fn();
    client.subscribeState(stateListener);

    client.setController('manual');
    const worker = getWorker();
    expect(client.state.controllerMode).toBe('manual');
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'setController', mode: 'manual' }, []);

    client.setManualDrive(1.8, -1.5);
    expect(client.manualControl.drive).toEqual({ left: 1, right: -1 });
    expect(client.state.manualControl.drive).toEqual({ left: 1, right: -1 });
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'setManualControl',
        state: {
          drive: { left: 1, right: -1 },
          motors: {},
          servos: {},
          pumps: {},
          relays: {},
          buttons: {},
        },
      },
      [],
    );

    client.setManualMotorDuty('mL', 0.75);
    client.setManualMotorDuty('mR', -3);
    expect(client.manualControl.motors).toEqual({ mL: 0.75, mR: -1 });
    client.setManualMotorDuty('mL', null);
    expect(client.manualControl.motors).toEqual({ mR: -1 });

    client.setManualServo('pan', 210);
    client.setManualServo('tilt', -12);
    expect(client.manualControl.servos).toEqual({ pan: 180, tilt: 0 });
    client.setManualServo('tilt', null);
    expect(client.manualControl.servos).toEqual({ pan: 180 });

    client.setManualPump('pump1', true);
    client.setManualRelay('relay1', false);
    expect(client.manualControl.pumps).toEqual({ pump1: true });
    expect(client.manualControl.relays).toEqual({ relay1: false });
    client.setManualPump('pump1', null);
    client.setManualRelay('relay1', null);
    expect(client.manualControl.pumps).toEqual({});
    expect(client.manualControl.relays).toEqual({});

    client.setManualButton('btnStart', true);
    expect(client.manualControl.buttons).toEqual({ btnStart: true });
    client.setManualButton('btnStart', false);
    expect(client.manualControl.buttons).toEqual({ btnStart: false });

    // Returned snapshot is isolated from internal state
    const snap = client.getManualControl();
    snap.motors.fake = 1;
    snap.buttons.btnStart = true;
    expect(client.manualControl.motors.fake).toBeUndefined();
    expect(client.manualControl.buttons.btnStart).toBe(false);

    expect(stateListener).toHaveBeenCalled();
    client.dispose();
  });

  it('stops drive when leaving manual mode while keeping buttons independent', () => {
    const getWorker = makeFakeWorkerEnv();
    const client = new SimEngineClient();

    client.setController('manual');
    const worker = getWorker();
    client.setManualDrive(0.8, 0.8);
    client.setManualButton('btn1', true);
    worker.postMessage.mockClear();

    client.setController('firmware');
    expect(client.state.controllerMode).toBe('firmware');
    expect(client.manualControl.drive).toBeNull();
    expect(client.manualControl.buttons).toEqual({ btn1: true });
    expect(worker.postMessage).toHaveBeenNthCalledWith(
      1,
      {
        type: 'setManualControl',
        state: {
          drive: null,
          motors: {},
          servos: {},
          pumps: {},
          relays: {},
          buttons: { btn1: true },
        },
      },
      [],
    );
    expect(worker.postMessage).toHaveBeenNthCalledWith(2, { type: 'setController', mode: 'firmware' }, []);

    client.dispose();
  });

  it('clears manualControl on clearManualControls, reset, loadTwin, and init', () => {
    const getWorker = makeFakeWorkerEnv();
    const client = new SimEngineClient();

    const seed = () => {
      client.setManualDrive(0.5, -0.5);
      client.setManualServo('pan', 45);
      client.setManualPump('p1', true);
      client.setManualButton('btn', true);
    };

    seed();
    const worker = getWorker();
    client.clearManualControls();
    expect(client.manualControl).toEqual(createEmptyManualControl());
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      { type: 'setManualControl', state: createEmptyManualControl() },
      [],
    );

    seed();
    client.reset();
    expect(client.manualControl).toEqual(createEmptyManualControl());
    expect(client.state.manualControl).toEqual(createEmptyManualControl());

    seed();
    client.loadTwin({ meta: { name: 't' }, arena: {} } as any, {}, [], true);
    expect(client.manualControl).toEqual(createEmptyManualControl());
    expect(client.state.manualControl).toEqual(createEmptyManualControl());

    seed();
    client.init({ meta: { name: 't' }, arena: {} } as any, {}, []);
    expect(client.manualControl).toEqual(createEmptyManualControl());
    expect(client.state.manualControl).toEqual(createEmptyManualControl());

    client.dispose();
  });
});
