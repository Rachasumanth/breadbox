import * as Y from 'yjs';
import { applyDocDiff, decodeUpdate, encodeUpdate, yDocToDoc, type PeerInfo } from '@breadbox/collab';
import type { ProjectDoc } from './types';

export type CollabStatus = 'connecting' | 'online' | 'offline' | 'off';

export interface CollabHandlers {
  onDoc: (doc: ProjectDoc) => void;
  onPeers: (peers: PeerInfo[]) => void;
  onStatus: (status: CollabStatus) => void;
}

/**
 * Browser-side Yjs collaboration client for a Breadbox project.
 * Local edits are diffed into granular Yjs updates and streamed over WebSocket; remote updates
 * are applied to the Y.Doc and surfaced as a merged ProjectDoc.
 */
export class CollabClient {
  private ydoc = new Y.Doc();
  private ws?: WebSocket;
  private base: ProjectDoc;
  private lastPushed: ProjectDoc;
  private applyingRemote = false;
  private closed = false;
  private reconnectTimer?: number;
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
    this.ydoc.on('update', (update: Uint8, origin: unknown) => {
      if (origin === 'local' && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'update', update: encodeUpdate(update) }));
      }
    });
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    this.handlers.onStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/collab/${encodeURIComponent(this.projectId)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.handlers.onStatus('online');
      ws.send(JSON.stringify({ type: 'presence', name: this.name, selection: null }));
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
        this.applyingRemote = true;
        Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
        const serverDoc = yDocToDoc(this.ydoc, this.base);
        if (Object.keys(serverDoc.components).length === 0 && Object.keys(this.base.components).length > 0) {
          // Server room is empty while local has content → seed it with local document
          this.applyingRemote = false;
          this.pushDoc(this.lastPushed);
          this.handlers.onPeers(msg.peers ?? []);
          return;
        }
        this.base = serverDoc;
        this.lastPushed = serverDoc;
        this.handlers.onDoc(serverDoc);
        this.applyingRemote = false;
        this.handlers.onPeers(msg.peers ?? []);
      } else if (msg.type === 'update') {
        this.applyingRemote = true;
        Y.applyUpdate(this.ydoc, decodeUpdate(msg.update), 'remote');
        const doc = yDocToDoc(this.ydoc, this.base);
        this.lastPushed = doc;
        this.handlers.onDoc(doc);
        this.applyingRemote = false;
      } else if (msg.type === 'presence') {
        this.handlers.onPeers(msg.peers ?? []);
      }
    };
  }

  /** Push local document changes into the shared Y.Doc (no-op when nothing changed). */
  pushDoc(doc: ProjectDoc): void {
    if (this.applyingRemote || this.closed) return;
    const changed = applyDocDiff(this.ydoc, this.lastPushed, doc, 'local');
    if (changed) this.lastPushed = doc;
  }

  setSelection(selection: string | null): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'presence', name: this.name, selection }));
    }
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
