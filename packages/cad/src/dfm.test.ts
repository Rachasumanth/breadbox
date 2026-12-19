import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  analyzeCadSolids,
  analyzeMeshDfm,
  analyzeStlDfm,
  checkComponentAgainstCad,
  generateCad,
  parseBinaryStl,
  type CustomCadSpec,
  type RawTriangleMesh,
} from './index.js';

/** Build an outward-wound closed axis-aligned box mesh [minX..maxX, minY..maxY, minZ..maxZ]. */
function makeBoxMesh(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): RawTriangleMesh {
  const verts = [
    [minX, minY, minZ], // 0
    [maxX, minY, minZ], // 1
    [maxX, maxY, minZ], // 2
    [minX, maxY, minZ], // 3
    [minX, minY, maxZ], // 4
    [maxX, minY, maxZ], // 5
    [maxX, maxY, maxZ], // 6
    [minX, maxY, maxZ], // 7
  ];
  const tris: [number, number, number][] = [
    // bottom (-Z)
    [0, 2, 1],
    [0, 3, 2],
    // top (+Z)
    [4, 5, 6],
    [4, 6, 7],
    // front (-Y)
    [0, 1, 5],
    [0, 5, 4],
    // back (+Y)
    [2, 3, 7],
    [2, 7, 6],
    // left (-X)
    [0, 4, 7],
    [0, 7, 3],
    // right (+X)
    [1, 2, 6],
    [1, 6, 5],
  ];
  return { verts, tris };
}

/** Merge two independent meshes without sharing vertex indices. */
function mergeMeshes(a: RawTriangleMesh, b: RawTriangleMesh): RawTriangleMesh {
  const offset = a.verts.length;
  return {
    verts: [...a.verts, ...b.verts],
    tris: [...a.tris, ...b.tris.map(([i, j, k]): [number, number, number] => [i + offset, j + offset, k + offset])],
  };
}

