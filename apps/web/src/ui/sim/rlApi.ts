import type { DigitalTwinManifest } from '@breadbox/digital-twin';
import type { PolicySpec } from '../../sim/protocol';

export type RlJobStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed';

export interface RlJobSummary {
  id: string;
  name: string;
  status: RlJobStatus;
  task: string;
  preset: string;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  updated_at: number;
  total_steps: number;
  step: number;
  progress: number;
  elapsed_s: number;
  hyperparams: Record<string, any>;
  task_config: { id: string; name: string; weights: Record<string, number>; goal: [number, number]; obs: string[]; max_steps?: number; [k: string]: any };
  prompt?: string | null;
  error?: string | null;
  stop_requested?: boolean;
  worker_pid?: number | null;
  latest_reward?: number | null;
  success_rate?: number | null;
  brownout_rate?: number | null;
  collision_rate?: number | null;
  fps?: number | null;
  device?: string;
  summary?: string | null;
  manifest_name?: string | null;
  resumed_from?: string | null;
}

export interface RlMetric {
  id: number;
  job_id: string;
  step: number;
  ts: number;
  mean_reward: number | null;
  success_rate: number | null;
  brownout_rate: number | null;
  collision_rate: number | null;
  fps: number | null;
  policy_loss: number | null;
  value_loss: number | null;
  entropy: number | null;
  approx_kl: number | null;
  episode_len: number | null;
}

export interface RlCheckpoint {
  id: number;
  job_id: string;
  step: number;
  path: string;
  ts: number;
  is_final: number;
  exists: boolean;
  size_bytes: number;
}

export interface RlArtifact {
  name: string;
  size: number;
  modified: number;
  url?: string;
}

export interface RlLogLine {
  id: number;
  job_id?: string;
  ts: number;
  line: string;
}

export interface RlJobDetail {
  job: RlJobSummary;
  metrics: RlMetric[];
  checkpoints: RlCheckpoint[];
  artifacts: RlArtifact[];
  rollout_meta: Record<string, any> | null;
  logs: RlLogLine[];
}

export interface RlRolloutFrame {
  t: number;
  /** qpos keyframe: x,y,z, qw,qx,qy,qz, wheelL, wheelR, servo */
  q: number[];
}

export interface RlRollout {
  job_id: string;
  step: number;
  task: string;
  goal: [number, number];
  frames: RlRolloutFrame[];
  meta: { reward: number; success: boolean; collision_count: number; brownout_count: number; goal_dist: number; x: number; y: number; steps: number };
}

export interface RlTaskPreset {
  id: string;
  name: string;
  description: string;
  goal?: [number, number];
  weights?: Record<string, number>;
  obs?: string[];
}

export interface RlHealth {
  ok: boolean;
  service: string;
  version: string;
  device: 'cpu' | 'cuda';
  cuda: boolean;
  cpu_count: number;
  versions: Record<string, string>;
  active_jobs: number;
  queued_jobs: number;
  tasks: RlTaskPreset[];
}

const RL_BASE = '/api/rl';
const DEFAULT_TIMEOUT_MS = 15_000;
const HEALTH_TIMEOUT_MS = 6_000;
const SUBMIT_TIMEOUT_MS = 25_000;
const REWARD_PROMPT_TIMEOUT_MS = 30_000;
const ARTIFACT_TIMEOUT_MS = 60_000;

export class RlApiError extends Error {
  status?: number;
  code?: string;
  constructor(message: string, opts: { status?: number; code?: string } = {}) {
    super(message);
    this.name = 'RlApiError';
    this.status = opts.status;
    this.code = opts.code;
  }
}

export function isRlAuthError(err: unknown): err is RlApiError {
  return err instanceof RlApiError && (err.status === 401 || err.status === 403);
}

