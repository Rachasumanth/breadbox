import { useMemo, useState } from 'react';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimState } from '../../sim/useSimEngine';
import { Icon } from '../icons';
import {
  loadRlPolicyBundle,
  rewardPrompt,
  rlArtifactUrl,
  type RlJobSummary,
  type RlMetric,
} from './rlApi';
import type { RlStudioController } from './useRlStudio';
import { RolloutViewer } from './RolloutViewer';

export interface RlBackendBadge {
  connected: boolean;
  label: string;
  training?: string | null;
}

const PRESET_FALLBACK = [
  { id: 'obstacle_avoidance', name: 'Obstacle Avoidance Rover', description: 'Drive forward, avoid walls and obstacles using the ultrasonic cone.' },
  { id: 'waypoint_navigation', name: 'Waypoint Navigation', description: 'Reach a green goal marker in the arena without colliding.' },
  { id: 'wall_following_maze', name: 'Wall Following / Maze Solver', description: 'Follow walls at ~25 cm and solve the course.' },
  { id: 'power_safe_driving', name: 'Power-Safe Smooth Driving', description: 'Drive smoothly while penalising current spikes and brownouts.' },
];

function fmtClock(sec: number | null | undefined): string {
  const s = Math.max(0, Math.floor(sec ?? 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function statusPill(status: string): string {
  if (status === 'completed') return 'is-ok';
  if (status === 'failed') return 'is-bad';
  if (status === 'running') return 'is-run';
  if (status === 'queued') return 'is-warn';
  return 'is-warn';
}

function LineChart({
  points,
  color = '#FF5500',
  height = 64,
  lo,
  hi,
  format = (v: number) => v.toFixed(2),
}: {
  points: number[];
  color?: string;
  height?: number;
  lo?: number;
  hi?: number;
  format?: (v: number) => string;
}) {
  const w = 320;
  const valid = points.filter((v) => Number.isFinite(v));
  if (valid.length < 2) {
    return <div className="rl-chart-empty">waiting for real training metrics…</div>;
  }
  const min = lo ?? Math.min(...valid);
  const max = hi ?? Math.max(...valid);
  const span = Math.max(1e-6, max - min);
  const path = valid
    .map((v, i) => {
      const x = (i / (valid.length - 1)) * w;
      const y = height - 5 - ((v - min) / span) * (height - 12);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  const last = valid[valid.length - 1];
  return (
    <div className="rl-chart">
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <g className="rl-chart-grid">
          {[0, 1, 2, 3].map((i) => (
            <line key={i} x1="0" x2={w} y1={5 + (i * (height - 12)) / 3} y2={5 + (i * (height - 12)) / 3} />
          ))}
        </g>
        <path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <div className="rl-chart-foot mono">
        <span>{format(min)}</span>
        <b style={{ color }}>{format(last)}</b>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}

function RatesChart({ metrics }: { metrics: RlMetric[] }) {
  const w = 320;
  const h = 64;
  const series: Array<{ key: keyof RlMetric; color: string; label: string }> = [
    { key: 'success_rate', color: '#00a86b', label: 'success' },
    { key: 'brownout_rate', color: '#e02424', label: 'brownout' },
    { key: 'collision_rate', color: '#f59e0b', label: 'collision' },
  ];
  const withData = metrics.filter((m) => m.success_rate !== null || m.brownout_rate !== null || m.collision_rate !== null);
  if (withData.length < 2) return <div className="rl-chart-empty">waiting for episode outcomes…</div>;
  return (
    <div className="rl-chart">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <g className="rl-chart-grid">
          {[0, 1, 2, 3].map((i) => (
            <line key={i} x1="0" x2={w} y1={5 + (i * (h - 12)) / 3} y2={5 + (i * (h - 12)) / 3} />
          ))}
        </g>
        {series.map((s) => {
          const pts = withData.map((m) => (m[s.key] === null || m[s.key] === undefined ? 0 : Number(m[s.key])));
          const d = pts
            .map((v, i) => {
              const x = (i / Math.max(1, pts.length - 1)) * w;
              const y = h - 5 - Math.max(0, Math.min(1, v)) * (h - 12);
              return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join(' ');
          return <path key={s.key} d={d} fill="none" stroke={s.color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />;
        })}
      </svg>
      <div className="rl-chart-legend mono">
        {series.map((s) => {
          const vals = withData.map((m) => (m[s.key] === null || m[s.key] === undefined ? 0 : Number(m[s.key])));
          return (
            <span key={s.key} style={{ color: s.color }}>
              ● {s.label} {Math.round((vals[vals.length - 1] ?? 0) * 100)}%
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function RLStudio({
  engine,
  backend,
  rl,
  onOpenSandbox,
  onToast,
  verified = true,
  onRequireAuth,
}: {
  engine: SimEngineClient;
  backend: RlBackendBadge;
  rl: RlStudioController;
  onOpenSandbox: () => void;
  onToast: (msg: string) => void;
  verified?: boolean;
  onRequireAuth?: (reason: string) => boolean;
}) {
  const simState = useSimState(engine);
  const manifest = simState.baseManifest;
  const presets = rl.health?.tasks?.length ? rl.health.tasks : PRESET_FALLBACK;
  const [preset, setPreset] = useState<string>('obstacle_avoidance');
  const [totalSteps, setTotalSteps] = useState(30000);
  const [nEnvs, setNEnvs] = useState(8);
  const [seed, setSeed] = useState(1);
  const [domainRand, setDomainRand] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [shaped, setShaped] = useState<{ weights: Record<string, number>; goal: [number, number]; summary: string } | null>(null);
  const [shaping, setShaping] = useState(false);
  const [loadingPolicy, setLoadingPolicy] = useState(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);

  const job = rl.activeJob;
  const metrics = rl.metrics;
  const rewardSeries = useMemo(() => metrics.map((m) => (m.mean_reward === null ? NaN : Number(m.mean_reward))).filter((v) => Number.isFinite(v)), [metrics]);
  const fpsSeries = useMemo(() => metrics.map((m) => (m.fps === null ? NaN : Number(m.fps))).filter((v) => Number.isFinite(v)), [metrics]);
  const artifacts = rl.detail?.artifacts ?? [];
  const checkpoints = rl.detail?.checkpoints ?? [];
  const hasPolicy = artifacts.some((a) => a.name === 'policy.onnx');
  const active = !!job && (job.status === 'running' || job.status === 'queued');
  const canSubmit = rl.connected && !!manifest && !!manifest.capabilities.rl && !rl.submitting;

  const shapeReward = async () => {
    if (!prompt.trim()) return;
    setShaping(true);
    try {
      const res = await rewardPrompt(prompt.trim(), preset);
      setShaped({ weights: res.weights, goal: res.goal, summary: res.summary });
      onToast('Reward shaped by AI — review the weights, then launch training.');
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setShaping(false);
    }
  };

  const launch = async () => {
    if (onRequireAuth && !onRequireAuth('Sign in with Google to run uninterrupted RL training on the backend VM')) return;
    if (!manifest) {
      onToast('Open a robot project first.');
      return;
    }
    if (!manifest.capabilities.rl) {
      onToast(manifest.capabilities.rlReason ?? 'RL tasks require a mobile robot with driven wheels.');
      return;
    }
    const task: { preset: string; weights?: Record<string, number>; goal?: [number, number] } = { preset };
    if (shaped) {
      task.weights = shaped.weights;
      task.goal = shaped.goal;
    }
    try {
      await rl.submit({
        manifest,
        task,
        hyperparams: {
          total_timesteps: totalSteps,
          n_envs: nEnvs,
          seed,
          domain_randomization: domainRand,
          checkpoint_every: Math.max(256, Math.round(totalSteps / 4)),
          eval_every: Math.max(256, Math.round(totalSteps / 6)),
        },
        name: `${manifest.meta.name} · ${presets.find((p) => p.id === preset)?.name ?? preset}`,
      });
      onToast('Training launched on the detached backend worker — you can close this tab and reconnect later.');
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const loadCheckpoint = async () => {
    if (!job) return;
    setLoadingPolicy(true);
    setArtifactError(null);
    try {
      const { onnx, spec } = await loadRlPolicyBundle(job.id);
      engine.loadPolicy(onnx, spec);
      engine.reset();
      onToast('Loading trained policy into the 3D sandbox…');
      onOpenSandbox();
    } catch (e) {
      setArtifactError((e as Error).message);
      onToast((e as Error).message);
    } finally {
      setLoadingPolicy(false);
    }
  };

  const selectJob = (j: RlJobSummary) => {
    rl.selectJob(j.id);
  };

  const policyLoadedHere = simState.policy.loaded && job && simState.policy.name === job.name;

  return (
    <div className="rl-studio">
      {!verified && (
        <div className="rl-auth-gate" data-testid="rl-auth-gate">
          <Icon name="shieldCheck" size={15} />
          <div>
            <b>Google sign-in required for RL Studio</b>
            <span>Backend VM training jobs are persisted per signed-in account. Sign in with Google to launch, monitor and keep checkpoints.</span>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onRequireAuth?.('Sign in with Google to run uninterrupted RL training on the backend VM')}>
            Sign in with Google &amp; Continue
          </button>
        </div>
      )}
      <div className="rl-head">
        <div>
          <h3>RL Studio</h3>
          <p>Train a policy on the detached backend VM, watch real PPO metrics, then load the ONNX checkpoint into the 3D sandbox.</p>
        </div>
        <span className={`pill ${rl.connected && backend.connected ? 'is-ok' : 'is-bad'}`}>
          {rl.connected ? backend.label : backend.connected ? 'RL Backend: Offline' : backend.label}
        </span>
      </div>

      {!rl.connected && (
        <div className="rl-note is-warn">
          <Icon name="info" size={14} />
          <span>
            {(() => {
              const cleaned = (rl.healthError ?? '')
                .trim()
                .replace(/^rl backend\s+(is\s+)?/i, '')
                .replace(/\.+$/, '');
              return cleaned ? `RL backend offline: ${cleaned}.` : 'RL backend offline.';
            })()}{' '}
            Start the FastAPI engine on the VM: <code>backend/rl_engine/.venv/bin/python -m uvicorn rl_engine.main:app --port 8000</code>
          </span>
        </div>
      )}
      {rl.connected && rl.health && (
        <div className="rl-hw-line mono">
          VM: {rl.health.device.toUpperCase()} · {rl.health.cpu_count} cores · MuJoCo {rl.health.versions.mujoco} · SB3 {rl.health.versions.stable_baselines3} · torch {rl.health.versions.torch}
        </div>
      )}

      {/* ── Active job ── */}
      {job && (
        <div className="rl-job-card">
          <div className="rl-job-head">
            <div>
              <b>{job.name}</b>
              <div className="mono rl-job-id">
                {job.id} · {job.task} · {job.worker_pid ? `worker pid ${job.worker_pid}` : 'worker starting'} · {rl.wsStatus === 'live' ? 'live stream' : rl.wsStatus}
              </div>
            </div>
            <span className={`pill rl-status ${statusPill(job.status)}`}>{job.status}</span>
          </div>
          <div className="rl-progress-row">
            <div className={`budget-bar ${job.status === 'failed' ? 'is-over' : 'is-ok'}`}>
              <span style={{ width: `${Math.max(3, Math.round(Math.min(1, job.progress || 0) * 100))}%` }} />
            </div>
            <span className="mono">
              {Math.round((job.progress || 0) * 100)}% · {job.step.toLocaleString('en-US')}/{job.total_steps.toLocaleString('en-US')} steps · {fmtClock(job.elapsed_s)}
            </span>
          </div>
          <div className="rl-job-stats mono">
            <span>
              reward <b>{job.latest_reward !== null && job.latest_reward !== undefined ? Number(job.latest_reward).toFixed(1) : '—'}</b>
            </span>
            <span>
              success <b>{job.success_rate !== null && job.success_rate !== undefined ? Math.round(job.success_rate * 100) + '%' : '—'}</b>
            </span>
            <span>
              brownout <b>{job.brownout_rate !== null && job.brownout_rate !== undefined ? Math.round(job.brownout_rate * 100) + '%' : '—'}</b>
            </span>
            <span>
              collision <b>{job.collision_rate !== null && job.collision_rate !== undefined ? Math.round(job.collision_rate * 100) + '%' : '—'}</b>
            </span>
            <span>
              fps <b>{job.fps ? Math.round(job.fps) : '—'}</b>
            </span>
          </div>
          <div className="rl-job-actions">
            {active && (
              <button type="button" className="btn btn-outline rl-btn-sm" onClick={() => { if (onRequireAuth && !onRequireAuth('Sign in with Google to monitor and stop backend VM RL jobs')) return; void rl.stop(); }} title="Gracefully stop and save the latest checkpoint">
                <Icon name="stop" size={12} /> Stop &amp; Save
              </button>
            )}
            {(job.status === 'paused' || job.status === 'failed') && (
              <button type="button" className="btn btn-outline rl-btn-sm" onClick={() => { if (onRequireAuth && !onRequireAuth('Sign in with Google to resume backend VM RL jobs')) return; void rl.resume(); }}>
                <Icon name="play" size={12} /> Resume
              </button>
            )}
            <button type="button" className="btn btn-primary rl-btn-sm" onClick={() => void loadCheckpoint()} disabled={!hasPolicy || loadingPolicy || simState.status !== 'ready'} title="Download policy.onnx + policy.json and run it in the 3D arena">
              <Icon name="download" size={12} /> {loadingPolicy ? 'Loading…' : policyLoadedHere ? 'Reload Checkpoint in 3D Sim' : 'Load Checkpoint in 3D Sim'}
            </button>
            {simState.policy.loaded && (
              <span className="pill is-ok rl-policy-pill">
                Policy active: {simState.policy.name} ({simState.policy.provider})
              </span>
            )}
          </div>
          {job.error && (
            <div className="rl-error" role="alert">
              Job error: {job.error}
            </div>
          )}
          {artifactError && <div className="rl-error" role="alert">{artifactError}</div>}

          <div className="rl-charts">
            <div className="rl-chart-card">
              <div className="rl-chart-title">
                <span>Episode reward (mean, last 50)</span>
                <b className="mono">{rewardSeries.length ? rewardSeries[rewardSeries.length - 1].toFixed(1) : '—'}</b>
              </div>
              <LineChart points={rewardSeries} color="#FF5500" />
            </div>
            <div className="rl-chart-card">
              <div className="rl-chart-title">
                <span>Outcome rates</span>
                <b className="mono">{metrics.length} pts</b>
              </div>
              <RatesChart metrics={metrics} />
            </div>
            <div className="rl-chart-card">
              <div className="rl-chart-title">
                <span>Sim throughput (steps/s)</span>
                <b className="mono">{fpsSeries.length ? Math.round(fpsSeries[fpsSeries.length - 1]) : '—'}</b>
              </div>
              <LineChart points={fpsSeries} color="#2563eb" />
            </div>
          </div>

          {rl.rollout && (
            <RolloutViewer rollout={rl.rollout} arena={manifest?.arena ?? null} />
          )}

          {checkpoints.length > 0 && (
            <div className="rl-ckpts">
              <div className="rl-section-title">Checkpoints</div>
              {checkpoints.map((c) => (
                <div key={c.id} className="rl-ckpt-row mono">
                  <span>step {c.step.toLocaleString('en-US')}</span>
                  <span>{c.is_final ? 'final' : 'periodic'}</span>
                  <span>{c.exists ? fmtBytes(c.size_bytes) : 'missing'}</span>
                </div>
              ))}
            </div>
          )}

          {artifacts.length > 0 && (
            <div className="rl-artifacts">
              <div className="rl-section-title">Artifacts (sim-to-real handoff)</div>
              <div className="rl-artifact-grid">
                {artifacts.map((a) => (
                  <a key={a.name} className="rl-artifact" href={rlArtifactUrl(job.id, a.name)} download={a.name} title={`Download ${a.name}`}>
                    <Icon name="download" size={12} />
                    <span>{a.name}</span>
                    <em className="mono">{fmtBytes(a.size)}</em>
                  </a>
                ))}
              </div>
              <div className="rl-artifact-note">
                <code>policy_weights.h</code> + <code>breadbox_policy.h</code> are zero-dependency int8 MLP weights + inference runner; <code>firmware_bundle.zip</code> includes the flash-ready sketch, wiring/BOM and policy.
              </div>
            </div>
          )}

          {rl.logs.length > 0 && (
            <div className="rl-logs mono">
              {rl.logs.slice(-4).map((l) => (
                <div key={l.id}>{l.line}</div>
              ))}
            </div>
          )}
        </div>
      )}


      {/* ── Task presets ── */}
      <div className="rl-section-title">1 · Task &amp; reward</div>
      <div className="rl-presets">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`rl-preset ${preset === p.id ? 'is-active' : ''}`}
            onClick={() => {
              setPreset(p.id);
              setShaped(null);
            }}
          >
            <b>{p.name}</b>
            <span>{p.description}</span>
          </button>
        ))}
      </div>

      <div className="rl-prompt-row">
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Custom prompt-to-reward: e.g. “drive fast but never brown out, stay 30 cm from walls”"
          aria-label="Prompt to reward"
        />
        <button type="button" className="mini-btn" onClick={() => void shapeReward()} disabled={!rl.connected || !prompt.trim() || shaping} title="Use the Fireworks AI backend to turn this prompt into reward weights">
          {shaping ? 'Shaping…' : 'Shape Reward'}
        </button>
      </div>
      {shaped && (
        <div className="rl-shaped">
          <div>
            <b>AI-shaped reward</b> <span>{shaped.summary}</span>
          </div>
          <div className="rl-shaped-weights mono">
            {Object.entries(shaped.weights)
              .filter(([, v]) => v !== 0)
              .map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`)
              .join(' · ')} · goal [{shaped.goal.join(', ')}]
          </div>
          <button type="button" className="mini-btn" onClick={() => setShaped(null)}>
            Clear
          </button>
        </div>
      )}

      {/* ── Hyperparameters + submit ── */}
      <div className="rl-section-title">2 · Training run</div>
      <div className="rl-hp-grid">
        <label>
          <span>Timesteps</span>
          <select value={totalSteps} onChange={(e) => setTotalSteps(Number(e.target.value))}>
            {[1024, 2048, 6000, 12000, 20000, 30000, 60000, 120000].map((n) => (
              <option key={n} value={n}>
                {n.toLocaleString('en-US')}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Parallel envs</span>
          <select value={nEnvs} onChange={(e) => setNEnvs(Number(e.target.value))}>
            {[1, 2, 4, 6, 8].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Seed</span>
          <input type="number" value={seed} min={0} max={99999} onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </label>
        <label className="rl-check">
          <input type="checkbox" checked={domainRand} onChange={(e) => setDomainRand(e.target.checked)} />
          <span>Domain randomization</span>
        </label>
      </div>
      <button type="button" className="btn btn-primary full-btn rl-launch-btn" onClick={() => void launch()} disabled={!canSubmit}>
        {rl.submitting ? <Icon name="rotate" size={14} /> : <Icon name="play" size={14} />}
        {rl.submitting ? 'Submitting…' : 'Launch Detached Training'}
      </button>
      {manifest && !manifest.capabilities.rl && <div className="rl-hint">This project is not a mobile robot: {manifest.capabilities.rlReason}</div>}
      {rl.error && (
        <div className="rl-error">
          {rl.error} <button type="button" className="mini-btn" onClick={rl.clearError}>Dismiss</button>
        </div>
      )}

      {/* ── Job history / reconnect ── */}
      {rl.jobs.length > 0 && (
        <div className="rl-history">
          <div className="rl-section-title">Recent jobs (persisted on the VM — click to reconnect)</div>
          {rl.jobs.slice(0, 8).map((j) => (
            <button key={j.id} type="button" className={`rl-history-row ${j.id === rl.activeJobId ? 'is-active' : ''}`} onClick={() => { if (onRequireAuth && !onRequireAuth('Sign in with Google to monitor backend VM RL jobs')) return; selectJob(j); }}>
              <span className={`rl-history-dot is-${j.status}`} />
              <span className="rl-history-name">{j.name}</span>
              <span className="mono">
                {j.status} · {Math.round((j.progress || 0) * 100)}%
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
