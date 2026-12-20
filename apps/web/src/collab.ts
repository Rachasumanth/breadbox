import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { applyDocDiff, decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc, type PeerInfo } from '@breadbox/collab';
import type { ProjectDoc } from './types';
import { safeLocalStorageGet, safeLocalStorageSet } from './ui/hooks';

export type CollabStatus = 'connecting' | 'online' | 'offline' | 'off';

export interface CollabHandlers {
  onDoc: (doc: ProjectDoc) => void;
  onPeers: (peers: PeerInfo[]) => void;
  onStatus: (status: CollabStatus) => void;
  onEvent?: (event: any) => void;
  onError?: (error: Error) => void;
}

export interface PresencePatch {
  selection?: string | null;
  tab?: string;
  activeFile?: string;
  cursor?: { x: number; y: number } | null;
  typing?: boolean;
  name?: string;
}

export const COLLAB_RECONNECT_BASE_MS = 1000;
export const COLLAB_RECONNECT_MAX_MS = 30_000;
const PERMANENT_CLOSE_CODES = new Set([1008, 4401, 4403]);

/** Exponential reconnect delay with bounded cap (plus optional deterministic jitter factor in [0, 1]). */
export function computeReconnectDelayMs(attempt: number, jitter = Math.random()): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 16));
  const exp = Math.min(COLLAB_RECONNECT_MAX_MS, COLLAB_RECONNECT_BASE_MS * 2 ** safeAttempt);
  const clampedJitter = Math.max(0, Math.min(1, Number.isFinite(jitter) ? jitter : 0));
  const delta = Math.min(1000, exp * 0.2) * clampedJitter;
  return Math.min(COLLAB_RECONNECT_MAX_MS, Math.round(exp + delta));
}

/**
 * Browser-side Yjs collaboration client for a Breadbox project.
 * Local edits are diffed into granular Yjs updates and streamed over WebSocket; remote updates
 * are applied to the Y.Doc and surfaced as a merged ProjectDoc.
 */
