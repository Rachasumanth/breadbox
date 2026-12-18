import type { PolicySpec } from '../protocol';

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
      ort.env.wasm.wasmPaths = '/ort/';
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

  /** Run one inference. Returns the raw output vector (already squashed if the graph includes tanh). */
  run(obs: Float32Array): Float32Array {
    const input = new this.ort.Tensor('float32', obs, [1, obs.length]);
    const feeds: Record<string, any> = { [this.inputName]: input };
    const out = this.session.run(feeds);
    if (out && typeof out.then === 'function') {
      // Should not happen: run() is synchronous in ORT Web for non-async sessions. Guard anyway.
      throw new Error('ONNX session.run returned a Promise; expected synchronous execution');
    }
    const first = out[this.outputName] ?? out[Object.keys ? Object.keys(out)[0] : ''];
    const tensor = first ?? out[Object.getOwnPropertyNames(out)[0]];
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
export function buildObservation(spec: PolicySpec, feature: (name: string) => number): Float32Array {
  const obs = new Float32Array(spec.obs.length);
  for (let i = 0; i < spec.obs.length; i++) {
    const term = spec.obs[i];
    let v = feature(term.name);
    if (!Number.isFinite(v)) v = 0;
    if (spec.obsMean && spec.obsStd && spec.obsStd[i] > 1e-8) v = (v - spec.obsMean[i]) / spec.obsStd[i];
    v *= term.scale ?? 1;
    if (term.clip !== undefined) v = Math.max(-term.clip, Math.min(term.clip, v));
    obs[i] = v;
  }
  return obs;
}
