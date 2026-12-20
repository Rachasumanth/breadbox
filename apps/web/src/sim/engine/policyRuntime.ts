import type { PolicyObsTerm, PolicySpec } from '../protocol';

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Resolve ordered observation terms from either `spec.obs` or `spec.obsLayout`. */
export function getPolicyObsTerms(spec: PolicySpec): PolicyObsTerm[] {
  if (Array.isArray(spec.obs) && spec.obs.length > 0) return spec.obs;
  if (Array.isArray(spec.obsLayout) && spec.obsLayout.length > 0) {
    return spec.obsLayout.map((item, idx) =>
      typeof item === 'string'
        ? { name: item, index: idx }
        : { name: item.name, scale: item.scale, clip: item.clip, index: item.index ?? idx },
    );
  }
  return [];
}

/**
 * Normalize legacy rover `policy.json` and newer `servo_joints` policy JSON specs
 * into a single canonical `PolicySpec` shape without dropping unknown metadata.
 */
export function normalizePolicySpec(raw: unknown): PolicySpec {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const actionObj = (obj.action && typeof obj.action === 'object' ? obj.action : {}) as Record<string, any>;
  const rawType = actionObj.type;
  const type = rawType === 'servo_joints' || rawType === 'duty' ? rawType : 'differential_drive';
  const obsTerms = Array.isArray(obj.obs) && obj.obs.length > 0
    ? obj.obs.map((t: any, idx: number) =>
        typeof t === 'string'
          ? { name: t, index: idx }
          : { name: String(t?.name ?? ''), scale: typeof t?.scale === 'number' ? t.scale : undefined, clip: typeof t?.clip === 'number' ? t.clip : undefined, index: typeof t?.index === 'number' ? t.index : idx },
      )
    : Array.isArray(obj.obsLayout) && obj.obsLayout.length > 0
      ? obj.obsLayout.map((t: any, idx: number) =>
          typeof t === 'string'
            ? { name: t, index: idx }
            : { name: String(t?.name ?? ''), scale: typeof t?.scale === 'number' ? t.scale : undefined, clip: typeof t?.clip === 'number' ? t.clip : undefined, index: typeof t?.index === 'number' ? t.index : idx },
        )
      : [];
  const controlHz =
    typeof obj.controlHz === 'number' && Number.isFinite(obj.controlHz) && obj.controlHz > 0
      ? obj.controlHz
      : typeof actionObj.controlHz === 'number' && Number.isFinite(actionObj.controlHz) && actionObj.controlHz > 0
        ? actionObj.controlHz
        : 20;
  return {
    ...(typeof obj.schemaVersion === 'string' ? { schemaVersion: obj.schemaVersion } : {}),
    ...(typeof obj.id === 'string' ? { id: obj.id } : {}),
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : typeof obj.id === 'string' ? obj.id : 'ONNX Policy',
    obs: obsTerms,
    ...(Array.isArray(obj.obsLayout) ? { obsLayout: obj.obsLayout } : {}),
    obsDim: typeof obj.obsDim === 'number' && Number.isFinite(obj.obsDim) ? obj.obsDim : obsTerms.length,
    actionDim:
      typeof obj.actionDim === 'number' && Number.isFinite(obj.actionDim)
        ? obj.actionDim
        : Array.isArray(actionObj.jointNames)
          ? actionObj.jointNames.length
          : 2,
    action: {
      type,
      scale: typeof actionObj.scale === 'number' && Number.isFinite(actionObj.scale) ? actionObj.scale : 1,
      ...(typeof actionObj.defaultServoDeg === 'number' ? { defaultServoDeg: actionObj.defaultServoDeg } : {}),
      ...(Array.isArray(actionObj.jointNames) ? { jointNames: actionObj.jointNames.map(String) } : {}),
      ...(actionObj.neutralDeg !== undefined ? { neutralDeg: actionObj.neutralDeg } : {}),
      ...(actionObj.rangeDeg !== undefined ? { rangeDeg: actionObj.rangeDeg } : {}),
      ...(actionObj.minDeg !== undefined ? { minDeg: actionObj.minDeg } : {}),
      ...(actionObj.maxDeg !== undefined ? { maxDeg: actionObj.maxDeg } : {}),
      controlHz,
      ...(typeof actionObj.gaitHz === 'number' ? { gaitHz: actionObj.gaitHz } : {}),
    },
    controlHz,
    ...(typeof obj.inputName === 'string' ? { inputName: obj.inputName } : {}),
    ...(typeof obj.outputName === 'string' ? { outputName: obj.outputName } : {}),
    ...(Array.isArray(obj.hidden) ? { hidden: obj.hidden } : {}),
    ...(typeof obj.task === 'string' ? { task: obj.task } : {}),
    ...(typeof obj.trainedSteps === 'number' ? { trainedSteps: obj.trainedSteps } : {}),
    ...(typeof obj.gaitHz === 'number' ? { gaitHz: obj.gaitHz } : {}),
    ...(Array.isArray(obj.obsMean) ? { obsMean: obj.obsMean } : {}),
    ...(Array.isArray(obj.obsStd) ? { obsStd: obj.obsStd } : {}),
    ...(obj.metrics && typeof obj.metrics === 'object' ? { metrics: obj.metrics } : {}),
  };
}

