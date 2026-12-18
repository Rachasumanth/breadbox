import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export function IconButton({
  icon,
  label,
  active,
  size = 16,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  label: string;
  active?: boolean;
  size?: number;
}) {
  return (
    <button type="button" className={`icon-btn ${active ? 'is-active' : ''} ${className}`} title={label} aria-label={label} {...rest}>
      <Icon name={icon} size={size} />
      {children}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <label className={`toggle ${disabled ? 'is-disabled' : ''}`} htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-thumb" />
      </span>
      {label ? <span className="toggle-label">{label}</span> : null}
    </label>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className = '',
  size = 'md',
  ariaLabel,
}: {
  options: Array<{ value: T; label: ReactNode; icon?: IconName; title?: string }>;
  value: T;
  onChange: (v: T) => void;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  ariaLabel?: string;
}) {
  return (
    <div className={`segmented seg-${size} ${className}`} role="tablist" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          title={o.title ?? (typeof o.label === 'string' ? o.label : undefined)}
          className={`seg ${value === o.value ? 'is-active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.icon ? <Icon name={o.icon} size={size === 'sm' ? 13 : 15} /> : null}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={`spinner ${small ? 'spinner-sm' : ''}`} aria-hidden="true" />;
}

export function StatusDot({ tone = 'ok' }: { tone?: 'ok' | 'warn' | 'bad' | 'muted' | 'orange' }) {
  return <span className={`status-dot tone-${tone}`} aria-hidden="true" />;
}
