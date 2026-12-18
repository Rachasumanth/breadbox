import type { ArenaSpec, DigitalTwinManifest } from '@breadbox/digital-twin';
import {
  STEP_HZ,
  type ControllerMode,
  type FromWorker,
  type PolicySpec,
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
      w.onerror = (ev: ErrorEvent) => {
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

  reset(opts: { initialSoc?: number; seed?: number } = {}): void {
    this.telemetry = [];
    this.brownoutEvents = [];
    this.prevBrownout = false;
    this.prevResetCount = 0;
    this.post({ type: 'reset', ...opts });
  }

  dispose(): void {
    this.disposed = true;
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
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

  // ── Worker messages ────────────────────────────────────────────────────────

  private handleMessage(msg: FromWorker): void {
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
        this.setState({ error: msg.message });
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
