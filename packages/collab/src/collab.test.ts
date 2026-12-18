import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { applyDocDiff, decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc } from './index.js';

describe('Yjs document mapping', () => {
  it('round-trips a ProjectDoc through a Y.Doc', () => {
    const doc = getTemplate('line-follower')!;
    const ydoc = docToYDoc(doc);
    const out = yDocToDoc(ydoc, doc);
    expect(out.components).toEqual(doc.components);
    expect(out.nets).toEqual(doc.nets);
    expect(out.wires).toEqual(doc.wires);
    expect(out.firmware).toEqual(doc.firmware);
    expect(out.meta.name).toBe(doc.meta.name);
  });

  it('syncs granular edits between two peers (add component, move, wire, firmware edit)', () => {
    const base = getTemplate('weather-station')!;
    const docA = structuredClone(base);
    const ydocA = docToYDoc(docA);
    const ydocB = new Y.Doc();

    // Initial full sync
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA));

    // Peer A edits: move OLED, add buzzer? (already exists) add new LED + net + firmware change
    const next = structuredClone(docA);
    next.components.oled.transform.position = [60, -40, 0];
    next.components['led-extra'] = { id: 'led-extra', partId: 'led-5mm', transform: { position: [80, 10, 0], rotation: [0, 0, 0, 1] } };
    next.nets['led-extra-net'] = { id: 'led-extra-net', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D12' }, { componentId: 'led-extra', pinId: 'A' }] };
    next.firmware.files[next.firmware.entry] += '\n// edited by peer A\n';
    next.meta.name = 'Weather Station (shared)';

    const updates: Uint8Array[] = [];
    const onUpdate = (u: Uint8Array, origin: unknown) => {
      if (origin === 'local') updates.push(u);
    };
    ydocA.on('update', onUpdate);
    const changed = applyDocDiff(ydocA, docA, next);
    ydocA.off('update', onUpdate);
    expect(changed).toBe(true);
    expect(updates.length).toBeGreaterThan(0);

    // Simulate transport
    for (const u of updates) {
      const decoded = decodeUpdate(encodeUpdate(u));
      Y.applyUpdate(ydocB, decoded, 'remote');
    }
    const docB = yDocToDoc(ydocB, base);
    expect(docB.components.oled.transform.position).toEqual([60, -40, 0]);
    expect(docB.components['led-extra']).toBeTruthy();
    expect(docB.nets['led-extra-net'].connections.length).toBe(2);
    expect(docB.firmware.files[docB.firmware.entry]).toContain('edited by peer A');
    expect(docB.meta.name).toBe('Weather Station (shared)');
    // Every component still resolves in the catalog
    for (const c of Object.values(docB.components)) expect(catalog.get(c.partId)).toBeTruthy();
  });

  it('converges when two peers edit different components concurrently', () => {
    const base = getTemplate('weather-station')!;
    const ydocA = docToYDoc(base);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA));

    const docA1 = structuredClone(base);
    docA1.components.oled.transform.position = [70, 0, 0];
    applyDocDiff(ydocA, base, docA1);

    const docB1 = structuredClone(base);
    docB1.components.dht.transform.position = [-70, 0, 0];
    applyDocDiff(ydocB, base, docB1);

    const ua = Y.encodeStateAsUpdate(ydocA);
    const ub = Y.encodeStateAsUpdate(ydocB);
    Y.applyUpdate(ydocB, ua, 'remote');
    Y.applyUpdate(ydocA, ub, 'remote');

    const finalA = yDocToDoc(ydocA, base);
    const finalB = yDocToDoc(ydocB, base);
    expect(finalA.components.oled.transform.position).toEqual([70, 0, 0]);
    expect(finalB.components.oled.transform.position).toEqual([70, 0, 0]);
    expect(finalA.components.dht.transform.position).toEqual([-70, 0, 0]);
    expect(finalB.components.dht.transform.position).toEqual([-70, 0, 0]);
  });
});
