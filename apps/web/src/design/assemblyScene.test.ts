import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Part, ProjectDoc, Vec3 } from '../types';
import {
  computeAssemblyBounds,
  computeCutawayPlane,
  createDefaultAssemblyState,
  generateAssemblySteps,
  type AssemblyState,
} from './explodedView';
import {
  SCENE_MM_SCALE,
  breadboxToThreeCoords,
  computeAssemblyVisualOffsets,
  computeExplodedDragPosition,
  isEffectivelyVisible,
  isPointClippedByPlane,
  toThreeCutawayPlane,
} from '../Scene3D';

function makePart(id: string, name: string, category: string, bbox: Vec3 = [30, 20, 10]): Part {
  return {
    id,
    name,
    category,
    mechanical: { bbox },
    electrical: { pins: [] },
    sourcing: { offers: [] },
  };
}

const catalog: Part[] = [
  makePart('baseplate-abs', 'ABS Baseplate', 'mount', [110, 90, 4]),
  makePart('m3-standoff', 'M3 Brass Standoff', 'mount', [6, 6, 15]),
  makePart('lipo-2s', '2S LiPo Battery', 'power', [70, 38, 19]),
  makePart('arduino-uno-r3', 'Arduino Uno R3', 'mcu', [68.6, 53.4, 15]),
  makePart('hc-sr04', 'HC-SR04 Ultrasonic Sensor', 'sensor', [45, 20, 15]),
  makePart('enclosure-lid', 'Top Enclosure Lid', 'mount', [110, 90, 4]),
];

function makeDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'scene-assembly-test',
    meta: { name: 'Scene Assembly Test', ownerId: 'local', createdAt: '', updatedAt: '', rev: 1 },
    catalogVersion: '0.1.0',
    components: {
      base: {
        id: 'base',
        partId: 'baseplate-abs',
        label: 'Baseplate',
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
      standoff: {
        id: 'standoff',
        partId: 'm3-standoff',
        label: 'Standoff',
        transform: { position: [-40, -30, 4], rotation: [0, 0, 0, 1] },
      },
      battery: {
        id: 'battery',
        partId: 'lipo-2s',
        label: 'Battery',
        transform: { position: [10, -15, 10], rotation: [0, 0, 0, 1] },
      },
      mcu: {
        id: 'mcu',
        partId: 'arduino-uno-r3',
        label: 'Uno',
        transform: { position: [0, 10, 20], rotation: [0, 0, 0, 1] },
      },
      sensor: {
        id: 'sensor',
        partId: 'hc-sr04',
        label: 'Ultrasonic',
        transform: { position: [40, 0, 25], rotation: [0, 0, 0, 1] },
      },
      lid: {
        id: 'lid',
        partId: 'enclosure-lid',
        label: 'Lid',
        transform: { position: [0, 0, 50], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {},
    nets: {
      sig: { id: 'sig', kind: 'signal', connections: [] },
    },
    wires: {
      w1: {
        id: 'w1',
        netId: 'sig',
        from: { componentId: 'mcu', pinId: 'D9' },
        to: { componentId: 'sensor', pinId: 'TRIG' },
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

function snapshotDoc(doc: ProjectDoc): string {
  return JSON.stringify(doc);
}

describe('Scene3D assembly visual state helpers', () => {
  it('returns inactive zero-offset state when assemblyState is null, undefined, or default', () => {
    const doc = makeDoc();
    const before = snapshotDoc(doc);

    for (const st of [null, undefined, createDefaultAssemblyState()]) {
      const visual = computeAssemblyVisualOffsets(doc, catalog, st);
      expect(visual.active).toBe(false);
      expect(visual.explodeActive).toBe(false);
      expect(visual.cutawayActive).toBe(false);
      expect(visual.stepFilterActive).toBe(false);
      expect(visual.clipPlane).toBeNull();
      expect(visual.threeClipPlane).toBeNull();
      for (const [cid, comp] of Object.entries(doc.components)) {
        expect(visual.componentOffsetsMm[cid]).toEqual([0, 0, 0]);
        expect(visual.componentPositionsMm[cid]).toEqual(comp.transform.position);
      }
    }

    expect(snapshotDoc(doc)).toBe(before);
  });

  it('applies non-destructive explode offsets and restores exact original positions at 0 / null', () => {
    const doc = makeDoc();
    const before = snapshotDoc(doc);
    const originalPositions = Object.fromEntries(
      Object.entries(doc.components).map(([id, c]) => [id, [...c.transform.position] as Vec3]),
    );

    const active: AssemblyState = {
      ...createDefaultAssemblyState(),
      explodeFactor: 0.75,
      mode: 'layered',
    };
    const exploded = computeAssemblyVisualOffsets(doc, catalog, active);
    expect(exploded.active).toBe(true);
    expect(exploded.explodeActive).toBe(true);
    expect(exploded.stepFilterActive).toBe(false);

    let moved = 0;
    for (const [cid, orig] of Object.entries(originalPositions)) {
      const off = exploded.componentOffsetsMm[cid];
      const pos = exploded.componentPositionsMm[cid];
      expect(pos[0]).toBeCloseTo(orig[0] + off[0], 10);
      expect(pos[1]).toBeCloseTo(orig[1] + off[1], 10);
      expect(pos[2]).toBeCloseTo(orig[2] + off[2], 10);
      if (Math.hypot(off[0], off[1], off[2]) > 0.1) moved++;
      // ProjectDoc must never be mutated
      expect(doc.components[cid].transform.position).toEqual(orig);
    }
    expect(moved).toBe(Object.keys(originalPositions).length);

    // Returning to 0 restores exact originals
    const restoredZero = computeAssemblyVisualOffsets(doc, catalog, {
      ...active,
      explodeFactor: 0,
    });
    expect(restoredZero.explodeActive).toBe(false);
    for (const [cid, orig] of Object.entries(originalPositions)) {
      expect(restoredZero.componentOffsetsMm[cid]).toEqual([0, 0, 0]);
      expect(restoredZero.componentPositionsMm[cid]).toEqual(orig);
    }

    // Returning to null also restores exact originals
    const restoredNull = computeAssemblyVisualOffsets(doc, catalog, null);
    for (const [cid, orig] of Object.entries(originalPositions)) {
      expect(restoredNull.componentOffsetsMm[cid]).toEqual([0, 0, 0]);
      expect(restoredNull.componentPositionsMm[cid]).toEqual(orig);
    }

    expect(snapshotDoc(doc)).toBe(before);
  });

  it('converts Breadbox cutaway clipping planes accurately into Three.js world space across all axes', () => {
    const doc = makeDoc();
    const before = snapshotDoc(doc);
    const bounds = computeAssemblyBounds(doc, catalog);

    for (const axis of ['x', 'y', 'z'] as const) {
      for (const flipped of [false, true]) {
        const state: AssemblyState = {
          ...createDefaultAssemblyState(),
          cutaway: { enabled: true, axis, position: 0.35, flipped },
        };
        const visual = computeAssemblyVisualOffsets(doc, catalog, state);
        expect(visual.active).toBe(true);
        expect(visual.cutawayActive).toBe(true);
        expect(visual.clipPlane).not.toBeNull();
        expect(visual.threeClipPlane).not.toBeNull();

        const desc = computeCutawayPlane(state.cutaway, bounds);
        const plane = visual.threeClipPlane!;
        expect(plane.normal.length()).toBeCloseTo(1, 10);

        // Verify signed distance matches between Breadbox mm space and Three.js space
        const testPointsMm: Vec3[] = [
          [bounds.min[0] - 10, bounds.min[1] - 10, bounds.min[2] - 10],
          [bounds.center[0], bounds.center[1], bounds.center[2]],
          [bounds.max[0] + 10, bounds.max[1] + 10, bounds.max[2] + 10],
          [
            axis === 'x' ? desc.cutCoordMm : 0,
            axis === 'y' ? desc.cutCoordMm : 0,
            axis === 'z' ? desc.cutCoordMm : 0,
          ],
        ];

        for (const pMm of testPointsMm) {
          const dMm =
            desc.normal[0] * pMm[0] +
            desc.normal[1] * pMm[1] +
            desc.normal[2] * pMm[2] +
            desc.constant;
          const [tx, ty, tz] = breadboxToThreeCoords(pMm);
          const dThree =
            plane.normal.x * tx +
            plane.normal.y * ty +
            plane.normal.z * tz +
            plane.constant;
          expect(dThree).toBeCloseTo(dMm * SCENE_MM_SCALE, 10);
        }
      }
    }

    // Disabled cutaway returns null Three.js plane
    const disabled = computeCutawayPlane(
      { enabled: false, axis: 'x', position: 0.5, flipped: false },
      bounds,
    );
    expect(toThreeCutawayPlane(disabled)).toBeNull();
    expect(toThreeCutawayPlane(null)).toBeNull();
    expect(snapshotDoc(doc)).toBe(before);
  });

  it('tracks step playback visibility without mutating ProjectDoc', () => {
    const doc = makeDoc();
    const before = snapshotDoc(doc);
    const steps = generateAssemblySteps(doc, catalog);
    expect(steps.length).toBeGreaterThan(2);

    const midState: AssemblyState = {
      ...createDefaultAssemblyState(),
      activeStepIndex: 1,
      stepProgress: 0.5,
      explodeFactor: steps[1].explodeFactor,
      playing: true,
    };
    const visual = computeAssemblyVisualOffsets(doc, catalog, midState);
    expect(visual.active).toBe(true);
    expect(visual.stepFilterActive).toBe(true);
    expect(visual.itemVisibility.base.visible).toBe(true);
    expect(visual.itemVisibility.lid.visible).toBe(false);
    expect(visual.wireVisibility.w1.visible).toBe(false);

    // At final step completed, all parts and wires are visible
    const endState: AssemblyState = {
      ...createDefaultAssemblyState(),
      activeStepIndex: steps.length - 1,
      stepProgress: 1,
      explodeFactor: 0,
      playing: false,
    };
    const endVisual = computeAssemblyVisualOffsets(doc, catalog, endState);
    expect(endVisual.itemVisibility.base.visible).toBe(true);
    expect(endVisual.itemVisibility.lid.visible).toBe(true);
    expect(endVisual.wireVisibility.w1.visible).toBe(true);
    expect(snapshotDoc(doc)).toBe(before);
  });

  it('guards non-finite explode factor and cutaway coordinates safely', () => {
    const doc = makeDoc();
    const visual = computeAssemblyVisualOffsets(doc, catalog, {
      ...createDefaultAssemblyState(),
      explodeFactor: Number.NaN,
      cutaway: { enabled: true, axis: 'z', position: Number.POSITIVE_INFINITY, flipped: false },
    });
    expect(visual.explodeActive).toBe(false);
    expect(visual.cutawayActive).toBe(true);
    expect(Number.isFinite(visual.threeClipPlane!.constant)).toBe(true);
    expect(Number.isFinite(visual.threeClipPlane!.normal.y)).toBe(true);
  });

  it('walks parent chain in isEffectivelyVisible so hidden groups block raycasting', () => {
    const root = new THREE.Group();
    const childGroup = new THREE.Group();
    const mesh = new THREE.Mesh();
    root.add(childGroup);
    childGroup.add(mesh);

    expect(isEffectivelyVisible(mesh)).toBe(true);
    childGroup.visible = false;
    expect(isEffectivelyVisible(mesh)).toBe(false);
    childGroup.visible = true;
    root.visible = false;
    expect(isEffectivelyVisible(mesh)).toBe(false);
    expect(isEffectivelyVisible(null)).toBe(false);
    expect(isEffectivelyVisible(undefined)).toBe(false);
  });

  it('snaps exploded drag coordinates in unexploded doc space rather than visual offset space', () => {
    // Component at doc (10, 20, 0) mm -> Three (1.0, 0, -2.0).
    // Active explode offset (12.3, 4.7, 30) mm -> Three (1.23, 3.0, -0.47).
    const offsetMm: Vec3 = [12.3, 4.7, 30];
    const origVisualPos: Vec3 = [1.0 + 1.23, 3.0, -2.0 - 0.47];

    // Drag +0.26 Three units on X (+2.6 mm) and -0.22 on Z (+2.2 mm Y).
    // Unexploded X = 1.0 + 0.26 = 1.26 -> snaps to 1.5 (15 mm), NOT 2.49 -> 2.5!
    // Unexploded Z = -2.0 - 0.22 = -2.22 -> snaps to -2.0 (20 mm).
    const snapped = computeExplodedDragPosition({
      origPos: origVisualPos,
      delta: [0.26, 0, -0.22],
      offsetMm,
      axis: 'xz',
      snapOn: true,
    });
    expect(snapped.docPosMm[0]).toBeCloseTo(15, 6);
    expect(snapped.docPosMm[1]).toBeCloseTo(20, 6);
    expect(snapped.docPosMm[2]).toBeCloseTo(0, 6);
    expect(snapped.visualPos[0]).toBeCloseTo(1.5 + 1.23, 6);
    expect(snapped.visualPos[1]).toBeCloseTo(3.0, 6);
    expect(snapped.visualPos[2]).toBeCloseTo(-2.0 - 0.47, 6);

    // Without snapping, preserves exact unexploded delta
    const free = computeExplodedDragPosition({
      origPos: origVisualPos,
      delta: [0.26, 0.1, -0.22],
      offsetMm,
      axis: 'y',
      snapOn: false,
    });
    expect(free.docPosMm[0]).toBeCloseTo(10, 6);
    expect(free.docPosMm[1]).toBeCloseTo(20, 6);
    expect(free.docPosMm[2]).toBeCloseTo(1, 6);
  });

  it('detects clipped pin-label world positions against the active cutaway plane', () => {
    // Keep x <= 2.0 (normal = [-1, 0, 0], constant = +2.0)
    const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 2.0);
    expect(isPointClippedByPlane(new THREE.Vector3(1.5, 0, 0), plane, true)).toBe(false);
    expect(isPointClippedByPlane(new THREE.Vector3(2.0, 0, 0), plane, true)).toBe(false);
    expect(isPointClippedByPlane(new THREE.Vector3(2.5, 0, 0), plane, true)).toBe(true);
    // Disabled clipping never clips
    expect(isPointClippedByPlane(new THREE.Vector3(99, 0, 0), plane, false)).toBe(false);
    expect(isPointClippedByPlane(new THREE.Vector3(99, 0, 0), null, true)).toBe(false);
  });
});
