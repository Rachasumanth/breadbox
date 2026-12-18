import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { applyDocDiff, decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc, type PeerInfo } from '@breadbox/collab';
import type { ProjectDoc } from './types';

export type CollabStatus = 'connecting' | 'online' | 'offline' | 'off';

export interface CollabHandlers {
  onDoc: (doc: ProjectDoc) => void;
  onPeers: (peers: PeerInfo[]) => void;
  onStatus: (status: CollabStatus) => void;
  onEvent?: (event: any) => void;
}

export interface PresencePatch {
  selection?: string | null;
  tab?: string;
  activeFile?: string;
  cursor?: { x: number; y: number } | null;
  typing?: boolean;
  name?: string;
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
  private reconnectTimer?: number;
  private localDirty = false;
  private presence: PresencePatch = {};
  private peerId?: string;
  private pushingDoc = false;
  readonly name: string;

  constructor(
    private projectId: string,
    initialDoc: ProjectDoc,
    private handlers: CollabHandlers,
  ) {
    this.base = initialDoc;
    this.lastPushed = initialDoc;
    this.name = localStorage.getItem('breadbox-name') || `Student-${Math.floor(100 + Math.random() * 900)}`;
    localStorage.setItem('breadbox-name', this.name);
    this.awareness = new Awareness(this.ydoc);
    this.awareness.setLocalStateField('user', { name: this.name, color: '#ff5500' });
    this.attachDocListeners();
    this.connect();
  }

  private attachDocListeners(): void {
    this.ydoc.on('update', (update: Uint8, origin: unknown) => {
      if (origin !== 'remote' && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'update', update: encodeUpdate(update) }));
      }
      if (origin !== 'remote' && !this.pushingDoc) this.syncTextsToDoc();
    });
    this.awareness.on('update', ({ added, updated, removed }: any, origin: unknown) => {
      if (origin === 'remote') return;
      if (this.ws?.readyState === WebSocket.OPEN) {
        const changed = [...added, ...updated, ...removed];
        if (changed.length > 0) {
          try {
            this.ws.send(JSON.stringify({ type: 'awareness', update: encodeUpdate(encodeAwarenessUpdate(this.awareness, changed)) }));
          } catch {
            /* ignore */
          }
        }
      }
    });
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

  private connect(): void {
    if (this.closed) return;
    this.handlers.onStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/collab/${encodeURIComponent(this.projectId)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.handlers.onStatus('online');
      ws.send(JSON.stringify({ type: 'presence', name: this.name, selection: null, ...this.presence }));
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.handlers.onStatus('offline');
      this.reconnectTimer = window.setTimeout(() => this.connect(), 2000);
    };
    ws.onerror = () => {
      /* close handler reconnects */
    };
    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.type === 'sync') {
        if (msg.you?.id) this.peerId = msg.you.id;
        this.applyingRemote = true;
        Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
        const serverDoc = yDocToDoc(this.ydoc, this.base);
        if (Object.keys(serverDoc.components).length === 0 && Object.keys(this.base.components).length > 0) {
          // Server room is empty while local has content → seed it with local document
          this.applyingRemote = false;
          this.pushDoc(this.lastPushed);
          this.emitPeers(msg.peers);
          return;
        }
        this.base = serverDoc;
        this.lastPushed = serverDoc;
        this.handlers.onDoc(serverDoc);
        this.applyingRemote = false;
        this.emitPeers(msg.peers);
        // Merge any offline edits made while disconnected into the shared Y.Doc.
        if (this.localDirty && this.ws?.readyState === WebSocket.OPEN) {
          const update = encodeUpdate(Y.encodeStateAsUpdate(this.ydoc));
          this.ws.send(JSON.stringify({ type: 'update', update }));
          this.localDirty = false;
        }
      } else if (msg.type === 'update') {
        this.applyingRemote = true;
        Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
        const doc = yDocToDoc(this.ydoc, this.base);
        this.lastPushed = doc;
        this.handlers.onDoc(doc);
        this.applyingRemote = false;
      } else if (msg.type === 'replace') {
        // Server rollback / snapshot restore: replace the local CRDT state.
        this.applyingRemote = true;
        const doc = msg.doc as ProjectDoc;
        this.ydoc.destroy();
        this.ydoc = new Y.Doc();
        this.awareness = new Awareness(this.ydoc);
        this.awareness.setLocalStateField('user', { name: this.name, color: '#ff5500' });
        docToYDoc(doc, this.ydoc);
        this.attachDocListeners();
        this.base = doc;
        this.lastPushed = doc;
        this.handlers.onDoc(doc);
        this.applyingRemote = false;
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
      if (changed) {
        this.lastPushed = doc;
        this.localDirty = true;
      } else {
        this.lastPushed = doc;
      }
    } finally {
      this.pushingDoc = false;
    }
  }

  setSelection(selection: string | null): void {
    this.setPresence({ selection });
  }

  setPresence(patch: PresencePatch): void {
    this.presence = { ...this.presence, ...patch };
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'presence', name: patch.name ?? this.name, ...this.presence }));
    }
  }

  setCursor(cursor: { x: number; y: number } | null): void {
    this.setPresence({ cursor });
  }

  get online(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.handlers.onStatus('off');
    this.ydoc.destroy();
  }
}

type Uint8 = Uint8Array;
