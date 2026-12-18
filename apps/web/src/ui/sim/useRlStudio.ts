import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRlHealth,
  getRlJob,
  getRlRollout,
  listRlJobs,
  resumeRlJob,
  rlStreamUrl,
  stopRlJob,
  submitRlJob,
  type RlHealth,
  type RlJobDetail,
  type RlJobSummary,
  type RlLogLine,
  type RlMetric,
  type RlRollout,
} from './rlApi';
import type { DigitalTwinManifest } from '@breadbox/digital-twin';

const ACTIVE_KEY = 'breadbox.rl.activeJob';

function mergeById<T extends { id: number }>(prev: T[], incoming: T[]): T[] {
  if (!incoming.length) return prev;
  const seen = new Set(prev.map((p) => p.id));
  const add = incoming.filter((p) => !seen.has(p.id));
  if (!add.length) return prev;
  const next = [...prev, ...add].sort((a, b) => a.id - b.id);
  return next.length > 3000 ? next.slice(-3000) : next;
}

export interface RlSubmitParams {
  manifest: DigitalTwinManifest;
  task: { preset: string; weights?: Record<string, number>; goal?: [number, number]; prompt?: string; max_steps?: number };
  hyperparams: Record<string, any>;
  name?: string;
  prompt?: string;
}

export interface RlStudioController {
  health: RlHealth | null;
  connected: boolean;
  jobs: RlJobSummary[];
  activeJobId: string | null;
  activeJob: RlJobSummary | null;
  detail: RlJobDetail | null;
  metrics: RlMetric[];
  rollout: RlRollout | null;
  logs: RlLogLine[];
  wsStatus: 'off' | 'connecting' | 'live' | 'closed';
  loading: boolean;
  submitting: boolean;
  error: string | null;
  clearError: () => void;
  refreshJobs: () => Promise<void>;
  submit: (params: RlSubmitParams) => Promise<string>;
  stop: () => Promise<void>;
  resume: () => Promise<void>;
  selectJob: (id: string | null) => void;
}

/**
 * Live RL Studio state: health polling, persisted active job, WebSocket stream
 * with automatic reconnect after a browser refresh, and REST actions.
 */