describe('strict print-readiness / DFM analyzer', () => {
  it('PASSES a watertight printable box seated on Z=0', () => {
    const box = makeBoxMesh(-20, -15, 0, 20, 15, 10);
    const report = analyzeMeshDfm(box);
    expect(report.printReady).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.metrics.watertight).toBe(true);
    expect(report.metrics.isVolume).toBe(true);
    expect(report.metrics.boundaryEdges).toBe(0);
    expect(report.metrics.nonManifoldEdges).toBe(0);
    expect(report.metrics.inconsistentWindingEdges).toBe(0);
    expect(report.metrics.invertedNormals).toBe(false);
    expect(report.metrics.shellCount).toBe(1);
    expect(report.metrics.floatingShells).toBe(0);
    expect(report.metrics.flatBase).toBe(true);
    expect(report.metrics.bedContactAreaMm2).toBeCloseTo(40 * 30, 1);
    expect(report.metrics.volumeMm3).toBeCloseTo(40 * 30 * 10, 1);
    expect(report.metrics.needsSupports).toBe(false);
    expect(report.metrics.fitsBuildVolume).toBe(true);
  });

  it('FAILS an open / non-manifold box', () => {
    // Open box (drop top face -> 4 boundary edges)
    const open = makeBoxMesh(0, 0, 0, 20, 20, 10);
    open.tris = open.tris.slice(2); // remove bottom face (actually indices 0,1)
    const openReport = analyzeMeshDfm(open);
    expect(openReport.printReady).toBe(false);
    expect(openReport.metrics.watertight).toBe(false);
    expect(openReport.metrics.boundaryEdges).toBe(4);
    expect(openReport.errors.some((e) => e.toLowerCase().includes('watertight'))).toBe(true);

    // Non-manifold edge (add an extra fin triangle sharing an edge with 2 faces -> 3 faces on edge)
    const nm = makeBoxMesh(0, 0, 0, 20, 20, 10);
    nm.verts.push([10, 10, 25]);
    nm.tris.push([4, 5, 8]); // edge 4-5 already shared by 2 faces
    const nmReport = analyzeMeshDfm(nm);
    expect(nmReport.printReady).toBe(false);
    expect(nmReport.metrics.nonManifoldEdges).toBeGreaterThan(0);
    expect(nmReport.errors.some((e) => e.toLowerCase().includes('non-manifold'))).toBe(true);
  });

  it('FAILS a disconnected floating island and reports shell count + Z-gap', () => {
    const base = makeBoxMesh(-20, -20, 0, 20, 20, 5);
    const island = makeBoxMesh(-5, -5, 20, 5, 5, 30); // floating 15 mm above base top (z=5)
    const merged = mergeMeshes(base, island);

    const report = analyzeMeshDfm(merged);
    expect(report.printReady).toBe(false);
    expect(report.metrics.shellCount).toBe(2);
    expect(report.metrics.floatingShells).toBe(1);
    expect(report.shells.length).toBe(2);
    const floatingShell = report.shells.find((s) => s.floating)!;
    expect(floatingShell).toBeDefined();
    expect(floatingShell.zGapToBedMm).toBeCloseTo(20, 1);
    expect(floatingShell.zGapToNearestLowerShellMm).toBeCloseTo(15, 1);
    expect(report.errors.some((e) => e.includes('disconnected'))).toBe(true);

    // Allowed when caller explicitly marks multi-part
    const multiPartOk = analyzeMeshDfm(merged, { allowMultiPart: true });
    expect(multiPartOk.printReady).toBe(true);
  });

  it('WARNS and flags needsSupports for extreme overhang geometry', () => {
    const doc = getTemplate('line-follower')!;
    const res = generateCad(doc, catalog, 'custom', {
      custom: {
        name: 'cantilever-t',
        primitives: [
          { name: 'stem', type: 'box', size: [10, 10, 20], position: [0, 0, 10] },
          { name: 'shelf', type: 'box', size: [60, 40, 4], position: [0, 0, 22] },
        ],
      },
    });
    expect(res.ok, res.error).toBe(true);
    const report = analyzeStlDfm(res.stlBase64!);
    expect(report.metrics.watertight).toBe(true);
    expect(report.metrics.shellCount).toBe(1);
    expect(report.metrics.needsSupports).toBe(true);
    expect(report.metrics.overhangAreaPct).toBeGreaterThan(5);
    expect(report.metrics.worstOverhangRegion).not.toBeNull();
    expect(report.metrics.worstOverhangRegion!.angleDeg).toBeCloseTo(90, 0);
    expect(report.warnings.some((w) => w.toLowerCase().includes('overhang'))).toBe(true);
  });

  it('FAILS walls thinner than 1.6 mm (both STL raycast and primitive spec)', () => {
    const thinWall = makeBoxMesh(0, 0, 0, 20, 1.0, 20);
    const report = analyzeMeshDfm(thinWall);
    expect(report.printReady).toBe(false);
    expect(report.metrics.measuredMinWallMm).toBeCloseTo(1.0, 1);
    expect(report.metrics.minWallMm).toBeCloseTo(1.0, 1);
    expect(report.errors.some((e) => e.toLowerCase().includes('wall thickness'))).toBe(true);

    const specReport = analyzeMeshDfm(makeBoxMesh(0, 0, 0, 20, 20, 20), {
      primitives: [{ name: 'fin', type: 'box', size: [10, 0.8, 10], position: [0, 0, 5] }],
    });
    expect(specReport.printReady).toBe(false);
    expect(specReport.metrics.minWallMm).toBeCloseTo(0.8, 1);
  });

  it('FAILS an oversize part exceeding 220x220x250 mm build volume', () => {
    const huge = makeBoxMesh(-125, -50, 0, 125, 50, 20); // 250 mm wide
    const report = analyzeMeshDfm(huge);
    expect(report.printReady).toBe(false);
    expect(report.metrics.fitsBuildVolume).toBe(false);
    expect(report.metrics.bboxMm).toEqual([250, 100, 20]);
    expect(report.errors.some((e) => e.toLowerCase().includes('build volume'))).toBe(true);

    const fitsBigBed = analyzeMeshDfm(huge, { buildVolumeMm: [300, 300, 300] });
    expect(fitsBigBed.printReady).toBe(true);
    expect(fitsBigBed.metrics.fitsBuildVolume).toBe(true);
  });

  it('FAILS inverted normals and inconsistent winding', () => {
    const inverted = makeBoxMesh(0, 0, 0, 20, 20, 20);
    inverted.tris = inverted.tris.map(([a, b, c]) => [a, c, b]);
    const invReport = analyzeMeshDfm(inverted);
    expect(invReport.printReady).toBe(false);
    expect(invReport.metrics.invertedNormals).toBe(true);

    const badWind = makeBoxMesh(0, 0, 0, 20, 20, 20);
    const [a, b, c] = badWind.tris[0];
    badWind.tris[0] = [a, c, b];
    const windReport = analyzeMeshDfm(badWind);
    expect(windReport.printReady).toBe(false);
    expect(windReport.metrics.inconsistentWindingEdges).toBeGreaterThan(0);
  });

  it('WARNS when a part is not seated at Z=0 or has tiny bed contact for its height', () => {
    const tallSpire = makeBoxMesh(-2, -2, 0, 2, 2, 60); // 4x4mm base, 60mm tall -> ratio 15
    const spireReport = analyzeMeshDfm(tallSpire);
    expect(spireReport.warnings.some((w) => w.toLowerCase().includes('tall'))).toBe(true);

    const raised = makeBoxMesh(-10, -10, 5, 10, 10, 15);
    const raisedReport = analyzeMeshDfm(raised);
    expect(raisedReport.metrics.flatBase).toBe(false);
    expect(raisedReport.warnings.some((w) => w.includes('Z=5'))).toBe(true);
  });
});

