import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { generateCad, type CadKind } from './index.js';

function verifyStl(base64: string) {
  const buf = Buffer.from(base64, 'base64');
  const tris = buf.readUInt32LE(80);
  expect(buf.length).toBe(84 + tris * 50);
  const edges = new Map<string, number>();
  let finite = true;
  for (let t = 0; t < tris; t++) {
    const off = 84 + t * 50;
    const keys: string[] = [];
    for (let i = 0; i < 3; i++) {
      const v = [buf.readFloatLE(off + 12 + i * 12), buf.readFloatLE(off + 16 + i * 12), buf.readFloatLE(off + 20 + i * 12)];
      if (!v.every(Number.isFinite)) finite = false;
      keys.push(v.map((n) => n.toFixed(4)).join(','));
    }
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const key = keys[a] < keys[b] ? `${keys[a]}|${keys[b]}` : `${keys[b]}|${keys[a]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const c of edges.values()) {
    if (c === 1) boundary++;
    else if (c !== 2) nonManifold++;
  }
  return { tris, finite, boundary, nonManifold };
}

describe('manifold-3d watertight CAD engine', () => {
  const doc = getTemplate('line-follower')!;

  it.each<CadKind>(['plate', 'enclosure', 'standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic'])(
    'generates a watertight manifold %s with valid STL + 3MF',
    (kind) => {
      const res = generateCad(doc, catalog, kind, {});
      expect(res.ok, res.error).toBe(true);
      expect(res.dfm!.watertight).toBe(true);
      expect(res.printability!.watertight).toBe(true);
      expect(res.printability!.flatBase).toBe(true);
      const check = verifyStl(res.stlBase64!);
      expect(check.tris).toBeGreaterThan(50);
      expect(check.finite).toBe(true);
      expect(check.boundary).toBe(0);
      expect(check.nonManifold).toBe(0);
      expect(res.dfm!.triangles).toBe(check.tris);
      const zip = Buffer.from(res.threeMfBase64!, 'base64');
      expect(zip.subarray(0, 2).toString()).toBe('PK');
      expect(zip.includes(Buffer.from('3D/3dmodel.model'))).toBe(true);
      expect(res.stepBase64).toBeUndefined();
      expect(res.stepUnavailableReason).toContain('Exact STEP (B-rep) export is unavailable');
      expect(res.diagnostics.some((d) => d.code === 'STEP_UNAVAILABLE')).toBe(true);
    },
  );

  it('aligns standoffs to the board mounting-hole frames', () => {
    const ok = generateCad(doc, catalog, 'standoffs', { targetComponentId: 'uno' });
    expect(ok.ok).toBe(true);
    const holes = (ok.extra as any).holes as Array<{ componentId: string; x: number; y: number }>;
    expect(holes.length).toBe(4);
    expect(holes.every((h) => h.componentId === 'uno')).toBe(true);
    expect(ok.printability!.fitToleranceMm).toBe(0.3);
    // Without a target the first placed board is selected automatically.
    const auto = generateCad(doc, catalog, 'standoffs', {});
    expect(auto.ok).toBe(true);
    expect((auto.extra as any).holes.length).toBeGreaterThan(0);
  });

  it('flags thin walls, tight clearance and oversized beds through deterministic diagnostics', () => {
    const res = generateCad(doc, catalog, 'enclosure', { wallMm: 0.4, clearanceMm: 0.1, marginMm: 8 });
    expect(res.ok).toBe(true);
    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain('DFM_WALL_THIN');
    expect(codes).toContain('DFM_CLEARANCE_TIGHT');
    const big = generateCad(doc, catalog, 'plate', { marginMm: 80 });
    expect(big.diagnostics.map((d) => d.code)).toContain('DFM_BED_TOO_BIG');
  });
});
