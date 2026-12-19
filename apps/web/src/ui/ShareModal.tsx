import { useEffect, useState } from 'react';
import type { ProjectDoc } from '../types';
import type { AuthUser } from '../auth';
import { createInvite, listInvites, listMembers, removeMember, revokeInvite, updateMemberRole, type ProjectInvite, type ProjectMember } from '../api';
import { Icon } from './icons';
import { Spinner } from './controls';

export function ShareModal({
  doc,
  user,
  onClose,
  onToast,
}: {
  doc: ProjectDoc;
  user: AuthUser;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [expiry, setExpiry] = useState<'7' | '30' | 'never'>('7');
  const [invite, setInvite] = useState<ProjectInvite | null>(null);
  const [invites, setInvites] = useState<ProjectInvite[]>([]);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isLocalProject = doc.meta.ownerId === 'local';

  const load = async () => {
    if (isLocalProject) return;
    try {
      const [inv, mem] = await Promise.all([listInvites(doc.id), listMembers(doc.id)]);
      setInvites(inv.invites);
      setMembers(mem.members);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  const me = members.find((m) => m.userId === user.id);
  const isOwner = me?.role === 'owner' || doc.meta.ownerId === user.id;
  const inviteUrl = invite ? `${window.location.origin}${invite.path}` : '';

  const generate = async () => {
    setBusy('Creating invite link…');
    setError(null);
    try {
      const res = await createInvite(doc.id, {
        role,
        expiresInDays: expiry === 'never' ? null : Number(expiry),
      });
      setInvite(res.invite);
      await load();
      const url = `${window.location.origin}${res.invite.path}`;
      try {
        await navigator.clipboard.writeText(url);
        onToast('Invite link copied to clipboard.');
      } catch {
        onToast('Invite link ready — copy it below.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    setBusy('Regenerating link…');
    try {
      // Revoke all active invites then create a fresh one with the same role/expiry.
      for (const inv of invites.filter((i) => !i.revokedAt)) await revokeInvite(inv.id);
      const res = await createInvite(doc.id, { role, expiresInDays: expiry === 'never' ? null : Number(expiry) });
      setInvite(res.invite);
      await load();
      onToast('Invite link regenerated — previous links revoked.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      onToast('Invite link copied.');
    } catch {
      onToast(inviteUrl);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal share-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Share and invite collaborators">
        <div className="modal-head">
          <b>Share “{doc.meta.name}”</b>
          <button type="button" className="mini-icon" onClick={onClose} aria-label="Close share modal">
            <Icon name="x" size={16} />
          </button>
        </div>
        <p className="share-sub">One-link multiplayer invite — collaborators click the link and drop straight into this live workspace (no email needed to join).</p>
        {isLocalProject && (
          <div className="auth-error">
            <Icon name="warning" size={13} /> This project is stored only on this device. Sign in with email to save it to the cloud, then invite links will work.
          </div>
        )}

        <div className="share-grid">
          <label className="share-field">
            <span>Role</span>
            <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')} aria-label="Invite role">
              <option value="editor">Can Edit</option>
              <option value="viewer">Can View (read-only)</option>
            </select>
          </label>
          <label className="share-field">
            <span>Link expires</span>
            <select value={expiry} onChange={(e) => setExpiry(e.target.value as '7' | '30' | 'never')} aria-label="Invite expiry">
              <option value="7">In 7 days</option>
              <option value="30">In 30 days</option>
              <option value="never">Never</option>
            </select>
          </label>
          <button type="button" className="btn btn-primary" onClick={() => void generate()} disabled={isLocalProject || !!busy || !isOwner && me?.role !== 'editor' && !me}>
            {busy ? <Spinner small /> : <Icon name="share" size={14} />} Create invite link
          </button>
        </div>

        {invite && (
          <div className="share-link-card">
            <div className="share-link-label">Invite link · {invite.role === 'viewer' ? 'View only' : 'Can edit'}</div>
            <div className="share-link-row">
              <input readOnly value={inviteUrl} onFocus={(e) => e.target.select()} aria-label="Invite link" />
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void copy()}>
                <Icon name="copy" size={13} /> Copy Invite Link
              </button>
            </div>
            <div className="share-link-actions">
              <button type="button" className="link-btn" onClick={() => void regenerate()} disabled={!!busy}>
                <Icon name="refresh" size={12} /> Revoke &amp; regenerate link
              </button>
              {invites.filter((i) => !i.revokedAt).length > 0 && (
                <span className="muted small">{invites.filter((i) => !i.revokedAt).length} active link(s)</span>
              )}
            </div>
          </div>
        )}

        {error && <div className="auth-error"><Icon name="warning" size={13} /> {error}</div>}

        <div className="share-section-title">Active collaborators <span className="muted">{members.length}</span></div>
        <div className="share-members">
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
                  <select value={m.role} onChange={(e) => void updateMemberRole(doc.id, m.userId, e.target.value as 'editor' | 'viewer').then(load)} aria-label={`Role for ${m.email}`}>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button type="button" className="mini-icon" title="Remove member" onClick={() => void removeMember(doc.id, m.userId).then(load)}>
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
                  <span className="muted">{i.expiresAt ? `expires ${new Date(i.expiresAt).toLocaleDateString()}` : 'never expires'}</span>
                  <span className="muted">{i.revokedAt ? 'revoked' : `used ${i.useCount ?? 0}×`}</span>
                  {!i.revokedAt && (
                    <button type="button" className="mini-btn" onClick={() => void revokeInvite(i.id).then(load)}>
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
