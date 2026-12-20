import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  generateCad,
  MIN_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_POSITION_MM,
  MAX_CUSTOM_PRIMITIVE_ROTATION_DEG,
  MAX_CUSTOM_PRIMITIVE_SEGMENTS,
} from './index.js';
import { normalizeCustomSpec } from './custom.js';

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
    expect(res.stepBase64).toBeUndefined();
    expect(res.stepUnavailableReason).toContain('manifold-3d mesh pipeline');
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

  it.each(['box', 'cylinder', 'sphere', 'cone', 'torus'] as const)('rejects oversized %s dimensions before invoking the kernel', (type) => {
    const oversized = MAX_CUSTOM_PRIMITIVE_DIMENSION_MM + 1;
    const size = type === 'box' ? [oversized, 10, 10] : type === 'sphere' ? [oversized] : [oversized, 10];
    const res = generateCad(doc, catalog, 'custom', {
      custom: { primitives: [{ type, size }] },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain(`dimensions must not exceed ${MAX_CUSTOM_PRIMITIVE_DIMENSION_MM} mm`);
  });

  it('bounds curved-primitive tessellation and accepts the documented limits', () => {
    const res = generateCad(doc, catalog, 'custom', {
      custom: { primitives: [{ type: 'sphere', size: [5], segments: MAX_CUSTOM_PRIMITIVE_SEGMENTS + 1 }] },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain(`between 6 and ${MAX_CUSTOM_PRIMITIVE_SEGMENTS}`);

    const stringSegments = generateCad(doc, catalog, 'custom', {
      custom: { primitives: [{ type: 'sphere', size: [5], segments: '32' as any }] },
    });
    expect(stringSegments.ok).toBe(false);
    expect(stringSegments.error).toContain('segments must be a number');

    const normalized = normalizeCustomSpec({
      primitives: [{ type: 'sphere', size: [MAX_CUSTOM_PRIMITIVE_DIMENSION_MM], segments: MAX_CUSTOM_PRIMITIVE_SEGMENTS }],
    });
    expect(normalized.primitives[0].size).toEqual([MAX_CUSTOM_PRIMITIVE_DIMENSION_MM]);
    expect(normalized.primitives[0].segments).toBe(MAX_CUSTOM_PRIMITIVE_SEGMENTS);
  });

  it('rejects sub-epsilon dimensions and absurd position/rotation bounds', () => {
    expect(() =>
      normalizeCustomSpec({ primitives: [{ type: 'box', size: [MIN_CUSTOM_PRIMITIVE_DIMENSION_MM / 2, 5, 5] }] }),
    ).toThrow(`at least ${MIN_CUSTOM_PRIMITIVE_DIMENSION_MM} mm`);

    expect(() =>
      normalizeCustomSpec({ primitives: [{ type: 'box', size: [10, 10, 10], position: [MAX_CUSTOM_PRIMITIVE_POSITION_MM + 1, 0, 0] }] }),
    ).toThrow(`within ±${MAX_CUSTOM_PRIMITIVE_POSITION_MM} mm`);

    expect(() =>
      normalizeCustomSpec({ primitives: [{ type: 'box', size: [10, 10, 10], rotationDeg: [0, MAX_CUSTOM_PRIMITIVE_ROTATION_DEG + 1, 0] }] }),
    ).toThrow(`within ±${MAX_CUSTOM_PRIMITIVE_ROTATION_DEG} deg`);

    expect(() =>
      normalizeCustomSpec({ primitives: [{ type: 'box', size: [Number.NaN, 10, 10] }] }),
    ).toThrow('positive finite numbers');

    expect(() =>
      normalizeCustomSpec({ primitives: [{ type: 'box', size: [10, 10, 10], position: [0, Number.POSITIVE_INFINITY, 0] }] }),
    ).toThrow('3 finite numbers');
  });
});
