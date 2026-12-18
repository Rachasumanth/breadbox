// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import * as Y from 'yjs';
import { decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc } from '@breadbox/collab';
import type { ProjectDoc } from '@breadbox/schema';

export interface PeerInfo {
  id: string;
  name: string;
  color: string;
  selection?: string | null;
}

interface Room {
  projectId: string;
  ydoc: Y.Doc;
  clients: Map<WebSocket, PeerInfo>;
  saveTimer?: ReturnType<typeof setTimeout>;
  dirty: boolean;
}

export interface CollabHubOptions {
  getProject: (projectId: string) => ProjectDoc | undefined;
  saveProject: (projectId: string, doc: ProjectDoc) => void;
  saveDebounceMs?: number;
}

const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee'];

export function attachCollab(app: FastifyInstance, opts: CollabHubOptions) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Room>();
  const saveDebounceMs = opts.saveDebounceMs ?? 400;

  function getRoom(projectId: string): Room {
    let room = rooms.get(projectId);
    if (!room) {
      const doc = opts.getProject(projectId);
      const ydoc = doc ? docToYDoc(doc) : new Y.Doc();
      room = { projectId, ydoc, clients: new Map(), dirty: false };
      rooms.set(projectId, room);
    }
    return room;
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
      if (!room.dirty) return;
      room.dirty = false;
      const base = opts.getProject(room.projectId);
      if (!base) return;
      const doc = yDocToDoc(room.ydoc, base);
      doc.meta.rev = (base.meta.rev ?? 0) + 1;
      doc.meta.updatedAt = new Date().toISOString();
      opts.saveProject(room.projectId, doc);
    }, saveDebounceMs);
  }

  app.server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '', 'http://localhost');
      const m = /^\/collab\/([^/]+)$/.exec(url.pathname);
      if (!m) return;
      const projectId = decodeURIComponent(m[1]);
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws, projectId);
      });
    } catch {
      socket.destroy();
    }
  });

  function handleConnection(ws: WebSocket, projectId: string) {
    const room = getRoom(projectId);
    const peer: PeerInfo = {
      id: Math.random().toString(36).slice(2, 10),
      name: 'Student',
      color: COLORS[room.clients.size % COLORS.length],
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
        try {
          const bytes = decodeUpdate(msg.update);
          Y.applyUpdate(room.ydoc, bytes, ws);
          broadcast(room, { type: 'update', update: msg.update }, ws);
          scheduleSave(room);
        } catch {
          /* ignore malformed update */
        }
      } else if (msg.type === 'presence') {
        if (typeof msg.name === 'string' && msg.name.trim()) peer.name = msg.name.trim().slice(0, 32);
        if (typeof msg.color === 'string') peer.color = msg.color.slice(0, 16);
        if (msg.selection === null || typeof msg.selection === 'string') peer.selection = msg.selection;
        broadcastPresence(room);
      }
    });

    ws.on('close', () => {
      room.clients.delete(ws);
      broadcastPresence(room);
      if (room.clients.size === 0 && room.saveTimer) {
        clearTimeout(room.saveTimer);
        room.saveTimer = undefined;
        if (room.dirty) {
          room.dirty = false;
          const base = opts.getProject(room.projectId);
          if (base) {
            const doc = yDocToDoc(room.ydoc, base);
            doc.meta.rev = (base.meta.rev ?? 0) + 1;
            doc.meta.updatedAt = new Date().toISOString();
            opts.saveProject(room.projectId, doc);
          }
        }
      }
    });
    ws.on('error', () => {
      /* close handler cleans up */
    });
  }

  return {
    rooms,
    wss,
    close: () => {
      for (const room of rooms.values()) if (room.saveTimer) clearTimeout(room.saveTimer);
      wss.close();
    },
  };
}