export interface ServoJointActionTarget {
  jointName: string;
  action: number;
  targetDeg: number;
  targetRad: number;
}

function pickNumberOrArray(v: number | number[] | undefined, idx: number, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && typeof v[idx] === 'number' && Number.isFinite(v[idx])) return v[idx];
  return fallback;
}

/**
 * Map normalized ONNX policy actions in [-1, 1] into servo target angles (deg & rad)
 * relative to neutralDeg (90° default).
 */
export function mapServoJointActions(
  spec: PolicySpec,
  rawAct: ArrayLike<number>,
  fallbackJointNames: readonly string[] = [],
): ServoJointActionTarget[] {
  const names =
    Array.isArray(spec.action?.jointNames) && spec.action.jointNames.length > 0
      ? spec.action.jointNames
      : fallbackJointNames;
  const scale = typeof spec.action?.scale === 'number' && Number.isFinite(spec.action.scale) ? spec.action.scale : 1;
  const count = names.length > 0 ? names.length : rawAct.length;
  const out: ServoJointActionTarget[] = [];
  for (let i = 0; i < count; i++) {
    const raw = Number(rawAct[i] ?? 0);
    const a = Number.isFinite(raw) ? clamp(raw * scale, -1, 1) : 0;
    const neutralDeg = pickNumberOrArray(spec.action?.neutralDeg, i, 90);
    const rangeDeg = pickNumberOrArray(spec.action?.rangeDeg, i, 45);
    const minDeg = pickNumberOrArray(spec.action?.minDeg, i, 0);
    const maxDeg = pickNumberOrArray(spec.action?.maxDeg, i, 180);
    const targetDeg = clamp(neutralDeg + a * rangeDeg, minDeg, maxDeg);
    const targetRad = ((targetDeg - neutralDeg) * Math.PI) / 180;
    out.push({
      jointName: names[i] ?? `servo_${i}`,
      action: a,
      targetDeg,
      targetRad,
    });
  }
  return out;
}

/**
 * Lazy-loaded ONNX Runtime Web policy runner (WebGPU execution provider with
 * automatic WASM fallback).  The ORT bundle + wasm are only fetched when the
 * user actually loads a trained checkpoint into the 3D sandbox.
 */
export class PolicyRuntime {
  readonly spec: PolicySpec;
  readonly provider: string;
  readonly inputName: string;
  readonly outputName: string;
  private ort: any;
  private session: any;

  private constructor(ort: any, session: any, spec: PolicySpec, provider: string, inputName: string, outputName: string) {
    this.ort = ort;
    this.session = session;
    this.spec = spec;
    this.provider = provider;
    this.inputName = inputName;
    this.outputName = outputName;
  }

  static async create(onnx: ArrayBuffer, spec: PolicySpec): Promise<{ runtime: PolicyRuntime; warning?: string }> {
    const ort: any = await import('onnxruntime-web/webgpu');
    try {
      ort.env.wasm.wasmPaths = '/ort-assets/';
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      if (ort.env.webgpu) {
        ort.env.webgpu.powerPreference = 'high-performance';
      }
    } catch {
      /* env shape differs between ORT versions */
    }
    const bytes = new Uint8Array(onnx);
    let session: any = null;
    let provider = 'webgpu';
    let warning: string | undefined;
    const hasWebGpu = typeof navigator !== 'undefined' && !!(navigator as any).gpu;
    if (hasWebGpu) {
      try {
        session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
      } catch (e) {
        warning = `WebGPU EP unavailable (${(e as Error).message?.slice(0, 120) ?? 'error'}); using WASM`;
      }
    } else {
      warning = 'WebGPU not available in this browser; policy runs on WASM';
    }
    if (!session) {
      provider = 'wasm';
      session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    }
    const inputName: string = spec.inputName ?? session.inputNames?.[0] ?? 'obs';
    const outputName: string = spec.outputName ?? session.outputNames?.[0] ?? 'act';
    return { runtime: new PolicyRuntime(ort, session, spec, provider, inputName, outputName), warning };
  }

  /** Run one inference (ONNX Runtime Web's session.run is asynchronous). */
  async run(obs: Float32Array): Promise<Float32Array> {
    const input = new this.ort.Tensor('float32', obs, [1, obs.length]);
    const feeds: Record<string, any> = { [this.inputName]: input };
    const out = await this.session.run(feeds);
    const tensor = out[this.outputName] ?? out[Object.getOwnPropertyNames(out)[0]];
    return new Float32Array(tensor.data as Float32Array);
  }

  async dispose(): Promise<void> {
    try {
      await this.session?.release?.();
    } catch {
      /* ignore */
    }
  }
}

/** Build the observation vector in the exact order declared by the policy spec. */
export function buildObservation(spec: PolicySpec, feature: (name: string, index: number) => number): Float32Array {
  const terms = getPolicyObsTerms(spec);
  const obs = new Float32Array(terms.length);
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    let v = feature(term.name, i);
    if (!Number.isFinite(v)) v = 0;
    if (spec.obsMean && spec.obsStd && spec.obsStd[i] > 1e-8) v = (v - spec.obsMean[i]) / spec.obsStd[i];
    v *= term.scale ?? 1;
    if (term.clip !== undefined) v = Math.max(-term.clip, Math.min(term.clip, v));
    obs[i] = v;
  }
  return obs;
}
