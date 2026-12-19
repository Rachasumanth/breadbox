// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentSessionRecord } from '../../agentTypes';
import { Icon } from '../icons';

export function AgentHistoryPopover({
  sessions,
  sessionId,
  onNewTask,
  onClearContext,
  onResumeSession,
  onClose,
}: {
  sessions: AgentSessionRecord[];
  sessionId: string | null;
  onNewTask: () => void;
  onClearContext: () => void;
  onResumeSession: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="agent-popover agent-session-menu" role="menu" aria-label="Tasks and session history" data-testid="agent-session-menu">
      <div className="agent-pop-title">
        <Icon name="clock" size={12} /> Tasks
      </div>
      <button
        type="button"
        role="menuitem"
        className="agent-pop-item"
        title="Start a new agent session"
        onClick={() => {
          onClose();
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
        title="Clear current conversation history and reset context"
        onClick={() => {
          onClose();
          onClearContext();
        }}
      >
        <Icon name="refresh" size={13} />
        <span>Clear Context</span>
      </button>
      <div className="agent-pop-sep" />
      <div className="agent-pop-label">Recent sessions</div>
      {sessions.length === 0 ? (
        <div className="agent-session-empty">No past sessions yet</div>
      ) : (
        <div className="agent-session-list">
          {sessions.slice(0, 12).map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitem"
              className={`agent-pop-item${s.id === sessionId ? ' is-active' : ''}`}
              onClick={() => {
                onClose();
                onResumeSession(s.id);
              }}
            >
              <Icon name={s.mode === 'guide' ? 'bookOpen' : s.mode === 'autopilot' ? 'cpu' : 'zap'} size={13} />
              <span className="agent-session-item-text">
                <b>{s.title}</b>
                <em className="mono">
                  {s.mode} · {new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </em>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