describe('component vs CAD solid geometry checks', () => {
  const roverSpec: CustomCadSpec = {
    name: 'rover-chassis',
    primitives: [
      { name: 'chassis-deck', type: 'box', size: [120, 80, 4], position: [0, 0, 12] }, // Z: 10..14
      { name: 'left-wall', type: 'box', size: [120, 4, 24], position: [0, -38, 26] }, // Y: -40..-36, Z: 14..38
      { name: 'right-wall', type: 'box', size: [120, 4, 24], position: [0, 38, 26] }, // Y: 36..40, Z: 14..38
      { name: 'usb-cutout', type: 'box', size: [20, 8, 12], position: [0, -38, 24], operation: 'subtract' },
    ],
  };

  it('distinguishes component resting flush on deck from clipping through a wall', () => {
    // PCB resting flush on chassis-deck topZ = 14 mm
    const pcbCheck = checkComponentAgainstCad(
      { id: 'pcb', name: 'ESP32', min: [-25, -15, 14], max: [25, 15, 22] },
      { custom: roverSpec },
    );
    expect(pcbCheck.collides).toBe(false);
    expect(pcbCheck.maxPenetrationMm).toBe(0);
    expect(pcbCheck.supported).toBe(true);
    expect(pcbCheck.supportType).toBe('solid_top');
    expect(pcbCheck.supportSolidName).toBe('chassis-deck');
    expect(pcbCheck.supportZMm).toBeCloseTo(14, 1);
    expect(pcbCheck.gapMm).toBe(0);

    // Wheel clipping inside right-wall (Y: 36..40)
    const wheelClip = checkComponentAgainstCad(
      { id: 'wheel_r', name: 'Right Wheel', min: [-15, 34, 18], max: [15, 58, 48] },
      { custom: roverSpec },
    );
    expect(wheelClip.collides).toBe(true);
    expect(wheelClip.collisions.length).toBeGreaterThan(0);
    const hit = wheelClip.collisions[0];
    expect(hit.solidName).toBe('right-wall');
    expect(hit.penetrationMm).toBeCloseTo(4, 1);
    expect(hit.suggestedFix.axis).toBe('y');
    expect(hit.suggestedFix.deltaMm).toBeGreaterThan(0);

    // Wheel placed cleanly outside right-wall with 3mm clearance
    const wheelClear = checkComponentAgainstCad(
      { id: 'wheel_r', name: 'Right Wheel', min: [-15, 43, 18], max: [15, 67, 48] },
      { custom: roverSpec },
    );
    expect(wheelClear.collides).toBe(false);
    expect(wheelClear.nearestWallClearanceMm).toBeCloseTo(3, 1);
    expect(wheelClear.nearestSolidName).toBe('right-wall');
  });

  it('detects a floating component suspended above the CAD deck with exact gapMm', () => {
    const sensorFloat = checkComponentAgainstCad(
      { id: 'imu', name: 'MPU6050', min: [-10, -10, 29], max: [10, 10, 33] }, // 15 mm above deck topZ=14
      { custom: roverSpec },
    );
    expect(sensorFloat.collides).toBe(false);
    expect(sensorFloat.supported).toBe(false);
    expect(sensorFloat.supportType).toBe('none');
    expect(sensorFloat.supportSolidName).toBe('chassis-deck');
    expect(sensorFloat.supportZMm).toBeCloseTo(14, 1);
    expect(sensorFloat.gapMm).toBeCloseTo(15, 1);
  });

  it('respects subtracted cutouts when checking collisions', () => {
    // Connector positioned squarely inside usb-cutout (X:-10..10, Y:-42..-34, Z:18..30)
    const connCheck = checkComponentAgainstCad(
      { id: 'usb', name: 'USB Plug', min: [-6, -41, 20], max: [6, -35, 28] },
      { custom: roverSpec },
    );
    expect(connCheck.collides).toBe(false);
  });

  it('extracts solidBoxes from generateCad custom output and checks STL-only geometry', () => {
    const doc = getTemplate('line-follower')!;
    const res = generateCad(doc, catalog, 'custom', { custom: roverSpec });
    expect(res.ok, res.error).toBe(true);
    const solidBoxes = (res.extra as any).solidBoxes;
    expect(Array.isArray(solidBoxes)).toBe(true);
    expect(solidBoxes.map((b: any) => b.name)).toEqual([
      'chassis-deck',
      'left-wall',
      'right-wall',
      'usb-cutout',
    ]);

    const analysis = analyzeCadSolids({ custom: roverSpec });
    expect(analysis.solids.length).toBe(3);
    expect(analysis.cutouts.length).toBe(1);
    expect(analysis.cutouts[0].name).toBe('usb-cutout');

    // Parse back STL roundtrip and verify watertightness + shell detection
    const parsed = parseBinaryStl(res.stlBase64!);
    expect(parsed.tris.length).toBe(res.dfm!.triangles);
    const plateRes = generateCad(doc, catalog, 'plate', { thicknessMm: 3, marginMm: 8 });
    expect(plateRes.ok).toBe(true);
    const stlCheck = analyzeStlDfm(plateRes.stlBase64!);
    expect(stlCheck.metrics.watertight).toBe(true);
    expect(stlCheck.metrics.shellCount).toBe(1);
    expect(stlCheck.metrics.flatBase).toBe(true);
    // Real line-follower plate is 196×284.5 mm (exceeds 220×220 bed), with inset wire slots (rim >= 2.5 mm)
    expect(stlCheck.metrics.fitsBuildVolume).toBe(false);
    expect(stlCheck.metrics.minWallMm).toBeGreaterThanOrEqual(2.5);

    // A compact generated servo bracket passes strict print-readiness cleanly
    const bracketRes = generateCad(doc, catalog, 'bracket-servo', { thicknessMm: 3 });
    expect(bracketRes.ok).toBe(true);
    const bracketCheck = analyzeStlDfm(bracketRes.stlBase64!);
    expect(bracketCheck.errors).toEqual([]);
    expect(bracketCheck.printReady).toBe(true);
    expect(bracketCheck.metrics.shellCount).toBe(1);
  });
});

