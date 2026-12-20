// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINTER_BED_MM,
  FILAMENT_MATERIALS,
  PRINTER_BED_PRESETS,
  advisePartOrientation,
  analyzeDfmHeatmap,
  buildEnclosurePlan,
  estimatePrintJob,
  packPartsOnBed,
  validateEnclosureSpec,
  type RawTriangleMesh,
} from './index.js';

/** Outward-wound axis-aligned closed box mesh. */
function makeBoxMesh(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): RawTriangleMesh {
  const verts = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [maxX, maxY, minZ],
    [minX, maxY, minZ],
    [minX, minY, maxZ],
    [maxX, minY, maxZ],
    [maxX, maxY, maxZ],
    [minX, maxY, maxZ],
  ];
  const tris: [number, number, number][] = [
    [0, 2, 1], [0, 3, 2], // -Z
    [4, 5, 6], [4, 6, 7], // +Z
    [0, 1, 5], [0, 5, 4], // -Y
    [2, 3, 7], [2, 7, 6], // +Y
    [0, 4, 7], [0, 7, 3], // -X
    [1, 2, 6], [1, 6, 5], // +X
  ];
  return { verts, tris };
}

/** Merge two meshes without sharing vertices. */
function mergeMeshes(a: RawTriangleMesh, b: RawTriangleMesh): RawTriangleMesh {
  const off = a.verts.length;
  return {
    verts: [...a.verts, ...b.verts],
    tris: [...a.tris, ...b.tris.map(([i, j, k]): [number, number, number] => [i + off, j + off, k + off])],
  };
}

/**
 * Watertight L-bracket prism extruded along Y in [0..depth] with an interior 90° concave corner at (t, t).
 * Base spans X ∈ [0..w], Z ∈ [0..t]; vertical leg spans X ∈ [0..t], Z ∈ [t..h].
 */
function makeLBracketMesh(w = 40, h = 40, t = 6, depth = 20): RawTriangleMesh {
  // 2D CCW profile in XZ plane
  const profile: [number, number][] = [
    [0, 0],
    [w, 0],
    [w, t],
    [t, t],
    [t, h],
    [0, h],
  ];
  const n = profile.length;
  const verts: number[][] = [];
  for (const [x, z] of profile) verts.push([x, 0, z]);     // front y=0 (indices 0..n-1)
  for (const [x, z] of profile) verts.push([x, depth, z]); // back  y=depth (indices n..2n-1)

  const tris: [number, number, number][] = [];
  // Front face (y=0, normal -Y) -> triangulate as 2 rectangles: [0,1,2,3] + [0,3,4,5]
  tris.push([0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]);
  // Back face (y=depth, normal +Y)
  tris.push([n + 0, n + 2, n + 1], [n + 0, n + 3, n + 2], [n + 0, n + 4, n + 3], [n + 0, n + 5, n + 4]);
  // Side walls (outward normals)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([i, n + j, j], [i, n + i, n + j]);
  }
  return { verts, tris };
}

/** Verify no pair of placements overlaps and minimum spacing is respected. */
function assertNoOverlapAndInBounds(
  result: ReturnType<typeof packPartsOnBed>,
  spacingMm: number,
): void {
  const { minX, minY, maxX, maxY } = result.usableBounds;
  for (const plate of result.plates) {
    for (const p of plate.placements) {
      expect(p.x).toBeGreaterThanOrEqual(minX - 1e-4);
      expect(p.y).toBeGreaterThanOrEqual(minY - 1e-4);
      expect(p.x + p.widthMm).toBeLessThanOrEqual(maxX + 1e-4);
      expect(p.y + p.depthMm).toBeLessThanOrEqual(maxY + 1e-4);
    }
    for (let i = 0; i < plate.placements.length; i++) {
      for (let j = i + 1; j < plate.placements.length; j++) {
        const a = plate.placements[i];
        const b = plate.placements[j];
        const gapX = Math.max(b.x - (a.x + a.widthMm), a.x - (b.x + b.widthMm));
        const gapY = Math.max(b.y - (a.y + a.depthMm), a.y - (b.y + b.depthMm));
        expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(spacingMm - 1e-4);
      }
    }
  }
}

