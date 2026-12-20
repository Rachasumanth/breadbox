import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc } from '../../types';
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
  updateObstacle,
  useArenaUi,
  type ArenaTool,
} from '../../sim/arena/arenaStore';
import { defaultArena, type ArenaSpec } from '@breadbox/digital-twin';
import { Icon } from '../icons';
import { RLStudio, type RlBackendBadge } from './RLStudio';
import type { RlStudioController } from './useRlStudio';
import { ControllerPanel, detectControllableDevices } from './ControllerPanel';
import { DeviceProbePanel } from './DeviceProbePanel';
import { FmeaPanel } from './FmeaPanel';
import { ScenariosPanel } from './ScenariosPanel';
import { SurvivalCertificatePanel } from './SurvivalCertificatePanel';
import { getSimCapabilities, type SimSubMode } from './simHelpers';

const ALL_CAMERA_MODES: Array<{ id: CameraMode; label: string; mobileOnly?: boolean }> = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'follow', label: 'Follow', mobileOnly: true },
  { id: 'top', label: 'Top-Down' },
  { id: 'pov', label: 'Sensor POV', mobileOnly: true },
];

const SPEEDS = [0.25, 1, 2, 4];

export function SimSubBar({
  engine,
  subMode,
  onSubMode,
  rlBackend,
  hasRl,
  hasController,
  controllerOpen,
  onToggleController,
  cloudSim,
  onCloudSim,
}: {
  engine: SimEngineClient;
  subMode: SimSubMode;
  onSubMode: (m: SimSubMode) => void;
  rlBackend: RlBackendBadge;
  hasRl: boolean;
  hasController?: boolean;
  controllerOpen?: boolean;
  onToggleController?: () => void;
  cloudSim?: { status: 'idle' | 'busy' | 'ok' | 'err'; label: string };
  onCloudSim?: () => void;
}) {
  const state = useSimState(engine);
  const [infoOpen, setInfoOpen] = useState(false);
  const popWrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!infoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (popWrapRef.current && !popWrapRef.current.contains(e.target as Node)) {
        setInfoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [infoOpen]);
  const clientBadge = state.clientBackend === 'webgpu' ? 'WebGPU' : state.clientBackend === 'webgl2' ? 'WebGL2' : 'Loading…';
  const sabUnavailable = typeof SharedArrayBuffer === 'undefined';

  return (
    <div className="sim-subbar">
      <div className="sim-subswitch" role="tablist" aria-label="Simulation mode">
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'sandbox'}
          className={subMode === 'sandbox' ? 'is-active' : ''}
          onClick={() => onSubMode('sandbox')}
        >
          Bench Test
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'scenarios'}
          className={subMode === 'scenarios' ? 'is-active' : ''}
          onClick={() => onSubMode('scenarios')}
          data-testid="sim-tab-scenarios"
        >
          Scenarios
        </button>
        {hasRl && (
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'rl'}
            className={subMode === 'rl' ? 'is-active' : ''}
            onClick={() => onSubMode('rl')}
            data-testid="sim-tab-rl"
          >
            RL Studio
          </button>
        )}
      </div>

      {subMode === 'sandbox' && state.policy.loaded && (
        <div
          className="sim-policy-switch"
          role="group"
          aria-label="Robot controller mode"
          data-testid="sim-policy-toggle"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2,
            padding: 2,
            borderRadius: 8,
            border: '1px solid var(--border)',
            background: '#f7f7f4',
          }}
        >
          <button
            type="button"
            className={`sim-seg ${state.controllerMode === 'policy' ? 'is-active' : ''}`}
            style={{
              height: 24,
              padding: '0 8px',
              border: 'none',
              ...(state.controllerMode === 'policy'
                ? { background: '#059669', color: '#fff' }
                : { background: 'transparent' }),
            }}
            onClick={() => engine.setController('policy')}
            data-testid="sim-mode-policy-btn"
            title={`Run trained RL policy: ${state.policy.name ?? 'ONNX'}`}
          >
            RL Policy
          </button>
          <button
            type="button"
            className={`sim-seg ${state.controllerMode === 'firmware' || state.controllerMode === 'manual' ? 'is-active' : ''}`}
            style={{
              height: 24,
              padding: '0 8px',
              border: 'none',
              ...(state.controllerMode === 'firmware' || state.controllerMode === 'manual'
                ? { background: 'var(--ink)', color: '#fff' }
                : { background: 'transparent' }),
            }}
            onClick={() => engine.setController(state.firmware.error && !state.firmware.loaded ? 'manual' : 'firmware')}
            data-testid="sim-mode-firmware-btn"
            title="Switch to Arduino firmware / manual control to compare"
          >
            Firmware / Manual
          </button>
        </div>
      )}

      {subMode === 'sandbox' && hasController && onToggleController && (
        <button
          type="button"
          className={`sim-controller-toggle mini-btn${controllerOpen ? ' is-on' : ''}`}
          onClick={onToggleController}
          aria-expanded={!!controllerOpen}
          data-testid="sim-controller-toggle-btn"
          title="Open tactile manual controller & input triggers"
        >
          Controller
        </button>
      )}

      <div className="sim-status-pop-wrap" ref={popWrapRef}>
        <button
          type="button"
          className={`sim-badge sim-status-btn ${cloudSim?.status === 'err' ? 'is-warn' : state.clientBackend === 'webgpu' ? 'is-gpu' : ''}`}
          onClick={() => setInfoOpen((v) => !v)}
          aria-expanded={infoOpen}
          data-testid="sim-engine-popover-btn"
          title="Physics engine & cloud sim options"
        >
          <i className="sim-badge-dot" />
          Engine · {clientBadge}
          {rlBackend.training ? ` · ${rlBackend.training}` : ''}
        </button>
        {infoOpen && (
          <div className="sim-status-popover" role="dialog" aria-label="Simulation engine status">
            <div className="sim-pop-row">
              <span>Renderer</span>
              <b className="mono">{clientBadge}</b>
            </div>
            <div className="sim-pop-row">
              <span>Physics Worker</span>
              <b className="mono">{sabUnavailable ? 'WASM 1-thread' : 'WASM SAB'}</b>
            </div>
            <div className="sim-pop-row">
              <span>RL Backend</span>
              <b className="mono">{rlBackend.connected ? 'Connected' : 'Offline'}</b>
            </div>
            {!hasRl && (
              <div className="sim-pop-note">
                RL Studio is enabled on mobile robots with driven wheel motors.
              </div>
            )}
            {onCloudSim && (
              <button
                type="button"
                className={`mini-btn sim-pop-cloud ${cloudSim?.status === 'ok' ? 'is-on' : ''}`}
                onClick={onCloudSim}
                disabled={cloudSim?.status === 'busy'}
                data-testid="cloud-sim-btn"
              >
                {cloudSim?.label ?? 'Cloud Sim offload'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function SandboxToolbar({
  engine,
  cameraMode,
  onCameraMode,
  isMobile,
  hasBattery,
  hasRangeSensor,
}: {
  engine: SimEngineClient;
  cameraMode: CameraMode;
  onCameraMode: (m: CameraMode) => void;
  isMobile: boolean;
  hasBattery: boolean;
  hasRangeSensor: boolean;
}) {
  useSimTick(engine);
  const state = useSimState(engine);
  const frame = engine.latestFrame;
  const controllerLabel = state.controllerMode === 'policy' && state.policy.loaded
    ? `RL: ${state.policy.name ?? 'ONNX'}`
    : state.controllerMode === 'manual'
      ? 'Manual Control'
      : state.firmware.running
        ? 'Firmware: AVR'
        : state.firmware.error
          ? 'Firmware unavailable'
          : state.policy.loaded
            ? `Policy ready: ${state.policy.name ?? 'ONNX'}`
            : 'Idle';
  const cameraModes = ALL_CAMERA_MODES.filter((c) => !c.mobileOnly || isMobile || (c.id === 'pov' && hasRangeSensor));
  const isWalkingRig =
    state.manifest?.rigType === 'rl-robot-spider' || state.manifest?.rigType === 'robot-dog';
  const effectiveCameraModes = isWalkingRig && !cameraModes.some((c) => c.id === 'follow')
    ? [...cameraModes, ALL_CAMERA_MODES.find((c) => c.id === 'follow')!]
    : cameraModes;
  const [userPickedCam, setUserPickedCam] = useState(false);
  const projectId = state.manifest?.meta?.projectId;
  useEffect(() => {
    setUserPickedCam(false);
  }, [projectId]);
  const activeCameraMode: CameraMode =
    isWalkingRig && !userPickedCam && cameraMode === 'orbit' ? 'follow' : cameraMode;

  return (
    <div className="sim-toolbar">
      <div className="sim-tool-group">
        <button
          type="button"
          className={`sim-play-btn ${!state.paused ? 'is-running' : ''}`}
          onClick={() => engine.togglePlay()}
          title={state.paused ? 'Play' : 'Pause'}
        >
          <Icon name={state.paused ? 'play' : 'pause'} size={15} />
        </button>
        <button
          type="button"
          className="sim-tool-btn"
          onClick={() => engine.stepOnce(4)}
          disabled={!state.paused}
          title="Step one 60 Hz frame"
        >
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
          <button
            key={s}
            type="button"
            className={`sim-seg ${state.timeScale === s ? 'is-active' : ''}`}
            onClick={() => engine.setTimeScale(s)}
          >
            {s}×
          </button>
        ))}
      </div>

      <div className="sim-tool-group">
        <span className="sim-tool-label">Camera</span>
        {effectiveCameraModes.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`sim-seg ${activeCameraMode === c.id ? 'is-active' : ''}`}
            onClick={() => {
              setUserPickedCam(true);
              onCameraMode(c.id);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>

      {hasBattery ? (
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
      ) : (
        <span className="sim-usb-chip mono" data-testid="sim-usb-power-chip" title="No battery wired — powered by regulated USB 5V">
          USB 5V · No battery
        </span>
      )}

      {isMobile && (
        <button
          type="button"
          className={`sim-toggle ${state.randomization ? 'is-on' : ''}`}
          onClick={() => engine.setRandomization(!state.randomization)}
          title="Domain Randomization Preview: mass ±10%, floor friction ±25%, motor torque ±15%, sensor noise"
        >
          Domain Rand
        </button>
      )}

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

export function ArenaPanel({
  engine,
  showPose = true,
  embedded = false,
}: {
  engine: SimEngineClient;
  showPose?: boolean;
  embedded?: boolean;
}) {
  const state = useSimState(engine);
  const ui = useArenaUi();
  const arena = state.arena;
  if (!arena) {
    const empty = (
      <div className="arena-empty" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span>Arena environment is not initialized yet.</span>
        <button type="button" className="mini-btn" onClick={() => engine.setArena(defaultArena(), { keepState: true })}>
          Load default arena
        </button>
      </div>
    );
    return embedded ? <div className="arena-embedded">{empty}</div> : <aside className="arena-panel" aria-label="Arena environment builder">{empty}</aside>;
  }
  const selectedObstacle = ui.selectedId ? arena.obstacles.find((o) => o.id === ui.selectedId) : undefined;
  const selectedPatch = ui.selectedId ? arena.patches.find((p) => p.id === ui.selectedId) : undefined;
  const toolDef = ARENA_TOOLS.find((t) => t.id === ui.tool);
  const update = (next: ArenaSpec) => engine.setArena(next, { keepState: true });
  const restoreDefaultCourse = () => {
    const base = defaultArena();
    // Keep the live environment (sun clock, wind, water) when only the obstacle course is reset.
    update({ ...base, environment: arena.environment ?? base.environment });
  };

  const body = (
    <>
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
        {arena.obstacles.length === 0 && arena.patches.length === 0 && (
          <div className="arena-empty">Empty arena — add a wall, box, ramp or friction patch.</div>
        )}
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
                {selectedObstacle.position[0].toFixed(2)}, {selectedObstacle.position[1].toFixed(2)}, {selectedObstacle.position[2].toFixed(2)} m
              </b>
              <span>Size</span>
              <b className="mono">{selectedObstacle.size.map((v) => v.toFixed(2)).join(' × ')} m</b>
              <span>Yaw / Tilt / Roll</span>
              <b className="mono">
                {Math.round(((selectedObstacle.yaw ?? 0) * 180) / Math.PI)}° / {Math.round(((selectedObstacle.tilt ?? 0) * 180) / Math.PI)}° / {Math.round(((selectedObstacle.roll ?? 0) * 180) / Math.PI)}°
              </b>
            </div>
          )}
          {selectedObstacle && (
            <div className="arena-env-list" style={{ marginTop: 6 }}>
              <label className="arena-env-row">
                <span className="arena-env-name">Height Z</span>
                <input
                  type="range"
                  min={0}
                  max={250}
                  value={Math.round(selectedObstacle.position[2] * 100)}
                  aria-label="Obstacle height Z"
                  onChange={(e) => {
                    const z = Number(e.target.value) / 100;
                    update(updateObstacle(arena, selectedObstacle.id, { position: [selectedObstacle.position[0], selectedObstacle.position[1], z] }));
                  }}
                />
                <b className="mono">{selectedObstacle.position[2].toFixed(2)}m</b>
              </label>
              <label className="arena-env-row">
                <span className="arena-env-name">Tilt</span>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  value={Math.round(((selectedObstacle.tilt ?? 0) * 180) / Math.PI)}
                  aria-label="Obstacle tilt angle"
                  onChange={(e) => update(updateObstacle(arena, selectedObstacle.id, { tilt: (Number(e.target.value) * Math.PI) / 180 }))}
                />
                <b className="mono">{Math.round(((selectedObstacle.tilt ?? 0) * 180) / Math.PI)}°</b>
              </label>
              <label className="arena-env-row">
                <span className="arena-env-name">Roll</span>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  value={Math.round(((selectedObstacle.roll ?? 0) * 180) / Math.PI)}
                  aria-label="Obstacle roll angle"
                  onChange={(e) => update(updateObstacle(arena, selectedObstacle.id, { roll: (Number(e.target.value) * Math.PI) / 180 }))}
                />
                <b className="mono">{Math.round(((selectedObstacle.roll ?? 0) * 180) / Math.PI)}°</b>
              </label>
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

      {showPose && (
        <div className="arena-env" data-testid="sim-robot-pose-panel">
          <div className="arena-panel-head">
            <b>Robot 3D Pose</b>
            <button
              type="button"
              className="mini-btn"
              style={{ padding: '1px 6px', fontSize: 10 }}
              onClick={() => engine.setSpawnPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 }, true)}
              title="Reset robot spawn pose to origin on the ground"
            >
              Reset
            </button>
          </div>
          <div className="arena-hint">Arrange the robot in 3D space (elevation Z for drones/ramps, pitch/roll for tilt recovery).</div>
          <div className="arena-env-list">
            <label className="arena-env-row">
              <span className="arena-env-name">Elev Z</span>
              <input
                type="range"
                min={0}
                max={200}
                value={Math.round((arena.spawn.z ?? 0) * 100)}
                data-testid="sim-pose-z"
                aria-label="Robot spawn elevation Z"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, z: Number(e.target.value) / 100 }, true)}
              />
              <b className="mono">{(arena.spawn.z ?? 0).toFixed(2)}m</b>
            </label>
            <label className="arena-env-row">
              <span className="arena-env-name">Spawn X</span>
              <input
                type="range"
                min={-200}
                max={200}
                value={Math.round(arena.spawn.x * 100)}
                aria-label="Robot spawn X"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, x: Number(e.target.value) / 100 }, true)}
              />
              <b className="mono">{arena.spawn.x.toFixed(1)}m</b>
            </label>
            <label className="arena-env-row">
              <span className="arena-env-name">Spawn Y</span>
              <input
                type="range"
                min={-200}
                max={200}
                value={Math.round(arena.spawn.y * 100)}
                aria-label="Robot spawn Y"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, y: Number(e.target.value) / 100 }, true)}
              />
              <b className="mono">{arena.spawn.y.toFixed(1)}m</b>
            </label>
            <label className="arena-env-row">
              <span className="arena-env-name">Yaw</span>
              <input
                type="range"
                min={-180}
                max={180}
                value={Math.round((arena.spawn.yaw * 180) / Math.PI)}
                aria-label="Robot spawn yaw"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, yaw: (Number(e.target.value) * Math.PI) / 180 }, true)}
              />
              <b className="mono">{Math.round((arena.spawn.yaw * 180) / Math.PI)}°</b>
            </label>
            <label className="arena-env-row">
              <span className="arena-env-name">Pitch</span>
              <input
                type="range"
                min={-45}
                max={45}
                value={Math.round(((arena.spawn.pitch ?? 0) * 180) / Math.PI)}
                aria-label="Robot spawn pitch"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, pitch: (Number(e.target.value) * Math.PI) / 180 }, true)}
              />
              <b className="mono">{Math.round(((arena.spawn.pitch ?? 0) * 180) / Math.PI)}°</b>
            </label>
            <label className="arena-env-row">
              <span className="arena-env-name">Roll</span>
              <input
                type="range"
                min={-45}
                max={45}
                value={Math.round(((arena.spawn.roll ?? 0) * 180) / Math.PI)}
                aria-label="Robot spawn roll"
                onChange={(e) => engine.setSpawnPose({ ...arena.spawn, roll: (Number(e.target.value) * Math.PI) / 180 }, true)}
              />
              <b className="mono">{Math.round(((arena.spawn.roll ?? 0) * 180) / Math.PI)}°</b>
            </label>
          </div>
        </div>
      )}

      <div className="arena-footer">
        <button type="button" className="mini-btn" onClick={restoreDefaultCourse} title="Restore the default obstacle course">
          Default course
        </button>
        <button type="button" className="mini-btn" onClick={() => update(clearDynamicArena(arena))} title="Remove all obstacles and patches">
          Clear arena
        </button>
      </div>
    </>
  );

  if (embedded) return <div className="arena-embedded">{body}</div>;
  return (
    <aside className="arena-panel" aria-label="Arena environment builder">
      {body}
    </aside>
  );
}

