// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { Part, ProjectDoc, VerifyResponse } from '../types';
import type { AgentAttachment, AgentEvent, AgentMode, AgentSessionRecord, PlanStep, ProjectDiff, StagedProposal, VerifierResult } from '../agentTypes';
import { Icon } from './icons';
import { Spinner } from './controls';
import { diagnosticHeadline, powerSnapshot, stripMd } from './helpers';
import { MonacoDiffView } from '../ide/MonacoDiffView';
import { useAgentPanelLayout } from './agent/useAgentPanelLayout';
import {
  ATTACHMENT_ACCEPT,
  AttachmentChips,
  MAX_ATTACHMENTS,
  attachmentsFromFiles,
  filesFromDataTransfer,
} from './agent/Attachments';
import { CommandsMenu } from './agent/CommandsMenu';
import { SkillsLibraryModal } from './agent/SkillsLibraryModal';
import { AgentHistoryPopover } from './agent/AgentHistoryPopover';
import { AgentSettingsPopover } from './agent/AgentSettingsPopover';
import { filterSlashCommands, getSlashQuery, isKnownSlashCommand, type SlashCommandDef } from '../agentCommands';
import { useVoiceInput } from './agent/useVoiceInput';
import { captureAgentScreenshot, currentScreenshotView, dataUrlByteSize } from '../agentScreenshots';
import { getLastAgentUsageStorageError, recordAgentUsage } from '../agentUsage';

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  tone?: 'normal' | 'error' | 'ok';
}

type OpenPopover = 'none' | 'history' | 'settings' | 'plus' | 'prompts';

const SKILL_LABELS: Record<string, string> = {
  'hardware-architect': 'Hardware Architect',
  'cad-engineer': 'CAD Engineer',
  'wiring-engineer': 'Wiring Engineer',
  'firmware-vibecoder': 'Firmware Vibecoder',
  'sim-debugger': 'Sim Debugger',
  'rl-trainer': 'RL Trainer',
};

const VERIFIER_LABELS: Record<string, string> = {
  mechanical: 'MECH',
  cad: 'CAD',
  erc: 'ERC',
  compile: 'COMPILE',
  sim: 'SIM',
};

const QUICK_PROMPTS = [
  'Build a complete obstacle-avoiding rover',
  'Add a printable mount for my HC-SR04',
  'Fix the brownout and motor stall with a simulation rollout',
  'Add PID ramping to the firmware and compile it',
  'Train an RL policy and export policy_weights.h',
];

function statusGlyph(status: PlanStep['status']): string {
  return status === 'done' ? '✓' : status === 'active' ? '●' : status === 'failed' ? '✕' : status === 'skipped' ? '–' : '○';
}

function skillName(id: string): string {
  return SKILL_LABELS[id] ?? id;
}

function proposalChangeSummary(proposal: StagedProposal): string {
  const parts: string[] = [];
  const d = proposal.diff;
  if (d.counts.partsAdded) parts.push(`+${d.counts.partsAdded} part${d.counts.partsAdded === 1 ? '' : 's'}`);
  if (d.design.removed.length) parts.push(`−${d.design.removed.length} part${d.design.removed.length === 1 ? '' : 's'}`);
  if (d.counts.partsMoved) parts.push(`~${d.counts.partsMoved} moved`);
  if (d.design.cadChanged) parts.push('CAD');
  if (d.counts.netsAdded) parts.push(`+${d.counts.netsAdded} net${d.counts.netsAdded === 1 ? '' : 's'}`);
  if (d.counts.netsChanged) parts.push(`~${d.counts.netsChanged} net${d.counts.netsChanged === 1 ? '' : 's'}`);
  if (d.counts.netsRemoved) parts.push(`−${d.counts.netsRemoved} net${d.counts.netsRemoved === 1 ? '' : 's'}`);
  if (d.code.files.length) parts.push(`${d.code.files.length} file${d.code.files.length === 1 ? '' : 's'} (+${d.counts.linesAdded} −${d.counts.linesRemoved})`);
  if (d.sim.changed) parts.push('sim');
  return parts.length > 0 ? parts.join(' · ') : 'No file changes';
}