describe('print-bed packing (MaxRects)', () => {
  it('exposes default 220×220×250 and standard presets', () => {
    expect(DEFAULT_PRINTER_BED_MM).toEqual([220, 220, 250]);
    expect(PRINTER_BED_PRESETS['compact-180'].bedSizeMm).toEqual([180, 180, 180]);
    expect(PRINTER_BED_PRESETS['standard-220'].bedSizeMm).toEqual([220, 220, 250]);
    expect(PRINTER_BED_PRESETS['corexy-256'].bedSizeMm).toEqual([256, 256, 256]);
    expect(PRINTER_BED_PRESETS['large-350'].bedSizeMm).toEqual([350, 350, 350]);
  });

  it('packs multiple parts onto one plate with non-overlap and spacing', () => {
    const res = packPartsOnBed(
      [
        { id: 'box-a', sizeMm: [60, 40, 20], quantity: 3 },
        { id: 'plate-b', sizeMm: [80, 50, 5], quantity: 2 },
        { id: 'cap-c', sizeMm: [30, 30, 10], quantity: 4 },
      ],
      { preset: 'standard-220', marginMm: 5, skirtMm: 4, spacingMm: 4 },
    );
    expect(res.ok).toBe(true);
    expect(res.plateCount).toBe(1);
    expect(res.totalPartsPlaced).toBe(9);
    expect(res.rejected).toEqual([]);
    expect(res.plates[0].utilizationPct).toBeGreaterThan(20);
    assertNoOverlapAndInBounds(res, 4);
  });

  it('rotates parts 90° automatically when needed to fit', () => {
    // Usable bed: 180 - 2*(5+5) = 160 wide, custom rectangular bed 140×200
    const res = packPartsOnBed(
      [{ id: 'long-bar', sizeMm: [170, 40, 12] }],
      { bedSizeMm: [140, 200, 200], marginMm: 5, skirtMm: 5, spacingMm: 4, allowRotation: true },
    );
    expect(res.ok).toBe(true);
    expect(res.plates[0].placements[0].rotated).toBe(true);
    expect(res.plates[0].placements[0].widthMm).toBe(40);
    expect(res.plates[0].placements[0].depthMm).toBe(170);
    assertNoOverlapAndInBounds(res, 4);

    // Without rotation, the same part must be rejected
    const noRot = packPartsOnBed(
      [{ id: 'long-bar', sizeMm: [170, 40, 12] }],
      { bedSizeMm: [140, 200, 200], marginMm: 5, skirtMm: 5, spacingMm: 4, allowRotation: false },
    );
    expect(noRot.ok).toBe(false);
    expect(noRot.rejected[0].reason).toBe('exceeds_footprint');
  });

  it('overflows across multiple plates and rejects oversized/invalid parts', () => {
    const res = packPartsOnBed(
      [
        { id: 'tile', sizeMm: [100, 100, 15], quantity: 6 },
        { id: 'giant-xy', sizeMm: [300, 100, 10] },
        { id: 'too-tall', sizeMm: [40, 40, 300] },
        { id: 'bad-dim', sizeMm: [0, 20, 10] },
      ],
      { preset: 'standard-220', marginMm: 5, skirtMm: 4, spacingMm: 4 },
    );
    expect(res.ok).toBe(false);
    expect(res.totalPartsPlaced).toBe(6);
    expect(res.plateCount).toBeGreaterThanOrEqual(2);
    expect(res.rejected.map((r) => r.reason).sort()).toEqual([
      'exceeds_footprint',
      'exceeds_height',
      'invalid_dimensions',
    ]);
    expect(res.diagnostics.some((d) => d.code === 'PACK_MULTI_PLATE')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'PACK_OUT_OF_BED')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'PACK_HEIGHT_EXCEEDED')).toBe(true);
    assertNoOverlapAndInBounds(res, 4);
  });
});

