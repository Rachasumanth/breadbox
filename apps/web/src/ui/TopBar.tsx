import { useEffect, useRef, useState } from 'react';
import type { PeerInfo } from '@breadbox/collab';
import type { AuthUser } from '../auth';
import type { ProjectDoc } from '../types';
import type { CollabStatus } from '../collab';
import { Icon } from './icons';
import { IconButton } from './controls';
import type { SimEngineClient } from '../sim/SimEngineClient';
import { useSimState, useSimTick } from '../sim/useSimEngine';
import type { RlBackendBadge } from './sim/RLStudio';

export type Mode = 'design' | 'wire' | 'code' | 'simulate';

const MODE_OPTIONS: Array<{ value: Mode; label: string; icon: 'pencil' | 'wire' | 'code' | 'simulate' }> = [
  { value: 'design', label: 'Design', icon: 'pencil' },
  { value: 'wire', label: 'Wire', icon: 'wire' },
  { value: 'code', label: 'Code', icon: 'code' },
  { value: 'simulate', label: 'Simulate', icon: 'simulate' },
];

export interface FileMenuActions {
  onNewProject: () => void;
  onOpenProject: () => void;
  onDuplicate: () => void;
  onImportConfig: (file: File) => void;
  onPreferences: () => void;
  onToggleUnits: () => void;
  units: 'metric' | 'imperial';
  onShortcuts: () => void;
  onDashboard: () => void;
  onShare: () => void;
  onClassroom: () => void;
}

