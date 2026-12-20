import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import type { Part, ProjectDoc } from '../types';
import { autoArrange2D, compRect, ensureLayouts, resolveOverlaps, type Layout2D } from './layout2d';
import { computePinAnchors, footprintSize, partPortLayout } from './footprints';
import { minimumSpanningEdges, orthogonalPath, routeOrthogonal } from './routing';

const parts = catalog.all() as unknown as Part[];
const byId = new Map(parts.map((p) => [p.id, p]));
const uno = byId.get('arduino-uno-r3')!;
const motor = byId.get('tt-gear-motor')!;

function docWith(components: ProjectDoc['components']): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'test',
    meta: { name: 'Test', ownerId: 'local', createdAt: '', updatedAt: '', rev: 0 },
    catalogVersion: '0.1.0',
    components,
    mates: {},
    nets: {},
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', files: {}, entry: 'sketch.ino', libraries: [] },
  };
}

describe('2D footprint anchors', () => {
  it('every catalog part has an explicit anchor for every electrical pin', () => {
    for (const part of parts) {
      const anchors = computePinAnchors(part);
      const size = footprintSize(part);
      expect(size.w).toBeGreaterThan(0);
      expect(size.h).toBeGreaterThan(0);
      for (const pin of part.electrical.pins) {
        const a = anchors[pin.id];
        expect(a, `${part.id}.${pin.id} missing anchor`).toBeTruthy();
        expect(Number.isFinite(a.x)).toBe(true);
        expect(Number.isFinite(a.y)).toBe(true);
      }
    }
  });

  it('port layouts cover every catalog pin exactly once and match the graphic prompt layout', () => {
    for (const part of parts) {
      const ids = part.electrical.pins.map((p) => p.id);
      const layout = partPortLayout(part.id) as Record<string, string[]> | undefined;
      expect(layout, `${part.id} has no port layout`).toBeTruthy();
      const listed = ['top', 'bottom', 'left', 'right'].flatMap((side) => layout?.[side] ?? []);
      expect(new Set(listed).size, `${part.id} lists a pin twice`).toBe(listed.length);
      expect([...listed].sort()).toEqual([...ids].sort());
    }
  });

  it('exposes the reference pin coordinates for core IoT parts', () => {
    const unoAnchors = computePinAnchors(uno);
    expect(unoAnchors['D9'].side).toBe('top');
    expect(unoAnchors['A0'].side).toBe('bottom');
    expect(unoAnchors['5V'].side).toBe('bottom');
    // Digital header order matches the generated top graphic (left → right D0→D13).
    expect(unoAnchors['D0'].x).toBeLessThan(unoAnchors['D13'].x);
    expect(unoAnchors['D0'].y).toBeLessThan(0);
    const motorAnchors = computePinAnchors(motor);
    expect(motorAnchors['M+'].side).toBe('right');
    expect(motorAnchors['M-'].side).toBe('right');
    expect(motorAnchors['M+'].y).not.toBe(motorAnchors['M-'].y);
    // Every pin is placed on a distinct anchor (no two ports collide).
    for (const part of parts) {
      const anchors = computePinAnchors(part);
      const seen = new Map<string, string>();
      for (const pin of part.electrical.pins) {
        const a = anchors[pin.id];
        const key = `${a.x.toFixed(1)}:${a.y.toFixed(1)}`;
        expect(seen.has(key), `${part.id} pins ${seen.get(key)} and ${pin.id} overlap at ${key}`).toBe(false);
        seen.set(key, pin.id);
      }
    }
  });
});

