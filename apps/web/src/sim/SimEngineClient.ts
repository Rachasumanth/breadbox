import type { ArenaSpec, DigitalTwinManifest } from '@breadbox/digital-twin';
import {
  STEP_HZ,
  type ControllerMode,
  type FromWorker,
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
const MAX_SERIAL = 300;

function envClamp(key: SimEnvKey, raw: number): number {
  const v = Number.isFinite(raw) ? raw : 0;
  switch (key) {
    case 'light':
    case 'rain':
      return Math.max(0, Math.min(1, v));
    case 'humidity':
      return Math.max(0, Math.min(100, v));
    case 'temperatureC':
      return Math.max(-40, Math.min(85, v));
    case 'waterLevel':
      return Math.max(0, Math.min(5, v));
    case 'pressureHpa':
      return Math.max(300, Math.min(1100, v));
    case 'distanceM':
      return Math.max(0, Math.min(10, v));
  }
}

function sensorMatchesEnvKey(sensor: DigitalTwinManifest['sensors'][number], key: SimEnvKey): boolean {
  const name = String(sensor.params?.sensor ?? '').toLowerCase();
  switch (key) {
    case 'light':
      return /light|ldr|photo|lux|solar|sun|uv|bh1750/.test(name);
    case 'temperatureC':
      return /temp|dht|lm35|ds18|bme|bmp|therm|mpu/.test(name);
    case 'humidity':
      return /humid|dht|bme280|moisture|soil/.test(name);
    case 'rain':
      return /rain|water|flood|wet|moisture|soil/.test(name);
    case 'waterLevel':
      return /water|flood|level|submerg|liquid|soil|moisture/.test(name);
    case 'pressureHpa':
      return /press|bmp|bme|baro/.test(name);
    case 'distanceM':
      return sensor.type === 'ultrasonic' || /ultra|hc-sr04|vl53|tof|dist|lidar|range/.test(name);
  }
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
  serial: SerialEntry[] = [];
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
    const soc = options.initialSoc ?? this.state.initialSoc;
    const scale = options.timeScale ?? this.state.timeScale;
    const rand = options.randomization ?? this.state.randomization;
    const lowPower = options.lowPower ?? this.state.lowPower;
    this.latestFrame = null;
    this.telemetry = [];
    this.serial = [];
    this.brownoutEvents = [];
    this.prevBrownout = false;
    this.prevResetCount = 0;
    this.setState({
      status: 'loading',
      error: null,
      paused: !!options.paused,
      initialSoc: soc,
      timeScale: scale,
      randomization: rand,
      lowPower,
      arena: manifest.arena,
      sensorValues: {},
      envValues: {},
      injectedFaults: {},
      manifest,
      baseManifest: manifest,
      firmware: { loaded: false, running: false },
      policy: { loaded: false },
      controllerMode: 'firmware',
    });
    this.post({
      type: 'init',
      manifest,
      arena: manifest.arena,
      doc,
      catalogParts,
      options: { initialSoc: soc, timeScale: scale, paused: !!options.paused, domainRandomization: rand, seed: 1, lowPower },
    });
  }

  loadTwin(manifest: DigitalTwinManifest, doc: any, catalogParts: any[], keepArena: boolean): void {
    this.setState({ status: 'loading', manifest, baseManifest: manifest, ...(keepArena ? {} : { arena: manifest.arena }) });
    this.post({ type: 'loadTwin', manifest, doc, catalogParts, keepArena });
  }

  setClientBackend(backend: 'webgpu' | 'webgl2', gpuRaycast: string): void {
    if (this.state.clientBackend === backend && this.state.gpuRaycast === gpuRaycast) return;
    this.setState({ clientBackend: backend, gpuRaycast });
  }

  setArena(arena: ArenaSpec, opts: { keepState?: boolean } = {}): void {
    this.setState({ arena });
    this.post({ type: 'setArena', arena, keepState: opts.keepState !== false });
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
    const v = envClamp(key, value);
    const nextEnvValues = { ...this.state.envValues, [key]: v };
    const nextSensorValues = { ...this.state.sensorValues };
    for (const s of this.state.manifest?.sensors ?? []) {
      if (sensorMatchesEnvKey(s, key)) {
        delete nextSensorValues[s.id];
        delete nextSensorValues[s.componentId];
      }
    }
    let nextArena = this.state.arena;
    if (nextArena && (key === 'light' || key === 'temperatureC' || key === 'rain' || key === 'waterLevel')) {
      nextArena = structuredClone(nextArena);
      const env = nextArena.environment ? { ...nextArena.environment } : {};
      if (key === 'light') env.light = v;
      else if (key === 'temperatureC') env.temperatureC = v;
      else if (key === 'rain' || key === 'waterLevel') {
        const w = env.water ? { ...env.water } : { enabled: false, levelM: 0.12, rain: 0, flowX: 0, flowY: 0 };
        if (key === 'rain') w.rain = v;
        if (key === 'waterLevel') {
          w.levelM = v;
          if (v > 0) w.enabled = true;
        }
        env.water = w;
      }
      nextArena.environment = env;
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
    this.brownoutEvents = [];
    this.prevBrownout = false;
    this.prevResetCount = 0;
    this.post({ type: 'reset', ...opts });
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
    this.tickListeners.clear();
    this.stateListeners.clear();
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
    this.setState({ randomization: enabled });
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

  loadPolicy(onnx: ArrayBuffer, spec: PolicySpec): void {
    this.post({ type: 'loadPolicy', onnx, spec }, [onnx]);
  }

  clearPolicy(): void {
    this.post({ type: 'clearPolicy' });
  }

  setController(mode: ControllerMode): void {
    this.setState({ controllerMode: mode });
    this.post({ type: 'setController', mode });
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

  /** Update physical environment effects (light, water, rain, wind, temperature) on the live arena. */
  setEnvironment(patch: NonNullable<ArenaSpec['environment']>): void {
    const arena = this.state.arena;
    if (!arena) return;
    const prev = arena.environment ?? {};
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
    const next = structuredClone(arena);
    next.environment = nextEnv;
    // Clear conflicting manual sensor overrides so global environment sliders always take effect.
    const nextSensorValues = { ...this.state.sensorValues };
    const nextEnvValues = { ...this.state.envValues };
    const clearKeys: SimEnvKey[] = [];
    if (patch.light !== undefined) { clearKeys.push('light'); nextEnvValues.light = patch.light; }
    if (patch.temperatureC !== undefined) { clearKeys.push('temperatureC'); nextEnvValues.temperatureC = patch.temperatureC; }
    if (patch.water?.rain !== undefined) { clearKeys.push('rain'); nextEnvValues.rain = patch.water.rain; }
    if (patch.water?.levelM !== undefined) { clearKeys.push('waterLevel'); nextEnvValues.waterLevel = patch.water.levelM; }
    if (clearKeys.length > 0) {
      for (const s of this.state.manifest?.sensors ?? []) {
        if (clearKeys.some((k) => sensorMatchesEnvKey(s, k))) {
          delete nextSensorValues[s.id];
          delete nextSensorValues[s.componentId];
        }
      }
    }
    this.setState({ arena: next, sensorValues: nextSensorValues, envValues: nextEnvValues });
    this.post({ type: 'setArena', arena: next, keepState: true });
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
          policy: { loaded: true, name: msg.name, provider: msg.provider, ...(msg.warning ? { warning: msg.warning } : {}) },
          controllerMode: 'policy',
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
