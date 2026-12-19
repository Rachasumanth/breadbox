// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from 'react';
import type { AgentMode } from '../../agentTypes';
import { Icon, type IconName } from '../icons';

const DIAL_OPTIONS: Array<{ value: AgentMode; label: string; icon: IconName; title: string }> = [
  { value: 'guide', label: 'Guide', icon: 'bookOpen', title: 'Read-only: inspects and explains without mutating' },
  { value: 'cobuild', label: 'Co-Build', icon: 'zap', title: 'Stages a verified proposal for you to approve' },
  { value: 'autopilot', label: 'Auto-Pilot', icon: 'cpu', title: 'Runs end-to-end and auto-applies only after all verifiers pass' },
];

export function AgentSettingsPopover({
  placement = 'down',
  dial,
  onDial,
  provider,
  onProvider,
  modelTier,
  skills,
  skillName,
  onOpenSkills,
  goal,
  onClearGoal,
  errorCount,
  warningCount,
  firstErrorTitle,
  firstErrorDetail,
  firstWarningTitle,
  firstWarningMessage,
  agentError,
  readOnly,
  agentBusy,
  onFix,
  onExplain,
  onDeterministicFix,
  layoutEnabled,
  isCustomLayout,
  onResetLayout,
  onClose,
}: {
  placement?: 'down' | 'up';
  dial: AgentMode;
  onDial: (d: AgentMode) => void;
  provider: string;
  onProvider: (p: string) => void;
  modelTier?: string;
  skills: string[];
  skillName: (id: string) => string;
  onOpenSkills: () => void;
  goal?: string | null;
  onClearGoal?: () => void;
  errorCount: number;
  warningCount: number;
  firstErrorTitle?: string;
  firstErrorDetail?: string;
  firstWarningTitle?: string;
  firstWarningMessage?: string;
  agentError: string | null;
  readOnly: boolean;
  agentBusy: boolean;
  onFix?: () => void;
  onExplain?: () => void;
  onDeterministicFix?: () => void;
  layoutEnabled: boolean;
  isCustomLayout: boolean;
  onResetLayout: () => void;
  onClose: () => void;
}) {
  const engineSelectId = useId();
  const modeDetail =
    dial === 'guide'
      ? 'Guide mode is read-only — inspects and explains without mutating.'
      : dial === 'cobuild'
        ? 'Co-Build stages a verified proposal before applying.'
        : 'Auto-Pilot auto-applies only after all verifiers pass.';

  return (
    <div
      className={`agent-popover agent-settings-pop ${placement === 'up' ? 'is-up' : 'is-down'}`}
      role="dialog"
      aria-label="Agent options"
      data-testid="agent-settings-pop"
    >
      <div className="agent-pop-title">
        <Icon name="sliders" size={12} /> Options
      </div>

      <div className="agent-opt-section">
        <div className="agent-opt-label">Mode</div>
        <div className="agent-opt-dial" role="tablist" aria-label="Automation mode">
          {DIAL_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="tab"
              aria-selected={dial === o.value}
              className={`agent-opt-dial-btn${dial === o.value ? ' is-active' : ''}`}
              onClick={() => onDial(o.value)}
              title={o.title}
            >
              <Icon name={o.icon} size={12} />
              <span>{o.label}</span>
            </button>
          ))}
        </div>
        <div className="agent-settings-note">{modeDetail}</div>
      </div>

      <div className="agent-opt-section">
        <div className="agent-opt-row">
          <label className="agent-opt-label" htmlFor={engineSelectId}>
            Engine
          </label>
          {modelTier && (
            <span className="agent-opt-chip mono" data-testid="agent-model-tier" title="Model tier (/model fast | /model reasoning)">
              {modelTier}
            </span>
          )}
        </div>
        <select
          id={engineSelectId}
          className="agent-provider-select"
          aria-label="Agent engine"
          value={provider}
          onChange={(e) => onProvider(e.target.value)}
          title="Model provider / deterministic offline simulator"
        >
          <option value="auto">Auto (Fireworks → Arena)</option>
          <option value="fireworks">Fireworks only</option>
          <option value="arena">Arena AI only</option>
          <option value="local">Local deterministic</option>
        </select>
      </div>

      <div className="agent-opt-section">
        <div className="agent-opt-row">
          <span className="agent-opt-label">Skills</span>
          <button
            type="button"
            className="agent-opt-link"
            data-testid="agent-skills-btn"
            onClick={() => {
              onClose();
              onOpenSkills();
            }}
          >
            <Icon name="package" size={11} /> Manage Skills
          </button>
        </div>
        <div className="agent-skill-row" data-testid="agent-skill-row">
          {skills.length === 0 ? (
            <span className="agent-skill-pill is-idle">
              <Icon name="sparkles" size={10} /> Auto skill routing
            </span>
          ) : (
            skills.map((s) => (
              <span key={s} className="agent-skill-pill" data-testid="agent-skill-pill">
                <Icon name="sparkles" size={10} /> {skillName(s)}
              </span>
            ))
          )}
        </div>
      </div>

      {goal && (
        <div className="agent-opt-section">
          <div className="agent-opt-label">Persistent goal</div>
          <div className="agent-goal-row" data-testid="agent-goal-chip" title={goal}>
            <Icon name="crosshair" size={11} />
            <span>{goal}</span>
            {onClearGoal && (
              <button
                type="button"
                className="agent-icon-btn is-xs"
                onClick={onClearGoal}
                aria-label="Clear persistent goal"
                data-testid="agent-goal-clear"
                title="Clear persistent goal"
              >
                <Icon name="x" size={11} />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="agent-opt-section agent-opt-health">
        {errorCount > 0 ? (
          <>
            <div className="agent-health-line is-error">
              <Icon name="warning" size={12} />
              <b>
                {errorCount} defect{errorCount === 1 ? '' : 's'}
                {firstErrorTitle ? ` · ${firstErrorTitle}` : ''}
              </b>
            </div>
            {firstErrorDetail && <div className="agent-settings-note">{firstErrorDetail}</div>}
            {!readOnly && onFix && (
              <div className="agent-defect-actions">
                <button
                  type="button"
                  className="btn btn-primary agent-mini-btn"
                  onClick={() => {
                    onClose();
                    onFix();
                  }}
                  disabled={agentBusy}
                >
                  <Icon name="zap" size={12} /> Auto-Fix
                </button>
                {onExplain && (
                  <button
                    type="button"
                    className="btn btn-outline agent-mini-btn"
                    onClick={() => {
                      onClose();
                      onExplain();
                    }}
                  >
                    Explain
                  </button>
                )}
                {onDeterministicFix && (
                  <button
                    type="button"
                    className="btn btn-ghost agent-mini-btn"
                    onClick={() => {
                      onClose();
                      onDeterministicFix();
                    }}
                  >
                    Repair
                  </button>
                )}
              </div>
            )}
          </>
        ) : warningCount > 0 ? (
          <>
            <div className="agent-health-line is-warn">
              <Icon name="warning" size={12} />
              <b>
                {warningCount} warning{warningCount === 1 ? '' : 's'}
                {firstWarningTitle ? ` · ${firstWarningTitle}` : ''}
              </b>
            </div>
            {firstWarningMessage && <div className="agent-settings-note">{firstWarningMessage}</div>}
          </>
        ) : (
          <div className="agent-health-line is-ok">
            <Icon name="shieldCheck" size={12} />
            <span>All deterministic systems verified</span>
          </div>
        )}
        {agentError && <div className="agent-health-note is-error">{agentError}</div>}
      </div>

      {layoutEnabled && (
        <div className="agent-settings-layout">
          <div className="agent-settings-note">Drag header to move · drag edges to resize · double-click to reset.</div>
          <button
            type="button"
            className="btn btn-outline agent-mini-btn"
            onClick={() => {
              onResetLayout();
              onClose();
            }}
            disabled={!isCustomLayout}
            data-testid="agent-reset-layout"
          >
            <Icon name="reset" size={12} /> Reset panel size &amp; position
          </button>
        </div>
      )}
    </div>
  );
}
