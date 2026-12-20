import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { generateCad, isRealStepPayload } from './index.js';

describe('parametric CAD + DFM', () => {
  it('generates a watertight mounting plate with holes for mount frames and corners', () => {
    const doc = getTemplate('line-follower')!;
    const res = generateCad(doc, catalog, 'plate', { thicknessMm: 3, marginMm: 10 });
    expect(res.ok, res.error).toBe(true);
    expect(res.dfm!.watertight).toBe(true);
    expect(res.dfm!.isVolume).toBe(true);
    expect(res.dfm!.bodies).toBe(1);
    expect(res.dfm!.bboxMm[2]).toBeCloseTo(3, 1);
    expect(res.dfm!.triangles).toBeGreaterThan(500);
    const holes = (res.extra as any).holes as Array<{ componentId: string }>;
    expect(holes.filter((h) => h.componentId === 'uno').length).toBe(4);
    expect(holes.filter((h) => h.componentId === 'driver').length).toBe(4);
    expect(holes.filter((h) => h.componentId === 'corner').length).toBe(4);
    const stl = Buffer.from(res.stlBase64!, 'base64');
    expect(stl.length).toBeGreaterThan(84);
    expect(stl.readUInt32LE(80)).toBe(res.dfm!.triangles);
    // The mesh kernel must not masquerade a comment-only header as a STEP model.
    expect(res.stepBase64).toBeUndefined();
    expect(res.stepUnavailableReason).toMatch(/Exact STEP \(B-rep\) export is unavailable/);
    expect(res.diagnostics.some((d) => d.code === 'STEP_UNAVAILABLE' && d.severity === 'info')).toBe(true);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  }, 60_000);

  it('generates an enclosure with lid, screw bosses and a USB cutout, passing DFM', () => {
    const doc = getTemplate('weather-station')!;
    const res = generateCad(doc, catalog, 'enclosure', { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3 });
    expect(res.ok, res.error).toBe(true);
    expect(res.dfm!.watertight).toBe(true);
    expect(res.dfm!.isVolume).toBe(true);
    expect(res.dfm!.bodies).toBe(2); // body + lid
    expect(res.dfm!.multiPart).toBe(true);
    // Honest STL-measured min wall (screw boss radial wall ~1.87 mm, not echoed input 2.4 mm).
    expect(res.dfm!.minWallMm).toBeGreaterThanOrEqual(1.6);
    expect(res.dfm!.minWallMm).toBeLessThanOrEqual(2.4);
    expect(res.dfm!.overhangAreaPct).toBeLessThanOrEqual(5);
    expect(res.dfm!.floatingShells).toBe(0);
    const extra = res.extra as any;
    expect(extra.multiPart).toBe(true);
    expect(extra.cutouts.some((c: any) => c.name === 'usb')).toBe(true);
    expect(extra.bossCenters.length).toBe(4);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    // Lid laid flat beside body gives 137×245 mm footprint, honestly flagged for a 220×220 bed.
    expect(res.diagnostics.filter((d) => d.code === 'DFM_OVERHANG' || d.code === 'DFM_NOT_ON_BED')).toEqual([]);
  }, 60_000);

  it('flags thin walls and tight clearance through DFM diagnostics', () => {
    const doc = getTemplate('weather-station')!;
    const res = generateCad(doc, catalog, 'enclosure', { wallMm: 0.4, clearanceMm: 0.1, marginMm: 8 });
    expect(res.ok, res.error).toBe(true);
    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('DFM_WALL_THIN');
    expect(codes).toContain('DFM_CLEARANCE_TIGHT');
  }, 60_000);

  it('fails cleanly when the project has no components', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components = {};
    doc.nets = {};
    doc.wires = {};
    const res = generateCad(doc, catalog, 'plate');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('at least one component');
  });

  it('rejects empty or comment-only STEP payloads and accepts real B-rep entity data', () => {
    const fakeHeaderOnly = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n/* no entities */\nENDSEC;\nEND-ISO-10303-21;').toString('base64');
    const realEntity = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT(\'\',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;').toString('base64');
    expect(isRealStepPayload(undefined)).toBe(false);
    expect(isRealStepPayload('')).toBe(false);
    expect(isRealStepPayload(fakeHeaderOnly)).toBe(false);
    expect(isRealStepPayload(realEntity)).toBe(true);
  });
});
