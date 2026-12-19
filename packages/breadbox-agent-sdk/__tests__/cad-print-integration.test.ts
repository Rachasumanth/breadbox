// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { analyzeStlDfm } from '@breadbox/cad';
import { getTemplate } from '@breadbox/projects';
import { verifyCadPrintability, verifyMechanical } from '../src/verifiers.js';
import { buildProjectManifest } from '../src/ContextManager.js';
import type { AgentProjectSnapshot } from '../src/types.js';

function makeOpenBoxStlBase64(): string {
  // Build a binary STL with only 2 triangles (open sheet, non-watertight, zero volume)
  const triCount = 2;
  const buf = Buffer.alloc(84 + triCount * 50);
  buf.writeUInt32LE(triCount, 80);
  const writeTri = (idx: number, a: number[], b: number[], c: number[]) => {
    const off = 84 + idx * 50;
    buf.writeFloatLE(0, off); buf.writeFloatLE(0, off + 4); buf.writeFloatLE(1, off + 8);
    buf.writeFloatLE(a[0], off + 12); buf.writeFloatLE(a[1], off + 16); buf.writeFloatLE(a[2], off + 20);
    buf.writeFloatLE(b[0], off + 24); buf.writeFloatLE(b[1], off + 28); buf.writeFloatLE(b[2], off + 32);
    buf.writeFloatLE(c[0], off + 36); buf.writeFloatLE(c[1], off + 40); buf.writeFloatLE(c[2], off + 44);
  };
  writeTri(0, [0, 0, 0], [20, 0, 0], [20, 20, 0]);
  writeTri(1, [0, 0, 0], [20, 20, 0], [0, 20, 0]);
  return buf.toString('base64');
}

function makeBaseDoc(name: string) {
  const doc = structuredClone(getTemplate('tpl-plant-waterer')!);
  doc.id = name;
  doc.meta.name = name;
  doc.components = {};
  doc.nets = {};
  doc.wires = {};
  (doc as any).build = {};
  return doc;
}

