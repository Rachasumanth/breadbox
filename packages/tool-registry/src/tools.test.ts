// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES } from '@breadbox/projects';
import { TOOLS, TOOL_MAP, toOpenAITools, validateToolArgs } from './index.js';
import { TOOL_BY_NAME } from '../../breadbox-agent-sdk/src/tools.js';
import {
  LEGACY_TO_SDK_TOOL_MAP,
  TOOL_MAPPING,
  diffToolSchemas,
  normalizeArgsForRegistry,
} from '../../breadbox-agent-sdk/src/toolSchemaBridge.js';

function freshDoc() {
  return structuredClone(TEMPLATES.find((t) => t.id === 'tpl-line-follower') ?? TEMPLATES[0]);
}

describe('tool-registry schema integrity', () => {
  it('defines 22 unique tools with strict object JSON schemas', () => {
    expect(TOOLS).toHaveLength(22);
    const names = new Set(TOOLS.map((t) => t.name));
    expect(names.size).toBe(22);

    for (const tool of TOOLS) {
      expect(tool.description.length, `${tool.name} description`).toBeGreaterThan(10);
      const schema = tool.parameters as Record<string, any>;
      expect(schema.type, `${tool.name}.type`).toBe('object');
      expect(schema.additionalProperties, `${tool.name}.additionalProperties`).toBe(false);
      expect(schema.properties, `${tool.name}.properties`).toBeTypeOf('object');
      if (schema.required) {
        for (const req of schema.required) {
          expect(Object.hasOwn(schema.properties, req), `${tool.name} required key ${req}`).toBe(true);
        }
      }
      expect(TOOL_MAP[tool.name]).toBe(tool);
    }

    const openAi = toOpenAITools(TOOLS);
    expect(openAi).toHaveLength(22);
    expect(openAi[0].type).toBe('function');
  });

  it('keeps list_catalog category enum aligned with @breadbox/catalog categories', () => {
    const schema = TOOL_MAP['list_catalog'].parameters as any;
    const enumCats = new Set<string>(schema.properties.category.enum);
    expect(enumCats).toContain('connectivity');
    for (const part of catalog.all()) {
      expect(enumCats.has(part.category), `part ${part.id} category ${part.category}`).toBe(true);
    }
  });

  it('keeps run_simulation event schemas strict and closed', () => {
    const props = (TOOL_MAP['run_simulation'].parameters as any).properties;
    expect(props.durationMs.minimum).toBe(10);
    expect(props.durationMs.maximum).toBe(5000);
    expect(props.environment.additionalProperties.minimum).toBe(0);
    expect(props.environment.additionalProperties.maximum).toBe(1);
    for (const arrayKey of ['inputs', 'stalls', 'envEvents', 'buttonEvents', 'faultEvents']) {
      expect(props[arrayKey].items.additionalProperties, `run_simulation.${arrayKey}`).toBe(false);
    }
    expect(props.inputs.items.properties.value.enum).toEqual([0, 1]);
  });
});

