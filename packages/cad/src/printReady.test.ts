import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  buildPrintability,
  evaluatePrintReadiness,
  generateCad,
  normalizeDfmMetrics,
  PRINT_READY_DEFAULTS,
  type CadKind,
  type CadPartSummary,
  type PrintReadinessInput,
  type Vec3,
} from './index.js';

const GOOD_PART: PrintReadinessInput = {
  watertight: true,
  isVolume: true,
  boundaryEdges: 0,
  nonManifoldEdges: 0,
  inconsistentWindingEdges: 0,
  bboxMm: [60, 40, 20],
  minZ: 0,
  flatBase: true,
  minWallMm: 1.2,
  measuredMinWallMm: 1.2,
  overhangAreaPct: 0,
  maxOverhangAngleDeg: 0,
  shellCount: 1,
  floatingShells: 0,
};

function compactUnoDoc() {
  const doc = structuredClone(getTemplate('weather-station')!);
  const unoId = Object.keys(doc.components).find((id) => doc.components[id].partId === 'arduino-uno-r3')!;
  doc.components = { [unoId]: doc.components[unoId] };
  doc.nets = {};
  doc.wires = {};
  return doc;
}

describe('canonical 3D-print readiness gate', () => {
  it('uses the documented 220x220x250 mm FDM defaults', () => {
    expect(PRINT_READY_DEFAULTS).toMatchObject({
      buildVolumeMm: [220, 220, 250],
      minWallMm: 0.8,
      maxOverhangDeg: 50,
      bedContactToleranceMm: 0.2,
    });
  });

  it('passes a valid part and emits the expected issue codes for failures', () => {
    const good = evaluatePrintReadiness(GOOD_PART);
    expect(good.printReady).toBe(true);
    expect(good.printIssues).toEqual([]);
    expect(good.fitsBed).toBe(true);
    expect(good.flatBase).toBe(true);
    expect(evaluatePrintReadiness({ ...GOOD_PART, measuredMinWallMm: 0.8 }).printReady).toBe(true);

    const codes = (patch: Partial<PrintReadinessInput>) =>
      evaluatePrintReadiness({ ...GOOD_PART, ...patch }).printIssues.map((issue) => issue.code);

    expect(codes({ watertight: false })).toContain('NON_MANIFOLD');
    expect(codes({ isVolume: false })).toContain('NOT_VOLUME');
    expect(codes({ measuredMinWallMm: 0.5 })).toContain('MIN_WALL');
    expect(codes({ overhangAreaPct: 20, maxOverhangAngleDeg: 70 })).toContain('OVERHANG');
    expect(codes({ minZ: 0.5, flatBase: false })).toContain('NOT_FLAT_BASE');
    expect(codes({ bboxMm: [250, 100, 20] })).toContain('BED_TOO_SMALL');
    expect(codes({ bboxMm: [0.5, 0.5, 0.5] })).toContain('TOO_SMALL');
    expect(codes({ shellCount: 2, floatingShells: 1 })).toContain('FLOATING_SHELL');

    const overhang = evaluatePrintReadiness({ ...GOOD_PART, overhangAreaPct: 20, maxOverhangAngleDeg: 70 });
    expect(overhang.printIssues.find((issue) => issue.code === 'OVERHANG')?.severity).toBe('warning');
    expect(overhang.printReady).toBe(true);

    const multi = evaluatePrintReadiness(
      { ...GOOD_PART, shellCount: 2, multiPart: true },
      { allowMultiPart: true },
    );
    expect(multi.printReady).toBe(true);
    expect(multi.printIssues.map((issue) => issue.code)).not.toContain('DISCONNECTED_SHELL');
  });

  it('normalizes a partial worker DFM payload into complete printability fields', () => {
    const metrics = normalizeDfmMetrics({
      watertight: true,
      isVolume: true,
      bodies: 1,
      bboxMm: [20, 20, 5],
      minWallMm: 1.2,
      overhangAreaPct: 0,
    });
    expect(metrics.boundaryEdges).toBe(0);
    expect(metrics.nonManifoldEdges).toBe(0);
    expect(metrics.measuredMinWallMm).toBeNull();
    expect(metrics.minZ).toBe(0);
    expect(metrics.flatBase).toBe(true);

    const readiness = evaluatePrintReadiness(metrics);
    const printability = buildPrintability(
      {
        watertight: metrics.watertight,
        minWallMm: metrics.minWallMm,
        fitToleranceMm: 0.3,
        bboxMm: metrics.bboxMm,
      },
      readiness,
    );
    expect(printability).toEqual({
      watertight: true,
      minWallMm: 1.2,
      fitToleranceMm: 0.3,
      bedSizeMm: [20, 20],
      fitsBed: true,
      flatBase: true,
      multiPart: false,
    });
  });
});

