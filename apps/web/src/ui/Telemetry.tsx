import type { ReactNode } from 'react';
import { Icon } from './icons';

export { round1, round2 } from './helpers';

/**
 * Telemetry drawer shell.  The live diagnostics inside come from
 * `ui/sim/TelemetryPanel.tsx`, which is a passive monitor fed by the physics
 * worker's real telemetry ring buffers (no synthetic waveforms or sliders).
 */
export function TelemetryDrawer({
  open,
  onToggle,
  title = 'Telemetry',
  children,
  subtitle,
}: {
  open: boolean;
  onToggle: () => void;
  title?: string;
  children: ReactNode;
  subtitle?: string;
}) {
  return (
    <section className={`tele-drawer ${open ? 'is-open' : ''}`}>
      <div className="tele-drawer-head">
        <div className="tele-drawer-title">
          <Icon name="activity" size={15} />
          <span>{title}</span>
          {subtitle && <span className="tele-sub mono">{subtitle}</span>}
        </div>
        <button
          type="button"
          className={`mini-icon tele-chevron ${open ? 'is-open' : ''}`}
          onClick={onToggle}
          title={open ? 'Collapse telemetry' : 'Expand telemetry'}
          aria-label="Toggle telemetry drawer"
        >
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
      {open && <div className="tele-drawer-body">{children}</div>}
    </section>
  );
}
