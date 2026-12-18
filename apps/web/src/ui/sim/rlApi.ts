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

async function rlFetch<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${RL_BASE}${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    throw new Error(`RL backend unreachable (${(e as Error).message})`);
  }
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`RL backend returned non-JSON (${res.status})`);
  }
  if (!res.ok) {
    const detail = typeof json.detail === 'string' ? json.detail : json.error ?? json.message ?? `RL API ${path} failed (${res.status})`;
    throw new Error(detail);
  }
  return json as T;
}

export const getRlHealth = (signal?: AbortSignal) => rlFetch<RlHealth>('/health', { signal });
export const listRlJobs = () => rlFetch<{ jobs: RlJobSummary[] }>('/jobs');
export const getRlJob = (id: string) => rlFetch<RlJobDetail>(`/jobs/${encodeURIComponent(id)}`);
export const stopRlJob = (id: string) => rlFetch<{ ok: boolean; job: RlJobSummary }>(`/jobs/${encodeURIComponent(id)}/stop`, { body: {} });
export const resumeRlJob = (id: string) => rlFetch<{ ok: boolean; job: RlJobSummary }>(`/jobs/${encodeURIComponent(id)}/resume`, { body: {} });
export const getRlRollout = (id: string) => rlFetch<RlRollout>(`/jobs/${encodeURIComponent(id)}/rollout`);
export const rewardPrompt = (prompt: string, preset: string) => rlFetch<{ preset: string; weights: Record<string, number>; goal: [number, number]; summary: string; source: string }>('/reward-prompt', { body: { prompt, preset } });

export const submitRlJob = (body: {
  manifest: DigitalTwinManifest;
  task: { preset: string; weights?: Record<string, number>; goal?: [number, number]; prompt?: string; max_steps?: number };
  hyperparams: Record<string, any>;
  name?: string;
  prompt?: string;
}) => rlFetch<{ job_id: string; job: RlJobSummary }>('/jobs', { body });

export function rlStreamUrl(jobId: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${RL_BASE}/jobs/${encodeURIComponent(jobId)}/stream`;
}

export async function fetchRlArtifact(jobId: string, name: string): Promise<ArrayBuffer> {
  const res = await fetch(`${RL_BASE}/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(`Artifact ${name} download failed (${res.status})`);
  return await res.arrayBuffer();
}

export async function fetchRlArtifactText(jobId: string, name: string): Promise<string> {
  const res = await fetch(`${RL_BASE}/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(`Artifact ${name} download failed (${res.status})`);
  return await res.text();
}

export async function loadRlPolicyBundle(jobId: string): Promise<{ onnx: ArrayBuffer; spec: PolicySpec }> {
  const [onnx, specText] = await Promise.all([fetchRlArtifact(jobId, 'policy.onnx'), fetchRlArtifactText(jobId, 'policy.json')]);
  const spec = JSON.parse(specText) as PolicySpec;
  return { onnx, spec };
}

export function rlArtifactUrl(jobId: string, name: string): string {
  return `${RL_BASE}/jobs/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`;
}
