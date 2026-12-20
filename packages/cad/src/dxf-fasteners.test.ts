// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import type { RawTriangleMesh } from './dfm.js';
import {
  DXF_INSUNITS_MM,
  DXF_LAYER_NAMES,
  DXF_MAX_ABS_COORD_MM,
  DXF_R12_ACADVER,
  assertSafeDxfLayerName,
  buildRegularPolygonPoints,
  describeStepExportCapability,
  exportEntitiesToDxf,
  exportMountingPlateToDxf,
  exportPanelProfileToDxf,
  sanitizeDxfLayerName,
  sliceMeshToDxf,
  validateDxf,
  type DxfEntity,
} from './dxf.js';
import {
  METRIC_FASTENER_CATALOG,
  METRIC_FASTENER_SIZES,
  SNAP_FIT_MATERIALS,
  calculateCantileverSnapFit,
  createFastenerHoleEntity,
  createNutTrapEntity,
  generateHexVentPattern,
  generateVentSlots,
  getClearanceHoleDiameter,
  getMetricFastenerSpec,
  recommendHeatSetBoss,
} from './fasteners.js';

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
    [0, 2, 1], [0, 3, 2], // bottom
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4], // front
    [2, 3, 7], [2, 7, 6], // back
    [0, 4, 7], [0, 7, 3], // left
    [1, 2, 6], [1, 6, 5], // right
  ];
  return { verts, tris };
}

/** Build a hollow rectangular tube (outer box walls + inner through-hole walls) spanning Z=[0..10]. */
function makeHollowFrameMesh(
  outerW: number,
  outerH: number,
  innerW: number,
  innerH: number,
  height: number,
): RawTriangleMesh {
  const verts: number[][] = [];
  const tris: [number, number, number][] = [];

  const addQuad = (a: number[], b: number[], c: number[], d: number[]) => {
    const base = verts.length;
    verts.push(a, b, c, d);
    tris.push([base, base + 1, base + 2], [base, base + 2, base + 3]);
  };

  const addLoopWalls = (hw: number, hh: number) => {
    const corners = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    for (let i = 0; i < 4; i++) {
      const [x0, y0] = corners[i];
      const [x1, y1] = corners[(i + 1) % 4];
      addQuad([x0, y0, 0], [x1, y1, 0], [x1, y1, height], [x0, y0, height]);
    }
  };

  addLoopWalls(outerW / 2, outerH / 2);
  addLoopWalls(innerW / 2, innerH / 2);
  return { verts, tris };
}

/** Serialize a RawTriangleMesh into a binary STL Buffer. */
function makeBinaryStl(mesh: RawTriangleMesh): Buffer {
  const buf = Buffer.alloc(84 + mesh.tris.length * 50);
  buf.write('breadbox test stl', 0, 'ascii');
  buf.writeUInt32LE(mesh.tris.length, 80);
  let offset = 84;
  for (const [i0, i1, i2] of mesh.tris) {
    // normal = (0, 0, 0) (not used for plane slicing)
    offset += 12;
    for (const idx of [i0, i1, i2]) {
      const v = mesh.verts[idx];
      buf.writeFloatLE(v[0], offset);
      buf.writeFloatLE(v[1], offset + 4);
      buf.writeFloatLE(v[2], offset + 8);
      offset += 12;
    }
    offset += 2; // attribute byte count
  }
  return buf;
}

