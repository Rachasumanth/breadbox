import { useState } from 'react';
import type { ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import type { CameraMode } from '../../sim/render/SimRenderer';
import { useSimState, useSimTick } from '../../sim/useSimEngine';
import {
  ARENA_TOOLS,
  arenaUi,
  clearDynamicArena,
  removeEntity,
  rotateEntity,
  scaleEntity,
  useArenaUi,
  type ArenaTool,
} from '../../sim/arena/arenaStore';
import { defaultArena, type ArenaSpec } from '@breadbox/digital-twin';
import { Icon } from '../icons';
import { RLStudio, type RlBackendBadge } from './RLStudio';
import type { RlStudioController } from './useRlStudio';

const CAMERA_MODES: Array<{ id: CameraMode; label: string }> = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'follow', label: 'Follow' },
  { id: 'top', label: 'Top-Down' },
  { id: 'pov', label: 'Sensor POV' },
];

const SPEEDS = [0.25, 1, 2, 4];

export function SimSubBar({
  engine,
  subMode,
  onSubMode,
  rlBackend,
  cloudSim,
  onCloudSim,
}: {
  engine: SimEngineClient;
  subMode: 'sandbox' | 'rl';
  onSubMode: (m: 'sandbox' | 'rl') => void;
  rlBackend: RlBackendBadge;
  cloudSim?: { status: 'idle' | 'busy' | 'ok' | 'err'; label: string };
  onCloudSim?: () => void;
}) {
  const state = useSimState(engine);
  const clientBadge = state.clientBackend === 'webgpu' ? 'Client: WebGPU' : state.clientBackend === 'webgl2' ? 'Client: WebGL2 Fallback' : 'Client: loading…';
  const sabUnavailable = typeof SharedArrayBuffer === 'undefined';
  return (
    <div className="sim-subbar">
      <div className="sim-subswitch" role="tablist" aria-label="Simulation mode">
        <button type="button" role="tab" aria-selected={subMode === 'sandbox'} className={subMode === 'sandbox' ? 'is-active' : ''} onClick={() => onSubMode('sandbox')}>
          Sandbox Test
        </button>
        <button type="button" role="tab" aria-selected={subMode === 'rl'} className={subMode === 'rl' ? 'is-active' : ''} onClick={() => onSubMode('rl')}>
          RL Studio
        </button>
      </div>
      <div className="sim-badges">
        <span className={`sim-badge ${state.clientBackend === 'webgpu' ? 'is-gpu' : ''}`} title={state.gpuRaycast || 'Renderer backend'}>
          <i className="sim-badge-dot" /> {clientBadge}
        </span>
        <span className={`sim-badge ${rlBackend.connected ? 'is-gpu' : ''}`} title="Backend VM RL training service">
          <i className="sim-badge-dot" /> {rlBackend.label}
        </span>
        {sabUnavailable && (
          <span className="sim-badge" data-testid="sim-sab-fallback" title="SharedArrayBuffer unavailable — using single-threaded WASM physics worker">
            <i className="sim-badge-dot" /> WASM single-thread fallback
          </span>
        )}
        {onCloudSim && (
          <button
            type="button"
            className={`sim-badge sim-cloud-btn ${cloudSim?.status === 'ok' ? 'is-gpu' : cloudSim?.status === 'err' ? 'is-warn' : ''}`}
            onClick={onCloudSim}
            disabled={cloudSim?.status === 'busy'}
            data-testid="cloud-sim-btn"
            title="Offload the deterministic power/ERC rollout to the server when local physics is too heavy"
          >
            <i className="sim-badge-dot" /> {cloudSim?.label ?? 'Cloud Sim offload'}
          </button>
        )}
        {rlBackend.training && (
          <span className="sim-badge is-training" title="Detached RL training progress (keeps running if you close this tab)">
            <i className="sim-badge-dot" /> {rlBackend.training}
          </span>
        )}
      </div>
    </div>
  );
}

