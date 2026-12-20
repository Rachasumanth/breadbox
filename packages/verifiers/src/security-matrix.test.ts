import { afterEach, describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate, TEMPLATES } from '@breadbox/projects';
import type { ComponentPackage, PartLookup } from '@breadbox/schema';
import { applyPatch, JsonPatchError, runErc, simulatePowerBudget, verifyProject } from './index.js';

function withPatchedParts(overrides: Record<string, (part: ComponentPackage) => void>): PartLookup {
  return {
    version: catalog.version,
    all: () => catalog.all(),
    get: (partId: string) => {
      const base = catalog.get(partId);
      if (!base) return undefined;
      const fn = overrides[partId];
      if (!fn) return base;
      const cloned = structuredClone(base);
      fn(cloned);
      return cloned;
    },
  };
}

describe('applyPatch security matrix', () => {
  const pollutionKey = '__breadboxSecMatrixPolluted__';

  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>)[pollutionKey];
    delete (Function.prototype as unknown as Record<string, unknown>)[pollutionKey];
    delete (Object.prototype.toString as unknown as Record<string, unknown>)[pollutionKey];
  });

  const unsafePaths = [
    '/__proto__',
    `/__proto__/${pollutionKey}`,
    `/nested/__proto__/${pollutionKey}`,
    `/a/b/c/__proto__/${pollutionKey}`,
    `/items/0/__proto__/${pollutionKey}`,
    '/constructor',
    `/constructor/${pollutionKey}`,
    `/constructor/prototype/${pollutionKey}`,
    `/nested/constructor/prototype/${pollutionKey}`,
    `/nested/constructor/${pollutionKey}`,
    '/prototype',
    `/prototype/${pollutionKey}`,
    `/nested/prototype/${pollutionKey}`,
    `/a/b/prototype/${pollutionKey}`,
    `/a/__proto__/constructor/prototype/${pollutionKey}`,
  ];

  it.each(
    unsafePaths.flatMap((path) =>
      (['add', 'replace', 'remove'] as const).map((op) => ({ op, path })),
    ),
  )('blocks unsafe path $op $path', ({ op, path }) => {
    const input = { nested: { value: 1 }, a: { b: { c: {} } }, items: [{ value: 1 }] };
    const before = structuredClone(input);
    const patchOp: Record<string, unknown> = op === 'remove' ? { op, path } : { op, path, value: { [pollutionKey]: true } };

    let thrown: unknown;
    try {
      applyPatch(input, [patchOp]);
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'UNSAFE_PATH', path, operationIndex: 0 });
    expect(input).toEqual(before);
    expect((Object.prototype as Record<string, unknown>)[pollutionKey]).toBeUndefined();
    expect((Function.prototype as unknown as Record<string, unknown>)[pollutionKey]).toBeUndefined();
    expect(({} as Record<string, unknown>)[pollutionKey]).toBeUndefined();
  });

  it('aborts atomically when a later operation in a multi-op patch is unsafe', () => {
    const input = { safe: 'original', nested: {} };
    let thrown: unknown;
    try {
      applyPatch(input, [
        { op: 'replace', path: '/safe', value: 'changed' },
        { op: 'add', path: `/nested/__proto__/${pollutionKey}`, value: true },
      ]);
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'UNSAFE_PATH', operationIndex: 1 });
    expect(input).toEqual({ safe: 'original', nested: {} });
    expect((Object.prototype as Record<string, unknown>)[pollutionKey]).toBeUndefined();
  });

  it('does not traverse inherited Object.prototype properties such as toString/hasOwnProperty', () => {
    for (const key of ['toString', 'hasOwnProperty', 'valueOf']) {
      const input = { safe: 1 };
      const out = applyPatch(input, [{ op: 'add', path: `/${key}/${pollutionKey}`, value: true }]);
      expect(Object.prototype.hasOwnProperty.call(out, key)).toBe(true);
      expect((Object.prototype as Record<string, unknown>)[key]).not.toHaveProperty(pollutionKey);
    }
  });

  it('does not pollute Object.prototype when op.value contains an own __proto__ property', () => {
    const input = { meta: {} };
    const maliciousValue = JSON.parse(`{"__proto__": {"${pollutionKey}": true}, "ok": 1}`);
    const out = applyPatch(input, [{ op: 'add', path: '/meta/payload', value: maliciousValue }]);

    expect((out as any).meta.payload.ok).toBe(1);
    expect((Object.prototype as Record<string, unknown>)[pollutionKey]).toBeUndefined();
    expect(({} as Record<string, unknown>)[pollutionKey]).toBeUndefined();
  });

  it('handles RFC 6901 JSON pointer escaping (~0 and ~1) accurately', () => {
    const input: Record<string, any> = {
      'a/b': 1,
      'c~d': 2,
      '~1': 3,
      '~/': 4,
      '/0': 5,
    };

    const out = applyPatch(input, [
      { op: 'replace', path: '/a~1b', value: 10 },
      { op: 'replace', path: '/c~0d', value: 20 },
      // ~01 must decode to literal "~1", NOT "/"
      { op: 'replace', path: '/~01', value: 30 },
      { op: 'replace', path: '/~0~1', value: 40 },
      { op: 'replace', path: '/~10', value: 50 },
      // Literal keys containing escaped slashes/tildes with unsafe words stay literal keys
      { op: 'add', path: '/constructor~1prototype', value: 'literal-only' },
      { op: 'add', path: '/__proto__~0', value: 'literal-only' },
      { op: 'add', path: '/~1__proto__', value: 'literal-only' },
    ]);

    expect(out).toEqual({
      'a/b': 10,
      'c~d': 20,
      '~1': 30,
      '~/': 40,
      '/0': 50,
      'constructor/prototype': 'literal-only',
      '__proto__~': 'literal-only',
      '/__proto__': 'literal-only',
    });
    expect(input['a/b']).toBe(1);
    expect((Object.prototype as Record<string, unknown>)[pollutionKey]).toBeUndefined();
  });

  it.each([
    '/~',
    '/a~',
    '/~2',
    '/~9',
    '/~a',
    '/nested/foo~2bar',
    '/nested/~0~',
    '/nested/~1~',
  ])('rejects invalid escape sequence %s', (path) => {
    let thrown: unknown;
    try {
      applyPatch({ nested: {} }, [{ op: 'add', path, value: 1 }]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'INVALID_PATH', path, operationIndex: 0 });
  });

  it.each([
    { label: 'null', value: null },
    { label: 'undefined', value: undefined },
    { label: 'string', value: '[{"op":"add","path":"/a","value":1}]' },
    { label: 'number', value: 42 },
    { label: 'boolean', value: true },
    { label: 'plain object', value: { op: 'add', path: '/a', value: 1 } },
  ])('rejects non-array patch ($label)', ({ value }) => {
    let thrown: unknown;
    try {
      applyPatch({ a: 1 }, value as any);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'INVALID_OPERATION', operationIndex: -1 });
  });

  it.each([
    'move',
    'copy',
    'test',
    'merge',
    'delete',
    '__proto__',
    'ADD',
    '',
    null,
    undefined,
    123,
  ])('rejects unsupported op %s', (op) => {
    let thrown: unknown;
    try {
      applyPatch({ a: 1 }, [{ op, path: '/a', value: 2 } as any]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'INVALID_OPERATION', operationIndex: 0 });
  });

  it.each([null, undefined, 42, 'str', true])('rejects non-object operation entry %s', (entry) => {
    let thrown: unknown;
    try {
      applyPatch({ a: 1 }, [entry as any]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(JsonPatchError);
    expect(thrown).toMatchObject({ code: 'INVALID_OPERATION', operationIndex: 0 });
  });

  it('rejects array entry as operation and malformed path types', () => {
    for (const op of [[], { op: 'add', path: 123, value: 1 }, { op: 'add', path: null, value: 1 }, { op: 'add', path: 'no-slash', value: 1 }, { op: 'add', path: '', value: 1 }]) {
      expect(() => applyPatch({ a: 1 }, [op as any])).toThrow(JsonPatchError);
    }
  });

  it('rejects invalid array indices and scalar traversal', () => {
    const input = { arr: [1, 2], num: 5, flag: false, str: 'hi', nil: null };
    const badPaths: Array<{ op: 'add' | 'replace' | 'remove'; path: string; value?: unknown }> = [
      { op: 'replace', path: '/arr/01', value: 9 },
      { op: 'replace', path: '/arr/-1', value: 9 },
      { op: 'replace', path: '/arr/1.5', value: 9 },
      { op: 'replace', path: '/arr/1e1', value: 9 },
      { op: 'replace', path: '/arr/99999999999999999999', value: 9 },
      { op: 'replace', path: '/arr/2', value: 9 },
      { op: 'remove', path: '/arr/2' },
      { op: 'replace', path: '/arr/-', value: 9 },
      { op: 'remove', path: '/arr/-' },
      { op: 'add', path: '/arr/-/x', value: 9 },
      { op: 'add', path: '/num/child', value: 1 },
      { op: 'add', path: '/flag/child', value: 1 },
      { op: 'add', path: '/str/child', value: 1 },
      { op: 'add', path: '/nil/child', value: 1 },
    ];
    for (const op of badPaths) {
      let thrown: unknown;
      try {
        applyPatch(input, [op]);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(JsonPatchError);
      expect(thrown).toMatchObject({ code: 'INVALID_PATH', path: op.path, operationIndex: 0 });
    }
  });
});

describe('rail short detection matrix', () => {
  it.each(['5V', '3V3', 'VIN'])('flags board %s rail shorted to GND', (railPin) => {
    const doc = structuredClone(getTemplate('weather-station')!);
    for (const net of Object.values(doc.nets)) {
      net.connections = net.connections.filter((c) => !(c.componentId === 'uno' && c.pinId === railPin));
    }
    doc.nets.gnd.connections.push({ componentId: 'uno', pinId: railPin });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_POWER_GROUND_SHORT' && d.severity === 'error')).toBe(true);
  });

  it.each([
    ['5V', '3V3'],
    ['5V', 'VIN'],
    ['3V3', 'VIN'],
  ])('flags board rails %s and %s shorted together', (pinA, pinB) => {
    const doc = structuredClone(getTemplate('weather-station')!);
    for (const net of Object.values(doc.nets)) {
      net.connections = net.connections.filter(
        (c) => !(c.componentId === 'uno' && (c.pinId === pinA || c.pinId === pinB)),
      );
    }
    doc.nets['rail-short-test'] = {
      id: 'rail-short-test',
      kind: 'power',
      connections: [
        { componentId: 'uno', pinId: pinA },
        { componentId: 'uno', pinId: pinB },
      ],
    };
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_RAIL_SHORT' && d.severity === 'error')).toBe(true);
  });

  it('flags BOTH power-ground short and rail short on a 3-way 5V + 3V3 + GND short', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    for (const net of Object.values(doc.nets)) {
      net.connections = net.connections.filter(
        (c) => !(c.componentId === 'uno' && (c.pinId === '5V' || c.pinId === '3V3')),
      );
    }
    doc.nets.gnd.connections.push(
      { componentId: 'uno', pinId: '5V' },
      { componentId: 'uno', pinId: '3V3' },
    );
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_POWER_GROUND_SHORT' && d.severity === 'error')).toBe(true);
    expect(diags.some((d) => d.code === 'ERC_RAIL_SHORT' && d.severity === 'error')).toBe(true);
  });

  it('flags ESP32 3V3 shorted to GND', () => {
    const espTemplate = TEMPLATES.find((t) =>
      Object.values(t.components).some((c) => c.partId === 'esp32-devkit-v1'),
    );
    expect(espTemplate).toBeTruthy();
    const doc = structuredClone(espTemplate!);
    const espId = Object.entries(doc.components).find(([, c]) => c.partId === 'esp32-devkit-v1')![0];
    const gndNet = Object.values(doc.nets).find((n) =>
      n.connections.some((c) => c.componentId === espId && c.pinId.startsWith('GND')),
    );
    expect(gndNet).toBeTruthy();
    for (const net of Object.values(doc.nets)) {
      net.connections = net.connections.filter((c) => !(c.componentId === espId && c.pinId === '3V3'));
    }
    gndNet!.connections.push({ componentId: espId, pinId: '3V3' });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_POWER_GROUND_SHORT' && d.severity === 'error')).toBe(true);
  });

  it('flags I2C SDA/SCL shorted together and multiple MCU data pins shorted', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    // Short OLED SDA and SCL onto the same net
    for (const net of Object.values(doc.nets)) {
      net.connections = net.connections.filter(
        (c) => !(c.componentId === 'oled' && (c.pinId === 'SDA' || c.pinId === 'SCL')),
      );
      net.connections = net.connections.filter(
        (c) => !(c.componentId === 'uno' && (c.pinId === 'D6' || c.pinId === 'D7')),
      );
    }
    doc.nets['i2c-short'] = {
      id: 'i2c-short',
      kind: 'signal',
      connections: [
        { componentId: 'oled', pinId: 'SDA' },
        { componentId: 'oled', pinId: 'SCL' },
      ],
    };
    doc.nets['mcu-short'] = {
      id: 'mcu-short',
      kind: 'signal',
      connections: [
        { componentId: 'uno', pinId: 'D6' },
        { componentId: 'uno', pinId: 'D7' },
      ],
    };
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_I2C_SHORT' && d.severity === 'error')).toBe(true);
    expect(diags.some((d) => d.code === 'ERC_BOARD_PIN_SHORT' && d.severity === 'warning')).toBe(true);
  });

  it('flags multiple power sources wired onto the same net', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components['bat2'] = {
      id: 'bat2',
      partId: 'battery-9v-pp3',
      label: 'Second battery',
      transform: { position: [120, 0, 0], rotation: [0, 0, 0, 1] },
    };
    doc.nets.vin.connections.push({ componentId: 'bat2', pinId: 'PLUS' });
    doc.nets.gnd.connections.push({ componentId: 'bat2', pinId: 'MINUS' });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_MULTIPLE_POWER_SOURCES' && d.severity === 'warning')).toBe(true);
  });
});