describe('regression tests: degree rotations, built-in DFM & honest minWallMm', () => {
  const doc = getTemplate('line-follower')!;

  it('rotates custom primitives in DEGREES using extrinsic XYZ (Rz * Ry * Rx) matching solidBoxes', () => {
    const cases: Array<{ name: string; prim: CustomCadSpec['primitives'][0]; expectedBbox: [number, number, number] }> = [
      {
        name: 'box-rotZ-90',
        prim: { type: 'box', size: [60, 10, 4], position: [0, 0, 2], rotationDeg: [0, 0, 90] },
        expectedBbox: [10, 60, 4],
      },
      {
        name: 'box-rotY-90',
        prim: { type: 'box', size: [40, 40, 4], position: [0, 0, 20], rotationDeg: [0, 90, 0] },
        expectedBbox: [4, 40, 40],
      },
      {
        name: 'torus-rotX-90',
        prim: { type: 'torus', size: [20, 4], position: [0, 0, 24], rotationDeg: [90, 0, 0] },
        expectedBbox: [48, 8, 48],
      },
    ];
    for (const c of cases) {
      const res = generateCad(doc, catalog, 'custom', { custom: { name: c.name, primitives: [c.prim] } });
      expect(res.ok, res.error).toBe(true);
      const stl = analyzeStlDfm(res.stlBase64!);
      const sb = (res.extra as any).solidBoxes[0];
      for (let axis = 0; axis < 3; axis++) {
        expect(stl.metrics.bboxMm[axis]).toBeCloseTo(c.expectedBbox[axis], 1);
        expect(sb.size[axis]).toBeCloseTo(c.expectedBbox[axis], 1);
      }
    }

    // Compound rotation verifies exact Euler order agreement between manifold-3d and dfm.ts
    const compound = generateCad(doc, catalog, 'custom', {
      custom: {
        name: 'box-compound',
        primitives: [{ type: 'box', size: [40, 20, 10], position: [0, 0, 30], rotationDeg: [30, 45, 60] }],
      },
    });
    expect(compound.ok, compound.error).toBe(true);
    const compoundStl = analyzeStlDfm(compound.stlBase64!);
    const compoundBox = (compound.extra as any).solidBoxes[0];
    for (let axis = 0; axis < 3; axis++) {
      expect(compoundStl.metrics.bboxMm[axis]).toBeCloseTo(compoundBox.size[axis], 1);
    }
  });

  it('subtracts a horizontal axle cylinder [90, 0, 0] cleanly without slicing the wall', () => {
    const res = generateCad(doc, catalog, 'custom', {
      custom: {
        name: 'rover-wall-axle',
        primitives: [
          { name: 'wall', type: 'box', size: [40, 10, 30], position: [0, 0, 15] },
          { name: 'axle', type: 'cylinder', size: [4, 20], position: [0, 0, 15], rotationDeg: [90, 0, 0], operation: 'subtract' },
        ],
      },
    });
    expect(res.ok, res.error).toBe(true);
    const stl = analyzeStlDfm(res.stlBase64!);
    expect(stl.metrics.shellCount).toBe(1);
    expect(stl.metrics.floatingShells).toBe(0);
    expect(stl.metrics.minWallMm).toBeGreaterThanOrEqual(1.6);
    expect(stl.printReady).toBe(true);
    expect(stl.errors).toEqual([]);
    // Exact horizontal cut volume: 40*10*30 - pi*4^2*10 ≈ 11497.3 (tessellated ~11500.6)
    expect(stl.metrics.volumeMm3).toBeGreaterThan(11450);
    expect(stl.metrics.volumeMm3).toBeLessThan(11550);
  });

  it('generates clean brackets, flat-lid enclosure, and multi-part standoffs with honest measured minWallMm', () => {
    for (const kind of ['bracket-motor', 'bracket-ultrasonic', 'bracket-servo'] as const) {
      const res = generateCad(doc, catalog, kind, {});
      expect(res.ok, res.error).toBe(true);
      const stl = analyzeStlDfm(res.stlBase64!);
      expect(stl.printReady, `${kind}: ${stl.errors.join('; ')}`).toBe(true);
      expect(stl.metrics.shellCount).toBe(1);
      expect(stl.metrics.minWallMm).toBeGreaterThanOrEqual(2.0);
      expect(res.dfm!.minWallMm).toBeCloseTo(stl.metrics.minWallMm, 2);
      expect(res.printability!.minWallMm).toBeCloseTo(stl.metrics.minWallMm, 2);
    }

    // Compact enclosure + flat lid beside body fits inside 220x220 bed with zero floating islands
    const compactDoc = structuredClone(getTemplate('weather-station')!);
    const firstId = Object.keys(compactDoc.components)[0];
    compactDoc.components = { [firstId]: compactDoc.components[firstId] };
    compactDoc.nets = {};
    compactDoc.wires = {};
    const enc = generateCad(compactDoc, catalog, 'enclosure', {});
    expect(enc.ok, enc.error).toBe(true);
    expect(enc.dfm!.multiPart).toBe(true);
    expect(enc.printability!.multiPart).toBe(true);
    expect((enc.extra as any).multiPart).toBe(true);
    const encStl = analyzeStlDfm(enc.stlBase64!, { allowMultiPart: true });
    expect(encStl.metrics.shellCount).toBe(2);
    expect(encStl.metrics.floatingShells).toBe(0);
    expect(encStl.metrics.overhangAreaPct).toBeLessThan(5);
    expect(encStl.metrics.minWallMm).toBeGreaterThanOrEqual(1.6);
    expect(encStl.printReady, encStl.errors.join('; ')).toBe(true);
    expect(enc.dfm!.minWallMm).toBeCloseTo(encStl.metrics.minWallMm, 2);

    // 4 standoffs emit multiPart: true and pass strict DFM with allowMultiPart
    const standoffs = generateCad(doc, catalog, 'standoffs', {});
    expect(standoffs.ok, standoffs.error).toBe(true);
    expect(standoffs.dfm!.multiPart).toBe(true);
    expect(standoffs.printability!.multiPart).toBe(true);
    expect((standoffs.extra as any).multiPart).toBe(true);
    const standStl = analyzeStlDfm(standoffs.stlBase64!, { allowMultiPart: true });
    expect(standStl.metrics.shellCount).toBe(4);
    expect(standStl.metrics.floatingShells).toBe(0);
    expect(standStl.metrics.minWallMm).toBeGreaterThanOrEqual(1.6);
    expect(standStl.printReady, standStl.errors.join('; ')).toBe(true);
    expect(standoffs.dfm!.minWallMm).toBeCloseTo(standStl.metrics.minWallMm, 2);
  });

  it('ignores fully-enclosed additive primitives in minPrimitiveWallMm but flags protruding or carved ones', () => {
    const outerMesh = makeBoxMesh(-10, -10, 0, 10, 10, 20);
    const enclosed = analyzeMeshDfm(outerMesh, {
      primitives: [
        { name: 'body', type: 'box', size: [20, 20, 20], position: [0, 0, 10] },
        { name: 'inner-fillet', type: 'box', size: [6, 0.8, 6], position: [0, 0, 10] },
      ],
    });
    expect(enclosed.printReady).toBe(true);
    expect(enclosed.metrics.minWallMm).toBeGreaterThanOrEqual(1.6);

    const protruding = analyzeMeshDfm(outerMesh, {
      primitives: [
        { name: 'body', type: 'box', size: [20, 20, 20], position: [0, 0, 10] },
        { name: 'thin-tab', type: 'box', size: [30, 0.8, 6], position: [0, 0, 10] },
      ],
    });
    expect(protruding.printReady).toBe(false);
    expect(protruding.metrics.minWallMm).toBeCloseTo(0.8, 1);

    const carved = analyzeMeshDfm(outerMesh, {
      primitives: [
        { name: 'body', type: 'box', size: [20, 20, 20], position: [0, 0, 10] },
        { name: 'rib', type: 'box', size: [6, 0.8, 6], position: [0, 0, 10] },
        { name: 'cavity', type: 'box', size: [12, 12, 12], position: [0, 0, 10], operation: 'subtract' },
      ],
    });
    expect(carved.printReady).toBe(false);
    expect(carved.metrics.minWallMm).toBeCloseTo(0.8, 1);
  });
});
