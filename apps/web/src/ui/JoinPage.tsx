import { useEffect, useState } from 'react';
import type { ProjectDoc } from '../types';
import type { AuthUser } from '../auth';
import { acceptInvite, getInvite, type InviteInfo } from '../api';
import { EmailAuthCard } from './AuthModal';
import { Icon } from './icons';
import { Spinner } from './controls';

export function JoinPage({
  token,
  user,
  onJoined,
  onGoHome,
}: {
  token: string;
  user: AuthUser | null;
  onJoined: (project: ProjectDoc, projectId: string, user: AuthUser) => void;
  onGoHome: () => void;
}) {
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState<AuthUser | null>(null);
  const currentUser = verifiedUser ?? user;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getInvite(token)
      .then((res) => {
        if (alive) setInfo(res);
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  const join = async () => {
    setJoining(true);
    setError(null);
    try {
      const res = await acceptInvite(token);
      onJoined(res.project, res.projectId, currentUser!);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <div className="join-page">
        <div className="join-card">
          <div className="empty-note"><Spinner small /> Checking invite link…</div>
        </div>
      </div>
    );
  }

  if (error && !info) {
    return (
      <div className="join-page">
        <div className="join-card">
          <div className="join-brand"><Icon name="logo" size={24} /> BREADBOX</div>
          <div className="join-error" role="alert">
            <Icon name="warning" size={18} />
            <div>
              <b>This invite link is not valid</b>
              <p>{error}</p>
            </div>
          </div>
          <button type="button" className="btn btn-outline" onClick={onGoHome}>
            Back to Breadbox
          </button>
        </div>
      </div>
    );
  }

  if (!info) return null;

  return (
    <div className="join-page">
      <div className="join-card">
        <div className="join-brand"><Icon name="logo" size={24} /> BREADBOX</div>
        <div className="join-invite-head">
          <div className="join-kicker">You&apos;ve been invited to collaborate</div>
          <h1>{info.projectName}</h1>
          <div className="join-meta">
            <span><Icon name="user" size={13} /> Host: {info.hostEmail ?? info.hostName}</span>
            <span className={`pill ${info.role === 'editor' ? 'is-ok' : ''}`}>{info.role === 'editor' ? 'Can edit' : 'View only'}</span>
            {info.expiresAt && <span className="mono muted small">expires {new Date(info.expiresAt).toLocaleDateString()}</span>}
          </div>
        </div>

        {currentUser ? (
          <>
            <div className="join-signed-in">
              {currentUser.verifiedEmail
                ? <>Signed in as <b>{currentUser.email}</b></>
                : <>Joining instantly as <b>Guest</b> — no email needed</>}
            </div>
            {error && <div className="auth-error"><Icon name="warning" size={13} /> {error}</div>}
            <button type="button" className="btn btn-primary join-btn" onClick={() => void join()} disabled={joining}>
              {joining ? <Spinner small /> : <Icon name="arrowRight" size={15} />} Join {info.projectName}
            </button>
            {!currentUser.verifiedEmail && (
              <p className="join-sub">Direct-link multiplayer: you edit live in this workspace as a guest. Email is only needed later if you want to save projects to the cloud or run off-laptop RL training.</p>
            )}
          </>
        ) : (
          <>
            <p className="join-sub">Join this live multiplayer workspace — reload to start an instant guest session, or sign in with your email.</p>
            <EmailAuthCard
              reason={`Join “${info.projectName}” as ${info.role === 'editor' ? 'an editor' : 'a viewer'}`}
              redirect={`/join/${token}`}
              onVerified={(u) => {
                setVerifiedUser(u);
              }}
              compact
            />
          </>
        )}
        <div className="join-foot">
          <Icon name="info" size={12} /> Direct-link multiplayer · email only for cloud sync &amp; RL training
        </div>
      </div>
    </div>
  );
}
