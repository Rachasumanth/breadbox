import { useRef } from 'react';
import type { PeerInfo } from '@breadbox/collab';
import type { ProjectDoc } from '../types';
import type { CollabStatus } from '../collab';
import { Icon } from './icons';
import { IconButton } from './controls';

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
  sim,
  busy,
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
  sim: { running: boolean; paused: boolean; elapsedMs: number; onPlay: () => void; onPause: () => void; onReset: () => void };
  busy: string | null;
}) {
  const importRef = useRef<HTMLInputElement>(null);
  const totalIssues = errorCount + warningCount;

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
                <input
                  ref={importRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) menu.onImportConfig(f);
                    e.target.value = '';
                  }}
                />
              </div>
            </>
          )}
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
        {mode === 'simulate' && (
          <div className="transport" role="group" aria-label="Simulation transport">
            <button
              type="button"
              className={`transport-play ${sim.running && !sim.paused ? 'is-running' : ''}`}
              onClick={sim.running && !sim.paused ? sim.onPause : sim.onPlay}
              title={sim.running && !sim.paused ? 'Pause simulation (Space)' : 'Play simulation (Space)'}
            >
              <Icon name={sim.running && !sim.paused ? 'pause' : 'play'} size={14} />
            </button>
            <button type="button" className="transport-btn" onClick={sim.onPause} title="Pause" disabled={!sim.running}>
              <Icon name="pause" size={14} />
            </button>
            <button type="button" className="transport-btn" onClick={sim.onReset} title="Reset simulation">
              <Icon name="reset" size={14} />
            </button>
            <span className="transport-time">{formatClock(sim.elapsedMs)}</span>
          </div>
        )}
      </div>

      <div className="topbar-right">
        {!readOnly && (
          <>
            <span
              className={`peers-pill ${collabStatus === 'online' ? 'is-online' : ''}`}
              title={peers.length ? `Online: ${peers.map((p) => p.name).join(', ')}` : collabStatus === 'offline' ? 'Collaboration server offline' : 'Solo session'}
            >
              <Icon name="users" size={14} />
              {collabStatus === 'online' ? peers.length + 1 : 1}
            </span>
            <IconButton icon="share" label="Share read-only link" onClick={onShare} />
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
        <span className={`engine-pill ${engine === 'cloud' ? 'is-cloud' : ''}`} title="Hybrid compute engine">
          <Icon name="chip" size={14} />
          Engine: {engine === 'cloud' ? 'Cloud Sim' : busy ? 'Cloud Sim' : 'Local WASM'}
        </span>
        <button type="button" className="btn btn-primary export-btn" onClick={onExport}>
          <Icon name="download" size={15} />
          Export Kit
        </button>
      </div>
    </header>
  );
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}
