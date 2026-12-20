// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { defaultEnvironment, obstacleQuat, arenaSpecSchema } from '@breadbox/digital-twin';
import {
  AGENT_TOOLS,
  TOOL_BY_NAME,
  buildProjectManifest,
  runBreadboxAgent,
  routeSkills,
  type ModelProvider,
  type ToolContext,
} from '../src/index.js';
import {
  registerDynamicSkill,
  unregisterDynamicSkill,
  parseSkillMarkdown,
} from '../src/skillRegistry.js';

function baseDoc() {
  const doc = structuredClone(getTemplate('tpl-plant-waterer')!);
  doc.id = 'p-v2';
  doc.meta.name = 'V2 Test Bot';
  return doc;
}

function makeCtx(doc = baseDoc()): ToolContext {
  return {
    shadow: { doc, simConfig: {}, cadSolids: [], rlJobs: [] },
    original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
    catalog,
    mode: 'autopilot',
    plan: [],
    skills: ['hardware-architect'],
    steerQueue: [],
  };
}

describe('V2 capabilities across all 7 focus areas', () => {
  it('buildProjectManifest includes component rotationDeg and exact world AABB bounds', () => {
    const doc = baseDoc();
    const boardId = Object.keys(doc.components).find((id) => doc.components[id].partId === 'arduino-uno-r3')!;
    // Rotate 90° around Z so X/Y swap in world space
    doc.components[boardId].transform.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const manifest = buildProjectManifest({ doc }, catalog);
    expect(manifest).toContain('rot rx,ry,rz deg');
    expect(manifest).toContain('0,0,90');
    expect(manifest).toContain('x[');
    expect(manifest).toContain('y[');
    expect(manifest).toContain('z[');
  });

  it('attach_component_to_cad mounts components radially on 3D CAD arms and stacks on top of decks', async () => {
    const ctx = makeCtx();
    ctx.shadow.doc.components['m1'] = {
      partId: 'tt-gear-motor',
      label: 'Motor 1',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    };
    const r1 = await TOOL_BY_NAME.attach_component_to_cad.handler(ctx, {
      componentId: 'm1',
      radiusMm: 100,
      angleDeg: 45,
      supportZMm: 12,
      faceOutward: true,
    });
    expect(r1.ok).toBe(true);
    const pos = ctx.shadow.doc.components['m1'].transform.position;
    expect(pos[0]).toBeCloseTo(70.71, 1);
    expect(pos[1]).toBeCloseTo(70.71, 1);
    expect(pos[2]).toBe(12);
    expect((r1.data as any).rotationDeg[2]).toBeCloseTo(45, 0);
    expect((r1.data as any).bounds.min[2]).toBeCloseTo(12, 1);

    // Stack another part on top of Uno
    const boardId = Object.keys(ctx.shadow.doc.components).find((id) => ctx.shadow.doc.components[id].partId === 'arduino-uno-r3')!;
    ctx.shadow.doc.components['imu'] = {
      partId: 'mpu6050-imu',
      label: 'IMU',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    };
    const r2 = await TOOL_BY_NAME.attach_component_to_cad.handler(ctx, {
      componentId: 'imu',
      anchorComponentId: boardId,
      stackOnTop: true,
      offsetMm: [0, 0, 2],
    });
    expect(r2.ok).toBe(true);
    const imuZ = ctx.shadow.doc.components['imu'].transform.position[2];
    expect(imuZ).toBeGreaterThan(10);
  });

  it('place_component spreads newly placed parts in 2D WIRE space instead of stacking at (0,0)', async () => {
    const ctx = makeCtx();
    await TOOL_BY_NAME.place_component.handler(ctx, { partId: 'mpu6050-imu', id: 'imu1' });
    await TOOL_BY_NAME.place_component.handler(ctx, { partId: 'hc-sr04', id: 'ultra1' });
    const l1 = ctx.shadow.doc.components['imu1']?.layout2D;
    const l2 = ctx.shadow.doc.components['ultra1']?.layout2D;
    expect(l1).toBeTruthy();
    expect(l2).toBeTruthy();
    expect(l1!.x !== l2!.x || l1!.y !== l2!.y).toBe(true);
  });

  it('run_external_tool checks host toolchains and runs isolated python_calc scripts for an opted-in verified user', async () => {
    const previous = process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
    process.env.AGENT_ALLOW_EXTERNAL_TOOLS = 'true';
    const ctx = makeCtx();
    ctx.user = { id: 'verified-user', email: 'verified@example.com', verifiedEmail: true };
    try {
      const tc = await TOOL_BY_NAME.run_external_tool.handler(ctx, { tool: 'check_toolchains' });
      expect(tc.ok).toBe(true);
      expect((tc.data as any).toolchains.node).toBeTruthy();
      expect((tc.data as any).toolchains.python3).toBeTruthy();

      const py = await TOOL_BY_NAME.run_external_tool.handler(ctx, {
        tool: 'python_calc',
        code: 'thrust = 4 * 0.45\nweight = 0.8\nprint(f"TWR={thrust/weight:.2f}")',
      });
      expect(py.ok).toBe(true);
      expect((py.data as any).stdout).toBe('TWR=2.25');
    } finally {
      if (previous === undefined) delete process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
      else process.env.AGENT_ALLOW_EXTERNAL_TOOLS = previous;
    }
  });

  it('routes dynamic user-installed skills and honors pinnedSkills in AgentRunner', async () => {
    const customMd = `---
id: test-underwater-rov
name: Underwater ROV Rules
description: Waterproofing and buoyancy rules for underwater vehicles.
triggers: [submarine, underwater rov]
tools: [get_project_summary, build_cad_model, run_verifiers]
verificationContract: [mechanical, cad]
---
Always verify buoyancy margin and O-ring sealing grooves.`;
    const skill = parseSkillMarkdown(customMd);
    registerDynamicSkill(skill);
    try {
      const matched = routeSkills('build an underwater rov');
      expect(matched.some((s) => String(s.id) === 'test-underwater-rov')).toBe(true);

      let sawPinnedPrompt = false;
      const provider: ModelProvider = {
        name: 'stub',
        async complete(req) {
          const sys = req.messages[0]?.content ?? '';
          if (sys.includes('[USER-PINNED — MUST FOLLOW]') && sys.includes('O-ring sealing grooves')) {
            sawPinnedPrompt = true;
          }
          return {
            model: 'stub',
            content: 'Followed pinned skill.',
            toolCalls: [],
            finishReason: 'stop',
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
          };
        },
      };
      const proposal = await runBreadboxAgent({
        prompt: 'help me with this project',
        snapshot: { doc: baseDoc() },
        catalog,
        mode: 'guide',
        provider,
        pinnedSkills: ['test-underwater-rov'],
      });
      expect(sawPinnedPrompt).toBe(true);
      expect(proposal.skills).toContain('test-underwater-rov');
    } finally {
      unregisterDynamicSkill('test-underwater-rov');
    }
  });

  it('capture_screenshot uses live mid-run RPC and feeds image directly to next turn', async () => {
    let callCount = 0;
    let secondTurnHadImage = false;
    const fakeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const captureScreenshot = vi.fn(async () => ({ ok: true, dataUrl: fakeJpeg, view: 'design' }));
    const provider: ModelProvider = {
      name: 'stub-vision',
      async complete(req) {
        callCount++;
        if (callCount === 1) {
          return {
            model: 'stub-vision',
            content: '',
            toolCalls: [
              {
                id: 'tc_shot',
                type: 'function',
                function: { name: 'capture_screenshot', arguments: JSON.stringify({ view: 'design', angle: 'iso', note: 'check fit' }) },
              },
            ],
            finishReason: 'tool_calls',
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
          };
        }
        secondTurnHadImage = req.messages.some((m) => m.attachments?.some((a) => a.kind === 'image' && a.dataUrl === fakeJpeg));
        return {
          model: 'stub-vision',
          content: 'Inspected screenshot visually.',
          toolCalls: [],
          finishReason: 'stop',
          usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
        };
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'check design visually',
      snapshot: { doc: baseDoc() },
      catalog,
      mode: 'guide',
      provider,
      captureScreenshot,
    });
    expect(captureScreenshot).toHaveBeenCalledTimes(1);
    expect(secondTurnHadImage).toBe(true);
    expect(proposal.summary).toContain('Inspected screenshot');
  });

  it('set_sim_environment persists light, wind, water, temperature and 3D spawnPose', async () => {
    const ctx = makeCtx();
    const res = await TOOL_BY_NAME.set_sim_environment.handler(ctx, {
      light: 0.25,
      temperatureC: 18,
      wind: { speedMps: 6.5, dirDeg: 90, gustiness: 0.4 },
      water: { enabled: true, levelM: 0.2, rain: 0.7, flowX: 0.3, flowY: 0 },
      spawnPose: { x: 0.2, y: -0.1, z: 1.2, yawDeg: 45, pitchDeg: 10, rollDeg: -5 },
    });
    expect(res.ok).toBe(true);
    const data = res.data as any;
    expect(data.arenaEnvironment.light).toBe(0.25);
    expect(data.arenaEnvironment.wind.speedMps).toBe(6.5);
    expect(data.arenaEnvironment.water.rain).toBe(0.7);
    expect(data.spawnPose.z).toBe(1.2);
    expect(data.clientAction.params.arenaEnvironment.light).toBe(0.25);
    expect(data.clientAction.params.spawnPose.z).toBe(1.2);
  });

  it('digital-twin schema accepts 3D spawn pose, obstacle roll, and light/water/wind environment', () => {
    const env = defaultEnvironment();
    const parsed = arenaSpecSchema.parse({
      version: '0.1',
      gravity: [0, 0, -9.81],
      ground: { friction: 0.7, reflectance: 0.8, color: '#eee' },
      spawn: { x: 0, y: 0, z: 1.5, yaw: 0.2, pitch: -0.1, roll: 0.05 },
      obstacles: [{ id: 'gate', kind: 'box', position: [1, 0, 1.2], size: [0.1, 0.8, 0.1], yaw: 0, tilt: 0.1, roll: 0.2 }],
      patches: [],
      environment: { ...env, light: 0.3, wind: { speedMps: 5, dirDeg: 180, gustiness: 0.3 } },
    });
    expect(parsed.spawn.z).toBe(1.5);
    expect(parsed.environment?.wind?.speedMps).toBe(5);
    const q = obstacleQuat({ yaw: 0, tilt: 0, roll: Math.PI / 2 });
    expect(q[1]).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('run_sim_test_script executes firmware with environment overrides and evaluates assertions', async () => {
    const ctx = makeCtx();
    const soilId = Object.keys(ctx.shadow.doc.components).find((id) => /soil/i.test(ctx.shadow.doc.components[id].partId))!;
    const dryRun = await TOOL_BY_NAME.run_sim_test_script.handler(ctx, {
      name: 'Dry soil triggers pump',
      durationMs: 1200,
      environment: { [soilId]: 0.1 },
      savePath: 'tests/sim_test.json',
      assertions: [
        { check: 'no_brownout', description: 'No brownout on dry start' },
        { check: 'serial_contains', expected: 'PUMP', description: 'Serial reports pump state' },
      ],
    });
    expect(dryRun.ok).toBe(true);
    expect((dryRun.data as any).passedCount).toBe(2);
    expect(ctx.shadow.doc.firmware.files['tests/sim_test.json']).toBeTruthy();

    // Verify a failing assertion honestly fails
    const badRun = await TOOL_BY_NAME.run_sim_test_script.handler(ctx, {
      name: 'Impossible assertion',
      durationMs: 600,
      environment: { [soilId]: 0.1 },
      assertions: [{ check: 'serial_contains', expected: 'THIS_STRING_DOES_NOT_EXIST_999' }],
    });
    expect(badRun.ok).toBe(false);
    expect((badRun.data as any).failedCount).toBe(1);
  }, 15_000);

  it('AGENT_TOOLS registry contains all new focus-area tools', () => {
    const names = new Set(AGENT_TOOLS.map((t) => t.name));
    expect(names.has('attach_component_to_cad')).toBe(true);
    expect(names.has('run_external_tool')).toBe(true);
    expect(names.has('run_sim_test_script')).toBe(true);
  });
});