describe('tool-registry <-> agent-sdk overlap alignment', () => {
  it('documents every legacy tool in TOOL_MAPPING with valid SDK targets', () => {
    const mappedNames = TOOL_MAPPING.map((e) => e.legacyName);
    expect(new Set(mappedNames).size).toBe(TOOLS.length);
    for (const tool of TOOLS) {
      expect(LEGACY_TO_SDK_TOOL_MAP[tool.name], `missing mapping for ${tool.name}`).toBeDefined();
    }
    for (const entry of TOOL_MAPPING) {
      if (entry.sdkName) {
        expect(TOOL_BY_NAME[entry.sdkName], `unknown SDK target ${entry.sdkName}`).toBeDefined();
      }
      if (entry.relation === 'exact') {
        expect(entry.sdkName).toBe(entry.legacyName);
      }
    }
  });

  it('verifies every exact-name overlap matches after documented arg renames/superset fields', () => {
    const exactOverlaps = TOOLS.filter((t) => TOOL_BY_NAME[t.name]);
    expect(exactOverlaps.map((t) => t.name).sort()).toEqual([
      'connect_pins',
      'generate_chassis',
      'generate_enclosure',
      'place_component',
      'run_fmea',
    ]);

    const fmeaDiff = diffToolSchemas(TOOL_MAP['run_fmea'], TOOL_BY_NAME['run_fmea']);
    expect(fmeaDiff.missingInLegacy).toEqual([]);
    expect(fmeaDiff.missingInSdk).toEqual([]);
    expect(fmeaDiff.requiredOnlyInLegacy).toEqual([]);
    expect(fmeaDiff.requiredOnlyInSdk).toEqual([]);

    const placeDiff = diffToolSchemas(TOOL_MAP['place_component'], TOOL_BY_NAME['place_component']);
    expect(placeDiff.missingInLegacy).toEqual([]);
    expect(placeDiff.missingInSdk).toEqual([]);
    expect(placeDiff.requiredOnlyInSdk).toEqual([]);
    expect(placeDiff.requiredOnlyInLegacy).toEqual(['position']);

    const connectEntry = LEGACY_TO_SDK_TOOL_MAP['connect_pins'];
    const connectDiff = diffToolSchemas(
      TOOL_MAP['connect_pins'],
      TOOL_BY_NAME['connect_pins'],
      connectEntry.argRenames,
    );
    expect(connectDiff.missingInLegacy).toEqual([]);
    expect(connectDiff.missingInSdk).toEqual(['netId']);
    expect(connectDiff.requiredOnlyInLegacy).toEqual([]);
    expect(connectDiff.requiredOnlyInSdk).toEqual([]);

    const chassisDiff = diffToolSchemas(TOOL_MAP['generate_chassis'], TOOL_BY_NAME['generate_chassis']);
    expect(chassisDiff.missingInLegacy).toEqual([]);
    expect(chassisDiff.missingInSdk).toEqual(['holeDiameterMm']);
    expect(chassisDiff.requiredOnlyInLegacy).toEqual([]);
    expect(chassisDiff.requiredOnlyInSdk).toEqual([]);

    const enclosureDiff = diffToolSchemas(TOOL_MAP['generate_enclosure'], TOOL_BY_NAME['generate_enclosure']);
    expect(enclosureDiff.missingInLegacy).toEqual([]);
    expect(enclosureDiff.missingInSdk).toEqual(['filletMm']);
    expect(enclosureDiff.requiredOnlyInLegacy).toEqual([]);
    expect(enclosureDiff.requiredOnlyInSdk).toEqual([]);
  });

  it('translates SDK connect_pins args to legacy shape cleanly', () => {
    expect(normalizeArgsForRegistry('connect_pins', { a: 'uno.D9', b: 'led.A', color: '#f00' })).toEqual({
      from: 'uno.D9',
      to: 'led.A',
      color: '#f00',
    });
    expect(normalizeArgsForRegistry('place_component', { partId: 'led-5mm', position: [1, 2, 3] })).toEqual({
      partId: 'led-5mm',
      position: [1, 2, 3],
    });
  });

  it('keeps place_component rotationDeg quaternion conversion identical to agent-sdk', async () => {
    const doc = freshDoc();
    const res = await TOOL_MAP['place_component'].handler(
      { doc, catalog },
      { partId: 'led-5mm', id: 'rot-led', position: [100, 50, 0], rotationDeg: [0, 0, 90] },
    );
    expect(res.ok).toBe(true);
    const [x, y, z, w] = doc.components['rot-led'].transform.rotation;
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(Math.SQRT1_2, 6);
    expect(w).toBeCloseTo(Math.SQRT1_2, 6);
  });
});

