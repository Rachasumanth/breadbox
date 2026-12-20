import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { applyDocDiff, decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc } from '@breadbox/collab';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import { attachCollab } from './collab.js';

function nextMessage(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('timeout waiting for ws message'));
    }, timeoutMs);
    const onMsg = (raw: any) => {
      const msg = JSON.parse(String(raw));
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('collaboration WebSocket hub (Yjs)', () => {
  it('syncs two clients, relays updates, broadcasts presence and persists the merged document', async () => {
    const app = Fastify();
    let stored: ProjectDoc = getTemplate('weather-station')!;
    let saves = 0;
    attachCollab(app, {
      getProject: () => stored,
      saveProject: (_id, doc) => {
        stored = doc;
        saves++;
      },
      saveDebounceMs: 50,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as any;
    const url = `ws://127.0.0.1:${address.port}/collab/test-project`;

    const wsA = new WebSocket(url);
    const syncA = await nextMessage(wsA, (m) => m.type === 'sync');
    expect(syncA.projectId).toBe('test-project');
    expect(syncA.update).toBeTruthy();

    const wsB = new WebSocket(url);
    const syncB = await nextMessage(wsB, (m) => m.type === 'sync');
    // Presence: A gets notified when B joins
    await nextMessage(wsA, (m) => m.type === 'presence' && m.peers.length === 2);

    // Client A: build a Y.Doc from server state, apply a local edit, send update
    const docA = new Y.Doc();
    Y.applyUpdate(docA, decodeUpdate(syncB.update), 'remote');
    const base = yDocToDoc(docA, getTemplate('weather-station')!);
    const next = structuredClone(base);
    next.components.oled.transform.position = [77, -10, 0];
    next.firmware.files[next.firmware.entry] += '\n// collab edit\n';
    const updates: Uint8Array[] = [];
    docA.on('update', (u, origin) => {
      if (origin === 'local') updates.push(u);
    });
    applyDocDiff(docA, base, next, 'local');
    expect(updates.length).toBeGreaterThan(0);

    // Client B: expects to receive the update
    const updatePromise = nextMessage(wsB, (m) => m.type === 'update');
    for (const u of updates) wsA.send(JSON.stringify({ type: 'update', update: encodeUpdate(u) }));
    const relayed = await updatePromise;

    const docB = new Y.Doc();
    Y.applyUpdate(docB, decodeUpdate(syncB.update), 'remote');
    Y.applyUpdate(docB, decodeUpdate(relayed.update), 'remote');
    const merged = yDocToDoc(docB, getTemplate('weather-station')!);
    expect(merged.components.oled.transform.position).toEqual([77, -10, 0]);
    expect(merged.firmware.files[merged.firmware.entry]).toContain('// collab edit');

    // Presence rename
    const presencePromise = nextMessage(wsA, (m) => m.type === 'presence' && m.peers.some((p: any) => p.name === 'Asha'));
    wsB.send(JSON.stringify({ type: 'presence', name: 'Asha', selection: 'oled' }));
    const presence = await presencePromise;
    expect(presence.peers.find((p: any) => p.name === 'Asha').selection).toBe('oled');

    // Server persists the merged document after the debounce
    await new Promise((r) => setTimeout(r, 200));
    expect(saves).toBeGreaterThanOrEqual(1);
    expect(stored.components.oled.transform.position).toEqual([77, -10, 0]);
    expect(stored.meta.rev).toBeGreaterThan(0);

    wsA.close();
    wsB.close();
    await app.close();
  }, 15_000);

  it('rejects unauthenticated upgrades, enforces viewer read-only, and cleans up idle rooms', async () => {
    const app = Fastify();
    const stored: ProjectDoc = structuredClone(getTemplate('weather-station')!);
    const hub = attachCollab(app, {
      getProject: () => stored,
      saveProject: () => {},
      saveDebounceMs: 25,
      idleRoomTtlMs: 80,
      authenticate: (req) => {
        const url = new URL(req.url ?? '', 'http://localhost');
        const role = url.searchParams.get('role');
        if (role === 'viewer') return { user: { id: 'viewer-1', name: 'Viewer' }, role: 'viewer' };
        if (role === 'editor') return { user: { id: 'editor-1', name: 'Editor' }, role: 'editor' };
        return null;
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as any;
    const base = `ws://127.0.0.1:${address.port}/collab/idle-project`;

    // Unauthenticated upgrade is rejected with 401
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(base);
        ws.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => reject(new Error('should not open unauthenticated ws')));
        ws.on('error', () => {});
      }),
    ).resolves.toBeUndefined();

    // Viewer connects, room is created, update from viewer is NOT relayed to editor
    const viewerWs = new WebSocket(`${base}?role=viewer`);
    const viewerSync = await nextMessage(viewerWs, (m) => m.type === 'sync');
    const editorWs = new WebSocket(`${base}?role=editor`);
    await nextMessage(editorWs, (m) => m.type === 'sync');
    expect(hub.rooms.size).toBe(1);

    let editorReceivedUpdate = false;
    editorWs.on('message', (raw) => {
      if (JSON.parse(String(raw)).type === 'update') editorReceivedUpdate = true;
    });
    viewerWs.send(JSON.stringify({ type: 'update', update: viewerSync.update }));
    await new Promise((r) => setTimeout(r, 60));
    expect(editorReceivedUpdate).toBe(false);

    // After both clients disconnect, idle room is evicted automatically
    viewerWs.close();
    editorWs.close();
    await new Promise((r) => setTimeout(r, 200));
    expect(hub.rooms.size).toBe(0);

    // Explicit evictRoom cleans up immediately
    const ws2 = new WebSocket(`${base}?role=editor`);
    await nextMessage(ws2, (m) => m.type === 'sync');
    expect(hub.rooms.size).toBe(1);
    hub.evictRoom('idle-project');
    expect(hub.rooms.size).toBe(0);

    await app.close();
  }, 15_000);
});
