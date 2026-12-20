import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '../types';
import type { AuthUser } from '../auth';
import type { PeerInfo } from '@breadbox/collab';
import {
  createCommit,
  getChat,
  getCommit,
  getUncommitted,
  restoreCommit,
  sendChat,
  type ChatMessage,
  type CommitSummary,
} from '../api';
import { Icon } from './icons';
import { Spinner } from './controls';

export interface CollabEventItem {
  seq: number;
  event: any;
}

interface Props {
  open: boolean;
  doc: ProjectDoc;
  user: AuthUser;
  role: 'owner' | 'editor' | 'viewer';
  peers: PeerInfo[];
  events: CollabEventItem[];
  onClose: () => void;
  onJump: (target: { kind: 'component' | 'net' | 'file' | 'rl'; id: string }) => void;
  onRestored: (project: ProjectDoc) => void;
  onToast: (msg: string) => void;
  onTyping: (typing: boolean) => void;
}

function colorFor(seed: string): string {
  const colors = ['#ff5500', '#2563eb', '#00b86b', '#9333ea', '#e02424', '#0891b2', '#b45309'];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return colors[h % colors.length];
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function mergeChatMessages(server: ChatMessage[], live: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const m of server) map.set(m.id, m);
  for (const m of live) if (!map.has(m.id)) map.set(m.id, m);
  return [...map.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

function mergeCommits(server: CommitSummary[], live: CommitSummary[]): CommitSummary[] {
  const map = new Map<string, CommitSummary>();
  for (const c of live) map.set(c.id, c);
  for (const c of server) map.set(c.id, c);
  return [...map.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

export function TeamChatDrawer({ open, doc, user, role, peers, events, onClose, onJump, onRestored, onToast, onTyping }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [filter, setFilter] = useState<'all' | 'chat' | 'commits'>('all');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [commitTag, setCommitTag] = useState('');
  const [committing, setCommitting] = useState(false);
  const [uncommitted, setUncommitted] = useState<{ hasChanges: boolean; summary: string; summaryLines: string[]; headShortHash: string | null } | null>(null);
  const [diffCommit, setDiffCommit] = useState<any | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const typingTimer = useRef<number | null>(null);
  const typingActiveRef = useRef(false);
  const mountedRef = useRef(true);
  const lastEventSeq = useRef(0);
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (typingTimer.current) {
        window.clearTimeout(typingTimer.current);
        typingTimer.current = null;
      }
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        onTyping(false);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastDocId = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isLocalProject = doc.meta.ownerId === 'local';

  const refresh = async (opts?: { initial?: boolean }) => {
    if (isLocalProject) return;
    const targetDocId = doc.id;
    if (opts?.initial) setLoading(true);
    try {
      const [chat, unc] = await Promise.all([getChat(targetDocId), getUncommitted(targetDocId)]);
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      // Merge instead of replacing so a slow initial fetch can never drop live socket events.
      setMessages((prev) => mergeChatMessages(chat.messages, prev));
      setCommits((prev) => mergeCommits(chat.commits, prev));
      setUncommitted(unc);
      setSyncError(null);
      setError(null);
    } catch (e) {
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      setError((e as Error).message || 'Failed to load team chat.');
    } finally {
      if (mountedRef.current && lastDocId.current === targetDocId && opts?.initial) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      if (typingTimer.current) {
        window.clearTimeout(typingTimer.current);
        typingTimer.current = null;
      }
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        onTyping(false);
      }
      return;
    }
    if (lastDocId.current !== doc.id) {
      lastDocId.current = doc.id;
      setMessages([]);
      setCommits([]);
      setUncommitted(null);
      setDiffCommit(null);
      setDiffLoading(false);
      setCommitMsg('');
      setCommitTag('');
      setSending(false);
      setCommitting(false);
      setRestoringId(null);
      setLoading(false);
      setError(null);
      setSyncError(null);
    }
    lastEventSeq.current = events.length ? events[events.length - 1].seq : 0;
    if (!isLocalProject) {
      void refresh({ initial: true });
    } else {
      setLoading(false);
      setError(null);
      setSyncError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc.id, isLocalProject]);

  // Escape closes diff modal first, then drawer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (diffCommit) setDiffCommit(null);
        else onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, diffCommit]);

  // Periodic reconciliation keeps the unified feed converged even if a socket event was missed.
  useEffect(() => {
    if (!open || isLocalProject) return;
    const targetDocId = doc.id;
    const id = window.setInterval(() => {
      Promise.all([getChat(targetDocId), getUncommitted(targetDocId)])
        .then(([chat, unc]) => {
          if (!mountedRef.current || lastDocId.current !== targetDocId) return;
          setMessages((prev) => mergeChatMessages(chat.messages, prev));
          setCommits((prev) => mergeCommits(chat.commits, prev));
          setUncommitted(unc);
          setSyncError(null);
        })
        .catch((e) => {
          if (!mountedRef.current || lastDocId.current !== targetDocId) return;
          setSyncError((e as Error)?.message || 'Live sync interrupted — retrying…');
        });
    }, 2500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc.id, isLocalProject]);

  // Refresh uncommitted summary as the document changes.
  useEffect(() => {
    if (!open || isLocalProject) return;
    const targetDocId = doc.id;
    const t = window.setTimeout(() => {
      getUncommitted(targetDocId)
        .then((u) => {
          if (mountedRef.current && lastDocId.current === targetDocId) setUncommitted(u);
        })
        .catch((e) => {
          if (mountedRef.current && lastDocId.current === targetDocId) {
            setSyncError((e as Error)?.message || 'Could not refresh uncommitted status.');
          }
        });
    }, 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, open, isLocalProject]);

  // Live chat/commit events from the collaboration socket.
  useEffect(() => {
    if (!open || isLocalProject) return;
    const targetDocId = doc.id;
    for (const item of events) {
      if (item.seq <= lastEventSeq.current) continue;
      lastEventSeq.current = item.seq;
      const ev = item.event;
      if (!ev) continue;
      if (ev.type === 'chat' && ev.message) {
        const m = ev.message as ChatMessage;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        if (m.kind === 'commit') {
          void getUncommitted(targetDocId)
            .then((u) => {
              if (mountedRef.current && lastDocId.current === targetDocId) setUncommitted(u);
            })
            .catch(() => {
              /* periodic sync surfaces persistent errors */
            });
        }
      } else if (ev.type === 'commit' && ev.commit) {
        const c = ev.commit as CommitSummary;
        setCommits((prev) => (prev.some((x) => x.id === c.id) ? prev : [c, ...prev]));
        void Promise.all([getUncommitted(targetDocId), getChat(targetDocId)])
          .then(([unc, chat]) => {
            if (!mountedRef.current || lastDocId.current !== targetDocId) return;
            setUncommitted(unc);
            setMessages((prev) => mergeChatMessages(chat.messages, prev));
            setCommits((prev) => mergeCommits(chat.commits, prev));
          })
          .catch(() => {
            /* periodic sync surfaces persistent errors */
          });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, open, doc.id, isLocalProject]);

  useEffect(() => {
    if (open) feedEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, filter, open]);

  const feed = useMemo(() => {
    if (filter === 'chat') return messages.filter((m) => m.kind === 'chat' || m.kind === 'system');
    if (filter === 'commits') return messages.filter((m) => m.kind === 'commit');
    return messages;
  }, [messages, filter]);

  const typingPeers = peers.filter((p) => p.typing && p.userId !== user.id);

  const notifyTyping = () => {
    typingActiveRef.current = true;
    onTyping(true);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => {
      typingActiveRef.current = false;
      onTyping(false);
    }, 1400);
  };

  const send = async () => {
    if (isLocalProject || role === 'viewer') return;
    const clean = text.trim();
    if (!clean) return;
    const targetDocId = doc.id;
    setSending(true);
    setError(null);
    try {
      const res = await sendChat(targetDocId, { text: clean });
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setText('');
      typingActiveRef.current = false;
      onTyping(false);
    } catch (e) {
      if (mountedRef.current && lastDocId.current === targetDocId) {
        setError((e as Error).message || 'Failed to send message.');
      }
    } finally {
      if (mountedRef.current && lastDocId.current === targetDocId) setSending(false);
    }
  };

  const doCommit = async () => {
    if (isLocalProject || role === 'viewer') return;
    const message = commitMsg.trim();
    if (!message) {
      setError('Add a commit message describing the change.');
      return;
    }
    const targetDocId = doc.id;
    setCommitting(true);
    setError(null);
    try {
      const res = await createCommit(targetDocId, { message, tag: commitTag.trim() || undefined });
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      setCommits((prev) => (prev.some((c) => c.id === res.commit.id) ? prev : [res.commit, ...prev]));
      setCommitMsg('');
      setCommitTag('');
      onToast(`Committed #${res.commit.shortHash} · ${res.commit.summary}`);
      await refresh();
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
    } catch (e) {
      if (mountedRef.current && lastDocId.current === targetDocId) {
        setError((e as Error).message);
      }
    } finally {
      if (mountedRef.current && lastDocId.current === targetDocId) setCommitting(false);
    }
  };

  const viewDiff = async (commitId: string) => {
    if (isLocalProject) return;
    const targetDocId = doc.id;
    setDiffLoading(true);
    setDiffCommit({ loading: true });
    try {
      const res = await getCommit(commitId);
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      setDiffCommit(res.commit);
    } catch (e) {
      if (mountedRef.current && lastDocId.current === targetDocId) {
        setError((e as Error).message);
        setDiffCommit(null);
      }
    } finally {
      if (mountedRef.current && lastDocId.current === targetDocId) setDiffLoading(false);
    }
  };

  const restore = async (commitId: string, shortHash: string) => {
    if (isLocalProject || role === 'viewer') return;
    const targetDocId = doc.id;
    setRestoringId(commitId);
    setError(null);
    try {
      const res = await restoreCommit(commitId);
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
      onRestored(res.project);
      onToast(`Restored to #${shortHash} as new commit #${res.commit.shortHash}.`);
      setDiffCommit(null);
      await refresh();
      if (!mountedRef.current || lastDocId.current !== targetDocId) return;
    } catch (e) {
      if (mountedRef.current && lastDocId.current === targetDocId) {
        setError((e as Error).message);
      }
    } finally {
      if (mountedRef.current && lastDocId.current === targetDocId) setRestoringId(null);
    }
  };

  const entitySuggestions = useMemo(() => {
    const comps = Object.entries(doc.components).slice(0, 4).map(([id, c]) => ({
      token: `@${c.label ?? c.partId}`.replace(/\s+/g, '_'),
      label: c.label ?? c.partId,
      target: { kind: 'component' as const, id },
    }));
    const nets = Object.entries(doc.nets).slice(0, 2).map(([id]) => ({ token: `#net:${id}`, label: `net:${id}`, target: { kind: 'net' as const, id } }));
    const files = Object.keys(doc.firmware.files ?? {})
      .filter((p) => /\/(src|include)\//.test(p))
      .slice(0, 2)
      .map((p) => ({ token: `#${p.split('/').pop()}`, label: p.split('/').pop()!, target: { kind: 'file' as const, id: p } }));
    return [...comps, ...nets, ...files];
  }, [doc]);

  const renderText = (message: ChatMessage) => {
    const parts = message.text.split(/(@[A-Za-z0-9_\-]+|#(?:net:[A-Za-z0-9_\-]+|rl:[A-Za-z0-9_\-]+|[A-Za-z0-9_.\-/]+))/g);
    return parts.map((part, i) => {
      if (part.startsWith('@')) {
        const key = part.slice(1).toLowerCase();
        const found = Object.entries(doc.components).find(([id, c]) => {
          const partId = c.partId.toLowerCase();
          const label = (c.label ?? '').toLowerCase().replace(/\s+/g, '_');
          return id.toLowerCase() === key || partId.includes(key) || label === key || key.includes(partId);
        });
        if (found) {
          return (
            <button key={i} type="button" className="entity-chip is-part" onClick={() => onJump({ kind: 'component', id: found[0] })}>
              {part}
            </button>
          );
        }
      } else if (part.startsWith('#net:')) {
        const netId = part.slice(5);
        if (doc.nets[netId]) {
          return (
            <button key={i} type="button" className="entity-chip is-net" onClick={() => onJump({ kind: 'net', id: netId })}>
              {part}
            </button>
          );
        }
      } else if (part.startsWith('#rl:')) {
        return (
          <button key={i} type="button" className="entity-chip is-rl" onClick={() => onJump({ kind: 'rl', id: part.slice(4) })}>
            {part}
          </button>
        );
      } else if (part.startsWith('#')) {
        const fname = part.slice(1);
        const file = Object.keys(doc.firmware.files ?? {}).find((p) => p.endsWith('/' + fname) || p === fname);
        if (file) {
          return (
            <button key={i} type="button" className="entity-chip is-file" onClick={() => onJump({ kind: 'file', id: file })}>
              {part}
            </button>
          );
        }
      }
      return <span key={i}>{part}</span>;
    });
  };

  if (!open) return null;

  return (
    <>
      <aside className="chat-drawer" data-testid="team-chat-drawer" aria-label="Team Chat and Commits">
        <div className="chat-head">
          <div>
            <b>Team Chat &amp; Commits</b>
            <span className="chat-sub mono">{doc.meta.name} · {role}</span>
          </div>
          <button type="button" className="mini-icon" onClick={onClose} aria-label="Close team chat">
            <Icon name="x" size={16} />
          </button>
        </div>

        {/* Commit composer */}
        <div className="commit-composer">
          {isLocalProject && (
            <div className="auth-error" role="status" data-testid="chat-local-notice">
              <Icon name="warning" size={13} /> This project is stored only on this device. Sign in with Google to save it to the cloud and use Team Chat &amp; Commits.
            </div>
          )}
          {!isLocalProject && (
            <div className="commit-pill-row">
              <span className={`uncommitted-pill ${uncommitted?.hasChanges ? 'has-changes' : ''}`} data-testid="uncommitted-pill">
                <span className="uncommitted-dot" />
                {uncommitted?.hasChanges ? uncommitted.summary : 'No uncommitted changes'}
              </span>
              {uncommitted?.headShortHash && <span className="mono muted small">HEAD #{uncommitted.headShortHash}</span>}
            </div>
          )}
          <input
            className="commit-message-input"
            placeholder="Commit message (e.g. Fix brownout, Add PID, Chassis v2)…"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void doCommit()}
            aria-label="Commit message"
            disabled={isLocalProject || role === 'viewer'}
          />
          <div className="commit-row">
            <div className="commit-tag-chips">
              {['Fix brownout', 'Add PID', 'Chassis v2'].map((t) => (
                <button key={t} type="button" className={`tag-chip ${commitTag === t ? 'is-active' : ''}`} onClick={() => setCommitTag(commitTag === t ? '' : t)} disabled={isLocalProject || role === 'viewer'}>
                  {t}
                </button>
              ))}
              <input className="tag-input" placeholder="tag" value={commitTag} onChange={(e) => setCommitTag(e.target.value)} aria-label="Commit tag" disabled={isLocalProject || role === 'viewer'} />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void doCommit()}
              disabled={isLocalProject || role === 'viewer' || !uncommitted?.hasChanges || committing}
              title={isLocalProject ? 'Sign in with Google to commit snapshots' : role === 'viewer' ? 'Viewers cannot commit' : !uncommitted?.hasChanges ? 'No uncommitted changes' : 'Create a named snapshot'}
            >
              {committing ? <Spinner small /> : <Icon name="save" size={13} />} Commit
            </button>
          </div>
          {!isLocalProject && role === 'viewer' && <div className="chat-viewer-note">View-only access — commits and chat are disabled.</div>}
        </div>

        <div className="chat-filters">
          {(['all', 'chat', 'commits'] as const).map((f) => (
            <button key={f} type="button" className={`chat-filter ${filter === f ? 'is-active' : ''}`} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : f === 'chat' ? 'Chat' : 'Commits'}
            </button>
          ))}
          {!isLocalProject && <span className="chat-live-pill"><i /> {peers.length + 1} online</span>}
        </div>

        <div className="chat-feed">
          {!isLocalProject && error && (
            <div className="auth-error" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span><Icon name="warning" size={12} /> {error}</span>
              <button type="button" className="mini-btn" onClick={() => void refresh()}>Retry</button>
            </div>
          )}
          {!isLocalProject && syncError && !error && (
            <div className="auth-error" role="status">
              <Icon name="warning" size={12} /> Sync warning: {syncError}
            </div>
          )}
          {!isLocalProject && loading && feed.length === 0 && (
            <div className="empty-note" role="status"><Spinner small /> Loading messages and commits…</div>
          )}
          {!isLocalProject && !loading && feed.length === 0 && !error && (
            <div className="empty-note">
              {filter === 'commits'
                ? 'No commits yet — create a named snapshot above.'
                : filter === 'chat'
                  ? 'No chat messages yet — say hello to your team.'
                  : 'No messages yet — say hello or create a commit snapshot.'}
            </div>
          )}
          {feed.map((m) => {
            if (m.kind === 'system') {
              return (
                <div key={m.id} className="chat-system-line">
                  <Icon name="users" size={11} /> {m.text} <span className="muted mono">{timeLabel(m.createdAt)}</span>
                </div>
              );
            }
            if (m.kind === 'commit') {
              const refs = m.refs ?? {};
              const commit = commits.find((c) => c.id === refs.commitId);
              return (
                <div key={m.id} className="commit-card" data-testid="commit-card">
                  <div className="commit-card-head">
                    <span className="commit-hash mono">#{refs.shortHash ?? 'commit'}</span>
                    <span className="commit-author">{m.authorName ?? m.authorEmail}</span>
                    <span className="muted mono small">{timeLabel(m.createdAt)}</span>
                    {refs.tag && <span className="commit-tag">{refs.tag}</span>}
                  </div>
                  <div className="commit-message">{m.text}</div>
                  <div className="commit-summary mono">{refs.summary}</div>
                  <div className="commit-actions">
                    <button type="button" className="btn btn-outline btn-xs" onClick={() => refs.commitId && void viewDiff(refs.commitId)} disabled={!refs.commitId}>
                      View Diff
                    </button>
                    <button type="button" className="btn btn-outline btn-xs" onClick={() => refs.commitId && void restore(refs.commitId, refs.shortHash ?? 'commit')} disabled={isLocalProject || role === 'viewer' || !refs.commitId || restoringId === refs.commitId}>
                      {restoringId === refs.commitId ? 'Restoring…' : 'Restore'}
                    </button>
                    {commit && <span className="muted small mono">{commit.counts?.partsAdded ?? 0}+ parts · {commit.counts?.netsAdded ?? 0}+ nets · {commit.counts?.filesModified ?? 0}~ files</span>}
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} className={`chat-msg-row ${m.userId === user.id ? 'is-mine' : ''}`}>
                <span className="member-avatar" style={{ background: colorFor(m.authorEmail ?? m.authorName ?? '?') }}>
                  {(m.authorName ?? m.authorEmail ?? '?').slice(0, 1).toUpperCase()}
                </span>
                <div className="chat-bubble">
                  <div className="chat-bubble-head">
                    <b>{m.authorName ?? m.authorEmail}</b>
                    <span className="muted mono small">{timeLabel(m.createdAt)}</span>
                  </div>
                  <div className="chat-bubble-text">{renderText(m)}</div>
                </div>
              </div>
            );
          })}
          {typingPeers.length > 0 && (
            <div className="chat-typing">
              {typingPeers.map((p) => p.name).join(', ')} {typingPeers.length === 1 ? 'is' : 'are'} typing…
            </div>
          )}
          <div ref={feedEndRef} />
        </div>

        <div className="chat-composer">
          <div className="chat-entity-row">
            {entitySuggestions.map((s) => (
              <button
                key={s.token}
                type="button"
                className="entity-chip is-suggest"
                disabled={isLocalProject || role === 'viewer'}
                onClick={() => {
                  setText((t) => (t ? `${t} ${s.token} ` : `${s.token} `));
                  notifyTyping();
                }}
              >
                {s.token}
              </button>
            ))}
          </div>
          <div className="chat-input-row">
            <input
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                notifyTyping();
              }}
              onKeyDown={(e) => e.key === 'Enter' && void send()}
              placeholder={isLocalProject ? 'Sign in with Google to chat' : role === 'viewer' ? 'Viewers cannot chat' : 'Message your team… use @part or #net:id'}
              aria-label="Team chat message"
              disabled={isLocalProject || role === 'viewer'}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={isLocalProject || !text.trim() || sending || role === 'viewer'}>
              {sending ? <Spinner small /> : <Icon name="send" size={13} />} Send
            </button>
          </div>
        </div>
      </aside>

      {diffCommit && (
        <div className="modal-backdrop" onClick={() => setDiffCommit(null)}>
          <div className="modal modal-wide commit-diff-modal" role="dialog" aria-modal="true" aria-label="Commit diff" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <b>{diffCommit.loading ? 'Loading diff…' : `Commit #${diffCommit.shortHash} · ${diffCommit.message}`}</b>
              <button type="button" className="mini-icon" onClick={() => setDiffCommit(null)} aria-label="Close diff"><Icon name="x" size={16} /></button>
            </div>
            {diffCommit.loading || diffLoading ? (
              <div className="empty-note"><Spinner small /> Loading diff…</div>
            ) : (
              <div className="commit-diff-body">
                <div className="commit-diff-meta">
                  <span>by {diffCommit.authorEmail}</span>
                  <span className="mono">{Number.isNaN(new Date(diffCommit.createdAt).getTime()) ? '' : new Date(diffCommit.createdAt).toLocaleString()}</span>
                  {diffCommit.tag && <span className="commit-tag">{diffCommit.tag}</span>}
                </div>
                <section className="diff-group">
                  <h4><Icon name="cube" size={13} /> DESIGN</h4>
                  <div className="diff-group-lines">
                    {(diffCommit.fullDiff?.design?.added ?? []).map((c: any) => <div key={`a-${c.id}`} className="diff-add mono">+ part {c.id} ({c.partId}){c.label ? ` "${c.label}"` : ''}</div>)}
                    {(diffCommit.fullDiff?.design?.removed ?? []).map((c: any) => <div key={`r-${c.id}`} className="diff-del mono">- part {c.id} ({c.partId})</div>)}
                    {(diffCommit.fullDiff?.design?.moved ?? []).map((c: any) => <div key={`m-${c.id}`} className="diff-mod mono">~ moved {c.id}: {JSON.stringify(c.from)} → {JSON.stringify(c.to)}</div>)}
                    {(diffCommit.fullDiff?.design?.modified ?? []).map((c: any) => <div key={`mod-${c.id}`} className="diff-mod mono">~ modified {c.id}</div>)}
                    {diffCommit.fullDiff?.design?.cadChanged && <div className="diff-mod mono">~ printable CAD plan changed</div>}
                    {!(diffCommit.fullDiff?.design?.added?.length) && !(diffCommit.fullDiff?.design?.removed?.length) && !(diffCommit.fullDiff?.design?.moved?.length) && !(diffCommit.fullDiff?.design?.modified?.length) && !diffCommit.fullDiff?.design?.cadChanged && <div className="muted small">No DESIGN changes</div>}
                  </div>
                </section>
                <section className="diff-group">
                  <h4><Icon name="wire" size={13} /> WIRE</h4>
                  <div className="diff-group-lines">
                    {(diffCommit.fullDiff?.wire?.added ?? []).map((n: any) => <div key={`na-${n.id}`} className="diff-add mono">+ net {n.id}: {(n.connections ?? []).join(' ↔ ')}</div>)}
                    {(diffCommit.fullDiff?.wire?.removed ?? []).map((n: any) => <div key={`nr-${n.id}`} className="diff-del mono">- net {n.id}: {(n.connections ?? []).join(' ↔ ')}</div>)}
                    {(diffCommit.fullDiff?.wire?.changed ?? []).map((n: any, i: number) => <div key={`nc-${n.id}-${i}`} className="diff-mod mono">~ {n.wire ? `wire ${n.id}` : `net ${n.id}`} reconnected</div>)}
                    {(diffCommit.fullDiff?.wire?.wiresAdded ?? []).map((w: any) => <div key={`wa-${w.id}`} className="diff-add mono">+ wire {w.id} ({w.color ?? 'blue'})</div>)}
                    {(diffCommit.fullDiff?.wire?.wiresRemoved ?? []).map((w: any) => <div key={`wr-${w.id}`} className="diff-del mono">- wire {w.id}</div>)}
                    {!(diffCommit.fullDiff?.wire?.added?.length) && !(diffCommit.fullDiff?.wire?.removed?.length) && !(diffCommit.fullDiff?.wire?.changed?.length) && !(diffCommit.fullDiff?.wire?.wiresAdded?.length) && !(diffCommit.fullDiff?.wire?.wiresRemoved?.length) && <div className="muted small">No WIRE changes</div>}
                  </div>
                </section>
                <section className="diff-group">
                  <h4><Icon name="code" size={13} /> CODE</h4>
                  {!(diffCommit.fullDiff?.code?.files?.length) && <div className="muted small">No CODE changes</div>}
                  {(diffCommit.fullDiff?.code?.files ?? []).map((f: any) => (
                    <div key={f.path} className="diff-file">
                      <div className="diff-file-head mono">
                        <span>{f.path}</span>
                        <span><i className="ok-text">+{f.added}</i> <i className="bad-text">-{f.removed}</i></span>
                      </div>
                      <div className="diff-panes">
                        <pre className="diff-pane mono">{f.before || '// (new file)'}</pre>
                        <pre className="diff-pane mono">{f.after || '// (deleted)'}</pre>
                      </div>
                      <div className="diff-unified mono">
                        {(f.unified ?? []).slice(0, 60).map((l: string, i: number) => (
                          <div key={i} className={l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : ''}>{l}</div>
                        ))}
                      </div>
                    </div>
                  ))}
                </section>
                <section className="diff-group">
                  <h4><Icon name="simulate" size={13} /> SIMULATE</h4>
                  <div className="muted small">{diffCommit.fullDiff?.sim?.summary ?? 'No simulation diff recorded.'}</div>
                </section>
                <div className="commit-diff-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void restore(diffCommit.id, diffCommit.shortHash)} disabled={isLocalProject || role === 'viewer' || restoringId === diffCommit.id}>
                    {restoringId === diffCommit.id ? 'Restoring…' : 'Restore this snapshot'}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setDiffCommit(null)}>Close</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
