import { useEffect, useRef } from 'react';
import type { Part, ProjectDoc, Proposal, VerifyResponse } from '../types';
import { Icon, type IconName } from './icons';
import { Spinner } from './controls';
import { diagnosticHeadline, powerSnapshot, round2, stripMd } from './helpers';

export type AgentDial = 'guide' | 'cobuild' | 'autopilot';

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  tone?: 'normal' | 'error' | 'ok';
}

const DIAL_OPTIONS: Array<{ value: AgentDial; label: string; icon: IconName }> = [
  { value: 'guide', label: 'Guide', icon: 'bookOpen' },
  { value: 'cobuild', label: 'Co-Build', icon: 'zap' },
  { value: 'autopilot', label: 'Auto-Pilot', icon: 'cpu' },
];

export function buildExplanation(verifyRes: VerifyResponse | null): string {
  const diags = verifyRes?.diagnostics ?? [];
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  const snap = powerSnapshot(verifyRes);
  if (errors.length === 0 && warnings.length === 0) {
    return 'I checked the electrical rules, power budget and mechanical clearances. Everything passes — there are no shorts, floating pins or brownout risks in this design.';
  }
  const parts: string[] = [];
  if (errors.some((e) => e.code === 'PWR_REGULATOR_OVERLOAD')) {
    const ratio = Math.round(snap.pct);
    parts.push(
      `I detected a 5V rail overload. Under motor stall the logic rail is asked to deliver ${(snap.railCurrentMa / 1000).toFixed(2)} A, but the board regulator can only supply ${(snap.railMaxMa / 1000).toFixed(2)} A — a ${ratio}% overload. Because the DC motors are powered through the motor driver from the board's 5V pin, the rail collapses whenever both motors start and the microcontroller browns out (resets in a loop).`,
    );
  }
  for (const e of errors) {
    if (e.code === 'PWR_REGULATOR_OVERLOAD') continue;
    parts.push(`${e.title}: ${e.message}`);
  }
  if (warnings.some((w) => w.code === 'PWR_MOTOR_STALL_SAG')) {
    const sag = warnings.find((w) => w.code === 'PWR_MOTOR_STALL_SAG')!;
    const m = /see ([\d.]+) V/.exec(sag.message);
    parts.push(`The motors also only see ${m?.[1] ?? '2.5'} V while stalled (nominal 6 V), so torque will be weak even after the logic rail is fixed.`);
  }
  for (const w of warnings) {
    if (w.code === 'PWR_MOTOR_STALL_SAG') continue;
    parts.push(`${w.title}: ${w.message}`);
  }
  if (parts.length === 0) {
    parts.push(...diags.filter((d) => d.severity !== 'info').slice(0, 3).map((d) => `${d.title}: ${d.message}`));
  }
  return parts.join(' ');
}

export function fixStepsFor(verifyRes: VerifyResponse | null): string[] {
  const diags = verifyRes?.diagnostics ?? [];
  const steps: string[] = [];
  if (diags.some((d) => d.code === 'PWR_REGULATOR_OVERLOAD')) {
    steps.push('Move L298N motor power (12V) off the Arduino 5V pin and onto the 7.4V 2S 18650 battery pack.');
    steps.push('Keep the Arduino 5V rail for the ultrasonic sensor, servo and driver logic only.');
    steps.push('Wire a common ground: battery −, Arduino GND and L298N GND.');
    steps.push('Re-run Simulate to confirm the rail stays above 4.75 V; for full torque swap the L298N for a TB6612FNG (0.35 V drop).');
  }
  if (diags_has(diags, 'PWR_BATTERY_DISCHARGE_RATE') || diags_has(diags, 'PWR_VIN_SAG')) {
    steps.push('Replace the 9V PP3 battery with a 2S 18650 Li-ion pack that can deliver the motor stall current.');
  }
  if (diags_has(diags, 'PWR_MOTOR_STALL_SAG') && !diags_has(diags, 'PWR_REGULATOR_OVERLOAD')) {
    steps.push('Swap the L298N for a TB6612FNG MOSFET driver (0.35 V drop instead of ~2 V) for full motor torque.');
  }
  if (steps.length === 0) {
    const first = diags.find((d) => d.fix) ?? diags.find((d) => d.severity !== 'info');
    if (first) steps.push(first.fix?.label ?? `Resolve ${first.code}: ${first.message}`);
  }
  return steps;
}

function diags_has(diags: VerifyResponse['diagnostics'], code: string): boolean {
  return diags.some((d) => d.code === code);
}