export class CollabClient {
  private ydoc = new Y.Doc();
  private awareness: Awareness;
  private ws?: WebSocket;
  private base: ProjectDoc;
  private lastPushed: ProjectDoc;
  private applyingRemote = false;
  private closed = false;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectAttempt = 0;
  private localDirty = false;
  private presence: PresencePatch = {};
  private peerId?: string;
  private pushingDoc = false;
  private docUpdateHandler?: (update: Uint8Array, origin: unknown) => void;
  private awarenessUpdateHandler?: (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => void;
  readonly name: string;

  constructor(
    private projectId: string,
    initialDoc: ProjectDoc,
    private handlers: CollabHandlers,
  ) {
    this.base = initialDoc;
    this.lastPushed = initialDoc;
    this.name = safeLocalStorageGet('breadbox-name') || `Student-${Math.floor(100 + Math.random() * 900)}`;
    safeLocalStorageSet('breadbox-name', this.name);
    this.awareness = new Awareness(this.ydoc);
    this.awareness.setLocalStateField('user', { name: this.name, color: '#ff5500' });
    this.attachDocListeners();
    this.connect();
  }

  private safeSend(payload: Record<string, unknown>): boolean {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private detachDocListeners(): void {
    if (this.docUpdateHandler) {
      this.ydoc.off('update', this.docUpdateHandler);
      this.docUpdateHandler = undefined;
    }
    if (this.awarenessUpdateHandler) {
      this.awareness.off('update', this.awarenessUpdateHandler);
      this.awarenessUpdateHandler = undefined;
    }
  }

  private attachDocListeners(): void {
    this.detachDocListeners();
    this.docUpdateHandler = (update: Uint8Array, origin: unknown) => {
      if (this.closed) return;
      if (origin !== 'remote') {
        this.safeSend({ type: 'update', update: encodeUpdate(update) });
        if (!this.pushingDoc) this.syncTextsToDoc();
      }
    };
    this.awarenessUpdateHandler = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (this.closed || origin === 'remote') return;
      const changed = [...added, ...updated, ...removed];
      if (changed.length > 0) {
        try {
          this.safeSend({ type: 'awareness', update: encodeUpdate(encodeAwarenessUpdate(this.awareness, changed)) });
        } catch {
          /* ignore */
        }
      }
    };
    this.ydoc.on('update', this.docUpdateHandler);
    this.awareness.on('update', this.awarenessUpdateHandler);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private detachWs(): void {
    const ws = this.ws;
    this.ws = undefined;
    if (!ws) return;
    ws.onopen = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    try {
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    } catch {
      /* ignore */
    }
  }

  private syncTextsToDoc(): void {
    if (this.applyingRemote || this.closed || this.pushingDoc) return;
    const texts = this.ydoc.getMap<Y.Text>('fileTexts');
    if (texts.size === 0) return;
    const prev = this.lastPushed.firmware.files ?? {};
    const files: Record<string, string> = {};
    // Keep existing key order first to avoid spurious re-renders.
    for (const k of Object.keys(prev)) if (texts.has(k)) files[k] = texts.get(k)!.toString();
    texts.forEach((t, k) => {
      if (!(k in files)) files[k] = t.toString();
    });
    let changed = Object.keys(files).length !== Object.keys(prev).length;
    if (!changed) {
      for (const k of Object.keys(files)) {
        if (files[k] !== prev[k]) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    const next: ProjectDoc = { ...this.lastPushed, firmware: { ...this.lastPushed.firmware, files } };
    this.lastPushed = next;
    this.localDirty = true;
    this.handlers.onDoc(next);
  }

  getYDoc(): Y.Doc {
    return this.ydoc;
  }

  getAwareness(): Awareness {
    return this.awareness;
  }

  getFileText(path: string, seed?: string): Y.Text {
    const texts = this.ydoc.getMap<Y.Text>('fileTexts');
    let text = texts.get(path);
    if (!text) {
      text = new Y.Text();
      if (seed) text.insert(0, seed);
      texts.set(path, text);
    }
    return text;
  }

  private emitPeers(list: PeerInfo[] | undefined): void {
    this.handlers.onPeers((list ?? []).filter((p) => p.id !== this.peerId));
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== undefined) return;
    const delay = computeReconnectDelayMs(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delay);
  }

  private connect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    this.detachWs();
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      this.handlers.onStatus('offline');
      return;
    }
    this.handlers.onStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${proto}://${window.location.host}/collab/${encodeURIComponent(this.projectId)}`);
    } catch (err) {
      this.handlers.onStatus('offline');
      this.handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      this.reconnectAttempt = 0;
      this.handlers.onStatus('online');
      this.safeSend({ type: 'presence', name: this.name, selection: null, ...this.presence });
    };
    ws.onclose = (ev) => {
      if (this.ws === ws) this.detachWs();
      else {
        ws.onopen = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
      }
      if (this.closed) return;
      if (ev && PERMANENT_CLOSE_CODES.has(ev.code)) {
        this.handlers.onStatus('off');
        this.handlers.onError?.(new Error(ev.reason || `Collaboration access denied (${ev.code})`));
        return;
      }
      this.handlers.onStatus('offline');
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      if (this.closed || this.ws !== ws) return;
      this.handlers.onError?.(new Error('Collaboration WebSocket error'));
      /* close handler reconnects cleanly */
    };
    ws.onmessage = (ev) => {
      if (this.closed || this.ws !== ws) return;
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'sync') {
        if (typeof msg.update !== 'string') return;
        if (msg.you?.id) this.peerId = msg.you.id;
        let shouldSeed = false;
        this.applyingRemote = true;
        try {
          Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
          const serverDoc = yDocToDoc(this.ydoc, this.base);
          if (Object.keys(serverDoc.components).length === 0 && Object.keys(this.base.components).length > 0) {
            shouldSeed = true;
          } else {
            this.base = serverDoc;
            this.lastPushed = serverDoc;
            this.handlers.onDoc(serverDoc);
          }
        } catch (err) {
          this.handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
          return;
        } finally {
          this.applyingRemote = false;
        }
        if (shouldSeed) {
          // Server room is empty while local has content → seed it with local document
          this.pushDoc(this.lastPushed);
          this.emitPeers(msg.peers);
          return;
        }
        this.emitPeers(msg.peers);
        // Merge any offline edits made while disconnected into the shared Y.Doc.
        if (this.localDirty && this.ws?.readyState === WebSocket.OPEN) {
          const update = encodeUpdate(Y.encodeStateAsUpdate(this.ydoc));
          if (this.safeSend({ type: 'update', update })) this.localDirty = false;
        }
      } else if (msg.type === 'update') {
        if (typeof msg.update !== 'string') return;
        this.applyingRemote = true;
        try {
          Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
          const doc = yDocToDoc(this.ydoc, this.base);
          this.lastPushed = doc;
          this.handlers.onDoc(doc);
        } catch (err) {
          this.handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
        } finally {
          this.applyingRemote = false;
        }
      } else if (msg.type === 'replace') {
        if (!msg.doc || typeof msg.doc !== 'object') return;
        // Server rollback / snapshot restore: replace the local CRDT state.
        this.applyingRemote = true;
        try {
          const doc = msg.doc as ProjectDoc;
          this.detachDocListeners();
          this.awareness.destroy();
          this.ydoc.destroy();
          this.ydoc = new Y.Doc();
          this.awareness = new Awareness(this.ydoc);
          this.awareness.setLocalStateField('user', { name: this.name, color: '#ff5500' });
          docToYDoc(doc, this.ydoc);
          this.attachDocListeners();
          this.base = doc;
          this.lastPushed = doc;
          this.handlers.onDoc(doc);
        } catch (err) {
          this.handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
        } finally {
          this.applyingRemote = false;
        }
      } else if (msg.type === 'presence') {
        this.emitPeers(msg.peers);
      } else if (msg.type === 'awareness' && typeof msg.update === 'string') {
        try {
          applyAwarenessUpdate(this.awareness, decodeUpdate(msg.update), 'remote');
        } catch {
          /* ignore malformed awareness */
        }
      } else if (msg.type === 'chat' || msg.type === 'commit' || msg.type === 'members') {
        this.handlers.onEvent?.(msg);
      }
    };
  }

  /** Push local document changes into the shared Y.Doc (no-op when nothing changed). */
  pushDoc(doc: ProjectDoc): void {
    if (this.applyingRemote || this.closed) return;
    const before = this.lastPushed;
    this.pushingDoc = true;
    try {
      const changed = applyDocDiff(this.ydoc, before, doc, 'local');
      this.lastPushed = doc;
      if (changed) this.localDirty = true;
    } finally {
      this.pushingDoc = false;
    }
  }

  setSelection(selection: string | null): void {
    this.setPresence({ selection });
  }

  setPresence(patch: PresencePatch): void {
    if (this.closed) return;
    this.presence = { ...this.presence, ...patch };
    this.safeSend({ type: 'presence', name: patch.name ?? this.name, ...this.presence });
  }

  setCursor(cursor: { x: number; y: number } | null): void {
    this.setPresence({ cursor });
  }

  get online(): boolean {
    return !this.closed && this.ws?.readyState === WebSocket.OPEN;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearReconnectTimer();
    this.detachWs();
    this.detachDocListeners();
    try {
      this.awareness.destroy();
    } catch {
      /* ignore */
    }
    try {
      this.ydoc.destroy();
    } catch {
      /* ignore */
    }
    this.handlers.onStatus('off');
  }
}
