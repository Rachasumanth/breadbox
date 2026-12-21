import { normalizeEnvironment, type ArenaSpec, type DigitalTwinManifest } from '@breadbox/digital-twin';
import { computeSunState, type SolarClockInput } from '@breadbox/physics/sun';
import {
  applyEnvKeyToEnvironment,
  envKeyClamp,
  SCALAR_ENV_KEYS,
  sensorMatchesEnvKey,
} from './environmentModel';
import type { InstrumentChannelInput, InstrumentLogicInput } from '../ui/sim/InstrumentsPanel';
import {
  STEP_HZ,
  clampManualDrive,
  createEmptyManualControl,
  type AgentSimulationCommand,
  type ControllerMode,
  type FromWorker,
  type ManualControlState,
  type PinEdge,
  type PolicySpec,
  type SimEnvKey,
  type SimFaultSpec,
  type SimFrame,
  type TelemetrySample,
  type ToWorker,
} from './protocol';

export interface FirmwareUiState {
  loaded: boolean;
  running: boolean;
  error?: string;
  board?: string;
  entry?: string;
}

export interface PolicyUiState {
  loaded: boolean;
  name?: string;
  provider?: string;
  warning?: string;
  source?: 'bundled' | 'uploaded';
  actionType?: 'differential_drive' | 'duty' | 'servo_joints';
  policyUrl?: string;
  policySpecUrl?: string;
}

export interface SimUiState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  paused: boolean;
  timeScale: number;
  initialSoc: number;
  randomization: boolean;
  lowPower: boolean;
  controllerMode: ControllerMode;
  manualControl: ManualControlState;
  arena: ArenaSpec | null;
  /** Simulated environment overrides for generic IoT sensors (componentId/sensorId → 0..1). */
  sensorValues: Record<string, number>;
  /** Global environment scalar values (incl. humidity/pressure/distance outside ArenaSpec). */
  envValues: Partial<Record<SimEnvKey, number>>;
  /** Active user/scenario injected faults keyed by componentId. */
  injectedFaults: Record<string, SimFaultSpec>;
  manifest: DigitalTwinManifest | null;
  /** Base compiled manifest (never randomized) — used when submitting RL jobs. */
  baseManifest: DigitalTwinManifest | null;
  firmware: FirmwareUiState;
  policy: PolicyUiState;
  physics: 'mujoco-wasm' | null;
  stepHz: number;
  clientBackend: 'webgpu' | 'webgl2' | null;
  gpuRaycast: string;
}

export interface SerialEntry {
  t: number;
  text: string;
  tone?: 'warn' | 'err' | 'info';
}

export interface BrownoutEvent {
  t: number;
  railV: number;
  railNet: string;
  thresholdV: number;
}

const MAX_TELEMETRY = 900;
export const MAX_LOGIC_EDGES_PER_CHANNEL = 900;
const MAX_SERIAL = 300;

function toLogicEdges(edges: readonly PinEdge[] | undefined): Array<{ t: number; v: 0 | 1 }> {
  if (!edges || edges.length === 0) return [];
  return edges.map((e) => ({ t: e.t, v: e.level }));
}

/**
 * Generates synthetic digital PWM edge transitions from a normalized duty cycle (0..1)
 * when raw MCU pin transitions aren't emitted (e.g., policy mode or idle frames).
 */
export function buildPwmFallbackEdges(
  duty: number,
  options: { endTimeS?: number; freqHz?: number; cycles?: number } = {},
): Array<{ t: number; v: 0 | 1 }> {
  const d = Math.max(0, Math.min(1, Number.isFinite(duty) ? duty : 0));
  if (d <= 0.005 || d >= 0.995) return [];
  const freqHz = Math.max(1, options.freqHz ?? 490);
  const cycles = Math.max(2, Math.floor(options.cycles ?? 8));
  const period = 1 / freqHz;
  const endT = Number.isFinite(options.endTimeS) ? (options.endTimeS as number) : cycles * period;
  const startT = Math.max(0, endT - cycles * period);
  const edges: Array<{ t: number; v: 0 | 1 }> = [];
  for (let i = 0; i < cycles; i++) {
    const t0 = startT + i * period;
    edges.push({ t: t0, v: 1 });
    edges.push({ t: t0 + period * d, v: 0 });
  }
  edges.push({ t: startT + cycles * period, v: 1 });
  return edges;
}

/** Maps simulation telemetry samples into oscilloscope channels. */
export function deriveInstrumentChannels(telemetry: readonly TelemetrySample[]): InstrumentChannelInput[] {
  return [
    {
      id: 'railV',
      label: 'Rail V',
      color: '#F5C542',
      unit: 'V',
      enabled: true,
      samples: telemetry.map((s) => ({ t: s.t, v: s.railV })),
    },
    {
      id: 'batteryV',
      label: 'Batt V',
      color: '#34D399',
      unit: 'V',
      enabled: true,
      samples: telemetry.map((s) => ({ t: s.t, v: s.batteryV })),
    },
    {
      id: 'batteryA',
      label: 'Batt A',
      color: '#38BDF8',
      unit: 'A',
      enabled: false,
      samples: telemetry.map((s) => ({ t: s.t, v: s.batteryA })),
    },
    {
      id: 'motorA',
      label: 'Motor A',
      color: '#FB7185',
      unit: 'A',
      enabled: false,
      samples: telemetry.map((s) => ({ t: s.t, v: s.motorA })),
    },
    {
      id: 'ultrasonicM',
      label: 'Sonar m',
      color: '#A78BFA',
      unit: 'm',
      enabled: false,
      samples: telemetry.map((s) => ({ t: s.t, v: s.ultrasonicM })),
    },
  ];
}