describe('validateToolArgs strictness and handler safety', () => {
  it('accepts valid arguments and rejects unknown, missing, non-finite, and prototype-pollution keys', () => {
    const placeSchema = TOOL_MAP['place_component'].parameters;
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, 0, 0] }).ok).toBe(true);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, 0, 0], rotationDeg: [0, 90, 0] }).ok).toBe(true);
    expect(validateToolArgs(placeSchema, null).ok).toBe(false);
    expect(validateToolArgs(placeSchema, []).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm' }).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: '', position: [0, 0, 0] }).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, 0] }).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, Number.NaN, 0] }).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, Number.POSITIVE_INFINITY, 0] }).ok).toBe(false);
    expect(validateToolArgs(placeSchema, { partId: 'led-5mm', position: [0, 0, 0], extra: true }).ok).toBe(false);

    const protoObj = JSON.parse('{"partId":"led-5mm","position":[0,0,0],"__proto__":{"polluted":true}}');
    expect(validateToolArgs(placeSchema, protoObj).ok).toBe(false);

    const nestedProto = JSON.parse('{"files":{"sketch.ino":"void setup(){}"},"__proto__":{"polluted":true}}');
    expect(validateToolArgs(TOOL_MAP['write_firmware'].parameters, nestedProto).ok).toBe(false);

    const deepProto = JSON.parse('{"kind":"plate","options":{"nested":{"__proto__":{"polluted":true}}}}');
    expect(validateToolArgs(TOOL_MAP['run_printability_check'].parameters, deepProto).ok).toBe(false);

    const simSchema = TOOL_MAP['run_simulation'].parameters;
    expect(validateToolArgs(simSchema, { durationMs: 5001 }).ok).toBe(false);
    expect(validateToolArgs(simSchema, { durationMs: 5 }).ok).toBe(false);
    expect(validateToolArgs(simSchema, { environment: { ldr: 1.5 } }).ok).toBe(false);
    expect(validateToolArgs(simSchema, { inputs: [{ atMs: 0, componentId: 'b1', pinId: 'S', value: 2 }] }).ok).toBe(false);
    expect(validateToolArgs(simSchema, { inputs: [{ atMs: 0, componentId: 'b1', pinId: 'S', value: 1, extra: 1 }] }).ok).toBe(false);
    expect(validateToolArgs(simSchema, { faultEvents: [{ atMs: 10, componentId: 'm1', type: 'bogus' }] }).ok).toBe(false);

    expect(validateToolArgs(TOOL_MAP['list_catalog'].parameters, { category: 'invalid' }).ok).toBe(false);
    expect(validateToolArgs(TOOL_MAP['list_catalog'].parameters, { category: 'connectivity', limit: 5 }).ok).toBe(true);
    expect(validateToolArgs(TOOL_MAP['list_catalog'].parameters, { limit: 1.5 }).ok).toBe(false);
  });

  it('guards handlers directly against unsafe ids, prototype keys, and VFS traversal', async () => {
    const doc = freshDoc();
    expect((await TOOL_MAP['place_component'].handler({ doc, catalog }, { partId: 'led-5mm', id: '__proto__', position: [0, 0, 0] })).ok).toBe(false);
    expect((await TOOL_MAP['move_component'].handler({ doc, catalog }, { componentId: 'toString', position: [0, 0, 0] })).ok).toBe(false);
    expect((await TOOL_MAP['move_component'].handler({ doc, catalog }, { componentId: Object.keys(doc.components)[0], position: [Number.NaN, 0, 0] })).ok).toBe(false);
    expect((await TOOL_MAP['remove_component'].handler({ doc, catalog }, { componentId: 'constructor' })).ok).toBe(false);
    expect((await TOOL_MAP['write_firmware'].handler({ doc, catalog }, { files: { '../evil.ino': 'x' } })).ok).toBe(false);
    expect((await TOOL_MAP['write_firmware'].handler({ doc, catalog }, { files: { 'a.ino': 'ok' }, entry: '/abs.ino' })).ok).toBe(false);
    expect((await TOOL_MAP['write_firmware'].handler({ doc, catalog }, { files: { 'a.ino': 123 } })).ok).toBe(false);
  });

  it('fixes auto_arrange_for_chassis on Z=0 and forwards cadCutouts in CAD generators', async () => {
    const doc = freshDoc();
    const res = await TOOL_MAP['auto_arrange_for_chassis'].handler({ doc, catalog }, { spacingMm: 10 });
    expect(res.ok).toBe(true);
    for (const comp of Object.values(doc.components)) {
      expect(comp.transform.position[2]).toBe(0);
    }

    const cutoutRes = await TOOL_MAP['add_cutout'].handler({ doc, catalog }, { name: 'usb', target: 'enclosure', widthMm: 12, heightMm: 6 });
    expect(cutoutRes.ok).toBe(true);
    const encRes = await TOOL_MAP['generate_enclosure'].handler({ doc, catalog }, { wallMm: 2.4 });
    expect(encRes.ok).toBe(true);
    const cadPlan = (doc as any).build?.cad ?? [];
    const encPlan = cadPlan.find((c: any) => c.kind === 'enclosure');
    expect(encPlan.options.multiPart).toBe(true);
    expect(encPlan.options.cutouts).toHaveLength(1);
    expect(encPlan.options.cutouts[0].name).toBe('usb');
  });
});
