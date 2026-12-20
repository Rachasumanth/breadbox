// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import * as Y from 'yjs';
import { decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc } from '@breadbox/collab';
import type { ProjectDoc } from '@breadbox/schema';

export interface PeerInfo {
  id: string;
  name: string;
  email?: string | null;
  color: string;
  role?: 'owner' | 'editor' | 'viewer';
  selection?: string | null;
  tab?: string;
  activeFile?: string;
  cursor?: { x: number; y: number } | null;
  typing?: boolean;
  userId?: string;
}

interface Room {
  projectId: string;
  ydoc: Y.Doc;
  clients: Map<WebSocket, PeerInfo>;
  saveTimer?: ReturnType<typeof setTimeout>;
  idleTimer?: ReturnType<typeof setTimeout>;
  dirty: boolean;
}

export interface CollabHubOptions {
  getProject: (projectId: string) => ProjectDoc | undefined;
  saveProject: (projectId: string, doc: ProjectDoc) => void;
  saveDebounceMs?: number;
  /** Destroy and remove idle rooms (0 connected clients) after this TTL. Defaults to 5 minutes. */
  idleRoomTtlMs?: number;
  /** Server-side WebSocket auth: project membership (guest sessions allowed). Return null to reject. */
  authenticate?: (req: IncomingMessage, projectId: string) => { user?: { id: string; email?: string | null; name?: string | null }; role: 'owner' | 'editor' | 'viewer' } | null;
}

const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee'];
const DEFAULT_IDLE_ROOM_TTL_MS = 5 * 60 * 1000;
const MAX_WS_PAYLOAD_BYTES = 4 * 1024 * 1024;