/**
 * Maps buffered pin transition edges (with motor-duty PWM fallback) into
 * `InstrumentLogicInput` for protocol decoding.
 */
export function deriveInstrumentLogic(
  logicEdges: Readonly<Record<string, readonly PinEdge[]>>,
  frame: SimFrame | null,
  telemetry: readonly TelemetrySample[],
  manifest: DigitalTwinManifest | null,
  options: { uartBaud?: number; pwmFreqHz?: number } = {},
): InstrumentLogicInput {
  const out: InstrumentLogicInput = {};

  // UART: prefer TX (D1), else RX (D0)
  const tx = logicEdges.D1;
  const rx = logicEdges.D0;
  if (tx && tx.length > 0) {
    out.uart = { edges: toLogicEdges(tx), config: { baudRate: options.uartBaud ?? 9600 }, label: 'D1 (TX)' };
  } else if (rx && rx.length > 0) {
    out.uart = { edges: toLogicEdges(rx), config: { baudRate: options.uartBaud ?? 9600 }, label: 'D0 (RX)' };
  }

  // I2C: A4 (SDA), A5 (SCL)
  const sda = logicEdges.A4;
  const scl = logicEdges.A5;
  if ((sda && sda.length > 0) || (scl && scl.length > 0)) {
    out.i2c = { sda: toLogicEdges(sda), scl: toLogicEdges(scl), label: 'A4/A5' };
  }

  // SPI: D13 (SCK), D11 (MOSI), D12 (MISO), D10 (CS)
  const sck = logicEdges.D13;
  if (sck && sck.length > 0) {
    out.spi = {
      sck: toLogicEdges(sck),
      ...(logicEdges.D11?.length ? { mosi: toLogicEdges(logicEdges.D11) } : {}),
      ...(logicEdges.D12?.length ? { miso: toLogicEdges(logicEdges.D12) } : {}),
      ...(logicEdges.D10?.length ? { cs: toLogicEdges(logicEdges.D10) } : {}),
      config: { mode: 0, bitOrder: 'MSB' },
      label: 'D10-D13',
    };
  }

  // PWM: prefer raw pin edges from manifest actuator pins or standard Uno/Nano PWM pins
  const pwmCandidates: string[] = [];
  if (manifest) {
    for (const m of manifest.robot.motors) {
      if (m.pins.en) pwmCandidates.push(m.pins.en);
    }
    for (const s of manifest.robot.servos) {
      if (s.signalPin) pwmCandidates.push(s.signalPin);
    }
  }
  pwmCandidates.push('D5', 'D6', 'D9', 'D10', 'D11', 'D3');

  const seen = new Set<string>();
  for (const pin of pwmCandidates) {
    if (seen.has(pin)) continue;
    seen.add(pin);
    const raw = logicEdges[pin];
    if (raw && raw.length >= 3) {
      out.pwm = { edges: toLogicEdges(raw), label: `Pin ${pin}` };
      break;
    }
  }

  // Fallback: derive PWM waveform from live motor duty or telemetry motor current
  if (!out.pwm) {
    let duty = 0;
    let sourceLabel = '';
    const elecMotors = frame?.electrical?.motors;
    if (elecMotors) {
      for (const [id, m] of Object.entries(elecMotors)) {
        const d = Math.abs(m.duty);
        if (d > 0.01) {
          duty = Math.min(0.99, d);
          sourceLabel = id;
          break;
        }
      }
    }
    if (duty <= 0 && frame?.mcu?.motors) {
      for (const [id, m] of Object.entries(frame.mcu.motors)) {
        const d = Math.abs(m.duty);
        if (d > 0.01) {
          duty = Math.min(0.99, d);
          sourceLabel = id;
          break;
        }
      }
    }
    if (duty <= 0 && telemetry.length > 0) {
      const last = telemetry[telemetry.length - 1];
      const maxMotorA = Math.max(Math.abs(last.motorA), Math.abs(last.motorA2));
      if (maxMotorA > 0.02) {
        duty = Math.max(0.05, Math.min(0.95, maxMotorA / 1.0));
        sourceLabel = 'telemetry';
      }
    }
    if (duty > 0.005) {
      const endTimeS = frame?.simTime ?? (telemetry.length > 0 ? telemetry[telemetry.length - 1].t : undefined);
      const edges = buildPwmFallbackEdges(duty, { endTimeS, freqHz: options.pwmFreqHz ?? 490 });
      if (edges.length >= 3) {
        out.pwm = {
          edges,
          label: `Derived from ${sourceLabel} (${Math.round(duty * 100)}% duty)`,
        };
      }
    }
  }

  return out;
}

