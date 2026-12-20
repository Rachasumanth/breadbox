import { useEffect, useState } from 'react';
import type { ProjectDoc } from '../types';
import { authApi, type AuthUser } from '../auth';
import { signInWithGoogle } from '../googleAuth';
import { Icon } from './icons';
import { Spinner } from './controls';

export interface GoogleAuthCardProps {
  reason: string;
  migrateProject?: ProjectDoc;
  claimProjectId?: string;
  redirect?: string;
  onVerified: (user: AuthUser, migratedProjectId?: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}

function GoogleGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 18.9 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.3-.4-3.5z" />
    </svg>
  );
}

/** Google-only sign-in. Breadbox never stores a password or sends login email. */
export function GoogleAuthCard({ reason, migrateProject, claimProjectId, onVerified, onCancel, compact }: GoogleAuthCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devLogin, setDevLogin] = useState(false);
  const [devEmail, setDevEmail] = useState('');

  useEffect(() => {
    let alive = true;
    authApi
      .config()
      .then((cfg) => {
        if (alive) setDevLogin(!!cfg.devLogin);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const signInDev = async () => {
    const clean = devEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await authApi.devLogin(clean, migrateProject, claimProjectId);
      onVerified(res.user, res.migratedProjectId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await signInWithGoogle(migrateProject, claimProjectId);
      onVerified(res.user, res.migratedProjectId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`auth-card ${compact ? 'is-compact' : ''}`} data-testid="google-auth-card">
      <div className="auth-head">
        <div className="auth-logo">
          <Icon name="logo" size={22} />
        </div>
        <div>
          <div className="auth-title">Sign in with Google</div>
          <div className="auth-sub">{reason}</div>
        </div>
      </div>

      <div className="auth-security-note">
        <Icon name="shieldCheck" size={13} /> Google sign-in · Breadbox never sees or stores your Google password
      </div>

      <div className="auth-actions">
        <button
          type="button"
          className="btn btn-primary google-signin-btn"
          onClick={() => void signIn()}
          disabled={busy}
          data-testid="google-signin-btn"
        >
          {busy ? <Spinner small /> : <GoogleGlyph />}
          {busy ? 'Opening Google…' : 'Continue with Google'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>

      {error && (
        <div className="auth-error" role="alert">
          <Icon name="warning" size={13} /> {error}
        </div>
      )}

      {devLogin && (
        <div className="auth-dev-login">
          <div className="auth-dev-banner">
            <b>DEV ONLY</b> · Google sign-in is bypassed on this local server.
          </div>
          <label className="auth-field">
            <span>Dev account email</span>
            <input
              type="email"
              value={devEmail}
              onChange={(e) => setDevEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void signInDev()}
              placeholder="you@example.com"
              aria-label="Email address"
              autoComplete="off"
            />
          </label>
          <button type="button" className="btn btn-outline" onClick={() => void signInDev()} disabled={busy} data-testid="dev-login-btn">
            Sign in (dev)
          </button>
        </div>
      )}

      <div className="auth-foot">
        {migrateProjectFoot(migrateProject)}
      </div>
    </div>
  );
}

function migrateProjectFoot(migrateProject?: ProjectDoc): string {
  return migrateProject
    ? 'Your local guest project will migrate to your Google account automatically.'
    : 'Your local guest project stays safely stored on this device.';
}

export function AuthModal({
  open,
  reason,
  migrateProject,
  claimProjectId,
  onClose,
  onVerified,
}: {
  open: boolean;
  reason: string;
  migrateProject?: ProjectDoc;
  claimProjectId?: string;
  onClose: () => void;
  onVerified: (user: AuthUser, migratedProjectId?: string) => void;
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop auth-backdrop" onClick={onClose}>
      <div className="modal auth-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Google sign-in">
        <button type="button" className="mini-icon auth-close" onClick={onClose} aria-label="Close sign-in">
          <Icon name="x" size={16} />
        </button>
        <GoogleAuthCard reason={reason} migrateProject={migrateProject} claimProjectId={claimProjectId} onVerified={onVerified} onCancel={onClose} />
      </div>
    </div>
  );
}
