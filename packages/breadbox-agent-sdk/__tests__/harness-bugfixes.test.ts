// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  TOOL_BY_NAME,
  diffSnapshots,
  routeSkills,
  type AgentMode,
  type AgentProjectSnapshot,
  type ToolContext,
} from '../src/index.js';
import {
  applyArenaEnvironmentDefaults,
  eulerDegAxes,
  eulerDegToQuaternion,
  extractCadSolids,
  verifyCadPrintability,
  verifyMechanical,
} from '../src/verifiers.js';

function makeBlankDoc(name = 'harness-bugfix-test') {
  const doc = structuredClone(getTemplate('tpl-plant-waterer')!);
  doc.id = name;
  doc.meta.name = name;
  doc.components = {};
  doc.nets = {};
  doc.wires = {};
  (doc as any).build = {};
  return doc;
}

function makeUnoDoc(pos: [number, number, number] = [0, 0, 0]) {
  const doc = makeBlankDoc('uno-doc');
  doc.components['uno-1'] = {
    partId: 'arduino-uno-r3',
    label: 'Uno',
    transform: { position: pos, rotation: [0, 0, 0, 1] },
  };
  return doc;
}

function makeCtx(doc = makeBlankDoc(), mode: AgentMode = 'autopilot', extra?: Partial<ToolContext>): ToolContext {
  const shadow: AgentProjectSnapshot = { doc, simConfig: {}, cadSolids: [], rlJobs: [] };
  return {
    shadow,
    original: structuredClone(shadow),
    catalog,
    mode,
    plan: [],
    skills: ['cad-engineer'],
    steerQueue: [],
    ...extra,
  };
}

function makeValidBoxStlPlaceholder(): string {
  // 2-triangle open sheet (invalid STL) for testing stale-cache masking
  const buf = Buffer.alloc(84 + 2 * 50);
  buf.writeUInt32LE(2, 80);
  return buf.toString('base64');
}

