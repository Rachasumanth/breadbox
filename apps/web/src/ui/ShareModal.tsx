import { useEffect, useRef, useState } from 'react';
import type { ProjectDoc } from '../types';
import type { AuthUser } from '../auth';
import { createInvite, listInvites, listMembers, removeMember, revokeInvite, updateMemberRole, type ProjectInvite, type ProjectMember } from '../api';
import { Icon } from './icons';
import { Spinner } from './controls';

function safeInviteUrl(path: string | undefined): string {
  if (!path || !path.startsWith('/') || path.startsWith('//')) return '';
  try {
    const parsed = new URL(path, window.location.origin);
    if (parsed.origin !== window.location.origin) return '';
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch {
    return '';
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through to textarea fallback */
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function formatExpiryDate(iso: string | null | undefined): string {
  if (!iso) return 'never expires';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'unknown expiry' : `expires ${d.toLocaleDateString()}`;
}

export function ShareModal({
  doc,
  user,
  onClose,
  onToast,
  onSignIn,
}: {
  doc: ProjectDoc;
  user: AuthUser;
  onClose: () => void;
  onToast: (msg: string) => void;
  onSignIn?: () => void;
}) {
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [expiry, setExpiry] = useState<'7' | '30' | 'never'>('7');
  const [invite, setInvite] = useState<ProjectInvite | null>(null);
  const [invites, setInvites] = useState<ProjectInvite[]>([]);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const docIdRef = useRef(doc.id);
  docIdRef.current = doc.id;

  const isLocalProject = doc.meta.ownerId === 'local';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const load = async () => {
    if (isLocalProject) return;
    const targetDocId = doc.id;
    setLoading(true);
    try {
      const [inv, mem] = await Promise.all([listInvites(targetDocId), listMembers(targetDocId)]);
      if (!mountedRef.current || docIdRef.current !== targetDocId) return;
      setInvites(inv.invites);
      setMembers(mem.members);
      setError(null);
    } catch (e) {
      if (!mountedRef.current || docIdRef.current !== targetDocId) return;
      setError((e as Error).message || 'Failed to load collaborators.');
    } finally {
      if (mountedRef.current && docIdRef.current === targetDocId) setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  const me = members.find((m) => m.userId === user.id);
  const isOwner = me?.role === 'owner' || doc.meta.ownerId === user.id;
  const canInvite = isOwner || me?.role === 'editor';
  const inviteUrl = invite ? safeInviteUrl(invite.path) : '';

  const generate = async () => {
    if (isLocalProject || !canInvite) return;
    setBusy('Creating invite link…');
    setError(null);
    try {
      const res = await createInvite(doc.id, {
        role,
        expiresInDays: expiry === 'never' ? null : Number(expiry),
      });
      if (!mountedRef.current) return;
      const url = safeInviteUrl(res.invite.path);
      if (!url) throw new Error('Server returned an invalid invite URL.');
      setInvite(res.invite);
      await load();
      const copied = await copyTextWithFallback(url);
      onToast(copied ? 'Invite link copied to clipboard.' : 'Invite link ready — select and copy it below.');
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message || 'Failed to create invite link.');
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const regenerate = async () => {
    if (isLocalProject || !canInvite) return;
    setBusy('Regenerating link…');
    setError(null);
    try {
      // Revoke all active invites then create a fresh one with the same role/expiry.
      for (const inv of invites.filter((i) => !i.revokedAt)) await revokeInvite(inv.id);
      const res = await createInvite(doc.id, { role, expiresInDays: expiry === 'never' ? null : Number(expiry) });
      if (!mountedRef.current) return;
      const url = safeInviteUrl(res.invite.path);
      if (!url) throw new Error('Server returned an invalid invite URL.');
      setInvite(res.invite);
      await load();
      const copied = await copyTextWithFallback(url);
      onToast(copied ? 'Invite link regenerated & copied — previous links revoked.' : 'Invite link regenerated — previous links revoked.');
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message || 'Failed to regenerate invite link.');
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const copy = async () => {
    if (!inviteUrl) return;
    const ok = await copyTextWithFallback(inviteUrl);
    onToast(ok ? 'Invite link copied.' : 'Could not copy automatically — select the link and copy manually.');
  };

  const handleRoleChange = async (userId: string, nextRole: 'editor' | 'viewer') => {
    setBusy('Updating role…');
    setError(null);
    try {
      await updateMemberRole(doc.id, userId, nextRole);
      await load();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message || 'Failed to update member role.');
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    setBusy('Removing member…');
    setError(null);
    try {
      await removeMember(doc.id, userId);
      await load();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message || 'Failed to remove member.');
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setBusy('Revoking link…');
    setError(null);
    try {
      await revokeInvite(inviteId);
      if (invite?.id === inviteId) setInvite(null);
      await load();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message || 'Failed to revoke invite link.');
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal share-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Share and invite collaborators">
        <div className="modal-head">
          <b>Share “{doc.meta.name}”</b>
          <button type="button" className="mini-icon" onClick={onClose} aria-label="Close share modal">
            <Icon name="x" size={16} />
          </button>
        </div>
        <p className="share-sub">One-link multiplayer invite — collaborators click the link and drop straight into this live workspace (no account needed to join).</p>
        {isLocalProject && (
          <div className="auth-error">
            <Icon name="warning" size={13} /> This project is stored only on this device. Sign in with Google to save it to the cloud, then invite links will work.
            {onSignIn && (
              <button type="button" className="btn btn-primary btn-sm share-signin-btn" onClick={onSignIn}>
                <Icon name="user" size={13} /> Sign in with Google to save &amp; share
              </button>
            )}
          </div>
        )}
        {!loading && !isLocalProject && me?.role === 'viewer' && (
          <div className="auth-error">
            <Icon name="info" size={13} /> View-only access — ask the project owner or an editor to create invite links.
          </div>
        )}

        <div className="share-grid">
          <label className="share-field">
            <span>Role</span>
            <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')} aria-label="Invite role" disabled={isLocalProject || !canInvite}>
              <option value="editor">Can Edit</option>
              <option value="viewer">Can View (read-only)</option>
            </select>
          </label>
          <label className="share-field">
            <span>Link expires</span>
            <select value={expiry} onChange={(e) => setExpiry(e.target.value as '7' | '30' | 'never')} aria-label="Invite expiry" disabled={isLocalProject || !canInvite}>
              <option value="7">In 7 days</option>
              <option value="30">In 30 days</option>
              <option value="never">Never</option>
            </select>
          </label>
          <button type="button" className="btn btn-primary" onClick={() => void generate()} disabled={isLocalProject || !!busy || loading || !canInvite}>
            {busy ? <Spinner small /> : <Icon name="share" size={14} />} Create invite link
          </button>
        </div>

        {invite && inviteUrl && (
          <div className="share-link-card">
            <div className="share-link-label">Invite link · {invite.role === 'viewer' ? 'View only' : 'Can edit'}</div>
            <div className="share-link-row">
              <input readOnly value={inviteUrl} onFocus={(e) => e.target.select()} aria-label="Invite link" />
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void copy()}>
                <Icon name="copy" size={13} /> Copy Invite Link
              </button>
            </div>
            <div className="share-link-actions">
              <button type="button" className="link-btn" onClick={() => void regenerate()} disabled={!!busy || !canInvite}>
                <Icon name="refresh" size={12} /> Revoke &amp; regenerate link
              </button>
              {invites.filter((i) => !i.revokedAt).length > 0 && (
                <span className="muted small">{invites.filter((i) => !i.revokedAt).length} active link(s)</span>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="auth-error" role="alert">
            <Icon name="warning" size={13} /> {error}
          </div>
        )}

        <div className="share-section-title">Active collaborators <span className="muted">{members.length}</span></div>
        <div className="share-members">
          {loading && members.length === 0 && (
            <div className="empty-note" role="status"><Spinner small /> Loading collaborators…</div>
          )}
          {!loading && !isLocalProject && members.length === 0 && !error && (
            <div className="empty-note">No collaborators yet — create an invite link to invite teammates.</div>
          )}
          {members.map((m) => (
            <div key={m.userId} className="share-member-row">
              <span className={`member-online ${m.online ? 'is-on' : ''}`} title={m.online ? 'Online' : 'Offline'} />
              <span className="member-avatar" style={{ background: colorFor(m.email ?? m.name ?? m.userId) }}>
                {(m.name ?? m.email ?? '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="member-text">
                <b>{m.email ?? m.name}</b>
                <em className="mono">{m.role}{m.userId === user.id ? ' · you' : ''}</em>
              </span>
              {m.role === 'owner' ? (
                <span className="pill is-ok">Owner</span>
              ) : isOwner ? (
                <>
                  <select
                    value={m.role}
                    disabled={!!busy}
                    onChange={(e) => void handleRoleChange(m.userId, e.target.value as 'editor' | 'viewer')}
                    aria-label={`Role for ${m.email ?? m.name}`}
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button
                    type="button"
                    className="mini-icon"
                    title="Remove member"
                    aria-label={`Remove ${m.email ?? m.name}`}
                    disabled={!!busy}
                    onClick={() => void handleRemoveMember(m.userId)}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </>
              ) : (
                <span className="pill">{m.role}</span>
              )}
            </div>
          ))}
        </div>

        {invites.length > 0 && (
          <>
            <div className="share-section-title">Invite links</div>
            <div className="share-invites">
              {invites.slice(0, 6).map((i) => (
                <div key={i.id} className={`share-invite-row ${i.revokedAt ? 'is-revoked' : ''}`}>
                  <span className="mono">{i.id}</span>
                  <span>{i.role}</span>
                  <span className="muted">{formatExpiryDate(i.expiresAt)}</span>
                  <span className="muted">{i.revokedAt ? 'revoked' : `used ${i.useCount ?? 0}×`}</span>
                  {!i.revokedAt && canInvite && (
                    <button type="button" className="mini-btn" disabled={!!busy} onClick={() => void handleRevokeInvite(i.id)}>
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        <div className="share-foot">
          <Icon name="info" size={12} /> All connected computers sync live via Yjs CRDT · each collaborator controls their own local USB hardware.
        </div>
      </div>
    </div>
  );
}

function colorFor(seed: string): string {
  const colors = ['#ff5500', '#2563eb', '#00b86b', '#9333ea', '#e02424', '#0891b2', '#b45309'];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return colors[h % colors.length];
}
