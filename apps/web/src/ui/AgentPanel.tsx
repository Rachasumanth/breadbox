// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc, VerifyResponse } from '../types';
import type { AgentEvent, AgentMode, AgentSessionRecord, PlanStep, ProjectDiff, StagedProposal, ToolCallRecord, VerifierResult } from '../agentTypes';
import { Icon, type IconName } from './icons';
import { Spinner } from './controls';
import { diagnosticHeadline, powerSnapshot, stripMd } from './helpers';
import { MonacoDiffView } from '../ide/MonacoDiffView';

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  tone?: 'normal' | 'error' | 'ok';
}

const DIAL_OPTIONS: Array<{ value: AgentMode; label: string; icon: IconName }> = [
  { value: 'guide', label: 'Guide', icon: 'bookOpen' },
  { value: 'cobuild', label: 'Co-Build', icon: 'zap' },
  { value: 'autopilot', label: 'Auto-Pilot', icon: 'cpu' },
];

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
          {pending ? <Spinner small /> : ok ? <Icon name="check" size={11} /> : <Icon name="x" size={11} />}
        </span>
        <span className="agent-tool-name mono">{call.name}</span>
        <span className="agent-tool-summary">
          {result?.summary ?? result?.error ?? (Object.keys(call.args ?? {}).length ? JSON.stringify(call.args).slice(0, 72) : 'running…')}
        </span>
        {result && <span className="agent-tool-ms mono">{result.durationMs < 10 ? `${result.durationMs.toFixed(1)}ms` : `${Math.round(result.durationMs)}ms`}</span>}
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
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
  catalog,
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
  onCollapse,
  onToast,
  onExplain,
  onFix,
  onDeterministicFix,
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
  onCollapse?: () => void;
  onToast?: (msg: string) => void;
  onExplain?: () => void;
  onFix?: () => void;
  onDeterministicFix?: () => void;
  busy?: string | null;
  showHeader?: boolean;
  className?: string;
}) {
  const feedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [diffOpen, setDiffOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mentionIdx, setMentionIdx] = useState(0);

  const diags = (verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info');
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  const snap = powerSnapshot(verifyRes);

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

  const hasAssistantEvent = useMemo(() => events.some((e) => e.type === 'assistant' && e.content.trim().length > 0), [events]);
  const lastAssistantText = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.type === 'assistant' && ev.content.trim()) return ev.content;
    }
    return proposal?.summary ?? '';
  }, [events, proposal]);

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

  const applyMention = (item: { insert: string }) => {
    if (!mentionToken) return;
    const before = prompt.slice(0, mentionToken.start);
    const next = `${before}${item.insert} `;
    onPrompt(next);
    inputRef.current?.focus();
  };

  const startVoice = () => {
    const w = window as unknown as { webkitSpeechRecognition?: new () => any; SpeechRecognition?: new () => any };
    const SR = w.webkitSpeechRecognition ?? w.SpeechRecognition;
    if (!SR) {
      onToast?.('Voice input is not supported in this browser — type your request instead.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.onresult = (e: any) => {
        const text = e.results?.[0]?.[0]?.transcript;
        if (text) onPrompt((prompt ? prompt + ' ' : '') + text);
      };
      rec.onerror = () => onToast?.('Could not capture voice — check microphone permission.');
      rec.start();
    } catch {
      onToast?.('Voice input is unavailable in this browser.');
    }
  };

  const authGateCall = proposal?.toolCalls.find((t) => t.errorCode === 'EMAIL_VERIFIED_REQUIRED');
  const autoApplied = !!proposal?.autoApplied;
  const rlActions = proposal?.clientActions?.filter((a) => a.type.includes('rl')) ?? [];
  const activeSessionTitle = sessions.find((s) => s.id === sessionId)?.title;
  const guestAuthBlocked = !!proposal && proposal.toolCalls.some((t) => t.errorCode === 'EMAIL_VERIFIED_REQUIRED') && !proposal.diff.hasChanges && (proposal.clientActions?.length ?? 0) === 0;
  const showProposalCard =
    !!proposal &&
    !autoApplied &&
    !guestAuthBlocked &&
    proposal.mode !== 'guide' &&
    (proposal.diff.hasChanges || (proposal.clientActions?.length ?? 0) > 0 || proposal.verifiers.results.length > 0);

  return (
    <div className={`ai-panel agent-panel ${className}`} data-testid="agent-panel">
      {showHeader && (
        <div className="ai-head agent-head">
          <div className="ai-title">
            <Icon name="sparkles" size={16} />
            <span>Breadbox Agent</span>
          </div>
          <div className="agent-head-actions">
            <div className="agent-session-wrap">
              <button
                type="button"
                className="agent-session-btn"
                onClick={() => setHistoryOpen((v) => !v)}
                title="Session history"
                aria-label="Session history"
                data-testid="agent-session-btn"
              >
                <Icon name="clock" size={13} />
                <span>{activeSessionTitle ? activeSessionTitle.slice(0, 16) : 'New Task'}</span>
                <Icon name="chevronDown" size={11} />
              </button>
              {historyOpen && (
                <>
                  <div className="menu-backdrop" onClick={() => setHistoryOpen(false)} />
                  <div className="agent-session-menu" role="menu" data-testid="agent-session-menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHistoryOpen(false);
                        onNewTask();
                      }}
                    >
                      <Icon name="plus" size={13} /> New Task
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHistoryOpen(false);
                        onNewTask();
                        onToast?.('Context cleared — starting fresh.');
                      }}
                    >
                      <Icon name="refresh" size={13} /> Clear Context
                    </button>
                    <div className="menu-sep" />
                    {sessions.length === 0 && <div className="agent-session-empty">No past sessions yet</div>}
                    {sessions.slice(0, 12).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        role="menuitem"
                        className={s.id === sessionId ? 'is-active' : ''}
                        onClick={() => {
                          setHistoryOpen(false);
                          onResumeSession(s.id);
                        }}
                      >
                        <Icon name={s.mode === 'guide' ? 'bookOpen' : s.mode === 'autopilot' ? 'cpu' : 'zap'} size={13} />
                        <span className="agent-session-item-text">
                          <b>{s.title}</b>
                          <em className="mono">{s.mode} · {new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</em>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {onCollapse && (
              <button type="button" className="mini-icon" onClick={onCollapse} title="Close panel" aria-label="Close panel">
                <Icon name="x" size={15} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="ai-dial-wrap">
        <div className="ai-dial" role="tablist" aria-label="Automation dial">
          {DIAL_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="tab"
              aria-selected={dial === o.value}
              className={`ai-dial-btn ${dial === o.value ? 'is-active' : ''}`}
              onClick={() => onDial(o.value)}
              title={o.value === 'guide' ? 'Read-only: inspects and explains without mutating' : o.value === 'cobuild' ? 'Stages a verified proposal you approve' : 'Runs end-to-end and auto-applies only after all verifiers pass'}
            >
              <Icon name={o.icon} size={14} />
              <span>{o.label}</span>
            </button>
          ))}
        </div>
        <div className="ai-mode-line agent-mode-line">
          <span className="ai-ready-dot" /> {dial === 'guide' ? 'Guide · read-only' : dial === 'cobuild' ? 'Co-Build · staged proposal' : 'Auto-Pilot · auto-apply'}
          <select
            className="agent-provider-select"
            aria-label="Agent engine"
            value={provider}
            onChange={(e) => onProvider(e.target.value)}
            title="Model provider / deterministic offline simulator"
          >
            <option value="auto">Auto (Fireworks)</option>
            <option value="fireworks">Fireworks only</option>
            <option value="local">Local deterministic</option>
          </select>
        </div>
        <div className="agent-skill-row" data-testid="agent-skill-row">
          {liveSkills.length === 0 ? (
            <span className="agent-skill-pill is-idle"><Icon name="sparkles" size={11} /> Auto skill routing</span>
          ) : (
            liveSkills.map((s) => (
              <span key={s} className="agent-skill-pill" data-testid="agent-skill-pill">
                <Icon name="sparkles" size={11} /> Skill: {skillName(s)}
              </span>
            ))
          )}
          {proposalActiveBy && proposal && <span className="agent-mp-badge" data-testid="agent-mp-badge">AI Proposal Active ({proposalActiveBy})</span>}
          {agentBusy && <span className="agent-live-badge"><Spinner small /> streaming</span>}
        </div>
      </div>

      {livePlan.length > 0 && (
        <div className="agent-plan-card" data-testid="agent-plan-card">
          <div className="agent-plan-head">
            <b><Icon name="checkSquare" size={13} /> Plan</b>
            <span className="mono muted">{livePlan.filter((s) => s.status === 'done').length}/{livePlan.length}</span>
          </div>
          <ol className="agent-plan-list">
            {livePlan.map((s) => (
              <li key={s.id} className={`is-${s.status}`}>
                <span className="agent-plan-glyph">{statusGlyph(s.status)}</span>
                <span>{s.title}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="ai-feed agent-feed" ref={feedRef}>
        {errors.length > 0 && (
          <div className="defect-card">
            <div className="defect-title">
              <Icon name="warning" size={15} />
              CRITICAL DEFECT: {errors[0].title}
            </div>
            <div className="defect-body">
              {errors[0].code === 'PWR_REGULATOR_OVERLOAD'
                ? `Motors draw ${(snap.railCurrentMa / 1000).toFixed(2)} A from the ${snap.railVoltageV.toFixed(1)} V logic rail (limit ${(snap.railMaxMa / 1000).toFixed(2)} A). Expect brownout resets.`
                : errors[0].message}
            </div>
            {!readOnly && onFix && (
              <div className="agent-defect-actions">
                <button type="button" className="btn btn-primary agent-mini-btn" onClick={onFix} disabled={agentBusy}>
                  <Icon name="zap" size={13} /> Auto-Fix via AI
                </button>
                {onExplain && (
                  <button type="button" className="btn btn-outline agent-mini-btn" onClick={onExplain}>
                    Explain Physics
                  </button>
                )}
                {onDeterministicFix && (
                  <button type="button" className="btn btn-ghost agent-mini-btn" onClick={onDeterministicFix}>
                    Deterministic repair
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {errors.length === 0 && warnings.length > 0 && (
          <div className="defect-card is-warn">
            <div className="defect-title">
              <Icon name="warning" size={15} />
              WARNING: {warnings[0].title}
            </div>
            <div className="defect-body">{warnings[0].message}</div>
          </div>
        )}
        {errors.length === 0 && warnings.length === 0 && events.length === 0 && !proposal && (
          <div className="ok-card">
            <span className="ok-card-icon"><Icon name="shieldCheck" size={16} /></span>
            <div>
              <b>All deterministic systems verified</b>
              <div>0 faults · 0 warnings — ready to inspect, simulate and build with the agent.</div>
            </div>
          </div>
        )}

        {events.map((ev, idx) => {
          if (ev.type === 'user') {
            return (
              <div key={`u-${idx}`} className="chat-user">
                <div className="chat-user-meta">You</div>
                <div className="chat-user-bubble">{ev.content}</div>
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
                <div className="agent-avatar"><Icon name="logo" size={16} /></div>
                <div className="agent-msg-body">
                  <div className="agent-name">Breadbox Agent</div>
                  <p>{stripMd(ev.content)}</p>
                </div>
              </div>
            );
          }
          if (ev.type === 'reasoning') {
            return (
              <div key={`rs-${idx}`} className="agent-reasoning">
                <Icon name="lightbulb" size={12} /> {ev.content.slice(0, 280)}
              </div>
            );
          }
          if (ev.type === 'guard') {
            return (
              <div key={`gd-${idx}`} className={`agent-guard is-${ev.kind}`} data-testid="agent-guard">
                <Icon name="warning" size={13} /> <span>{ev.message}</span>
              </div>
            );
          }
          if (ev.type === 'compacted') {
            return (
              <div key={`cp-${idx}`} className="agent-compacted">
                <Icon name="layers" size={12} /> Context compacted into working memory.
              </div>
            );
          }
          if (ev.type === 'error') {
            return (
              <div key={`er-${idx}`} className="agent-guard is-budget">
                <Icon name="warning" size={13} /> <span>{ev.message}</span>
              </div>
            );
          }
          return null;
        })}

        {agentBusy && !lastAssistantText && events.length <= 2 && (
          <div className="agent-thinking"><Spinner small /> Agent is inspecting the canonical project…</div>
        )}

        {!hasAssistantEvent && Object.keys(expandedTools).length === 0 && !agentBusy && lastAssistantText && !proposal && (
          <div className="agent-msg">
            <div className="agent-avatar"><Icon name="logo" size={16} /></div>
            <div className="agent-msg-body">
              <div className="agent-name">Breadbox Agent</div>
              <p>{stripMd(lastAssistantText)}</p>
            </div>
          </div>
        )}

        {proposal && liveVerifiers.size > 0 && (
          <div className="agent-verifier-row" data-testid="agent-verifier-row">
            {[...liveVerifiers.values()].map((v) => (
              <span key={v.id} className={`agent-verifier-badge ${v.pass ? 'is-pass' : 'is-fail'} ${v.skipped ? 'is-skipped' : ''}`} title={v.summary} data-testid={`verifier-${v.id}`}>
                {v.pass ? <Icon name="check" size={11} /> : <Icon name="x" size={11} />}
                {VERIFIER_LABELS[v.id] ?? v.id.toUpperCase()} {v.skipped ? 'SKIP' : v.pass ? 'PASS' : 'FAIL'}
              </span>
            ))}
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
            <div className="agent-auth-gate-head"><Icon name="lock" size={14} /> Email verification required</div>
            <p>{authGateCall.error ?? 'Verify your email to launch RL training on the backend VM.'}</p>
            <button
              type="button"
              className="btn btn-primary full-btn"
              onClick={() =>
                onRequestAuth('Verify your email to run uninterrupted RL training on the backend VM', () => onSend(proposal.prompt))
              }
            >
              <Icon name="user" size={14} /> Verify Email &amp; Resume RL Task
            </button>
          </div>
        )}

        {proposal && rlActions.length > 0 && (
          <div className="agent-rl-card" data-testid="agent-rl-card">
            <div className="agent-rl-head"><Icon name="flask" size={14} /> RL Studio job proposal</div>
            {rlActions.map((a, i) => (
              <div key={i} className="agent-rl-body">
                <span className="pill is-ok">{a.type}</span>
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
            ))}
            <div className="muted small">Backend VM PPO job · Email verified · reward weights staged by RL Trainer skill.</div>
          </div>
        )}

        {showProposalCard && (
          <div className="proposal-card agent-proposal-card" data-testid="agent-proposal-card">
            <div className="proposal-card-head">
              <b>Staged proposal</b>
              <span className={`pill ${proposal!.verifiers.pass ? 'is-ok' : 'is-bad'}`}>
                {proposal!.verifiers.pass ? 'verified' : `${proposal!.verifiers.errors.length} unresolved`}
              </span>
            </div>
            {proposal!.summary && <p className="proposal-summary">{stripMd(proposal!.summary)}</p>}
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
            <label className="check-row">
              <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
              <span>Preview proposal in 3D</span>
            </label>
            {agentError && <div className="fix-error">{agentError}</div>}
            <div className="proposal-actions">
              <button type="button" className="btn btn-primary" onClick={onAcceptProposal} disabled={!!busy || agentBusy || !proposal!.verifiers.pass} title={!proposal!.verifiers.pass ? 'Resolve verifier errors before applying' : ''}>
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
              <b><Icon name="check" size={13} /> Auto-Pilot applied</b>
              <span className="pill is-ok">verifiers passed</span>
            </div>
            <p className="proposal-summary">{stripMd(proposal.summary)}</p>
            <div className="agent-proposal-groups">
              <div className="agent-change-group has-change"><span className="mode-dot design" /> <b>DESIGN</b> <em>{proposal.diff.design.cadChanged ? '+CAD ' : ''}{proposal.diff.counts.partsAdded ? `+${proposal.diff.counts.partsAdded} parts` : ''}</em></div>
              <div className="agent-change-group has-change"><span className="mode-dot wire" /> <b>WIRE</b> <em>{proposal.diff.wire.added.length || proposal.diff.wire.changed.length ? 'updated' : 'no change'}</em></div>
              <div className="agent-change-group has-change"><span className="mode-dot code" /> <b>CODE</b> <em>{proposal.diff.code.files.length} file(s)</em></div>
              <div className="agent-change-group has-change"><span className="mode-dot sim" /> <b>SIM</b> <em>{proposal.diff.sim.changed ? 'updated' : 'verified'}</em></div>
            </div>
            <div className="proposal-actions">
              <button type="button" className="btn btn-outline" onClick={onUndoRun}>
                <Icon name="undo" size={13} /> Undo Run
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setDiffOpen(true)}>
                Inspect Full Diff
              </button>
            </div>
          </div>
        )}

        {proposal && (proposal.diff.hasChanges || proposal.toolCalls.length > 0) && (
          <div className="agent-run-footer" data-testid="agent-run-footer">
            <span className="mono">{proposal.turns} turns</span> · <span className="mono">{proposal.toolCalls.length} tools</span> ·{' '}
            <span className="mono">{proposal.usage.totalTokens.toLocaleString()} tok</span> · <span className="mono">${proposal.usage.costUsd.toFixed(4)}</span> ·{' '}
            <span className="mono" title={proposal.model}>{String(proposal.model).split('/').pop()}</span>
          </div>
        )}

        {events.length === 0 && !proposal && !agentBusy && (
          <div className="quick-prompts agent-quick-prompts">
            {QUICK_PROMPTS.map((q) => (
              <button key={q} type="button" className="quick-prompt" onClick={() => onSend(q)}>
                <Icon name={q.startsWith('Build') ? 'cpu' : q.includes('mount') ? 'mount' : q.includes('brownout') ? 'activity' : q.includes('PID') ? 'code' : 'flask'} size={12} />
                {q}
              </button>
            ))}
            <div className="agent-mention-hint">
              <Icon name="info" size={11} /> Type <b>@</b> to reference a part, net, file, fault or @selection.
            </div>
          </div>
        )}
      </div>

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

      <div className="ai-composer agent-composer">
        <input
          ref={inputRef}
          placeholder={agentBusy ? 'Steer / queue follow-up while agent runs…' : dial === 'guide' ? 'Ask the agent to inspect or explain…' : 'Ask the agent or type @ to reference hardware…'}
          value={prompt}
          onChange={(e) => onPrompt(e.target.value)}
          onKeyDown={(e) => {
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
                onPrompt(prompt.replace(/@[\w./:-]*$/, ''));
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (agentBusy) onSteer(prompt);
              else onSend();
            }
          }}
          disabled={readOnly}
          aria-label="Message Breadbox Agent"
        />
        {agentBusy ? (
          <button type="button" className="btn btn-outline agent-stop-btn" onClick={onStop} title="Stop / interrupt run" data-testid="agent-stop-btn">
            <Icon name="stop" size={12} /> Stop
          </button>
        ) : (
          <button type="button" className="mini-icon" title="Voice input" onClick={startVoice} aria-label="Voice input">
            <Icon name="mic" size={15} />
          </button>
        )}
        <button
          type="button"
          className="mini-icon composer-send"
          title={agentBusy ? 'Queue steer message' : 'Send'}
          onClick={() => (agentBusy ? onSteer(prompt) : onSend())}
          disabled={readOnly || !prompt.trim() || (!!busy && !agentBusy)}
          aria-label={agentBusy ? 'Queue steer message' : 'Send message'}
          data-testid="agent-send-btn"
        >
          {agentBusy ? <Icon name="arrowRight" size={15} /> : <Icon name="sparkles" size={15} />}
        </button>
      </div>

      {diffOpen && proposal && <DiffModal diff={proposal.diff} onClose={() => setDiffOpen(false)} />}
    </div>
  );
}

export { diagnosticHeadline };