export function attachCollab(app: FastifyInstance, opts: CollabHubOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES });
  const rooms = new Map<string, Room>();
  const saveDebounceMs = opts.saveDebounceMs ?? 400;
  const idleRoomTtlMs = opts.idleRoomTtlMs ?? DEFAULT_IDLE_ROOM_TTL_MS;
  let closed = false;

  function clearRoomTimers(room: Room) {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = undefined;
    }
    if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = undefined;
    }
  }

  function destroyRoom(projectId: string, flush = false) {
    const room = rooms.get(projectId);
    if (!room) return;
    if (flush && room.dirty) saveRoomNow(room);
    clearRoomTimers(room);
    for (const ws of room.clients.keys()) {
      try {
        ws.close(1001, 'room-closed');
      } catch {
        /* ignore */
      }
    }
    room.clients.clear();
    rooms.delete(projectId);
    try {
      room.ydoc.destroy();
    } catch {
      /* ignore */
    }
  }

  function scheduleIdleCleanup(room: Room) {
    if (room.idleTimer) clearTimeout(room.idleTimer);
    if (idleRoomTtlMs <= 0) {
      destroyRoom(room.projectId, false);
      return;
    }
    room.idleTimer = setTimeout(() => {
      room.idleTimer = undefined;
      if (room.clients.size === 0) destroyRoom(room.projectId, true);
    }, idleRoomTtlMs);
    room.idleTimer.unref?.();
  }

  function getRoom(projectId: string): Room {
    let room = rooms.get(projectId);
    if (!room) {
      const doc = opts.getProject(projectId);
      const ydoc = doc ? docToYDoc(doc) : new Y.Doc();
      room = { projectId, ydoc, clients: new Map(), dirty: false };
      rooms.set(projectId, room);
    } else if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = undefined;
    }
    return room;
  }

  function saveRoomNow(room: Room) {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = undefined;
    }
    room.dirty = false;
    const base = opts.getProject(room.projectId);
    if (!base) return;
    const doc = yDocToDoc(room.ydoc, base);
    doc.meta.rev = (base.meta.rev ?? 0) + 1;
    doc.meta.updatedAt = new Date().toISOString();
    opts.saveProject(room.projectId, doc);
  }

  function broadcast(room: Room, msg: unknown, except?: WebSocket) {
    const data = JSON.stringify(msg);
    for (const ws of room.clients.keys()) {
      if (ws === except) continue;
      if (ws.readyState === ws.OPEN) ws.send(data);
    }
  }

  function broadcastPresence(room: Room) {
    broadcast(room, { type: 'presence', peers: [...room.clients.values()] });
  }

  function scheduleSave(room: Room) {
    room.dirty = true;
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = setTimeout(() => {
      room.saveTimer = undefined;
      if (room.dirty) saveRoomNow(room);
    }, saveDebounceMs);
  }

  const onUpgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    try {
      const url = new URL(req.url ?? '', 'http://localhost');
      const m = /^\/collab\/([^/]+)$/.exec(url.pathname);
      if (!m) return;
      const projectId = decodeURIComponent(m[1]);
      let auth: { user?: { id: string; email?: string | null; name?: string | null }; role: 'owner' | 'editor' | 'viewer' } | null = null;
      if (opts.authenticate) {
        auth = opts.authenticate(req, projectId);
        if (!auth) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws, projectId, auth ?? { role: 'owner' });
      });
    } catch {
      socket.destroy();
    }
  };
  app.server.on('upgrade', onUpgrade);

  function handleConnection(ws: WebSocket, projectId: string, auth: { user?: { id: string; email?: string | null; name?: string | null }; role: 'owner' | 'editor' | 'viewer' }) {
    const room = getRoom(projectId);
    // If the same verified user reconnects while a zombie socket is still registered,
    // replace the stale connection so presence never inflates with duplicates.
    if (auth.user?.id) {
      for (const [oldWs, oldPeer] of [...room.clients.entries()]) {
        if (oldWs !== ws && oldPeer.userId === auth.user.id) {
          room.clients.delete(oldWs);
          try {
            oldWs.close(4000, 'replaced-by-reconnect');
          } catch {
            /* ignore */
          }
        }
      }
    }
    const peer: PeerInfo = {
      id: Math.random().toString(36).slice(2, 10),
      name: auth.user?.name ?? auth.user?.email?.split('@')[0] ?? 'Student',
      email: auth.user?.email ?? null,
      userId: auth.user?.id,
      role: auth.role,
      color: COLORS[room.clients.size % COLORS.length],
      tab: 'design',
    };
    room.clients.set(ws, peer);

    // Send full state + current peers
    ws.send(
      JSON.stringify({
        type: 'sync',
        projectId,
        update: encodeUpdate(Y.encodeStateAsUpdate(room.ydoc)),
        peers: [...room.clients.values()],
        you: peer,
      }),
    );
    broadcastPresence(room);

    ws.on('message', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'update' && typeof msg.update === 'string') {
        if (auth.role === 'viewer') return; // server-side read-only enforcement
        try {
          const bytes = decodeUpdate(msg.update);
          Y.applyUpdate(room.ydoc, bytes, ws);
          broadcast(room, { type: 'update', update: msg.update }, ws);
          scheduleSave(room);
        } catch {
          /* ignore malformed update */
        }
      } else if (msg.type === 'awareness' && typeof msg.update === 'string') {
        broadcast(room, { type: 'awareness', update: msg.update }, ws);
      } else if (msg.type === 'presence') {
        if (typeof msg.name === 'string' && msg.name.trim()) peer.name = msg.name.trim().slice(0, 32);
        if (typeof msg.color === 'string') peer.color = msg.color.slice(0, 16);
        if (msg.selection === null || typeof msg.selection === 'string') peer.selection = msg.selection;
        if (typeof msg.tab === 'string') peer.tab = msg.tab.slice(0, 16);
        if (typeof msg.activeFile === 'string') peer.activeFile = msg.activeFile.slice(0, 160);
        if (msg.cursor === null || (msg.cursor && Number.isFinite(msg.cursor.x) && Number.isFinite(msg.cursor.y))) peer.cursor = msg.cursor;
        if (typeof msg.typing === 'boolean') peer.typing = msg.typing;
        broadcastPresence(room);
      }
    });

    ws.on('close', () => {
      room.clients.delete(ws);
      broadcastPresence(room);
      if (room.clients.size === 0) {
        if (room.saveTimer) {
          clearTimeout(room.saveTimer);
          room.saveTimer = undefined;
          if (room.dirty) saveRoomNow(room);
        }
        scheduleIdleCleanup(room);
      }
    });
    ws.on('error', () => {
      /* close handler cleans up */
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    app.server.off('upgrade', onUpgrade);
    for (const projectId of [...rooms.keys()]) {
      destroyRoom(projectId, true);
    }
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        /* ignore */
      }
    }
    wss.close();
  }

  app.addHook('onClose', async () => {
    close();
  });

  return {
    rooms,
    wss,
    flush: (projectId: string) => {
      const room = rooms.get(projectId);
      if (room && (room.dirty || room.saveTimer)) saveRoomNow(room);
    },
    evictRoom: (projectId: string) => {
      destroyRoom(projectId, false);
    },
    broadcastEvent: (projectId: string, event: unknown) => {
      const room = rooms.get(projectId);
      if (room) broadcast(room, event);
    },
    applyDoc: (projectId: string, doc: ProjectDoc) => {
      const room = rooms.get(projectId);
      if (!room) return;
      const fresh = new Y.Doc();
      docToYDoc(doc, fresh);
      room.ydoc.destroy();
      room.ydoc = fresh;
      room.dirty = false;
      if (room.saveTimer) {
        clearTimeout(room.saveTimer);
        room.saveTimer = undefined;
      }
      broadcast(room, { type: 'replace', projectId, doc });
    },
    onlineUserIds: (projectId: string): string[] => {
      const room = rooms.get(projectId);
      if (!room) return [];
      return [...room.clients.values()].map((p) => p.userId).filter(Boolean) as string[];
    },
    close,
  };
}