describe('Harness bugfixes regression suite', () => {
  it('#1: mechanical-cad skill routes CAD prompts with build_cad_model, attach_component_to_cad, and mount_components_on_chassis', () => {
    for (const prompt of [
      'create CAD',
      'create a CAD model',
      'build a custom CAD housing',
      'make a CAD lid for my box',
      'design a robot CAD',
    ]) {
      const matched = routeSkills(prompt);
      const allowedTools = new Set(matched.flatMap((s) => s.tools));
      expect(allowedTools.has('build_cad_model'), `prompt="${prompt}"`).toBe(true);
      expect(allowedTools.has('attach_component_to_cad'), `prompt="${prompt}"`).toBe(true);
      expect(allowedTools.has('mount_components_on_chassis'), `prompt="${prompt}"`).toBe(true);
    }
  });

  it('#2: generate_enclosure and standoffs set multiPart: true and pass verifyCadPrintability; unplaced brackets do not collide at origin', async () => {
    // Enclosure
    const encCtx = makeCtx(makeUnoDoc([0, 0, 2.4]));
    const encRes = await TOOL_BY_NAME.generate_enclosure.handler(encCtx, {});
    expect(encRes.ok).toBe(true);
    const encPlan = ((encCtx.shadow.doc as any).build?.cad ?? []).find((c: any) => c.kind === 'enclosure');
    expect(encPlan?.options?.multiPart).toBe(true);
    const encVer = verifyCadPrintability(encCtx.shadow, catalog);
    expect(encVer.pass, encVer.errors.join('\n')).toBe(true);

    // Standoffs
    const stCtx = makeCtx(makeUnoDoc([0, 0, 0]));
    const stRes = await TOOL_BY_NAME.generate_standoffs_and_mounts.handler(stCtx, {
      kind: 'standoffs',
      targetComponentId: 'uno-1',
    });
    expect(stRes.ok).toBe(true);
    const stPlan = ((stCtx.shadow.doc as any).build?.cad ?? []).find((c: any) => c.kind === 'standoffs');
    expect(stPlan?.options?.multiPart).toBe(true);
    const stVer = verifyCadPrintability(stCtx.shadow, catalog);
    expect(stVer.pass, stVer.errors.join('\n')).toBe(true);
    const stMech = verifyMechanical(stCtx.shadow, catalog);
    expect(stMech.pass, stMech.errors.join('\n')).toBe(true);

    // Standalone unplaced brackets + standoffs must not fabricate origin-centered collision boxes
    for (const kind of ['bracket-motor', 'bracket-servo', 'bracket-ultrasonic', 'standoffs'] as const) {
      const bDoc = makeUnoDoc([0, 0, 0]);
      (bDoc as any).build.cad = [{ kind, options: {} }];
      const snap: AgentProjectSnapshot = {
        doc: bDoc,
        cadSolids: [{ kind, options: {}, dfm: { bboxMm: [60, 30, 25], watertight: true } }],
      };
      const mech = verifyMechanical(snap, catalog);
      expect(mech.errors.filter((e) => e.includes('CAD collision')), `kind=${kind}`).toEqual([]);
    }
  });

  it('#3: build_cad_model preserves name, multiPart, and waiveThinWall and validates positive exact size tuples', async () => {
    const tool = TOOL_BY_NAME.build_cad_model;
    const params = tool.parameters as any;
    expect(params.properties.multiPart?.type).toBe('boolean');
    expect(params.properties.waiveThinWall?.type).toBe('boolean');
    expect(params.properties.primitives?.items?.properties?.name?.type).toBe('string');
    expect(tool.description).toContain('box=[w,d,h]');
    expect(tool.description).toContain('rotationDeg');

    // Reject non-positive & wrong-length tuples
    expect(tool.schema.safeParse({ primitives: [{ type: 'box', size: [10, 0, 5] }] }).success).toBe(false);
    expect(tool.schema.safeParse({ primitives: [{ type: 'box', size: [10, 5] }] }).success).toBe(false);
    expect(tool.schema.safeParse({ primitives: [{ type: 'cylinder', size: [5, 10, 2] }] }).success).toBe(false);
    expect(tool.schema.safeParse({ primitives: [{ type: 'sphere', size: [5, 5] }] }).success).toBe(false);
    expect(tool.schema.safeParse({ primitives: [{ type: 'torus', size: [10] }] }).success).toBe(false);

    const parsed = tool.schema.parse({
      name: 'twin_pods',
      multiPart: true,
      waiveThinWall: true,
      primitives: [
        { name: 'left_pod', type: 'box', size: [20, 20, 1.2], position: [-20, 0, 0.6], operation: 'add' },
        { name: 'right_pod', type: 'box', size: [20, 20, 1.2], position: [20, 0, 0.6], operation: 'add' },
      ],
    });
    const ctx = makeCtx(makeBlankDoc());
    const res = await tool.handler(ctx, parsed);
    expect(res.ok, res.error).toBe(true);
    const saved = ((ctx.shadow.doc as any).build.cad ?? [])[0];
    expect(saved.options.multiPart).toBe(true);
    expect(saved.options.waiveThinWall).toBe(true);
    expect(saved.options.custom.multiPart).toBe(true);
    expect(saved.options.custom.waiveThinWall).toBe(true);
    expect(saved.options.custom.primitives[0].name).toBe('left_pod');
    expect(saved.options.custom.primitives[1].name).toBe('right_pod');

    const cadCheck = verifyCadPrintability(ctx.shadow, catalog);
    expect(cadCheck.pass, cadCheck.errors.join('\n')).toBe(true);
  });

  it('#4: plate Z bounds are canonical [0, t] in both verifyMechanical and get_diagnostics via shared extractCadSolids', async () => {
    const doc = makeUnoDoc([0, 0, 0]); // sitting inside [0, 3] plate!
    (doc as any).build.cad = [{ kind: 'plate', options: { thicknessMm: 3, marginMm: 8 } }];
    const ctx = makeCtx(doc);
    const solids = extractCadSolids(ctx.shadow, []);
    expect(solids[0].solids[0].min[2]).toBe(0);
    expect(solids[0].solids[0].max[2]).toBe(3);

    const mech = verifyMechanical(ctx.shadow, catalog);
    expect(mech.pass).toBe(false);
    expect(mech.errors.join('\n')).toContain('plate:deck');

    const diag = await TOOL_BY_NAME.get_diagnostics.handler(ctx, {});
    expect(diag.ok).toBe(true);
    expect((diag.data as any).cadCollisions.length).toBeGreaterThan(0);
    expect((diag.data as any).cadCollisions[0].solidName).toBe('plate:deck');
  });

  it('#5: run_sim_test_script guards savePath in guide mode, rejects unsafe paths, and emits live shadow', async () => {
    const emit = vi.fn();
    const guideCtx = makeCtx(makeBlankDoc(), 'guide', { emit });
    const blocked = await TOOL_BY_NAME.run_sim_test_script.handler(guideCtx, {
      name: 'Blocked Save',
      assertions: [{ check: 'no_brownout' }],
      savePath: 'tests/hack.json',
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('ERR_GUIDE_READONLY');
    expect(guideCtx.shadow.doc.firmware.files['tests/hack.json']).toBeUndefined();

    const writeCtx = makeCtx(makeBlankDoc(), 'autopilot', { emit });
    for (const badPath of ['/etc/passwd', '..\\evil.json', 'tests/../evil.json', 'tests/bad\0.json']) {
      const r = await TOOL_BY_NAME.run_sim_test_script.handler(writeCtx, {
        name: 'Bad Path',
        assertions: [{ check: 'no_brownout' }],
        savePath: badPath,
      });
      expect(r.ok, `badPath=${badPath}`).toBe(false);
      expect(r.errorCode, `badPath=${badPath}`).toBe('ERR_INVALID_ARGS');
    }
  });

  it('#6 & #12: vfs_write rejects unsafe paths; library_install rejects leading dashes; python_calc blocks guide mode and strips secret env vars', async () => {
    const ctx = makeCtx(makeBlankDoc(), 'autopilot');
    for (const bad of ['/etc/passwd', 'a\\b.ino', 'src/../secret.h', 'src//main.cpp', 'ok\0.ino']) {
      const r = await TOOL_BY_NAME.vfs_write.handler(ctx, { path: bad, content: '// x' });
      expect(r.ok, `vfs_write path=${bad}`).toBe(false);
      expect(r.errorCode).toBe('ERR_INVALID_ARGS');
    }

    for (const badLib of ['--help', '-v', '--config-file=/tmp/x']) {
      const r = await TOOL_BY_NAME.library_install.handler(ctx, { library: badLib });
      expect(r.ok, `lib=${badLib}`).toBe(false);
      expect(r.errorCode).toBe('ERR_INVALID_ARGS');
    }

    const previousExternal = process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
    const prevSecret = process.env.TEST_HARNESS_SECRET_KEY;
    process.env.AGENT_ALLOW_EXTERNAL_TOOLS = 'true';
    process.env.TEST_HARNESS_SECRET_KEY = 'super-secret-value';
    ctx.user = { id: 'verified-user', email: 'verified@example.com', verifiedEmail: true };
    const guideCtx = makeCtx(makeBlankDoc(), 'guide', { user: ctx.user });
    try {
      const guidePy = await TOOL_BY_NAME.run_external_tool.handler(guideCtx, {
        tool: 'python_calc',
        code: 'print(1+1)',
      });
      expect(guidePy.ok).toBe(false);
      expect(guidePy.errorCode).toBe('ERR_GUIDE_READONLY');

      const pyRes = await TOOL_BY_NAME.run_external_tool.handler(ctx, {
        tool: 'python_calc',
        code: 'import os; print("SECRET=" + str(os.environ.get("TEST_HARNESS_SECRET_KEY")))',
      });
      expect(pyRes.ok).toBe(true);
      expect((pyRes.data as any).stdout).toBe('SECRET=None');
    } finally {
      if (previousExternal === undefined) delete process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
      else process.env.AGENT_ALLOW_EXTERNAL_TOOLS = previousExternal;
      if (prevSecret === undefined) delete process.env.TEST_HARNESS_SECRET_KEY;
      else process.env.TEST_HARNESS_SECRET_KEY = prevSecret;
    }
  });

  it('#7: diffSnapshots detects CAD and sim changes even when cadSolids is [] and simConfig is {}', () => {
    const before: AgentProjectSnapshot = { doc: makeBlankDoc('diff-test'), cadSolids: [], simConfig: {} };
    const after: AgentProjectSnapshot = { doc: makeBlankDoc('diff-test'), cadSolids: [], simConfig: {} };
    (after.doc as any).build = {
      cad: [{ kind: 'custom', options: { name: 'box', custom: { primitives: [{ type: 'box', size: [20, 20, 10] }] } } }],
    };
    (after.doc as any).simulation = { timeScale: 2 };
    const diff = diffSnapshots(before, after);
    expect(diff.design.cadChanged).toBe(true);
    expect(diff.sim.changed).toBe(true);
    expect(diff.hasChanges).toBe(true);
  });

  it('#11: verifyCadPrintability fails immediately on res.ok === false despite stale cache, and returns pass:true on blank doc', () => {
    const blank = makeBlankDoc('empty');
    const blankRes = verifyCadPrintability({ doc: blank }, catalog);
    expect(blankRes.pass).toBe(true);
    expect(blankRes.summary).toMatch(/No CAD models defined yet/i);

    const brokenDoc = makeBlankDoc('broken-custom');
    (brokenDoc as any).build.cad = [
      {
        kind: 'custom',
        options: {
          name: 'bad_bool',
          custom: {
            name: 'bad_bool',
            primitives: [{ name: 'only_cut', type: 'box', size: [20, 20, 10], operation: 'subtract' }],
          },
        },
      },
    ];
    const staleSnap: AgentProjectSnapshot = {
      doc: brokenDoc,
      cadSolids: [
        {
          kind: 'custom',
          name: 'bad_bool',
          options: { name: 'bad_bool' },
          stlBase64: makeValidBoxStlPlaceholder(),
          dfm: { watertight: true, bodies: 1, volumeMm3: 4000, minWallMm: 4, bboxMm: [20, 20, 10] },
        },
      ],
    };
    const res = verifyCadPrintability(staleSnap, catalog);
    expect(res.pass).toBe(false);
    expect(res.errors.join('\n')).toMatch(/first primitive|subtract|add|failed/i);
  });

  it('#14: attach_component_to_cad returns ERR_SOLID_NOT_FOUND for unknown solidName instead of falling back', async () => {
    const doc = makeUnoDoc([0, 0, 10]);
    (doc as any).build.cad = [
      {
        kind: 'custom',
        options: {
          name: 'base',
          custom: {
            name: 'base',
            primitives: [{ name: 'slab', type: 'box', size: [120, 80, 6], position: [0, 0, 3], operation: 'add' }],
          },
        },
      },
    ];
    const ctx = makeCtx(doc);
    const res = await TOOL_BY_NAME.attach_component_to_cad.handler(ctx, {
      componentId: 'uno-1',
      solidName: 'nonexistent_solid',
      mountFace: 'top',
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('ERR_SOLID_NOT_FOUND');

    // autoResolveOverlap iteratively avoids pushing a part into a neighboring wall
    const twoWallDoc = makeBlankDoc('two-walls');
    twoWallDoc.components['led-1'] = {
      partId: 'led-5mm-red',
      label: 'LED',
      transform: { position: [0, 0, 2], rotation: [0, 0, 0, 1] },
    };
    (twoWallDoc as any).build.cad = [
      {
        kind: 'custom',
        options: {
          name: 'corridor',
          custom: {
            name: 'corridor',
            primitives: [
              { name: 'wall_a', type: 'box', size: [10, 40, 20], position: [4, 0, 10], operation: 'add' },
              { name: 'wall_b', type: 'box', size: [10, 40, 20], position: [15, 0, 10], operation: 'add' },
            ],
          },
        },
      },
    ];
    const resolveCtx = makeCtx(twoWallDoc);
    const resolved = await TOOL_BY_NAME.attach_component_to_cad.handler(resolveCtx, {
      componentId: 'led-1',
      position: [1, 0, 2],
      autoResolveOverlap: true,
    });
    expect(resolved.ok).toBe(true);
    expect((resolved.data as any).autoResolved).toBe(true);
    expect((resolved.data as any).cadCheck.clipsInto).toEqual([]);
  });

  it('#15: eulerDegToQuaternion matches eulerDegAxes (extrinsic global XYZ = Rz * Ry * Rx)', () => {
    for (const deg of [
      [90, 90, 0],
      [30, 45, 60],
      [0, 90, 45],
    ]) {
      const q = eulerDegToQuaternion(deg);
      const [x, y, z, w] = q;
      const len = Math.hypot(x, y, z, w);
      expect(len).toBeCloseTo(1, 6);
      const qCol0 = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
      const qCol1 = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
      const qCol2 = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
      const [c0, c1, c2] = eulerDegAxes(deg);
      for (let i = 0; i < 3; i++) {
        expect(qCol0[i]).toBeCloseTo(c0[i], 6);
        expect(qCol1[i]).toBeCloseTo(c1[i], 6);
        expect(qCol2[i]).toBeCloseTo(c2[i], 6);
      }
    }
  });

  it('#16: get_diagnostics isolates thin-wall warnings per CAD model (no cross-model leak)', async () => {
    const doc = makeBlankDoc('two-models');
    (doc as any).build.cad = [
      {
        kind: 'custom',
        options: {
          name: 'thin',
          custom: { name: 'thin', primitives: [{ name: 'sheet', type: 'box', size: [40, 40, 1.0], position: [0, 0, 0.5] }] },
        },
      },
      {
        kind: 'custom',
        options: {
          name: 'thick',
          custom: { name: 'thick', primitives: [{ name: 'block', type: 'box', size: [40, 40, 10], position: [80, 0, 5] }] },
        },
      },
    ];
    const ctx = makeCtx(doc);
    ctx.shadow.cadSolids = [
      { kind: 'custom', name: 'thin', options: { name: 'thin' }, dfm: { watertight: true, bodies: 1, minWallMm: 1.0, bboxMm: [40, 40, 1] } },
      { kind: 'custom', name: 'thick', options: { name: 'thick' }, dfm: { watertight: true, bodies: 1, minWallMm: 10, bboxMm: [40, 40, 10] } },
    ];
    const diag = await TOOL_BY_NAME.get_diagnostics.handler(ctx, {});
    expect(diag.ok).toBe(true);
    const reports = (diag.data as any).cadDfm as Array<any>;
    const thick = reports.find((r) => r.name === 'thick');
    const thin = reports.find((r) => r.name === 'thin');
    expect(thin.warnings.join(' ') + thin.errors.join(' ')).toMatch(/1/);
    expect(thick.warnings.join(' ') + thick.fixHints.join(' ')).not.toContain('thin');
  });

  it('#21: ask_user_clarification JSON schema aligns with Zod (options + {label, description})', () => {
    const tool = TOOL_BY_NAME.ask_user_clarification;
    const params = tool.parameters as any;
    expect(params.properties.options).toBeDefined();
    expect(params.properties.choices.items.anyOf.length).toBe(2);
    expect(params.properties.options.items.anyOf.length).toBe(2);
    const parsed = tool.schema.safeParse({
      options: [{ label: 'Compact', description: 'Smaller enclosure' }, 'Rugged'],
    });
    expect(parsed.success).toBe(true);
  });

  it('#25: applyArenaEnvironmentDefaults applies doc.build.arena.environment values consistently', () => {
    const doc = makeBlankDoc('env-test');
    doc.components['ldr-1'] = { partId: 'ldr', label: 'Light Sensor', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } };
    doc.components['us-1'] = { partId: 'hc-sr04', label: 'Sonar', transform: { position: [20, 0, 0], rotation: [0, 0, 0, 1] } };
    const sim = {
      setSensorPhysical: vi.fn(() => true),
      setDistanceCm: vi.fn(() => true),
      setAnalogInput: vi.fn(() => true),
      setEnvironmentValue: vi.fn(() => true),
    };
    applyArenaEnvironmentDefaults(doc, catalog, sim as any, {
      light: 0.4,
      distanceM: 1.5,
      water: { enabled: true, rain: 0.7, levelM: 0.2 },
    });
    expect(sim.setEnvironmentValue).toHaveBeenCalledWith('ldr-1', expect.closeTo(0.4, 5));
    expect(sim.setDistanceCm).toHaveBeenCalledWith('us-1', 150);
  });
});
