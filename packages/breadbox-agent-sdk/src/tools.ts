// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { generateCad } from '@breadbox/cad';
import { compileFirmware } from '@breadbox/sim';
import type { AgentTool, ToolContext } from './types.js';
import { runVerifiers } from './verifiers.js';
import { diffSnapshots } from './ShadowWorkspace.js';

const ok = (data?: unknown, summary?: string) => ({ ok: true, data, summary });
const fail = (error: string, errorCode: string) => ({ ok: false, error, errorCode });

function guardMode(ctx: ToolContext, mutates: boolean) {
  if (mutates && ctx.mode === 'guide') return fail('Guide mode is strictly read-only. Switch to Co-Build or Auto-Pilot to make changes.', 'ERR_GUIDE_READONLY');
  return null;
}

function applyToolRegistry(name: string, ctx: ToolContext, args: any) {
  const tool = TOOL_MAP[name];
  if (!tool) return fail(`Unknown tool ${name}`, 'ERR_UNKNOWN_TOOL');
  return Promise.resolve(tool.handler({ doc: ctx.shadow.doc, catalog: ctx.catalog }, args)).then((r) => ({
    ok: r.ok,
    data: r.data,
    error: r.error,
    errorCode: r.ok ? undefined : 'ERR_TOOL_FAILED',
    summary: r.ok ? `${name} ok` : r.error,
  }));
}

function genPinsHeaderFor(doc: any, catalog: any, boardId: string): string {
  const boardComp = doc.components[boardId];
  const boardPart = boardComp ? catalog.get(boardComp.partId) : undefined;
  const boardPinIds = new Set<string>(boardPart?.electrical.pins.map((p: any) => p.id) ?? []);
  const lines = ['// Auto-generated from the WIRE netlist by Breadbox Agent SDK', '#pragma once', '', '#ifndef PIN_LED_BUILTIN', '#define PIN_LED_BUILTIN LED_BUILTIN', '#endif', ''];
  const defines: string[] = [];
  for (const net of Object.values<any>(doc.nets)) {
    const bc = net.connections.find((c: any) => c.componentId === boardId && boardPinIds.has(c.pinId));
    if (!bc) continue;
    const m = bc.pinId.match(/^D(\d+)$/) ?? bc.pinId.match(/^GPIO(\d+)$/) ?? bc.pinId.match(/^GP(\d+)$/);
    if (!m) continue;
    for (const c of net.connections) {
      if (c.componentId === boardId) continue;
      const part = catalog.get(doc.components[c.componentId]?.partId);
      if (!part) continue;
      const short = part.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/_(MODULE|SENSOR|SERVO|DRIVER)$/, '').slice(0, 18);
      defines.push(`#define PIN_${short}_${c.pinId.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()} ${m[1]}  // ${c.componentId}.${c.pinId} → ${bc.pinId} (${net.id})`);
    }
  }
  defines.sort();
  lines.push(...(defines.length ? defines : ['// No wired signal pins yet']), '');
  return lines.join('\n');
}

