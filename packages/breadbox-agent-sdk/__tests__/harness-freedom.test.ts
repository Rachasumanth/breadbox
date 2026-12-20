// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { arenaSpecSchema, defaultArena } from '@breadbox/digital-twin';
import { MAX_CUSTOM_PRIMITIVE_SEGMENTS } from '@breadbox/cad';
import {
  TOOL_BY_NAME,
  buildAgentSystemPrompt,
  routeSkills,
  runBreadboxAgent,
  scopedToolsForSkills,
  SKILLS,
  type AgentProjectSnapshot,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
  type ToolContext,
} from '../src/index.js';

const CORE_CAD_AND_SIM_TOOLS = [
  'build_cad_model',
  'generate_chassis',
  'generate_enclosure',
  'generate_standoffs_and_mounts',
  'mount_components_on_chassis',
  'attach_component_to_cad',
  'add_cad_cutout',
  'set_sim_environment',
  'configure_sim_arena',
  'control_simulation',
  'run_sim_rollout',
  'run_sim_test_script',
  'capture_screenshot',
  'spawn_subagent',
];

function snapshotFromTemplate(id = 'tpl-obstacle-rover'): AgentProjectSnapshot {
  const doc = getTemplate(id);
  if (!doc) throw new Error(`missing template ${id}`);
  return { doc: structuredClone(doc), simConfig: { arena: { obstacles: [] } }, rlJobs: [] };
}

class ScriptedProvider implements ModelProvider {
  readonly name = 'scripted';
  requests: ModelRequest[] = [];
  constructor(private script: Array<(req: ModelRequest) => ModelResponse | Promise<ModelResponse>>) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(structuredClone(req));
    const idx = Math.min(this.requests.length - 1, this.script.length - 1);
    return this.script[idx](req);
  }
}