describe('2D layout unstacking', () => {
  it('separates components stacked at the same 3D position with zero overlap', () => {
    const doc = docWith({
      uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      motor: { id: 'motor', partId: 'tt-gear-motor', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      driver: { id: 'driver', partId: 'l298n-module', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
    });
    const { doc: migrated, changed } = ensureLayouts(doc, parts);
    expect(changed).toBe(true);
    const comps = Object.values(migrated.components);
    for (const c of comps) expect(c.layout2D).toBeTruthy();
    for (let i = 0; i < comps.length; i++) {
      for (let j = i + 1; j < comps.length; j++) {
        const a = compRect(comps[i].layout2D!, byId.get(comps[i].partId));
        const b = compRect(comps[j].layout2D!, byId.get(comps[j].partId));
        const overlaps = !(a.x + a.w + 48 <= b.x || b.x + b.w + 48 <= a.x || a.y + a.h + 48 <= b.y || b.y + b.h + 48 <= a.y);
        expect(overlaps, `${comps[i].id} overlaps ${comps[j].id}`).toBe(false);
      }
    }
    // 3D placement must remain untouched.
    expect(migrated.components.uno.transform.position).toEqual([0, 0, 0]);
    expect(migrated.components.motor.transform.position).toEqual([0, 0, 0]);
  });

  it('resolves overlapping saved layouts while keeping non-overlapping ones', () => {
    const entries: Array<{ id: string; layout: Layout2D; part?: Part }> = [
      { id: 'a', layout: { x: 0, y: 0, rotationDeg: 0 }, part: uno },
      { id: 'b', layout: { x: 10, y: 10, rotationDeg: 0 }, part: motor },
      { id: 'c', layout: { x: 900, y: 900, rotationDeg: 0 }, part: motor },
    ];
    const out = resolveOverlaps(entries, 48);
    expect(out.c).toEqual({ x: 900, y: 900, rotationDeg: 0 });
    const ra = compRect(out.a, uno);
    const rb = compRect(out.b, motor);
    expect(ra.x + ra.w <= rb.x || rb.x + rb.w <= ra.x || ra.y + ra.h <= rb.y || rb.y + rb.h <= ra.y).toBe(true);
  });
});

describe('Auto-Arrange 2D', () => {
  it('lays out power → driver → MCU → sensors/actuators left to right without touching 3D', () => {
    const doc = docWith({
      bat: { id: 'bat', partId: 'battery-2s-18650', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      drv: { id: 'drv', partId: 'l298n-module', transform: { position: [10, 0, 20], rotation: [0, 0, 0, 1] } },
      mcu: { id: 'mcu', partId: 'arduino-uno-r3', transform: { position: [-30, 0, 5], rotation: [0, 0, 0, 1] } },
      motor: { id: 'motor', partId: 'tt-gear-motor', transform: { position: [40, 0, -10], rotation: [0, 0, 0, 1] } },
    });
    const arranged = autoArrange2D(doc, parts);
    const x = (id: string) => arranged.components[id].layout2D!.x;
    expect(x('bat')).toBeLessThan(x('drv'));
    expect(x('drv')).toBeLessThan(x('mcu'));
    expect(x('mcu')).toBeLessThan(x('motor'));
    expect(arranged.components.drv.transform.position).toEqual([10, 0, 20]);
  });
});

describe('Orthogonal obstacle-avoiding router', () => {
  it('routes around a component body with only horizontal/vertical segments', () => {
    const obstacle = { x: 100, y: 60, w: 120, h: 80 };
    const start = { x: 20, y: 100 };
    const end = { x: 300, y: 100 };
    const pts = routeOrthogonal(start, end, [obstacle], 8);
    expect(pts[0]).toEqual(start);
    expect(pts[pts.length - 1]).toEqual(end);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      expect(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01).toBe(true);
      // No midpoint of a segment may cut through the inflated obstacle.
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const inside = mid.x > obstacle.x - 7 && mid.x < obstacle.x + obstacle.w + 7 && mid.y > obstacle.y - 7 && mid.y < obstacle.y + obstacle.h + 7;
      expect(inside, `segment ${i} cuts through obstacle`).toBe(false);
    }
    expect(orthogonalPath(pts)).toContain('M ');
  });

  it('produces clean L routes when no obstacles are present', () => {
    const pts = routeOrthogonal({ x: 0, y: 0 }, { x: 100, y: 50 }, [], 8);
    expect(pts.length).toBeLessThanOrEqual(4);
    expect(pts[pts.length - 1]).toEqual({ x: 100, y: 50 });
  });
});

describe('Logical wiring layout and net-tree routing', () => {
  it('auto-arranges by signal flow and orders outputs by connected MCU pin', () => {
    const doc = docWith({
      uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      bat: { id: 'bat', partId: 'battery-2s-18650', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      led9: { id: 'led9', partId: 'led-5mm', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      led11: { id: 'led11', partId: 'led-5mm', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      res9: { id: 'res9', partId: 'resistor-220', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
    });
    doc.nets = {
      n1: { id: 'n1', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D9' }, { componentId: 'res9', pinId: '1' }] },
      n2: { id: 'n2', kind: 'signal', connections: [{ componentId: 'res9', pinId: '2' }, { componentId: 'led9', pinId: 'A' }] },
      n3: { id: 'n3', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D11' }, { componentId: 'led11', pinId: 'A' }] },
      gnd: {
        id: 'gnd',
        kind: 'ground',
        connections: [
          { componentId: 'uno', pinId: 'GND1' },
          { componentId: 'bat', pinId: 'MINUS' },
          { componentId: 'led9', pinId: 'K' },
          { componentId: 'led11', pinId: 'K' },
        ],
      },
    };
    const arranged = autoArrange2D(doc, parts);
    const l = (id: string) => arranged.components[id].layout2D!;
    expect(l('bat').x).toBeLessThan(l('uno').x);
    expect(l('uno').x).toBeLessThan(l('res9').x);
    expect(l('res9').x).toBeLessThan(l('led9').x);
    // D9 is left of D11 on the Uno header, so the D9 LED sits above the D11 LED.
    expect(l('led9').y).toBeLessThan(l('led11').y);
    // No footprints overlap.
    const ids = Object.keys(arranged.components);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = compRect(l(ids[i]), byId.get(arranged.components[ids[i]].partId));
        const b = compRect(l(ids[j]), byId.get(arranged.components[ids[j]].partId));
        const overlaps = !(a.x + a.w + 8 <= b.x || b.x + b.w + 8 <= a.x || a.y + a.h + 8 <= b.y || b.y + b.h + 8 <= a.y);
        expect(overlaps, `${ids[i]} overlaps ${ids[j]}`).toBe(false);
      }
    }
  });

  it('ensureLayouts uses the logical signal-flow layout when no 2D layout exists yet', () => {
    const doc = docWith({
      mcu: { id: 'mcu', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      bat: { id: 'bat', partId: 'battery-2s-18650', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      motor: { id: 'motor', partId: 'tt-gear-motor', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
    });
    const { doc: arranged, changed } = ensureLayouts(doc, parts);
    expect(changed).toBe(true);
    expect(arranged.components.bat.layout2D!.x).toBeLessThan(arranged.components.mcu.layout2D!.x);
    expect(arranged.components.mcu.layout2D!.x).toBeLessThan(arranged.components.motor.layout2D!.x);
  });

  it('minimumSpanningEdges connects all pins with n-1 edges and avoids the longest link', () => {
    const pts = [
      { id: 'a', pt: { x: 0, y: 0 } },
      { id: 'b', pt: { x: 10, y: 0 } },
      { id: 'c', pt: { x: 10, y: 10 } },
      { id: 'd', pt: { x: 100, y: 100 } },
    ];
    const edges = minimumSpanningEdges(pts);
    expect(edges).toHaveLength(3);
    const pairs = edges.map(([a, b]) => [a.id, b.id].sort().join('-'));
    expect(pairs).not.toContain('a-d');
    // Verify the edges form one connected component.
    const parent = new Map(pts.map((p) => [p.id, p.id]));
    const find = (x: string): string => {
      let cur = x;
      while (parent.get(cur) !== cur) cur = parent.get(cur)!;
      return cur;
    };
    for (const [a, b] of edges) parent.set(find(a.id), find(b.id));
    expect(new Set(pts.map((p) => find(p.id))).size).toBe(1);
  });

  it('routeOrthogonal uses congestion avoidance to separate overlapping routes', () => {
    const first = routeOrthogonal({ x: 0, y: 0 }, { x: 200, y: 0 }, [], 8);
    const second = routeOrthogonal({ x: 0, y: 0 }, { x: 200, y: 0 }, [], 8, [first]);
    expect(first).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }]);
    expect(second).not.toEqual(first);
    expect(second.some((p) => Math.abs(p.y) > 0.5)).toBe(true);
    expect(second[0]).toEqual({ x: 0, y: 0 });
    expect(second[second.length - 1]).toEqual({ x: 200, y: 0 });
  });
});
