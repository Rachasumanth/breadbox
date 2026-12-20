import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryFallbackContext {
  error: Error;
  reset: () => void;
  label?: string;
}

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Human-readable section name shown in the fallback UI and error logs. */
  label?: string;
  /** Use a full-viewport layout for the root application boundary. */
  fullScreen?: boolean;
  /** Called whenever a descendant throws during render/lifecycle (in addition to console.error). */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** Optional hook invoked when the user triggers Retry/Reset. */
  onReset?: () => void;
  /** When any value in this array changes, the boundary clears its error state automatically. */
  resetKeys?: ReadonlyArray<unknown>;
  /** Optional custom fallback element or render function. */
  fallback?: ReactNode | ((context: ErrorBoundaryFallbackContext) => ReactNode);
}

interface ErrorBoundaryState {
  error: Error | null;
}

function resetKeysChanged(
  prev: ReadonlyArray<unknown> | undefined,
  next: ReadonlyArray<unknown> | undefined,
): boolean {
  if (prev === next) return false;
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const scope = this.props.label ? `[ErrorBoundary:${this.props.label}]` : '[ErrorBoundary]';
    console.error(scope, error, info.componentStack);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && resetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.reset();
    }
  }

  reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const { fallback, label, fullScreen } = this.props;
    if (typeof fallback === 'function') {
      return fallback({ error, reset: this.reset, label });
    }
    if (fallback !== undefined) {
      return fallback;
    }

    const heading = label ? `${label} ran into a problem` : 'Something went wrong';
    const message = error.message?.trim() || 'An unexpected rendering error occurred.';

    const containerStyle: CSSProperties = fullScreen
      ? {
          minHeight: '100vh',
          width: '100vw',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: 'var(--canvas, #f4f4f2)',
          color: 'var(--ink, #1a1a1a)',
          fontFamily: 'var(--sans, ui-sans-serif, system-ui, sans-serif)',
        }
      : {
          minHeight: 160,
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          background: 'var(--canvas, #f4f4f2)',
          color: 'var(--ink, #1a1a1a)',
          fontFamily: 'var(--sans, ui-sans-serif, system-ui, sans-serif)',
        };

    const cardStyle: CSSProperties = {
      width: '100%',
      maxWidth: fullScreen ? 460 : 420,
      background: 'var(--panel, #ffffff)',
      border: '1px solid var(--border, #d8d8d2)',
      borderRadius: 'var(--radius, 12px)',
      boxShadow: 'var(--shadow-card, 0 1px 2px rgba(26,26,26,0.04), 0 10px 28px rgba(26,26,26,0.07))',
      padding: 20,
      display: 'flex',
      flexDirection: 'column',
      gap: 12,
    };

    const badgeStyle: CSSProperties = {
      alignSelf: 'flex-start',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      padding: '3px 8px',
      borderRadius: 999,
      background: 'var(--crimson-soft, #fdecec)',
      color: 'var(--crimson, #e02424)',
      fontSize: 11,
      fontWeight: 600,
      letterSpacing: '0.02em',
      textTransform: 'uppercase',
    };

    const detailStyle: CSSProperties = {
      margin: 0,
      padding: '10px 12px',
      borderRadius: 'var(--radius-sm, 8px)',
      background: 'var(--panel-2, #f9f9f7)',
      border: '1px solid var(--border, #d8d8d2)',
      fontFamily: 'var(--mono, ui-monospace, SFMono-Regular, monospace)',
      fontSize: 11,
      lineHeight: 1.45,
      color: 'var(--ink-2, #5c5c57)',
      overflowX: 'auto',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      maxHeight: 140,
    };

    const primaryBtnStyle: CSSProperties = {
      padding: '8px 14px',
      borderRadius: 'var(--radius-sm, 8px)',
      background: 'var(--orange, #ff5500)',
      color: '#ffffff',
      border: '1px solid var(--orange-dark, #e84e00)',
      fontSize: 12,
      fontWeight: 600,
      cursor: 'pointer',
    };

    const secondaryBtnStyle: CSSProperties = {
      padding: '8px 14px',
      borderRadius: 'var(--radius-sm, 8px)',
      background: 'var(--panel, #ffffff)',
      color: 'var(--ink, #1a1a1a)',
      border: '1px solid var(--border-strong, #c4c4bc)',
      fontSize: 12,
      fontWeight: 500,
      cursor: 'pointer',
    };

    return (
      <div role="alert" aria-live="assertive" style={containerStyle} data-testid="error-boundary">
        <div style={cardStyle}>
          <span style={badgeStyle}>{label ?? 'Error'}</span>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650, lineHeight: 1.3 }}>{heading}</h2>
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--ink-2, #5c5c57)' }}>
              {fullScreen
                ? 'Your saved work is unaffected. You can retry rendering or reload the page.'
                : 'This panel crashed, but the rest of the workspace is still active.'}
            </p>
          </div>
          <pre style={detailStyle}>
            {error.name && error.name !== 'Error' ? `${error.name}: ${message}` : message}
          </pre>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={primaryBtnStyle} onClick={this.reset}>
              Try again
            </button>
            {fullScreen && (
              <button
                type="button"
                style={secondaryBtnStyle}
                onClick={() => window.location.reload()}
              >
                Reload page
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