describe('CAD Print-Readiness & Component Integration Verifiers', () => {
  it('PASS: good rover where wheels sit outside chassis with clearance and PCB rests flush on deck', () => {
    const doc = makeBaseDoc('good-rover');
    const motorPart = catalog.get('tt-gear-motor');
    const motorBbox = motorPart?.mechanical.bbox ?? [70, 22, 22];
    const unoPart = catalog.get('arduino-uno-r3');
    const unoBbox = unoPart?.mechanical.bbox ?? [68.6, 53.4, 15];

    // Custom rover chassis: deck [-80..80] x [-50..50] x [0..6] + side rails x[-80..80] y[-50..-44] / [44..50] z[6..18]
    (doc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'rover_chassis',
            custom: {
              name: 'rover_chassis',
              primitives: [
                { name: 'deck', type: 'box', size: [160, 100, 6], position: [0, 0, 3], operation: 'add' },
                { name: 'rail_left', type: 'box', size: [160, 6, 12], position: [0, -47, 12], operation: 'add' },
                { name: 'rail_right', type: 'box', size: [160, 6, 12], position: [0, 47, 12], operation: 'add' },
              ],
            },
          },
        },
      ],
    };

    // Place Uno flush on deck topZ = 6 mm
    doc.components['uno'] = {
      partId: 'arduino-uno-r3',
      label: 'ECU',
      transform: { position: [0, 0, 6], rotation: [0, 0, 0, 1] },
    };
    // Place left & right TT motors cleanly outside the ±50 mm rails with 4 mm clearance
    doc.components['m_left'] = {
      partId: 'tt-gear-motor',
      label: 'Front-Left Motor',
      transform: { position: [40, -(50 + 4 + motorBbox[1] / 2), 0], rotation: [0, 0, 0, 1] },
    };
    doc.components['m_right'] = {
      partId: 'tt-gear-motor',
      label: 'Front-Right Motor',
      transform: { position: [40, 50 + 4 + motorBbox[1] / 2, 0], rotation: [0, 0, 0, 1] },
    };

    const snap: AgentProjectSnapshot = { doc };
    const mech = verifyMechanical(snap, catalog);
    expect(mech.pass).toBe(true);
    expect(mech.errors).toEqual([]);
    expect(unoBbox[0]).toBeGreaterThan(0);

    const cad = verifyCadPrintability(snap, catalog);
    expect(cad.pass).toBe(true);

    const manifest = buildProjectManifest(snap, catalog);
    expect(manifest).toContain('CAD DFM & SOLID FACES:');
    expect(manifest).toContain('custom:rover_chassis');
    expect(manifest).toContain('topZ=');
    expect(manifest).not.toContain('[CLIP:');
    expect(manifest).not.toContain('[FLOATING');
  });

  it('FAIL: bad rover mirroring user screenshot where wheels clip straight through CAD chassis walls', () => {
    const doc = makeBaseDoc('bad-rover');
    (doc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'rover_chassis',
            custom: {
              name: 'rover_chassis',
              primitives: [
                { name: 'deck', type: 'box', size: [180, 100, 6], position: [0, 0, 3], operation: 'add' },
                { name: 'wall_left', type: 'box', size: [180, 6, 20], position: [0, -47, 16], operation: 'add' },
                { name: 'wall_right', type: 'box', size: [180, 6, 20], position: [0, 47, 16], operation: 'add' },
              ],
            },
          },
        },
      ],
    };

    // Place wheel right through the left wall at y = -47, z = 0..22
    doc.components['wheel_l'] = {
      partId: 'tt-gear-motor',
      label: 'Mid-Left TT Motor',
      transform: { position: [0, -47, 0], rotation: [0, 0, 0, 1] },
    };

    const snap: AgentProjectSnapshot = { doc };
    const mech = verifyMechanical(snap, catalog);
    expect(mech.pass).toBe(false);
    const joined = mech.errors.join('\n');
    expect(joined).toContain('rover_chassis:wall_left');
    expect(joined).toMatch(/penetration x=.*mm, y=.*mm, z=.*mm/i);
    expect(joined).toMatch(/Fix:/i);

    const manifest = buildProjectManifest(snap, catalog);
    expect(manifest).toContain('CLIP:rover_chassis:wall_left');
  });

  it('FAIL: floating sensor suspended 15 mm above CAD plate reports exact gapMm', () => {
    const doc = makeBaseDoc('floating-sensor');
    (doc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'base_plate',
            custom: {
              name: 'base_plate',
              primitives: [{ name: 'plate_slab', type: 'box', size: [100, 80, 4], position: [0, 0, 2], operation: 'add' }],
            },
          },
        },
      ],
    };
    // Plate topZ is 4 mm; sensor placed at z = 19 mm -> gap = 15.0 mm
    doc.components['sensor_1'] = {
      partId: 'hcsr04',
      label: 'Floating Ultrasonic',
      transform: { position: [0, 0, 19], rotation: [0, 0, 0, 1] },
    };

    const snap: AgentProjectSnapshot = { doc };
    const mech = verifyMechanical(snap, catalog);
    expect(mech.pass).toBe(false);
    expect(mech.errors.join('\n')).toMatch(/Floating component:.*15\.0 mm/i);

    const manifest = buildProjectManifest(snap, catalog);
    expect(manifest).toContain('[FLOATING gap=15mm]');
  });

  it('WARN: tight clearance (< 1.5 mm) between moving wheel/motor and CAD wall', () => {
    const doc = makeBaseDoc('tight-clearance');
    const motorBbox = catalog.get('tt-gear-motor')?.mechanical.bbox ?? [70, 22, 22];
    (doc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'chassis',
            custom: {
              name: 'chassis',
              primitives: [{ name: 'body', type: 'box', size: [120, 80, 20], position: [0, 0, 10], operation: 'add' }],
            },
          },
        },
      ],
    };
    // Wall ends at y = 40; place motor with 0.8 mm gap -> center y = 40 + 0.8 + bboxY/2
    doc.components['m1'] = {
      partId: 'tt-gear-motor',
      label: 'Close Motor',
      transform: { position: [0, 40 + 0.8 + motorBbox[1] / 2, 0], rotation: [0, 0, 0, 1] },
    };

    const mech = verifyMechanical({ doc }, catalog);
    expect(mech.pass).toBe(true);
    expect(mech.warnings.join('\n')).toMatch(/Tight clearance:.*0\.8 mm/i);
  });

  it('PASS: component inside an explicit subtract cutout opening does not false-trigger collision', () => {
    const doc = makeBaseDoc('cutout-ok');
    (doc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'cutout_wall',
            custom: {
              name: 'cutout_wall',
              primitives: [
                { name: 'panel', type: 'box', size: [100, 10, 40], position: [0, 0, 20], operation: 'add' },
                { name: 'window', type: 'box', size: [50, 16, 25], position: [0, 0, 15], operation: 'subtract' },
              ],
            },
          },
        },
      ],
    };
    doc.components['tiny_sensor'] = {
      partId: 'unknown-tiny',
      label: 'Sensor in window',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    };
    // Manually test with smaller bbox via catalog lookup fallback? Use a known small part if available.
    const smallPart = catalog.get('ldr-photoresistor') ?? catalog.get('led-5mm-red');
    if (smallPart) {
      doc.components['tiny_sensor'] = {
        partId: smallPart.id,
        label: 'Window LED',
        transform: { position: [0, 0, 10], rotation: [0, 0, 0, 1] },
      };
      const mech = verifyMechanical({ doc }, catalog);
      expect(mech.errors.filter((e) => e.includes('CAD collision'))).toEqual([]);
    }
  });

  it('FAIL: verifyCadPrintability rejects disconnected floating islands, thin walls, oversize parts, and non-watertight meshes', () => {
    // 1. Disconnected floating island
    const islandDoc = makeBaseDoc('island');
    (islandDoc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'two_islands',
            custom: {
              name: 'two_islands',
              primitives: [
                { name: 'base', type: 'box', size: [40, 40, 4], position: [0, 0, 2], operation: 'add' },
                { name: 'floating_cap', type: 'box', size: [20, 20, 4], position: [0, 0, 20], operation: 'add' },
              ],
            },
          },
        },
      ],
    };
    const islandRes = verifyCadPrintability({ doc: islandDoc }, catalog);
    expect(islandRes.pass).toBe(false);
    expect(islandRes.errors.join('\n')).toMatch(/disconnected floating/i);

    // 2. Non-watertight STL mesh (real STL analyzer check)
    const openDfm = analyzeStlDfm(makeOpenBoxStlBase64());
    expect(openDfm.printReady).toBe(false);
    expect(openDfm.metrics.watertight).toBe(false);
    expect(openDfm.metrics.boundaryEdges).toBeGreaterThan(0);

    // 3. Real thin wall (< 1.6 mm) + oversize (> 220 mm) via plate with placed component
    const badDfmDoc = makeBaseDoc('bad-dfm');
    badDfmDoc.components['uno'] = {
      partId: 'arduino-uno-r3',
      label: 'ECU',
      transform: { position: [0, 0, 1], rotation: [0, 0, 0, 1] },
    };
    (badDfmDoc as any).build = { cad: [{ kind: 'plate', options: { thicknessMm: 1.0, marginMm: 100 } }] };
    const badDfmRes = verifyCadPrintability({ doc: badDfmDoc }, catalog);
    expect(badDfmRes.pass).toBe(false);
    const badText = badDfmRes.errors.join('\n');
    expect(badText).toMatch(/wall thickness.*below minimum/i);
    expect(badText).toMatch(/exceeds printer build volume/i);

    // 4. Real severe unsupported overhang (> 35% surface area steeper than 45°) via wide T-cantilever custom solid
    const overhangDoc = makeBaseDoc('overhang-dfm');
    (overhangDoc as any).build = {
      cad: [
        {
          kind: 'custom',
          options: {
            name: 'cantilever_t',
            custom: {
              name: 'cantilever_t',
              primitives: [
                { name: 'stem', type: 'box', size: [12, 12, 20], position: [0, 0, 10], operation: 'add' },
                { name: 'cap', type: 'box', size: [120, 120, 4], position: [0, 0, 21.5], operation: 'add' },
              ],
            },
          },
        },
      ],
    };
    const overhangRes = verifyCadPrintability({ doc: overhangDoc }, catalog);
    expect(overhangRes.pass).toBe(false);
    expect(overhangRes.errors.join('\n')).toMatch(/overhangs.*chamfer\/fillet/i);
  });
});
