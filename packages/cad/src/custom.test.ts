import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { generateCad } from './index.js';

describe('custom parametric CAD builder', () => {
  const doc = getTemplate('line-follower')!;

  it('builds a box with a subtracted cylinder through-hole as a watertight solid', () => {
    const res = generateCad(doc, catalog, 'custom', {
      name: 'bracket-with-hole',
      custom: {
        name: 'bracket-with-hole',
        primitives: [
          { type: 'box', size: [20, 20, 5], position: [0, 0, 2.5] },
          { type: 'cylinder', size: [3, 10], position: [0, 0, 2.5], operation: 'subtract' },
        ],
      },
    });
    expect(res.ok, res.error).toBe(true);
    expect(res.kind).toBe('custom');
    expect(res.dfm!.watertight).toBe(true);
    expect(res.dfm!.isVolume).toBe(true);
    expect(res.dfm!.bodies).toBe(1);
    expect(res.dfm!.bboxMm[0]).toBeCloseTo(20, 1);
    expect(res.dfm!.bboxMm[1]).toBeCloseTo(20, 1);
    expect(res.dfm!.bboxMm[2]).toBeCloseTo(5, 1);
    expect(res.dfm!.flatBase).toBe(true);
    expect(res.printability!.watertight).toBe(true);
    // Through-hole removes material from the solid box.
    expect(res.dfm!.volumeMm3).toBeLessThan(20 * 20 * 5);
    expect(res.dfm!.volumeMm3).toBeGreaterThan(20 * 20 * 5 - Math.PI * 9 * 5 - 5);
    const stl = Buffer.from(res.stlBase64!, 'base64');
    expect(stl.length).toBeGreaterThan(84);
    expect(stl.readUInt32LE(80)).toBe(res.dfm!.triangles);
    const step = Buffer.from(res.stepBase64!, 'base64').toString('utf8');
    expect(step).toContain('ISO-10303-21');
    const zip = Buffer.from(res.threeMfBase64!, 'base64');
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect((res.extra as any).custom).toBe(true);
    expect((res.extra as any).name).toBe('bracket-with-hole');
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  }, 60_000);

  it('supports sphere, cone, torus and intersect/add operations with transforms', () => {
    const res = generateCad(doc, catalog, 'custom', {
      custom: {
        name: 'shapes',
        primitives: [
          { type: 'box', size: [30, 30, 4], position: [0, 0, 2] },
          { type: 'cone', size: [4, 8], position: [-8, 0, 6], segments: 24 },
          { type: 'sphere', size: [4], position: [0, 0, 6], segments: 24 },
          { type: 'torus', size: [6, 1.5], position: [8, 0, 3.5], rotationDeg: [90, 0, 0], segments: 24 },
          // Clip anything below the build plate (torus extends below z=0).
          { type: 'box', size: [100, 100, 100], position: [0, 0, 50], operation: 'intersect' },
        ],
      },
    });
    expect(res.ok, res.error).toBe(true);
    expect(res.dfm!.watertight).toBe(true);
    expect(res.dfm!.isVolume).toBe(true);
    expect(res.dfm!.flatBase).toBe(true);
    expect(res.dfm!.bboxMm[2]).toBeGreaterThan(8);
  }, 60_000);

  it('rejects empty and malformed specs with a clear error', () => {
    const empty = generateCad(doc, catalog, 'custom', { custom: { primitives: [] } });
    expect(empty.ok).toBe(false);
    expect(empty.error).toContain('at least one primitive');

    const badType = generateCad(doc, catalog, 'custom', {
      custom: { primitives: [{ type: 'pyramid' as any, size: [10, 10, 10] }] },
    });
    expect(badType.ok).toBe(false);
    expect(badType.error).toContain('unknown type');

    const badOp = generateCad(doc, catalog, 'custom', {
      custom: { primitives: [{ type: 'box', size: [10, 10, 10], operation: 'subtract' }] },
    });
    expect(badOp.ok).toBe(false);
    expect(badOp.error).toContain('base solid');
  }, 60_000);
});