describe('DXF R12 export pipeline', () => {
  it('exports valid ASCII DXF R12 with HEADER, TABLES, ENTITIES, mm units, and EOF', () => {
    const entities: DxfEntity[] = [
      { type: 'roundedRect', cx: 50, cy: 30, width: 100, height: 60, cornerRadius: 5, layer: DXF_LAYER_NAMES.outerCut },
      { type: 'circle', cx: 10, cy: 10, radius: 1.7, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'slot', cx: 50, cy: 30, length: 24, width: 6, angleDeg: 0, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'polygon', cx: 80, cy: 30, radius: 4, sides: 6, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'line', x1: 45, y1: 30, x2: 55, y2: 30, layer: DXF_LAYER_NAMES.engrave },
      {
        type: 'polyline',
        points: [[20, 20], [30, 20], [30, 25]],
        closed: false,
        layer: DXF_LAYER_NAMES.engrave,
      },
    ];

    const dxf = exportEntitiesToDxf(entities);
    expect(dxf).not.toContain('LWPOLYLINE');
    expect(dxf).toContain('$ACADVER');
    expect(dxf).toContain(DXF_R12_ACADVER);
    expect(dxf).toContain('$INSUNITS');

    const validation = validateDxf(dxf);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);
    expect(validation.version).toBe(DXF_R12_ACADVER);
    expect(validation.insunits).toBe(DXF_INSUNITS_MM);
    expect(validation.hasEof).toBe(true);
    expect(validation.sections).toEqual(['HEADER', 'TABLES', 'ENTITIES']);
    expect(validation.layers).toEqual(
      expect.arrayContaining(['0', 'OUTER_CUT', 'INNER_CUT', 'ENGRAVE']),
    );
    expect(validation.entityCounts.CIRCLE).toBe(1);
    expect(validation.entityCounts.LINE).toBe(1);
    expect(validation.entityCounts.POLYLINE).toBe(4);
    expect(validation.entityCounts.SEQEND).toBe(4);
  });

  it('exports panel profile and mounting plate DXFs with corner holes and center marks', () => {
    const plate = exportMountingPlateToDxf({
      widthMm: 80,
      heightMm: 50,
      cornerRadiusMm: 4,
      mountingHoleDiameterMm: 3.4,
      mountingHoleInsetMm: 5,
      addCenterMarks: true,
    });
    const plateVal = validateDxf(plate);
    expect(plateVal.valid).toBe(true);
    expect(plateVal.errors).toEqual([]);
    expect(plateVal.entityCounts.POLYLINE).toBe(1);
    expect(plateVal.entityCounts.CIRCLE).toBe(4);
    expect(plateVal.entityCounts.LINE).toBe(2);

    const panel = exportPanelProfileToDxf({
      outer: { type: 'circle', cx: 0, cy: 0, radius: 25 },
      cutouts: [{ type: 'circle', cx: 0, cy: 0, radius: 5 }],
      engrave: [{ type: 'line', x1: -10, y1: 0, x2: 10, y2: 0 }],
    });
    const panelVal = validateDxf(panel);
    expect(panelVal.valid).toBe(true);
    expect(panelVal.entityCounts.CIRCLE).toBe(2);
    expect(panelVal.entityCounts.LINE).toBe(1);
  });

  it('rejects DXF layer-name group-code injection and sanitizes untrusted names', () => {
    const malicious = [
      'OUTER\n0\nEOF',
      'OUTER\r\n0\nSECTION',
      'EVIL\0LAYER',
      'BAD\x1bESC',
      'SPACE NAME',
      'BAD<>NAME',
      '',
    ];
    for (const bad of malicious) {
      expect(() => assertSafeDxfLayerName(bad)).toThrow();
      expect(() =>
        exportEntitiesToDxf([{ type: 'circle', cx: 0, cy: 0, radius: 5, layer: bad }]),
      ).toThrow();
    }

    const sanitized = sanitizeDxfLayerName('My Panel\n0\nEOF<>:*?  cut!');
    expect(sanitized).toMatch(/^[A-Za-z0-9_-]{1,31}$/);
    expect(sanitized).not.toContain('\n');
    expect(sanitized).not.toContain('\r');

    const longName = sanitizeDxfLayerName('A'.repeat(64));
    expect(longName.length).toBeLessThanOrEqual(31);
    expect(() => sanitizeDxfLayerName('!!!\n\r\t---')).toThrow();
  });

  it('rejects non-finite and out-of-bounds geometry values', () => {
    expect(() => exportEntitiesToDxf([{ type: 'circle', cx: NaN, cy: 0, radius: 5 }])).toThrow();
    expect(() => exportEntitiesToDxf([{ type: 'circle', cx: 0, cy: Infinity, radius: 5 }])).toThrow();
    expect(() => exportEntitiesToDxf([{ type: 'circle', cx: 0, cy: 0, radius: 0 }])).toThrow();
    expect(() => exportEntitiesToDxf([{ type: 'circle', cx: 0, cy: 0, radius: -2 }])).toThrow();
    expect(() =>
      exportEntitiesToDxf([{ type: 'line', x1: DXF_MAX_ABS_COORD_MM + 1, y1: 0, x2: 10, y2: 0 }]),
    ).toThrow();
    expect(() =>
      exportEntitiesToDxf([{ type: 'slot', cx: 0, cy: 0, length: 4, width: 8 }]),
    ).toThrow();
    expect(() =>
      exportEntitiesToDxf([{ type: 'polygon', cx: 0, cy: 0, radius: 5, sides: 2 }]),
    ).toThrow();
  });

  it('detects structural corruption in validateDxf', () => {
    const good = exportEntitiesToDxf([{ type: 'circle', cx: 10, cy: 10, radius: 3 }]);

    expect(validateDxf('').valid).toBe(false);
    expect(validateDxf(good.replace('EOF\n', '')).valid).toBe(false);
    expect(validateDxf(good + '0\nLINE\n').valid).toBe(false);
    expect(validateDxf(good.replace('ENTITIES', 'BROKEN')).valid).toBe(false);
    expect(validateDxf(good.replace('10\n10\n', '10\nNaN\n')).valid).toBe(false);
    expect(validateDxf(good + '\x00').valid).toBe(false);

    const withPolyline = exportEntitiesToDxf([
      { type: 'polyline', points: [[0, 0], [10, 0], [10, 10]], closed: true },
    ]);
    expect(validateDxf(withPolyline.replace('0\nSEQEND\n8\nOUTER_CUT\n', '')).valid).toBe(false);
    expect(validateDxf(withPolyline.replace('0\nPOLYLINE\n8\nOUTER_CUT\n66\n1\n70\n1\n10\n0\n20\n0\n30\n0\n', '')).valid).toBe(false);
  });

  it('slices raw triangle meshes and binary STLs at Z planes with loop stitching and outer/inner classification', () => {
    const box = makeBoxMesh(10, 20, 0, 50, 40, 10);
    const mid = sliceMeshToDxf(box, { zMm: 5 });
    expect(mid.validation.valid).toBe(true);
    expect(mid.loopCount).toBe(1);
    expect(mid.unclosedSegmentCount).toBe(0);
    expect(mid.bounds.minX).toBeCloseTo(10, 4);
    expect(mid.bounds.maxX).toBeCloseTo(50, 4);
    expect(mid.bounds.minY).toBeCloseTo(20, 4);
    expect(mid.bounds.maxY).toBeCloseTo(40, 4);

    // Coplanar bottom face triangles should not produce interior diagonal segments.
    const bottom = sliceMeshToDxf(box, { zMm: 0 });
    expect(bottom.validation.valid).toBe(true);
    expect(bottom.loopCount).toBe(1);
    expect(bottom.unclosedSegmentCount).toBe(0);

    // Hollow frame produces outer loop on OUTER_CUT and hole loop on INNER_CUT.
    const hollow = makeHollowFrameMesh(60, 40, 20, 16, 10);
    const hollowSlice = sliceMeshToDxf(hollow, { zMm: 5 });
    expect(hollowSlice.validation.valid).toBe(true);
    expect(hollowSlice.loopCount).toBe(2);
    expect(hollowSlice.unclosedSegmentCount).toBe(0);
    expect(hollowSlice.dxf).toContain('OUTER_CUT');
    expect(hollowSlice.dxf).toContain('INNER_CUT');

    // Binary STL input with originAtMin shifting.
    const stlBuf = makeBinaryStl(box);
    const stlSlice = sliceMeshToDxf(stlBuf, { zMm: 5, originAtMin: true });
    expect(stlSlice.validation.valid).toBe(true);
    expect(stlSlice.bounds.minX).toBeCloseTo(0, 4);
    expect(stlSlice.bounds.minY).toBeCloseTo(0, 4);
    expect(stlSlice.bounds.maxX).toBeCloseTo(40, 4);
    expect(stlSlice.bounds.maxY).toBeCloseTo(20, 4);

    // Error cases.
    expect(() => sliceMeshToDxf({ verts: [], tris: [] })).toThrow();
    expect(() => sliceMeshToDxf(box, { zMm: 99 })).toThrow();
  });

  it('honestly reports STEP B-rep availability', () => {
    const defaultCap = describeStepExportCapability();
    expect(defaultCap.stepAvailable).toBe(false);
    expect(defaultCap.kernel).toBe('manifold-3d');
    expect(defaultCap.mode).toBe('mesh-only');
    expect(defaultCap.supportedFormats).toEqual(['stl', '3mf', 'dxf']);
    expect(defaultCap.reason.toLowerCase()).toContain('build123d');

    const missingWorker = describeStepExportCapability({
      backend: 'build123d',
      build123dAvailable: false,
    });
    expect(missingWorker.stepAvailable).toBe(false);

    const ready = describeStepExportCapability({
      backend: 'build123d',
      build123dAvailable: true,
      workerConfigured: true,
    });
    expect(ready.stepAvailable).toBe(true);
    expect(ready.mode).toBe('brep');
    expect(ready.supportedFormats).toContain('step');

    const fakePayload = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;', 'utf8').toString('base64');
    expect(describeStepExportCapability({ stepPayloadBase64: fakePayload }).stepAvailable).toBe(false);

    const realPayload = Buffer.from(
      'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT(\'\',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;',
      'utf8',
    ).toString('base64');
    expect(describeStepExportCapability({ stepPayloadBase64: realPayload }).stepAvailable).toBe(true);
  });
});