export function SandboxToolbar({
  engine,
  cameraMode,
  onCameraMode,
}: {
  engine: SimEngineClient;
  cameraMode: CameraMode;
  onCameraMode: (m: CameraMode) => void;
}) {
  useSimTick(engine);
  const state = useSimState(engine);
  const frame = engine.latestFrame;
  const controllerLabel = state.policy.loaded ? `Policy: ${state.policy.name ?? 'ONNX'}` : state.firmware.running ? 'Firmware: AVR' : state.firmware.error ? 'Firmware unavailable' : 'Idle';
  return (
    <div className="sim-toolbar">
      <div className="sim-tool-group">
        <button type="button" className={`sim-play-btn ${!state.paused ? 'is-running' : ''}`} onClick={() => engine.togglePlay()} title={state.paused ? 'Play' : 'Pause'}>
          <Icon name={state.paused ? 'play' : 'pause'} size={15} />
        </button>
        <button type="button" className="sim-tool-btn" onClick={() => engine.stepOnce(4)} disabled={!state.paused} title="Step one 60 Hz frame">
          Step
        </button>
        <button type="button" className="sim-tool-btn" onClick={() => engine.reset()} title="Reset simulation">
          <Icon name="reset" size={14} /> Reset
        </button>
        <span className="sim-clock mono">{(frame?.simTime ?? 0).toFixed(2)}s</span>
      </div>

      <div className="sim-tool-group">
        <span className="sim-tool-label">Speed</span>
        {SPEEDS.map((s) => (
          <button key={s} type="button" className={`sim-seg ${state.timeScale === s ? 'is-active' : ''}`} onClick={() => engine.setTimeScale(s)}>
            {s}×
          </button>
        ))}
      </div>

      <div className="sim-tool-group">
        <span className="sim-tool-label">Camera</span>
        {CAMERA_MODES.map((c) => (
          <button key={c.id} type="button" className={`sim-seg ${cameraMode === c.id ? 'is-active' : ''}`} onClick={() => onCameraMode(c.id)}>
            {c.label}
          </button>
        ))}
      </div>

      <label className="sim-tool-group sim-soc" title="Battery starting state of charge — genuinely drains during runtime">
        <span className="sim-tool-label">Battery SoC</span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(state.initialSoc * 100)}
          style={{ ['--fill' as string]: `${Math.round(state.initialSoc * 100)}%` }}
          onChange={(e) => engine.setInitialSoc(Number(e.target.value) / 100)}
          aria-label="Battery starting state of charge"
        />
        <b className="mono">{Math.round(state.initialSoc * 100)}%</b>
      </label>

      <button
        type="button"
        className={`sim-toggle ${state.randomization ? 'is-on' : ''}`}
        onClick={() => engine.setRandomization(!state.randomization)}
        title="Domain Randomization Preview: mass ±10%, floor friction ±25%, motor torque ±15%, sensor noise"
      >
        Domain Rand
      </button>

      <button
        type="button"
        className={`sim-toggle ${state.lowPower ? 'is-on' : ''}`}
        onClick={() => engine.setLowPower(!state.lowPower)}
        title="Performance / Low-Power Mode: lower render resolution, disable shadows, 30 Hz telemetry frames"
        data-testid="sim-low-power-btn"
      >
        Low-Power
      </button>

      <span className={`sim-controller-chip ${state.firmware.error ? 'is-warn' : ''}`} title={state.firmware.error ?? controllerLabel}>
        {controllerLabel}
      </span>
    </div>
  );
}

