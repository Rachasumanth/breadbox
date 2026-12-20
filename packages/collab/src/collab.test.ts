import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { firmwareSchema, type Firmware } from '@breadbox/schema';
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

  it('round-trips every firmware framework over the wire without relying on base', () => {
    const cases: Firmware[] = [
      {
        framework: 'arduino' as const,
        language: 'cpp' as const,
        board: 'arduino-uno-r3',
        activeBoardId: 'uno',
        vfs: false,
        entry: 'sketch.ino',
        files: { 'sketch.ino': 'void setup() {}\nvoid loop() {}\n' },
        libraries: ['Wire'],
      },
      {
        framework: 'micropython' as const,
        language: 'python' as const,
        board: 'raspberry-pi-pico',
        activeBoardId: 'pico',
        vfs: true,
        entry: 'firmware/pico/src/main.py',
        files: {
          'firmware/pico/src/main.py': 'from machine import Pin\nprint("hi")\n',
          'firmware/pico/include/pins.py': 'LED = 25\n',
        },
        libraries: ['micropython-ssd1306'],
      },
      {
        framework: 'circuitpython' as const,
        language: 'python' as const,
        board: 'raspberry-pi-pico',
        activeBoardId: 'pico-cp',
        vfs: true,
        entry: 'code.py',
        files: {
          'code.py': 'import board\nimport digitalio\n',
          'lib/helper.py': 'VAL = 1\n',
        },
        libraries: ['adafruit_display_text'],
      },
      {
        framework: 'esp-idf' as const,
        language: 'cpp' as const,
        board: 'esp32-devkit-v1',
        activeBoardId: 'esp32',
        vfs: true,
        entry: 'main/app_main.c',
        files: {
          'CMakeLists.txt': 'cmake_minimum_required(VERSION 3.16)\n',
          'main/app_main.c': 'void app_main(void) {}\n',
        },
        libraries: ['driver'],
      },
    ];

    for (const fw of cases) {
      const doc = structuredClone(getTemplate('weather-station')!);
      doc.firmware = fw;
      const ydocA = docToYDoc(doc);
      const ydocB = new Y.Doc();
      Y.applyUpdate(ydocB, decodeUpdate(encodeUpdate(Y.encodeStateAsUpdate(ydocA))), 'remote');

      const staleBase = structuredClone(doc);
      staleBase.firmware = {
        board: 'stale-board',
        framework: fw.framework === 'arduino' ? 'esp-idf' : 'arduino',
        language: fw.language === 'cpp' ? 'python' : 'cpp',
        activeBoardId: 'stale-id',
        vfs: !fw.vfs,
        entry: 'stale.txt',
        files: { 'stale.txt': 'stale\n' },
        libraries: ['stale-lib'],
      };

      expect(yDocToDoc(ydocB, staleBase).firmware).toEqual(fw);
    }
  });

  it('switches firmware framework, files, language, vfs, and activeBoardId incrementally', () => {
    const base = structuredClone(getTemplate('weather-station')!);
    base.firmware = {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      language: 'cpp',
      vfs: false,
      activeBoardId: 'uno',
      entry: 'sketch.ino',
      files: { 'sketch.ino': 'void setup() {}\n', 'old.h': '#pragma once\n' },
      libraries: ['Wire'],
    };

    const ydocA = docToYDoc(base);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');

    const transitions: Array<typeof base.firmware> = [
      {
        board: 'raspberry-pi-pico',
        framework: 'micropython',
        language: 'python',
        vfs: true,
        activeBoardId: 'pico',
        entry: 'main.py',
        files: { 'main.py': 'import time\n' },
        libraries: [],
      },
      {
        board: 'raspberry-pi-pico',
        framework: 'circuitpython',
        language: 'python',
        vfs: true,
        activeBoardId: 'pico-cp',
        entry: 'code.py',
        files: { 'code.py': 'import board\n', 'boot.py': '' },
        libraries: ['adafruit_bus_device'],
      },
      {
        board: 'esp32-devkit-v1',
        framework: 'esp-idf',
        language: 'cpp',
        vfs: false,
        activeBoardId: 'esp32-main',
        entry: 'main/main.c',
        files: { 'main/main.c': 'void app_main() {}\n' },
        libraries: ['esp_wifi'],
      },
    ];

    let prev = base;
    for (const nextFw of transitions) {
      const next = structuredClone(prev);
      next.firmware = nextFw;
      const updates: Uint8Array[] = [];
      const onUpdate = (u: Uint8Array, origin: unknown) => {
        if (origin === 'local') updates.push(u);
      };
      ydocA.on('update', onUpdate);
      expect(applyDocDiff(ydocA, prev, next)).toBe(true);
      ydocA.off('update', onUpdate);
      for (const u of updates) {
        Y.applyUpdate(ydocB, decodeUpdate(encodeUpdate(u)), 'remote');
      }
      expect(yDocToDoc(ydocB, prev).firmware).toEqual(nextFw);
      prev = next;
    }
  });

  it('round-trips and deletes layout2D, mates, wires, nets, and component metadata', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const rotations = [0, 90, 180, 270] as const;
    Object.values(doc.components).forEach((c, i) => {
      c.layout2D = { x: i * 40 - 60, y: i * -15, rotationDeg: rotations[i % rotations.length] };
    });
    const firstCompId = Object.keys(doc.components)[0];
    doc.components[firstCompId].locked = true;
    doc.components[firstCompId].label = 'Primary Board';
    doc.components[firstCompId].config = { gain: 1.5, tags: ['a', 'b'], nested: { ok: true } };

    doc.mates['mate-1'] = {
      id: 'mate-1',
      type: 'fastened',
      a: { componentId: firstCompId, frameId: 'mount-0' },
      b: { componentId: Object.keys(doc.components)[1], frameId: 'mount-0' },
    };

    const firstWireId = Object.keys(doc.wires)[0];
    doc.wires[firstWireId].waypoints = [
      [1, 2, 3],
      [4, 5, 6],
    ];
    doc.wires[firstWireId].color = '#ff3300';

    const firstNetId = Object.keys(doc.nets)[0];
    doc.nets[firstNetId].name = 'Named Net';
    doc.nets[firstNetId].locked = true;

    const ydocA = docToYDoc(doc);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, decodeUpdate(encodeUpdate(Y.encodeStateAsUpdate(ydocA))), 'remote');
    expect(yDocToDoc(ydocB, doc)).toEqual(doc);

    // Delete optional component fields, mate, wire waypoints/color, and net optional fields.
    const next = structuredClone(doc);
    delete next.components[firstCompId].layout2D;
    delete next.components[firstCompId].locked;
    delete next.components[firstCompId].label;
    delete next.components[firstCompId].config;
    delete next.mates['mate-1'];
    delete next.wires[firstWireId].waypoints;
    delete next.wires[firstWireId].color;
    delete next.nets[firstNetId].name;
    delete next.nets[firstNetId].locked;

    expect(applyDocDiff(ydocA, doc, next)).toBe(true);
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');

    const rebuilt = yDocToDoc(ydocB, doc);
    expect(rebuilt.components[firstCompId].layout2D).toBeUndefined();
    expect(rebuilt.components[firstCompId].locked).toBeUndefined();
    expect(rebuilt.components[firstCompId].label).toBeUndefined();
    expect(rebuilt.components[firstCompId].config).toBeUndefined();
    expect(rebuilt.mates['mate-1']).toBeUndefined();
    expect(rebuilt.wires[firstWireId].waypoints).toBeUndefined();
    expect(rebuilt.wires[firstWireId].color).toBeUndefined();
    expect(rebuilt.nets[firstNetId].name).toBeUndefined();
    expect(rebuilt.nets[firstNetId].locked).toBeUndefined();
  });

  it('stores explicit null tombstones and never resurrects deleted optional fields from stale base', () => {
    const initial = structuredClone(getTemplate('weather-station')!);
    initial.build = {
      plate: true,
      enclosure: { enabled: true, wallMm: 2, clearanceMm: 0.4 },
      cad: [{ kind: 'plate', width: 100 }],
      cadCutouts: [{ kind: 'usb' }],
      arena: { size: 300 },
      initialSoc: 0.9,
      environment: { light: 0.5 },
    };
    initial.simulation = { scenario: 'motor_stall', environment: 'workbench' };
    initial.firmware.vfs = true;
    initial.firmware.language = 'cpp';
    initial.firmware.activeBoardId = 'uno-1';

    const ydocA = docToYDoc(initial);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');

    const cleared = structuredClone(initial);
    delete cleared.build;
    delete cleared.simulation;
    delete cleared.firmware.vfs;
    delete cleared.firmware.language;
    delete cleared.firmware.activeBoardId;

    expect(applyDocDiff(ydocA, initial, cleared)).toBe(true);
    Y.applyUpdate(ydocB, decodeUpdate(encodeUpdate(Y.encodeStateAsUpdate(ydocA))), 'remote');

    // Explicit null tombstones must be persisted in the Y.Maps.
    expect(ydocB.getMap('build').get('value')).toBeNull();
    expect(ydocB.getMap('simulation').get('value')).toBeNull();
    expect(ydocB.getMap('firmware').get('vfs')).toBeNull();
    expect(ydocB.getMap('firmware').get('language')).toBeNull();
    expect(ydocB.getMap('firmware').get('activeBoardId')).toBeNull();

    // Reconstructing against `initial` (which still has every removed field) must not resurrect any of them.
    const rebuilt = yDocToDoc(ydocB, initial);
    expect('build' in rebuilt).toBe(false);
    expect('simulation' in rebuilt).toBe(false);
    expect('vfs' in rebuilt.firmware).toBe(false);
    expect('language' in rebuilt.firmware).toBe(false);
    expect('activeBoardId' in rebuilt.firmware).toBe(false);
    expect(rebuilt).toEqual(cleared);

    // Re-adding `vfs: false` (falsy value) must survive round-trip rather than being treated as tombstone.
    const restored = structuredClone(cleared);
    restored.firmware.vfs = false;
    restored.build = { plate: false, initialSoc: 0 };
    expect(applyDocDiff(ydocA, cleared, restored)).toBe(true);
    Y.applyUpdate(ydocB, Y.encodeStateAsUpdate(ydocA), 'remote');
    const rebuiltRestored = yDocToDoc(ydocB, initial);
    expect(rebuiltRestored.firmware.vfs).toBe(false);
    expect(rebuiltRestored.build).toEqual({ plate: false, initialSoc: 0 });
  });

  it('returns false and emits no updates when applyDocDiff receives identical docs', () => {
    const doc = getTemplate('weather-station')!;
    const ydoc = docToYDoc(doc);
    let updateCount = 0;
    const onUpdate = () => {
      updateCount++;
    };
    ydoc.on('update', onUpdate);
    const changed = applyDocDiff(ydoc, doc, structuredClone(doc));
    ydoc.off('update', onUpdate);
    expect(changed).toBe(false);
    expect(updateCount).toBe(0);
  });

  it('converges across 3 peers with concurrent edits, deletions, tombstones, and out-of-order delivery', () => {
    const base = structuredClone(getTemplate('weather-station')!);
    base.build = { plate: true, initialSoc: 0.8 };
    base.simulation = { scenario: 'idle', environment: 'workbench' };
    base.firmware.vfs = true;
    base.firmware.files['extra.h'] = '// remove me\n';

    const ydocA = docToYDoc(base);
    const init = Y.encodeStateAsUpdate(ydocA);
    const ydocB = new Y.Doc();
    const ydocC = new Y.Doc();
    Y.applyUpdate(ydocB, init);
    Y.applyUpdate(ydocC, init);

    const updatesA: Uint8Array[] = [];
    const updatesB: Uint8Array[] = [];
    const updatesC: Uint8Array[] = [];
    ydocA.on('update', (u, origin) => {
      if (origin === 'local') updatesA.push(u);
    });
    ydocB.on('update', (u, origin) => {
      if (origin === 'local') updatesB.push(u);
    });
    ydocC.on('update', (u, origin) => {
      if (origin === 'local') updatesC.push(u);
    });

    // Peer A: removes build, simulation, vfs, and extra.h; moves oled
    const docA = structuredClone(base);
    delete docA.build;
    delete docA.simulation;
    delete docA.firmware.vfs;
    delete docA.firmware.files['extra.h'];
    docA.components.oled.transform.position = [111, 22, 0];
    applyDocDiff(ydocA, base, docA);

    // Peer B: changes oled label & layout2D (different fields of same component), adds LED, adds firmware file
    const docB = structuredClone(base);
    docB.components.oled.label = 'Status OLED';
    docB.components.oled.layout2D = { x: 10, y: 20, rotationDeg: 90 };
    docB.components['led-b'] = {
      id: 'led-b',
      partId: 'led-5mm',
      transform: { position: [50, 50, 0], rotation: [0, 0, 0, 1] },
    };
    docB.firmware.files['peer_b.h'] = '#define PEER_B 1\n';
    applyDocDiff(ydocB, base, docB);

    // Peer C: edits dht position and adds a mate
    const docC = structuredClone(base);
    docC.components.dht.transform.position = [-40, 30, 5];
    docC.mates['mate-c'] = {
      id: 'mate-c',
      type: 'revolute',
      a: { componentId: 'uno', frameId: 'f0' },
      b: { componentId: 'dht', frameId: 'f1' },
    };
    applyDocDiff(ydocC, base, docC);

    // Deliver out of order: A receives C then B; B receives A then C; C receives B then A
    const applyAll = (target: Y.Doc, list: Uint8Array[]) => {
      for (const u of list) Y.applyUpdate(target, decodeUpdate(encodeUpdate(u)), 'remote');
    };
    applyAll(ydocA, updatesC);
    applyAll(ydocA, updatesB);
    applyAll(ydocB, updatesA);
    applyAll(ydocB, updatesC);
    applyAll(ydocC, updatesB);
    applyAll(ydocC, updatesA);

    const finalA = yDocToDoc(ydocA, base);
    const finalB = yDocToDoc(ydocB, base);
    const finalC = yDocToDoc(ydocC, base);

    expect(finalA).toEqual(finalB);
    expect(finalB).toEqual(finalC);
    // Tombstones held despite base having build/simulation/vfs
    expect(finalA.build).toBeUndefined();
    expect(finalA.simulation).toBeUndefined();
    expect(finalA.firmware.vfs).toBeUndefined();
    // File deletion and addition both survived
    expect('extra.h' in finalA.firmware.files).toBe(false);
    expect(finalA.firmware.files['peer_b.h']).toBe('#define PEER_B 1\n');
    // Field-level merge on same component succeeded
    expect(finalA.components.oled.transform.position).toEqual([111, 22, 0]);
    expect(finalA.components.oled.label).toBe('Status OLED');
    expect(finalA.components.oled.layout2D).toEqual({ x: 10, y: 20, rotationDeg: 90 });
    expect(finalA.components['led-b']).toBeTruthy();
    expect(finalA.components.dht.transform.position).toEqual([-40, 30, 5]);
    expect(finalA.mates['mate-c']?.type).toBe('revolute');
  });

  it('rejects malformed Yjs updates without corrupting existing state', () => {
    const base = getTemplate('weather-station')!;
    const ydoc = docToYDoc(base);
    const snapshotBefore = yDocToDoc(ydoc, base);

    const validUpdate = Y.encodeStateAsUpdate(ydoc);
    const truncated = validUpdate.slice(0, Math.max(1, Math.floor(validUpdate.length / 3)));
    const badPayloads: Uint8Array[] = [
      new Uint8Array([0xff, 0xff, 0xff, 0xff]),
      new Uint8Array([0x01, 0x02, 0x03]),
      truncated,
      decodeUpdate('!!!not-valid-base64!!!'),
    ];

    for (const payload of badPayloads) {
      expect(() => Y.applyUpdate(ydoc, payload, 'remote')).toThrow();
      expect(yDocToDoc(ydoc, base)).toEqual(snapshotBefore);
    }

    // Empty update byte array is cleanly rejected or ignored without mutating state
    const empty = decodeUpdate('');
    expect(empty.byteLength).toBe(0);
    try {
      Y.applyUpdate(ydoc, empty, 'remote');
    } catch {
      // Yjs may throw on empty update depending on version; either way state must remain intact
    }
    expect(yDocToDoc(ydoc, base)).toEqual(snapshotBefore);
  });

  it('skips incomplete entries in Y.Maps when reconstructing a ProjectDoc', () => {
    const base = getTemplate('weather-station')!;
    const ydoc = docToYDoc(base);
    ydoc.getMap<Y.Map<any>>('components').set('bad-comp', new Y.Map([['label', 'No partId']]));
    ydoc.getMap<Y.Map<any>>('nets').set('bad-net', new Y.Map([['name', 'No kind']]));
    ydoc.getMap<Y.Map<any>>('wires').set('bad-wire', new Y.Map([['color', '#000']]));
    ydoc.getMap<Y.Map<any>>('mates').set('bad-mate', new Y.Map([['id', 'bad-mate']]));

    const rebuilt = yDocToDoc(ydoc, base);
    expect(rebuilt.components['bad-comp']).toBeUndefined();
    expect(rebuilt.nets['bad-net']).toBeUndefined();
    expect(rebuilt.wires['bad-wire']).toBeUndefined();
    expect(rebuilt.mates['bad-mate']).toBeUndefined();
    expect(Object.keys(rebuilt.components)).toEqual(Object.keys(base.components));
  });
});
