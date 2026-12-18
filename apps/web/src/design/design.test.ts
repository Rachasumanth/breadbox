import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import type { Part, ProjectDoc } from '../types';
import {
  alignComponents,
  computeCollisions,
  dropToFloor,
  duplicateComponents,
  eulerDegToQuat,
  mirrorComponents,
  quatToEulerDeg,
  resetOrientation,
  snapToSurface,
} from './utils';

const parts = catalog.all() as unknown as Part[];

function baseDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 't',
    meta: { name: 'T', ownerId: 'local', createdAt: '', updatedAt: '', rev: 0 },
    catalogVersion: '0.1.0',
    components: {
      a: { id: 'a', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      b: { id: 'b', partId: 'sg90-servo', transform: { position: [10, 0, 0], rotation: [0, 0, 0, 1] } },
    },
    mates: {},
    nets: {},
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', files: {}, entry: 'sketch.ino', libraries: [] },
  };
}

describe('DESIGN mode transforms & layout helpers', () => {
  it('round-trips Euler angles through a quaternion', () => {
    const q = eulerDegToQuat(15, 30, -30);
    const e = quatToEulerDeg(q);
    expect(e.rx).toBeCloseTo(15, 0);
    expect(e.ry).toBeCloseTo(30, 0);
    expect(e.rz).toBeCloseTo(-30, 0);
  });

  it('detects real 3D overlaps with penetration in mm and clears them when separated', () => {
    const doc = baseDoc();
    doc.components.b.transform.position = [5, 0, 0];
    const cols = computeCollisions(doc, parts);
    expect(cols.length).toBe(1);
    expect(cols[0].message).toContain('Overlap:');
    expect(cols[0].penetrationMm).toBeGreaterThan(0);
    doc.components.b.transform.position = [200, 0, 0];
    expect(computeCollisions(doc, parts)).toEqual([]);
  });

  it('aligns multiple components on edges and centers', () => {
    const doc = baseDoc();
    doc.components.b.transform.position = [150, 90, 0];
    const left = alignComponents(doc, parts, ['a', 'b'], 'left');
    // Left edges (x - halfWidth) must coincide after Align Left.
    expect(left.components.a.transform.position[0] - 34.3).toBeCloseTo(left.components.b.transform.position[0] - 11.1, 1);
    const centered = alignComponents(doc, parts, ['a', 'b'], 'centerX');
    expect(centered.components.a.transform.position[0]).toBeCloseTo(centered.components.b.transform.position[0], 1);
    const front = alignComponents(doc, parts, ['a', 'b'], 'front');
    // Front edges (y - halfDepth) coincide after Align Front.
    expect(front.components.a.transform.position[1] - 26.7).toBeCloseTo(front.components.b.transform.position[1] - 5.9, 1);
  });

  it('mirrors left↔right, duplicates, drops to floor, resets orientation and snaps to surface', () => {
    const doc = baseDoc();
    doc.components.b.transform.position = [100, 0, 20];
    doc.components.b.transform.rotation = eulerDegToQuat(0, 45, 0);
    doc.components.a.transform.position[0] = -50;
    const mirrored = mirrorComponents(doc, parts, ['a', 'b']);
    // Mirror swaps the sides around the selection center while preserving the center.
    expect(mirrored.components.a.transform.position[0]).toBeGreaterThan(0);
    expect(mirrored.components.b.transform.position[0]).toBeLessThan(0);
    // The combined selection bounding box stays centered on the same X coordinate.
    const boundsCenter = (comps: typeof doc.components) => {
      const a = comps.a.transform.position[0];
      const b = comps.b.transform.position[0];
      return (Math.min(a - 34.3, b - 12.02) + Math.max(a + 34.3, b + 12.02)) / 2;
    };
    expect(boundsCenter(mirrored.components)).toBeCloseTo(boundsCenter(doc.components), 0);
    const dup = duplicateComponents(doc, parts, ['b']);
    expect(dup.newIds.length).toBe(1);
    expect(dup.doc.components[dup.newIds[0]]).toBeTruthy();
    const dropped = dropToFloor(doc, ['b']);
    expect(dropped.components.b.transform.position[2]).toBe(0);
    const reset = resetOrientation(doc, ['b']);
    expect(reset.components.b.transform.rotation).toEqual([0, 0, 0, 1]);
    // Stack b directly above a: snapToSurface lifts b to the top of a's bbox
    const stacked = baseDoc();
    stacked.components.b.transform.position = [0, 0, 50];
    const snapped = snapToSurface(stacked, parts, 'b');
    expect(snapped.components.b.transform.position[2]).toBeCloseTo(15, 0);
  });
});