function toolCallResponse(calls: Array<{ name: string; args?: Record<string, unknown> }>): ModelResponse {
  return {
    model: 'scripted',
    content: '',
    toolCalls: calls.map((c, i) => ({
      id: `tc_${i}_${Math.floor(Math.random() * 1e6)}`,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
    })),
    finishReason: 'tool_calls',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

function textResponse(content: string): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

describe('agent harness creative freedom — CAD, simulation & physical environment', () => {
  it('keeps CAD, simulation, environment and sub-agent tools available for every specialist skill', () => {
    for (const skillId of Object.keys(SKILLS)) {
      const scoped = scopedToolsForSkills([skillId]);
      for (const tool of CORE_CAD_AND_SIM_TOOLS) {
        expect(scoped.has(tool), `${skillId} should expose ${tool}`).toBe(true);
      }
    }
    const empty = scopedToolsForSkills([]);
    for (const tool of CORE_CAD_AND_SIM_TOOLS) expect(empty.has(tool)).toBe(true);
  });

  it('a wiring-only prompt still exposes CAD and physical simulation tools to the model in Co-Build', async () => {
    const prompt = 'wire the LDR pin to A0';
    expect(routeSkills(prompt)[0].id).toBe('wiring-engineer');

    const provider = new ScriptedProvider([() => textResponse('Wiring inspected.')]);
    await runBreadboxAgent({
      prompt,
      snapshot: snapshotFromTemplate(),
      catalog,
      mode: 'cobuild',
      provider,
      maxTurns: 2,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });

    const exposed = new Set(provider.requests[0].tools.map((t) => t.name));
    for (const tool of CORE_CAD_AND_SIM_TOOLS) {
      expect(exposed.has(tool), `Co-Build model should see ${tool}`).toBe(true);
    }
  });

  it('Guide mode remains strictly read-only and strips mutating CAD/simulation tools', async () => {
    const provider = new ScriptedProvider([() => textResponse('Read-only explanation.')]);
    await runBreadboxAgent({
      prompt: 'Explain the CAD design',
      snapshot: snapshotFromTemplate(),
      catalog,
      mode: 'guide',
      provider,
      maxTurns: 2,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });

    const exposed = new Set(provider.requests[0].tools.map((t) => t.name));
    for (const tool of ['build_cad_model', 'generate_chassis', 'set_sim_environment', 'control_simulation', 'place_component', 'vfs_write']) {
      expect(exposed.has(tool), `Guide mode must not expose mutating ${tool}`).toBe(false);
    }
    for (const tool of ['get_project_summary', 'get_sim_telemetry', 'run_sim_rollout', 'capture_screenshot']) {
      expect(exposed.has(tool), `Guide mode should keep read-only ${tool}`).toBe(true);
    }
  });

  it('loop guard is advisory and never skips the remaining calls in a mixed batch', async () => {
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
      () =>
        toolCallResponse([
          { name: 'inspect_part_specs', args: { partId: 'missing-part' } },
          { name: 'capture_screenshot', args: { view: 'design', angle: 'iso' } },
        ]),
      () => textResponse('Done.'),
    ]);
    const proposal = await runBreadboxAgent({
      prompt: 'Inspect a missing part',
      snapshot: snapshotFromTemplate(),
      catalog,
      mode: 'cobuild',
      provider,
      maxTurns: 6,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });

    const shot = proposal.toolCalls.find((t) => t.name === 'capture_screenshot');
    expect(shot, 'the second call in the batch must still execute').toBeTruthy();
    expect(shot?.ok).toBe(true);
    expect(proposal.toolCalls.some((t) => t.errorCode === 'ERR_LOOP_GUARD')).toBe(false);
  });

  it('system prompt explicitly grants CAD, simulation and environment freedom in Co-Build/Auto-Pilot', () => {
    const prompt = buildAgentSystemPrompt({
      manifest: 'manifest',
      catalog,
      mode: 'cobuild',
      skills: [SKILLS['wiring-engineer']],
      verifiedEmail: false,
      allowedTools: [...scopedToolsForSkills(['wiring-engineer'])],
    });
    expect(prompt).toContain('CAPABILITY FREEDOM');
    expect(prompt).toMatch(/EVERY tool listed under ALLOWED TOOL NAMES/);
    expect(prompt).toMatch(/load_skill/);
    expect(prompt).toMatch(/get_usb_status/);
    expect(prompt).toMatch(/Repeated failures are feedback/);
  });

  it('set_sim_environment normalizes wind heading and spawn angles into valid arena ranges', async () => {
    const doc = structuredClone(getTemplate('tpl-obstacle-rover')!);
    const ctx: ToolContext = {
      shadow: { doc, simConfig: {}, cadSolids: [], rlJobs: [] },
      original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
      catalog,
      mode: 'cobuild',
      plan: [],
      skills: ['wiring-engineer'],
      steerQueue: [],
    };
    const res: any = await TOOL_BY_NAME.set_sim_environment.handler(ctx, {
      light: 0.4,
      temperatureC: 22,
      wind: { speedMps: 5, dirDeg: 270, gustiness: 0.3 },
      water: { enabled: true, levelM: 0.2, rain: 0.5, flowX: 0.1, flowY: -0.2 },
      spawnPose: { x: 0.1, y: 0.2, z: 0.5, yawDeg: 270, pitchDeg: 200, rollDeg: -190 },
    });
    expect(res.ok).toBe(true);
    const data = res.data as any;
    expect(data.arenaEnvironment.wind.dirDeg).toBe(-90);
    expect(data.spawnPose.yaw).toBeCloseTo(-Math.PI / 2, 6);
    expect(data.spawnPose.pitch).toBeCloseTo((-160 * Math.PI) / 180, 6);
    expect(data.spawnPose.roll).toBeCloseTo((170 * Math.PI) / 180, 6);
    // The stored arena must still satisfy the shared digital-twin schema.
    const parsed = arenaSpecSchema.parse({ ...defaultArena(), ...(ctx.shadow.simConfig as any).arena });
    expect(parsed.environment?.wind?.dirDeg).toBe(-90);
    expect(parsed.spawn.yaw).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('set_sim_environment only sends arenaEnvironment when physical effects changed', async () => {
    const doc = structuredClone(getTemplate('tpl-obstacle-rover')!);
    const ctx: ToolContext = {
      shadow: { doc, simConfig: {}, cadSolids: [], rlJobs: [] },
      original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
      catalog,
      mode: 'cobuild',
      plan: [],
      skills: ['wiring-engineer'],
      steerQueue: [],
    };
    const res: any = await TOOL_BY_NAME.set_sim_environment.handler(ctx, { spawnPose: { x: 0.3, y: 0.1, z: 0.2, yawDeg: 90 } });
    expect(res.ok).toBe(true);
    expect(res.data.clientAction.params.arenaEnvironment).toBeUndefined();
    expect(res.data.clientAction.params.spawnPose.x).toBe(0.3);
  });

  it('run_sim_rollout forwards the staged arena environment to the headless simulator', async () => {
    const doc = structuredClone(getTemplate('tpl-obstacle-rover')!);
    const ctx: ToolContext = {
      shadow: {
        doc,
        simConfig: {
          arena: {
            environment: {
              light: 0.35,
              temperatureC: 31,
              wind: { speedMps: 7, dirDeg: 90, gustiness: 0.4 },
              water: { enabled: true, levelM: 0.25, rain: 0.6, flowX: 0.2, flowY: 0 },
            },
          },
        },
        cadSolids: [],
        rlJobs: [],
      },
      original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
      catalog,
      mode: 'cobuild',
      plan: [],
      skills: ['sim-debugger'],
      steerQueue: [],
    };
    const spy = vi.spyOn(TOOL_MAP['run_simulation'], 'handler').mockResolvedValue({ ok: true, data: { serial: 'OK' } } as any);
    try {
      const res: any = await TOOL_BY_NAME.run_sim_rollout.handler(ctx, {
        durationMs: 500,
        inputs: [{ atMs: 10, componentId: 'btn', pinId: 'OUT', value: 1 }],
      });
      expect(res.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const args = spy.mock.calls[0][1] as any;
      expect(args.arenaEnvironment.light).toBe(0.35);
      expect(args.arenaEnvironment.wind.speedMps).toBe(7);
      expect(args.arenaEnvironment.water.levelM).toBe(0.25);
    } finally {
      spy.mockRestore();
    }
  });

  it('CAD tool schemas accept the engine-supported options and align primitive limits', () => {
    expect(TOOL_BY_NAME.generate_chassis.schema.safeParse({ holeDiameterMm: 3.4 }).success).toBe(true);
    expect(TOOL_BY_NAME.generate_enclosure.schema.safeParse({ filletMm: 4 }).success).toBe(true);
    expect((TOOL_BY_NAME.generate_chassis.parameters as any).properties.holeDiameterMm).toBeTruthy();
    expect((TOOL_BY_NAME.generate_enclosure.parameters as any).properties.filletMm).toBeTruthy();

    const primitive = (segments: number) => ({ primitives: [{ type: 'cylinder', size: [10, 20], segments }] });
    expect(TOOL_BY_NAME.build_cad_model.schema.safeParse(primitive(MAX_CUSTOM_PRIMITIVE_SEGMENTS)).success).toBe(true);
    expect(TOOL_BY_NAME.build_cad_model.schema.safeParse(primitive(MAX_CUSTOM_PRIMITIVE_SEGMENTS + 1)).success).toBe(false);
    const jsonSegments = (TOOL_BY_NAME.build_cad_model.parameters as any).properties.primitives.items.properties.segments;
    expect(jsonSegments.maximum).toBe(MAX_CUSTOM_PRIMITIVE_SEGMENTS);
  });
});
