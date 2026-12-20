import { describe, expect, it } from 'vitest';
import type { Part, ProjectDoc, Vec3 } from '../types';
import {
  ASSEMBLY_STAGE_ORDER,
  classifyCadLayer,
  classifyComponentLayer,
  computeAssemblyBounds,
  computeCutawayPlane,
  computeExplodedView,
  createDefaultAssemblyState,
  cubicEaseInOut,
  evaluateAssemblyPlayback,
  generateAssemblySteps,
  type CadPartEntry,
  type ExplodeMode,
} from './explodedView';

function makePart(
  id: string,
  name: string,
  category: string,
  bbox: Vec3 = [30, 20, 10],
): Part {
  return {
    id,
    name,
    category,
    mechanical: { bbox },
    electrical: { pins: [] },
    sourcing: { offers: [] },
  };
}

const mockCatalog: Part[] = [
  makePart('arduino-uno-r3', 'Arduino Uno R3', 'mcu', [68.6, 53.4, 15]),
  makePart('lipo-2s', '2S LiPo Battery 18650 Pack', 'power', [70, 38, 19]),
  makePart('hc-sr04', 'HC-SR04 Ultrasonic Sensor', 'sensor', [45, 20, 15]),
  makePart('sg90-servo', 'SG90 Micro Servo', 'actuator', [22.2, 11.8, 22.7]),
  makePart('m3-standoff', 'M3 Brass Standoff 15mm', 'mount', [6, 6, 15]),
  makePart('enclosure-lid', 'Top Enclosure Lid', 'mount', [110, 90, 4]),
  makePart('baseplate-abs', 'ABS Baseplate', 'mount', [110, 90, 4]),
];

function makeFullDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'test-assembly',
    meta: { name: 'Assembly Test', ownerId: 'local', createdAt: '', updatedAt: '', rev: 1 },
    catalogVersion: '0.1.0',
    components: {
      base: {
        id: 'base',
        partId: 'baseplate-abs',
        label: 'Baseplate',
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
      standoff1: {
        id: 'standoff1',
        partId: 'm3-standoff',
        label: 'Standoff FL',
        transform: { position: [-40, -30, 4], rotation: [0, 0, 0, 1] },
      },
      battery: {
        id: 'battery',
        partId: 'lipo-2s',
        label: 'Battery Pack',
        transform: { position: [0, -10, 10], rotation: [0, 0, 0, 1] },
      },
      mcu: {
        id: 'mcu',
        partId: 'arduino-uno-r3',
        label: 'Uno Controller',
        transform: { position: [0, 10, 20], rotation: [0, 0, 0, 1] },
      },
      sensor: {
        id: 'sensor',
        partId: 'hc-sr04',
        label: 'Front Ultrasonic',
        transform: { position: [40, 0, 25], rotation: [0, 0, 0, 1] },
      },
      servo: {
        id: 'servo',
        partId: 'sg90-servo',
        label: 'Pan Servo',
        transform: { position: [-30, 20, 25], rotation: [0, 0, 0, 1] },
      },
      lid: {
        id: 'lid',
        partId: 'enclosure-lid',
        label: 'Enclosure Lid',
        transform: { position: [0, 0, 50], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {
      m1: { parentId: 'mcu', childId: 'sensor' },
    },
    nets: {
      gnd: { id: 'gnd', kind: 'ground', connections: [] },
      sig: { id: 'sig', kind: 'signal', connections: [] },
    },
    wires: {
      w1: {
        id: 'w1',
        netId: 'gnd',
        from: { componentId: 'battery', pinId: 'GND' },
        to: { componentId: 'mcu', pinId: 'GND' },
      },
      w2: {
        id: 'w2',
        netId: 'sig',
        from: { componentId: 'mcu', pinId: 'D9' },
        to: { componentId: 'servo', pinId: 'SIG' },
      },
    },
    firmware: {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      files: {},
      entry: 'sketch.ino',
      libraries: [],
    },
  };
}

const sampleCadParts: CadPartEntry[] = [
  { id: 'cad-plate', kind: 'plate', name: 'Main Chassis Plate', position: [0, 0, 0], size: [120, 100, 4] },
  { id: 'cad-standoffs', kind: 'standoffs', name: 'Corner Standoffs', position: [0, 0, 10], size: [100, 80, 12], parentId: 'cad-plate' },
  { id: 'cad-lid', kind: 'enclosure', name: 'Top Cover Lid', position: [0, 0, 55], size: [120, 100, 6] },
];

describe('explodedView math engine', () => {
  it('interpolates cubicEaseInOut smoothly with clamping and non-finite guards', () => {
    expect(cubicEaseInOut(0)).toBe(0);
    expect(cubicEaseInOut(0.5)).toBeCloseTo(0.5, 10);
    expect(cubicEaseInOut(1)).toBe(1);
    expect(cubicEaseInOut(-2)).toBe(0);
    expect(cubicEaseInOut(3)).toBe(1);
    expect(cubicEaseInOut(Number.NaN)).toBe(0);
    expect(cubicEaseInOut(Number.POSITIVE_INFINITY)).toBe(0);
    expect(cubicEaseInOut(Number.NEGATIVE_INFINITY)).toBe(0);

    // Strictly monotonic on [0, 1]
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const val = cubicEaseInOut(i / 20);
      expect(val).toBeGreaterThan(prev);
      prev = val;
    }
    // Symmetric around 0.5
    expect(cubicEaseInOut(0.25) + cubicEaseInOut(0.75)).toBeCloseTo(1, 10);
  });

  it('produces exact zero-explode identity across all modes', () => {
    const doc = makeFullDoc();
    const modes: ExplodeMode[] = ['radial', 'axial', 'layered'];
    for (const mode of modes) {
      const result = computeExplodedView(doc, mockCatalog, 0, { mode, cadParts: sampleCadParts });
      expect(result.rawFactor).toBe(0);
      expect(result.easedFactor).toBe(0);
      for (const item of Object.values(result.items)) {
        expect(item.localOffset).toEqual([0, 0, 0]);
        expect(item.worldOffset).toEqual([0, 0, 0]);
        expect(item.explodedPosition).toEqual(item.basePosition);
        expect(item.distanceMm).toBe(0);
      }
    }
  });

  it('is deterministic regardless of component insertion order', () => {
    const docA = makeFullDoc();
    const reversedEntries = Object.entries(docA.components).reverse();
    const docB: ProjectDoc = { ...docA, components: Object.fromEntries(reversedEntries) };

    const a = computeExplodedView(docA, mockCatalog, 0.72, { mode: 'layered', cadParts: sampleCadParts });
    const b = computeExplodedView(docB, mockCatalog, 0.72, { mode: 'layered', cadParts: sampleCadParts });
    expect(a.orderedIds).toEqual(b.orderedIds);
    expect(a.items).toEqual(b.items);
  });

  it('increases offset distances monotonically from 0 to 1 in all modes', () => {
    const doc = makeFullDoc();
    const modes: ExplodeMode[] = ['radial', 'axial', 'layered'];
    const steps = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

    for (const mode of modes) {
      const snapshots = steps.map((f) =>
        computeExplodedView(doc, mockCatalog, f, { mode, cadParts: sampleCadParts }),
      );
      let movedCount = 0;
      for (const id of snapshots[0].orderedIds) {
        let prev = -1;
        for (const snap of snapshots) {
          const d = snap.items[id].distanceMm;
          expect(d).toBeGreaterThanOrEqual(prev - 1e-9);
          prev = d;
        }
        const finalDist = snapshots[snapshots.length - 1].items[id].distanceMm;
        if (finalDist > 0) movedCount += 1;
        // In radial & layered modes every part separates; in axial mode the solo rank-0 datum layer may remain anchored at Z=0.
        if (mode !== 'axial') {
          expect(finalDist).toBeGreaterThan(0);
        }
      }
      expect(movedCount).toBeGreaterThanOrEqual(snapshots[0].orderedIds.length - 1);
    }
  });

  it('clamps max explode distance even with extreme scale inputs', () => {
    const doc = makeFullDoc();
    const cap = 45;
    for (const mode of ['radial', 'axial', 'layered'] as ExplodeMode[]) {
      const res = computeExplodedView(doc, mockCatalog, 1, {
        mode,
        cadParts: sampleCadParts,
        maxDistanceMm: cap,
        layerStepMm: 500,
        radialScaleMm: 900,
      });
      for (const item of Object.values(res.items)) {
        expect(item.distanceMm).toBeLessThanOrEqual(cap + 1e-9);
      }
    }
  });

  it('preserves parent-child hierarchy offsets and breaks cycles safely', () => {
    const doc = makeFullDoc();
    const res = computeExplodedView(doc, mockCatalog, 0.8, {
      mode: 'layered',
      cadParts: sampleCadParts,
    });
    const mcu = res.items.mcu;
    const sensor = res.items.sensor;
    expect(sensor.parentId).toBe('mcu');
    for (let k = 0; k < 3; k++) {
      expect(sensor.worldOffset[k]).toBeCloseTo(mcu.worldOffset[k] + sensor.localOffset[k], 6);
    }

    // Cycle: mcu -> sensor -> mcu
    const cyclicRes = computeExplodedView(doc, mockCatalog, 0.8, {
      mode: 'layered',
      parentOverrides: { mcu: 'sensor', sensor: 'mcu' },
    });
    expect(Number.isFinite(cyclicRes.items.mcu.distanceMm)).toBe(true);
    expect(Number.isFinite(cyclicRes.items.sensor.distanceMm)).toBe(true);
    // At least one edge was broken so no infinite recursion occurred
    const parentCount = [cyclicRes.items.mcu.parentId, cyclicRes.items.sensor.parentId].filter(Boolean).length;
    expect(parentCount).toBeLessThanOrEqual(1);
  });

  it('classifies all 7 subsystems across components and CAD parts', () => {
    const doc = makeFullDoc();
    const byId = new Map(mockCatalog.map((p) => [p.id, p]));
    expect(classifyComponentLayer(doc.components.base, byId.get('baseplate-abs'))).toBe('baseplate');
    expect(classifyComponentLayer(doc.components.standoff1, byId.get('m3-standoff'))).toBe('standoffs');
    expect(classifyComponentLayer(doc.components.battery, byId.get('lipo-2s'))).toBe('battery');
    expect(classifyComponentLayer(doc.components.mcu, byId.get('arduino-uno-r3'), true)).toBe('controller');
    expect(classifyComponentLayer(doc.components.sensor, byId.get('hc-sr04'))).toBe('sensors');
    expect(classifyComponentLayer(doc.components.servo, byId.get('sg90-servo'))).toBe('actuators');
    expect(classifyComponentLayer(doc.components.lid, byId.get('enclosure-lid'))).toBe('lid');

    expect(classifyCadLayer(sampleCadParts[0])).toBe('baseplate');
    expect(classifyCadLayer(sampleCadParts[1])).toBe('standoffs');
    expect(classifyCadLayer(sampleCadParts[2])).toBe('lid');
  });

  it('computes accurate Three.js-compatible cutaway plane normals and constants', () => {
    const doc = makeFullDoc();
    const bounds = computeAssemblyBounds(doc, mockCatalog, sampleCadParts);

    for (const axis of ['x', 'y', 'z'] as const) {
      const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      const unflipped = computeCutawayPlane(
        { enabled: true, axis, position: 0.4, flipped: false },
        bounds,
        5,
      );
      const flipped = computeCutawayPlane(
        { enabled: true, axis, position: 0.4, flipped: true },
        bounds,
        5,
      );

      // Unit normal along chosen axis
      expect(Math.hypot(...unflipped.normal)).toBeCloseTo(1, 10);
      expect(unflipped.normal[idx]).toBe(-1);
      expect(flipped.normal[idx]).toBe(1);
      expect(unflipped.cutCoordMm).toBeCloseTo(flipped.cutCoordMm, 10);

      // Plane equation: n · p0 + c === 0 for a point on the cut plane
      const onPlane: Vec3 = [0, 0, 0];
      onPlane[idx] = unflipped.cutCoordMm;
      const dotU =
        unflipped.normal[0] * onPlane[0] +
        unflipped.normal[1] * onPlane[1] +
        unflipped.normal[2] * onPlane[2] +
        unflipped.constant;
      const dotF =
        flipped.normal[0] * onPlane[0] +
        flipped.normal[1] * onPlane[1] +
        flipped.normal[2] * onPlane[2] +
        flipped.constant;
      expect(dotU).toBeCloseTo(0, 10);
      expect(dotF).toBeCloseTo(0, 10);

      // Negative side kept when unflipped, positive side kept when flipped
      const negSide: Vec3 = [0, 0, 0];
      negSide[idx] = unflipped.cutCoordMm - 10;
      const posSide: Vec3 = [0, 0, 0];
      posSide[idx] = unflipped.cutCoordMm + 10;
      expect(unflipped.normal[idx] * negSide[idx] + unflipped.constant).toBeGreaterThan(0);
      expect(unflipped.normal[idx] * posSide[idx] + unflipped.constant).toBeLessThan(0);
      expect(flipped.normal[idx] * posSide[idx] + flipped.constant).toBeGreaterThan(0);
      expect(flipped.normal[idx] * negSide[idx] + flipped.constant).toBeLessThan(0);
    }

    // Non-finite cutaway guards
    const safe = computeCutawayPlane(
      { enabled: true, axis: 'x', position: Number.NaN, flipped: false },
      {
        min: [Number.NEGATIVE_INFINITY, 0, 0],
        max: [Number.NaN, 0, 0],
        center: [0, 0, 0],
        size: [0, 0, 0],
      },
      Number.NaN,
    );
    expect(safe.position).toBe(0.5);
    expect(Number.isFinite(safe.cutCoordMm)).toBe(true);
    expect(Number.isFinite(safe.constant)).toBe(true);
  });

  it('orders assembly steps canonically and accumulates visibility cleanly', () => {
    const doc = makeFullDoc();
    const steps = generateAssemblySteps(doc, mockCatalog, sampleCadParts);
    expect(steps.map((s) => s.stage)).toEqual([...ASSEMBLY_STAGE_ORDER]);

    let prevVisibleCount = 0;
    let prevExplode = 1.01;
    steps.forEach((step, idx) => {
      expect(step.index).toBe(idx);
      expect(step.instruction.length).toBeGreaterThan(10);
      expect(step.visibleItemIds.length).toBeGreaterThanOrEqual(prevVisibleCount);
      expect(step.explodeFactor).toBeLessThanOrEqual(prevExplode + 1e-9);
      prevVisibleCount = step.visibleItemIds.length;
      prevExplode = step.explodeFactor;
    });
    expect(steps[0].explodeFactor).toBe(1);
    expect(steps[steps.length - 1].explodeFactor).toBe(0);
    expect(steps.find((s) => s.stage === 'wiring')?.wireIds).toEqual(['w1', 'w2']);

    // Empty doc returns no steps
    const emptyDoc: ProjectDoc = { ...doc, components: {}, wires: {}, mates: {} };
    expect(generateAssemblySteps(emptyDoc, mockCatalog)).toEqual([]);
  });

  it('evaluates animated playback frames smoothly and guards non-finite inputs', () => {
    const doc = makeFullDoc();
    const steps = generateAssemblySteps(doc, mockCatalog);

    const start = evaluateAssemblyPlayback(steps, 0, 0);
    expect(start.overallProgress).toBe(0);
    expect(start.itemVisibility.base.visible).toBe(false);
    expect(start.itemVisibility.lid.visible).toBe(false);

    const midWiring = evaluateAssemblyPlayback(steps, 4, 0.5);
    expect(midWiring.wireVisibility.w1.visible).toBe(true);
    expect(midWiring.wireVisibility.w1.active).toBe(true);
    expect(midWiring.wireVisibility.w1.opacity).toBeCloseTo(0.5, 5);
    expect(midWiring.itemVisibility.lid.visible).toBe(false);

    const end = evaluateAssemblyPlayback(steps, Number.POSITIVE_INFINITY, Number.NaN);
    expect(end.stepIndex).toBe(0);
    expect(end.explodeFactor).toBe(1);

    const done = evaluateAssemblyPlayback(steps, steps.length - 1, 1);
    expect(done.overallProgress).toBe(1);
    expect(done.explodeFactor).toBe(0);
    expect(done.itemVisibility.lid.visible).toBe(true);
    expect(done.itemVisibility.lid.opacity).toBe(1);

    expect(evaluateAssemblyPlayback([], 0, 0.5).overallProgress).toBe(0);
    expect(createDefaultAssemblyState().explodeFactor).toBe(0);
  });

  it('guards against non-finite numbers in positions, factor, and options', () => {
    const doc = makeFullDoc();
    doc.components.mcu.transform.position = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    const res = computeExplodedView(doc, mockCatalog, Number.NaN, {
      mode: 'radial',
      maxDistanceMm: Number.POSITIVE_INFINITY,
      layerStepMm: Number.NaN,
      radialScaleMm: Number.NEGATIVE_INFINITY,
      cadParts: [{ id: 'bad-cad', kind: 'plate', position: [Number.NaN, 10, 20], size: [Number.NaN, 50, 4] }],
    });

    expect(res.rawFactor).toBe(0);
    expect(res.easedFactor).toBe(0);
    for (const item of Object.values(res.items)) {
      expect(item.basePosition.every(Number.isFinite)).toBe(true);
      expect(item.localOffset.every(Number.isFinite)).toBe(true);
      expect(item.worldOffset.every(Number.isFinite)).toBe(true);
      expect(item.explodedPosition.every(Number.isFinite)).toBe(true);
      expect(Number.isFinite(item.distanceMm)).toBe(true);
    }

    const resInf = computeExplodedView(doc, mockCatalog, Number.POSITIVE_INFINITY, { mode: 'axial' });
    expect(resInf.rawFactor).toBe(0);
    expect(resInf.items.base.worldOffset).toEqual([0, 0, 0]);
  });
});
