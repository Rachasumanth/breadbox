import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc, Proposal, VerifyResponse } from '../types';
import type { PinRef } from '../wiring';
import { Scene3D } from '../Scene3D';
import { Icon, type IconName } from './icons';
import { Spinner, StatusDot } from './controls';
import { FaultCallouts, type Tool } from './CanvasOverlays';
import { PartsLibraryContent, OutlinerContent, type PartsPanelProps } from './PartsPanel';
import { InspectorPanel, NetInspector, NetlistPanel } from './Inspector';
import { AIPanel, type AgentDial, type ChatMessage } from './AIPanel';
import { EnvStrip, TelemetryContent, type EnvState } from './Telemetry';
import type { FileMenuActions } from './TopBar';
import {
  basicFormat,
  boardLabel,
  formatBytes,
  highlightCode,
  parsePinDefines,
  programBytes,
  resolvePinDefine,
  WIRE_COLORS,
} from './helpers';

export type MobileTab = 'workspace' | 'agent' | 'telemetry' | 'export';
type MobileMode = 'design' | 'wire' | 'code' | 'simulate';

export interface MobilePinInfo {
  label: string;
  componentId?: string;
}

export interface MobileAppProps {
  doc: ProjectDoc;
  catalog: Part[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  pendingPin: PinRef | null;
  onPinClick: (ref: PinRef) => void;
  previewing: boolean;
  sceneDoc: ProjectDoc;
  ghost: boolean;
  readOnly: boolean;
  mode: MobileMode;
  onMode: (m: MobileMode) => void;
  saveState: 'saved' | 'saving' | 'dirty';
  errorCount: number;
  warningCount: number;
  diagnostics: VerifyResponse['diagnostics'];
  onFaultClick: () => void;
  onDashboard: () => void;
  mobileTab: MobileTab;
  onMobileTab: (t: MobileTab) => void;
  onOpenExport: () => void;
  // parts / outliner
  catQuery: string;
  onCatQuery: (q: string) => void;
  catCategory: string;
  onCatCategory: (c: string) => void;
  onAddPart: (partId: string) => void;
  onDragPartStart: PartsPanelProps['onDragPartStart'];
  onGenerateStl: () => void;
  onDelete: () => void;
  onToggleLock: (id: string) => void;
  onToggleHidden: (id: string) => void;
  hiddenIds: Set<string>;
  faultComponents: Set<string>;
  // inspector / wire
  verifyRes: VerifyResponse | null;
  selectedNetId: string | null;
  onSelectNet: (netId: string) => void;
  netFilter: string;
  onNetFilter: (v: string) => void;
  onAutoWire: () => void;
  onMove: (axis: 0 | 1 | 2, value: number) => void;
  onConnectPin: (ref: PinRef) => void;
  onDisconnectPin: (ref: PinRef) => void;
  onAutoCompleteNetlist: () => void;
  // agent
  proposal: Proposal | null;
  agentLog: string | null;
  busy: string | null;
  agentBusy: boolean;
  agentError: string | null;
  dial: AgentDial;
  onDial: (d: AgentDial) => void;
  messages: ChatMessage[];
  prompt: string;
  onPrompt: (v: string) => void;
  onSend: (text?: string) => void;
  onExplain: () => void;
  onFix: () => void;
  onDeterministicFix: () => void;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  previewProposal: boolean;
  onPreviewProposal: (v: boolean) => void;
  onQuick: (text: string) => void;
  onToast: (msg: string) => void;
  // telemetry
  simRes: any;
  simRunning: boolean;
  simElapsedMs: number;
  env: EnvState;
  onEnv: (patch: Partial<EnvState>) => void;
  simInputs: Record<string, number>;
  onToggleSimInput: (cid: string, next: number) => void;
  brokenDemo: boolean;
  onBrokenDemo: (v: boolean) => void;
  canToggleBroken: boolean;
  onResetEnv: () => void;
  simDuration: number;
  onSimDuration: (ms: number) => void;
  onRunSim: () => void;
  hilStatus: string;
  hilFrame: any;
  hilConnected: boolean;
  onHilConnect: () => void;
  // code
  compileRes: any;
  flashStatus: string | null;
  onCompile: () => void;
  onFlash: () => void;
  onDownloadBinary: () => void;
  onEditFile: (name: string, content: string) => void;
  onAskAi: (prompt: string) => void;
  // menu
  menu: FileMenuActions;
  // tool
  tool: Tool;
  onTool: (t: Tool) => void;
  snapOn: boolean;
  onSnap: (v: boolean) => void;
  wireColorId: string;
  onWireColor: (id: string) => void;
}

const MODES: Array<{ id: MobileMode; label: string; icon: IconName }> = [
  { id: 'design', label: 'Design', icon: 'pencil' },
  { id: 'wire', label: 'Wire', icon: 'wire' },
  { id: 'code', label: 'Code', icon: 'code' },
  { id: 'simulate', label: 'Simulate', icon: 'simulate' },
];

export function MobileApp(p: MobileAppProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<'parts' | 'outliner'>('parts');
  const [wireSheetTab, setWireSheetTab] = useState<'netlist' | 'inspector'>('netlist');
  const [agentSheetTab, setAgentSheetTab] = useState<'ai' | 'inspector'>('ai');
  const [mobilePin, setMobilePin] = useState<MobilePinInfo | null>(null);
  const isSim = p.mode === 'simulate';
  const isCode = p.mode === 'code';
  const showStage = p.mobileTab === 'workspace' || p.mobileTab === 'agent';
  const sheetMode = p.mobileTab === 'workspace' || p.mobileTab === 'agent' ? p.mode : 'design';

  useEffect(() => {
    if (p.mode !== 'code') setMobilePin(null);
  }, [p.mode]);

  return (
    <div className="m-app">
      <header className="m-header">
        <button type="button" className="m-brand" onClick={p.onDashboard} title="Dashboard">
          <Icon name="logo" size={22} />
          <span>BREADBOX</span>
        </button>
        <div className="m-header-right">
          <span className="m-project-name">{p.doc.meta.name}</span>
          <span className="m-saved">
            <StatusDot tone={p.saveState === 'saved' ? 'ok' : p.saveState === 'saving' ? 'warn' : 'muted'} />
            {p.saveState === 'saved' ? 'Saved' : p.saveState === 'saving' ? 'Saving' : 'Unsaved'}
          </span>
          <button type="button" className="mini-icon" onClick={() => setMenuOpen(!menuOpen)} aria-label="Project menu">
            <Icon name="menu" size={20} />
          </button>
        </div>
      </header>

      {menuOpen && (
        <>
          <div className="m-menu-backdrop" onClick={() => setMenuOpen(false)} />
          <div className="m-menu-sheet">
            <div className="m-menu-head">
              <b>{p.doc.meta.name}</b>
              <span className="mono">{p.saveState === 'saved' ? 'All changes saved' : 'Saving…'}</span>
            </div>
            {[
              { icon: 'plus' as IconName, label: 'New Project', fn: p.menu.onNewProject },
              { icon: 'folder' as IconName, label: 'Open Project…', fn: p.menu.onOpenProject },
              { icon: 'copy' as IconName, label: 'Duplicate Project', fn: p.menu.onDuplicate },
              { icon: 'share' as IconName, label: 'Share Read-Only Link', fn: p.menu.onShare },
              { icon: 'users' as IconName, label: 'Classroom', fn: p.menu.onClassroom },
              { icon: 'keyboard' as IconName, label: 'Keyboard Shortcuts', fn: p.menu.onShortcuts },
              { icon: 'settings' as IconName, label: 'Preferences', fn: p.menu.onPreferences },
              { icon: 'download' as IconName, label: 'Export Kit', fn: p.onOpenExport },
              { icon: 'panelLeft' as IconName, label: 'Back to Dashboard', fn: p.menu.onDashboard },
            ].map((it) => (
              <button
                key={it.label}
                type="button"
                className="m-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  it.fn();
                }}
              >
                <Icon name={it.icon} size={16} /> {it.label}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="m-modebar">
        <div className="m-mode-seg">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`m-mode-btn ${p.mode === m.id ? 'is-active' : ''}`}
              onClick={() => {
                setMobilePin(null);
                p.onMode(m.id);
              }}
            >
              <Icon name={m.icon} size={14} />
              <span>{m.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`m-fault ${p.errorCount > 0 ? 'is-bad' : p.warningCount > 0 ? 'is-warn' : 'is-ok'}`}
          onClick={p.onFaultClick}
        >
          <StatusDot tone={p.errorCount > 0 ? 'bad' : p.warningCount > 0 ? 'warn' : 'ok'} />
          {p.errorCount > 0
            ? `${p.errorCount + p.warningCount} Fault${p.errorCount + p.warningCount === 1 ? '' : 's'}!`
            : p.warningCount > 0
              ? `${p.warningCount} Warning`
              : '0 Faults'}
        </button>
      </div>

      {showStage && (
        <div className={`m-stage ${isCode ? 'is-code' : ''}`}>
          <Scene3D
            doc={p.sceneDoc}
            catalog={p.catalog}
            selectedId={p.previewing ? null : mobilePin?.componentId ?? p.selectedId}
            onSelect={(id) => {
              if (!p.previewing) p.onSelect(id);
            }}
            pendingPin={p.previewing || p.readOnly ? null : p.pendingPin}
            onPinClick={(ref) => {
              if (!p.previewing && !p.readOnly) p.onPinClick(ref);
            }}
            ghost={p.previewing}
            simState={isSim && p.simRes?.ok ? p.simRes.data : null}
            simInputs={p.simInputs}
            simRunning={p.simRunning}
          />
          {p.previewing && <div className="m-stage-banner">Previewing AI proposal — staged changes shown in orange</div>}
          {p.pendingPin && !p.previewing && (
            <div className="m-stage-banner is-orange">
              Wiring from {p.pendingPin.componentId}.{p.pendingPin.pinId} — tap another pin
            </div>
          )}
          {isSim && <FaultCallouts doc={p.sceneDoc} diagnostics={p.diagnostics} compact />}
          {isCode && mobilePin && (
            <div className="m-pin-callout mono">
              <span className="pin-callout-dot" /> {mobilePin.label}
            </div>
          )}
          {(p.mode === 'design' || p.mode === 'wire') && (
            <>
              <div className="m-tool-pill">
                <button type="button" className={`m-tool ${p.tool === 'select' ? 'is-active' : ''}`} onClick={() => p.onTool('select')}>
                  <Icon name="cursor" size={16} />
                  <span>Select</span>
                </button>
                <button type="button" className={`m-tool ${p.tool === 'move' ? 'is-active' : ''}`} onClick={() => p.onTool('move')}>
                  <Icon name="move" size={16} />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  className={`m-tool ${p.mode === 'wire' ? 'is-active' : ''}`}
                  onClick={() => {
                    p.onTool('wire');
                    p.onMode('wire');
                  }}
                >
                  <Icon name="wire" size={16} />
                  <span>Wire (W)</span>
                </button>
                <button type="button" className="m-tool" onClick={() => p.onMobileTab('agent')}>
                  <Icon name="sparkles" size={16} />
                  <span>AI Co-Pilot{p.errorCount + p.warningCount > 0 ? ` (${p.errorCount + p.warningCount})` : ''}</span>
                </button>
              </div>
              <button type="button" className="m-cube-btn" onClick={() => p.onToast('Drag the 3D scene to orbit · pinch or scroll to zoom.')} aria-label="3D orientation">
                <Icon name="cube" size={18} />
              </button>
            </>
          )}
        </div>
      )}

      {p.mobileTab !== 'telemetry' && p.mobileTab !== 'export' && (
        <div className={`m-sheet ${isCode && p.mobileTab === 'workspace' ? 'is-code' : ''} ${isSim ? 'is-tall' : ''}`}>
          <div className="m-sheet-handle" />
          {p.mobileTab === 'workspace' && p.mode === 'design' && (
            <>
              <div className="m-sheet-tabs">
                <button type="button" className={sheetTab === 'parts' ? 'is-active' : ''} onClick={() => setSheetTab('parts')}>
                  Parts Library
                </button>
                <button type="button" className={sheetTab === 'outliner' ? 'is-active' : ''} onClick={() => setSheetTab('outliner')}>
                  Outliner
                </button>
              </div>
              {sheetTab === 'parts' ? (
                <PartsLibraryContent
                  catalog={p.catalog}
                  doc={p.doc}
                  leftTab="parts"
                  onLeftTab={() => {}}
                  catQuery={p.catQuery}
                  onCatQuery={p.onCatQuery}
                  catCategory={p.catCategory}
                  onCatCategory={p.onCatCategory}
                  onAddPart={p.onAddPart}
                  onDragPartStart={p.onDragPartStart}
                  onGenerateStl={p.onGenerateStl}
                  readOnly={p.readOnly}
                  selectedId={p.selectedId}
                  onSelect={p.onSelect}
                  hiddenIds={p.hiddenIds}
                  onToggleHidden={p.onToggleHidden}
                  onToggleLock={p.onToggleLock}
                  faultComponents={p.faultComponents}
                />
              ) : (
                <OutlinerContent
                  catalog={p.catalog}
                  doc={p.doc}
                  leftTab="outliner"
                  onLeftTab={() => {}}
                  catQuery={p.catQuery}
                  onCatQuery={p.onCatQuery}
                  catCategory={p.catCategory}
                  onCatCategory={p.onCatCategory}
                  onAddPart={p.onAddPart}
                  onDragPartStart={p.onDragPartStart}
                  onGenerateStl={p.onGenerateStl}
                  readOnly={p.readOnly}
                  selectedId={p.selectedId}
                  onSelect={p.onSelect}
                  hiddenIds={p.hiddenIds}
                  onToggleHidden={p.onToggleHidden}
                  onToggleLock={p.onToggleLock}
                  faultComponents={p.faultComponents}
                  onSelectNet={(nid) => {
                    p.onSelectNet(nid);
                    p.onMode('wire');
                  }}
                  onDelete={p.onDelete}
                />
              )}
            </>
          )}

          {p.mobileTab === 'workspace' && p.mode === 'wire' && (
            <>
              <div className="m-sheet-tabs">
                <button type="button" className={wireSheetTab === 'netlist' ? 'is-active' : ''} onClick={() => setWireSheetTab('netlist')}>
                  Netlist &amp; Pins
                </button>
                <button type="button" className={wireSheetTab === 'inspector' ? 'is-active' : ''} onClick={() => setWireSheetTab('inspector')}>
                  Inspector
                </button>
              </div>
              {wireSheetTab === 'netlist' ? (
                <NetlistPanel
                  doc={p.doc}
                  catalog={p.catalog}
                  selectedNetId={p.selectedNetId}
                  onSelectNet={p.onSelectNet}
                  onSelectComponent={p.onSelect}
                  filter={p.netFilter}
                  onFilter={p.onNetFilter}
                />
              ) : p.selectedNetId ? (
                <NetInspector doc={p.doc} catalog={p.catalog} selectedNetId={p.selectedNetId} verifyRes={p.verifyRes} onAutoComplete={p.onAutoCompleteNetlist} />
              ) : (
                <InspectorPanel
                  doc={p.doc}
                  catalog={p.catalog}
                  selectedId={p.selectedId}
                  readOnly={p.readOnly}
                  onMove={p.onMove}
                  onDelete={p.onDelete}
                  onAutoWire={p.onAutoWire}
                  onConnectPin={p.onConnectPin}
                  onDisconnectPin={p.onDisconnectPin}
                  pendingPin={p.pendingPin}
                />
              )}
              <div className="m-wire-swatches">
                {WIRE_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`m-wire-swatch ${p.wireColorId === c.id ? 'is-active' : ''}`}
                    onClick={() => p.onWireColor(c.id)}
                    title={c.label}
                  >
                    <i style={{ background: c.hex }} />
                  </button>
                ))}
                <span className="m-wire-swatch-label">{WIRE_COLORS.find((c) => c.id === p.wireColorId)?.label ?? 'Blue'}</span>
              </div>
            </>
          )}

          {p.mobileTab === 'workspace' && p.mode === 'code' && (
            <MobileCodeSheet
              doc={p.doc}
              catalog={p.catalog}
              readOnly={p.readOnly}
              compileRes={p.compileRes}
              flashStatus={p.flashStatus}
              busy={p.busy}
              onCompile={p.onCompile}
              onFlash={p.onFlash}
              onDownloadBinary={p.onDownloadBinary}
              onEditFile={p.onEditFile}
              onAskAi={p.onAskAi}
              proposal={p.proposal}
              agentLog={p.agentLog}
              agentBusy={p.agentBusy}
              agentError={p.agentError}
              onAcceptProposal={p.onAcceptProposal}
              onRejectProposal={p.onRejectProposal}
              previewProposal={p.previewProposal}
              onPreviewProposal={p.onPreviewProposal}
              onPinChange={setMobilePin}
              onToast={p.onToast}
            />
          )}

          {p.mobileTab === 'workspace' && p.mode === 'simulate' && (
            <>
              <EnvStrip
                env={p.env}
                onEnv={p.onEnv}
                doc={p.doc}
                catalog={p.catalog}
                simInputs={p.simInputs}
                onToggleSimInput={p.onToggleSimInput}
                brokenDemo={p.brokenDemo}
                onBrokenDemo={p.onBrokenDemo}
                canToggleBroken={p.canToggleBroken}
                onResetEnv={p.onResetEnv}
              />
              <TelemetryContent
                doc={p.doc}
                catalog={p.catalog}
                verifyRes={p.verifyRes}
                simRes={p.simRes}
                simRunning={p.simRunning}
                simElapsedMs={p.simElapsedMs}
                env={p.env}
                simDuration={p.simDuration}
                onSimDuration={p.onSimDuration}
                onRunSim={p.onRunSim}
                busy={p.busy}
                hilStatus={p.hilStatus}
                hilFrame={p.hilFrame}
                hilConnected={p.hilConnected}
                onHilConnect={p.onHilConnect}
              />
            </>
          )}

          {p.mobileTab === 'agent' && (
            <>
              <div className="m-agent-head">
                <div>
                  <b>AI Co-Pilot</b>
                  <span className="m-agent-mode">
                    <i className="ai-ready-dot" /> {p.dial === 'guide' ? 'Guide mode' : p.dial === 'cobuild' ? 'Co-Build Mode active' : 'Auto-Pilot mode'} {isSim ? '· Simulating' : ''}
                  </span>
                </div>
                <div className="m-agent-toggle">
                  <button type="button" className={agentSheetTab === 'ai' ? 'is-active' : ''} onClick={() => setAgentSheetTab('ai')}>
                    Ask AI
                  </button>
                  <button type="button" className={agentSheetTab === 'inspector' ? 'is-active' : ''} onClick={() => setAgentSheetTab('inspector')}>
                    Inspector
                  </button>
                </div>
              </div>
              {agentSheetTab === 'ai' ? (
                <AIPanel
                  doc={p.doc}
                  catalog={p.catalog}
                  verifyRes={p.verifyRes}
                  proposal={p.proposal}
                  agentLog={p.agentLog}
                  busy={p.busy}
                  agentBusy={p.agentBusy}
                  agentError={p.agentError}
                  readOnly={p.readOnly}
                  dial={p.dial}
                  onDial={p.onDial}
                  messages={p.messages}
                  prompt={p.prompt}
                  onPrompt={p.onPrompt}
                  onSend={p.onSend}
                  onExplain={p.onExplain}
                  onFix={p.onFix}
                  onDeterministicFix={p.onDeterministicFix}
                  onAcceptProposal={p.onAcceptProposal}
                  onRejectProposal={p.onRejectProposal}
                  previewProposal={p.previewProposal}
                  onPreviewProposal={p.onPreviewProposal}
                  onQuick={p.onQuick}
                  onToast={p.onToast}
                  showHeader={false}
                  className="is-mobile"
                />
              ) : (
                <InspectorPanel
                  doc={p.doc}
                  catalog={p.catalog}
                  selectedId={p.selectedId}
                  readOnly={p.readOnly}
                  onMove={p.onMove}
                  onDelete={p.onDelete}
                  onAutoWire={p.onAutoWire}
                  onConnectPin={p.onConnectPin}
                  onDisconnectPin={p.onDisconnectPin}
                  pendingPin={p.pendingPin}
                />
              )}
            </>
          )}
        </div>
      )}

      {p.mobileTab === 'telemetry' && (
        <div className="m-tele-page">
          <div className="m-sheet-handle" />
          <div className="m-tele-head">
            <b>Telemetry</b>
            <span className="mono">{p.simRunning ? `t=${(p.simElapsedMs / 1000).toFixed(1)}s` : 'idle'}</span>
          </div>
          <EnvStrip
            env={p.env}
            onEnv={p.onEnv}
            doc={p.doc}
            catalog={p.catalog}
            simInputs={p.simInputs}
            onToggleSimInput={p.onToggleSimInput}
            brokenDemo={p.brokenDemo}
            onBrokenDemo={p.onBrokenDemo}
            canToggleBroken={p.canToggleBroken}
            onResetEnv={p.onResetEnv}
          />
          <TelemetryContent
            doc={p.doc}
            catalog={p.catalog}
            verifyRes={p.verifyRes}
            simRes={p.simRes}
            simRunning={p.simRunning}
            simElapsedMs={p.simElapsedMs}
            env={p.env}
            simDuration={p.simDuration}
            onSimDuration={p.onSimDuration}
            onRunSim={p.onRunSim}
            busy={p.busy}
            hilStatus={p.hilStatus}
            hilFrame={p.hilFrame}
            hilConnected={p.hilConnected}
            onHilConnect={p.onHilConnect}
          />
        </div>
      )}

      <nav className="m-nav">
        <button
          type="button"
          className={`m-nav-btn ${p.mobileTab === 'workspace' ? 'is-active' : ''}`}
          onClick={() => p.onMobileTab('workspace')}
        >
          <Icon name="layers" size={19} />
          <span>Workspace</span>
        </button>
        <button
          type="button"
          className={`m-nav-btn ${p.mobileTab === 'agent' ? 'is-active' : ''}`}
          onClick={() => p.onMobileTab('agent')}
        >
          <span className="m-nav-icon-wrap">
            <Icon name="sparkles" size={19} />
            {p.errorCount + p.warningCount > 0 && <i className="m-nav-badge">{p.errorCount + p.warningCount}</i>}
          </span>
          <span>AI Agent{p.errorCount + p.warningCount > 0 ? ` (${p.errorCount + p.warningCount})` : ''}</span>
        </button>
        <button
          type="button"
          className={`m-nav-btn ${p.mobileTab === 'telemetry' ? 'is-active' : ''}`}
          onClick={() => p.onMobileTab('telemetry')}
        >
          <Icon name="activity" size={19} />
          <span>Telemetry</span>
        </button>
        <button
          type="button"
          className={`m-nav-btn ${p.mobileTab === 'export' ? 'is-active' : ''}`}
          onClick={p.onOpenExport}
        >
          <Icon name="download" size={19} />
          <span>Export Kit</span>
        </button>
      </nav>
    </div>
  );
}