function envValuesFromArena(env: ArenaSpec['environment'] | undefined): Partial<Record<SimEnvKey, number>> {
  const out: Partial<Record<SimEnvKey, number>> = {};
  if (!env) return out;
  for (const key of SCALAR_ENV_KEYS) {
    const value = env[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  if (typeof env.water?.rain === 'number' && Number.isFinite(env.water.rain)) out.rain = env.water.rain;
  if (typeof env.water?.levelM === 'number' && Number.isFinite(env.water.levelM)) out.waterLevel = env.water.levelM;
  return out;
}

/**
 * Main-thread store + Web Worker client for the Sandbox physics engine.
 * Frame updates are delivered through `subscribeTick` (throttled to React
 * consumers) so the 60 Hz stream never re-renders the whole editor.
 */
export class SimEngineClient {
  private worker: Worker | null = null;
  private disposed = false;

  latestFrame: SimFrame | null = null;
  telemetry: TelemetrySample[] = [];
  logicEdges: Record<string, PinEdge[]> = {};
  manualControl: ManualControlState = createEmptyManualControl();
  /** UART output emitted by the simulated MCU (RX in the serial monitor). */
  serial: SerialEntry[] = [];
  /** Lines sent from the UI into the simulated MCU UART RX buffer (TX in the serial monitor). */
  serialTx: SerialEntry[] = [];
  brownoutEvents: BrownoutEvent[] = [];
  goal = { x: 1.5, y: 0 };
  tick = 0;
  stateVersion = 0;
  state: SimUiState = {
    status: 'idle',
    error: null,
    paused: false,
    timeScale: 1,
    initialSoc: 0.85,
    randomization: false,
    lowPower: false,
    controllerMode: 'firmware',
    manualControl: createEmptyManualControl(),
    arena: null,
    sensorValues: {},
    envValues: {},
    injectedFaults: {},
    manifest: null,
    baseManifest: null,
    firmware: { loaded: false, running: false },
    policy: { loaded: false },
    physics: null,
    stepHz: STEP_HZ,
    clientBackend: null,
    gpuRaycast: '',
  };

  private tickListeners = new Set<() => void>();
  private stateListeners = new Set<() => void>();
  private prevBrownout = false;
  private prevResetCount = 0;

  subscribeTick = (fn: () => void): (() => void) => {
    this.tickListeners.add(fn);
    return () => this.tickListeners.delete(fn);
  };

  subscribeState = (fn: () => void): (() => void) => {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  };

  getTick = (): number => this.tick;
  getStateVersion = (): number => this.stateVersion;

  getManualControl(): ManualControlState {
    return {
      drive: this.manualControl.drive ? { ...this.manualControl.drive } : null,
      motors: { ...this.manualControl.motors },
      servos: { ...this.manualControl.servos },
      pumps: { ...this.manualControl.pumps },
      relays: { ...this.manualControl.relays },
      buttons: { ...this.manualControl.buttons },
    };
  }

  private commitManualControl(next: ManualControlState): void {
    this.manualControl = next;
    const snapshot = this.getManualControl();
    this.setState({ manualControl: snapshot });
    this.post({ type: 'setManualControl', state: snapshot });
  }

  getInstrumentChannels(): InstrumentChannelInput[] {
    return deriveInstrumentChannels(this.telemetry);
  }

  getInstrumentLogic(options?: { uartBaud?: number; pwmFreqHz?: number }): InstrumentLogicInput {
    return deriveInstrumentLogic(this.logicEdges, this.latestFrame, this.telemetry, this.state.manifest, options);
  }

  private emitTick(): void {
    this.tick++;
    for (const fn of this.tickListeners) fn();
  }

  private setState(patch: Partial<SimUiState>): void {
    this.state = { ...this.state, ...patch };
    this.stateVersion++;
    for (const fn of this.stateListeners) fn();
  }

  private ensureWorker(): Worker {
    if (this.disposed) throw new Error('Simulation engine disposed');
    if (!this.worker) {
      const w = new Worker(new URL('./SimWorker.ts', import.meta.url), { type: 'module', name: 'breadbox-sim' });
      w.onmessage = (ev: MessageEvent) => this.handleMessage(ev.data as FromWorker);
      w.onmessageerror = () => {
        if (this.disposed) return;
        this.setState({ status: 'error', error: 'Simulation worker message could not be deserialized' });
      };
      w.onerror = (ev: ErrorEvent) => {
        if (this.disposed) return;
        this.setState({ status: 'error', error: ev.message || 'Simulation worker crashed' });
      };
      this.worker = w;
    }
    return this.worker;
  }

  private post(msg: ToWorker, transfer?: Transferable[]): void {
    this.ensureWorker().postMessage(msg, transfer ?? []);
  }

  // ── Lifecycle / manifest ───────────────────────────────────────────────────

  init(manifest: DigitalTwinManifest, doc: any, catalogParts: any[], options: { initialSoc?: number; timeScale?: number; paused?: boolean; randomization?: boolean; lowPower?: boolean } = {}): void {
    if (this.disposed) this.revive();
    const soc = options.initialSoc ?? this.state.initialSoc;
    const scale = options.timeScale ?? this.state.timeScale;
    const rand = options.randomization ?? this.state.randomization;
    const lowPower = options.lowPower ?? this.state.lowPower;
    this.latestFrame = null;
    this.telemetry = [];
    this.logicEdges = {};
    this.manualControl = createEmptyManualControl();
    this.serial = [];
    this.serialTx = [];
    this.brownoutEvents = [];
    this.prevBrownout = false;
    this.prevResetCount = 0;
    const normalizedArena: ArenaSpec = { ...manifest.arena, environment: normalizeEnvironment(manifest.arena.environment) };
    this.setState({
      status: 'loading',
      error: null,
      paused: !!options.paused,
      initialSoc: soc,
      timeScale: scale,
      randomization: rand,
      lowPower,
      arena: normalizedArena,
      sensorValues: {},
      envValues: envValuesFromArena(normalizedArena.environment),
      injectedFaults: {},
      manifest,
      baseManifest: manifest,
      firmware: { loaded: false, running: false },
      policy: { loaded: false },
      controllerMode: 'firmware',
      manualControl: createEmptyManualControl(),
    });
    this.post({
      type: 'init',
      manifest,
      arena: normalizedArena,
      doc,
      catalogParts,
      options: { initialSoc: soc, timeScale: scale, paused: !!options.paused, domainRandomization: rand, seed: 1, lowPower },
    });
  }

  loadTwin(manifest: DigitalTwinManifest, doc: any, catalogParts: any[], keepArena: boolean): void {
    if (this.disposed) this.revive();
    this.logicEdges = {};
    const emptyManual = createEmptyManualControl();
    this.manualControl = emptyManual;
    this.setState({ status: 'loading', manifest, baseManifest: manifest, manualControl: emptyManual, ...(keepArena ? {} : { arena: manifest.arena }) });
    this.post({ type: 'loadTwin', manifest, doc, catalogParts, keepArena });
  }

  setClientBackend(backend: 'webgpu' | 'webgl2', gpuRaycast: string): void {
    if (this.state.clientBackend === backend && this.state.gpuRaycast === gpuRaycast) return;
    this.setState({ clientBackend: backend, gpuRaycast });
  }

  setArena(arena: ArenaSpec, opts: { keepState?: boolean } = {}): void {
    const nextArena: ArenaSpec = { ...arena, environment: normalizeEnvironment(arena.environment) };
    this.setState({ arena: nextArena });
    this.post({ type: 'setArena', arena: nextArena, keepState: opts.keepState !== false });
  }

  /** Set a simulated physical environment reading (0..1) for an IoT sensor component. */
  setSensorValue(sensorId: string, normalized: number): void {
    const v = Math.max(0, Math.min(1, Number.isFinite(normalized) ? normalized : 0.5));
    this.setState({ sensorValues: { ...this.state.sensorValues, [sensorId]: v } });
    this.post({ type: 'setSensorValue', sensorId, normalized: v });
  }

  /** Clear a manual sensor override so the sensor returns to Auto world coupling. */
  clearSensorOverride(componentId: string): void {
    const next = { ...this.state.sensorValues };
    let changed = false;
    if (componentId in next) {
      delete next[componentId];
      changed = true;
    }
    const sensors = this.state.manifest?.sensors ?? [];
    for (const s of sensors) {
      if (s.id === componentId || s.componentId === componentId) {
        if (s.id in next) { delete next[s.id]; changed = true; }
        if (s.componentId in next) { delete next[s.componentId]; changed = true; }
      }
    }
    if (changed) this.setState({ sensorValues: next });
    this.post({ type: 'clearSensorOverride', componentId });
  }

  /** Update a single global environment variable and clear conflicting sensor overrides so Auto coupling takes effect. */
  setEnvKey(key: SimEnvKey, value: number): void {
    const v = envKeyClamp(key, value);
    const nextEnvValues = { ...this.state.envValues, [key]: v };
    const nextSensorValues = { ...this.state.sensorValues };
    for (const s of this.state.manifest?.sensors ?? []) {
      if (sensorMatchesEnvKey(s, key)) {
        delete nextSensorValues[s.id];
        delete nextSensorValues[s.componentId];
      }
    }
    let nextArena = this.state.arena;
    if (nextArena) {
      nextArena = structuredClone(nextArena);
      const env = normalizeEnvironment(nextArena.environment);
      nextArena.environment = applyEnvKeyToEnvironment(env, key, v);
    }
    this.setState({ envValues: nextEnvValues, sensorValues: nextSensorValues, ...(nextArena ? { arena: nextArena } : {}) });
    this.post({ type: 'setEnvKey', key, value: v });
  }

  /** Inject or clear a fault on a component ('open' | 'short_gnd' | 'stuck' | 'rail_sag' | 'stall'). */
  setFault(componentId: string, fault: SimFaultSpec | null): void {
    const next = { ...this.state.injectedFaults };
    if (fault === null) delete next[componentId];
    else next[componentId] = { ...fault };
    this.setState({ injectedFaults: next });
    this.post({ type: 'setFault', componentId, fault });
  }

  /** Apply a map of sensor overrides (e.g. from the agent's set_sim_environment tool). */
  applySensorValues(values: Record<string, number>): void {
    for (const [sensorId, raw] of Object.entries(values ?? {})) {
      const v = Math.max(0, Math.min(1, Number.isFinite(Number(raw)) ? Number(raw) : 0.5));
      this.setState({ sensorValues: { ...this.state.sensorValues, [sensorId]: v } });
      this.post({ type: 'setSensorValue', sensorId, normalized: v });
    }
  }

  reset(opts: { initialSoc?: number; seed?: number } = {}): void {
    this.telemetry = [];
    this.logicEdges = {};
    this.serialTx = [];
    const emptyManual = createEmptyManualControl();
    this.manualControl = emptyManual;
    this.brownoutEvents = [];
    this.prevBrownout = false;
    this.prevResetCount = 0;
    this.setState({ manualControl: emptyManual });
    this.post({ type: 'reset', ...opts });
  }

  /** True after dispose(); init()/loadTwin() can revive the client (e.g. HMR remounts). */
  isDisposed(): boolean {
    return this.disposed;
  }

  /** Recreate the worker after a dispose without losing store subscribers. */
  revive(): void {
    if (!this.disposed) return;
    this.disposed = false;
    this.worker = null;
    this.latestFrame = null;
    this.setState({
      status: 'idle',
      error: null,
      manifest: null,
      baseManifest: null,
      firmware: { loaded: false, running: false },
      policy: { loaded: false },
    });
  }

  dispose(): void {
    this.disposed = true;
    const w = this.worker;
    this.worker = null;
    if (w) {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      try {
        w.terminate();
      } catch {
        /* ignore */
      }
    }
    // Keep subscribers attached so a revived client (Vite HMR / error-boundary
    // retry) continues to notify the same React tree after init()/loadTwin().
  }

  // ── Controls ───────────────────────────────────────────────────────────────

  setPaused(paused: boolean): void {
    if (this.state.paused === paused) return;
    this.setState({ paused });
    this.post({ type: 'setPaused', paused });
  }

  togglePlay(): void {
    this.setPaused(!this.state.paused);
  }

  stepOnce(steps = 4): void {
    this.post({ type: 'stepOnce', steps });
  }

  /**
   * Send a line to the simulated MCU UART RX buffer so firmware `Serial.available()` /
   * `Serial.read()` receives it. A trailing newline is appended when missing, matching
   * the HIL WebSerial send path and line-based `readStringUntil('\n')` parsers.
   */
  sendSerialToMcu(text: string): boolean {
    const raw = String(text ?? '').replace(/[\r\n]+$/g, '');
    if (!raw.trim()) return false;
    const payload = `${raw}\n`;
    const t = this.latestFrame?.simTime ?? 0;
    this.serialTx.push({ t, text: raw, tone: 'info' });
    if (this.serialTx.length > MAX_SERIAL) this.serialTx.splice(0, this.serialTx.length - MAX_SERIAL);
    this.post({ type: 'serialToMcu', text: payload });
    this.emitTick();
    return true;
  }

  setTimeScale(scale: number): void {
    const s = Math.max(0.25, Math.min(4, scale));
    this.setState({ timeScale: s });
    this.post({ type: 'setTimeScale', scale: s });
  }

  setInitialSoc(soc: number): void {
    const s = Math.max(0, Math.min(1, soc));
    this.setState({ initialSoc: s });
    this.post({ type: 'setInitialSoc', soc: s });
  }

  setRandomization(enabled: boolean, seed?: number): void {
    // The worker rebuilds the runtime and clears manual controls for this setting.
    const manualControl = createEmptyManualControl();
    this.manualControl = manualControl;
    this.setState({ randomization: enabled, manualControl });
    this.post({ type: 'setRandomization', enabled, ...(seed !== undefined ? { seed } : {}) });
  }

  setLowPower(enabled: boolean): void {
    this.setState({ lowPower: enabled });
    this.post({ type: 'setLowPower', enabled });
  }

  setFirmware(payload: { hexBase64?: string; board: string; entry?: string; error?: string }): void {
    this.setState({ firmware: { loaded: false, running: false, board: payload.board, entry: payload.entry, ...(payload.error ? { error: payload.error } : {}) } });
    this.post({ type: 'setFirmware', ...payload });
  }

  loadPolicy(onnx: ArrayBuffer, spec: PolicySpec, opts?: { source?: 'bundled' | 'uploaded'; autoActivate?: boolean }): void {
    this.post({ type: 'loadPolicy', onnx, spec, ...(opts?.source ? { source: opts.source } : {}), ...(opts?.autoActivate !== undefined ? { autoActivate: opts.autoActivate } : {}) }, [onnx]);
  }

  loadPolicyFromUrl(policyUrl: string, policySpecUrl: string, opts?: { autoActivate?: boolean }): void {
    this.setState({
      policy: {
        ...this.state.policy,
        source: 'bundled',
        policyUrl,
        policySpecUrl,
        warning: undefined,
      },
    });
    this.post({
      type: 'loadPolicyFromUrl',
      policyUrl,
      policySpecUrl,
      autoActivate: opts?.autoActivate !== false,
    });
  }

  clearPolicy(): void {
    this.post({ type: 'clearPolicy' });
  }

  setController(mode: ControllerMode): void {
    const leavingManual = this.state.controllerMode === 'manual' && mode !== 'manual';
    if (leavingManual && this.manualControl.drive) {
      // Stop differential drive cleanly when leaving manual mode while keeping buttons independent.
      this.commitManualControl({ ...this.manualControl, drive: null });
    }
    this.setState({ controllerMode: mode });
    this.post({ type: 'setController', mode });
  }

  setManualDrive(left: number, right: number): void {
    const drive = clampManualDrive(left, right);
    this.commitManualControl({ ...this.manualControl, drive });
  }

  setManualMotorDuty(motorId: string, duty: number | null): void {
    const motors = { ...this.manualControl.motors };
    if (duty === null) {
      delete motors[motorId];
    } else {
      motors[motorId] = Number.isFinite(duty) ? Math.max(-1, Math.min(1, duty)) : 0;
    }
    this.commitManualControl({ ...this.manualControl, motors });
  }

  setManualServo(servoId: string, deg: number | null): void {
    const servos = { ...this.manualControl.servos };
    if (deg === null) {
      delete servos[servoId];
    } else {
      servos[servoId] = Number.isFinite(deg) ? Math.max(0, Math.min(180, deg)) : 90;
    }
    this.commitManualControl({ ...this.manualControl, servos });
  }

  setManualPump(pumpId: string, on: boolean | null): void {
    const pumps = { ...this.manualControl.pumps };
    if (on === null) {
      delete pumps[pumpId];
    } else {
      pumps[pumpId] = !!on;
    }
    this.commitManualControl({ ...this.manualControl, pumps });
  }

  setManualRelay(relayId: string, on: boolean | null): void {
    const relays = { ...this.manualControl.relays };
    if (on === null) {
      delete relays[relayId];
    } else {
      relays[relayId] = !!on;
    }
    this.commitManualControl({ ...this.manualControl, relays });
  }

  setManualButton(componentId: string, pressed: boolean): void {
    const buttons = { ...this.manualControl.buttons, [componentId]: !!pressed };
    this.commitManualControl({ ...this.manualControl, buttons });
  }

  clearManualControls(): void {
    this.commitManualControl(createEmptyManualControl());
  }

  poke(point: [number, number, number], dir: [number, number, number], magnitude: number): void {
    this.post({ type: 'poke', point, dir, magnitude });
  }

  setButton(componentId: string, pressed: boolean): void {
    this.post({ type: 'setButton', componentId, pressed });
  }

  setGoal(x: number, y: number): void {
    this.goal = { x, y };
    this.post({ type: 'setGoal', x, y });
  }

  /** Apply a staged agent command using the same controls as the Simulate UI. */
  applyAgentControl(command: AgentSimulationCommand): void {
    if (command.action === 'reset') {
      this.reset({ ...(command.initialSoc !== undefined ? { initialSoc: command.initialSoc } : {}) });
    } else if (command.initialSoc !== undefined) {
      this.setInitialSoc(command.initialSoc);
    }
    if (command.randomization !== undefined) this.setRandomization(command.randomization);
    if (command.lowPower !== undefined) this.setLowPower(command.lowPower);
    if (command.timeScale !== undefined) this.setTimeScale(command.timeScale);

    if (command.clearManual) this.clearManualControls();
    const hasManualOutput = command.drive !== undefined ||
      Object.keys(command.motors ?? {}).length > 0 ||
      Object.keys(command.servos ?? {}).length > 0 ||
      Object.keys(command.pumps ?? {}).length > 0 ||
      Object.keys(command.relays ?? {}).length > 0;
    if (hasManualOutput && command.controllerMode === undefined && this.state.controllerMode !== 'manual') {
      this.setController('manual');
    }
    if (command.controllerMode !== undefined) this.setController(command.controllerMode);
    if (command.drive) this.setManualDrive(command.drive.left, command.drive.right);
    if (command.drive === null && this.manualControl.drive) {
      this.commitManualControl({ ...this.manualControl, drive: null });
    }
    for (const [id, duty] of Object.entries(command.motors ?? {})) this.setManualMotorDuty(id, duty);
    for (const [id, deg] of Object.entries(command.servos ?? {})) this.setManualServo(id, deg);
    for (const [id, on] of Object.entries(command.pumps ?? {})) this.setManualPump(id, on);
    for (const [id, on] of Object.entries(command.relays ?? {})) this.setManualRelay(id, on);
    for (const [id, pressed] of Object.entries(command.buttons ?? {})) this.setManualButton(id, pressed);

    if (command.clearFaults) {
      for (const id of Object.keys(this.state.injectedFaults)) this.setFault(id, null);
    }
    for (const [id, fault] of Object.entries(command.faults ?? {})) this.setFault(id, fault);
    if (command.goal) this.setGoal(command.goal.x, command.goal.y);

    if (command.action === 'play') this.setPaused(false);
    if (command.action === 'pause') this.setPaused(true);
    if (command.action === 'step') {
      this.setPaused(true);
      this.stepOnce(command.steps ?? 4);
    }
  }

  /** Arrange the robot in 3D space (x/y/z in m, yaw/pitch/roll in rad) and optionally teleport it there. */
  setSpawnPose(
    spawn: { x: number; y: number; yaw: number; z?: number; pitch?: number; roll?: number },
    teleport = true,
  ): void {
    const arena = this.state.arena;
    if (arena) {
      const next = structuredClone(arena);
      next.spawn = {
        x: Number.isFinite(spawn.x) ? spawn.x : next.spawn.x,
        y: Number.isFinite(spawn.y) ? spawn.y : next.spawn.y,
        yaw: Number.isFinite(spawn.yaw) ? spawn.yaw : next.spawn.yaw,
        ...(spawn.z !== undefined ? { z: Math.max(0, Math.min(10, spawn.z)) } : next.spawn.z !== undefined ? { z: next.spawn.z } : {}),
        ...(spawn.pitch !== undefined ? { pitch: spawn.pitch } : next.spawn.pitch !== undefined ? { pitch: next.spawn.pitch } : {}),
        ...(spawn.roll !== undefined ? { roll: spawn.roll } : next.spawn.roll !== undefined ? { roll: next.spawn.roll } : {}),
      };
      this.setState({ arena: next });
      this.post({ type: 'setSpawnPose', spawn: next.spawn, teleport });
    } else {
      this.post({ type: 'setSpawnPose', spawn, teleport });
    }
  }

  /** Update physical environment effects (light, water, rain, wind, temperature, sensors) on the live arena. */
  setEnvironment(patch: NonNullable<ArenaSpec['environment']>): void {
    const arena = this.state.arena;
    if (!arena) return;
    const prev = normalizeEnvironment(arena.environment);
    const patchRecord = patch as Record<string, unknown>;
    const nextEnv: NonNullable<ArenaSpec['environment']> = {
      ...prev,
      ...patch,
      ...(patch.wind || prev.wind
        ? {
            wind: {
              speedMps: patch.wind?.speedMps ?? prev.wind?.speedMps ?? 0,
              dirDeg: patch.wind?.dirDeg ?? prev.wind?.dirDeg ?? 0,
              gustiness: patch.wind?.gustiness ?? prev.wind?.gustiness ?? 0.2,
            },
          }
        : {}),
      ...(patch.water || prev.water
        ? {
            water: {
              enabled: patch.water?.enabled ?? prev.water?.enabled ?? false,
              levelM: patch.water?.levelM ?? prev.water?.levelM ?? 0.12,
              rain: patch.water?.rain ?? prev.water?.rain ?? 0,
              flowX: patch.water?.flowX ?? prev.water?.flowX ?? 0,
              flowY: patch.water?.flowY ?? prev.water?.flowY ?? 0,
            },
          }
        : {}),
    };
    // Clamp every scalar key that was explicitly supplied in this patch.
    for (const key of SCALAR_ENV_KEYS) {
      const raw = patchRecord[key];
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        (nextEnv as Record<string, unknown>)[key] = envKeyClamp(key, raw);
      }
    }
    if (nextEnv.water) {
      nextEnv.water.rain = envKeyClamp('rain', nextEnv.water.rain ?? 0);
      nextEnv.water.levelM = envKeyClamp('waterLevel', nextEnv.water.levelM ?? 0.12);
    }
    // Manual light (no solar config) clears the solar snapshot so the slider wins.
    if (patch.light !== undefined && patch.solar === undefined && patch.sun === undefined) {
      delete nextEnv.solar;
      delete nextEnv.sun;
    }
    // If a solar clock config was supplied without a computed snapshot, derive sun + light now.
    if (patch.solar && !patch.sun) {
      const sun = computeSunState({ ...prev.solar, ...patch.solar });
      nextEnv.sun = sun;
      nextEnv.light = sun.light;
    }
    const next = structuredClone(arena);
    next.environment = nextEnv;
    // Clear conflicting manual sensor overrides so global environment sliders always take effect.
    const nextSensorValues = { ...this.state.sensorValues };
    const nextEnvValues = { ...this.state.envValues };
    const clearKeys = new Set<SimEnvKey>();
    for (const key of SCALAR_ENV_KEYS) {
      const raw = patchRecord[key];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      const nextVal = nextEnv[key];
      if (nextVal !== undefined && nextVal !== prev[key]) {
        clearKeys.add(key);
        nextEnvValues[key] = nextVal;
      }
    }
    if (patch.solar && !patch.sun) {
      clearKeys.add('light');
      if (nextEnv.light !== undefined) nextEnvValues.light = nextEnv.light;
    }
    if (patch.water?.rain !== undefined && nextEnv.water?.rain !== prev.water?.rain) {
      clearKeys.add('rain');
      if (nextEnv.water?.rain !== undefined) nextEnvValues.rain = nextEnv.water.rain;
    }
    if (patch.water?.levelM !== undefined && nextEnv.water?.levelM !== prev.water?.levelM) {
      clearKeys.add('waterLevel');
      if (nextEnv.water?.levelM !== undefined) nextEnvValues.waterLevel = nextEnv.water.levelM;
    }
    if (patch.water?.enabled !== undefined && nextEnv.water?.enabled !== prev.water?.enabled) {
      clearKeys.add('waterLevel');
    }
    if (clearKeys.size > 0) {
      for (const s of this.state.manifest?.sensors ?? []) {
        if ([...clearKeys].some((k) => sensorMatchesEnvKey(s, k))) {
          delete nextSensorValues[s.id];
          delete nextSensorValues[s.componentId];
        }
      }
    }
    this.setState({ arena: next, sensorValues: nextSensorValues, envValues: nextEnvValues });
    // Environment-only patch: avoid recompiling the MuJoCo model on every slider move.
    this.post({ type: 'setEnvironment', environment: nextEnv });
  }

  /**
   * Move the virtual sun clock. Computes altitude/azimuth/irradiance/lux with
   * `suncalc`, writes `environment.sun` + `environment.light`, and clears
   * conflicting manual light overrides so LDR/light sensors follow the sun.
   */
  setSolarTime(input: SolarClockInput = {}): void {
    const arena = this.state.arena;
    if (!arena) return;
    const prev = normalizeEnvironment(arena.environment);
    const prevSolar = prev.solar ?? {};
    const merged: SolarClockInput = {
      latitudeDeg: input.latitudeDeg ?? prevSolar.latitudeDeg,
      longitudeDeg: input.longitudeDeg ?? prevSolar.longitudeDeg,
      timeOfDayH: input.timeOfDayH ?? prevSolar.timeOfDayH ?? 12,
      ...(input.date ?? prevSolar.date ? { date: input.date ?? prevSolar.date } : {}),
      ...(input.utcOffsetMin ?? prevSolar.utcOffsetMin ? { utcOffsetMin: input.utcOffsetMin ?? prevSolar.utcOffsetMin } : {}),
      cloudTransmission: input.cloudTransmission ?? prevSolar.cloudTransmission ?? 1,
    };
    const sun = computeSunState(merged);
    const dateStr = merged.date instanceof Date ? merged.date.toISOString() : merged.date;
    // The sun control always takes over from manual LDR/light overrides, even if
    // two adjacent clock times happen to normalize to the same light value.
    const nextSensorValues = { ...this.state.sensorValues };
    for (const s of this.state.manifest?.sensors ?? []) {
      if (sensorMatchesEnvKey(s, 'light')) {
        delete nextSensorValues[s.id];
        delete nextSensorValues[s.componentId];
      }
    }
    this.setState({ sensorValues: nextSensorValues });
    this.setEnvironment({
      ...prev,
      solar: {
        latitudeDeg: merged.latitudeDeg,
        longitudeDeg: merged.longitudeDeg,
        timeOfDayH: merged.timeOfDayH,
        ...(dateStr ? { date: dateStr } : {}),
        ...(merged.utcOffsetMin !== undefined ? { utcOffsetMin: merged.utcOffsetMin } : {}),
        cloudTransmission: merged.cloudTransmission,
      },
      sun,
      light: sun.light,
    });
  }

  // ── Worker messages ────────────────────────────────────────────────────────

  private handleMessage(msg: FromWorker): void {
    if (this.disposed) return;
    switch (msg.type) {
      case 'ready': {
        const keepArena = this.state.arena ?? msg.arena;
        this.setState({
          status: 'ready',
          error: null,
          arena: msg.arena,
          manifest: msg.manifest,
          envValues: envValuesFromArena(msg.arena.environment),
          physics: 'mujoco-wasm',
          stepHz: msg.stepHz,
        });
        void keepArena;
        break;
      }
      case 'frame': {
        const f = msg.frame;
        this.latestFrame = f;
        if (f.telemetry.length) {
          for (const s of f.telemetry) this.telemetry.push(s);
          if (this.telemetry.length > MAX_TELEMETRY) this.telemetry.splice(0, this.telemetry.length - MAX_TELEMETRY);
        }
        if (f.pinEdges) {
          for (const [pin, edges] of Object.entries(f.pinEdges)) {
            if (!edges || edges.length === 0) continue;
            let buf = this.logicEdges[pin];
            if (!buf) {
              buf = [];
              this.logicEdges[pin] = buf;
            }
            for (const e of edges) buf.push(e);
            if (buf.length > MAX_LOGIC_EDGES_PER_CHANNEL) {
              buf.splice(0, buf.length - MAX_LOGIC_EDGES_PER_CHANNEL);
            }
          }
        }
        if (f.serial.length) {
          for (const line of f.serial) {
            const tone: SerialEntry['tone'] = /brownout|reset|error/i.test(line) ? 'warn' : /fail|crash/i.test(line) ? 'err' : undefined;
            this.serial.push({ t: f.simTime, text: line, ...(tone ? { tone } : {}) });
          }
          if (this.serial.length > MAX_SERIAL) this.serial.splice(0, this.serial.length - MAX_SERIAL);
        }
        // Brownout events: rising edge of the rail fault, plus MCU reset counter bumps.
        if (f.electrical.brownout && !this.prevBrownout) {
          const entry = Object.entries(f.electrical.rails).find(([, r]) => r.brownout);
          if (entry) {
            this.brownoutEvents.push({ t: f.simTime, railNet: entry[0], railV: entry[1].voltageV, thresholdV: entry[1].brownoutV });
            if (this.brownoutEvents.length > 60) this.brownoutEvents.shift();
          }
        }
        this.prevBrownout = f.electrical.brownout;
        if (f.controller.brownoutResets !== this.prevResetCount) this.prevResetCount = f.controller.brownoutResets;
        // Rare state sync
        const nextMode = f.controller.mode;
        const fwChanged =
          f.controller.firmwareLoaded !== this.state.firmware.loaded ||
          f.controller.firmwareRunning !== this.state.firmware.running ||
          (f.controller.firmwareError ?? undefined) !== this.state.firmware.error;
        const polChanged = f.controller.policyLoaded !== this.state.policy.loaded || (f.controller.policyName ?? undefined) !== this.state.policy.name;
        if (nextMode !== this.state.controllerMode || fwChanged || polChanged) {
          this.setState({
            controllerMode: nextMode,
            firmware: {
              ...this.state.firmware,
              loaded: f.controller.firmwareLoaded,
              running: f.controller.firmwareRunning,
              ...(f.controller.firmwareError !== undefined ? { error: f.controller.firmwareError } : { error: undefined }),
            },
            policy: { ...this.state.policy, loaded: f.controller.policyLoaded, ...(f.controller.policyName ? { name: f.controller.policyName } : {}) },
          });
        }
        this.emitTick();
        break;
      }
      case 'status': {
        if (msg.status === 'error') this.setState({ error: msg.message ?? 'Simulation error' });
        break;
      }
      case 'error': {
        this.setState({
          ...(this.state.status === 'loading' ? { status: 'error' as const } : {}),
          error: msg.message,
        });
        break;
      }
      case 'policyLoaded': {
        this.setState({
          policy: {
            ...this.state.policy,
            loaded: true,
            name: msg.name,
            provider: msg.provider,
            ...(msg.actionType ? { actionType: msg.actionType } : {}),
            ...(msg.source ? { source: msg.source } : {}),
            ...(msg.warning ? { warning: msg.warning } : { warning: undefined }),
          },
          ...(msg.autoActivate === false ? {} : { controllerMode: 'policy' as const }),
        });
        break;
      }
      case 'policyCleared': {
        this.setState({ policy: { loaded: false } });
        break;
      }
      case 'firmwareLoaded': {
        this.setState({
          firmware: {
            loaded: msg.ok,
            running: msg.ok,
            board: msg.board,
            ...(msg.entry ? { entry: msg.entry } : {}),
            ...(msg.ok ? {} : { error: msg.message ?? 'Firmware failed to load' }),
          },
        });
        break;
      }
      case 'manifestCompiled':
        break;
      default:
        break;
    }
  }
}
