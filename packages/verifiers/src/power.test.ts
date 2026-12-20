import { afterEach, describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES, getTemplate } from '@breadbox/projects';
import { verifyProject, applyPatch, driverSwapOps, buildNetlist, JsonPatchError } from './index.js';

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

describe('applyPatch hardening', () => {
  const pollutionKey = '__breadboxW12Polluted__';

  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>)[pollutionKey];
  });

  it.each([
    { op: 'add', path: `/__proto__/${pollutionKey}` },
    { op: 'replace', path: `/nested/__proto__/${pollutionKey}` },
    { op: 'remove', path: `/nested/__proto__/${pollutionKey}` },
    { op: 'add', path: `/constructor/prototype/${pollutionKey}` },
    { op: 'replace', path: `/nested/constructor/prototype/${pollutionKey}` },
    { op: 'remove', path: `/nested/constructor/prototype/${pollutionKey}` },
    { op: 'add', path: `/prototype/${pollutionKey}` },
    { op: 'replace', path: `/nested/prototype/${pollutionKey}` },
    { op: 'remove', path: `/nested/prototype/${pollutionKey}` },
  ])('rejects prototype traversal with $op $path', ({ op, path }) => {
    const input = { nested: { value: 1 } };
    const before = structuredClone(input);
    const operation: Record<string, unknown> = { op, path };
    if (op !== 'remove') operation.value = 'polluted';

    let error: unknown;
    try {
      applyPatch(input, [operation]);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(JsonPatchError);
    expect(error).toMatchObject({ code: 'UNSAFE_PATH', path, operationIndex: 0 });
    expect(input).toEqual(before);
    expect((Object.prototype as Record<string, unknown>)[pollutionKey]).toBeUndefined();
    expect(({} as Record<string, unknown>)[pollutionKey]).toBeUndefined();
  });

  it.each([
    { op: 'add', path: '' },
    { op: 'replace', path: 'nested/value' },
    { op: 'add', path: undefined },
    { op: 'add', path: '/nested/bad~2escape' },
    { op: 'remove', path: '/nested/bad~' },
    { op: 'remove', path: '/items/not-a-number' },
    { op: 'add', path: '/items/-/value', value: 2 },
    { op: 'add', path: '/scalar/deep', value: 2 },
  ])('rejects malformed path $path with a typed error', ({ op, path, ...rest }) => {
    const input = { nested: { value: 1 }, items: [{ value: 1 }], scalar: 1 };
    const before = structuredClone(input);

    let error: unknown;
    try {
      applyPatch(input, [{ op, path, ...rest }]);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(JsonPatchError);
    expect(error).toMatchObject({ code: 'INVALID_PATH', operationIndex: 0 });
    expect(input).toEqual(before);
  });

  it('preserves valid nested, escaped, and array patch behavior without mutating the input', () => {
    const input = {
      nested: { 'a/b~c': { value: 1, obsolete: true } },
      items: [1, 3],
    };
    const patched = applyPatch(input, [
      { op: 'replace', path: '/nested/a~1b~0c/value', value: 2 },
      { op: 'remove', path: '/nested/a~1b~0c/obsolete' },
      { op: 'add', path: '/items/1', value: 2 },
      { op: 'add', path: '/items/-', value: 4 },
      { op: 'add', path: '/new/deep/value', value: 'created' },
    ]);

    expect(patched).toEqual({
      nested: { 'a/b~c': { value: 2 } },
      items: [1, 2, 3, 4],
      new: { deep: { value: 'created' } },
    });
    expect(input).toEqual({
      nested: { 'a/b~c': { value: 1, obsolete: true } },
      items: [1, 3],
    });
  });
});