function formatHttpError(status: number, path: string, serverMsg?: string): string {
  if (serverMsg && serverMsg.trim()) return serverMsg.trim();
  if (status === 401) return 'Sign in required to access RL Studio (401).';
  if (status === 403) return 'Email verification required to access RL Studio (403).';
  if (status === 503) return 'RL backend is temporarily unavailable (503).';
  if (status === 504) return 'RL backend timed out (504).';
  return `RL API ${path} failed (${status})`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new RlApiError('RL request cancelled.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (timedOut) {
      throw new RlApiError(`RL backend timed out after ${Math.round(timeoutMs / 1000)}s.`, { code: 'TIMEOUT' });
    }
    if (externalSignal?.aborted) {
      throw new RlApiError('RL request cancelled.', { code: 'ABORTED' });
    }
    throw new RlApiError(`RL backend unreachable (${(e as Error).message})`, { code: 'NETWORK' });
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

async function rlFetch<T>(
  path: string,
  opts: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const res = await fetchWithTimeout(
    `${RL_BASE}${path}`,
    {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'include',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    },
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    opts.signal,
  );
  const text = await res.text();
  let json: any = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new RlApiError(formatHttpError(res.status, path), { status: res.status });
      }
      throw new RlApiError(`RL backend returned non-JSON (${res.status})`, { status: res.status });
    }
  }
  if (!res.ok) {
    const rawDetail =
      typeof json.detail === 'string'
        ? json.detail
        : typeof json.error === 'string'
          ? json.error
          : typeof json.message === 'string'
            ? json.message
            : undefined;
    const code = typeof json.code === 'string' ? json.code : undefined;
    throw new RlApiError(formatHttpError(res.status, path, rawDetail), { status: res.status, code });
  }
  return json as T;
}

export const getRlHealth = (signal?: AbortSignal) => rlFetch<RlHealth>('/health', { signal, timeoutMs: HEALTH_TIMEOUT_MS });
export const listRlJobs = (signal?: AbortSignal) => rlFetch<{ jobs: RlJobSummary[] }>('/jobs', { signal });
export const getRlJob = (id: string, signal?: AbortSignal) =>
  rlFetch<RlJobDetail>(`/jobs/${encodeURIComponent(id)}`, { signal });
export const stopRlJob = (id: string) =>
  rlFetch<{ ok: boolean; job: RlJobSummary }>(`/jobs/${encodeURIComponent(id)}/stop`, { body: {}, timeoutMs: SUBMIT_TIMEOUT_MS });
export const resumeRlJob = (id: string) =>
  rlFetch<{ ok: boolean; job: RlJobSummary }>(`/jobs/${encodeURIComponent(id)}/resume`, { body: {}, timeoutMs: SUBMIT_TIMEOUT_MS });
export const getRlRollout = (id: string, signal?: AbortSignal) =>
  rlFetch<RlRollout>(`/jobs/${encodeURIComponent(id)}/rollout`, { signal });
export const rewardPrompt = (prompt: string, preset: string) =>
  rlFetch<{ preset: string; weights: Record<string, number>; goal: [number, number]; summary: string; source: string }>('/reward-prompt', {
    body: { prompt, preset },
    timeoutMs: REWARD_PROMPT_TIMEOUT_MS,
  });

export const submitRlJob = (body: {
  manifest: DigitalTwinManifest;
  task: { preset: string; weights?: Record<string, number>; goal?: [number, number]; prompt?: string; max_steps?: number };
  hyperparams: Record<string, any>;
  name?: string;
  prompt?: string;
}) => rlFetch<{ job_id: string; job: RlJobSummary }>('/jobs', { body, timeoutMs: SUBMIT_TIMEOUT_MS });

export function rlStreamUrl(jobId: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${RL_BASE}/jobs/${encodeURIComponent(jobId)}/stream`;
}

export async function fetchRlArtifact(jobId: string, name: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const path = `/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`;
  const res = await fetchWithTimeout(`${RL_BASE}${path}`, { credentials: 'include' }, ARTIFACT_TIMEOUT_MS, signal);
  if (!res.ok) {
    throw new RlApiError(formatHttpError(res.status, path, `Artifact ${name} download failed (${res.status})`), { status: res.status });
  }
  return await res.arrayBuffer();
}

export async function fetchRlArtifactText(jobId: string, name: string, signal?: AbortSignal): Promise<string> {
  const path = `/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`;
  const res = await fetchWithTimeout(`${RL_BASE}${path}`, { credentials: 'include' }, ARTIFACT_TIMEOUT_MS, signal);
  if (!res.ok) {
    throw new RlApiError(formatHttpError(res.status, path, `Artifact ${name} download failed (${res.status})`), { status: res.status });
  }
  return await res.text();
}

export async function loadRlPolicyBundle(jobId: string, signal?: AbortSignal): Promise<{ onnx: ArrayBuffer; spec: PolicySpec }> {
  const [onnx, specText] = await Promise.all([
    fetchRlArtifact(jobId, 'policy.onnx', signal),
    fetchRlArtifactText(jobId, 'policy.json', signal),
  ]);
  let spec: PolicySpec;
  try {
    spec = JSON.parse(specText) as PolicySpec;
  } catch {
    throw new RlApiError('policy.json artifact is invalid JSON.');
  }
  return { onnx, spec };
}

export function rlArtifactUrl(jobId: string, name: string): string {
  return `${RL_BASE}/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`;
}