export function ArenaPanel({ engine }: { engine: SimEngineClient }) {
  const state = useSimState(engine);
  const ui = useArenaUi();
  const arena = state.arena;
  if (!arena) return null;
  const selectedObstacle = ui.selectedId ? arena.obstacles.find((o) => o.id === ui.selectedId) : undefined;
  const selectedPatch = ui.selectedId ? arena.patches.find((p) => p.id === ui.selectedId) : undefined;
  const toolDef = ARENA_TOOLS.find((t) => t.id === ui.tool);
  const update = (next: ArenaSpec) => engine.setArena(next, { keepState: true });

  return (
    <aside className="arena-panel" aria-label="Arena environment builder">
      <div className="arena-panel-head">
        <b>Arena Sandbox</b>
        <span className="mono">{arena.obstacles.length} obs · {arena.patches.length} patches</span>
      </div>
      <div className="arena-tools">
        {ARENA_TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`arena-tool ${ui.tool === t.id ? 'is-active' : ''} ${t.id === 'delete' ? 'is-danger' : ''}`}
            onClick={() => {
              arenaUi.setTool(t.id as ArenaTool);
              if (t.id !== 'select') arenaUi.select(null);
            }}
            title={t.hint}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="arena-hint">{toolDef?.hint}</div>

      <div className="arena-list">
        {arena.obstacles.map((o) => (
          <button key={o.id} type="button" className={`arena-row ${ui.selectedId === o.id ? 'is-active' : ''}`} onClick={() => arenaUi.select(o.id)}>
            <span className="arena-dot" style={{ background: o.color ?? '#bbb' }} />
            <span>{o.label ?? o.kind}</span>
            <em className="mono">{o.kind}</em>
          </button>
        ))}
        {arena.patches.map((p) => (
          <button key={p.id} type="button" className={`arena-row ${ui.selectedId === p.id ? 'is-active' : ''}`} onClick={() => arenaUi.select(p.id)}>
            <span className="arena-dot" style={{ background: p.color ?? '#bbb' }} />
            <span>{p.label ?? 'patch'}</span>
            <em className="mono">μ {p.friction}</em>
          </button>
        ))}
        {arena.obstacles.length === 0 && arena.patches.length === 0 && <div className="arena-empty">Empty arena — add a wall, box, ramp or friction patch.</div>}
      </div>

      {(selectedObstacle || selectedPatch) && (
        <div className="arena-inspector">
          <div className="arena-inspector-title">
            <b>{selectedObstacle?.label ?? selectedObstacle?.kind ?? selectedPatch?.label ?? 'patch'}</b>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                update(removeEntity(arena, ui.selectedId!));
                arenaUi.select(null);
              }}
              title="Delete selected"
            >
              <Icon name="trash" size={12} /> Delete
            </button>
          </div>
          {selectedObstacle && (
            <div className="arena-inspector-grid">
              <span>Position</span>
              <b className="mono">
                {selectedObstacle.position[0].toFixed(2)}, {selectedObstacle.position[1].toFixed(2)} m
              </b>
              <span>Size</span>
              <b className="mono">{selectedObstacle.size.map((v) => v.toFixed(2)).join(' × ')} m</b>
              <span>Yaw</span>
              <b className="mono">{Math.round(((selectedObstacle.yaw ?? 0) * 180) / Math.PI)}°</b>
            </div>
          )}
          {selectedPatch && (
            <div className="arena-inspector-grid">
              <span>Position</span>
              <b className="mono">
                {selectedPatch.position[0].toFixed(2)}, {selectedPatch.position[1].toFixed(2)} m
              </b>
              <span>Size</span>
              <b className="mono">{selectedPatch.size.map((v) => v.toFixed(2)).join(' × ')} m</b>
              <span>Friction</span>
              <b className="mono">μ {selectedPatch.friction}</b>
            </div>
          )}
          <div className="arena-inspector-actions">
            <button type="button" className="mini-btn" onClick={() => update(scaleEntity(arena, ui.selectedId!, 0.88))} title="Scale down">
              − Size
            </button>
            <button type="button" className="mini-btn" onClick={() => update(scaleEntity(arena, ui.selectedId!, 1.14))} title="Scale up">
              + Size
            </button>
            <button type="button" className="mini-btn" onClick={() => update(rotateEntity(arena, ui.selectedId!, -Math.PI / 12))} title="Rotate -15°">
              ⟲ 15°
            </button>
            <button type="button" className="mini-btn" onClick={() => update(rotateEntity(arena, ui.selectedId!, Math.PI / 12))} title="Rotate +15°">
              ⟳ 15°
            </button>
          </div>
        </div>
      )}

      <div className="arena-footer">
        <button type="button" className="mini-btn" onClick={() => update(defaultArena())} title="Restore the default obstacle course">
          Default course
        </button>
        <button type="button" className="mini-btn" onClick={() => update(clearDynamicArena(arena))} title="Remove all obstacles and patches">
          Clear arena
        </button>
      </div>
    </aside>
  );
}

