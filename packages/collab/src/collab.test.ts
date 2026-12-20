import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { firmwareSchema } from '@breadbox/schema';
import { applyDocDiff, decodeUpdate, docToYDoc, encodeUpdate, yDocToDoc } from './index.js';

describe('firmware schema', () => {
  it('supports every firmware framework while retaining Arduino defaults', () => {
    const base = { board: 'arduino-uno-r3', entry: 'sketch.ino', files: { 'sketch.ino': 'void setup() {}\n' } };

    for (const framework of ['arduino', 'micropython', 'circuitpython', 'esp-idf'] as const) {
      expect(firmwareSchema.parse({ ...base, framework }).framework).toBe(framework);
    }
    expect(firmwareSchema.parse(base)).toEqual({ ...base, framework: 'arduino', libraries: [] });
    expect(firmwareSchema.safeParse({ ...base, framework: 'pico-sdk' }).success).toBe(false);
  });
});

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

  it('round-trips layout, build, simulation, and complete firmware metadata over the wire', () => {
    const doc = getTemplate('weather-station')!;
    doc.components.uno.layout2D = { x: 120, y: -45, rotationDeg: 90 };
    doc.build = {
      plate: true,
      enclosure: { enabled: true, wallMm: 2.4, clearanceMm: 0.35 },
      cad: [{ kind: 'box', size: [100, 80, 20], metadata: { source: 'test' } }],
      cadCutouts: [{ componentId: 'uno', kind: 'usb', depthMm: 12 }],
      arena: { widthMm: 400, obstacles: [{ x: 10, y: 20 }] },
      initialSoc: 0.75,
      environment: { soil: 0.4, light: 0.8 },
    };
    doc.simulation = { scenario: 'motor_start', environment: 'table' };
    doc.firmware = {
      board: 'raspberry-pi-pico',
      framework: 'micropython',
      language: 'python',
      vfs: true,
      activeBoardId: 'pico',
      entry: 'firmware/pico/src/main.py',
      files: {
        'firmware/pico/src/main.py': 'from machine import Pin\n',
        'firmware/pico/include/breadbox_pins.py': 'PIN_LED = 25\n',
        'breadbox.project.json': '{"schemaVersion":"0.1"}\n',
      },
      libraries: ['micropython-machine'],
    };

    const ydocA = docToYDoc(doc);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, decodeUpdate(encodeUpdate(Y.encodeStateAsUpdate(ydocA))), 'remote');

    // None of the fidelity fields may be supplied by the reconstruction base.
    const base = structuredClone(doc);
    delete base.build;
    delete base.simulation;
    base.firmware = {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      entry: 'sketch.ino',
      files: { 'sketch.ino': '// stale base\n' },
      libraries: [],
    };

    expect(yDocToDoc(ydocB, base)).toEqual(doc);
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

  it('syncs fidelity-field edits and does not resurrect removed optional values', () => {
    const before = getTemplate('weather-station')!;
    before.components.uno.layout2D = { x: 0, y: 0, rotationDeg: 0 };
    before.build = { plate: false };
    before.simulation = { scenario: 'idle', environment: 'workbench' };
    before.firmware.vfs = false;
    before.firmware.language = 'cpp';
    before.firmware.activeBoardId = 'uno';

    const ydocA = docToYDoc(before);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');

    const after = structuredClone(before);
    after.components.uno.layout2D = { x: 25, y: 50, rotationDeg: 180 };
    after.build = { plate: true, initialSoc: 0.5, arena: { widthMm: 250 } };
    after.simulation = { scenario: 'wifi_burst', environment: 'table' };
    after.firmware.framework = 'esp-idf';
    after.firmware.vfs = true;
    after.firmware.activeBoardId = 'esp32';

    expect(applyDocDiff(ydocA, before, after)).toBe(true);
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');
    expect(yDocToDoc(ydocB, before)).toEqual(after);

    const cleared = structuredClone(after);
    delete cleared.components.uno.layout2D;
    delete cleared.build;
    delete cleared.simulation;
    delete cleared.firmware.vfs;
    delete cleared.firmware.language;
    delete cleared.firmware.activeBoardId;

    expect(applyDocDiff(ydocA, after, cleared)).toBe(true);
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');
    // Use the pre-deletion document as base to exercise explicit tombstones.
    expect(yDocToDoc(ydocB, after)).toEqual(cleared);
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