describe('orientation advisor', () => {
  it('ranks flat-lying slab above tall upright orientation', () => {
    // Tall thin slab along Z: 10×40×80 -> rotating +X or -X up puts 40×80 flat on bed
    const tallSlab = makeBoxMesh(0, 0, 0, 10, 40, 80);
    const res = advisePartOrientation(tallSlab);
    expect(res.orientations.length).toBe(6);
    expect(res.recommended.zHeightMm).toBe(10);
    expect(res.recommended.contactBedAreaMm2).toBeCloseTo(40 * 80, 1);
    const upright = res.orientations.find((o) => o.id === '+Z')!;
    expect(res.recommended.score).toBeGreaterThan(upright.score);
  });

  it('prefers orientation with zero overhang over inverted overhang geometry', () => {
    // Mushroom / T-shape with wide cap at top (+Z): upside down (-Z up) lays the wide cap flat on bed
    const stem = makeBoxMesh(-10, -10, 0, 10, 10, 30);
    const cap = makeBoxMesh(-30, -30, 30, 30, 30, 38);
    const mushroom = mergeMeshes(stem, cap);

    const res = advisePartOrientation(mushroom);
    const orig = res.orientations.find((o) => o.id === '+Z')!;
    const flipped = res.orientations.find((o) => o.id === '-Z')!;

    expect(orig.overhangAreaMm2).toBeGreaterThan(1000);
    expect(orig.estimatedSupportVolumeMm3).toBeGreaterThan(1000);
    expect(flipped.overhangAreaMm2).toBeLessThan(orig.overhangAreaMm2);
    expect(flipped.contactBedAreaMm2).toBeCloseTo(60 * 60, 0);
    expect(res.recommended.id).toBe('-Z');
    expect(res.recommended.score).toBeGreaterThan(orig.score);
  });
});

describe('slicer estimator', () => {
  it('computes sane filament volume, mass, cost, breakdown, and duration from a mesh', () => {
    const box = makeBoxMesh(0, 0, 0, 50, 40, 20); // 40,000 mm³ = 40 cm³
    const pla = estimatePrintJob({ mesh: box }, { material: 'PLA', infillPct: 20, layerHeightMm: 0.2 });
    const petg = estimatePrintJob({ mesh: box }, { material: 'PETG', infillPct: 20, layerHeightMm: 0.2 });
    const abs = estimatePrintJob({ mesh: box }, { material: 'ABS', infillPct: 20, layerHeightMm: 0.2 });
    const tpu = estimatePrintJob({ mesh: box }, { material: 'TPU', infillPct: 20, layerHeightMm: 0.2 });
    const nylon = estimatePrintJob({ mesh: box }, { material: 'Nylon', infillPct: 20, layerHeightMm: 0.2 });

    expect(pla.modelVolumeMm3).toBeCloseTo(40_000, 0);
    expect(pla.layerCount).toBe(100);
    expect(pla.totalFilamentVolumeMm3).toBeGreaterThan(5_000);
    expect(pla.totalFilamentVolumeMm3).toBeLessThanOrEqual(40_000);
    expect(pla.filamentLengthM).toBeGreaterThan(1);
    expect(pla.costUsd).toBeCloseTo((pla.massG / 1000) * FILAMENT_MATERIALS.PLA.defaultCostPerKgUsd, 2);
    expect(pla.duration.totalSec).toBeGreaterThan(600);
    expect(pla.formattedDuration).toMatch(/\d+[hm]/);
    expect(pla.breakdown.perimeterVolumeMm3).toBeGreaterThan(0);
    expect(pla.breakdown.topBottomVolumeMm3).toBeGreaterThan(0);
    expect(pla.breakdown.infillVolumeMm3).toBeGreaterThan(0);

    // Density ordering: PETG (1.27) > PLA (1.24) > TPU (1.21) > Nylon (1.14) > ABS (1.04)
    expect(petg.massG).toBeGreaterThan(pla.massG);
    expect(pla.massG).toBeGreaterThan(tpu.massG);
    expect(tpu.massG).toBeGreaterThan(nylon.massG);
    expect(nylon.massG).toBeGreaterThan(abs.massG);

    // Adding support volume increases mass & duration
    const withSupports = estimatePrintJob({ mesh: box, supportVolumeMm3: 5_000 }, { material: 'PLA' });
    expect(withSupports.massG).toBeGreaterThan(pla.massG);
    expect(withSupports.duration.totalSec).toBeGreaterThan(pla.duration.totalSec);
    expect(withSupports.breakdown.supportVolumeMm3).toBe(5_000);
  });

  it('bounds degenerate and extreme inputs without NaN/Infinity', () => {
    const empty = estimatePrintJob({ volumeMm3: 0, surfaceAreaMm2: 0, heightMm: 0 });
    expect(empty.massG).toBe(0);
    expect(empty.duration.totalSec).toBe(0);
    expect(Number.isFinite(empty.costUsd)).toBe(true);

    const huge = estimatePrintJob({ volumeMm3: 1e12, surfaceAreaMm2: 1e10, heightMm: 10000 });
    expect(Number.isFinite(huge.massG)).toBe(true);
    expect(Number.isFinite(huge.duration.totalSec)).toBe(true);
    expect(huge.duration.totalSec).toBeLessThanOrEqual(7 * 24 * 3600);
    expect(huge.warnings.length).toBeGreaterThan(0);
  });
});