export function SimulateLayer({
  doc,
  engine,
  subMode,
  onSubMode,
  rlBackend,
  rl,
  cameraMode,
  onCameraMode,
  onToast,
  verified,
  onRequireAuth,
}: {
  doc: ProjectDoc | null;
  engine: SimEngineClient;
  subMode: 'sandbox' | 'rl';
  onSubMode: (m: 'sandbox' | 'rl') => void;
  rlBackend: RlBackendBadge;
  rl: RlStudioController;
  cameraMode: CameraMode;
  onCameraMode: (m: CameraMode) => void;
  onToast: (msg: string) => void;
  verified?: boolean;
  onRequireAuth?: (reason: string) => boolean;
}) {
  const state = useSimState(engine);
  const [panelOpen, setPanelOpen] = useState(true);
  const [cloudSim, setCloudSim] = useState<{ status: 'idle' | 'busy' | 'ok' | 'err'; label: string }>({ status: 'idle', label: 'Cloud Sim offload' });
  const runCloudSim = async () => {
    if (!doc) return;
    setCloudSim({ status: 'busy', label: 'Cloud Sim…' });
    try {
      const res = await fetch('/api/sim/cloud', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      const label = j.ok ? `Cloud Sim: OK (${j.durationMs} ms)` : `Cloud Sim: ${j.errors} fault(s)`;
      setCloudSim({ status: j.ok ? 'ok' : 'err', label });
      onToast(j.ok ? `Cloud Sim offload passed in ${j.durationMs} ms — server power/ERC rollout clean.` : `Cloud Sim found ${j.errors} fault(s): ${j.diagnostics?.[0]?.title ?? 'check diagnostics'}`);
    } catch (e) {
      setCloudSim({ status: 'err', label: 'Cloud Sim unavailable' });
      onToast(`Cloud Sim failed: ${(e as Error).message}`);
    }
  };
  return (
    <div className="sim-layer">
      <SimSubBar engine={engine} subMode={subMode} onSubMode={onSubMode} rlBackend={rlBackend} cloudSim={cloudSim} onCloudSim={() => void runCloudSim()} />
      {state.status === 'error' && <div className="sim-error-banner">Simulation error: {state.error}</div>}
      {subMode === 'sandbox' ? (
        <>
          {panelOpen ? (
            <div className="arena-panel-wrap">
              <ArenaPanel engine={engine} />
              <button type="button" className="arena-collapse" onClick={() => setPanelOpen(false)} title="Collapse arena panel">
                <Icon name="chevronLeft" size={13} />
              </button>
            </div>
          ) : (
            <button type="button" className="arena-reopen" onClick={() => setPanelOpen(true)}>
              Arena
            </button>
          )}
          <div className="sim-toolbar-wrap">
            <SandboxToolbar engine={engine} cameraMode={cameraMode} onCameraMode={onCameraMode} />
          </div>
        </>
      ) : (
        <div className="rl-studio-wrap">
          <RLStudio engine={engine} backend={rlBackend} rl={rl} onOpenSandbox={() => onSubMode('sandbox')} onToast={onToast} verified={verified} onRequireAuth={onRequireAuth} />
        </div>
      )}
    </div>
  );
}