describe('CAD generation print-ready contract', () => {
  const doc = compactUnoDoc();
  const cases: Array<{ kind: CadKind; options?: Record<string, unknown> }> = [
    { kind: 'plate' },
    { kind: 'enclosure' },
    { kind: 'standoffs' },
    { kind: 'bracket-motor' },
    { kind: 'bracket-servo' },
    { kind: 'bracket-ultrasonic' },
    {
      kind: 'custom',
      options: {
        custom: {
          name: 'inner-name',
          primitives: [{ type: 'box', size: [20, 20, 5], position: [0, 0, 2.5] }],
        },
      },
    },
  ];

  it.each(cases)('returns complete printability + DFM, a flat base, and the requested name for $kind', ({ kind, options }) => {
    const name = `part-${kind}`;
    const res = generateCad(doc, catalog, kind, { ...(options ?? {}), name });
    expect(res.ok, `${kind}: ${res.error}`).toBe(true);
    expect(res.name).toBe(name);
    expect((res.extra as any).name).toBe(name);

    expect(res.printability, `${kind} printability`).toBeDefined();
    const p = res.printability!;
    expect(p.watertight).toBe(true);
    expect(typeof p.minWallMm).toBe('number');
    expect(typeof p.fitToleranceMm).toBe('number');
    expect(p.bedSizeMm).toHaveLength(2);
    expect(typeof p.fitsBed).toBe('boolean');
    expect(p.flatBase).toBe(true);
    expect(typeof p.multiPart).toBe('boolean');

    expect(res.dfm, `${kind} dfm`).toBeDefined();
    const d = res.dfm!;
    expect(d.watertight).toBe(true);
    expect(d.isVolume).toBe(true);
    expect(typeof d.boundaryEdges).toBe('number');
    expect(typeof d.nonManifoldEdges).toBe('number');
    expect(typeof d.overhangAreaPct).toBe('number');
    expect(d.measuredMinWallMm === null || typeof d.measuredMinWallMm === 'number').toBe(true);
    expect(typeof d.printReady).toBe('boolean');
    expect(typeof d.score).toBe('number');
    expect(d.bboxMm).toHaveLength(3);
    expect(d.minZ).toBeCloseTo(0, 2);
    expect(d.flatBase).toBe(true);

    expect(res.printReady).toBe(d.printReady);
    expect(res.printReady, `${kind} issues: ${JSON.stringify(res.printIssues)}`).toBe(true);
    expect(res.printIssues).toEqual([]);

    const parts = (res.extra as any).parts as CadPartSummary[];
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.length).toBeGreaterThan(0);
    if (kind !== 'enclosure' && kind !== 'standoffs') {
      expect(parts[0].name).toBe(name);
    }
  });

  it('names enclosure body/lid and standoff parts explicitly in multi-part results', () => {
    const enclosure = generateCad(doc, catalog, 'enclosure', { name: 'compact-enclosure' });
    expect(enclosure.ok, enclosure.error).toBe(true);
    expect(enclosure.printability!.multiPart).toBe(true);
    expect(enclosure.dfm!.multiPart).toBe(true);
    const enclosureParts = (enclosure.extra as any).parts as CadPartSummary[];
    expect(enclosureParts.map((part) => part.name).sort()).toEqual(['body', 'lid']);
    expect(enclosureParts.every((part) => Math.abs(part.minZ) < 0.01 && part.flatBase && part.fitsBed && !part.floating)).toBe(true);

    const standoffs = generateCad(doc, catalog, 'standoffs', { name: 'uno-standoffs' });
    expect(standoffs.ok, standoffs.error).toBe(true);
    expect(standoffs.printability!.multiPart).toBe(true);
    const standoffParts = (standoffs.extra as any).parts as CadPartSummary[];
    expect(standoffParts).toHaveLength(4);
    expect(standoffParts.map((part) => part.name).sort()).toEqual([
      'standoff-1',
      'standoff-2',
      'standoff-3',
      'standoff-4',
    ]);
    expect(standoffParts.every((part) => Math.abs(part.minZ) < 0.01 && part.flatBase && !part.floating)).toBe(true);
  });

  it('fits the HC-SR04, SG90 and MG90S catalog bboxes with printable brackets', () => {
    const hcBbox = catalog.get('hc-sr04')!.mechanical.bbox as Vec3;
    const sg90 = catalog.get('sg90-servo')!.mechanical.bbox as Vec3;
    const mg90s = catalog.get('mg90s-micro-servo')!.mechanical.bbox as Vec3;

    const ultrasonic = generateCad(getTemplate('smart-dustbin')!, catalog, 'bracket-ultrasonic', {
      targetComponentId: 'ultrasonic',
      name: 'hc-sr04-bracket',
    });
    expect(ultrasonic.ok, ultrasonic.error).toBe(true);
    expect(ultrasonic.printReady, JSON.stringify(ultrasonic.printIssues)).toBe(true);
    expect(ultrasonic.printability!.flatBase).toBe(true);
    expect(ultrasonic.printability!.minWallMm).toBeGreaterThanOrEqual(1.2);
    const ue = ultrasonic.extra as any;
    expect(ue.targetBboxMm).toEqual(hcBbox);
    expect(ue.fitsTarget).toBe(true);
    expect(ue.sizeMm[0]).toBeGreaterThan(hcBbox[0]);
    expect(ue.sizeMm[1]).toBeGreaterThanOrEqual(hcBbox[2]);
    expect(ue.sizeMm[2]).toBeGreaterThan(hcBbox[1]);

    const checkServo = (projectId: string, bbox: Vec3) => {
      const res = generateCad(getTemplate(projectId)!, catalog, 'bracket-servo', {
        targetComponentId: 'servo_fl_hip',
        name: `${projectId}-servo-bracket`,
      });
      expect(res.ok, res.error).toBe(true);
      expect(res.printReady, JSON.stringify(res.printIssues)).toBe(true);
      expect(res.printability!.flatBase).toBe(true);
      expect(res.printability!.minWallMm).toBeGreaterThanOrEqual(1.2);
      const e = res.extra as any;
      expect(e.targetBboxMm).toEqual(bbox);
      expect(e.fitsTarget).toBe(true);
      const sorted = [...bbox].sort((a, b) => b - a);
      expect(e.pocketMm[0]).toBeGreaterThanOrEqual(sorted[1]);
      expect(e.pocketMm[1]).toBeGreaterThanOrEqual(sorted[2]);
    };

    checkServo('robot-dog', sg90);
    checkServo('rl-robot-spider', mg90s);
  });

  it('keeps plate and enclosure defaults free of thin-wall and tiny-part issues on all four premade projects', () => {
    for (const id of ['light-traffic-system', 'robot-dog', 'rl-robot-spider', 'smart-dustbin']) {
      const project = getTemplate(id)!;

      const plate = generateCad(project, catalog, 'plate', { name: `${id}-plate` });
      expect(plate.ok, `${id} plate: ${plate.error}`).toBe(true);
      expect(plate.printReady, `${id} plate issues: ${JSON.stringify(plate.printIssues)}`).toBe(true);
      expect(plate.printability!.minWallMm).toBeGreaterThanOrEqual(1.2);
      expect(plate.printability!.flatBase).toBe(true);
      expect(plate.dfm!.minZ).toBeCloseTo(0, 2);
      expect(plate.printIssues!.map((issue) => issue.code)).not.toContain('TOO_SMALL');

      const enclosure = generateCad(project, catalog, 'enclosure', { name: `${id}-enclosure` });
      expect(enclosure.ok, `${id} enclosure: ${enclosure.error}`).toBe(true);
      expect(enclosure.printability!.multiPart).toBe(true);
      expect(enclosure.printability!.minWallMm).toBeGreaterThanOrEqual(1.2);
      expect(enclosure.printability!.flatBase).toBe(true);
      expect(enclosure.dfm!.minZ).toBeCloseTo(0, 2);
      const codes = enclosure.printIssues!.map((issue) => issue.code);
      expect(codes, `${id} enclosure thin wall`).not.toContain('MIN_WALL');
      expect(codes, `${id} enclosure tiny part`).not.toContain('TOO_SMALL');
      expect(codes, `${id} enclosure floating shell`).not.toContain('FLOATING_SHELL');
      if (!enclosure.printability!.fitsBed) {
        expect(codes).toContain('BED_TOO_SMALL');
      }
    }
  });

  it('attaches printIssues and printReady for oversized parts', () => {
    const res = generateCad(getTemplate('line-follower')!, catalog, 'plate', {
      marginMm: 80,
      name: 'oversized-plate',
    });
    expect(res.ok, res.error).toBe(true);
    expect(res.name).toBe('oversized-plate');
    expect((res.extra as any).name).toBe('oversized-plate');
    expect(res.printReady).toBe(false);
    expect(res.dfm!.printReady).toBe(false);
    expect(res.printIssues!.some((issue) => issue.code === 'BED_TOO_SMALL')).toBe(true);
  });
});