describe('Mechanical fasteners, inserts, snap-fits & vents', () => {
  it('provides consistent metric catalog specs across M2 through M6', () => {
    expect(METRIC_FASTENER_SIZES).toEqual(['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6']);
    for (const size of METRIC_FASTENER_SIZES) {
      const spec = getMetricFastenerSpec(size);
      expect(spec.clearance.closeMm).toBeGreaterThan(spec.nominalDiameterMm);
      expect(spec.clearance.slipMm).toBeGreaterThan(spec.clearance.closeMm);
      expect(spec.clearance.looseMm).toBeGreaterThan(spec.clearance.slipMm);
      expect(spec.tapDrillMm).toBeLessThan(spec.nominalDiameterMm);
      expect(spec.shcs.counterboreDiameterMm).toBeGreaterThan(spec.shcs.headDiameterMm);
      expect(spec.shcs.counterboreDepthMm).toBeGreaterThan(spec.shcs.headHeightMm);
      expect(spec.nutTrap.trapAcrossFlatsMm).toBeGreaterThan(spec.nutTrap.acrossFlatsMm);
      expect(spec.nutTrap.acrossCornersMm).toBeGreaterThan(spec.nutTrap.acrossFlatsMm);
      expect(spec.heatSetInsert.minBossOuterDiameterMm).toBeGreaterThanOrEqual(
        spec.heatSetInsert.holeDiameterMm + 2 * spec.heatSetInsert.minWallAroundMm - 0.01,
      );
      expect(spec.heatSetInsert.minBossDepthMm).toBeGreaterThan(spec.heatSetInsert.lengthMm);
    }

    expect(METRIC_FASTENER_CATALOG.M3.clearance.slipMm).toBe(3.4);
    expect(getClearanceHoleDiameter('M3', 'close')).toBe(3.2);
    expect(getClearanceHoleDiameter('M4', 'loose')).toBe(4.8);
    expect(METRIC_FASTENER_CATALOG.M3.heatSetInsert.outerDiameterMm).toBe(4.6);

    const boss = recommendHeatSetBoss('M3', { screwPenetrationMm: 8 });
    expect(boss.innerDiameterMm).toBe(4.0);
    expect(boss.outerDiameterMm).toBeGreaterThanOrEqual(8.0);
    expect(boss.minDepthMm).toBeGreaterThanOrEqual(9.0);

    const nut = createNutTrapEntity('M3', 20, 20);
    expect(nut.sides).toBe(6);
    expect(nut.layer).toBe(DXF_LAYER_NAMES.innerCut);
    const hole = createFastenerHoleEntity('M3', 20, 20, { mode: 'counterbore' });
    expect(hole.radius).toBeCloseTo(3.0, 3);

    expect(() => getMetricFastenerSpec('M10' as any)).toThrow();
    expect(() => getClearanceHoleDiameter('M3', 'press' as any)).toThrow();
  });

  it('calculates cantilever snap-fit strain, stress, force, and material-specific warnings', () => {
    const base = {
      lengthMm: 15,
      thicknessMm: 1.5,
      widthMm: 5,
      deflectionMm: 1.0,
    };

    const abs = calculateCantileverSnapFit({ ...base, material: 'ABS', hookAngleDeg: 35 });
    // ε = 1.5 * 1.5 * 1.0 / 15² = 0.01 (1.0%) — right at ABS allowable cyclic limit.
    expect(abs.bendingStrain).toBeCloseTo(0.01, 5);
    expect(abs.rootStressMPa).toBeCloseTo(SNAP_FIT_MATERIALS.ABS.flexuralModulusMPa * 0.01, 1);
    expect(abs.status).toBe('ok');
    expect(abs.insertionForceN).toBeGreaterThan(abs.deflectionForceN);

    // Identical beam in brittle PLA exceeds PLA cyclic limit (0.5%) and reaches short-term limit (1.0%).
    const plaHigh = calculateCantileverSnapFit({ ...base, material: 'PLA', deflectionMm: 1.2 });
    expect(plaHigh.status).toBe('fail');
    expect(plaHigh.warnings.some((w) => w.includes('PLA'))).toBe(true);

    // Nylon tolerates the same deflection comfortably.
    const nylon = calculateCantileverSnapFit({ ...base, material: 'Nylon', deflectionMm: 1.2 });
    expect(nylon.status).toBe('ok');

    // Tapered beam lowers peak bending strain compared to uniform beam.
    const tapered = calculateCantileverSnapFit({ ...base, material: 'PETG', tapered: true });
    const uniform = calculateCantileverSnapFit({ ...base, material: 'PETG', tapered: false });
    expect(tapered.bendingStrain).toBeLessThan(uniform.bendingStrain);

    // Geometry / self-locking warnings.
    const shortBeam = calculateCantileverSnapFit({
      material: 'ABS',
      lengthMm: 6,
      thicknessMm: 2,
      widthMm: 5,
      deflectionMm: 0.2,
      rootFilletMm: 0.2,
      hookAngleDeg: 80,
    });
    expect(shortBeam.warnings.some((w) => w.includes('L/t'))).toBe(true);
    expect(shortBeam.warnings.some((w) => w.includes('fillet'))).toBe(true);
    expect(shortBeam.warnings.some((w) => w.includes('self-locking'))).toBe(true);

    expect(() => calculateCantileverSnapFit({ ...base, material: 'ABS', lengthMm: 0 })).toThrow();
    expect(() => calculateCantileverSnapFit({ ...base, material: 'ABS', thicknessMm: -1 })).toThrow();
  });

  it('generates bounded vent slot and staggered hex patterns compatible with DXF export', () => {
    const slots = generateVentSlots({
      cx: 50,
      cy: 30,
      areaWidthMm: 40,
      areaHeightMm: 24,
      slotWidthMm: 3,
      minWebMm: 2,
      minBorderMm: 2,
      orientation: 'horizontal',
    });
    expect(slots.count).toBe(4); // usable height = 20, pitch = 5 -> 4 slots spanning 18mm <= 20mm
    expect(slots.bounds.minX).toBeGreaterThanOrEqual(32 - 1e-6);
    expect(slots.bounds.maxX).toBeLessThanOrEqual(68 + 1e-6);
    expect(slots.bounds.minY).toBeGreaterThanOrEqual(20 - 1e-6);
    expect(slots.bounds.maxY).toBeLessThanOrEqual(40 + 1e-6);
    expect(slots.openAreaPct).toBeGreaterThan(20);
    expect(slots.openAreaPct).toBeLessThan(80);

    // Vertical orientation stays within bounds.
    const vSlots = generateVentSlots({
      cx: 50,
      cy: 30,
      areaWidthMm: 40,
      areaHeightMm: 24,
      slotWidthMm: 3,
      orientation: 'vertical',
    });
    expect(vSlots.bounds.minX).toBeGreaterThanOrEqual(32 - 1e-6);
    expect(vSlots.bounds.maxX).toBeLessThanOrEqual(68 + 1e-6);
    expect(vSlots.bounds.minY).toBeGreaterThanOrEqual(20 - 1e-6);
    expect(vSlots.bounds.maxY).toBeLessThanOrEqual(40 + 1e-6);

    // Rejects slot pitch that violates minimum web bridge.
    expect(() =>
      generateVentSlots({
        cx: 0,
        cy: 0,
        areaWidthMm: 30,
        areaHeightMm: 20,
        slotWidthMm: 4,
        minWebMm: 2,
        pitchMm: 5,
      }),
    ).toThrow();

    const hex = generateHexVentPattern({
      cx: 60,
      cy: 40,
      areaWidthMm: 50,
      areaHeightMm: 34,
      hexAcrossFlatsMm: 6,
      wallThicknessMm: 2,
      minBorderMm: 2,
    });
    expect(hex.count).toBeGreaterThan(8);
    expect(hex.openAreaPct).toBeGreaterThan(15);
    expect(hex.openAreaPct).toBeLessThan(80);

    // Every single vertex of every generated hex must lie inside the inset safe rectangle.
    for (const cell of hex.entities) {
      const pts = buildRegularPolygonPoints(cell);
      for (const [vx, vy] of pts) {
        expect(vx).toBeGreaterThanOrEqual(37 - 1e-4);
        expect(vx).toBeLessThanOrEqual(83 + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(25 - 1e-4);
        expect(vy).toBeLessThanOrEqual(55 + 1e-4);
      }
    }

    // No two hex cells may overlap (center distance >= AF + wall).
    for (let i = 0; i < hex.entities.length; i++) {
      for (let j = i + 1; j < hex.entities.length; j++) {
        const d = Math.hypot(
          hex.entities[i].cx - hex.entities[j].cx,
          hex.entities[i].cy - hex.entities[j].cy,
        );
        expect(d).toBeGreaterThanOrEqual(8.0 - 0.01);
      }
    }

    // Combine mounting holes, nut trap, vent slots, and hex vents into a real DXF panel.
    const dxf = exportMountingPlateToDxf({
      widthMm: 120,
      heightMm: 80,
      cornerRadiusMm: 5,
      mountingHoleDiameterMm: getClearanceHoleDiameter('M3', 'slip'),
      mountingHoleInsetMm: 6,
      cutouts: [
        createNutTrapEntity('M3', 15, 40),
        ...slots.entities.slice(0, 2),
        ...hex.entities.slice(0, 5),
      ],
      addCenterMarks: true,
    });
    const validation = validateDxf(dxf);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);
  });
});
