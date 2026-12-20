import { describe, expect, it } from 'vitest';
import {
  boardRulesSchema,
  componentInstanceSchema,
  componentPackageSchema,
  deviceKindSchema,
  diagnosticFixSchema,
  diagnosticSchema,
  firmwareSchema,
  frameSchema,
  layout2DSchema,
  mateSchema,
  netSchema,
  offerSchema,
  pinDirectionSchema,
  pinRoleSchema,
  pinSchema,
  projectDocSchema,
  quatSchema,
  validateProjectDoc,
  vec3Schema,
  wireSchema,
  type ProjectDoc,
} from './index.js';

function makeValidProject(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'proj-1',
    meta: {
      name: 'Boundary Test',
      ownerId: 'local',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      rev: 0,
    },
    catalogVersion: '0.1',
    components: {
      u1: {
        id: 'u1',
        partId: 'arduino-uno-r3',
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {},
    nets: {
      n1: {
        id: 'n1',
        kind: 'signal',
        connections: [{ componentId: 'u1', pinId: 'D13' }],
      },
    },
    wires: {},
    firmware: {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      entry: 'sketch.ino',
      files: { 'sketch.ino': 'void setup() {}\n' },
      libraries: [],
    },
  };
}

const mockPartLookup = (partId: string) =>
  partId === 'arduino-uno-r3' ? { electrical: { pins: [{ id: 'D13' }, { id: '5V' }, { id: 'GND' }] } } : undefined;

describe('schema prototype-key handling', () => {
  const pollutedMarker = '__breadboxSchemaPolluted__';

  it.each(['__proto__', 'constructor', 'prototype'])(
    'never pollutes Object.prototype when "%s" appears in project records',
    (key) => {
      const payload = JSON.parse(`{
        "schemaVersion": "0.1",
        "id": "p",
        "meta": { "name": "n", "createdAt": "t", "updatedAt": "t" },
        "catalogVersion": "0.1",
        "components": {
          "u1": {
            "id": "u1",
            "partId": "arduino-uno-r3",
            "transform": { "position": [0,0,0], "rotation": [0,0,0,1] },
            "config": { "${key}": { "${pollutedMarker}": true } }
          },
          "${key}": {
            "id": "${key}",
            "partId": "arduino-uno-r3",
            "transform": { "position": [0,0,0], "rotation": [0,0,0,1] }
          }
        },
        "mates": {},
        "nets": {},
        "wires": {},
        "firmware": {
          "board": "arduino-uno-r3",
          "entry": "sketch.ino",
          "files": { "sketch.ino": "", "${key}": "x" }
        },
        "build": {
          "arena": { "${key}": { "${pollutedMarker}": true } },
          "environment": { "${key}": 0.5 }
        }
      }`);

      // Regardless of whether Zod accepts or rejects the key, Object.prototype must remain clean.
      projectDocSchema.safeParse(payload);
      validateProjectDoc(payload, mockPartLookup);

      expect((Object.prototype as Record<string, unknown>)[pollutedMarker]).toBeUndefined();
      expect(({} as Record<string, unknown>)[pollutedMarker]).toBeUndefined();
    },
  );

  it('never pollutes Object.prototype via componentPackageSchema behavioral params or diagnostic data', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const pkg = JSON.parse(`{
        "schemaVersion": "0.1",
        "id": "part-1",
        "name": "Part",
        "category": "sensor",
        "mechanical": { "bbox": [1, 1, 1] },
        "electrical": { "pins": [] },
        "behavioral": { "kind": "analog_sensor", "params": { "${key}": { "${pollutedMarker}": true } } },
        "sourcing": { "offers": [] }
      }`);
      const diag = JSON.parse(`{
        "code": "TEST",
        "severity": "info",
        "title": "t",
        "message": "m",
        "data": { "${key}": { "${pollutedMarker}": true } }
      }`);

      componentPackageSchema.safeParse(pkg);
      diagnosticSchema.safeParse(diag);

      expect((Object.prototype as Record<string, unknown>)[pollutedMarker]).toBeUndefined();
      expect(({} as Record<string, unknown>)[pollutedMarker]).toBeUndefined();
    }
  });
});