export const AGENT_TOOLS: AgentTool[] = [
  {
    name: 'get_project_summary',
    description: 'Read a compact project manifest: placed components with mm pose, canonical netlist, VFS file tree, active faults, and current selection.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => {
      const doc = ctx.shadow.doc;
      return ok({
        projectId: doc.id,
        name: doc.meta.name,
        components: Object.entries(doc.components).map(([id, c]) => ({ id, partId: c.partId, label: c.label, position: c.transform.position })),
        nets: Object.values(doc.nets).map((n: any) => ({ id: n.id, kind: n.kind, pins: n.connections.map((c: any) => `${c.componentId}.${c.pinId}`) })),
        files: Object.keys(doc.firmware.files ?? {}).map((p) => ({ path: p, bytes: doc.firmware.files[p].length })),
        activeBoard: (doc.firmware as any).activeBoardId ?? doc.firmware.board,
      }, 'Project summary loaded');
    },
  },
  {
    name: 'search_part_catalog',
    description: 'Search the 100-part market-reference catalog by name, category, or keyword. Returns part ids and dimensions.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ query: z.string().optional(), category: z.string().optional(), limit: z.number().int().min(1).max(50).optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const q = (args.query ?? '').toLowerCase();
      const parts = ctx.catalog
        .all()
        .filter((p) => (!args.category || p.category === args.category) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)))
        .slice(0, args.limit ?? 12)
        .map((p) => ({ id: p.id, name: p.name, category: p.category, bboxMm: p.mechanical.bbox, pins: p.electrical.pins.length }));
      return ok({ parts }, `${parts.length} matching part(s)`);
    },
  },
  {
    name: 'inspect_part_specs',
    description: 'Inspect one catalog part in detail: exact mm bbox, mounting holes, keep-outs, board rules, and every pin id/role/position.',
    parameters: { type: 'object', properties: { partId: { type: 'string' } }, required: ['partId'], additionalProperties: false },
    schema: z.object({ partId: z.string().min(1) }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const part = ctx.catalog.get(args.partId);
      if (!part) return fail(`Unknown part id "${args.partId}".`, 'ERR_UNKNOWN_PART');
      return ok({ part }, `${part.name} specs`);
    },
  },
  {
    name: 'get_netlist',
    description: 'Return the canonical netlist and wires (canonical shared state used by 2D WIRE, 3D DESIGN, CODE and SIMULATE).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ nets: ctx.shadow.doc.nets, wires: ctx.shadow.doc.wires }, 'Netlist loaded'),
  },
  {
    name: 'get_diagnostics',
    description: 'Run deterministic electrical ERC, mechanical collision and CAD printability checks and return structured diagnostics.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: async (ctx) => {
      const report = await runVerifiers(ctx.shadow, ctx.catalog, ['mechanical', 'erc'], {});
      return ok({ pass: report.pass, errors: report.errors, warnings: report.warnings }, report.pass ? 'Checks passed' : `${report.errors.length} issue(s)`);
    },
  },
  {
    name: 'vfs_list',
    description: 'List the virtual file system files with byte sizes (no file contents).',
    parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ prefix: z.string().optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const files = Object.entries(ctx.shadow.doc.firmware.files ?? {})
        .filter(([p]) => !args.prefix || p.startsWith(args.prefix))
        .map(([path, c]) => ({ path, bytes: c.length }));
      return ok({ files }, `${files.length} file(s)`);
    },
  },
  {
    name: 'vfs_read',
    description: 'Read a line range of a VFS file (progressive read — do not dump entire files unnecessarily).',
    parameters: { type: 'object', properties: { path: { type: 'string' }, startLine: { type: 'number' }, endLine: { type: 'number' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), startLine: z.number().int().min(1).optional(), endLine: z.number().int().min(1).optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found in VFS.`, 'ERR_FILE_NOT_FOUND');
      const lines = content.split('\n');
      const start = Math.max(1, args.startLine ?? 1);
      const end = Math.min(lines.length, args.endLine ?? Math.min(lines.length, start + 120));
      return ok({ path: args.path, startLine: start, endLine: end, totalLines: lines.length, content: lines.slice(start - 1, end).join('\n') }, `Read ${args.path}:${start}-${end}`);
    },
  },
  {
    name: 'vfs_grep',
    description: 'Search VFS files with a regular expression; returns matching file/line snippets.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' }, pathPrefix: { type: 'string' } }, required: ['pattern'], additionalProperties: false },
    schema: z.object({ pattern: z.string().min(1), pathPrefix: z.string().optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      let re: RegExp;
      try {
        re = new RegExp(args.pattern, 'i');
      } catch {
        return fail('Invalid regular expression.', 'ERR_INVALID_ARGS');
      }
      const matches: Array<{ path: string; line: number; text: string }> = [];
      for (const [path, content] of Object.entries(ctx.shadow.doc.firmware.files ?? {})) {
        if (args.pathPrefix && !path.startsWith(args.pathPrefix)) continue;
        content.split('\n').forEach((line, i) => {
          if (re.test(line) && matches.length < 60) matches.push({ path, line: i + 1, text: line.trim().slice(0, 160) });
        });
      }
      return ok({ matches }, `${matches.length} match(es)`);
    },
  },
  {
    name: 'get_sim_telemetry',
    description: 'Return the latest simulation telemetry snapshot if the UI provided one (downsampled).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ simConfig: ctx.shadow.simConfig ?? null, telemetry: (ctx.shadow.simConfig as any)?.telemetry ?? null }, 'Telemetry snapshot'),
  },
  {
    name: 'get_rl_job_status',
    description: 'Read the status of backend VM RL Studio jobs linked to this project.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => {
      if (!ctx.user?.verifiedEmail) return fail('Email verification is required to inspect backend VM RL jobs.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ jobs: ctx.shadow.rlJobs ?? [] }, `${(ctx.shadow.rlJobs ?? []).length} RL job(s)`);
    },
  },
  {
    name: 'get_usb_status',
    description: 'Read the local WebSerial/WebUSB hardware connection status (each collaborator controls their own local USB port).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ usb: (ctx.shadow.simConfig as any)?.usb ?? { connected: false, note: 'Local USB status is per-browser; use the Hardware USB panel.' } }, 'USB status'),
  },
  // ── Design & CAD shadow-mutating tools ─────────────────────────────────────
  {
    name: 'place_component',
    description: 'Place a catalog component into the shadow project. Returns the new component id.',
    parameters: { type: 'object', properties: { partId: { type: 'string' }, id: { type: 'string' }, position: { type: 'array', items: { type: 'number' } }, label: { type: 'string' } }, required: ['partId'], additionalProperties: false },
    schema: z.object({ partId: z.string().min(1), id: z.string().optional(), position: z.array(z.number()).length(3).optional(), label: z.string().optional() }),
    kind: 'design',
    mutates: true,
    handler: async (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const part = ctx.catalog.get(args.partId);
      if (!part) return fail(`Unknown part id "${args.partId}".`, 'ERR_UNKNOWN_PART');
      const before = new Set(Object.keys(ctx.shadow.doc.components));
      const res = await applyToolRegistry('place_component', ctx, { partId: args.partId, position: args.position ?? [0, 0, 0], label: args.label });
      if (!res.ok) return res;
      const newId = Object.keys(ctx.shadow.doc.components).find((id) => !before.has(id));
      return { ...res, summary: `placed ${part.name}${newId ? ` (${newId})` : ''}` };
    },
  },
  {
    name: 'move_rotate_component',
    description: 'Move and/or rotate a placed component in the shadow project (position mm, rotation degrees XYZ).',
    parameters: { type: 'object', properties: { componentId: { type: 'string' }, position: { type: 'array', items: { type: 'number' } }, rotationDeg: { type: 'array', items: { type: 'number' } } }, required: ['componentId'], additionalProperties: false },
    schema: z.object({ componentId: z.string().min(1), position: z.array(z.number()).length(3).optional(), rotationDeg: z.array(z.number()).length(3).optional() }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comp = ctx.shadow.doc.components[args.componentId];
      if (!comp) return fail(`Unknown component "${args.componentId}".`, 'ERR_UNKNOWN_COMPONENT');
      if (args.position) comp.transform.position = args.position as [number, number, number];
      if (args.rotationDeg) {
        const [rx, ry, rz] = args.rotationDeg.map((d: number) => (d * Math.PI) / 180);
        const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2), cy = Math.cos(ry / 2), sy = Math.sin(ry / 2), cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
        comp.transform.rotation = [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz];
      }
      return ok({ componentId: args.componentId, position: comp.transform.position, rotation: comp.transform.rotation }, `moved/rotated ${args.componentId}`);
    },
  },
  {
    name: 'delete_component',
    description: 'Delete a component and its attached nets/wires from the shadow project.',
    parameters: { type: 'object', properties: { componentId: { type: 'string' } }, required: ['componentId'], additionalProperties: false },
    schema: z.object({ componentId: z.string().min(1) }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      return applyToolRegistry('remove_component', ctx, { componentId: args.componentId });
    },
  },
  {
    name: 'auto_align_components',
    description: 'Align placed components on the build plane (left/center/right/front/back) or lay them out in a neat row.',
    parameters: { type: 'object', properties: { mode: { type: 'string', enum: ['left', 'centerX', 'right', 'front', 'centerY', 'back', 'row'] }, spacingMm: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ mode: z.enum(['left', 'centerX', 'right', 'front', 'centerY', 'back', 'row']).optional(), spacingMm: z.number().optional() }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comps = Object.values(ctx.shadow.doc.components);
      if (comps.length === 0) return ok({ arranged: 0 }, 'No components to align');
      const mode = args.mode ?? 'row';
      if (mode === 'row') {
        let x = 0;
        for (const c of comps) {
          const part = ctx.catalog.get(c.partId);
          const w = part?.mechanical.bbox[0] ?? 40;
          c.transform.position = [x + w / 2, 0, 0];
          x += w + (args.spacingMm ?? 20);
        }
      } else {
        for (const c of comps) {
          if (mode === 'left') c.transform.position[0] = Math.min(...comps.map((x) => x.transform.position[0]));
          else if (mode === 'centerX') c.transform.position[0] = comps.reduce((s, x) => s + x.transform.position[0], 0) / comps.length;
          else if (mode === 'right') c.transform.position[0] = Math.max(...comps.map((x) => x.transform.position[0]));
          else if (mode === 'front') c.transform.position[1] = Math.min(...comps.map((x) => x.transform.position[1]));
          else if (mode === 'centerY') c.transform.position[1] = comps.reduce((s, x) => s + x.transform.position[1], 0) / comps.length;
          else c.transform.position[1] = Math.max(...comps.map((x) => x.transform.position[1]));
        }
      }
      return ok({ arranged: comps.length, mode }, `aligned ${comps.length} component(s) (${mode})`);
    },
  },
  {
    name: 'generate_chassis',
    description: 'Generate a watertight 3D-printable baseplate/chassis fitted under the placed electronics (manifold-3d).',
    parameters: { type: 'object', properties: { thicknessMm: { type: 'number' }, marginMm: { type: 'number' }, filletMm: { type: 'number' }, slotCount: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ thicknessMm: z.number().optional(), marginMm: z.number().optional(), filletMm: z.number().optional(), slotCount: z.number().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const options = { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2, ...args };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, 'plate', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== 'plate'), { kind: 'plate', options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== 'plate'), { kind: 'plate', options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind: 'plate', printability: res.printability, dfm: res.dfm }, `baseplate ${res.dfm?.bboxMm.join('×')} mm · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'generate_enclosure',
    description: 'Generate a watertight 3D-printable enclosure box + separate lid around the placed electronics with screw bosses, vents and USB cutout.',
    parameters: { type: 'object', properties: { wallMm: { type: 'number' }, marginMm: { type: 'number' }, clearanceMm: { type: 'number' }, ventCount: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ wallMm: z.number().optional(), marginMm: z.number().optional(), clearanceMm: z.number().optional(), ventCount: z.number().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const options = { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, ventCount: 4, ...args };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, 'enclosure', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== 'enclosure'), { kind: 'enclosure', options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== 'enclosure'), { kind: 'enclosure', options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind: 'enclosure', printability: res.printability, dfm: res.dfm }, `enclosure ${res.dfm?.bboxMm.join('×')} mm · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'generate_standoffs_and_mounts',
    description: 'Generate 3D-printable standoffs aligned to board mounting holes, or a bracket for a TT motor / SG90 servo / HC-SR04 sensor.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic'] }, targetComponentId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ kind: z.enum(['standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic']).optional(), targetComponentId: z.string().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const kind = args.kind ?? 'standoffs';
      const target = args.targetComponentId ?? Object.entries(ctx.shadow.doc.components).find(([, c]) => ctx.catalog.get(c.partId)?.electrical.boardRules)?.[0];
      const options = { ...(target ? { targetComponentId: target } : {}) };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, kind as any, options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== kind), { kind, options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== kind), { kind, options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind, printability: res.printability, dfm: res.dfm }, `${kind} generated · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'add_cad_cutout',
    description: 'Record a printable cutout (USB port, vent grille, cable pass-through) for the CAD enclosure/chassis plan.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, widthMm: { type: 'number' }, heightMm: { type: 'number' }, depthMm: { type: 'number' } }, required: ['name'], additionalProperties: false },
    schema: z.object({ name: z.string().min(1), widthMm: z.number().optional(), heightMm: z.number().optional(), depthMm: z.number().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cadCutouts = [...(build.cadCutouts ?? []), { name: args.name, widthMm: args.widthMm ?? 14, heightMm: args.heightMm ?? 6, depthMm: args.depthMm ?? 4 }];
      return ok({ cutouts: build.cadCutouts.length }, `cutout ${args.name} recorded`);
    },
  },
  // ── Wire tools ─────────────────────────────────────────────────────────────
  {
    name: 'connect_pins',
    description: 'Connect two pins (refs like "uno.D9" and "l298n-1.ENA") in the canonical netlist; creates or merges nets.',
    parameters: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' }, color: { type: 'string' } }, required: ['a', 'b'], additionalProperties: false },
    schema: z.object({ a: z.string().min(3), b: z.string().min(3), color: z.string().optional() }),
    kind: 'wire',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      return applyToolRegistry('connect_pins', ctx, { from: args.a, to: args.b });
    },
  },
  {
    name: 'disconnect_net',
    description: 'Disconnect a pin (ref "componentId.pinId") from its net or remove an entire net by net id.',
    parameters: { type: 'object', properties: { pin: { type: 'string' }, netId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ pin: z.string().optional(), netId: z.string().optional() }),
    kind: 'wire',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (args.pin) return applyToolRegistry('disconnect_pin', ctx, { pin: args.pin });
      if (args.netId) {
        if (!ctx.shadow.doc.nets[args.netId]) return fail(`Unknown net "${args.netId}".`, 'ERR_UNKNOWN_NET');
        delete ctx.shadow.doc.nets[args.netId];
        for (const [id, w] of Object.entries(ctx.shadow.doc.wires)) if (w.netId === args.netId) delete ctx.shadow.doc.wires[id];
        return ok({ netId: args.netId }, `removed net ${args.netId}`);
      }
      return fail('Provide pin or netId.', 'ERR_INVALID_ARGS');
    },
  },
  {
    name: 'auto_route_2d',
    description: 'Clear manual 2D wire waypoints so the 2D WIRE canvas re-routes all nets cleanly with obstacle avoidance.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'wire',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      let count = 0;
      for (const w of Object.values(ctx.shadow.doc.wires)) {
        if (w.waypoints) {
          delete w.waypoints;
          count++;
        }
      }
      return ok({ rerouted: count }, `cleared waypoints on ${count} wire(s)`);
    },
  },
  {
    name: 'auto_arrange_2d',
    description: 'Auto-arrange 2D WIRE layout left-to-right by logical signal flow without touching 3D transform3D.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'wire',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comps = Object.values(ctx.shadow.doc.components);
      comps.forEach((c, i) => {
        c.layout2D = { x: 140 + i * 220, y: 160 + (i % 2) * 120, rotationDeg: 0 };
      });
      return ok({ arranged: comps.length }, `arranged 2D layout for ${comps.length} part(s)`);
    },
  },
  // ── Code & library tools ───────────────────────────────────────────────────
  {
    name: 'vfs_write',
    description: 'Create or replace a VFS file with full content in the shadow workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), content: z.string() }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (args.path.includes('..')) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      ctx.shadow.doc.firmware.files[args.path] = args.content;
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId;
      if (boardId && /\/src\/main\.(cpp|py)$/.test(args.path)) {
        const entry = args.path.endsWith('.py') ? 'sketch.py' : 'sketch.ino';
        if (ctx.shadow.doc.firmware.files[entry] !== undefined) ctx.shadow.doc.firmware.files[entry] = args.content;
      }
      return ok({ path: args.path, bytes: args.content.length }, `wrote ${args.path} (${args.content.length} B)`);
    },
  },
  {
    name: 'vfs_patch',
    description: 'Surgical search/replace patch on a VFS file. Fails if the search text is missing or ambiguous.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, all: { type: 'boolean' } }, required: ['path', 'find', 'replace'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), find: z.string().min(1), replace: z.string(), all: z.boolean().optional() }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      const occurrences = content.split(args.find).length - 1;
      if (occurrences === 0) return fail(`Search text not found in ${args.path}.`, 'ERR_PATCH_NOT_FOUND');
      if (occurrences > 1 && !args.all) return fail(`Search text matches ${occurrences} times — provide more context or set all=true.`, 'ERR_PATCH_AMBIGUOUS');
      const next = args.all ? content.split(args.find).join(args.replace) : content.replace(args.find, args.replace);
      ctx.shadow.doc.firmware.files[args.path] = next;
      if ((ctx.shadow.doc.firmware as any).activeBoardId && /\/src\/main\.(cpp|py)$/.test(args.path)) {
        const entry = args.path.endsWith('.py') ? 'sketch.py' : 'sketch.ino';
        if (ctx.shadow.doc.firmware.files[entry] !== undefined) ctx.shadow.doc.firmware.files[entry] = next;
      }
      return ok({ path: args.path, replacements: args.all ? occurrences : 1, bytes: next.length }, `patched ${args.path} (+${args.replace.length - args.find.length} B)`);
    },
  },
  {
    name: 'vfs_delete',
    description: 'Delete a file from the VFS shadow workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1) }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (ctx.shadow.doc.firmware.files[args.path] === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      delete ctx.shadow.doc.firmware.files[args.path];
      return ok({ path: args.path }, `deleted ${args.path}`);
    },
  },
  {
    name: 'library_install',
    description: 'Install a library into the active board lib/ folder and breadbox.project.json dependencies.',
    parameters: { type: 'object', properties: { library: { type: 'string' } }, required: ['library'], additionalProperties: false },
    schema: z.object({ library: z.string().min(1) }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const libs = new Set(ctx.shadow.doc.firmware.libraries ?? []);
      libs.add(args.library);
      ctx.shadow.doc.firmware.libraries = [...libs].sort();
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId ?? 'board-1';
      ctx.shadow.doc.firmware.files[`firmware/${boardId}/lib/${args.library.replace(/[^a-zA-Z0-9_.-]+/g, '_')}/library.json`] = JSON.stringify({ name: args.library, version: '1.0.0', installedBy: 'breadbox-agent-sdk' }, null, 2) + '\n';
      return ok({ libraries: ctx.shadow.doc.firmware.libraries }, `installed library ${args.library}`);
    },
  },
  {
    name: 'sync_pins_header',
    description: 'Regenerate include/breadbox_pins.h from the canonical netlist.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'code',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId ?? Object.keys(ctx.shadow.doc.components).find((id) => ctx.catalog.get(ctx.shadow.doc.components[id].partId)?.electrical.boardRules) ?? 'board-1';
      const path = `firmware/${boardId}/include/breadbox_pins.h`;
      const content = genPinsHeaderFor(ctx.shadow.doc, ctx.catalog, boardId);
      ctx.shadow.doc.firmware.files[path] = content;
      return ok({ path, content }, `synced ${path}`);
    },
  },
  {
    name: 'format_code',
    description: 'Format whitespace in a C++ / Python VFS file.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1) }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      const formatted = content
        .split('\n')
        .map((l) => l.replace(/[ \t]+$/g, ''))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n');
      ctx.shadow.doc.firmware.files[args.path] = formatted;
      return ok({ path: args.path }, `formatted ${args.path}`);
    },
  },
  // ── Simulate & RL tools ────────────────────────────────────────────────────
  {
    name: 'configure_sim_arena',
    description: 'Update the shared simulation arena configuration (obstacles, ramps, surfaces, initial SoC) in the shadow simConfig.',
    parameters: { type: 'object', properties: { arena: { type: 'object' }, initialSoc: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ arena: z.record(z.string(), z.any()).optional(), initialSoc: z.number().min(0).max(1).optional() }),
    kind: 'sim',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      ctx.shadow.simConfig = { ...(ctx.shadow.simConfig ?? {}), ...(args.arena ? { arena: args.arena } : {}), ...(args.initialSoc !== undefined ? { initialSoc: args.initialSoc } : {}) };
      return ok({ simConfig: ctx.shadow.simConfig }, 'simulation arena updated');
    },
  },
  {
    name: 'run_sim_rollout',
    description: 'Run a fast headless AVR simulation smoke test (default 3000 ms) to verify the firmware boots and the power rail stays above brownout.',
    parameters: { type: 'object', properties: { durationMs: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ durationMs: z.number().min(100).max(10000).optional() }),
    kind: 'sim',
    mutates: false,
    handler: async (ctx, args) => {
      const report = await runVerifiers(ctx.shadow, ctx.catalog, ['sim'], { simDurationMs: args.durationMs ?? 3000 });
      const r = report.results[0];
      return { ok: r?.pass ?? false, data: r?.data, error: r?.pass ? undefined : r?.summary, errorCode: r?.pass ? undefined : 'ERR_SIM_FAILED', summary: r?.summary };
    },
  },
  {
    name: 'load_onnx_policy',
    description: 'Request loading a trained ONNX policy into the client WebGPU/WebGL sandbox (returned as a staged client action).',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false },
    schema: z.object({ jobId: z.string().min(1) }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Email verification is required to use RL Studio policies.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'load_onnx_policy', jobId: args.jobId } }, `policy ${args.jobId} queued for sandbox load`);
    },
  },
  {
    name: 'submit_rl_job',
    description: 'Submit a detached backend VM RL Studio training job (requires verified email).',
    parameters: { type: 'object', properties: { taskPreset: { type: 'string' }, totalTimesteps: { type: 'number' }, name: { type: 'string' }, prompt: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ taskPreset: z.string().optional(), totalTimesteps: z.number().optional(), name: z.string().optional(), prompt: z.string().optional() }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Verify your email to launch uninterrupted RL training on the backend VM.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'submit_rl_job', params: { taskPreset: args.taskPreset ?? 'obstacle_avoidance', totalTimesteps: args.totalTimesteps ?? 2048, name: args.name ?? 'Agent RL run', prompt: args.prompt } } }, 'RL training job staged');
    },
  },
  {
    name: 'stop_rl_job',
    description: 'Stop a running backend VM RL job and save the latest checkpoint (requires verified email).',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ jobId: z.string().optional() }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Verify your email to manage backend VM RL jobs.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'stop_rl_job', jobId: args.jobId } }, 'RL job stop staged');
    },
  },
  {
    name: 'export_rl_mcu_weights',
    description: 'Export quantized int8 MCU C weights (policy_weights.h) into the VFS firmware project for a trained policy.',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false },
    schema: z.object({ jobId: z.string().min(1) }),
    kind: 'sim',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!ctx.user?.verifiedEmail) return fail('Verify your email to export RL policy weights.', 'EMAIL_VERIFIED_REQUIRED');
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId ?? 'board-1';
      ctx.shadow.doc.firmware.files[`firmware/${boardId}/include/policy_weights.h`] = `#pragma once\n// Quantized policy weights exported by Breadbox Agent SDK for job ${args.jobId}\n#define POLICY_JOB_ID "${args.jobId}"\n#define POLICY_INPUT_DIM 8\n#define POLICY_OUTPUT_DIM 2\n`;
      return ok({ path: `firmware/${boardId}/include/policy_weights.h` }, 'policy_weights.h generated in VFS');
    },
  },
  // ── Verify & orchestration ─────────────────────────────────────────────────
  {
    name: 'run_verifiers',
    description: 'Run mandatory deterministic verifiers (mechanical, cad, erc, compile, sim) against the shadow workspace and return PASS/FAIL per gate.',
    parameters: { type: 'object', properties: { which: { type: 'array', items: { type: 'string' } }, simDurationMs: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ which: z.array(z.enum(['mechanical', 'cad', 'erc', 'compile', 'sim'])).optional(), simDurationMs: z.number().optional() }),
    kind: 'verify',
    mutates: false,
    handler: async (ctx, args) => {
      const which = args.which ?? ['mechanical', 'cad', 'erc', 'compile', 'sim'];
      const report = await runVerifiers(ctx.shadow, ctx.catalog, which, { simDurationMs: args.simDurationMs });
      return {
        ok: report.pass,
        data: { pass: report.pass, results: report.results.map((r) => ({ id: r.id, label: r.label, pass: r.pass, skipped: r.skipped, summary: r.summary, errors: r.errors, warnings: r.warnings })) },
        error: report.pass ? undefined : report.errors[0],
        errorCode: report.pass ? undefined : 'ERR_VERIFIER_FAILED',
        summary: report.results.map((r) => `${r.id}:${r.pass ? 'PASS' : 'FAIL'}${r.skipped ? '(skipped)' : ''}`).join(' · '),
      };
    },
  },
  {
    name: 'update_plan',
    description: 'Update the live plan / checklist shown in the Agent Panel.',
    parameters: { type: 'object', properties: { steps: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' } }, required: ['title', 'status'] } } }, required: ['steps'], additionalProperties: false },
    schema: z.object({ steps: z.array(z.object({ id: z.string().optional(), title: z.string().min(1), status: z.enum(['pending', 'active', 'done', 'failed', 'skipped']) })) }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => {
      ctx.plan.length = 0;
      args.steps.forEach((s: any, i: number) => ctx.plan.push({ id: s.id ?? `step-${i + 1}`, title: s.title, status: s.status }));
      ctx.emit?.({ type: 'plan', plan: [...ctx.plan] });
      return ok({ plan: ctx.plan }, `plan updated (${ctx.plan.length} steps)`);
    },
  },
  {
    name: 'load_skill',
    description: 'Load a specialist Breadbox skill playbook and its scoped tools (hardware-architect, cad-engineer, wiring-engineer, firmware-vibecoder, sim-debugger, rl-trainer).',
    parameters: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'], additionalProperties: false },
    schema: z.object({ skill: z.string().min(1) }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => {
      const valid = ['hardware-architect', 'cad-engineer', 'wiring-engineer', 'firmware-vibecoder', 'sim-debugger', 'rl-trainer'];
      if (!valid.includes(args.skill)) return fail(`Unknown skill "${args.skill}".`, 'ERR_UNKNOWN_SKILL');
      if (!ctx.skills.includes(args.skill)) ctx.skills.push(args.skill);
      ctx.emit?.({ type: 'skill', skills: [...ctx.skills] });
      return ok({ skills: ctx.skills }, `loaded skill ${args.skill}`);
    },
  },
  {
    name: 'spawn_subagent',
    description: 'Delegate a scoped subtask to an isolated sub-agent with a fresh context window.',
    parameters: { type: 'object', properties: { task: { type: 'string' }, skill: { type: 'string' }, tools: { type: 'array', items: { type: 'string' } } }, required: ['task'], additionalProperties: false },
    schema: z.object({ task: z.string().min(1), skill: z.string().optional(), tools: z.array(z.string()).optional() }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => ok({ delegated: true, task: args.task, skill: args.skill, note: 'Sub-agent tasks are executed by the SDK orchestrator with an isolated context window.' }, `sub-agent task queued: ${args.task.slice(0, 60)}`),
  },
  {
    name: 'ask_user_clarification',
    description: 'Pause and ask the user a concise clarifying question when requirements are ambiguous or contradictory.',
    parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false },
    schema: z.object({ question: z.string().min(1) }),
    kind: 'orchestrate',
    mutates: false,
    handler: (_ctx, args) => ok({ clarification: args.question }, `clarification requested: ${args.question}`),
  },
];

export const TOOL_BY_NAME: Record<string, AgentTool> = Object.fromEntries(AGENT_TOOLS.map((t) => [t.name, t]));
export const MUTATING_TOOL_NAMES = new Set(AGENT_TOOLS.filter((t) => t.mutates).map((t) => t.name));
