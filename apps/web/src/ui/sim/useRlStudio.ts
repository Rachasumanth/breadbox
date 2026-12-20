import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRlHealth,
  getRlJob,
  getRlRollout,
  isRlAuthError,
  listRlJobs,
  resumeRlJob,
  RlApiError,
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
const HEALTH_POLL_MS = 4000;
const HEALTH_OFFLINE_BACKOFF_MS = 30_000;
const STATUS_POLL_MS = 2500;
const MAX_WS_RECONNECTS = 8;
const WS_BACKOFF_BASE_MS = 1500;
const WS_BACKOFF_MAX_MS = 30_000;
const MAX_POLL_ERRORS = 5;
const WS_AUTH_CLOSE_CODES = new Set([1008, 4001, 4003, 4401, 4403]);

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
  healthError?: string | null;
  clearError: () => void;
  refreshJobs: () => Promise<void>;
  submit: (params: RlSubmitParams) => Promise<string>;
  stop: () => Promise<void>;
  resume: () => Promise<void>;
  selectJob: (id: string | null) => void;
}

/**
 * Live RL Studio state: health polling, persisted active job, WebSocket stream
 * with automatic reconnect (capped with backoff) after a browser refresh, and REST actions.
 */
export function useRlStudio(opts: { canSyncJobs?: boolean; enabled?: boolean } = {}): RlStudioController {
  const canSyncJobs = opts.canSyncJobs !== false;
  const enabled = opts.enabled !== false;
  const [health, setHealth] = useState<RlHealth | null>(null);
  const [connected, setConnected] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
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
      setJobs(Array.isArray(r?.jobs) ? r.jobs : []);
    } catch (e) {
      if (isRlAuthError(e) || (e instanceof RlApiError && e.status === 503)) {
        setError(e.message);
      }
    }
  }, []);

  // Health polling (chained timeout + AbortController to avoid overlapping hangs;
  // backs off to 30s when offline/unhealthy and pauses entirely when !enabled).
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight: AbortController | null = null;

    const schedule = (delayMs: number) => {
      if (!alive) return;
      timer = setTimeout(() => {
        void poll();
      }, delayMs);
    };

    const poll = async () => {
      if (!alive) return;
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      let healthy = false;
      try {
        const h = await getRlHealth(controller.signal);
        if (!alive) return;
        if (!h || (h as any).ok !== true || (h as any).connected === false) {
          const reason =
            typeof (h as any)?.error === 'string'
              ? (h as any).error
              : typeof (h as any)?.detail === 'string'
                ? (h as any).detail
                : 'reported unhealthy status.';
          setHealth(null);
          setConnected(false);
          setHealthError(reason);
          return;
        }
        healthy = true;
        setHealth(h);
        setConnected(true);
        setHealthError(null);
      } catch (e) {
        if (!alive || controller.signal.aborted) return;
        setHealth(null);
        setConnected(false);
        setHealthError(e instanceof Error ? e.message : 'Unreachable.');
      } finally {
        if (inFlight === controller) inFlight = null;
        schedule(healthy ? HEALTH_POLL_MS : HEALTH_OFFLINE_BACKOFF_MS);
      }
    };

    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      inFlight?.abort();
    };
  }, [enabled]);

  useEffect(() => {
    if (enabled && connected && canSyncJobs) void refreshJobs();
  }, [enabled, connected, refreshJobs, canSyncJobs]);

  // Active job: REST snapshot + live WebSocket with capped exponential backoff reconnect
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
    let pollInFlight = false;
    let pollErrors = 0;
    let reconnectAttempts = 0;
    let loadController: AbortController | null = null;

    const applyJob = (job: RlJobSummary) => {
      statusRef.current = job.status;
      setDetail((prev) => (prev ? { ...prev, job } : { job, metrics: [], checkpoints: [], artifacts: [], rollout_meta: null, logs: [] }));
      setJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
    };

    const loadFull = async () => {
      loadController?.abort();
      const controller = new AbortController();
      loadController = controller;
      try {
        const d = await getRlJob(jobId, controller.signal);
        if (cancelled) return;
        setDetail(d);
        setMetrics(d.metrics);
        setLogs(d.logs);
        statusRef.current = d.job.status;
        setJobs((prev) => (prev.some((j) => j.id === d.job.id) ? prev.map((j) => (j.id === d.job.id ? d.job : j)) : [d.job, ...prev]));
        if (d.rollout_meta) {
          try {
            const ro = await getRlRollout(jobId, controller.signal);
            if (!cancelled) setRollout(ro);
          } catch {
            /* no rollout yet */
          }
        }
      } catch (e) {
        if (!cancelled && !controller.signal.aborted) {
          setError((e as Error).message);
        }
      } finally {
        if (loadController === controller) loadController = null;
      }
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const detachWs = (socket: WebSocket | null) => {
      if (!socket) return;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    };

    const startPolling = () => {
      if (pollTimer || cancelled) return;
      pollTimer = setInterval(() => {
        if (cancelled || activeRef.current !== jobId || pollInFlight) return;
        pollInFlight = true;
        void (async () => {
          try {
            const d = await getRlJob(jobId);
            if (cancelled) return;
            pollErrors = 0;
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
            if (d.job.status === 'completed' || d.job.status === 'failed' || d.job.status === 'paused') {
              stopPolling();
            }
          } catch (e) {
            if (cancelled) return;
            pollErrors += 1;
            if (e instanceof RlApiError && (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 503)) {
              setError(e.message);
              if (e.status === 401 || e.status === 403 || e.status === 404) {
                stopPolling();
                if (reconnectTimer) {
                  clearTimeout(reconnectTimer);
                  reconnectTimer = null;
                }
              }
            } else if (pollErrors >= MAX_POLL_ERRORS) {
              setError('Lost connection to RL job updates. Select the job or retry when the backend is reachable.');
              stopPolling();
            }
          } finally {
            pollInFlight = false;
          }
        })();
      }, STATUS_POLL_MS);
    };

    const connect = () => {
      if (cancelled) return;
      detachWs(ws);
      ws = null;
      setWsStatus('connecting');
      let socket: WebSocket;
      try {
        socket = new WebSocket(rlStreamUrl(jobId));
      } catch {
        setWsStatus('closed');
        startPolling();
        return;
      }
      ws = socket;
      socket.onopen = () => {
        if (cancelled || ws !== socket) return;
        reconnectAttempts = 0;
        stopPolling();
        setWsStatus('live');
      };
      socket.onmessage = (ev) => {
        if (cancelled || ws !== socket) return;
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
          stopPolling();
          void loadFull();
          void refreshJobs();
        }
      };
      socket.onclose = (ev) => {
        if (cancelled || ws !== socket) return;
        ws = null;
        setWsStatus('closed');
        if (WS_AUTH_CLOSE_CODES.has(ev.code)) {
          stopPolling();
          setError('Live stream closed due to authorization error. Sign in with a verified email to monitor RL jobs.');
          return;
        }
        if (statusRef.current === 'running' || statusRef.current === 'queued') {
          startPolling();
          if (reconnectAttempts >= MAX_WS_RECONNECTS) {
            setError('Live stream disconnected after multiple retries — falling back to status polling.');
            return;
          }
          const delay = Math.min(WS_BACKOFF_MAX_MS, WS_BACKOFF_BASE_MS * 2 ** reconnectAttempts);
          reconnectAttempts += 1;
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!cancelled && activeRef.current === jobId) connect();
          }, delay);
        }
      };
      socket.onerror = () => {
        /* onclose handles reconnect / fallback */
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
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      loadController?.abort();
      detachWs(ws);
      ws = null;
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
    healthError,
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