export function SimulateLayer({
  doc,
  catalog = [],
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
  selectedComponentId = null,
  onSelectComponent,
  onSaveTestScript,
  onOpenDesign,
  onAskAgent,
  onLoadExample,
}: {
  doc: ProjectDoc | null;
  catalog?: Part[];
  engine: SimEngineClient;
  subMode: SimSubMode;
  onSubMode: (m: SimSubMode) => void;
  rlBackend: RlBackendBadge;
  rl: RlStudioController;
  cameraMode: CameraMode;
  onCameraMode: (m: CameraMode) => void;
  onToast: (msg: string) => void;
  verified?: boolean;
  onRequireAuth?: (reason: string) => boolean;
  selectedComponentId?: string | null;
  onSelectComponent?: (id: string | null) => void;
  onSaveTestScript?: (path: string, content: string) => void;
  onOpenDesign?: () => void;
  onAskAgent?: (prompt?: string) => void;
  onLoadExample?: () => void;
}) {
  const state = useSimState(engine);
  const [panelOpen, setPanelOpen] = useState(true);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<'devices' | 'arena'>('devices');
  const [scenarioTab, setScenarioTab] = useState<'scenarios' | 'fmea' | 'survival'>('scenarios');
  const [arenaAccordionOpen, setArenaAccordionOpen] = useState(false);
  const [controllerOpen, setControllerOpen] = useState(false);
  const [cloudSim, setCloudSim] = useState<{ status: 'idle' | 'busy' | 'ok' | 'err'; label: string }>({ status: 'idle', label: 'Cloud Sim offload' });
  const [bottomClearancePx, setBottomClearancePx] = useState<number | null>(null);
  const docIdRef = useRef<string | undefined>(doc?.id);
  const simLayerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (docIdRef.current !== doc?.id) {
      docIdRef.current = doc?.id;
      setCloudSim({ status: 'idle', label: 'Cloud Sim offload' });
    }
  }, [doc?.id]);

  const componentCount = Object.keys(doc?.components ?? {}).length;
  const isBlank = componentCount === 0;
  const isInitializing = componentCount > 0 && !state.manifest && state.status === 'loading';
  const hasBootError = componentCount > 0 && !state.manifest && state.status === 'error';
  const isAwaitingManifest = componentCount > 0 && !state.manifest && !isInitializing && !hasBootError;
  const caps = useMemo(() => getSimCapabilities(state.manifest, doc, catalog), [state.manifest, doc, catalog]);
  const controllable = useMemo(
    () => detectControllableDevices(state.manifest, doc, catalog),
    [state.manifest, doc, catalog],
  );
  const selId = onSelectComponent ? selectedComponentId : localSelectedId;
  const setSelId = (id: string | null) => {
    if (onSelectComponent) onSelectComponent(id);
    else setLocalSelectedId(id);
  };

  // Fallback away from RL Studio if current project is stationary IoT.
  const effectiveSubMode: SimSubMode = subMode === 'rl' && !caps.hasRl ? 'sandbox' : subMode;
  const isReliabilityTab = effectiveSubMode === 'scenarios' && (scenarioTab === 'fmea' || scenarioTab === 'survival');
  const isControllerActive = effectiveSubMode === 'sandbox' && controllerOpen && controllable.hasAny;
  const needsBottomClearance = isReliabilityTab || isControllerActive;

  // Stop active manual drive when leaving Bench Test or closing Controller.
  useEffect(() => {
    if (!isControllerActive && engine.state.controllerMode === 'manual') {
      engine.setManualDrive(0, 0);
    }
  }, [isControllerActive, engine]);

  useEffect(() => {
    if (!needsBottomClearance || typeof window === 'undefined' || typeof document === 'undefined') {
      setBottomClearancePx(null);
      return;
    }

    let teleResizeObs: ResizeObserver | null = null;
    let toolbarResizeObs: ResizeObserver | null = null;
    let observedTele: Element | null = null;
    let observedToolbar: Element | null = null;

    const measure = () => {
      const layerEl = simLayerRef.current;
      if (!layerEl) return;
      const layerRect = layerEl.getBoundingClientRect();
      let highestObstacleTop = layerRect.bottom;

      const teleEl = document.querySelector('.tele-drawer');
      if (teleEl && teleEl !== observedTele) {
        teleResizeObs?.disconnect();
        observedTele = teleEl;
        if (typeof ResizeObserver !== 'undefined') {
          teleResizeObs = new ResizeObserver(measure);
          teleResizeObs.observe(teleEl);
        }
      } else if (!teleEl && observedTele) {
        teleResizeObs?.disconnect();
        observedTele = null;
      }

      const toolbarEl = layerEl.querySelector('.sim-toolbar-wrap');
      if (toolbarEl && toolbarEl !== observedToolbar) {
        toolbarResizeObs?.disconnect();
        observedToolbar = toolbarEl;
        if (typeof ResizeObserver !== 'undefined') {
          toolbarResizeObs = new ResizeObserver(measure);
          toolbarResizeObs.observe(toolbarEl);
        }
      }

      if (teleEl) {
        const rect = teleEl.getBoundingClientRect();
        if (rect.height > 0) highestObstacleTop = Math.min(highestObstacleTop, rect.top);
      }
      if (toolbarEl) {
        const rect = toolbarEl.getBoundingClientRect();
        if (rect.height > 0) highestObstacleTop = Math.min(highestObstacleTop, rect.top);
      }

      const raw = Math.round(layerRect.bottom - highestObstacleTop + 10);
      const maxAllowed = Math.max(80, Math.round(layerRect.height - 170));
      const clamped = Math.max(16, Math.min(raw, maxAllowed));
      setBottomClearancePx((prev) => (prev === clamped ? prev : clamped));
    };

    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    measure();
    scheduleMeasure();

    const mutationObs =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(scheduleMeasure) : null;
    mutationObs?.observe(document.body, {
      childList: true,
      subtree: true,
    });
    window.addEventListener('resize', scheduleMeasure);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', scheduleMeasure);
      mutationObs?.disconnect();
      teleResizeObs?.disconnect();
      toolbarResizeObs?.disconnect();
    };
  }, [needsBottomClearance, panelOpen, controllerOpen]);

  const runCloudSim = async () => {
    if (!doc || cloudSim.status === 'busy') return;
    const reqDocId = doc.id;
    setCloudSim({ status: 'busy', label: 'Cloud Sim…' });
    try {
      const res = await fetch('/api/sim/cloud', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc }),
      });
      const text = await res.text();
      let j: any = null;
      try {
        j = text ? JSON.parse(text) : null;
      } catch {
        /* non-JSON response handled below */
      }
      if (!res.ok) throw new Error(j?.error ?? `HTTP ${res.status}`);
      if (!j || typeof j.ok !== 'boolean') throw new Error('Invalid response from Cloud Sim service.');
      if (docIdRef.current !== reqDocId) return;
      const durationMs = typeof j.durationMs === 'number' ? j.durationMs : 0;
      const errCount = typeof j.errors === 'number' ? j.errors : 0;
      const label = j.ok ? `Cloud Sim: OK (${durationMs} ms)` : `Cloud Sim: ${errCount} fault(s)`;
      setCloudSim({ status: j.ok ? 'ok' : 'err', label });
      onToast(
        j.ok
          ? `Cloud Sim offload passed in ${durationMs} ms — server power/ERC rollout clean.`
          : `Cloud Sim found ${errCount} fault(s): ${j.diagnostics?.[0]?.title ?? 'check diagnostics'}`,
      );
    } catch (e) {
      if (docIdRef.current !== reqDocId) return;
      setCloudSim({ status: 'err', label: 'Cloud Sim unavailable' });
      onToast(`Cloud Sim failed: ${(e as Error).message}`);
    }
  };

  if (isBlank) {
    return (
      <div className="sim-layer sim-blank-layer">
        <div className="sim-blank-card" data-testid="sim-blank-card">
          <div className="sim-blank-icon">
            <Icon name="simulate" size={26} />
          </div>
          <h2>Virtual Bench &amp; Physics Sandbox</h2>
          <p>
            Verify how your real firmware behaves on your assembled device inside a virtual world — measure every part,
            inject inputs or faults freely, and run repeatable tests before buying hardware.
          </p>
          <div className="sim-blank-actions">
            {onOpenDesign && (
              <button type="button" className="btn btn-primary" onClick={onOpenDesign}>
                Open Design
              </button>
            )}
            {onAskAgent && (
              <button type="button" className="btn" onClick={() => onAskAgent()}>
                Ask Agent to Build
              </button>
            )}
            {onLoadExample && (
              <button type="button" className="btn" onClick={onLoadExample}>
                Load Example
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (hasBootError) {
    return (
      <div className="sim-layer sim-blank-layer">
        <div className="sim-blank-card" role="alert" data-testid="sim-error-card">
          <div className="sim-blank-icon">
            <Icon name="warning" size={26} />
          </div>
          <h2>Simulation Failed to Start</h2>
          <p>{state.error || 'The physics engine could not initialize this project. Check wiring and part definitions, then retry.'}</p>
          <div className="sim-blank-actions">
            <button type="button" className="btn btn-primary" onClick={() => engine.reset()}>
              Retry Simulation
            </button>
            {onOpenDesign && (
              <button type="button" className="btn" onClick={onOpenDesign}>
                Back to Design
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isInitializing || isAwaitingManifest) {
    return (
      <div className="sim-layer sim-blank-layer">
        <div className="sim-blank-card" role="status" data-testid="sim-loading-card">
          <div className="sim-blank-icon">
            <Icon name="simulate" size={26} />
          </div>
          <h2>{isInitializing ? 'Starting Simulation Engine…' : 'Preparing Virtual Bench…'}</h2>
          <p>
            {isInitializing
              ? 'Loading the physics worker and compiling your digital twin model.'
              : 'Waiting for the project digital twin manifest before starting physics.'}
          </p>
          {isAwaitingManifest && (
            <div className="sim-blank-actions">
              <button type="button" className="btn btn-primary" onClick={() => engine.reset()}>
                Initialize Simulation
              </button>
              {onOpenDesign && (
                <button type="button" className="btn" onClick={onOpenDesign}>
                  Open Design
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const openReliabilityTab = (tab: 'fmea' | 'survival') => {
    setScenarioTab(tab);
    setPanelOpen(true);
    onSubMode('scenarios');
  };

  const panelWrapInlineStyle = isReliabilityTab
    ? {
        bottom:
          bottomClearancePx !== null
            ? `${bottomClearancePx}px`
            : 'calc(var(--tele-bottom, 246px) + 58px)',
      }
    : undefined;

  const panelInlineStyle =
    effectiveSubMode === 'scenarios' && scenarioTab === 'fmea'
      ? { width: 'min(680px, calc(100vw - 36px))', maxHeight: '100%' }
      : effectiveSubMode === 'scenarios' && scenarioTab === 'survival'
        ? { width: 'min(460px, calc(100vw - 36px))', maxHeight: '100%' }
        : undefined;

  return (
    <div className="sim-layer" ref={simLayerRef}>
      <SimSubBar
        engine={engine}
        subMode={effectiveSubMode}
        onSubMode={onSubMode}
        rlBackend={rlBackend}
        hasRl={caps.hasRl}
        hasController={controllable.hasAny}
        controllerOpen={isControllerActive}
        onToggleController={() => setControllerOpen((v) => !v)}
        cloudSim={cloudSim}
        onCloudSim={() => void runCloudSim()}
      />
      {state.status === 'error' && (
        <div className="sim-error-banner" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>Simulation error: {state.error || 'Unknown error'}</span>
          <button type="button" className="mini-btn" onClick={() => engine.reset()}>
            Retry
          </button>
        </div>
      )}

      {effectiveSubMode === 'rl' ? (
        <div className="rl-studio-wrap">
          <RLStudio engine={engine} backend={rlBackend} rl={rl} onOpenSandbox={() => onSubMode('sandbox')} onToast={onToast} verified={verified} onRequireAuth={onRequireAuth} />
        </div>
      ) : (
        <>
          {panelOpen ? (
            <div className="arena-panel-wrap" style={panelWrapInlineStyle}>
              <aside
                className="arena-panel sim-left-panel"
                style={panelInlineStyle}
                aria-label={effectiveSubMode === 'scenarios' ? 'Scenarios and reliability checks' : 'Devices and environment'}
              >
                {effectiveSubMode === 'scenarios' ? (
                  <>
                    <div
                      className="sim-left-tabs"
                      role="tablist"
                      aria-label="Scenario and reliability tools"
                      style={{ gridTemplateColumns: '1fr 1fr 1fr' }}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scenarioTab === 'scenarios'}
                        className={scenarioTab === 'scenarios' ? 'is-active' : ''}
                        onClick={() => setScenarioTab('scenarios')}
                        data-testid="sim-scenarios-tab-list"
                      >
                        Scenarios
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scenarioTab === 'fmea'}
                        className={scenarioTab === 'fmea' ? 'is-active' : ''}
                        onClick={() => setScenarioTab('fmea')}
                        data-testid="sim-scenarios-tab-fmea"
                      >
                        FMEA (7)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scenarioTab === 'survival'}
                        className={scenarioTab === 'survival' ? 'is-active' : ''}
                        onClick={() => setScenarioTab('survival')}
                        data-testid="sim-scenarios-tab-survival"
                      >
                        Survival
                      </button>
                    </div>
                    {scenarioTab === 'scenarios' && (
                      <ScenariosPanel doc={doc} engine={engine} onSaveTestScript={onSaveTestScript} onToast={onToast} />
                    )}
                    <div hidden={scenarioTab !== 'fmea'} style={{ display: scenarioTab === 'fmea' ? 'block' : 'none' }}>
                      <FmeaPanel
                        doc={doc}
                        active={effectiveSubMode === 'scenarios' && scenarioTab === 'fmea'}
                        onToast={onToast}
                        onAskAgentToFix={
                          onAskAgent
                            ? (row) => {
                                onAskAgent(
                                  `Fix the top FMEA risk in this project: ${row.title} (S${row.severity}×O${row.occurrence}×D${row.detection} = RPN ${row.rpn}). ` +
                                    `Triggered codes: ${row.triggeredCodes.join(', ') || 'none'}. Recommended mitigation: ${row.mitigation}`,
                                );
                              }
                            : undefined
                        }
                      />
                    </div>
                    <div hidden={scenarioTab !== 'survival'} style={{ display: scenarioTab === 'survival' ? 'block' : 'none' }}>
                      <SurvivalCertificatePanel
                        manifest={state.manifest}
                        onToast={onToast}
                        onAskAgent={
                          onAskAgent
                            ? (prompt) => {
                                onAskAgent(prompt);
                              }
                            : undefined
                        }
                      />
                    </div>
                  </>
                ) : caps.isMobile ? (
                  <>
                    <div className="sim-left-tabs" role="tablist">
                      <button type="button" role="tab" aria-selected={leftTab === 'devices'} className={leftTab === 'devices' ? 'is-active' : ''} onClick={() => setLeftTab('devices')}>
                        Devices &amp; Env
                      </button>
                      <button type="button" role="tab" aria-selected={leftTab === 'arena'} className={leftTab === 'arena' ? 'is-active' : ''} onClick={() => setLeftTab('arena')}>
                        Arena &amp; Pose
                      </button>
                    </div>
                    {leftTab === 'devices' ? (
                      <>
                        <DeviceProbePanel
                          doc={doc}
                          catalog={catalog}
                          engine={engine}
                          selectedComponentId={selId}
                          onSelectComponent={setSelId}
                        />
                        <div className="sim-accordion" style={{ gap: 5 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Reliability Checks
                          </span>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                            <button
                              type="button"
                              className="mini-btn"
                              style={{ justifyContent: 'center' }}
                              onClick={() => openReliabilityTab('fmea')}
                              data-testid="sim-open-fmea-btn"
                            >
                              FMEA Matrix
                            </button>
                            <button
                              type="button"
                              className="mini-btn"
                              style={{ justifyContent: 'center' }}
                              onClick={() => openReliabilityTab('survival')}
                              data-testid="sim-open-survival-btn"
                            >
                              Survival Sweep
                            </button>
                          </div>
                        </div>
                      </>
                    ) : (
                      <ArenaPanel engine={engine} showPose={true} embedded={true} />
                    )}
                  </>
                ) : (
                  <>
                    <DeviceProbePanel
                      doc={doc}
                      catalog={catalog}
                      engine={engine}
                      selectedComponentId={selId}
                      onSelectComponent={setSelId}
                    />
                    <div className="sim-accordion" style={{ gap: 5 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Reliability Checks
                      </span>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                        <button
                          type="button"
                          className="mini-btn"
                          style={{ justifyContent: 'center' }}
                          onClick={() => openReliabilityTab('fmea')}
                          data-testid="sim-open-fmea-btn"
                        >
                          FMEA Matrix
                        </button>
                        <button
                          type="button"
                          className="mini-btn"
                          style={{ justifyContent: 'center' }}
                          onClick={() => openReliabilityTab('survival')}
                          data-testid="sim-open-survival-btn"
                        >
                          Survival Sweep
                        </button>
                      </div>
                    </div>
                    <div className="sim-accordion">
                      <button
                        type="button"
                        className="sim-accordion-head"
                        onClick={() => setArenaAccordionOpen((v) => !v)}
                        aria-expanded={arenaAccordionOpen}
                      >
                        <span>Arena Sandbox (optional)</span>
                        <Icon name={arenaAccordionOpen ? 'chevronDown' : 'chevronRight'} size={13} />
                      </button>
                      {arenaAccordionOpen && <ArenaPanel engine={engine} showPose={false} embedded={true} />}
                    </div>
                  </>
                )}
              </aside>
              <button type="button" className="arena-collapse" onClick={() => setPanelOpen(false)} title="Collapse panel">
                <Icon name="chevronLeft" size={13} />
              </button>
            </div>
          ) : (
            <button type="button" className="arena-reopen" onClick={() => setPanelOpen(true)}>
              {effectiveSubMode === 'scenarios' ? 'Scenarios' : 'Devices'}
            </button>
          )}
          {isControllerActive && (
            <div
              className="sim-controller-wrap"
              style={{
                bottom:
                  bottomClearancePx !== null
                    ? `${bottomClearancePx}px`
                    : 'calc(var(--tele-bottom, 246px) + 58px)',
              }}
            >
              <ControllerPanel
                engine={engine}
                manifest={state.manifest}
                doc={doc}
                catalog={catalog}
                active={isControllerActive}
                onClose={() => setControllerOpen(false)}
                onToast={onToast}
              />
            </div>
          )}
          <div className="sim-toolbar-wrap">
            <SandboxToolbar
              engine={engine}
              cameraMode={cameraMode}
              onCameraMode={onCameraMode}
              isMobile={caps.isMobile}
              hasBattery={caps.hasBattery}
              hasRangeSensor={caps.hasRangeSensor}
            />
          </div>
        </>
      )}
    </div>
  );
}
