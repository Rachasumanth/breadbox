import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES, getTemplate } from '@breadbox/projects';
import { verifyProject, applyPatch, driverSwapOps, buildNetlist } from './index.js';

describe('clean canonical templates', () => {
  for (const t of TEMPLATES) {
    it(`${t.id} has zero errors and warnings`, () => {
      const r = verifyProject(t, catalog);
      const actionable = r.diagnostics.filter((d) => d.severity !== 'info');
      expect(actionable.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    });
  }
});

describe('power solver and deterministic fixes', () => {
  it('flags 9V PP3 on a two-motor rover and the one-click fix resolves it', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components.battery.partId = 'battery-9v-pp3';
    const before = verifyProject(doc, catalog);
    const codes = before.diagnostics.map((d) => d.code);
    expect(codes).toContain('PWR_BATTERY_DISCHARGE_RATE');
    expect(codes).toContain('PWR_VIN_SAG');
    const fix = before.diagnostics.find((d) => d.fix?.patch)?.fix;
    expect(fix).toBeTruthy();
    const fixed = applyPatch(doc, fix!.patch!);
    expect(fixed.components.battery.partId).toBe('battery-2s-18650');
    const after = verifyProject(fixed, catalog);
    expect(after.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('combines battery + driver swap + capacitor fixes for an obstacle rover with 9V PP3', () => {
    const doc = structuredClone(getTemplate('obstacle-rover')!);
    doc.components.battery.partId = 'battery-9v-pp3';
    // remove cap so the fix also adds one
    delete doc.components.cap;
    for (const [nid, net] of Object.entries(doc.nets)) {
      net.connections = net.connections.filter((c) => c.componentId !== 'cap');
      if (net.connections.length === 0) delete doc.nets[nid];
    }
    for (const [wid, w] of Object.entries(doc.wires)) {
      if (w.from.componentId === 'cap' || w.to.componentId === 'cap') delete doc.wires[wid];
    }
    const r = verifyProject(doc, catalog);
    const fix = r.diagnostics.find((d) => d.fix?.patch && d.fix.kind === 'deterministic')?.fix;
    expect(fix).toBeTruthy();
    const fixed = applyPatch(doc, fix!.patch!);
    expect(fixed.components.battery.partId).toBe('battery-2s-18650');
    expect(fixed.components.driver.partId).toBe('tb6612fng-module');
    expect(fixed.components['cap-fix-1']?.partId).toBe('capacitor-470uf');
    const after = verifyProject(fixed, catalog);
    const errs = after.diagnostics.filter((d) => d.severity === 'error');
    expect(errs).toEqual([]);
  });

  it('driverSwapOps remaps L298N pins to TB6612FNG and ties STBY to VCC', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const ops = driverSwapOps(doc, 'driver');
    const patched = applyPatch(doc, ops);
    expect(patched.components.driver.partId).toBe('tb6612fng-module');
    const nl = buildNetlist(patched, catalog);
    const in1 = [...nl.pins.values()].find((p) => p.componentId === 'driver' && p.pin.id === 'AIN1');
    expect(in1?.netId).toBe('in1');
    const stby = [...nl.pins.values()].find((p) => p.componentId === 'driver' && p.pin.id === 'STBY');
    expect(stby?.netId).toBe('rail-5v');
    const r = verifyProject(patched, catalog);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.diagnostics.filter((d) => d.severity === 'warning')).toEqual([]);
  });

  it('flags motors fed from the USB 5V rail', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    delete doc.components.battery;
    for (const [nid, net] of Object.entries(doc.nets)) {
      net.connections = net.connections.filter((c) => c.componentId !== 'battery');
      if (net.connections.length === 0) delete doc.nets[nid];
    }
    doc.nets['vin'] = {
      id: 'vin',
      kind: 'power',
      connections: [
        { componentId: 'driver', pinId: '12V' },
        { componentId: 'uno', pinId: '5V' },
        { componentId: 'ir-left', pinId: 'VCC' },
        { componentId: 'ir-right', pinId: 'VCC' },
        { componentId: 'cap', pinId: 'PLUS' },
      ],
    };
    const r = verifyProject(doc, catalog);
    const codes = r.diagnostics.map((d) => d.code);
    expect(codes).toContain('PWR_REGULATOR_OVERLOAD');
    expect(codes).toContain('PWR_MOTOR_STALL_SAG');
  });
});
