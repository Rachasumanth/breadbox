// SPDX-License-Identifier: AGPL-3.0-only
import type { SlashCommandDef } from '../../agentCommands';
import { Icon } from '../icons';

/** Filterable slash-command palette shown above the agent composer. */
export function CommandsMenu({
  items,
  activeIndex,
  onSelect,
  onHover,
}: {
  items: SlashCommandDef[];
  activeIndex: number;
  onSelect: (cmd: SlashCommandDef) => void;
  onHover?: (index: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="agent-mention-pop agent-commands-menu" data-testid="agent-commands-menu" role="listbox" aria-label="Slash commands">
      {items.map((cmd, i) => (
        <button
          key={cmd.name}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          className={`agent-mention-item agent-command-item ${i === activeIndex ? 'is-active' : ''}`}
          data-testid={`agent-command-item-${cmd.name}`}
          onMouseEnter={() => onHover?.(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(cmd);
          }}
        >
          <span className="agent-mention-kind is-cmd" style={{ background: '#fff3eb', color: '#b43c0a' }}>
            cmd
          </span>
          <span className="mono">{cmd.usage}</span>
          <em>{cmd.description}</em>
          <Icon name="arrowRight" size={10} />
        </button>
      ))}
      <div className="agent-mention-hint" style={{ padding: '4px 6px 2px' }}>
        <Icon name="info" size={11} /> ↑↓ to navigate · Enter to run · Esc to close
      </div>
    </div>
  );
}