describe('negative and non-finite electrical values matrix', () => {
  const poisonedValues = [-10, -0.001, NaN, Infinity, -Infinity];

  it.each(poisonedValues)(
    'keeps power budget finite and non-negative for poisoned battery/motor/driver params (%s)',
    (bad) => {
      const doc = structuredClone(getTemplate('line-follower')!);
      const batteryPartId = doc.components.battery.partId;
      const motorPartId = Object.values(doc.components).find((c) =>
        catalog.get(c.partId)?.behavioral?.kind === 'dc_motor',
      )!.partId;
      const driverPartId = doc.components.driver.partId;

      const poisonedCatalog = withPatchedParts({
        [batteryPartId]: (p) => {
          p.behavioral!.params.vocV = bad;
          p.behavioral!.params.rintOhm = bad;
          p.behavioral!.params.maxDischargeA = bad;
        },
        [motorPartId]: (p) => {
          p.behavioral!.params.stallCurrentA = bad;
          p.behavioral!.params.noLoadCurrentA = bad;
          p.behavioral!.params.nominalV = bad;
        },
        [driverPartId]: (p) => {
          p.behavioral!.params.dropV = bad;
        },
      });

      const sim = simulatePowerBudget(doc, poisonedCatalog);
      for (const result of sim.results) {
        for (const src of result.sources) {
          expect(Number.isFinite(src.vocV)).toBe(true);
          expect(src.vocV).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(src.rintOhm)).toBe(true);
          expect(src.rintOhm).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(src.maxDischargeA)).toBe(true);
          expect(src.maxDischargeA).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(src.currentA)).toBe(true);
          expect(src.currentA).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(src.vUnderLoad)).toBe(true);
          expect(src.vUnderLoad).toBeGreaterThanOrEqual(0);
        }
        if (result.rail5V) {
          expect(Number.isFinite(result.rail5V.currentMa)).toBe(true);
          expect(result.rail5V.currentMa).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(result.rail5V.voltageV)).toBe(true);
          expect(result.rail5V.voltageV).toBeGreaterThanOrEqual(0);
        }
      }

      // verifyProject must also finish without throwing and emit no NaN/Infinity text in diagnostics.
      const report = verifyProject(doc, poisonedCatalog);
      for (const d of report.diagnostics) {
        expect(d.message).not.toMatch(/\bNaN\b|\bInfinity\b/);
      }
    },
  );

  it.each(poisonedValues)(
    'ignores negative/non-finite typicalCurrentMa on sensors (%s)',
    (bad) => {
      const doc = structuredClone(getTemplate('weather-station')!);
      const oledPartId = doc.components.oled.partId;
      const poisonedCatalog = withPatchedParts({
        [oledPartId]: (p) => {
          p.electrical.typicalCurrentMa = bad;
        },
      });

      const sim = simulatePowerBudget(doc, poisonedCatalog);
      for (const result of sim.results) {
        if (result.rail5V) {
          expect(Number.isFinite(result.rail5V.currentMa)).toBe(true);
          expect(result.rail5V.currentMa).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(result.rail5V.voltageV)).toBe(true);
          expect(result.rail5V.voltageV).toBeGreaterThanOrEqual(0);
        }
      }
    },
  );

  it('flags negative battery vocV as ERC_VIN_RANGE error and handles non-finite vocV safely', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const batteryPartId = doc.components.battery.partId;

    const negCatalog = withPatchedParts({
      [batteryPartId]: (p) => {
        p.behavioral!.params.vocV = -9;
      },
    });
    const negDiags = runErc(doc, negCatalog);
    expect(negDiags.some((d) => d.code === 'ERC_VIN_RANGE' && d.severity === 'error')).toBe(true);

    for (const nonFinite of [NaN, Infinity, -Infinity]) {
      const nfCatalog = withPatchedParts({
        [batteryPartId]: (p) => {
          p.behavioral!.params.vocV = nonFinite;
        },
      });
      const diags = runErc(doc, nfCatalog);
      for (const d of diags) {
        expect(d.message).not.toMatch(/\bNaN\b|\bInfinity\b/);
      }
    }
  });

  it('keeps zero-voltage/zero-current battery safe (no divide-by-zero NaN)', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const batteryPartId = doc.components.battery.partId;
    const zeroCatalog = withPatchedParts({
      [batteryPartId]: (p) => {
        p.behavioral!.params.vocV = 0;
        p.behavioral!.params.rintOhm = 0;
        p.behavioral!.params.maxDischargeA = 0;
      },
    });

    const sim = simulatePowerBudget(doc, zeroCatalog);
    for (const result of sim.results) {
      for (const src of result.sources) {
        expect(Number.isFinite(src.currentA)).toBe(true);
        expect(Number.isFinite(src.vUnderLoad)).toBe(true);
        expect(src.vUnderLoad).toBe(0);
      }
    }
  });

  it.each(poisonedValues)(
    'keeps MCU rail current finite and non-negative for poisoned board idleMa/burstMa (%s)',
    (bad) => {
      const doc = structuredClone(getTemplate('weather-station')!);
      const unoPartId = doc.components.uno.partId;
      const poisonedCatalog = withPatchedParts({
        [unoPartId]: (p) => {
          if (!p.behavioral) return;
          p.behavioral.params.idleMa = bad;
          p.behavioral.params.burstMa = bad;
        },
      });

      const sim = simulatePowerBudget(doc, poisonedCatalog);
      for (const result of sim.results) {
        if (result.rail5V) {
          expect(Number.isFinite(result.rail5V.currentMa)).toBe(true);
          // Poisoned idleMa/burstMa must fall back to safe defaults (50/80 mA) rather than lowering rail draw.
          expect(result.rail5V.currentMa).toBeGreaterThanOrEqual(50);
          expect(Number.isFinite(result.rail5V.voltageV)).toBe(true);
          expect(result.rail5V.voltageV).toBeGreaterThanOrEqual(0);
        }
      }
    },
  );
});