export function fixTitleFor(verifyRes: VerifyResponse | null): string {
  const diags = verifyRes?.diagnostics ?? [];
  if (diags.some((d) => d.code === 'PWR_REGULATOR_OVERLOAD')) return 'Power the motors from the 18650 pack + common ground';
  if (diags.some((d) => d.code === 'PWR_BATTERY_DISCHARGE_RATE' || d.code === 'PWR_VIN_SAG')) return 'Replace the 9V PP3 with a 2S 18650 feed';
  if (diags.some((d) => d.code === 'PWR_MOTOR_STALL_SAG')) return 'Swap the L298N for a TB6612FNG-class MOSFET driver';
  return 'Resolve the remaining diagnostics';
}

export function AIPanel({
  doc: _doc,
  catalog: _catalog,
  verifyRes,
  proposal,
  agentLog,
  busy,
  agentBusy,
  agentError,
  readOnly,
  dial,
  onDial,
  messages,
  prompt,
  onPrompt,
  onSend,
  onExplain,
  onFix,
  onDeterministicFix,
  onAcceptProposal,
  onRejectProposal,
  previewProposal,
  onPreviewProposal,
  onCollapse,
  onQuick,
  onToast,
  showHeader = true,
  className = '',
}: {
  doc: ProjectDoc;
  catalog: Part[];
  verifyRes: VerifyResponse | null;
  proposal: Proposal | null;
  agentLog: string | null;
  busy: string | null;
  agentBusy: boolean;
  agentError: string | null;
  readOnly: boolean;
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
  onCollapse?: () => void;
  onQuick?: (text: string) => void;
  onToast?: (msg: string) => void;
  showHeader?: boolean;
  className?: string;
}) {
  const feedRef = useRef<HTMLDivElement>(null);
  const diags = (verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info');
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  const hasFaults = diags.length > 0;
  const explanation = buildExplanation(verifyRes);
  const steps = fixStepsFor(verifyRes);
  const snap = powerSnapshot(verifyRes);
  const fixBusy = agentBusy || busy === 'AI agent is working…' || busy === 'Applying proposal…';

  const prevLenRef = useRef(0);
  useEffect(() => {
    const grew = messages.length > prevLenRef.current;
    prevLenRef.current = messages.length;
    if (!grew && !agentBusy && !proposal) return; // stay at the top on first render
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, proposal, agentBusy]);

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

  return (
    <div className={`ai-panel ${className}`}>
      {showHeader && (
        <div className="ai-head">
          <div className="ai-title">
            <Icon name="sparkles" size={16} />
            <span>AI Agent Co-Pilot</span>
          </div>
          {onCollapse && (
            <button type="button" className="mini-icon" onClick={onCollapse} title="Close panel" aria-label="Close panel">
              <Icon name="x" size={15} />
            </button>
          )}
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
              title={o.value === 'guide' ? 'Explains what is happening and why' : o.value === 'cobuild' ? 'Suggests fixes you approve before applying' : 'Runs multi-step changes autonomously in a staged copy'}
            >
              <Icon name={o.icon} size={14} />
              <span>{o.label}</span>
            </button>
          ))}
        </div>
        <div className="ai-mode-line">
          <span className="ai-ready-dot" /> {dial === 'guide' ? 'Guide mode · explains as you build' : dial === 'cobuild' ? 'Co-Build mode active' : 'Auto-Pilot · staged proposals, your approval'}
        </div>
      </div>

      <div className="ai-feed" ref={feedRef}>
        {errors.length > 0 && (
          <div className="defect-card">
            <div className="defect-title">
              <Icon name="warning" size={15} />
              CRITICAL DEFECT: {errors[0].title}
            </div>
            <div className="defect-body">
              {errors[0].code === 'PWR_REGULATOR_OVERLOAD'
                ? `Motors are drawing ${(snap.railCurrentMa / 1000).toFixed(2)} A from the ${snap.railVoltageV.toFixed(1)} V logic rail (limit ${(snap.railMaxMa / 1000).toFixed(2)} A). This will brown out the board or cause continuous resets.`
                : errors[0].message}
            </div>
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
        {!hasFaults && (
          <div className="ok-card">
            <span className="ok-card-icon"><Icon name="shieldCheck" size={16} /></span>
            <div>
              <b>All systems verified</b>
              <div>0 faults · 0 warnings — this design is ready to simulate and build.</div>
            </div>
          </div>
        )}

        <div className="agent-msg">
          <div className="agent-avatar">
            <Icon name="logo" size={16} />
          </div>
          <div className="agent-msg-body">
            <div className="agent-name">AI Agent</div>
            <p>{explanation}</p>
          </div>
        </div>

        {hasFaults && (
          <div className="fix-card">
            <div className="fix-card-head">
              <Icon name="sparkles" size={15} />
              <span>Auto-Fix Suggestion:</span>
            </div>
            <div className="fix-card-title">{fixTitleFor(verifyRes)}</div>
            <ol className="fix-steps">
              {steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
            {agentError && <div className="fix-error">{agentError}</div>}
            {readOnly ? (
              <div className="fix-readonly">Read-only share link — duplicate the project to apply AI fixes.</div>
            ) : (
              <>
                <button type="button" className="btn btn-primary full-btn fix-cta" onClick={onFix} disabled={fixBusy}>
                  {fixBusy ? <Spinner small /> : <Icon name="zap" size={15} />}
                  {fixBusy ? 'AI is planning the fix…' : proposal ? 'Preview Updated Fix' : 'Auto-Fix via AI'}
                </button>
                <button type="button" className="btn btn-outline full-btn" onClick={onExplain}>
                  Explain Physics
                </button>
                {agentError && (
                  <button type="button" className="btn btn-ghost full-btn" onClick={onDeterministicFix}>
                    Apply deterministic repair (no AI)
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="chat-user">
              <div className="chat-user-meta">Student</div>
              <div className="chat-user-bubble">{m.text}</div>
            </div>
          ) : (
            <div key={m.id} className={`agent-msg ${m.tone === 'error' ? 'is-error' : ''}`}>
              <div className="agent-avatar">
                <Icon name="logo" size={16} />
              </div>
              <div className="agent-msg-body">
                <div className="agent-name">AI Agent</div>
                <p>{m.text}</p>
              </div>
            </div>
          ),
        )}

        {proposal && (
          <div className="proposal-card">
            <div className="proposal-card-head">
              <b>Staged proposal</b>
              <span className={`pill ${proposal.verifier.errors === 0 ? 'is-ok' : 'is-bad'}`}>
                {proposal.verifier.errors} errors · {proposal.verifier.warnings} warnings
              </span>
            </div>
            {proposal.summary && <p className="proposal-summary">{stripMd(proposal.summary)}</p>}
            <div className="proposal-section-title">Changes</div>
            <ul className="diff-lines">
              {proposal.diff.summaryLines.slice(0, 14).map((l, i) => (
                <li key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('~') ? 'mod' : ''}>
                  {l}
                </li>
              ))}
            </ul>
            {proposal.verifier.diagnostics.filter((d) => d.severity !== 'info').length > 0 && (
              <>
                <div className="proposal-section-title">Verifier diagnostics</div>
                {proposal.verifier.diagnostics
                  .filter((d) => d.severity !== 'info')
                  .slice(0, 5)
                  .map((d, i) => (
                    <div key={i} className={`mini-diag ${d.severity}`}>
                      <span className="mono">{d.code}</span> {d.message}
                    </div>
                  ))}
              </>
            )}
            <label className="check-row">
              <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
              <span>Preview proposal in 3D</span>
            </label>
            {agentLog && <div className="agent-log">{agentLog}</div>}
            <div className="proposal-actions">
              <button type="button" className="btn btn-primary" onClick={onAcceptProposal} disabled={!!busy}>
                {busy === 'Applying proposal…' ? 'Applying…' : 'Accept & Apply'}
              </button>
              <button type="button" className="btn btn-outline" onClick={onRejectProposal} disabled={!!busy}>
                Reject
              </button>
            </div>
          </div>
        )}

        {!hasFaults && messages.length === 0 && !proposal && (
          <div className="quick-prompts">
            {['How does Breadbox verify my robot?', 'Add a status LED on D13', 'Optimize my power budget'].map((q) => (
              <button key={q} type="button" className="quick-prompt" onClick={() => (onQuick ? onQuick(q) : onSend(q))}>
                <Icon name="sparkles" size={12} />
                {q}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="ai-composer">
        <input
          placeholder="Ask AI or type command…"
          value={prompt}
          onChange={(e) => onPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          disabled={readOnly}
          aria-label="Message AI co-pilot"
        />
        <button type="button" className="mini-icon" title="Voice input" onClick={startVoice} aria-label="Voice input">
          <Icon name="mic" size={15} />
        </button>
        <button type="button" className="mini-icon composer-send" title="Send" onClick={() => onSend()} disabled={readOnly || !prompt.trim() || fixBusy} aria-label="Send message">
          <Icon name="sparkles" size={15} />
        </button>
      </div>
    </div>
  );
}

// Re-export a tiny helper for tests / other panels
export { round2 };
export { diagnosticHeadline };