describe('schema NaN, Infinity, and numeric boundary handling', () => {
  const nonFinite = [NaN, Infinity, -Infinity];

  it.each(nonFinite)('rejects %s in vectors, quaternions, and layout2D', (bad) => {
    expect(vec3Schema.safeParse([bad, 0, 0]).success).toBe(false);
    expect(vec3Schema.safeParse([0, bad, 0]).success).toBe(false);
    expect(vec3Schema.safeParse([0, 0, bad]).success).toBe(false);
    expect(quatSchema.safeParse([0, 0, 0, bad]).success).toBe(false);
    expect(layout2DSchema.safeParse({ x: bad, y: 0, rotationDeg: 0 }).success).toBe(false);
    expect(layout2DSchema.safeParse({ x: 0, y: bad, rotationDeg: 90 }).success).toBe(false);
  });

  it.each(nonFinite)('rejects %s in ProjectDoc numeric fields', (bad) => {
    const rev = makeValidProject();
    rev.meta.rev = bad;
    expect(projectDocSchema.safeParse(rev).success).toBe(false);

    const soc = makeValidProject();
    soc.build = { initialSoc: bad };
    expect(projectDocSchema.safeParse(soc).success).toBe(false);

    const env = makeValidProject();
    env.build = { environment: { s1: bad } };
    expect(projectDocSchema.safeParse(env).success).toBe(false);

    const wall = makeValidProject();
    wall.build = { enclosure: { enabled: true, wallMm: bad, clearanceMm: 0.2 } };
    expect(projectDocSchema.safeParse(wall).success).toBe(false);

    const clearance = makeValidProject();
    clearance.build = { enclosure: { enabled: true, wallMm: 2, clearanceMm: bad } };
    expect(projectDocSchema.safeParse(clearance).success).toBe(false);
  });

  it.each(nonFinite)('rejects %s in ComponentPackage numeric fields', (bad) => {
    expect(
      pinSchema.safeParse({
        id: 'VCC',
        position: [0, 0, 0],
        normal: [0, 0, 1],
        role: 'power',
        direction: 'power',
        voltageDomain: bad,
      }).success,
    ).toBe(false);

    expect(
      pinSchema.safeParse({
        id: 'VCC',
        position: [0, 0, 0],
        normal: [0, 0, 1],
        role: 'power',
        direction: 'power',
        voltageDomain: 5,
        maxCurrentMa: bad,
      }).success,
    ).toBe(false);

    expect(
      offerSchema.safeParse({
        vendor: 'digikey',
        sku: 'SKU',
        url: 'https://example.com/item',
        priceMinor: bad,
        currency: 'USD',
        checkedAt: '2026-01-01',
      }).success,
    ).toBe(false);

    expect(
      boardRulesSchema.safeParse({
        boardId: 'b',
        mcu: 'm',
        logicVoltage: bad,
        brownoutV: 2.7,
        digitalPins: [],
        pwmPins: [],
        analogPins: [],
        i2c: { sda: 'A4', scl: 'A5' },
        spi: { mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' },
        uart: { tx: 'D1', rx: 'D0' },
        interruptPins: [],
        pinCurrentRecommendedMa: 20,
        pinCurrentAbsoluteMa: 40,
        chipTotalMa: 200,
        rails: [],
      }).success,
    ).toBe(false);
  });

  it('enforces numeric range and integer boundaries', () => {
    const validZero = makeValidProject();
    validZero.build = { initialSoc: 0, environment: { s1: 0 } };
    expect(projectDocSchema.safeParse(validZero).success).toBe(true);

    const validOne = makeValidProject();
    validOne.build = { initialSoc: 1, environment: { s1: 1 } };
    expect(projectDocSchema.safeParse(validOne).success).toBe(true);

    for (const outOfRange of [-0.001, 1.001, -1, 2]) {
      const p1 = makeValidProject();
      p1.build = { initialSoc: outOfRange };
      expect(projectDocSchema.safeParse(p1).success).toBe(false);

      const p2 = makeValidProject();
      p2.build = { environment: { s1: outOfRange } };
      expect(projectDocSchema.safeParse(p2).success).toBe(false);
    }

    const negRev = makeValidProject();
    negRev.meta.rev = -1;
    expect(projectDocSchema.safeParse(negRev).success).toBe(false);

    const floatRev = makeValidProject();
    floatRev.meta.rev = 1.5;
    expect(projectDocSchema.safeParse(floatRev).success).toBe(false);

    expect(
      pinSchema.safeParse({
        id: 'GND',
        position: [0, 0, 0],
        normal: [0, 0, 1],
        role: 'ground',
        direction: 'power',
        voltageDomain: -1,
      }).success,
    ).toBe(false);

    expect(
      offerSchema.safeParse({
        vendor: 'digikey',
        sku: 'SKU',
        url: 'https://example.com/item',
        priceMinor: -10,
        currency: 'USD',
        checkedAt: '2026-01-01',
      }).success,
    ).toBe(false);

    expect(
      offerSchema.safeParse({
        vendor: 'digikey',
        sku: 'SKU',
        url: 'https://example.com/item',
        priceMinor: 9.99,
        currency: 'USD',
        checkedAt: '2026-01-01',
      }).success,
    ).toBe(false);
  });
});

describe('schema invalid enum values', () => {
  it('rejects invalid enum and literal values across all project schemas', () => {
    const base = makeValidProject();

    expect(projectDocSchema.safeParse({ ...base, schemaVersion: '0.2' }).success).toBe(false);
    expect(projectDocSchema.safeParse({ ...base, schemaVersion: 0.1 }).success).toBe(false);

    for (const badRot of [45, 360, -90, '90', null]) {
      expect(layout2DSchema.safeParse({ x: 0, y: 0, rotationDeg: badRot }).success).toBe(false);
    }
    for (const badFramework of ['pico-sdk', 'rust', 'ARDUINO', '', null, 123]) {
      expect(
        firmwareSchema.safeParse({ ...base.firmware, framework: badFramework }).success,
      ).toBe(false);
    }
    for (const badLang of ['javascript', 'c', 'CPP', '', null]) {
      expect(firmwareSchema.safeParse({ ...base.firmware, language: badLang }).success).toBe(false);
    }
    for (const badMate of ['welded', 'fixed', 'FASTENED', '']) {
      expect(
        mateSchema.safeParse({
          id: 'm1',
          type: badMate,
          a: { componentId: 'u1', frameId: 'f0' },
          b: { componentId: 'u1', frameId: 'f1' },
        }).success,
      ).toBe(false);
    }
    for (const badKind of ['analog', 'bus', 'POWER', '']) {
      expect(netSchema.safeParse({ id: 'n1', kind: badKind, connections: [] }).success).toBe(false);
    }
    for (const badScenario of ['brownout', 'overheat', 'IDLE', '']) {
      expect(
        projectDocSchema.safeParse({ ...base, simulation: { scenario: badScenario } }).success,
      ).toBe(false);
    }
    for (const badEnv of ['floor', 'outdoor', 'TABLE', '']) {
      expect(
        projectDocSchema.safeParse({ ...base, simulation: { environment: badEnv } }).success,
      ).toBe(false);
    }
  });

  it('rejects invalid enum values across component and diagnostic schemas', () => {
    expect(pinRoleSchema.safeParse('invalid_role').success).toBe(false);
    expect(pinDirectionSchema.safeParse('bidirectional').success).toBe(false);
    expect(deviceKindSchema.safeParse('quantum_chip').success).toBe(false);
    expect(
      frameSchema.safeParse({ id: 'f', type: 'weld', position: [0, 0, 0], rotation: [0, 0, 0, 1] }).success,
    ).toBe(false);
    expect(
      offerSchema.safeParse({
        vendor: 'unknown_vendor',
        sku: 'X',
        url: 'https://example.com',
        priceMinor: 100,
        currency: 'EUR',
        checkedAt: '2026-01-01',
      }).success,
    ).toBe(false);
    expect(
      diagnosticSchema.safeParse({
        code: 'E',
        severity: 'critical',
        title: 't',
        message: 'm',
      }).success,
    ).toBe(false);
    expect(diagnosticFixSchema.safeParse({ kind: 'auto', label: 'l' }).success).toBe(false);
  });
});

describe('schema oversized payload handling', () => {
  it('handles large component maps, long strings, and deep nested configs without crashing', () => {
    const big = makeValidProject();
    for (let i = 0; i < 500; i++) {
      big.components[`c-${i}`] = {
        id: `c-${i}`,
        partId: 'arduino-uno-r3',
        label: 'x'.repeat(128),
        transform: { position: [i, 0, 0], rotation: [0, 0, 0, 1] },
      };
    }
    const resBig = validateProjectDoc(big, mockPartLookup);
    expect(resBig.ok).toBe(true);

    // 1 MB firmware source file parses without throwing.
    const hugeFw = makeValidProject();
    hugeFw.firmware.files['sketch.ino'] = '//' + 'a'.repeat(1024 * 1024);
    expect(projectDocSchema.safeParse(hugeFw).success).toBe(true);

    // 100 KB label parses without throwing.
    const hugeLabel = componentInstanceSchema.safeParse({
      id: 'c1',
      partId: 'p1',
      label: 'L'.repeat(100_000),
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    });
    expect(hugeLabel.success).toBe(true);

    // Deeply nested config object does not stack-overflow z.unknown().
    let nested: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 100; i++) {
      nested = { child: nested };
    }
    const deepRes = componentInstanceSchema.safeParse({
      id: 'c-deep',
      partId: 'p1',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      config: nested,
    });
    expect(deepRes.success).toBe(true);
  });

  it('rejects empty IDs, malformed URLs, and referential integrity violations', () => {
    const emptyId = makeValidProject();
    emptyId.id = '';
    expect(projectDocSchema.safeParse(emptyId).success).toBe(false);

    expect(
      wireSchema.safeParse({
        id: 'w1',
        netId: 'n1',
        from: { componentId: '', pinId: 'D13' },
        to: { componentId: 'u1', pinId: 'D13' },
      }).success,
    ).toBe(false);

    expect(
      offerSchema.safeParse({
        vendor: 'digikey',
        sku: 'X',
        url: 'not-a-url',
        priceMinor: 100,
        currency: 'USD',
        checkedAt: '2026-01-01',
      }).success,
    ).toBe(false);

    const broken = makeValidProject();
    broken.components.bad = {
      id: 'bad',
      partId: 'nonexistent-part',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    };
    broken.nets.empty = { id: 'empty', kind: 'signal', connections: [] };
    broken.nets.dup = {
      id: 'dup',
      kind: 'signal',
      connections: [
        { componentId: 'u1', pinId: 'D13' },
        { componentId: 'u1', pinId: 'D13' },
      ],
    };
    broken.wires.badWire = {
      id: 'badWire',
      netId: 'missing-net',
      from: { componentId: 'u1', pinId: 'D13' },
      to: { componentId: 'u1', pinId: '5V' },
    };
    broken.firmware.entry = 'missing.ino';

    const report = validateProjectDoc(broken, mockPartLookup);
    expect(report.ok).toBe(false);
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has('UNKNOWN_PART')).toBe(true);
    expect(codes.has('EMPTY_NET')).toBe(true);
    expect(codes.has('DUPLICATE_PIN')).toBe(true);
    expect(codes.has('PIN_IN_MULTIPLE_NETS')).toBe(true);
    expect(codes.has('UNKNOWN_NET')).toBe(true);
    expect(codes.has('MISSING_ENTRY')).toBe(true);
  });
});