describe('parametric enclosure studio', () => {
  it('builds a valid screw-lid enclosure with gasket groove, standoffs, vents, USB & cable gland BOM', () => {
    const plan = buildEnclosurePlan({
      name: 'Field Node',
      innerWidthMm: 90,
      innerDepthMm: 60,
      innerHeightMm: 35,
      wallMm: 3.6,
      floorMm: 2.8,
      lidThicknessMm: 2.8,
      cornerRadiusMm: 5,
      lidType: 'screw',
      sealType: 'gasket-groove',
      gasketWidthMm: 1.8,
      gasketDepthMm: 1.2,
      screwSize: 'M3',
      cornerHeatSetInserts: true,
      pcbStandoffs: [
        { id: 'pcb-1', xMm: -25, yMm: -15, heightMm: 6, screwSize: 'M2.5', threadedInsert: true },
        { id: 'pcb-2', xMm: 25, yMm: -15, heightMm: 6, screwSize: 'M2.5', threadedInsert: true },
        { id: 'pcb-3', xMm: -25, yMm: 15, heightMm: 6, screwSize: 'M2.5', threadedInsert: true },
        { id: 'pcb-4', xMm: 25, yMm: 15, heightMm: 6, screwSize: 'M2.5', threadedInsert: true },
      ],
      ventSlots: [
        { id: 'side-vent', face: 'back', count: 5, slotWidthMm: 2, slotLengthMm: 12, pitchMm: 4.5 },
      ],
      cutouts: [
        { id: 'usb', kind: 'usb-c', face: 'front', offsetUMm: -10, offsetVMm: -4 },
        { id: 'gland', kind: 'cable-gland', face: 'right', glandSize: 'PG9' },
      ],
    });

    expect(plan.valid).toBe(true);
    expect(plan.errors).toEqual([]);
    expect(plan.geometry.outerWidthMm).toBeCloseTo(97.2, 1);
    expect(plan.geometry.bosses.length).toBe(4);
    expect(plan.geometry.standoffs.length).toBe(4);
    expect(plan.geometry.vents.length).toBe(5);
    expect(plan.geometry.cutouts.length).toBe(2);
    expect(plan.geometry.seal.type).toBe('gasket-groove');
    expect(plan.geometry.seal.gasketPerimeterMm!).toBeGreaterThan(250);

    const bom = plan.billOfFasteners;
    expect(bom.some((b) => b.category === 'screw' && b.spec.startsWith('M3') && b.quantity === 4)).toBe(true);
    expect(bom.some((b) => b.category === 'insert' && b.spec.startsWith('M3') && b.quantity === 4)).toBe(true);
    expect(bom.some((b) => b.category === 'screw' && b.spec.startsWith('M2.5') && b.quantity === 4)).toBe(true);
    expect(bom.some((b) => b.category === 'gasket')).toBe(true);
    expect(bom.some((b) => b.category === 'gland' && b.spec.startsWith('PG9'))).toBe(true);
  });

  it('builds a valid snap-lid enclosure with lip seal and snap tabs', () => {
    const plan = buildEnclosurePlan({
      innerWidthMm: 80,
      innerDepthMm: 50,
      innerHeightMm: 28,
      lidType: 'snap',
      sealType: 'lip',
      snapTabs: { countPerLongSide: 2, tabWidthMm: 10 },
    });
    expect(plan.valid).toBe(true);
    expect(plan.geometry.bosses.length).toBe(0);
    expect(plan.geometry.snapTabs.length).toBe(4);
    expect(plan.billOfFasteners.length).toBe(0);
  });

  it('flags invalid wall/gasket, colliding standoffs, thin vent webs, and overlapping cutouts', () => {
    const check = validateEnclosureSpec({
      innerWidthMm: 60,
      innerDepthMm: 40,
      innerHeightMm: 20,
      wallMm: 1.0,
      sealType: 'gasket-groove',
      gasketWidthMm: 1.8,
      pcbStandoffs: [{ id: 'bad-st', xMm: -27, yMm: -17, heightMm: 5 }], // collides with front-left boss
      ventSlots: [{ id: 'tight-v', face: 'back', count: 4, slotWidthMm: 2, slotLengthMm: 10, pitchMm: 2.5 }],
      cutouts: [
        { id: 'c1', kind: 'usb-c', face: 'front', offsetUMm: 0 },
        { id: 'c2', kind: 'usb-c', face: 'front', offsetUMm: 2 }, // overlaps c1
        { id: 'c3', kind: 'cable-gland', face: 'right', glandSize: 'PG13.5' }, // too tall for 20 mm innerH
      ],
    });
    expect(check.valid).toBe(false);
    const codes = check.errors.map((e) => e.code);
    expect(codes).toContain('ENC_WALL_TOO_THIN');
    expect(codes).toContain('ENC_WALL_TOO_THIN_FOR_GASKET');
    expect(codes).toContain('ENC_STANDOFF_COLLIDES_BOSS');
    expect(codes).toContain('ENC_VENT_WEB_THIN');
    expect(codes).toContain('ENC_FEATURE_OVERLAP');
    expect(codes).toContain('ENC_CUTOUT_OUT_OF_BOUNDS');
  });
});