export function TopBar({
  doc,
  mode,
  onMode,
  saveState,
  errorCount,
  warningCount,
  onFaultClick,
  engine,
  readOnly,
  collabStatus,
  peers,
  fileMenuOpen,
  onFileMenu,
  onProjectName,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExport,
  onShare,
  onClassroom,
  menu,
  simEngine,
  rlBackend,
  busy,
  user,
  onProfile,
  onChat,
  unreadCount,
}: {
  doc: ProjectDoc;
  mode: Mode;
  onMode: (m: Mode) => void;
  saveState: 'saved' | 'saving' | 'dirty';
  errorCount: number;
  warningCount: number;
  onFaultClick: () => void;
  engine: 'local' | 'cloud';
  readOnly: boolean;
  collabStatus: CollabStatus;
  peers: PeerInfo[];
  fileMenuOpen: boolean;
  onFileMenu: (open: boolean) => void;
  onProjectName: (name: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExport: () => void;
  onShare: () => void;
  onClassroom: () => void;
  menu: FileMenuActions;
  simEngine: SimEngineClient | null;
  rlBackend?: RlBackendBadge;
  busy: string | null;
  user?: AuthUser | null;
  onProfile?: () => void;
  onChat?: () => void;
  unreadCount?: number;
}) {
  const importRef = useRef<HTMLInputElement>(null);
  const [presenceOpen, setPresenceOpen] = useState(false);
  useEffect(() => {
    if (!presenceOpen && !fileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (presenceOpen) setPresenceOpen(false);
        if (fileMenuOpen) onFileMenu(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenceOpen, fileMenuOpen, onFileMenu]);
  const totalIssues = errorCount + warningCount;
  const verified = !!user?.verifiedEmail;
  const synced = collabStatus === 'online';
  const syncLabel = synced ? 'Synced' : collabStatus === 'connecting' ? 'Syncing…' : verified ? 'Offline — changes saved locally' : 'Local Guest Mode';
  const selfName = user?.email ?? user?.name ?? 'Guest';
  const selfInitial = selfName.slice(0, 1).toUpperCase();
  const seenUserIds = new Set<string>();
  if (user?.id) seenUserIds.add(user.id);
  const dedupedPeers = peers.filter((p) => {
    if (p.id === 'self') return false;
    const key = p.userId ?? p.email ?? p.id;
    if (seenUserIds.has(key)) return false;
    seenUserIds.add(key);
    return true;
  });
  const allOnline = [{ id: 'self', name: selfName, color: '#ff5500', tab: mode.toUpperCase(), self: true }, ...dedupedPeers];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="brand" onClick={menu.onDashboard} title="Back to Dashboard">
          <Icon name="logo" size={22} />
          <span className="brand-word">BREADBOX</span>
        </button>
        <div className="file-anchor">
          <div className={`project-chip ${fileMenuOpen ? 'is-open' : ''}`}>
            <input
              className="project-name-input"
              value={doc.meta.name}
              onChange={(e) => onProjectName(e.target.value)}
              aria-label="Project name"
              readOnly={readOnly}
              size={Math.max(8, Math.min(26, doc.meta.name.length + 1))}
            />
            <button
              type="button"
              className="project-chip-btn"
              onClick={() => onFileMenu(!fileMenuOpen)}
              title="Project menu"
              aria-label="Open project menu"
              aria-expanded={fileMenuOpen}
            >
              <span className={`save-dot save-${saveState}`} aria-hidden="true" />
              <span className="save-label">{saveState === 'saving' ? 'Saving' : saveState === 'dirty' ? 'Unsaved' : 'Saved'}</span>
              <Icon name="chevronDown" size={13} />
            </button>
          </div>
          {fileMenuOpen && (
            <>
              <div className="menu-backdrop" onClick={() => onFileMenu(false)} />
              <div className="file-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onNewProject(); }}>
                  <Icon name="plus" size={15} /> New Project <span className="menu-key">Ctrl+N</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onOpenProject(); }}>
                  <Icon name="folder" size={15} /> Open Project…
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onDuplicate(); }} disabled={readOnly}>
                  <Icon name="copy" size={15} /> Duplicate Project
                </button>
                <button type="button" role="menuitem" onClick={() => importRef.current?.click()}>
                  <Icon name="upload" size={15} /> Import STL / Config
                </button>
                <div className="menu-sep" />
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onPreferences(); }}>
                  <Icon name="settings" size={15} /> Preferences
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onToggleUnits(); }}>
                  <Icon name="ruler" size={15} /> Units: {menu.units === 'metric' ? 'Metric (mm)' : 'Imperial (in)'}
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onShortcuts(); }}>
                  <Icon name="keyboard" size={15} /> Keyboard Shortcuts
                </button>
                <div className="menu-sep" />
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onShare(); }} disabled={readOnly}>
                  <Icon name="share" size={15} /> Share Read-Only Link
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onClassroom(); }}>
                  <Icon name="users" size={15} /> Classroom
                </button>
                <button type="button" role="menuitem" onClick={() => { onFileMenu(false); menu.onDashboard(); }}>
                  <Icon name="panelLeft" size={15} /> Back to Dashboard
                </button>
              </div>
            </>
          )}
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) menu.onImportConfig(f);
              e.target.value = '';
              onFileMenu(false);
            }}
          />
        </div>
        {!readOnly && (
          <div className="history-btns">
            <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={onUndo} disabled={!canUndo} />
            <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" onClick={onRedo} disabled={!canRedo} />
          </div>
        )}
        {readOnly && <span className="pill pill-neutral">Read-only share link</span>}
      </div>

      <div className="topbar-center">
        <div className="mode-rocker" role="tablist" aria-label="Editor mode">
          {MODE_OPTIONS.map((m) => (
            <button
              key={m.value}
              type="button"
              role="tab"
              aria-selected={mode === m.value}
              className={`mode-btn ${mode === m.value ? 'is-active' : ''}`}
              onClick={() => onMode(m.value)}
            >
              <Icon name={m.icon} size={15} />
              <span>{m.label.toUpperCase()}</span>
            </button>
          ))}
        </div>
        {mode === 'simulate' && simEngine && <SimTransport engine={simEngine} />}
      </div>

      <div className="topbar-right">
        {!readOnly && (
          <>
            <div className="presence-wrap">
              <button
                type="button"
                className={`peers-pill ${synced ? 'is-online' : ''} ${!verified && !synced ? 'is-guest' : ''}`}
                title={syncLabel}
                aria-expanded={presenceOpen}
                onClick={() => setPresenceOpen((v) => !v)}
                data-testid="collaborator-pill"
              >
                <span className="presence-avatars">
                  {allOnline.slice(0, 3).map((p, i) => (
                    <span key={p.id} className="presence-avatar" style={{ background: p.color ?? '#64748b', zIndex: 3 - i }}>
                      {(p.name ?? '?').slice(0, 1).toUpperCase()}
                    </span>
                  ))}
                </span>
                <span className="presence-count">{synced || verified ? allOnline.length : 1}</span>
                <span className="presence-sync">{syncLabel}</span>
              </button>
              {presenceOpen && (
                <>
                  <div className="menu-backdrop" onClick={() => setPresenceOpen(false)} />
                  <div className="presence-popover" role="dialog" aria-label="Online collaborators">
                    <div className="presence-pop-head">{!verified && !synced ? 'Local Guest Mode' : `${allOnline.length} online · ${syncLabel}`}</div>
                    {allOnline.map((p: any) => (
                      <div key={p.id} className="presence-row">
                        <span className="member-avatar" style={{ background: p.color ?? '#64748b' }}>{(p.name ?? '?').slice(0, 1).toUpperCase()}</span>
                        <span className="presence-row-text">
                          <b>{p.self ? `${p.name} (you)` : p.email ?? p.name}</b>
                          <em className="mono">{p.role ?? 'owner'} · {p.tab ?? 'DESIGN'}</em>
                        </span>
                        <span className="member-online is-on" />
                      </div>
                    ))}
                    {!verified && !synced && (
                      <div className="presence-guest-note">
                        <Icon name="info" size={12} /> Sign in with email to save projects to the cloud and run off-laptop RL training.
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            <IconButton icon="share" label="Share & invite collaborators" onClick={onShare} />
            <button type="button" className="icon-btn chat-top-btn" onClick={onChat} title="Team Chat & Commits" aria-label="Team Chat & Commits">
              <Icon name="message" size={16} />
              {(unreadCount ?? 0) > 0 && <span className="unread-badge">{(unreadCount ?? 0) > 9 ? '9+' : unreadCount}</span>}
            </button>
            <button type="button" className="profile-btn" onClick={onProfile} title={user?.email ?? 'Sign in with email'} aria-label="Account / Sign in">
              <span className={`profile-avatar ${verified ? 'is-verified' : ''}`}>{verified ? selfInitial : <Icon name="user" size={14} />}</span>
              <span className="profile-label">{verified ? user?.email?.split('@')[0] : 'Guest'}</span>
            </button>
            <IconButton icon="users" label="Classroom overview" onClick={onClassroom} />
          </>
        )}
        <button
          type="button"
          className={`fault-pill ${errorCount > 0 ? 'is-bad' : warningCount > 0 ? 'is-warn' : 'is-ok'}`}
          onClick={onFaultClick}
          title="Open diagnostics"
        >
          <span className="fault-dot" />
          {errorCount > 0
            ? `${totalIssues} Fault${totalIssues === 1 ? '' : 's'} Detected`
            : warningCount > 0
              ? `${warningCount} Warning${warningCount === 1 ? '' : 's'}`
              : '0 Faults'}
        </button>
        {mode === 'simulate' && simEngine ? (
          <SimHardwareBadges engine={simEngine} rlBackend={rlBackend} />
        ) : (
          <span className={`engine-pill ${engine === 'cloud' ? 'is-cloud' : ''}`} title="Hybrid compute engine">
            <Icon name="chip" size={14} />
            Engine: {engine === 'cloud' ? 'Cloud Sim' : busy ? 'Cloud Sim' : 'Local WASM'}
          </span>
        )}
        <button type="button" className="btn btn-primary export-btn" onClick={onExport}>
          <Icon name="download" size={15} />
          Export Kit
        </button>
      </div>
    </header>
  );
}

function SimTransport({ engine }: { engine: SimEngineClient }) {
  useSimTick(engine);
  const state = useSimState(engine);
  const frame = engine.latestFrame;
  const running = !state.paused;
  const elapsedMs = (frame?.simTime ?? 0) * 1000;
  return (
    <div className="transport" role="group" aria-label="Simulation transport">
      <button
        type="button"
        className={`transport-play ${running ? 'is-running' : ''}`}
        onClick={() => engine.togglePlay()}
        title={running ? 'Pause simulation (Space)' : 'Play simulation (Space)'}
      >
        <Icon name={running ? 'pause' : 'play'} size={14} />
      </button>
      <button type="button" className="transport-btn" onClick={() => engine.setPaused(true)} title="Pause" disabled={!running}>
        <Icon name="pause" size={14} />
      </button>
      <button type="button" className="transport-btn" onClick={() => engine.reset()} title="Reset simulation">
        <Icon name="reset" size={14} />
      </button>
      <span className="transport-time">{formatClock(elapsedMs)}</span>
    </div>
  );
}

function SimHardwareBadges({ engine, rlBackend }: { engine: SimEngineClient; rlBackend?: RlBackendBadge }) {
  const state = useSimState(engine);
  const clientLabel = state.clientBackend === 'webgpu' ? 'Client: WebGPU' : state.clientBackend === 'webgl2' ? 'Client: WebGL2 Fallback' : 'Client: …';
  const rlLabel = rlBackend?.label ?? 'RL Backend: Offline';
  return (
    <>
      <span className={`engine-pill sim-hw-pill ${state.clientBackend === 'webgpu' ? 'is-cloud' : ''}`} title={state.gpuRaycast || 'Renderer backend'}>
        <Icon name="chip" size={14} />
        {clientLabel}
      </span>
      <span className={`engine-pill sim-hw-pill ${rlBackend?.connected ? 'is-cloud' : ''}`} title="Detached backend VM RL training service">
        <Icon name="simulate" size={14} />
        {rlLabel}
      </span>
      {rlBackend?.training && (
        <span className="engine-pill sim-hw-pill is-cloud" title="Detached training progress — keeps running if you close this tab">
          <Icon name="activity" size={14} />
          {rlBackend.training}
        </span>
      )}
    </>
  );
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}
