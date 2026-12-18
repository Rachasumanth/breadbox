import { useState } from 'react';
import type { ProjectDoc } from '../types';
import { authApi, type AuthUser } from '../auth';
import { Icon } from './icons';
import { Spinner } from './controls';

export interface EmailAuthCardProps {
  reason: string;
  migrateProject?: ProjectDoc;
  redirect?: string;
  onVerified: (user: AuthUser, migratedProjectId?: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}

/** Zero-OAuth email-only sign-in: 6-digit OTP + optional magic link. */
export function EmailAuthCard({ reason, migrateProject, redirect, onVerified, onCancel, compact }: EmailAuthCardProps) {
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [devBanner, setDevBanner] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);

  const sendCode = async () => {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy('Sending code…');
    setError(null);
    setInfo(null);
    setDevLink(null);
    try {
      const res = await authApi.requestOtp(clean);
      setEmail(clean);
      setStep('code');
      setExpiresAt(res.expiresAt);
      setDevCode(res.devCode ?? null);
      setDevBanner(res.devBanner ?? null);
      setInfo(res.delivered ? `We sent a 6-digit code to ${clean}. It expires in 10 minutes.` : res.warning ?? `Code requested for ${clean}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    setBusy('Verifying…');
    setError(null);
    try {
      const res = await authApi.verifyOtp(email, code.trim(), migrateProject);
      onVerified(res.user, res.migratedProjectId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sendMagic = async () => {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy('Creating magic link…');
    setError(null);
    try {
      const res = await authApi.magicLink(clean, redirect ?? (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/'));
      setDevLink(res.devLink ?? null);
      setDevBanner(res.devBanner ?? null);
      setInfo(res.delivered ? `Magic link sent to ${clean}. Open it on this device to sign in.` : 'Magic link created.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`auth-card ${compact ? 'is-compact' : ''}`} data-testid="email-auth-card">
      <div className="auth-head">
        <div className="auth-logo">
          <Icon name="logo" size={22} />
        </div>
        <div>
          <div className="auth-title">Sign in with email</div>
          <div className="auth-sub">{reason}</div>
        </div>
      </div>

      <div className="auth-security-note">
        <Icon name="shieldCheck" size={13} /> Email-only passwordless sign-in · no passwords, no third-party OAuth
      </div>

      {step === 'email' ? (
        <>
          <label className="auth-field">
            <span>Email address</span>
            <input
              type="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void sendCode()}
              placeholder="you@example.com"
              aria-label="Email address"
              autoComplete="email"
            />
          </label>
          <div className="auth-actions">
            <button type="button" className="btn btn-primary" onClick={() => void sendCode()} disabled={!!busy}>
              {busy ? <Spinner small /> : <Icon name="send" size={14} />} Send 6-digit code
            </button>
            <button type="button" className="btn btn-outline" onClick={() => void sendMagic()} disabled={!!busy}>
              <Icon name="external" size={13} /> Email me a magic link
            </button>
            {onCancel && (
              <button type="button" className="btn btn-ghost" onClick={onCancel}>
                Cancel
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="auth-email-pill">
            <Icon name="user" size={13} /> {email}
            <button type="button" className="mini-btn" onClick={() => { setStep('email'); setCode(''); setError(null); }}>
              Change
            </button>
          </div>
          {info && <div className="auth-info">{info}</div>}
          {devBanner && (
            <div className="auth-dev-banner">
              <b>DEV ONLY</b> · {devBanner}
            </div>
          )}
          {devCode && (
            <div className="auth-dev-code">
              <span>Local dev code:</span>
              <b className="mono" data-testid="dev-otp">{devCode}</b>
              <button type="button" className="mini-btn" onClick={() => setCode(devCode)}>
                Use code
              </button>
            </div>
          )}
          <label className="auth-field">
            <span>6-digit verification code</span>
            <input
              autoFocus
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => e.key === 'Enter' && void verify()}
              placeholder="••••••"
              className="mono auth-code-input"
              aria-label="6-digit verification code"
            />
          </label>
          {expiresAt && <div className="auth-meta mono">Code expires at {new Date(expiresAt).toLocaleTimeString()}</div>}
          <div className="auth-actions">
            <button type="button" className="btn btn-primary" onClick={() => void verify()} disabled={!!busy}>
              {busy ? <Spinner small /> : <Icon name="check" size={14} />} Verify &amp; continue
            </button>
            <button type="button" className="btn btn-outline" onClick={() => void sendCode()} disabled={!!busy}>
              Resend code
            </button>
            {onCancel && (
              <button type="button" className="btn btn-ghost" onClick={onCancel}>
                Cancel
              </button>
            )}
          </div>
        </>
      )}

      {devLink && (
        <div className="auth-dev-banner">
          <b>DEV ONLY</b> · <a href={devLink}>Open magic link</a>
        </div>
      )}
      {error && (
        <div className="auth-error" role="alert">
          <Icon name="warning" size={13} /> {error}
        </div>
      )}
      <div className="auth-foot">
        {migrateProject ? 'Your local guest project will migrate to your verified account automatically.' : 'Your local guest project stays safely stored on this device.'}
      </div>
    </div>
  );
}

export function AuthModal({
  open,
  reason,
  migrateProject,
  onClose,
  onVerified,
}: {
  open: boolean;
  reason: string;
  migrateProject?: ProjectDoc;
  onClose: () => void;
  onVerified: (user: AuthUser, migratedProjectId?: string) => void;
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop auth-backdrop" onClick={onClose}>
      <div className="modal auth-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Email sign-in">
        <button type="button" className="mini-icon auth-close" onClick={onClose} aria-label="Close sign-in">
          <Icon name="x" size={16} />
        </button>
        <EmailAuthCard reason={reason} migrateProject={migrateProject} onVerified={onVerified} onCancel={onClose} />
      </div>
    </div>
  );
}