function ToolTraceCard({
  call,
  result,
  expanded,
  onToggle,
}: {
  call: Extract<AgentEvent, { type: 'tool_call' }>;
  result?: Extract<AgentEvent, { type: 'tool_result' }>;
  expanded: boolean;
  onToggle: () => void;
}) {
  const ok = result?.ok;
  const pending = !result;
  return (
    <div className={`agent-tool-card ${pending ? 'is-pending' : ok ? 'is-ok' : 'is-fail'} ${expanded ? 'is-open' : ''}`} data-testid="agent-tool-card">
      <button type="button" className="agent-tool-head" onClick={onToggle} aria-expanded={expanded}>
        <span className={`agent-tool-status ${pending ? 'is-pending' : ok ? 'is-ok' : 'is-fail'}`}>
          {pending ? <Spinner small /> : ok ? <Icon name="check" size={10} /> : <Icon name="x" size={10} />}
        </span>
        <span className="agent-tool-name mono">{call.name}</span>
        <span className="agent-tool-summary">
          {result?.summary ?? result?.error ?? (Object.keys(call.args ?? {}).length ? JSON.stringify(call.args).slice(0, 72) : 'running…')}
        </span>
        {result && <span className="agent-tool-ms mono">{result.durationMs < 10 ? `${result.durationMs.toFixed(1)}ms` : `${Math.round(result.durationMs)}ms`}</span>}
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={11} />
      </button>
      {expanded && (
        <div className="agent-tool-body">
          <div className="agent-tool-section">
            <span>args</span>
            <pre>{JSON.stringify(call.args ?? {}, null, 2)}</pre>
          </div>
          {result && (
            <div className="agent-tool-section">
              <span>{result.ok ? 'result' : `error${result.errorCode ? ` · ${result.errorCode}` : ''}`}</span>
              <pre>
                {result.ok
                  ? JSON.stringify(result.rawResult ?? { summary: result.summary }, null, 2).slice(0, 2400)
                  : `${result.error ?? 'failed'}`}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DiffModal({ diff, onClose }: { diff: ProjectDiff; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop agent-diff-backdrop" onClick={onClose}>
      <div className="modal agent-diff-modal" onClick={(e) => e.stopPropagation()} data-testid="agent-diff-modal">
        <div className="modal-head">
          <div>
            <b>Proposal diff</b>
            <div className="muted small">{diff.shortSummary}</div>
          </div>
          <button type="button" className="mini-icon" onClick={onClose} aria-label="Close diff">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="agent-diff-body">
          <section className="agent-diff-section" data-testid="diff-design">
            <h4><span className="mode-dot design" /> DESIGN</h4>
            {diff.design.added.length === 0 && diff.design.removed.length === 0 && diff.design.moved.length === 0 && diff.design.modified.length === 0 && !diff.design.cadChanged ? (
              <div className="muted small">No DESIGN changes</div>
            ) : (
              <ul className="agent-diff-list">
                {diff.design.added.map((p: any) => (
                  <li key={`a-${p.id}`} className="add">+ part {p.label ?? p.id} ({p.partId})</li>
                ))}
                {diff.design.removed.map((p: any) => (
                  <li key={`r-${p.id}`} className="del">− part {p.id} ({p.partId})</li>
                ))}
                {diff.design.moved.map((p: any) => (
                  <li key={`m-${p.id}`} className="mod">~ move {p.id} → [{p.to.map((n: number) => Math.round(n)).join(', ')}] mm</li>
                ))}
                {diff.design.modified.map((p: any) => (
                  <li key={`mod-${p.id}`} className="mod">~ modified {p.label ?? p.id}</li>
                ))}
                {diff.design.cadChanged && <li className="mod">~ printable CAD solids / cutouts changed</li>}
              </ul>
            )}
          </section>
          <section className="agent-diff-section" data-testid="diff-wire">
            <h4><span className="mode-dot wire" /> WIRE</h4>
            {diff.wire.added.length === 0 && diff.wire.removed.length === 0 && diff.wire.changed.length === 0 ? (
              <div className="muted small">No WIRE changes</div>
            ) : (
              <ul className="agent-diff-list">
                {diff.wire.added.map((n: any) => (
                  <li key={`wa-${n.id}`} className="add">+ net {n.id}: {n.connections.join(' · ')}</li>
                ))}
                {diff.wire.removed.map((n: any) => (
                  <li key={`wr-${n.id}`} className="del">− net {n.id}: {n.connections.join(' · ')}</li>
                ))}
                {diff.wire.changed.map((n: any) => (
                  <li key={`wc-${n.id}`} className="mod">~ net {n.id}{n.after ? `: ${n.before.join(', ')} → ${n.after.join(', ')}` : ' wire changed'}</li>
                ))}
              </ul>
            )}
          </section>
          <section className="agent-diff-section" data-testid="diff-code">
            <h4><span className="mode-dot code" /> CODE</h4>
            {diff.code.files.length === 0 ? (
              <div className="muted small">No CODE changes</div>
            ) : (
              diff.code.files.map((f) => (
                <div key={f.path} className="agent-file-diff">
                  <div className="agent-file-diff-head">
                    <b className="mono">{f.path}</b>
                    <span className={`pill ${f.status === 'added' ? 'is-ok' : f.status === 'removed' ? 'is-bad' : ''}`}>{f.status}</span>
                    <span className="mono muted">+{f.added} −{f.removed}</span>
                  </div>
                  <MonacoDiffView path={f.path} before={f.before} after={f.after} />
                  <details className="agent-unified-details">
                    <summary>Unified diff (+{f.added} −{f.removed})</summary>
                    <pre className="agent-unified-diff">
                      {f.unified.slice(0, 160).map((line, i) => (
                        <div key={i} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''}>
                          {line}
                        </div>
                      ))}
                    </pre>
                  </details>
                </div>
              ))
            )}
          </section>
          <section className="agent-diff-section" data-testid="diff-sim">
            <h4><span className="mode-dot sim" /> SIMULATE</h4>
            {diff.sim.changed ? <div className="agent-diff-list mod">~ simulation arena / SoC / RL job configuration changed</div> : <div className="muted small">No SIMULATE changes</div>}
          </section>
        </div>
      </div>
    </div>
  );
}

export function AgentPanel({
  doc,
  catalog: _catalog,
  verifyRes,
  proposal,
  events,
  plan,
  skills,
  agentBusy,
  agentError,
  agentLog,
  sessionId,
  sessions,
  dial,
  onDial,
  provider,
  onProvider,
  prompt,
  onPrompt,
  attachments = [],
  onAddAttachments,
  onRemoveAttachment,
  onSend,
  onStop,
  onSteer,
  onNewTask,
  onResumeSession,
  onAcceptProposal,
  onRejectProposal,
  onUndoRun,
  previewProposal,
  onPreviewProposal,
  onRequestAuth,
  readOnly,
  selectedId,
  proposalActiveBy,
  onRunClientActions,
  proposalStale,
  onCollapse,
  onToast,
  onOpenCostDashboard,
  composerPrefill,
  onExplain,
  onFix,
  onDeterministicFix,
  goal,
  onClearGoal,
  modelTier,
  busy,
  showHeader = true,
  className = '',
}: {
  doc: ProjectDoc;
  catalog: Part[];
  verifyRes: VerifyResponse | null;
  proposal: StagedProposal | null;
  events: AgentEvent[];
  plan: PlanStep[];
  skills: string[];
  agentBusy: boolean;
  agentError: string | null;
  agentLog: string | null;
  sessionId: string | null;
  sessions: AgentSessionRecord[];
  dial: AgentMode;
  onDial: (d: AgentMode) => void;
  provider: string;
  onProvider: (p: string) => void;
  prompt: string;
  onPrompt: (v: string) => void;
  attachments?: AgentAttachment[];
  onAddAttachments?: (a: AgentAttachment[]) => void;
  onRemoveAttachment?: (index: number) => void;
  onSend: (text?: string) => void;
  onStop: () => void;
  onSteer: (text: string) => void;
  onNewTask: () => void;
  onResumeSession: (id: string) => void;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  onUndoRun: () => void;
  previewProposal: boolean;
  onPreviewProposal: (v: boolean) => void;
  onRequestAuth: (reason: string, resume: () => void) => void;
  readOnly: boolean;
  selectedId?: string | null;
  proposalActiveBy?: string | null;
  onRunClientActions?: (actions: NonNullable<StagedProposal['clientActions']>) => void;
  proposalStale?: boolean;
  onCollapse?: () => void;
  onToast?: (msg: string) => void;
  onOpenCostDashboard?: () => void;
  composerPrefill?: { text: string; nonce: number } | null;
  onExplain?: () => void;
  onFix?: () => void;
  onDeterministicFix?: () => void;
  /** Persistent goal text (set via /goal) shown inside the options popover. */
  goal?: string | null;
  onClearGoal?: () => void;
  /** Model tier setting for subsequent runs ('auto' | 'fast' | 'reasoning'). */
  modelTier?: string;
  busy?: string | null;
  showHeader?: boolean;
  className?: string;
}) {
  const feedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const historyWrapRef = useRef<HTMLDivElement>(null);
  const settingsWrapRef = useRef<HTMLDivElement>(null);
  const plusWrapRef = useRef<HTMLDivElement>(null);
  const promptsWrapRef = useRef<HTMLDivElement>(null);

  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [diffOpen, setDiffOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [openPopover, setOpenPopover] = useState<OpenPopover>('none');
  const [plusPromptsOpen, setPlusPromptsOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [verifiersOpen, setVerifiersOpen] = useState(false);
  const [proposalDetailsOpen, setProposalDetailsOpen] = useState(false);
  const [runFooterOpen, setRunFooterOpen] = useState(false);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [commandIdx, setCommandIdx] = useState(0);
  const [commandsDismissed, setCommandsDismissed] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [screenshotBusy, setScreenshotBusy] = useState(false);

  const closePopover = () => {
    setOpenPopover('none');
    setPlusPromptsOpen(false);
  };

  const togglePopover = (name: Exclude<OpenPopover, 'none'>) => {
    setPlusPromptsOpen(false);
    setOpenPopover((cur) => (cur === name ? 'none' : name));
  };

  // Close popovers on outside click and Escape.
  useEffect(() => {
    if (openPopover === 'none') return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        historyWrapRef.current?.contains(target) ||
        settingsWrapRef.current?.contains(target) ||
        plusWrapRef.current?.contains(target) ||
        promptsWrapRef.current?.contains(target)
      ) {
        return;
      }
      closePopover();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePopover();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  // Reset collapsible detail sections when switching proposals.
  useEffect(() => {
    setProposalDetailsOpen(false);
    setVerifiersOpen(false);
    setRunFooterOpen(false);
  }, [proposal?.id]);

  // Prefill & focus composer when handed a diagnostic prompt (never auto-submits).
  const lastPrefillNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!composerPrefill || !composerPrefill.text.trim()) return;
    if (lastPrefillNonceRef.current === composerPrefill.nonce) return;
    lastPrefillNonceRef.current = composerPrefill.nonce;
    onPrompt(composerPrefill.text);
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => inputRef.current?.focus()) : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    };
  }, [composerPrefill, onPrompt]);

  // Record real agent usage metrics when a live run finishes with usage data.
  const sawActiveRunRef = useRef(false);
  const runStartedAtRef = useRef<number | null>(null);
  const recordedUsageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (agentBusy) {
      if (!sawActiveRunRef.current) {
        sawActiveRunRef.current = true;
        runStartedAtRef.current = typeof Date !== 'undefined' ? Date.now() : null;
      }
      return;
    }

    if (!sawActiveRunRef.current) return;

    const usage = proposal?.usage;
    const hasRealUsage =
      !!proposal &&
      !!usage &&
      typeof usage.promptTokens === 'number' &&
      Number.isFinite(usage.promptTokens) &&
      usage.promptTokens >= 0 &&
      typeof usage.completionTokens === 'number' &&
      Number.isFinite(usage.completionTokens) &&
      usage.completionTokens >= 0 &&
      typeof usage.costUsd === 'number' &&
      Number.isFinite(usage.costUsd) &&
      usage.costUsd >= 0;

    if (hasRealUsage && proposal.id && !recordedUsageIdsRef.current.has(proposal.id)) {
      recordedUsageIdsRef.current.add(proposal.id);
      const startedAt = runStartedAtRef.current;
      const elapsedMs = startedAt !== null ? Math.max(0, Date.now() - startedAt) : undefined;
      const model = typeof proposal.model === 'string' && proposal.model.trim() ? proposal.model.trim() : '';
      if (model) {
        recordAgentUsage({
          id: proposal.id,
          timestamp: typeof proposal.createdAt === 'string' && proposal.createdAt.trim() ? proposal.createdAt : new Date().toISOString(),
          model,
          inputTokens: usage.promptTokens,
          outputTokens: usage.completionTokens,
          costUsd: usage.costUsd,
          ...(elapsedMs !== undefined && Number.isFinite(elapsedMs) ? { latencyMs: elapsedMs } : {}),
        });
        const storageErr = getLastAgentUsageStorageError();
        if (storageErr) onToast?.(storageErr);
      }
    }

    sawActiveRunRef.current = false;
    runStartedAtRef.current = null;
  }, [agentBusy, proposal]);

  const attachFiles = async (files: File[] | FileList) => {
    if (!onAddAttachments || readOnly) return;
    setAttachBusy(true);
    try {
      const atts = await attachmentsFromFiles(files, attachments.length, onToast);
      if (atts.length > 0) onAddAttachments(atts);
    } finally {
      setAttachBusy(false);
    }
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    await attachFiles(files);
  };

  const isFileDrag = (e: DragEvent<HTMLElement>) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const panelClassTokens = className.split(/\s+/);
  const isMobileSheet = panelClassTokens.includes('is-mobile');
  const isIdeEmbed = panelClassTokens.includes('is-ide-agent');
  const layoutEnabled = showHeader && !isMobileSheet && !isIdeEmbed;
  const layoutCtl = useAgentPanelLayout(layoutEnabled);

  const diags = (verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info');
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  const snap = powerSnapshot(verifyRes);

  const firstErrorDetail = errors[0]
    ? errors[0].code === 'PWR_REGULATOR_OVERLOAD'
      ? `Motors draw ${(snap.railCurrentMa / 1000).toFixed(2)} A from the ${snap.railVoltageV.toFixed(1)} V logic rail (limit ${(snap.railMaxMa / 1000).toFixed(2)} A). Expect brownout resets.`
      : errors[0].message
    : undefined;

  const livePlan = useMemo<PlanStep[]>(() => {
    let latest: PlanStep[] = plan;
    for (const ev of events) if (ev.type === 'plan') latest = ev.plan;
    return latest.length > 0 ? latest : proposal?.plan ?? [];
  }, [events, plan, proposal]);

  const liveSkills = useMemo<string[]>(() => {
    let latest: string[] = skills;
    for (const ev of events) if (ev.type === 'skill') latest = ev.skills;
    return latest.length > 0 ? latest : proposal?.skills ?? [];
  }, [events, skills, proposal]);

  const toolResults = useMemo(() => {
    const map = new Map<string, Extract<AgentEvent, { type: 'tool_result' }>>();
    for (const ev of events) if (ev.type === 'tool_result') map.set(ev.id, ev);
    return map;
  }, [events]);

  const liveVerifiers = useMemo(() => {
    const map = new Map<string, VerifierResult>();
    for (const ev of events) if (ev.type === 'verifier') map.set(ev.result.id, ev.result);
    for (const r of proposal?.verifiers.results ?? []) map.set(r.id, r);
    return map;
  }, [events, proposal]);

  const verifierList = useMemo(() => [...liveVerifiers.values()], [liveVerifiers]);
  const verifierPassed = verifierList.filter((v) => v.pass).length;
  const verifierFailed = verifierList.filter((v) => !v.pass && !v.skipped).length;

  const hasAssistantEvent = useMemo(() => events.some((e) => e.type === 'assistant' && e.content.trim().length > 0), [events]);
  const lastAssistantText = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.type === 'assistant' && ev.content.trim()) return ev.content;
    }
    return proposal?.summary ?? '';
  }, [events, proposal]);

  const streamingText = useMemo(() => {
    let lastAssistantIdx = -1;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === 'assistant') {
        lastAssistantIdx = i;
        break;
      }
    }
    const parts: string[] = [];
    for (let i = lastAssistantIdx + 1; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'assistant_delta') parts.push(ev.content);
    }
    return parts.join('');
  }, [events]);

  const latestTurn = useMemo(() => {
    let turn = 0;
    for (const ev of events) if (ev.type === 'turn') turn = ev.turn;
    return turn;
  }, [events]);

  // Keep the execution feed scrolled to the newest streamed event.
  const eventCountRef = useRef(0);
  useEffect(() => {
    if (events.length <= eventCountRef.current && !agentBusy) return;
    eventCountRef.current = events.length;
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length, agentBusy, proposal]);

  // @ mention autocomplete
  const mentionToken = useMemo(() => {
    const m = /(?:^|\s)@([\w./:-]*)$/.exec(prompt);
    return m ? { start: m.index + (m[0].startsWith(' ') ? 1 : 0), query: m[1] } : null;
  }, [prompt]);

  const suggestions = useMemo(() => {
    if (!mentionToken) return [];
    const q = mentionToken.query.toLowerCase();
    const items: Array<{ value: string; insert: string; hint: string; kind: string }> = [];
    if (selectedId && doc.components[selectedId]) {
      const c = doc.components[selectedId];
      items.push({ value: '@selection', insert: `@selection (${c.label ?? c.id})`, hint: c.partId, kind: 'selection' });
    }
    for (const [id, c] of Object.entries(doc.components)) {
      const label = (c.label ?? id).replace(/\s+/g, '_');
      items.push({ value: `@${label}`, insert: `@${label}`, hint: `${id} · ${c.partId}`, kind: 'part' });
    }
    for (const [id, n] of Object.entries(doc.nets)) {
      items.push({ value: `@net:${n.name ?? id}`, insert: `@net:${n.name ?? id}`, hint: `${n.kind} · ${n.connections.length} pins`, kind: 'net' });
    }
    for (const path of Object.keys(doc.firmware.files ?? {})) {
      const base = path.split('/').pop() ?? path;
      items.push({ value: `@${base}`, insert: `@${base}`, hint: path, kind: 'file' });
    }
    for (const d of diags) {
      items.push({ value: `@${d.code}`, insert: `@${d.code}`, hint: d.title, kind: 'fault' });
    }
    return items.filter((it) => !q || it.value.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)).slice(0, 9);
  }, [mentionToken, doc, selectedId, diags]);

  useEffect(() => {
    setMentionIdx(0);
  }, [mentionToken?.query]);

  // Slash-command palette (typing "/" at the start of the composer)
  const slashQuery = getSlashQuery(prompt);
  const commandItems = useMemo(
    () => (slashQuery !== null && !commandsDismissed ? filterSlashCommands(slashQuery) : []),
    [slashQuery, commandsDismissed],
  );
  const commandsOpen = slashQuery !== null && !commandsDismissed && commandItems.length > 0;
  useEffect(() => {
    setCommandIdx(0);
  }, [slashQuery]);
  useEffect(() => {
    if (!prompt.startsWith('/') || prompt.includes(' ')) setCommandsDismissed(false);
  }, [prompt]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [prompt]);

  const applyCommand = (cmd: SlashCommandDef) => {
    setCommandsDismissed(false);
    onPrompt(`/${cmd.name}${cmd.hasArgs ? ' ' : ''}`);
    inputRef.current?.focus();
  };

  const applyMention = (item: { insert: string }) => {
    if (!mentionToken) return;
    const before = prompt.slice(0, mentionToken.start);
    onPrompt(`${before}${item.insert} `);
    inputRef.current?.focus();
  };

  const triggerMentionButton = () => {
    closePopover();
    const needsSpace = prompt.length > 0 && !/\s$/.test(prompt);
    const next = prompt.endsWith('@') ? prompt : `${prompt}${needsSpace ? ' ' : ''}@`;
    onPrompt(next);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const voice = useVoiceInput({
    onTranscript: (text) => {
      const clean = text.trim();
      if (!clean) return;
      const base = promptRef.current;
      onPrompt((base ? base + ' ' : '') + clean);
    },
    onError: (msg) => onToast?.(msg),
  });

  const captureViewScreenshot = async () => {
    if (screenshotBusy || readOnly) return;
    setScreenshotBusy(true);
    try {
      const dataUrl = await captureAgentScreenshot('auto');
      if (!dataUrl) {
        onToast?.('No 3D view to capture — open the DESIGN or SIMULATE view first.');
        return;
      }
      if (!onAddAttachments) {
        onToast?.('Screenshot captured, but attachments are not available in this panel.');
        return;
      }
      const view = currentScreenshotView();
      onAddAttachments([
        {
          kind: 'image',
          name: `${view}-screenshot.jpg`,
          mime: 'image/jpeg',
          dataUrl,
          size: dataUrlByteSize(dataUrl),
        },
      ]);
      onToast?.(`${view === 'simulate' ? 'Simulation' : 'Design'} screenshot attached.`);
    } catch (e) {
      onToast?.(`Screenshot failed: ${(e as Error).message}`);
    } finally {
      setScreenshotBusy(false);
    }
  };

  const authGateCall = proposal?.toolCalls.find((t) => t.errorCode === 'EMAIL_VERIFIED_REQUIRED');
  const autoApplied = !!proposal?.autoApplied;
  const rlActions = proposal?.clientActions?.filter((a) => a.type.includes('rl') || a.type === 'load_onnx_policy') ?? [];
  const guestAuthBlocked =
    !!proposal &&
    proposal.toolCalls.some((t) => t.errorCode === 'EMAIL_VERIFIED_REQUIRED') &&
    !proposal.diff.hasChanges &&
    (proposal.clientActions?.length ?? 0) === 0;

  const lastClarificationIdx = (() => {
    let idx = -1;
    events.forEach((e, i) => {
      if (e.type === 'clarification') idx = i;
    });
    return idx;
  })();
  const clarificationAnswered = lastClarificationIdx >= 0 && events.slice(lastClarificationIdx + 1).some((e) => e.type === 'user');
  const clarificationEv =
    lastClarificationIdx >= 0 && !clarificationAnswered
      ? (events[lastClarificationIdx] as { type: 'clarification'; question: string; choices?: string[] })
      : undefined;
  const proposalClarification =
    proposal?.stopReason === 'clarification' ? ((proposal as any).clarification as { question: string; choices?: string[] } | undefined) : undefined;
  const clarificationText =
    clarificationEv?.question ?? (clarificationAnswered ? '' : proposalClarification?.question ?? (proposal?.stopReason === 'clarification' ? proposal.summary : ''));
  const clarificationChoices = clarificationEv?.choices ?? (clarificationAnswered ? undefined : proposalClarification?.choices);
  const showProposalCard =
    !!proposal &&
    !autoApplied &&
    !guestAuthBlocked &&
    proposal.stopReason !== 'clarification' &&
    proposal.mode !== 'guide' &&
    (proposal.diff.hasChanges || (proposal.clientActions?.length ?? 0) > 0 || proposal.verifiers.results.length > 0);

  const planDone = livePlan.filter((s) => s.status === 'done').length;
  const planActive = livePlan.find((s) => s.status === 'active') ?? livePlan.find((s) => s.status === 'pending');

  // Subtle status dot & active-skill count badge on the Settings icon.
  const settingsDotKind: 'error' | 'warn' | 'accent' | null =
    errors.length > 0 || !!agentError
      ? 'error'
      : warnings.length > 0 || !!proposalStale
        ? 'warn'
        : dial === 'autopilot' || !!goal
          ? 'accent'
          : null;

  const settingsTooltip = `Options · ${dial === 'guide' ? 'Guide' : dial === 'cobuild' ? 'Co-Build' : 'Auto-Pilot'}${liveSkills.length ? ` · ${liveSkills.length} skill${liveSkills.length === 1 ? '' : 's'}` : ''}${errors.length ? ` · ${errors.length} defect${errors.length === 1 ? '' : 's'}` : ''}`;

  const renderSettingsButton = (placement: 'down' | 'up') => (
    <div className="agent-pop-wrap" ref={settingsWrapRef}>
      <button
        type="button"
        className={`agent-icon-btn${openPopover === 'settings' ? ' is-active' : ''}`}
        onClick={() => togglePopover('settings')}
        title={settingsTooltip}
        aria-label="Agent options"
        aria-expanded={openPopover === 'settings'}
        data-testid="agent-settings-btn"
      >
        <Icon name="sliders" size={14} />
        {liveSkills.length > 0 && (
          <span className="agent-icon-badge" data-testid="agent-settings-badge" aria-label={`${liveSkills.length} active skills`}>
            {liveSkills.length}
          </span>
        )}
        {liveSkills.length === 0 && settingsDotKind && (
          <span className={`agent-icon-dot is-${settingsDotKind}`} data-testid="agent-settings-dot" aria-hidden="true" />
        )}
      </button>
      {openPopover === 'settings' && (
        <AgentSettingsPopover
          placement={placement}
          dial={dial}
          onDial={onDial}
          provider={provider}
          onProvider={onProvider}
          modelTier={modelTier}
          skills={liveSkills}
          skillName={skillName}
          onOpenSkills={() => setSkillsOpen(true)}
          goal={goal}
          onClearGoal={onClearGoal}
          errorCount={errors.length}
          warningCount={warnings.length}
          firstErrorTitle={errors[0]?.title}
          firstErrorDetail={firstErrorDetail}
          firstWarningTitle={warnings[0]?.title}
          firstWarningMessage={warnings[0]?.message}
          agentError={agentError}
          readOnly={readOnly}
          agentBusy={agentBusy}
          onFix={onFix}
          onExplain={onExplain}
          onDeterministicFix={onDeterministicFix}
          layoutEnabled={layoutEnabled}
          isCustomLayout={layoutCtl.isCustom}
          onResetLayout={layoutCtl.resetLayout}
          onClose={closePopover}
        />
      )}
    </div>
  );

  const isEmpty = events.length === 0 && !proposal && !agentBusy;
  const panelClassName = `ai-panel agent-panel ${className}${layoutCtl.isCustom ? ' is-floating' : ''}${layoutEnabled ? ' is-resizable' : ''}${isMobileSheet ? ' is-mobile-sheet' : ''}${mobileExpanded ? ' is-mobile-expanded' : ''}`;

  const canSend = !readOnly && prompt.trim().length > 0 && (!busy || agentBusy);

  return (
    <div ref={layoutCtl.panelRef} className={panelClassName} style={layoutCtl.style} data-testid="agent-panel">
      {isMobileSheet && (
        <div className="agent-mobile-bar">
          <button
            type="button"
            className="agent-mobile-handle"
            data-testid="agent-mobile-handle"
            onClick={() => setMobileExpanded((v) => !v)}
            aria-label={mobileExpanded ? 'Collapse agent sheet' : 'Expand agent sheet full screen'}
            title={mobileExpanded ? 'Collapse agent sheet' : 'Expand agent sheet full screen'}
          >
            <span className="agent-mobile-grip" aria-hidden="true" />
            <span>{mobileExpanded ? 'Collapse' : 'Expand full screen'}</span>
            <Icon name={mobileExpanded ? 'chevronDown' : 'maximize'} size={13} />
          </button>
        </div>
      )}

      {showHeader && (
        <div
          className={`ai-head agent-head ${layoutEnabled ? 'is-drag-handle' : ''}`}
          data-testid={layoutEnabled ? 'agent-drag-handle' : undefined}
          title={layoutEnabled ? 'Drag to move · double-click to reset' : undefined}
          {...(layoutEnabled ? layoutCtl.dragHandleProps : {})}
        >
          <div className="ai-title">
            {layoutEnabled && (
              <span className="agent-drag-grip" aria-hidden="true">
                <i /><i /><i /><i /><i /><i />
              </span>
            )}
            <Icon name="sparkles" size={14} className="agent-title-icon" />
            <span>Breadbox Agent</span>
          </div>
          <div className="agent-head-actions">
            <div className="agent-pop-wrap" ref={historyWrapRef}>
              <button
                type="button"
                className={`agent-icon-btn${openPopover === 'history' ? ' is-active' : ''}`}
                onClick={() => togglePopover('history')}
                title="New task & history"
                aria-label="New task and session history"
                aria-expanded={openPopover === 'history'}
                data-testid="agent-session-btn"
              >
                <Icon name="clock" size={14} />
              </button>
              {openPopover === 'history' && (
                <AgentHistoryPopover
                  sessions={sessions}
                  sessionId={sessionId}
                  onNewTask={onNewTask}
                  onClearContext={() => {
                    onNewTask();
                    onToast?.('Context cleared — starting fresh.');
                  }}
                  onResumeSession={onResumeSession}
                  onClose={closePopover}
                />
              )}
            </div>
            {renderSettingsButton('down')}
            {onOpenCostDashboard && (
              <button
                type="button"
                className="agent-icon-btn"
                onClick={onOpenCostDashboard}
                title="Cost & Usage Dashboard"
                aria-label="Open Cost & Usage Dashboard"
                data-testid="agent-cost-btn"
              >
                <Icon name="gauge" size={14} />
              </button>
            )}
            {onCollapse && (
              <button type="button" className="agent-icon-btn" onClick={onCollapse} title="Close panel" aria-label="Close panel">
                <Icon name="x" size={15} />
              </button>
            )}
          </div>
        </div>
      )}

      {livePlan.length > 0 && (
        <div className={`agent-plan-card ${planOpen ? 'is-open' : 'is-collapsed'}`} data-testid="agent-plan-card">
          <button
            type="button"
            className="agent-plan-head"
            onClick={() => setPlanOpen((v) => !v)}
            aria-expanded={planOpen}
            title={planOpen ? 'Collapse plan' : 'Expand plan'}
            data-testid="agent-plan-toggle"
          >
            <Icon name="checkSquare" size={11} />
            <b>Plan</b>
            <span className="agent-plan-current">{planActive ? planActive.title : 'All steps done'}</span>
            <span className="mono muted agent-plan-count">{planDone}/{livePlan.length}</span>
            <Icon name={planOpen ? 'chevronDown' : 'chevronRight'} size={11} />
          </button>
          {planOpen && (
            <ol className="agent-plan-list">
              {livePlan.map((s) => (
                <li key={s.id} className={`is-${s.status}`}>
                  <span className="agent-plan-glyph">{statusGlyph(s.status)}</span>
                  <span>{s.title}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div className={`ai-feed agent-feed${isEmpty ? ' is-empty' : ''}`} ref={feedRef}>
        {isEmpty && (
          <div className="agent-empty-state" data-testid="agent-empty-state">
            <div className="agent-empty-glyph" aria-hidden="true">
              <Icon name="sparkles" size={16} />
            </div>
            <p className="agent-empty-line">Ask about your circuit, CAD, or firmware.</p>
            <div className="agent-prompts-anchor" ref={promptsWrapRef}>
              <div className="agent-empty-actions">
                <button
                  type="button"
                  className={`agent-subtle-pill${openPopover === 'prompts' ? ' is-active' : ''}`}
                  onClick={() => togglePopover('prompts')}
                  aria-expanded={openPopover === 'prompts'}
                  data-testid="agent-prompts-btn"
                >
                  <Icon name="sparkles" size={11} />
                  <span>Prompts</span>
                  <Icon name={openPopover === 'prompts' ? 'chevronDown' : 'chevronRight'} size={11} />
                </button>
                {errors.length > 0 && (
                  <button
                    type="button"
                    className="agent-subtle-pill is-error"
                    onClick={() => {
                      if (!readOnly && onFix) onFix();
                      else togglePopover('settings');
                    }}
                    title={errors[0]?.title}
                    data-testid="agent-issue-pill"
                  >
                    <Icon name="warning" size={11} />
                    <span>
                      {errors.length} issue{errors.length === 1 ? '' : 's'}
                      {!readOnly && onFix ? ' · Fix' : ''}
                    </span>
                  </button>
                )}
                {errors.length === 0 && warnings.length > 0 && (
                  <button
                    type="button"
                    className="agent-subtle-pill is-warn"
                    onClick={() => togglePopover('settings')}
                    title={warnings[0]?.title}
                    data-testid="agent-warning-pill"
                  >
                    <Icon name="warning" size={11} />
                    <span>{warnings.length} warning{warnings.length === 1 ? '' : 's'}</span>
                  </button>
                )}
              </div>
              {openPopover === 'prompts' && (
                <div className="agent-popover agent-prompts-pop" role="menu" aria-label="Quick prompts" data-testid="agent-prompts-pop">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      role="menuitem"
                      className="agent-pop-item"
                      onClick={() => {
                        closePopover();
                        onSend(q);
                      }}
                    >
                      <Icon name={q.startsWith('Build') ? 'cpu' : q.includes('mount') ? 'mount' : q.includes('brownout') ? 'activity' : q.includes('PID') ? 'code' : 'flask'} size={12} />
                      <span>{q}</span>
                    </button>
                  ))}
                  <div className="agent-mention-hint">
                    <Icon name="info" size={10} /> Type <b>@</b> for parts/nets/files or <b>/</b> for commands.
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {events.map((ev, idx) => {
          if (ev.type === 'user') {
            return (
              <div key={`u-${idx}`} className="chat-user">
                <div className="chat-user-bubble">
                  {ev.attachments && ev.attachments.length > 0 && (
                    <AttachmentChips attachments={ev.attachments} compact testId="chat-user-attachments" />
                  )}
                  <div>{ev.content}</div>
                </div>
              </div>
            );
          }
          if (ev.type === 'tool_call') {
            return (
              <ToolTraceCard
                key={`tc-${ev.id}`}
                call={ev}
                result={toolResults.get(ev.id)}
                expanded={!!expandedTools[ev.id]}
                onToggle={() => setExpandedTools((m) => ({ ...m, [ev.id]: !m[ev.id] }))}
              />
            );
          }
          if (ev.type === 'assistant') {
            return (
              <div key={`as-${idx}`} className="agent-msg">
                <div className="agent-avatar"><Icon name="logo" size={13} /></div>
                <div className="agent-msg-body">
                  <p>{stripMd(ev.content)}</p>
                </div>
              </div>
            );
          }
          if (ev.type === 'assistant_delta') return null;
          if (ev.type === 'diff') {
            return (
              <div key={`df-${idx}`} className="agent-compacted" data-testid="agent-diff-ready">
                <Icon name="layers" size={11} /> Diff ready · {ev.diff.shortSummary}
              </div>
            );
          }
          if (ev.type === 'reasoning') {
            const full = ev.content.trim();
            const limit = 280;
            const isLong = full.length > limit;
            if (!isLong) {
              return (
                <div key={`rs-${idx}`} className="agent-reasoning">
                  <Icon name="lightbulb" size={11} /> <span>{full}</span>
                </div>
              );
            }
            const cut = full.slice(0, limit);
            const wordBoundary = cut.lastIndexOf(' ');
            const preview = (wordBoundary > 140 ? cut.slice(0, wordBoundary) : cut).trimEnd() + '…';
            return (
              <details key={`rs-${idx}`} className="agent-reasoning agent-reasoning-details">
                <summary>
                  <Icon name="lightbulb" size={11} /> <span>{preview}</span>
                </summary>
                <div className="agent-reasoning-full">{full}</div>
              </details>
            );
          }
          if (ev.type === 'guard') {
            return (
              <div key={`gd-${idx}`} className={`agent-guard is-${ev.kind}`} data-testid="agent-guard">
                <Icon name="warning" size={12} /> <span>{ev.message}</span>
              </div>
            );
          }
          if (ev.type === 'compacted') {
            return (
              <div key={`cp-${idx}`} className="agent-compacted">
                <Icon name="layers" size={11} /> Context compacted.
              </div>
            );
          }
          if (ev.type === 'error') {
            return (
              <div key={`er-${idx}`} className="agent-guard is-budget">
                <Icon name="warning" size={12} /> <span>{ev.message}</span>
              </div>
            );
          }
          return null;
        })}

        {streamingText.trim() && (
          <div className="agent-msg is-streaming" data-testid="agent-streaming-msg">
            <div className="agent-avatar"><Icon name="logo" size={13} /></div>
            <div className="agent-msg-body">
              <p>{stripMd(streamingText)}</p>
            </div>
          </div>
        )}

        {agentBusy && (
          <div className="agent-thinking" data-testid="agent-turn-indicator">
            <Spinner small />
            <span>{busy && /reconnect/i.test(busy) ? busy : latestTurn > 0 ? `Turn ${latestTurn} · working…` : 'Working…'}</span>
          </div>
        )}

        {!hasAssistantEvent && Object.keys(expandedTools).length === 0 && !agentBusy && lastAssistantText && !proposal && (
          <div className="agent-msg">
            <div className="agent-avatar"><Icon name="logo" size={13} /></div>
            <div className="agent-msg-body">
              <p>{stripMd(lastAssistantText)}</p>
            </div>
          </div>
        )}

        {verifierList.length > 0 && (
          <div className="agent-verifier-wrap" data-testid="agent-verifier-row">
            <button
              type="button"
              className={`agent-verifier-toggle ${verifierFailed > 0 ? 'is-fail' : 'is-pass'}`}
              onClick={() => setVerifiersOpen((v) => !v)}
              aria-expanded={verifiersOpen}
              data-testid="agent-verifiers-toggle"
            >
              {verifierFailed > 0 ? <Icon name="x" size={10} /> : <Icon name="check" size={10} />}
              <span>
                Verifiers · {verifierFailed > 0 ? `${verifierFailed} failed` : `${verifierPassed}/${verifierList.length} passed`}
              </span>
              <Icon name={verifiersOpen ? 'chevronDown' : 'chevronRight'} size={10} />
            </button>
            {verifiersOpen && (
              <div className="agent-verifier-row">
                {verifierList.map((v) => (
                  <span key={v.id} className={`agent-verifier-badge ${v.pass ? 'is-pass' : 'is-fail'} ${v.skipped ? 'is-skipped' : ''}`} title={v.summary} data-testid={`verifier-${v.id}`}>
                    {v.pass ? <Icon name="check" size={10} /> : <Icon name="x" size={10} />}
                    {VERIFIER_LABELS[v.id] ?? v.id.toUpperCase()} {v.skipped ? 'SKIP' : v.pass ? 'PASS' : 'FAIL'}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {clarificationText && (
          <div className="agent-msg agent-clarification" data-testid="agent-clarification">
            <div className="agent-avatar"><Icon name="logo" size={13} /></div>
            <div className="agent-msg-body">
              <div className="agent-name">Needs your input</div>
              <p className="agent-clarification-q">{stripMd(clarificationText)}</p>
              {clarificationChoices && clarificationChoices.length > 0 && (
                <div className="agent-choices" data-testid="agent-clarification-choices">
                  {clarificationChoices.map((c, i) => (
                    <button
                      key={`${i}:${c}`}
                      type="button"
                      className="agent-choice-btn"
                      data-testid="agent-clarification-choice"
                      disabled={agentBusy}
                      onClick={() => onSend(c)}
                    >
                      {stripMd(c)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {proposal && proposal.verifiers && (proposal as any).verifiers?.errors?.length > 0 && (
          <div className="agent-unresolved">
            <b>Unresolved verifier diagnostics</b>
            {((proposal as any).verifiers.errors as string[]).slice(0, 6).map((e, i) => (
              <div key={i} className="mono">• {e}</div>
            ))}
          </div>
        )}

        {proposal && authGateCall && (
          <div className="agent-auth-gate" data-testid="agent-rl-auth-gate">
            <div className="agent-auth-gate-head"><Icon name="lock" size={13} /> Google sign-in required</div>
            <p>{authGateCall.error ?? 'Sign in with Google to launch RL training on the backend VM.'}</p>
            <button
              type="button"
              className="btn btn-primary full-btn"
              onClick={() =>
                onRequestAuth('Sign in with Google to run uninterrupted RL training on the backend VM', () => onSend(proposal.prompt))
              }
            >
              <Icon name="user" size={13} /> Sign in with Google &amp; Resume RL Task
            </button>
          </div>
        )}

        {proposal && rlActions.length > 0 && (
          <div className="agent-rl-card" data-testid="agent-rl-card">
            <div className="agent-rl-head"><Icon name="flask" size={13} /> RL Studio job proposal</div>
            {rlActions.map((a, i) => {
              const actionLabel =
                a.type === 'submit_rl_job'
                  ? 'Launch RL job'
                  : a.type === 'stop_rl_job'
                    ? 'Stop RL job'
                    : a.type === 'load_onnx_policy'
                      ? 'Load policy'
                      : a.type;
              const actionIcon = a.type === 'submit_rl_job' ? 'play' : a.type === 'stop_rl_job' ? 'stop' : 'download';
              return (
                <div key={i} className="agent-rl-body">
                  <div className="agent-rl-action-row">
                    <span className="pill is-ok">{a.type}</span>
                    {onRunClientActions && (
                      <button
                        type="button"
                        className="btn btn-outline agent-mini-btn"
                        disabled={readOnly || !!busy || agentBusy}
                        onClick={() => onRunClientActions([a])}
                        data-testid={`agent-rl-action-${a.type}`}
                      >
                        <Icon name={actionIcon} size={12} /> {actionLabel}
                      </button>
                    )}
                  </div>
                  {a.params && (
                    <dl className="agent-rl-kv">
                      {Object.entries(a.params).slice(0, 6).map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd className="mono">{String(v).slice(0, 80)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {showProposalCard && (
          <div className="proposal-card agent-proposal-card" data-testid="agent-proposal-card">
            <div className="proposal-card-head">
              <b>Staged proposal</b>
              <div className="agent-proposal-pills">
                {proposalActiveBy && (
                  <span className="agent-mp-badge" data-testid="agent-mp-badge">{proposalActiveBy}</span>
                )}
                <span className={`pill ${proposal!.verifiers.pass ? 'is-ok' : 'is-bad'}`}>
                  {proposal!.verifiers.pass ? 'verified' : `${proposal!.verifiers.errors.length} unresolved`}
                </span>
              </div>
            </div>
            {proposal!.summary && <p className="proposal-summary">{stripMd(proposal!.summary)}</p>}
            <button
              type="button"
              className="agent-collapse-row"
              onClick={() => setProposalDetailsOpen((v) => !v)}
              aria-expanded={proposalDetailsOpen}
            >
              <span>{proposalChangeSummary(proposal!)}</span>
              <Icon name={proposalDetailsOpen ? 'chevronDown' : 'chevronRight'} size={11} />
            </button>
            {proposalDetailsOpen && (
              <div className="agent-proposal-details">
                <div className="agent-proposal-groups">
                  <div className={`agent-change-group ${proposal!.diff.design.added.length || proposal!.diff.design.removed.length || proposal!.diff.design.moved.length || proposal!.diff.design.cadChanged ? 'has-change' : ''}`}>
                    <span className="mode-dot design" /> <b>DESIGN</b>
                    <em>
                      {proposal!.diff.counts.partsAdded ? `+${proposal!.diff.counts.partsAdded} parts ` : ''}
                      {proposal!.diff.counts.partsMoved ? `~${proposal!.diff.counts.partsMoved} moved ` : ''}
                      {proposal!.diff.design.cadChanged ? '+CAD ' : ''}
                      {!proposal!.diff.design.added.length && !proposal!.diff.design.removed.length && !proposal!.diff.design.moved.length && !proposal!.diff.design.cadChanged ? 'no change' : ''}
                    </em>
                  </div>
                  <div className={`agent-change-group ${proposal!.diff.wire.added.length || proposal!.diff.wire.removed.length || proposal!.diff.wire.changed.length ? 'has-change' : ''}`}>
                    <span className="mode-dot wire" /> <b>WIRE</b>
                    <em>
                      {proposal!.diff.counts.netsAdded ? `+${proposal!.diff.counts.netsAdded} nets ` : ''}
                      {proposal!.diff.counts.netsChanged ? `~${proposal!.diff.counts.netsChanged} nets ` : ''}
                      {proposal!.diff.counts.netsRemoved ? `-${proposal!.diff.counts.netsRemoved} nets ` : ''}
                      {!proposal!.diff.wire.added.length && !proposal!.diff.wire.removed.length && !proposal!.diff.wire.changed.length ? 'no change' : ''}
                    </em>
                  </div>
                  <div className={`agent-change-group ${proposal!.diff.code.files.length ? 'has-change' : ''}`}>
                    <span className="mode-dot code" /> <b>CODE</b>
                    <em>
                      {proposal!.diff.code.files.length ? `${proposal!.diff.code.files.length} file(s) +${proposal!.diff.counts.linesAdded} −${proposal!.diff.counts.linesRemoved}` : 'no change'}
                    </em>
                  </div>
                  <div className={`agent-change-group ${proposal!.diff.sim.changed ? 'has-change' : ''}`}>
                    <span className="mode-dot sim" /> <b>SIM</b>
                    <em>{proposal!.diff.sim.changed ? 'config changed' : 'no change'}</em>
                  </div>
                </div>
                {proposal!.diff.summaryLines.length > 0 && (
                  <ul className="diff-lines">
                    {proposal!.diff.summaryLines.slice(0, 8).map((l, i) => (
                      <li key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('~') ? 'mod' : ''}>{l}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <label className="check-row">
              <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
              <span>Preview proposal in 3D</span>
            </label>
            {proposalStale && (
              <div className="fix-error" data-testid="agent-stale-proposal">
                This proposal was staged on an older project revision — re-run the task to refresh it.
              </div>
            )}
            {agentError && <div className="fix-error">{agentError}</div>}
            <div className="proposal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={onAcceptProposal}
                disabled={!!busy || agentBusy || !proposal!.verifiers.pass || !!proposalStale}
                title={proposalStale ? 'Stale proposal — re-run the task before applying' : !proposal!.verifiers.pass ? 'Resolve verifier errors before applying' : ''}
              >
                Accept &amp; Apply
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setDiffOpen(true)}>
                Inspect Full Diff
              </button>
              <button type="button" className="btn btn-ghost" onClick={onRejectProposal} disabled={!!busy || agentBusy}>
                Reject
              </button>
            </div>
          </div>
        )}

        {proposal && autoApplied && (
          <div className="proposal-card agent-proposal-card is-applied" data-testid="agent-applied-card">
            <div className="proposal-card-head">
              <b><Icon name="check" size={12} /> Auto-Pilot applied</b>
              <span className="pill is-ok">verifiers passed</span>
            </div>
            <p className="proposal-summary">{stripMd(proposal.summary)}</p>
            <div className="agent-applied-meta">{proposalChangeSummary(proposal)}</div>
            <div className="proposal-actions">
              <button type="button" className="btn btn-outline" onClick={onUndoRun}>
                <Icon name="undo" size={12} /> Undo Run
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setDiffOpen(true)}>
                Inspect Full Diff
              </button>
            </div>
          </div>
        )}

        {proposal && (proposal.diff.hasChanges || proposal.toolCalls.length > 0) && (
          <div className="agent-run-footer" data-testid="agent-run-footer">
            <button
              type="button"
              className="agent-run-footer-btn mono"
              onClick={() => setRunFooterOpen((v) => !v)}
              aria-expanded={runFooterOpen}
            >
              <span>
                {proposal.turns} turns · {proposal.toolCalls.length} tools
              </span>
              <Icon name={runFooterOpen ? 'chevronDown' : 'chevronRight'} size={10} />
            </button>
            {runFooterOpen && (
              <div className="agent-run-footer-detail mono">
                {proposal.usage.totalTokens.toLocaleString()} tok · ${proposal.usage.costUsd.toFixed(4)} ·{' '}
                <span title={proposal.model}>{String(proposal.model).split('/').pop()}</span>
                {agentLog && (
                  <div className="agent-run-log" data-testid="agent-run-log" title={agentLog}>
                    {agentLog}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {!proposal && agentLog && (
          <div className="agent-run-footer agent-run-log mono" data-testid="agent-run-log" title={agentLog}>
            {agentLog}
          </div>
        )}
      </div>

      <div
        className="agent-composer-outer"
        onDragOver={(e) => {
          if (!onAddAttachments || readOnly || !isFileDrag(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!dragOver) setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragOver(false);
        }}
        onDrop={(e) => {
          if (!onAddAttachments || readOnly) return;
          const files = filesFromDataTransfer(e.dataTransfer);
          if (files.length === 0) return;
          e.preventDefault();
          setDragOver(false);
          void attachFiles(files);
        }}
      >
        {commandsOpen && (
          <CommandsMenu items={commandItems} activeIndex={commandIdx} onHover={setCommandIdx} onSelect={applyCommand} />
        )}

        {mentionToken && suggestions.length > 0 && (
          <div className="agent-mention-pop" data-testid="agent-mention-pop">
            {suggestions.map((s, i) => (
              <button
                key={`${s.kind}-${s.value}-${i}`}
                type="button"
                className={`agent-mention-item ${i === mentionIdx ? 'is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyMention(s);
                }}
              >
                <span className={`agent-mention-kind is-${s.kind}`}>{s.kind}</span>
                <span className="mono">{s.value}</span>
                <em>{s.hint}</em>
              </button>
            ))}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          style={{ display: 'none' }}
          onChange={(e) => void handleFileInputChange(e)}
          aria-label="Attach images or files"
          data-testid="agent-attach-input"
        />

        {dragOver && (
          <div className="agent-drop-overlay" data-testid="agent-drop-overlay">
            Drop images or files to attach
          </div>
        )}

        <div className="agent-composer-card">
          {attachments.length > 0 && (
            <div className="agent-composer-attachments">
              <AttachmentChips attachments={attachments} onRemove={onRemoveAttachment} compact />
            </div>
          )}

          <textarea
            ref={inputRef}
            className="agent-composer-input"
            rows={1}
            placeholder={agentBusy ? 'Steer or queue a follow-up…' : 'Ask Breadbox Agent...'}
            value={prompt}
            onChange={(e) => onPrompt(e.target.value)}
            onPaste={(e) => {
              if (!onAddAttachments || readOnly) return;
              const files = filesFromDataTransfer(e.clipboardData);
              if (files.length === 0) return;
              e.preventDefault();
              void attachFiles(files);
            }}
            onKeyDown={(e) => {
              if (commandsOpen) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCommandIdx((i) => (i + 1) % commandItems.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCommandIdx((i) => (i - 1 + commandItems.length) % commandItems.length);
                  return;
                }
                if (e.key === 'Tab') {
                  e.preventDefault();
                  applyCommand(commandItems[commandIdx] ?? commandItems[0]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setCommandsDismissed(true);
                  return;
                }
                if (e.key === 'Enter' && !isKnownSlashCommand(prompt)) {
                  e.preventDefault();
                  applyCommand(commandItems[commandIdx] ?? commandItems[0]);
                  return;
                }
              }
              if (mentionToken && suggestions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIdx((i) => (i + 1) % suggestions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  applyMention(suggestions[mentionIdx]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onPrompt(prompt.replace(/@[\w./:-]*$/, ''));
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (isKnownSlashCommand(prompt)) onSend();
                else if (agentBusy) onSteer(prompt);
                else onSend();
              }
            }}
            disabled={readOnly}
            aria-label="Message Breadbox Agent"
          />

          <div className="agent-composer-bar">
            <div className="agent-composer-left">
              <div className="agent-pop-wrap" ref={plusWrapRef}>
                <button
                  type="button"
                  className={`agent-icon-btn is-round${openPopover === 'plus' ? ' is-active' : ''}`}
                  onClick={() => togglePopover('plus')}
                  disabled={readOnly}
                  title="Attachments, screenshot, voice & prompts"
                  aria-label="Add attachment, screenshot, voice, or prompt"
                  aria-expanded={openPopover === 'plus'}
                  data-testid="agent-plus-btn"
                >
                  {attachBusy || screenshotBusy ? <Spinner small /> : <Icon name="plus" size={14} />}
                </button>
                {openPopover === 'plus' && (
                  <div className="agent-popover agent-plus-menu" role="menu" aria-label="Composer actions" data-testid="agent-plus-menu">
                    {onAddAttachments && (
                      <button
                        type="button"
                        role="menuitem"
                        className="agent-pop-item"
                        onClick={() => {
                          closePopover();
                          fileInputRef.current?.click();
                        }}
                        disabled={readOnly || attachBusy || attachments.length >= MAX_ATTACHMENTS}
                        data-testid="agent-attach-btn"
                      >
                        <Icon name="paperclip" size={13} />
                        <span>Attach file or image</span>
                        {attachments.length > 0 && <em className="agent-pop-meta">{attachments.length}/{MAX_ATTACHMENTS}</em>}
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="agent-pop-item"
                      onClick={() => {
                        closePopover();
                        void captureViewScreenshot();
                      }}
                      disabled={readOnly || screenshotBusy}
                      data-testid="agent-screenshot-btn"
                    >
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.1l1.2-1.8h6.4L16.4 6h1.1A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" />
                        <circle cx="12" cy="12.3" r="3.4" />
                      </svg>
                      <span>Screenshot 3D view</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={`agent-pop-item${voice.listening ? ' is-accent' : ''}`}
                      onClick={() => {
                        closePopover();
                        voice.toggle();
                      }}
                      disabled={readOnly}
                      data-testid="agent-voice-btn"
                    >
                      <Icon name="mic" size={13} />
                      <span>{voice.busy ? 'Transcribing voice…' : voice.listening ? 'Stop listening' : 'Voice input'}</span>
                    </button>
                    <div className="agent-pop-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="agent-pop-item"
                      onClick={() => setPlusPromptsOpen((v) => !v)}
                      aria-expanded={plusPromptsOpen}
                    >
                      <Icon name="sparkles" size={13} />
                      <span>Quick prompts</span>
                      <Icon name={plusPromptsOpen ? 'chevronDown' : 'chevronRight'} size={11} className="agent-pop-end" />
                    </button>
                    {plusPromptsOpen && (
                      <div className="agent-pop-sub">
                        {QUICK_PROMPTS.map((q) => (
                          <button
                            key={q}
                            type="button"
                            role="menuitem"
                            className="agent-pop-item is-sub"
                            onClick={() => {
                              closePopover();
                              onSend(q);
                            }}
                          >
                            <span>{q}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {!showHeader && (
                      <>
                        <div className="agent-pop-sep" />
                        <button
                          type="button"
                          role="menuitem"
                          className="agent-pop-item"
                          onClick={() => {
                            closePopover();
                            onNewTask();
                          }}
                        >
                          <Icon name="plus" size={13} />
                          <span>New Task</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="agent-pop-item"
                          onClick={() => {
                            closePopover();
                            onNewTask();
                            onToast?.('Context cleared — starting fresh.');
                          }}
                        >
                          <Icon name="refresh" size={13} />
                          <span>Clear Context</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="agent-icon-btn agent-at-btn"
                onClick={triggerMentionButton}
                disabled={readOnly}
                title="Reference part, net, file, or fault (@)"
                aria-label="Insert @ mention"
                data-testid="agent-mention-btn"
              >
                @
              </button>

              {!showHeader && renderSettingsButton('up')}

              {(voice.listening || voice.busy) && (
                <button
                  type="button"
                  className="agent-voice-live"
                  onClick={voice.toggle}
                  title={voice.busy ? 'Transcribing voice…' : 'Listening… click to stop'}
                  aria-label="Stop voice input"
                >
                  {voice.busy ? <Spinner small /> : <span className="agent-voice-pulse" aria-hidden="true" />}
                  <span>{voice.busy ? 'Transcribing…' : 'Listening…'}</span>
                </button>
              )}
            </div>

            <div className="agent-composer-right">
              {agentBusy && (
                <button
                  type="button"
                  className="agent-stop-circle"
                  onClick={onStop}
                  title="Stop / interrupt run"
                  aria-label="Stop run"
                  data-testid="agent-stop-btn"
                >
                  <Icon name="stop" size={11} />
                </button>
              )}
              <button
                type="button"
                className={`agent-send-circle${canSend ? ' is-ready' : ''}`}
                title={agentBusy ? 'Queue steer message' : 'Send message'}
                onClick={() => (agentBusy && !isKnownSlashCommand(prompt) ? onSteer(prompt) : onSend())}
                disabled={!canSend}
                aria-label={agentBusy ? 'Queue steer message' : 'Send message'}
                data-testid="agent-send-btn"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5" />
                  <path d="M6.5 10.5L12 5l5.5 5.5" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      {diffOpen && proposal && <DiffModal diff={proposal.diff} onClose={() => setDiffOpen(false)} />}

      {skillsOpen && <SkillsLibraryModal onClose={() => setSkillsOpen(false)} onToast={onToast} />}

      {layoutEnabled && (
        <>
          <div
            className="agent-resize-handle is-right"
            data-testid="agent-resize-handle"
            data-edge="right"
            title="Drag to resize · double-click to reset"
            {...layoutCtl.resizeHandleProps('right')}
          />
          <div
            className="agent-resize-handle is-bottom"
            data-testid="agent-resize-handle"
            data-edge="bottom"
            title="Drag to resize · double-click to reset"
            {...layoutCtl.resizeHandleProps('bottom')}
          />
          <div
            className="agent-resize-handle is-corner"
            data-testid="agent-resize-handle"
            data-edge="corner"
            title="Drag to resize · double-click to reset"
            {...layoutCtl.resizeHandleProps('corner')}
          >
            <span aria-hidden="true" />
          </div>
        </>
      )}
    </div>
  );
}

export { diagnosticHeadline };