// ── Mobile code sheet ────────────────────────────────────────────────────────

function MobileCodeSheet({
  doc,
  catalog,
  readOnly,
  compileRes,
  flashStatus,
  busy,
  onCompile,
  onFlash,
  onDownloadBinary,
  onEditFile,
  onAskAi,
  proposal,
  agentLog,
  agentBusy,
  agentError,
  onAcceptProposal,
  onRejectProposal,
  previewProposal,
  onPreviewProposal,
  onPinChange,
  onToast,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  readOnly: boolean;
  compileRes: any;
  flashStatus: string | null;
  busy: string | null;
  onCompile: () => void;
  onFlash: () => void;
  onDownloadBinary: () => void;
  onEditFile: (name: string, content: string) => void;
  onAskAi: (prompt: string) => void;
  proposal: Proposal | null;
  agentLog: string | null;
  agentBusy: boolean;
  agentError: string | null;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  previewProposal: boolean;
  onPreviewProposal: (v: boolean) => void;
  onPinChange: (info: MobilePinInfo | null) => void;
  onToast: (msg: string) => void;
}) {
  const files = Object.keys(doc.firmware.files);
  const [activeFile, setActiveFile] = useState(doc.firmware.entry);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const file = files.includes(activeFile) ? activeFile : doc.firmware.entry;
  const code = doc.firmware.files[file] ?? '';
  const lines = code.split('\n');
  const highlighted = useMemo(() => highlightCode(code), [code]);
  const defines = useMemo(() => parsePinDefines(code), [code]);
  // If several pins are declared on one line, trace the first one.
  const defineByLine = useMemo(() => new Map(defines.slice().reverse().map((d) => [d.line, d])), [defines]);

  const selectLine = (lineIdx: number) => {
    const def = defineByLine.get(lineIdx);
    if (!def) {
      onPinChange(null);
      return;
    }
    const resolved = resolvePinDefine(doc, catalog, doc.firmware.board, def.value, def.name);
    if (!resolved) {
      onPinChange({ label: `Pin ${def.value} (${def.name})` });
      return;
    }
    onPinChange({ label: resolved.label, componentId: resolved.componentId });
  };

  const syncScroll = () => {
    const ta = taRef.current;
    const pre = preRef.current;
    if (!ta || !pre) return;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  };

  const board = doc.firmware.board;
  const pct = compileRes?.success ? Math.min(100, Math.round(((compileRes.sizeBytes ?? 0) / programBytes(board)) * 100)) : 0;

  return (
    <div className="m-code">
      <div className="m-code-filebar">
        {files.map((f) => (
          <button key={f} type="button" className={`m-file-tab ${f === file ? 'is-active' : ''}`} onClick={() => setActiveFile(f)}>
            {f}
          </button>
        ))}
        <span className="m-code-board mono">{boardLabel(catalog, board)}</span>
      </div>
      <div className="m-code-actions">
        <button type="button" className="strip-btn" onClick={onCompile} disabled={!!busy || readOnly}>
          <Icon name="play" size={12} /> {busy === 'Compiling…' ? 'Compiling…' : 'Compile'}
        </button>
        <button type="button" className="strip-btn" onClick={onFlash} disabled={!!busy || readOnly}>
          <Icon name="zap" size={13} /> WebSerial Flash
        </button>
        <button type="button" className="strip-btn" onClick={onDownloadBinary} disabled={!compileRes?.success}>
          <Icon name="download" size={13} /> {compileRes?.uf2Base64 ? 'UF2' : compileRes?.hexBase64 ? 'HEX' : 'BIN'}
        </button>
        <button type="button" className="strip-btn" onClick={() => setAssistantOpen(!assistantOpen)}>
          <Icon name="sparkles" size={13} /> Ask AI
        </button>
      </div>
      <div className="m-code-editor code-editor">
        <div className="code-gutter" ref={gutterRef}>
          {lines.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`gutter-line ${defineByLine.has(i) ? 'has-pin' : ''}`}
              onClick={() => selectLine(i)}
              tabIndex={-1}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <div className="code-area">
          <pre className="code-highlight" ref={preRef} aria-hidden="true">
            <code dangerouslySetInnerHTML={{ __html: highlighted + '\n' }} />
          </pre>
          <textarea
            ref={taRef}
            className="code-input"
            value={code}
            readOnly={readOnly}
            spellCheck={false}
            wrap="off"
            onChange={(e) => onEditFile(file, e.target.value)}
            onScroll={syncScroll}
            onClick={() => {
              const ta = taRef.current;
              if (!ta) return;
              const lineIdx = code.slice(0, ta.selectionStart ?? 0).split('\n').length - 1;
              selectLine(lineIdx);
            }}
            aria-label={`Code editor for ${file}`}
          />
        </div>
      </div>
      <div className="m-compile-bar">
        {compileRes ? (
          compileRes.success ? (
            <span className="ok-text">
              <Icon name="check" size={13} /> Compile successful · {formatBytes(compileRes.sizeBytes ?? 0)} · {pct}% · {boardLabel(catalog, board)} ready
            </span>
          ) : (
            <span className="bad-text">
              <Icon name="x" size={13} /> Compile failed
            </span>
          )
        ) : (
          <span className="muted">Not compiled yet — tap Compile to verify the sketch.</span>
        )}
        {flashStatus && <span className="m-flash-status">{flashStatus}</span>}
      </div>
      {assistantOpen && (
        <div className="m-ai-bar">
          <span className="m-ai-bar-text">
            <Icon name="sparkles" size={14} />
            {proposal ? (
              <>
                <b>AI staged a proposal</b> · {proposal.verifier.errors} errors · {proposal.verifier.warnings} warnings
              </>
            ) : agentBusy ? (
              'AI is inspecting firmware and wiring…'
            ) : (
              <>
                <b>AI:</b> Add distance-based speed deceleration?
              </>
            )}
          </span>
          {proposal ? (
            <span className="m-ai-bar-btns">
              <button type="button" className="btn btn-primary btn-xs" onClick={onAcceptProposal} disabled={!!busy}>
                Accept
              </button>
              <button type="button" className="btn btn-outline btn-xs" onClick={onRejectProposal}>
                Reject
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-outline btn-xs"
              onClick={() => onAskAi('Add distance-based speed deceleration to the rover firmware so it slows down as an obstacle gets closer. Keep the code compiling.')}
              disabled={agentBusy || !!busy || readOnly}
            >
              {agentBusy ? <Spinner small /> : null} Add Code
            </button>
          )}
          {proposal && (
            <label className="check-row m-ai-preview">
              <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
              <span>Preview in 3D</span>
            </label>
          )}
          {agentError && <div className="fix-error">{agentError}</div>}
          {proposal && agentLog && <div className="agent-log">{agentLog}</div>}
        </div>
      )}
    </div>
  );
}