export function useRlStudio(opts: { canSyncJobs?: boolean } = {}): RlStudioController {
  const canSyncJobs = opts.canSyncJobs !== false;
  const [health, setHealth] = useState<RlHealth | null>(null);
  const [connected, setConnected] = useState(false);
  const [jobs, setJobs] = useState<RlJobSummary[]>([]);
  const [activeJobId, setActiveJobIdState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_KEY);
    } catch {
      return null;
    }
  });
  const [detail, setDetail] = useState<RlJobDetail | null>(null);
  const [metrics, setMetrics] = useState<RlMetric[]>([]);
  const [rollout, setRollout] = useState<RlRollout | null>(null);
  const [logs, setLogs] = useState<RlLogLine[]>([]);
  const [wsStatus, setWsStatus] = useState<'off' | 'connecting' | 'live' | 'closed'>('off');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wsNonce, setWsNonce] = useState(0);
  const statusRef = useRef<string | null>(null);
  const activeRef = useRef<string | null>(activeJobId);
  activeRef.current = activeJobId;

  const setActiveJobId = useCallback((id: string | null) => {
    setActiveJobIdState(id);
    try {
      if (id) localStorage.setItem(ACTIVE_KEY, id);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      const r = await listRlJobs();
      setJobs(r.jobs);
    } catch {
      /* backend offline */
    }
  }, []);

  // Health polling
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const h = await getRlHealth();
        if (!alive) return;
        if ((h as any)?.ok === false || (h as any)?.connected === false) {
          setHealth(null);
          setConnected(false);
          return;
        }
        setHealth(h);
        setConnected(true);
      } catch {
        if (alive) setConnected(false);
      }
    };
    void poll();
    const iv = setInterval(poll, 4000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, []);

  useEffect(() => {
    if (connected && canSyncJobs) void refreshJobs();
  }, [connected, refreshJobs, canSyncJobs]);

  // Active job: REST snapshot + live WebSocket with reconnect
  useEffect(() => {
    const jobId = activeJobId;
    if (!jobId || !canSyncJobs) {
      statusRef.current = null;
      setDetail(null);
      setMetrics([]);
      setRollout(null);
      setLogs([]);
      setWsStatus('off');
      return;
    }
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const applyJob = (job: RlJobSummary) => {
      statusRef.current = job.status;
      setDetail((prev) => (prev ? { ...prev, job } : { job, metrics: [], checkpoints: [], artifacts: [], rollout_meta: null, logs: [] }));
      setJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
    };

    const loadFull = async () => {
      try {
        const d = await getRlJob(jobId);
        if (cancelled) return;
        setDetail(d);
        setMetrics(d.metrics);
        setLogs(d.logs);
        statusRef.current = d.job.status;
        setJobs((prev) => (prev.some((j) => j.id === d.job.id) ? prev.map((j) => (j.id === d.job.id ? d.job : j)) : [d.job, ...prev]));
        if (d.rollout_meta) {
          try {
            const ro = await getRlRollout(jobId);
            if (!cancelled) setRollout(ro);
          } catch {
            /* no rollout yet */
          }
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (pollTimer || cancelled) return;
      pollTimer = setInterval(async () => {
        if (cancelled || activeRef.current !== jobId) return;
        try {
          const d = await getRlJob(jobId);
          if (cancelled) return;
          setDetail(d);
          setMetrics(d.metrics);
          setLogs(d.logs);
          statusRef.current = d.job.status;
          setJobs((prev) => prev.map((j) => (j.id === d.job.id ? d.job : j)));
          if (d.rollout_meta) {
            try {
              const ro = await getRlRollout(jobId);
              if (!cancelled) setRollout(ro);
            } catch {
              /* ignore */
            }
          }
          if (d.job.status === 'completed' || d.job.status === 'failed') stopPolling();
        } catch {
          /* keep trying */
        }
      }, 2500);
    };

    const connect = () => {
      if (cancelled) return;
      setWsStatus('connecting');
      try {
        ws = new WebSocket(rlStreamUrl(jobId));
      } catch {
        setWsStatus('closed');
        startPolling();
        return;
      }
      ws.onopen = () => {
        if (!cancelled) setWsStatus('live');
      };
      ws.onmessage = (ev) => {
        if (cancelled) return;
        let m: any;
        try {
          m = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (m.type === 'status' && m.job) applyJob(m.job as RlJobSummary);
        else if (m.type === 'metrics' && Array.isArray(m.points)) {
          setMetrics((prev) => mergeById(prev, m.points as RlMetric[]));
          setDetail((prev) => (prev ? { ...prev, metrics: mergeById(prev.metrics, m.points as RlMetric[]) } : prev));
        } else if (m.type === 'logs' && Array.isArray(m.lines)) {
          setLogs((prev) => mergeById(prev, m.lines as RlLogLine[]).slice(-200));
        } else if (m.type === 'rollout' && m.rollout) {
          setRollout(m.rollout as RlRollout);
        } else if (m.type === 'done' && m.job) {
          applyJob(m.job as RlJobSummary);
          void loadFull();
          void refreshJobs();
        }
      };
      ws.onclose = () => {
        if (cancelled) return;
        setWsStatus('closed');
        if (statusRef.current === 'running' || statusRef.current === 'queued') {
          startPolling();
          reconnectTimer = setTimeout(() => {
            if (!cancelled && activeRef.current === jobId) connect();
          }, 2000);
        }
      };
      ws.onerror = () => {
        /* onclose handles reconnect */
      };
    };

    setLoading(true);
    setDetail(null);
    setMetrics([]);
    setRollout(null);
    setLogs([]);
    setError(null);
    void loadFull().finally(() => {
      if (!cancelled) setLoading(false);
      if (!cancelled) connect();
    });

    return () => {
      cancelled = true;
      stopPolling();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [activeJobId, wsNonce, refreshJobs, canSyncJobs]);

  const submit = useCallback(
    async (params: RlSubmitParams) => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await submitRlJob(params);
        setActiveJobId(res.job_id);
        setWsNonce((n) => n + 1);
        void refreshJobs();
        return res.job_id;
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setSubmitting(false);
      }
    },
    [refreshJobs, setActiveJobId],
  );

  const stop = useCallback(async () => {
    const id = activeRef.current;
    if (!id) return;
    try {
      await stopRlJob(id);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const resume = useCallback(async () => {
    const id = activeRef.current;
    if (!id) return;
    try {
      await resumeRlJob(id);
      setWsNonce((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const selectJob = useCallback(
    (id: string | null) => {
      setActiveJobId(id);
      setWsNonce((n) => n + 1);
    },
    [setActiveJobId],
  );

  const activeJob = useMemo<RlJobSummary | null>(() => {
    if (!activeJobId) return null;
    return detail?.job ?? jobs.find((j) => j.id === activeJobId) ?? null;
  }, [activeJobId, detail, jobs]);

  return {
    health,
    connected,
    jobs,
    activeJobId,
    activeJob,
    detail,
    metrics,
    rollout,
    logs,
    wsStatus,
    loading,
    submitting,
    error,
    clearError: () => setError(null),
    refreshJobs,
    submit,
    stop,
    resume,
    selectJob,
  };
}

export function rlBackendBadge(rl: Pick<RlStudioController, 'connected' | 'activeJob' | 'health'>): { connected: boolean; label: string; training: string | null } {
  const job = rl.activeJob;
  const active = job && (job.status === 'running' || job.status === 'queued');
  const pct = job ? Math.round(Math.max(0, Math.min(1, job.progress || 0)) * 100) : 0;
  const training = active ? `Training: ${pct}% (Detached)` : null;
  const label = rl.connected ? `RL Backend: Connected (${rl.health?.device === 'cuda' ? 'GPU VM' : 'VM'})` : 'RL Backend: Offline';
  return { connected: rl.connected, label, training };
}