describe('live DFM heatmap analyzer', () => {
  it('scores a clean printable thick box with no overhangs, thin walls, or false convex corner flags', () => {
    const box = makeBoxMesh(0, 0, 0, 40, 40, 20);
    const res = analyzeDfmHeatmap(box);
    expect(res.faces.length).toBe(12);
    expect(res.summary.overhangFaces).toBe(0);
    expect(res.summary.thinWallFaces).toBe(0);
    expect(res.summary.sharpCornerFaces).toBe(0);
    expect(res.summary.bedIssueFaces).toBe(0);
    expect(res.summary.overallScore).toBe(100);
    expect(res.fixes).toEqual([]);
    for (const f of res.faces) {
      expect(f.overallRisk).toBeGreaterThanOrEqual(0);
      expect(f.overallRisk).toBeLessThanOrEqual(1);
    }
  });

  it('detects steep overhangs on an elevated horizontal shelf', () => {
    const base = makeBoxMesh(-10, -10, 0, 10, 10, 20);
    const overhang = makeBoxMesh(10, -10, 15, 35, 10, 20);
    const mesh = mergeMeshes(base, overhang);
    const res = analyzeDfmHeatmap(mesh);

    expect(res.summary.overhangFaces).toBeGreaterThan(0);
    expect(res.summary.maxOverhangAngleDeg).toBeCloseTo(90, 1);
    expect(res.fixes.some((f) => f.code === 'HEATMAP_OVERHANG')).toBe(true);
    expect(res.faces.some((f) => f.overhangRisk >= 0.9)).toBe(true);
  });

  it('detects thin walls via opposing-normal ray sampling', () => {
    const thinSlab = makeBoxMesh(0, 0, 0, 1.0, 30, 25);
    const res = analyzeDfmHeatmap(thinSlab, { minWallMm: 1.6 });

    expect(res.summary.thinWallFaces).toBeGreaterThan(0);
    expect(res.summary.minMeasuredWallMm).not.toBeNull();
    expect(res.summary.minMeasuredWallMm!).toBeCloseTo(1.0, 1);
    expect(res.fixes.some((f) => f.code === 'HEATMAP_THIN_WALL')).toBe(true);
  });

  it('detects sharp internal concave corners on an L-bracket', () => {
    const bracket = makeLBracketMesh(40, 40, 6, 20);
    const res = analyzeDfmHeatmap(bracket, { sharpCornerAngleDeg: 110 });

    expect(res.summary.sharpCornerFaces).toBeGreaterThan(0);
    expect(res.fixes.some((f) => f.code === 'HEATMAP_SHARP_CORNER')).toBe(true);
    expect(res.faces.some((f) => f.cornerRisk > 0.3)).toBe(true);
  });

  it('respects maxWallRays spatial budget cap on larger meshes', () => {
    let mesh = makeBoxMesh(0, 0, 0, 4, 4, 4);
    for (let i = 1; i < 30; i++) {
      mesh = mergeMeshes(mesh, makeBoxMesh(i * 6, 0, 0, i * 6 + 4, 4, 4));
    }
    expect(mesh.tris.length).toBe(360);
    const res = analyzeDfmHeatmap(mesh, { maxWallRays: 25 });
    expect(res.summary.sampledWallRays).toBe(25);
    expect(res.faces.length).toBe(360);
  });
});
