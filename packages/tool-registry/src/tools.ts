import type { Diagnostic, Net, PinRef, ProjectDoc } from '@breadbox/schema';
import { verifyProject, simulatePowerBudget, buildNetlist, pinKey, runFmeaMatrix, buildFmeaJsonSummary, formatFmeaMarkdown, type FaultId } from '@breadbox/verifiers';
import { compileFirmware, detectQemu, mergeEsp32FlashImage, Esp32QemuRuntime } from '@breadbox/sim';
import { AvrSimulator } from '@breadbox/sim/runtime';
import { Rp2040Simulator } from '@breadbox/sim';
import { compactDiagnostic, type ToolContext, type ToolDefinition, type ToolResult } from './types.js';
import { FORBIDDEN_OBJECT_KEYS } from './validate.js';

const PART_CATEGORIES = [
  'board',
  'sensor',
  'actuator',
  'display',
  'driver',
  'power',
  'passive',
  'mechanical',
  'connectivity',
] as const;

function isSafeKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function isSafeVfsPath(rawPath: unknown): rawPath is string {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.length > 512) return false;
  if (/[\0-\x1f\x7f\\]/.test(rawPath) || rawPath.startsWith('/')) return false;
  const segments = rawPath.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '' || FORBIDDEN_OBJECT_KEYS.has(seg))) return false;
  return true;
}

/** Extrinsic global XYZ Euler degrees → quaternion [x, y, z, w] (q = qz * qy * qx), matching agent-sdk verifiers.ts. */
function eulerDegToQuaternion(deg: number[]): [number, number, number, number] {
  const rx = ((deg[0] ?? 0) * Math.PI) / 180;
  const ry = ((deg[1] ?? 0) * Math.PI) / 180;
  const rz = ((deg[2] ?? 0) * Math.PI) / 180;
  const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2);
  const cy = Math.cos(ry / 2), sy = Math.sin(ry / 2);
  const cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
  return [
    cz * sx * cy - sz * cx * sy,
    cz * cx * sy + sz * sx * cy,
    sz * cx * cy - cz * sx * sy,
    cz * cx * cy + sz * sx * sy,
  ];
}

function parseRef(ref: string): PinRef | undefined {
  if (typeof ref !== 'string') return undefined;
  const idx = ref.indexOf('.');
  if (idx <= 0 || idx === ref.length - 1) return undefined;
  const componentId = ref.slice(0, idx);
  const pinId = ref.slice(idx + 1);
  if (!isSafeKey(componentId) || !pinId) return undefined;
  return { componentId, pinId };
}

function partOf(ctx: ToolContext, componentId: string) {
  if (!isSafeKey(componentId) || !Object.hasOwn(ctx.doc.components, componentId)) return undefined;
  const comp = ctx.doc.components[componentId];
  return ctx.catalog.get(comp.partId);
}

function validatePinRef(ctx: ToolContext, ref: PinRef): string | undefined {
  const part = partOf(ctx, ref.componentId);
  if (!part) return `Unknown component "${ref.componentId}"`;
  if (!part.electrical.pins.some((p) => p.id === ref.pinId)) {
    return `Component ${ref.componentId} (${part.name}) has no pin "${ref.pinId}". Valid pins: ${part.electrical.pins.map((p) => p.id).join(', ')}`;
  }
  return undefined;
}

function netOfPin(doc: ProjectDoc, ref: PinRef): string | undefined {
  for (const [nid, net] of Object.entries(doc.nets)) {
    if (net.connections.some((c) => c.componentId === ref.componentId && c.pinId === ref.pinId)) return nid;
  }
  return undefined;
}

function removePinFromNet(doc: ProjectDoc, netId: string, ref: PinRef): void {
  const net = doc.nets[netId];
  if (!net) return;
  net.connections = net.connections.filter((c) => !(c.componentId === ref.componentId && c.pinId === ref.pinId));
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (w.netId === netId && ((w.from.componentId === ref.componentId && w.from.pinId === ref.pinId) || (w.to.componentId === ref.componentId && w.to.pinId === ref.pinId))) {
      delete doc.wires[wid];
    }
  }
  if (net.connections.length === 0) delete doc.nets[netId];
}

function nextId(prefix: string, existing: Record<string, unknown>): string {
  const safePrefix = FORBIDDEN_OBJECT_KEYS.has(prefix) ? 'part' : prefix;
  let i = 1;
  while (Object.hasOwn(existing, `${safePrefix}-${i}`)) i++;
  return `${safePrefix}-${i}`;
}

// ───────────────────────────── Read-only tools ─────────────────────────────

const getSceneSummary: ToolDefinition = {
  name: 'get_scene_summary',
  description: 'Summarize the current project: components (with ids, parts, positions), nets, firmware info. Call this first.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: (ctx) => {
    const comps = Object.entries(ctx.doc.components).map(([id, c]) => {
      const part = ctx.catalog.get(c.partId);
      const connected = part
        ? part.electrical.pins
            .map((p) => ({ pin: p.id, net: netOfPin(ctx.doc, { componentId: id, pinId: p.id }) }))
            .filter((x) => x.net)
        : [];
      return {
        id,
        partId: c.partId,
        name: part?.name ?? 'UNKNOWN PART',
        label: c.label,
        position: c.transform.position,
        connectedPins: connected,
      };
    });
    const nets = Object.entries(ctx.doc.nets).map(([id, n]) => ({
      id,
      kind: n.kind,
      connections: n.connections.map((c) => `${c.componentId}.${c.pinId}`),
    }));
    return {
      ok: true,
      data: {
        projectId: ctx.doc.id,
        name: ctx.doc.meta.name,
        components: comps,
        nets,
        firmware: {
          board: ctx.doc.firmware.board,
          entry: ctx.doc.firmware.entry,
          files: Object.keys(ctx.doc.firmware.files),
          libraries: ctx.doc.firmware.libraries,
        },
      },
    };
  },
};

const listCatalog: ToolDefinition = {
  name: 'list_catalog',
  description: 'List available catalog parts (optionally filtered by search query, category, or limit). Use this to find parts before placing them.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Optional case-insensitive search over id, name, category and summary' },
      category: {
        type: 'string',
        enum: [...PART_CATEGORIES],
        description: `Optional category filter: ${PART_CATEGORIES.join(', ')}`,
      },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Optional maximum number of matching parts to return' },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: (ctx, args) => {
    const q = typeof args?.query === 'string' ? args.query.toLowerCase() : undefined;
    const cat = typeof args?.category === 'string' ? args.category : undefined;
    const limit = typeof args?.limit === 'number' && Number.isInteger(args.limit) && args.limit >= 1 ? args.limit : undefined;
    const filtered = ctx.catalog
      .all()
      .filter((p) => (!cat || p.category === cat) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)));
    const parts = (limit ? filtered.slice(0, limit) : filtered)
      .map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        summary: p.education?.summary,
        pins: p.electrical.pins.map((pin) => `${pin.id}:${pin.role}`),
        behavioral: p.behavioral?.kind,
      }));
    return { ok: true, data: { count: parts.length, parts } };
  },
};

const getComponentSpec: ToolDefinition = {
  name: 'get_component_spec',
  description: 'Get the full specification of a catalog part: pins (role, voltage, capabilities, reservedReason), board rules, behavioral params and wiring notes.',
  parameters: {
    type: 'object',
    properties: { partId: { type: 'string', minLength: 1, description: 'Catalog part id, e.g. "hc-sr04"' } },
    required: ['partId'],
    additionalProperties: false,
  },
  mutates: false,
  handler: (ctx, args) => {
    const part = ctx.catalog.get(args?.partId);
    if (!part) return { ok: false, error: `Unknown partId "${args?.partId}". Use list_catalog to find valid part ids.` };
    return {
      ok: true,
      data: {
        id: part.id,
        name: part.name,
        category: part.category,
        summary: part.education?.summary,
        commonMistakes: part.education?.commonMistakes,
        pins: part.electrical.pins.map((p) => ({
          id: p.id,
          role: p.role,
          direction: p.direction,
          voltageDomain: p.voltageDomain,
          rail: p.rail,
          capabilities: p.capabilities,
          reservedReason: p.reservedReason,
          required: p.required,
        })),
        boardRules: part.electrical.boardRules
          ? {
              logicVoltage: part.electrical.boardRules.logicVoltage,
              pwmPins: part.electrical.boardRules.pwmPins,
              analogPins: part.electrical.boardRules.analogPins,
              i2c: part.electrical.boardRules.i2c,
              uart: part.electrical.boardRules.uart,
              rails: part.electrical.boardRules.rails,
            }
          : undefined,
        behavioral: part.behavioral,
      },
    };
  },
};

const runErcTool: ToolDefinition = {
  name: 'run_erc',
  description: 'Run deterministic electrical rule checks (ERC) and mechanical collision checks on the current staged project. Returns structured diagnostics. Always run this before finishing.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: (ctx) => {
    const report = verifyProject(ctx.doc, ctx.catalog, { includePower: false });
    return {
      ok: true,
      data: {
        errors: report.errors,
        warnings: report.warnings,
        diagnostics: report.diagnostics.map(compactDiagnostic),
      },
      diagnostics: report.diagnostics,
    };
  },
};

const simulatePowerTool: ToolDefinition = {
  name: 'simulate_power_budget',
  description: 'Run the DC power-rail solver across idle/start/stall/burst scenarios. Detects battery overload, VIN sag, brownout, regulator overload and motor voltage sag, and returns available deterministic fixes.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: (ctx) => {
    const res = simulatePowerBudget(ctx.doc, ctx.catalog);
    return {
      ok: true,
      data: {
        diagnostics: res.diagnostics.map(compactDiagnostic),
        rails: res.results.map((r) => ({
          scenario: r.scenario,
          rail5V: r.rail5V,
          sources: r.sources.map((s) => ({ componentId: s.componentId, name: s.name, currentA: Number(s.currentA.toFixed(2)), vUnderLoad: Number(s.vUnderLoad.toFixed(2)) })),
        })),
      },
      diagnostics: res.diagnostics,
    };
  },
};

const readFirmwareTool: ToolDefinition = {
  name: 'read_firmware',
  description: 'Read the current firmware files and metadata.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: (ctx) => ({
    ok: true,
    data: {
      board: ctx.doc.firmware.board,
      entry: ctx.doc.firmware.entry,
      libraries: ctx.doc.firmware.libraries,
      files: ctx.doc.firmware.files,
    },
  }),
};

const getBomTool: ToolDefinition = {
  name: 'get_bom',
  description: 'Return the bill of materials with quantities and lowest INR vendor offers.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: (ctx) => {
    const counts = new Map<string, number>();
    for (const c of Object.values(ctx.doc.components)) counts.set(c.partId, (counts.get(c.partId) ?? 0) + 1);
    const items = [];
    let totalMinor = 0;
    for (const [partId, qty] of counts) {
      const part = ctx.catalog.get(partId);
      if (!part) continue;
      const offers = part.sourcing.offers.filter((o) => o.currency === 'INR');
      const best = [...offers].sort((a, b) => a.priceMinor - b.priceMinor)[0];
      const line = best ? best.priceMinor * qty : 0;
      totalMinor += line;
      items.push({
        partId,
        name: part.name,
        qty,
        unitInr: best ? best.priceMinor / 100 : null,
        lineInr: best ? line / 100 : null,
        vendor: best?.vendor,
        url: best?.url,
      });
    }
    return { ok: true, data: { items, totalInr: totalMinor / 100 } };
  },
};

// ───────────────────────────── Mutating tools ─────────────────────────────

const placeComponent: ToolDefinition = {
  name: 'place_component',
  description: 'Place a catalog part into the 3D workbench. Returns the new component id. Positions are in millimetres on the XY workbench plane (z is height). Avoid overlapping existing components.',
  parameters: {
    type: 'object',
    properties: {
      partId: { type: 'string', minLength: 1 },
      id: { type: 'string', minLength: 1, description: 'Optional component id (must be unique)' },
      label: { type: 'string' },
      position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      rotation: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'Optional quaternion [x, y, z, w]' },
      rotationDeg: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Optional Euler rotation [rx, ry, rz] in degrees (extrinsic XYZ: R = Rz * Ry * Rx); ignored if rotation is provided' },
    },
    required: ['partId', 'position'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const part = ctx.catalog.get(args?.partId);
    if (!part) return { ok: false, error: `Unknown partId "${args?.partId}". Use list_catalog first.` };
    if (args.id !== undefined && !isSafeKey(args.id)) {
      return { ok: false, error: `Invalid component id "${String(args.id)}".` };
    }
    const id = typeof args.id === 'string' && args.id ? args.id : nextId(part.id.split('-')[0], ctx.doc.components);
    if (Object.hasOwn(ctx.doc.components, id)) return { ok: false, error: `Component id "${id}" already exists.` };
    const pos = Array.isArray(args.position) && args.position.length === 3 ? args.position.map(Number) : [0, 0, 0];
    if (!pos.every(Number.isFinite)) return { ok: false, error: 'position must contain 3 finite numbers.' };
    let rotation: [number, number, number, number] = [0, 0, 0, 1];
    if (Array.isArray(args.rotation) && args.rotation.length === 4) {
      const q = args.rotation.map(Number);
      if (!q.every(Number.isFinite)) return { ok: false, error: 'rotation must contain 4 finite numbers.' };
      rotation = [q[0], q[1], q[2], q[3]];
    } else if (Array.isArray(args.rotationDeg) && args.rotationDeg.length === 3) {
      const deg = args.rotationDeg.map(Number);
      if (!deg.every(Number.isFinite)) return { ok: false, error: 'rotationDeg must contain 3 finite numbers.' };
      rotation = eulerDegToQuaternion(deg);
    }
    ctx.doc.components[id] = {
      id,
      partId: part.id,
      ...(args.label ? { label: String(args.label) } : {}),
      transform: {
        position: [pos[0], pos[1], pos[2]] as [number, number, number],
        rotation,
      },
    };
    return { ok: true, data: { componentId: id, partId: part.id, name: part.name } };
  },
};

const moveComponent: ToolDefinition = {
  name: 'move_component',
  description: 'Move (and optionally rotate via quaternion `rotation` or Euler degrees `rotationDeg`) an existing component.',
  parameters: {
    type: 'object',
    properties: {
      componentId: { type: 'string', minLength: 1 },
      position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      rotation: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'Optional quaternion [x, y, z, w]' },
      rotationDeg: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Optional Euler rotation [rx, ry, rz] in degrees (extrinsic XYZ: R = Rz * Ry * Rx); ignored if rotation is provided' },
    },
    required: ['componentId', 'position'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    if (!isSafeKey(args?.componentId) || !Object.hasOwn(ctx.doc.components, args.componentId)) {
      return { ok: false, error: `Unknown componentId "${args?.componentId}".` };
    }
    const comp = ctx.doc.components[args.componentId];
    const pos = Array.isArray(args.position) ? args.position.map(Number) : [];
    if (pos.length !== 3 || !pos.every(Number.isFinite)) {
      return { ok: false, error: 'position must contain 3 finite numbers.' };
    }
    comp.transform.position = [pos[0], pos[1], pos[2]];
    if (Array.isArray(args.rotation) && args.rotation.length === 4) {
      const q = args.rotation.map(Number);
      if (!q.every(Number.isFinite)) return { ok: false, error: 'rotation must contain 4 finite numbers.' };
      comp.transform.rotation = [q[0], q[1], q[2], q[3]];
    } else if (Array.isArray(args.rotationDeg) && args.rotationDeg.length === 3) {
      const deg = args.rotationDeg.map(Number);
      if (!deg.every(Number.isFinite)) return { ok: false, error: 'rotationDeg must contain 3 finite numbers.' };
      comp.transform.rotation = eulerDegToQuaternion(deg);
    }
    return { ok: true, data: { componentId: args.componentId, position: comp.transform.position, rotation: comp.transform.rotation } };
  },
};

const removeComponent: ToolDefinition = {
  name: 'remove_component',
  description: 'Remove a component and all of its net connections and wires.',
  parameters: {
    type: 'object',
    properties: { componentId: { type: 'string', minLength: 1 } },
    required: ['componentId'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const id = args?.componentId;
    if (!isSafeKey(id) || !Object.hasOwn(ctx.doc.components, id)) return { ok: false, error: `Unknown componentId "${id}".` };
    delete ctx.doc.components[id];
    for (const [nid, net] of Object.entries(ctx.doc.nets)) {
      net.connections = net.connections.filter((c) => c.componentId !== id);
      if (net.connections.length === 0) delete ctx.doc.nets[nid];
    }
    for (const [wid, w] of Object.entries(ctx.doc.wires)) {
      if (w.from.componentId === id || w.to.componentId === id || !ctx.doc.nets[w.netId]) delete ctx.doc.wires[wid];
    }
    return { ok: true, data: { removed: id } };
  },
};

const connectPins: ToolDefinition = {
  name: 'connect_pins',
  description: 'Electrically connect two pins using "componentId.pinId" refs (e.g. "uno.D5" and "driver.ENA"). Creates a net (or extends/merges existing nets) and a wire. Validate pin ids with get_component_spec.',
  parameters: {
    type: 'object',
    properties: {
      from: { type: 'string', minLength: 3, description: 'componentId.pinId' },
      to: { type: 'string', minLength: 3, description: 'componentId.pinId' },
      netId: { type: 'string', minLength: 1, description: 'Optional existing net id to join' },
      color: { type: 'string', minLength: 1, description: 'Optional wire color (e.g. "#ff0000" or "red")' },
    },
    required: ['from', 'to'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const a = parseRef(args?.from);
    const b = parseRef(args?.to);
    if (!a || !b) return { ok: false, error: 'from/to must be "componentId.pinId" strings.' };
    if (args.netId !== undefined && !isSafeKey(args.netId)) {
      return { ok: false, error: `Invalid netId "${String(args.netId)}".` };
    }
    for (const ref of [a, b]) {
      const err = validatePinRef(ctx, ref);
      if (err) return { ok: false, error: err };
    }
    if (a.componentId === b.componentId && a.pinId === b.pinId) return { ok: false, error: 'Cannot connect a pin to itself.' };
    let netIdA = args.netId && Object.hasOwn(ctx.doc.nets, args.netId) ? args.netId : netOfPin(ctx.doc, a);
    let netIdB = netOfPin(ctx.doc, b);
    if (netIdA && netIdB && netIdA !== netIdB) {
      // Merge net B into net A
      const netA = ctx.doc.nets[netIdA];
      const netB = ctx.doc.nets[netIdB];
      for (const c of netB.connections) {
        if (!netA.connections.some((x) => x.componentId === c.componentId && x.pinId === c.pinId)) netA.connections.push(c);
      }
      for (const w of Object.values(ctx.doc.wires)) if (w.netId === netIdB) w.netId = netIdA;
      delete ctx.doc.nets[netIdB];
    } else if (!netIdA && !netIdB) {
      const partA = partOf(ctx, a.componentId);
      const pinA = partA?.electrical.pins.find((p) => p.id === a.pinId);
      const partB = partOf(ctx, b.componentId);
      const pinB = partB?.electrical.pins.find((p) => p.id === b.pinId);
      const isGround = pinA?.role === 'ground' || pinB?.role === 'ground';
      const isPower = pinA?.role === 'power' || pinB?.role === 'power';
      const kind: Net['kind'] = isGround ? 'ground' : isPower ? 'power' : 'signal';
      const nid = typeof args.netId === 'string' && args.netId ? args.netId : nextId('net', ctx.doc.nets);
      ctx.doc.nets[nid] = { id: nid, kind, connections: [a, b] };
      netIdA = nid;
      netIdB = undefined;
    }
    const target = netIdA ?? netIdB!;
    const net = ctx.doc.nets[target];
    for (const ref of [a, b]) {
      if (!net.connections.some((c) => c.componentId === ref.componentId && c.pinId === ref.pinId)) {
        const otherNet = netOfPin(ctx.doc, ref);
        if (otherNet && otherNet !== target) {
          // Move the pin from its old single-pin net if merging is not possible
          removePinFromNet(ctx.doc, otherNet, ref);
        }
        net.connections.push(ref);
      }
    }
    const wireId = nextId('wire', ctx.doc.wires);
    ctx.doc.wires[wireId] = {
      id: wireId,
      netId: target,
      from: a,
      to: b,
      ...(typeof args.color === 'string' && args.color ? { color: args.color } : {}),
    };
    return { ok: true, data: { netId: target, kind: net.kind, connections: net.connections.map((c) => `${c.componentId}.${c.pinId}`) } };
  },
};

const disconnectPin: ToolDefinition = {
  name: 'disconnect_pin',
  description: 'Disconnect a pin from its net (removes the pin from the net and any wires touching it).',
  parameters: {
    type: 'object',
    properties: { pin: { type: 'string', minLength: 3, description: 'componentId.pinId' } },
    required: ['pin'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const ref = parseRef(args?.pin);
    if (!ref) return { ok: false, error: 'pin must be "componentId.pinId".' };
    const nid = netOfPin(ctx.doc, ref);
    if (!nid) return { ok: true, data: { note: 'Pin was not connected.' } };
    removePinFromNet(ctx.doc, nid, ref);
    return { ok: true, data: { disconnected: args.pin, netId: nid } };
  },
};

const writeFirmware: ToolDefinition = {
  name: 'write_firmware',
  description: 'Replace the firmware source files (Arduino C++, MicroPython, CircuitPython, or ESP-IDF depending on the project board and framework). Provide all files using safe relative paths.',
  parameters: {
    type: 'object',
    properties: {
      files: { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
      entry: { type: 'string', minLength: 1 },
      libraries: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
    required: ['files'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    if (!args?.files || typeof args.files !== 'object' || Array.isArray(args.files) || Object.keys(args.files).length === 0) {
      return { ok: false, error: 'files must be a non-empty object mapping filename to source.' };
    }
    const entries = Object.entries(args.files);
    for (const [name, content] of entries) {
      if (!isSafeVfsPath(name)) return { ok: false, error: `Unsafe firmware file path "${name}".` };
      if (typeof content !== 'string') return { ok: false, error: `Firmware file "${name}" must have string contents.` };
    }
    if (args.entry !== undefined && !isSafeVfsPath(args.entry)) {
      return { ok: false, error: `Unsafe firmware entry path "${String(args.entry)}".` };
    }
    ctx.doc.firmware.files = Object.fromEntries(entries) as Record<string, string>;
    ctx.doc.firmware.entry = typeof args.entry === 'string' && args.entry ? args.entry : entries[0][0];
    if (Array.isArray(args.libraries)) ctx.doc.firmware.libraries = args.libraries;
    return { ok: true, data: { entry: ctx.doc.firmware.entry, files: Object.keys(ctx.doc.firmware.files) } };
  },
};

const compileFirmwareTool: ToolDefinition = {
  name: 'compile_firmware',
  description: 'Compile the current firmware with the real arduino-cli toolchain. Returns success, size and structured compile errors.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  mutates: false,
  handler: async (ctx) => {
    const res = await compileFirmware({
      board: ctx.doc.firmware.board,
      files: ctx.doc.firmware.files,
      entry: ctx.doc.firmware.entry,
      libraries: ctx.doc.firmware.libraries,
    });
    return {
      ok: true,
      data: {
        success: res.success,
        sizeBytes: res.sizeBytes,
        artifactFormat: res.artifactFormat,
        diagnostics: res.diagnostics.map(compactDiagnostic),
      },
      diagnostics: res.diagnostics,
    };
  },
};

type SimEnvKey = 'light' | 'temperatureC' | 'humidity' | 'rain' | 'waterLevel' | 'pressureHpa' | 'distanceM';

const SIM_ENV_KEY_LIST: readonly SimEnvKey[] = [
  'light',
  'temperatureC',
  'humidity',
  'rain',
  'waterLevel',
  'pressureHpa',
  'distanceM',
];

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function sensorMatchesEnvKey(key: SimEnvKey, partId: string, behavioralKind: string, sensorParam: string, label: string): boolean {
  const hay = `${partId} ${behavioralKind} ${sensorParam} ${label}`.toLowerCase();
  switch (key) {
    case 'light':
      return sensorParam === 'ldr' || hay.includes('ldr') || hay.includes('bh1750') || hay.includes('photoresistor') || hay.includes('light');
    case 'temperatureC':
      return (
        hay.includes('lm35') ||
        hay.includes('dht11') ||
        hay.includes('dht22') ||
        hay.includes('dht') ||
        hay.includes('bmp280') ||
        hay.includes('bme280') ||
        hay.includes('ds18b20') ||
        hay.includes('temperature') ||
        /\btemp\b/.test(hay)
      );
    case 'humidity':
      return hay.includes('dht11') || hay.includes('dht22') || hay.includes('dht') || hay.includes('bme280') || hay.includes('humidity');
    case 'rain':
      return hay.includes('rain') || hay.includes('water-level') || hay.includes('water_level') || hay.includes('water level');
    case 'waterLevel':
      return sensorParam === 'soil_moisture' || hay.includes('soil') || hay.includes('water-level') || hay.includes('water_level') || hay.includes('water level');
    case 'pressureHpa':
      return hay.includes('bmp280') || hay.includes('bme280') || hay.includes('pressure') || hay.includes('barometer');
    case 'distanceM':
      return behavioralKind === 'hc_sr04' || hay.includes('hc-sr04') || hay.includes('hc_sr04') || hay.includes('ultrasonic') || hay.includes('vl53l0x') || hay.includes('tof') || hay.includes('distance');
  }
}

function envKeyNormalized(key: SimEnvKey, value: number): number {
  switch (key) {
    case 'light':
      return value > 1 ? clamp01(value / 1000) : clamp01(value);
    case 'rain':
    case 'waterLevel':
      return clamp01(value);
    case 'humidity':
      return value > 1 ? clamp01(value / 100) : clamp01(value);
    case 'temperatureC':
      return clamp01((value + 40) / 125);
    case 'pressureHpa':
      return clamp01((value - 300) / 800);
    case 'distanceM':
      return clamp01(value / 4);
  }
}

function matchingSensorsForEnvKey(ctx: ToolContext, key: SimEnvKey): string[] {
  const matches: string[] = [];
  for (const [cid, comp] of Object.entries(ctx.doc.components)) {
    const part = ctx.catalog.get(comp.partId);
    const kind = String(part?.behavioral?.kind ?? '');
    const sensorParam = String(part?.behavioral?.params?.sensor ?? '');
    const label = String((comp as any).label ?? '');
    if (sensorMatchesEnvKey(key, comp.partId, kind, sensorParam, label)) {
      matches.push(cid);
    }
  }
  return matches;
}

function applyEnvValueToComponent(ctx: ToolContext, sim: AvrSimulator, cid: string, value: number, key?: SimEnvKey): boolean {
  const comp = ctx.doc.components[cid];
  const part = comp ? ctx.catalog.get(comp.partId) : undefined;
  const partId = String(comp?.partId ?? '').toLowerCase();
  const kind = String(part?.behavioral?.kind ?? '');
  const simAny = sim as any;
  let applied = false;

  if (key && typeof simAny.setSensorPhysical === 'function') {
    const cidVal =
      key === 'light'
        ? partId.includes('bh1750')
          ? value <= 1
            ? value * 65535
            : value
          : value > 1
            ? clamp01(value / 1000)
            : clamp01(value)
        : value;
    if (simAny.setSensorPhysical(cid, cidVal)) applied = true;
  }

  if (kind === 'hc_sr04' || partId.includes('hc-sr04')) {
    const cm = key === 'distanceM' ? value * 100 : value > 4 ? value : value * 100;
    if (sim.setDistanceCm(cid, Math.max(2, Math.min(400, cm)))) applied = true;
    return applied;
  }

  if (key === 'temperatureC' && partId.includes('lm35')) {
    const volts = Math.max(0, Math.min(5, value * 0.01));
    for (const pin of ['OUT', 'AO', 'S', 'SIG', 'VOUT']) {
      if (sim.setAnalogInput(cid, pin, volts)) {
        applied = true;
        break;
      }
    }
    return applied;
  }

  const norm = key ? envKeyNormalized(key, value) : clamp01(value);
  if (sim.setEnvironmentValue(cid, norm)) applied = true;
  return applied;
}

const runSimulationTool: ToolDefinition = {
  name: 'run_simulation',
  description: 'Compile (if needed) and run the firmware on the headless simulator (AVR avr8js, RP2040 rp2040js, or ESP32 QEMU serial-only when available). Optionally inject timed digital inputs, environment changes (per-component or global keys like light/temperatureC/humidity/rain/waterLevel/pressureHpa/distanceM), button presses, motor stalls, and faults at exact simulated times (atMs). Returns timestamped serial output, eventsApplied, timeline snapshots, and actuator/display/power state.',
  parameters: {
    type: 'object',
    properties: {
      durationMs: { type: 'number', minimum: 10, maximum: 5000, description: 'How long to run, in simulated milliseconds (default 800, min 10, max 5000)' },
      inputs: {
        type: 'array',
        description: 'Digital input injections',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number', minimum: 0 },
            componentId: { type: 'string', minLength: 1 },
            pinId: { type: 'string', minLength: 1 },
            value: { type: 'number', enum: [0, 1], description: '0 or 1 logic level on the component pin' },
          },
          required: ['atMs', 'componentId', 'pinId', 'value'],
          additionalProperties: false,
        },
      },
      stalls: {
        type: 'array',
        description: 'Mechanical stall events for motors/pumps (T3 coupled power model)',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number', minimum: 0 },
            componentId: { type: 'string', minLength: 1 },
            stalled: { type: 'boolean' },
          },
          required: ['atMs', 'componentId', 'stalled'],
          additionalProperties: false,
        },
      },
      environment: {
        type: 'object',
        description: 'Initial (t=0) physical environment readings for generic IoT sensors: componentId → normalized 0..1 (soil moisture 0=dry/1=wet, light 0=dark/1=bright, gas 0=clean/1=high)',
        additionalProperties: { type: 'number', minimum: 0, maximum: 1 },
      },
      arenaEnvironment: {
        type: 'object',
        description: 'Optional arena environment defaults applied at t=0 (light, temperatureC, humidity, pressureHpa, distanceM, water).',
        additionalProperties: true,
      },
      envEvents: {
        type: 'array',
        description: 'Timed environment stimulus events applied at exact simulated time atMs.',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number', minimum: 0 },
            componentId: { type: 'string', minLength: 1 },
            key: { type: 'string', enum: [...SIM_ENV_KEY_LIST] },
            value: { type: 'number' },
          },
          required: ['atMs', 'value'],
          additionalProperties: false,
        },
      },
      buttonEvents: {
        type: 'array',
        description: 'Timed push-button press/release events applied at exact simulated time atMs.',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number', minimum: 0 },
            componentId: { type: 'string', minLength: 1 },
            pressed: { type: 'boolean' },
          },
          required: ['atMs', 'componentId', 'pressed'],
          additionalProperties: false,
        },
      },
      faultEvents: {
        type: 'array',
        description: 'Timed fault-injection events applied at exact simulated time atMs.',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number', minimum: 0 },
            componentId: { type: 'string', minLength: 1 },
            type: { type: 'string', enum: ['open', 'short_gnd', 'stuck', 'rail_sag', 'stall', 'clear'] },
            value: { type: 'number' },
          },
          required: ['atMs', 'componentId', 'type'],
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: async (ctx, args) => {
    const fwAny = ctx.doc.firmware as any;
    const compiled = await compileFirmware({
      board: ctx.doc.firmware.board,
      files: ctx.doc.firmware.files,
      entry: ctx.doc.firmware.entry,
      libraries: ctx.doc.firmware.libraries,
      boardInstanceId: fwAny.activeBoardId,
      language: 'cpp',
      framework: ctx.doc.firmware.framework,
      vfs: !!fwAny.vfs || Object.keys(ctx.doc.firmware.files ?? {}).some((k) => k.includes('/')),
    });
    if (!compiled.success) {
      return { ok: false, error: 'Firmware failed to compile.', data: { diagnostics: compiled.diagnostics.map(compactDiagnostic) }, diagnostics: compiled.diagnostics };
    }
    if (!compiled.hexBase64 && compiled.binBase64 && ctx.doc.firmware.board === 'raspberry-pi-pico') {
      // RP2040 in-browser emulation (rp2040js + vendored bootrom)
      const bin = new Uint8Array(Buffer.from(compiled.binBase64, 'base64'));
      const rp = new Rp2040Simulator(ctx.doc, ctx.catalog, bin);
      const duration = Math.max(10, Math.min(5000, Number(args?.durationMs ?? 800)));
      const inputs = Array.isArray(args?.inputs) ? [...args.inputs].sort((a: any, b: any) => a.atMs - b.atMs) : [];
      let now = 0;
      for (const inp of inputs) {
        const at = Math.max(0, Math.min(duration, Number(inp.atMs ?? 0)));
        if (at > now) {
          rp.runMs(at - now);
          now = at;
        }
        rp.setDigitalInput(String(inp.componentId), String(inp.pinId), Number(inp.value) ? 1 : 0);
      }
      if (duration > now) rp.runMs(duration - now);
      const rst = rp.state();
      return {
        ok: true,
        data: {
          runtime: 'rp2040',
          timeMs: rst.timeMs,
          serial: rst.serial.slice(-1200),
          leds: rst.leds,
          buzzers: rst.buzzers,
          servos: {},
          motors: rst.motors,
          displays: {},
          eventsApplied: [],
          timeline: [],
          serialLines: [],
        },
      };
    }
    if (!compiled.hexBase64) {
      // ESP32 (binary) firmware: run real firmware under Espressif QEMU (qemu-system-xtensa).
      const qemu = detectQemu();
      if (!qemu.available) {
        return {
          ok: false,
          error: `Firmware compiled (${compiled.sizeBytes ?? '?'} bytes, ${compiled.artifactFormat ?? 'bin'}) but ESP32 emulation requires the QEMU worker (qemu-system-xtensa not installed).`,
          data: { compiled: true, sizeBytes: compiled.sizeBytes, artifactFormat: compiled.artifactFormat, qemu },
        };
      }
      if (compiled.binBase64 && compiled.esp32BootloaderBase64 && compiled.esp32PartitionsBase64) {
        const flashImage = mergeEsp32FlashImage({
          bootloader: new Uint8Array(Buffer.from(compiled.esp32BootloaderBase64, 'base64')),
          partitions: new Uint8Array(Buffer.from(compiled.esp32PartitionsBase64, 'base64')),
          ...(compiled.esp32BootApp0Base64 ? { bootApp0: new Uint8Array(Buffer.from(compiled.esp32BootApp0Base64, 'base64')) } : {}),
          app: new Uint8Array(Buffer.from(compiled.binBase64, 'base64')),
        });
        const rt = new Esp32QemuRuntime({ flashImage, qemuBin: qemu.binary });
        try {
          rt.start();
          const booted = await rt.waitForBoot(12000);
          const early = rt.readSerial();
          if (early.includes('Guru Meditation Error')) {
            return {
              ok: false,
              error:
                'ESP32 firmware crashed under QEMU (the emulated ESP32 has no Wi-Fi/BT radio; use a no-Wi-Fi sketch such as esp32-blink-button for simulation).',
              data: { runtime: 'esp32-qemu', crashed: true, serial: early.slice(-900) },
            };
          }
          const waitMs = Math.min(1800, Math.max(500, Number(args?.durationMs ?? 900)));
          await rt.runFor(waitMs);
          const serial = rt.readSerial();
          if (!booted) {
            return {
              ok: false,
              error: 'ESP32 firmware did not produce ROM/bootloader output within 12 s under QEMU.',
              data: { runtime: 'esp32-qemu', serial: serial.slice(-1200), qemu },
            };
          }
          return {
            ok: true,
            data: {
              runtime: 'esp32-qemu',
              timeMs: Math.round(rt.elapsedMs()),
              serial: serial.slice(-1600),
              leds: {},
              buzzers: {},
              servos: {},
              motors: {},
              displays: {},
              note: 'ESP32 QEMU runs the real firmware binary and captures UART0 serial; external GPIO peripherals are not bridged to virtual devices.',
            },
          };
        } finally {
          rt.close();
        }
      }
      return {
        ok: false,
        error: 'ESP32 firmware compiled but the bootloader/partition images needed for QEMU are missing.',
        data: { compiled: true, sizeBytes: compiled.sizeBytes, artifactFormat: compiled.artifactFormat, qemu },
      };
    }
    const hexStr = Buffer.from(compiled.hexBase64, 'base64').toString('utf8');
    const sim = new AvrSimulator(ctx.doc, ctx.catalog, hexStr);
    const duration = Math.max(10, Math.min(5000, Number(args?.durationMs ?? 800)));

    // 1. Honor arena.environment defaults if passed (or authored on doc.build.arena.environment).
    const arenaEnv =
      ((args as any)?.arenaEnvironment && typeof (args as any).arenaEnvironment === 'object' ? (args as any).arenaEnvironment : undefined) ??
      ((args as any)?.arena?.environment && typeof (args as any).arena.environment === 'object' ? (args as any).arena.environment : undefined) ??
      ((ctx.doc as any)?.build?.arena?.environment && typeof (ctx.doc as any).build.arena.environment === 'object'
        ? (ctx.doc as any).build.arena.environment
        : undefined);
    const applyGlobalKey = (key: SimEnvKey, value: number): string[] => {
      const targets = matchingSensorsForEnvKey(ctx, key);
      const simAny = sim as any;
      let keyLevelApplied = false;
      if (typeof simAny.setSensorPhysical === 'function') {
        try {
          const globalKey = key === 'light' && value > 1 ? 'lux' : key;
          if (simAny.setSensorPhysical(globalKey, value)) keyLevelApplied = true;
        } catch {
          // ignore signature mismatch
        }
      }
      const appliedIds: string[] = [];
      for (const cid of targets) {
        if (applyEnvValueToComponent(ctx, sim, cid, value, key)) appliedIds.push(cid);
      }
      if (keyLevelApplied && appliedIds.length === 0) return [key];
      return appliedIds;
    };
    if (arenaEnv) {
      if (typeof arenaEnv.light === 'number') applyGlobalKey('light', arenaEnv.light);
      if (typeof arenaEnv.temperatureC === 'number') applyGlobalKey('temperatureC', arenaEnv.temperatureC);
      if (typeof arenaEnv.humidity === 'number') applyGlobalKey('humidity', arenaEnv.humidity);
      if (typeof arenaEnv.pressureHpa === 'number') applyGlobalKey('pressureHpa', arenaEnv.pressureHpa);
      if (typeof arenaEnv.distanceM === 'number') applyGlobalKey('distanceM', arenaEnv.distanceM);
      if (arenaEnv.water && typeof arenaEnv.water === 'object') {
        if (typeof arenaEnv.water.rain === 'number') applyGlobalKey('rain', arenaEnv.water.rain);
        if (arenaEnv.water.enabled && typeof arenaEnv.water.levelM === 'number') {
          applyGlobalKey('waterLevel', clamp01(arenaEnv.water.levelM));
        }
      }
    }

    // 2. Apply explicit t=0 environment map on top of arena defaults.
    const env = (args as any)?.environment;
    if (env && typeof env === 'object') {
      for (const [cid, raw] of Object.entries(env)) sim.setEnvironmentValue(String(cid), Number(raw));
    }

    // 3. Collect and sort ALL timed events (inputs, stalls, envEvents, buttonEvents, faultEvents) by atMs.
    type AppliedEvent = {
      atMs: number;
      kind: 'input' | 'stall' | 'env' | 'button' | 'fault';
      target: string;
      key?: SimEnvKey;
      componentIds?: string[];
      value?: number | boolean | string;
      applied: boolean;
      detail?: string;
    };
    type ScheduledEvent = { atMs: number; order: number; label: string; apply: () => AppliedEvent };
    const events: ScheduledEvent[] = [];
    let order = 0;

    for (const inp of Array.isArray(args?.inputs) ? args.inputs : []) {
      const atMs = Math.max(0, Math.min(duration, Number(inp.atMs ?? 0)));
      const componentId = String(inp.componentId);
      const pinId = String(inp.pinId);
      const value = Number(inp.value) ? 1 : 0;
      events.push({
        atMs,
        order: order++,
        label: `input ${componentId}.${pinId}=${value}`,
        apply: () => {
          const applied = sim.setDigitalInput(componentId, pinId, value);
          return { atMs, kind: 'input', target: `${componentId}.${pinId}`, componentIds: [componentId], value, applied };
        },
      });
    }
    for (const st of Array.isArray(args?.stalls) ? args.stalls : []) {
      const atMs = Math.max(0, Math.min(duration, Number(st.atMs ?? 0)));
      const componentId = String(st.componentId);
      const stalled = !!st.stalled;
      events.push({
        atMs,
        order: order++,
        label: `stall ${componentId}=${stalled}`,
        apply: () => {
          const applied = sim.setMotorStall(componentId, stalled);
          return { atMs, kind: 'stall', target: componentId, componentIds: [componentId], value: stalled, applied };
        },
      });
    }
    for (const ee of Array.isArray((args as any)?.envEvents) ? (args as any).envEvents : []) {
      const atMs = Math.max(0, Math.min(duration, Number(ee.atMs ?? 0)));
      const value = Number(ee.value);
      const key = typeof ee.key === 'string' && SIM_ENV_KEY_LIST.includes(ee.key as SimEnvKey) ? (ee.key as SimEnvKey) : undefined;
      const componentId = typeof ee.componentId === 'string' && ee.componentId.trim() ? ee.componentId.trim() : undefined;
      const target = componentId ?? key ?? 'unknown';
      events.push({
        atMs,
        order: order++,
        label: `env ${target}=${value}`,
        apply: () => {
          if (componentId) {
            const applied = applyEnvValueToComponent(ctx, sim, componentId, value, key);
            return {
              atMs,
              kind: 'env',
              target: componentId,
              ...(key ? { key } : {}),
              componentIds: [componentId],
              value,
              applied,
            };
          }
          if (key) {
            const ids = applyGlobalKey(key, value);
            return {
              atMs,
              kind: 'env',
              target: key,
              key,
              componentIds: ids,
              value,
              applied: ids.length > 0,
              ...(ids.length === 0 ? { detail: `No matching sensor for key "${key}"` } : {}),
            };
          }
          return { atMs, kind: 'env', target, value, applied: false, detail: 'Missing componentId and key' };
        },
      });
    }
    for (const be of Array.isArray((args as any)?.buttonEvents) ? (args as any).buttonEvents : []) {
      const atMs = Math.max(0, Math.min(duration, Number(be.atMs ?? 0)));
      const componentId = String(be.componentId);
      const pressed = !!be.pressed;
      events.push({
        atMs,
        order: order++,
        label: `button ${componentId}=${pressed ? 'pressed' : 'released'}`,
        apply: () => {
          const applied = sim.pressButton(componentId, pressed);
          return { atMs, kind: 'button', target: componentId, componentIds: [componentId], value: pressed, applied };
        },
      });
    }
    for (const fe of Array.isArray((args as any)?.faultEvents) ? (args as any).faultEvents : []) {
      const atMs = Math.max(0, Math.min(duration, Number(fe.atMs ?? 0)));
      const componentId = String(fe.componentId);
      const faultType = String(fe.type) as 'open' | 'short_gnd' | 'stuck' | 'rail_sag' | 'stall' | 'clear';
      const value = fe.value !== undefined ? Number(fe.value) : undefined;
      events.push({
        atMs,
        order: order++,
        label: `fault ${componentId}=${faultType}`,
        apply: () => {
          const simAny = sim as any;
          let applied = false;
          if (faultType === 'clear') {
            if (typeof simAny.setFault === 'function') {
              applied = !!simAny.setFault(componentId, null) || applied;
            }
            if (sim.setMotorStall(componentId, false)) applied = true;
            return { atMs, kind: 'fault', target: componentId, componentIds: [componentId], value: 'clear', applied };
          }
          if (faultType === 'stall') {
            applied = sim.setMotorStall(componentId, true);
          }
          if (typeof simAny.setFault === 'function') {
            const spec = value !== undefined ? { type: faultType, value } : { type: faultType };
            if (simAny.setFault(componentId, spec)) applied = true;
          }
          return {
            atMs,
            kind: 'fault',
            target: componentId,
            componentIds: [componentId],
            value: faultType,
            applied,
            ...(!applied ? { detail: 'setFault unavailable on simulator or component unsupported' } : {}),
          };
        },
      });
    }
    events.sort((a, b) => a.atMs - b.atMs || a.order - b.order);

    // 4. Step loop with accurate timestamped serial capture, power min/max tracking, and timeline snapshots.
    const eventsApplied: AppliedEvent[] = [];
    const serialLines: Array<{ atMs: number; text: string }> = [];
    type TimelineEntry = {
      atMs: number;
      pins: Record<string, number>;
      leds: Record<string, number>;
      rgbLeds?: Record<string, { r: number; g: number; b: number }>;
      buzzers: Record<string, { on: boolean; freqHz: number }>;
      relays: Record<string, { on: boolean }>;
      motors: Record<string, { speed: number; duty: number; direction: number }>;
      sensors: Record<string, { value: number; unit?: string; label?: string }>;
      railV?: number;
      currentA?: number;
      brownoutCount?: number;
      event?: string;
    };
    const timeline: TimelineEntry[] = [];
    let serialLineBuf = '';
    let seenSerialLen = 0;
    let minRailV = Infinity;
    let maxRailV = -Infinity;
    let maxCurrentA = 0;
    let brownout = false;
    const sampleStepMs = 25;
    const timelineIntervalMs = Math.max(50, Math.round(duration / 30));
    let nextTimelineAtMs = 0;

    const flushSerial = (atMs: number, forceFlush = false) => {
      const full = sim.readSerial();
      if (full.length > seenSerialLen) {
        const chunk = full.slice(seenSerialLen);
        seenSerialLen = full.length;
        serialLineBuf += chunk;
        let nl = serialLineBuf.indexOf('\n');
        while (nl >= 0) {
          const line = serialLineBuf.slice(0, nl).replace(/\r$/, '');
          if (line.length > 0) serialLines.push({ atMs: Math.round(atMs * 100) / 100, text: line });
          serialLineBuf = serialLineBuf.slice(nl + 1);
          nl = serialLineBuf.indexOf('\n');
        }
      }
      if (forceFlush && serialLineBuf.trim().length > 0) {
        serialLines.push({ atMs: Math.round(atMs * 100) / 100, text: serialLineBuf.replace(/\r$/, '') });
        serialLineBuf = '';
      }
    };

    const recordPowerAndSample = (atMs: number, eventLabel?: string) => {
      const st = sim.state() as any;
      if (st.power) {
        minRailV = Math.min(minRailV, st.power.railV);
        maxRailV = Math.max(maxRailV, st.power.railV);
        maxCurrentA = Math.max(maxCurrentA, st.power.currentA);
        if (st.power.brownoutCount > 0) brownout = true;
        for (const pe of st.power.events ?? []) {
          minRailV = Math.min(minRailV, pe.railV);
          maxCurrentA = Math.max(maxCurrentA, pe.currentA);
        }
      }
      const entry: TimelineEntry = {
        atMs: Math.round(atMs * 100) / 100,
        pins: { ...(st.pins ?? {}) },
        leds: { ...(st.leds ?? {}) },
        ...(st.rgbLeds ? { rgbLeds: { ...st.rgbLeds } } : {}),
        buzzers: { ...(st.buzzers ?? {}) },
        relays: { ...(st.relays ?? {}) },
        motors: { ...(st.motors ?? {}) },
        sensors: { ...(st.sensors ?? {}) },
        ...(st.power
          ? {
              railV: st.power.railV,
              currentA: st.power.currentA,
              brownoutCount: st.power.brownoutCount,
            }
          : {}),
        ...(eventLabel ? { event: eventLabel } : {}),
      };
      if (eventLabel || timeline.length < 80) timeline.push(entry);
    };

    const advanceTo = (targetMs: number, nowRef: { now: number }) => {
      while (nowRef.now < targetMs) {
        const dt = Math.min(sampleStepMs, targetMs - nowRef.now);
        sim.runMs(dt);
        nowRef.now += dt;
        flushSerial(nowRef.now);
        if (nowRef.now >= nextTimelineAtMs || nowRef.now === targetMs) {
          recordPowerAndSample(nowRef.now);
          while (nextTimelineAtMs <= nowRef.now) nextTimelineAtMs += timelineIntervalMs;
        }
      }
    };

    const clock = { now: 0 };
    for (const ev of events) {
      if (ev.atMs > clock.now) {
        advanceTo(ev.atMs, clock);
      }
      const applied = ev.apply();
      eventsApplied.push(applied);
      recordPowerAndSample(clock.now, ev.label);
    }
    if (duration > clock.now) {
      advanceTo(duration, clock);
    }
    flushSerial(clock.now, true);

    const st = sim.state() as any;
    if (st.power) {
      minRailV = Math.min(minRailV, st.power.railV);
      maxRailV = Math.max(maxRailV, st.power.railV);
      maxCurrentA = Math.max(maxCurrentA, st.power.currentA);
      if (st.power.brownoutCount > 0) brownout = true;
    }
    if (timeline.length === 0 || timeline[timeline.length - 1].atMs !== Math.round(st.timeMs * 100) / 100) {
      recordPowerAndSample(st.timeMs);
    }

    const displays: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st.displays ?? {}) as Array<[string, any]>) {
      displays[k] = v.kind === 'lcd' ? { kind: 'lcd', text: v.text } : { kind: 'oled', litPixels: v.litPixels, displayOn: v.displayOn };
    }
    const powerOut = st.power
      ? {
          ...st.power,
          ...(Number.isFinite(minRailV) ? { minRail5V: Math.round(minRailV * 1000) / 1000 } : {}),
          ...(Number.isFinite(maxRailV) ? { maxRail5V: Math.round(maxRailV * 1000) / 1000 } : {}),
          maxCurrentA: Math.round(maxCurrentA * 1000) / 1000,
        }
      : undefined;

    return {
      ok: true,
      data: {
        timeMs: st.timeMs,
        serial: st.serial.slice(-2400),
        serialLines,
        eventsApplied,
        timeline,
        leds: st.leds,
        ...(st.rgbLeds ? { rgbLeds: st.rgbLeds } : {}),
        buzzers: st.buzzers,
        servos: st.servos,
        motors: st.motors,
        relays: st.relays,
        sensors: st.sensors,
        pins: st.pins,
        displays,
        ...(st.faults ? { faults: st.faults } : {}),
        brownout,
        ...(Number.isFinite(minRailV) ? { minRailV: Math.round(minRailV * 1000) / 1000 } : {}),
        ...(Number.isFinite(maxRailV) ? { maxRailV: Math.round(maxRailV * 1000) / 1000 } : {}),
        maxCurrentA: Math.round(maxCurrentA * 1000) / 1000,
        ...(powerOut ? { power: powerOut } : {}),
        state: {
          pins: st.pins,
          leds: st.leds,
          ...(st.rgbLeds ? { rgbLeds: st.rgbLeds } : {}),
          buzzers: st.buzzers,
          servos: st.servos,
          motors: st.motors,
          relays: st.relays,
          sensors: st.sensors,
          displays,
          ...(st.faults ? { faults: st.faults } : {}),
          brownout,
        },
      },
    };
  },
};


// ── 3D-printable CAD tools (manifold-3d watertight kernel) ───────────────────
function summarizeCad(res: any) {
  if (!res.ok) return { ok: false, error: res.error ?? 'CAD generation failed', diagnostics: res.diagnostics ?? [] };
  return {
    ok: true,
    data: {
      kind: res.kind,
      printability: res.printability,
      dfm: res.dfm,
      extra: res.extra,
      diagnostics: res.diagnostics,
    },
    diagnostics: res.diagnostics ?? [],
  };
}

function recordCadPlan(ctx: ToolContext, kind: string, options: Record<string, unknown>) {
  const build = ((ctx.doc as any).build ??= {});
  const cad = Array.isArray(build.cad) ? build.cad : [];
  const idx = cad.findIndex((c: any) => c.kind === kind);
  const entry = { kind, options };
  if (idx >= 0) cad[idx] = entry;
  else cad.push(entry);
  build.cad = cad;
}

const generateChassisTool: ToolDefinition = {
  name: 'generate_chassis',
  description: 'Generate a watertight 3D-printable rover baseplate/chassis fitted under the placed electronics using manifold-3d (holes for mounting frames, corner M3 holes, wire slots, rounded corners).',
  parameters: {
    type: 'object',
    properties: {
      thicknessMm: { type: 'number', minimum: 0.5, description: 'Plate thickness in mm (min 2.5, default 3)' },
      marginMm: { type: 'number', minimum: 0, description: 'Margin around components in mm (default 8)' },
      filletMm: { type: 'number', minimum: 0, description: 'Corner fillet radius in mm (default 6)' },
      slotCount: { type: 'integer', minimum: 0, description: 'Wire routing slots (default 2)' },
      holeDiameterMm: { type: 'number', minimum: 0.5, description: 'Corner mounting hole diameter in mm (default 3.2)' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const cutouts = (ctx.doc as any).build?.cadCutouts;
    const options = {
      thicknessMm: 3,
      marginMm: 8,
      filletMm: 6,
      slotCount: 2,
      holeDiameterMm: 3.2,
      ...args,
      ...(Array.isArray(cutouts) && cutouts.length ? { cutouts } : {}),
    };
    const res = generateCad(ctx.doc, ctx.catalog, 'plate', options);
    if (res.ok) recordCadPlan(ctx, 'plate', options);
    return summarizeCad(res);
  },
};

const generateEnclosureTool: ToolDefinition = {
  name: 'generate_enclosure',
  description: 'Generate a watertight 3D-printable snap/screw enclosure box + separate lid around the placed electronics with FDM wall thickness, clearance, screw bosses, ventilation slots and USB cutout.',
  parameters: {
    type: 'object',
    properties: {
      wallMm: { type: 'number', minimum: 0.5, description: 'Wall thickness in mm (>= 2.0, default 2.4)' },
      marginMm: { type: 'number', minimum: 0, description: 'Margin around components in mm (default 8)' },
      clearanceMm: { type: 'number', minimum: 0, description: 'Fit clearance in mm (default 0.3)' },
      ventCount: { type: 'integer', minimum: 0, description: 'Ventilation slots per wall (default 4)' },
      filletMm: { type: 'number', minimum: 0, description: 'Corner fillet radius in mm (default 5)' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const cutouts = (ctx.doc as any).build?.cadCutouts;
    const options = {
      wallMm: 2.4,
      marginMm: 8,
      clearanceMm: 0.3,
      ventCount: 4,
      filletMm: 5,
      multiPart: true,
      ...args,
      ...(Array.isArray(cutouts) && cutouts.length ? { cutouts } : {}),
    };
    const res = generateCad(ctx.doc, ctx.catalog, 'enclosure', options);
    if (res.ok) recordCadPlan(ctx, 'enclosure', options);
    return summarizeCad(res);
  },
};

const addMountForPartTool: ToolDefinition = {
  name: 'add_mount_for_part',
  description: 'Generate a 3D-printable mount matched to a placed part: PCB standoffs aligned to board mounting holes, or brackets for a TT motor, SG90 servo or HC-SR04 ultrasonic sensor.',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic'], description: 'Mount type' },
      targetComponentId: { type: 'string', minLength: 1, description: 'Component instance id (defaults to first board or selected part)' },
      pillarHeightMm: { type: 'number', minimum: 1, description: 'Standoff pillar height in mm' },
      holeDiameterMm: { type: 'number', minimum: 0.5, description: 'Screw hole diameter in mm' },
      thicknessMm: { type: 'number', minimum: 0.5, description: 'Bracket wall thickness in mm' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const kind = args.kind ?? 'standoffs';
    const target = args.targetComponentId ?? Object.entries(ctx.doc.components).find(([, c]) => ctx.catalog.get(c.partId)?.electrical.boardRules)?.[0] ?? Object.keys(ctx.doc.components)[0];
    const options: Record<string, number | string | boolean> = {
      ...args,
      ...(target ? { targetComponentId: target } : {}),
      ...(kind === 'standoffs' ? { multiPart: true } : {}),
    };
    const res = generateCad(ctx.doc, ctx.catalog, kind, options);
    if (res.ok) recordCadPlan(ctx, kind, options);
    return summarizeCad(res);
  },
};

const addCadCutoutTool: ToolDefinition = {
  name: 'add_cutout',
  description: 'Record a printable cutout (USB port, ventilation grille, cable pass-through) for the CAD enclosure/chassis plan.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      target: { type: 'string', enum: ['enclosure', 'plate'] },
      widthMm: { type: 'number', minimum: 0.1 },
      heightMm: { type: 'number', minimum: 0.1 },
      depthMm: { type: 'number', minimum: 0.1 },
      xMm: { type: 'number' },
      zMm: { type: 'number' },
    },
    required: ['name'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const build = ((ctx.doc as any).build ??= {});
    const cutouts = Array.isArray(build.cadCutouts) ? build.cadCutouts : [];
    cutouts.push({ name: args.name, target: args.target ?? 'enclosure', widthMm: args.widthMm ?? 14, heightMm: args.heightMm ?? 6, depthMm: args.depthMm ?? 4, xMm: args.xMm, zMm: args.zMm });
    build.cadCutouts = cutouts;
    return { ok: true, data: { cutout: cutouts[cutouts.length - 1], totalCutouts: cutouts.length } };
  },
};

const autoArrangeForChassisTool: ToolDefinition = {
  name: 'auto_arrange_for_chassis',
  description: 'Neatly arrange all placed components in a compact grid on the Z=0 build plane (XY workbench) so they fit a 3D-printable chassis.',
  parameters: {
    type: 'object',
    properties: {
      spacingMm: { type: 'number', minimum: 0, description: 'Gap between parts in mm (default 10)' },
      columns: { type: 'integer', minimum: 1, maximum: 50, description: 'Number of columns (default auto)' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const spacing = Number(args.spacingMm ?? 10);
    const entries = Object.entries(ctx.doc.components).map(([id, comp]) => {
      const part = ctx.catalog.get(comp.partId);
      const bbox = part?.mechanical.bbox ?? [40, 30, 12];
      return { id, comp, w: bbox[0], d: bbox[1], h: bbox[2] };
    });
    if (entries.length === 0) return { ok: true, data: { arranged: 0 } };
    const cols = Math.max(1, Math.round(Number(args.columns ?? Math.ceil(Math.sqrt(entries.length)))));
    let rowY = 0;
    let maxRowD = 0;
    const placed: Array<{ id: string; x: number; y: number }> = [];
    for (let i = 0; i < entries.length; i += cols) {
      const row = entries.slice(i, i + cols);
      const totalW = row.reduce((s, e) => s + e.w, 0) + spacing * (row.length - 1);
      let x = -totalW / 2;
      const rowD = Math.max(...row.map((e) => e.d));
      for (const e of row) {
        const cx = Math.round((x + e.w / 2) * 10) / 10;
        const cy = Math.round((rowY + rowD / 2) * 10) / 10;
        e.comp.transform.position = [cx, cy, 0];
        placed.push({ id: e.id, x: cx, y: cy });
        x += e.w + spacing;
      }
      rowY += rowD + spacing;
      maxRowD = Math.max(maxRowD, rowD);
    }
    return { ok: true, data: { arranged: placed.length, positions: placed, footprintMm: [Math.round(rowY * 10) / 10, maxRowD] } };
  },
};

const runPrintabilityCheckTool: ToolDefinition = {
  name: 'run_printability_check',
  description: 'Run the deterministic manifold-3d printability check (watertightness, min wall, fit tolerance, flat base, printer bed size) for a printable part.',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['plate', 'enclosure', 'standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic'] },
      options: { type: 'object', additionalProperties: true },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const kind = args.kind ?? 'enclosure';
    const defaults =
      kind === 'plate'
        ? { thicknessMm: 3, marginMm: 8 }
        : kind === 'enclosure'
          ? { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, multiPart: true }
          : kind === 'standoffs'
            ? { thicknessMm: 3, multiPart: true }
            : { thicknessMm: 3 };
    const res = generateCad(ctx.doc, ctx.catalog, kind, { ...defaults, ...(args.options ?? {}) });
    const result = summarizeCad(res) as any;
    if (result.ok) {
      const critical = (res.diagnostics ?? []).filter((d) => d.severity === 'error');
      result.ok = critical.length === 0;
      if (critical.length > 0) result.error = critical.map((d) => d.title).join('; ');
    }
    return result;
  },
};

const FMEA_FAULT_IDS = [
  'open_ground',
  'power_ground_short',
  'floating_sensor_net',
  'missing_led_resistor',
  'reversed_overvoltage_supply',
  'regulator_overload',
  'brownout_battery_sag',
] as const;

const FMEA_SCENARIOS = ['idle', 'motor_start', 'motor_stall', 'wifi_burst'] as const;

const runFmeaTool: ToolDefinition = {
  name: 'run_fmea',
  description: 'Run a deterministic, non-mutating fault-injection FMEA matrix (7 standard faults) against the project using ERC and power-budget verifiers. Returns summary KPIs (detectionCoveragePct, maxRpn, meanRpn), full report rows, and Markdown report.',
  parameters: {
    type: 'object',
    properties: {
      faultIds: {
        type: 'array',
        items: { type: 'string', enum: [...FMEA_FAULT_IDS] },
        description: 'Optional subset of fault IDs to inject (defaults to all 7 standard faults)',
      },
      scenarios: {
        type: 'array',
        items: { type: 'string', enum: [...FMEA_SCENARIOS] },
        description: 'Optional power-budget scenarios to evaluate',
      },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: (ctx, args) => {
    const faultIds = Array.isArray(args?.faultIds)
      ? (args.faultIds.filter((id: unknown) => typeof id === 'string' && (FMEA_FAULT_IDS as readonly string[]).includes(id)) as FaultId[])
      : undefined;
    const scenarios = Array.isArray(args?.scenarios)
      ? (args.scenarios.filter((s: unknown) => typeof s === 'string' && (FMEA_SCENARIOS as readonly string[]).includes(s)) as Array<typeof FMEA_SCENARIOS[number]>)
      : undefined;
    const report = runFmeaMatrix(ctx.doc, ctx.catalog, {
      ...(faultIds && faultIds.length > 0 ? { faultIds } : {}),
      ...(scenarios && scenarios.length > 0 ? { scenarios } : {}),
    });
    const summary = buildFmeaJsonSummary(report);
    const markdown = formatFmeaMarkdown(report);
    return { ok: true, data: { summary, report, markdown } };
  },
};

export const TOOLS: ToolDefinition[] = [
  getSceneSummary,
  listCatalog,
  getComponentSpec,
  runErcTool,
  simulatePowerTool,
  runFmeaTool,
  readFirmwareTool,
  getBomTool,
  placeComponent,
  moveComponent,
  removeComponent,
  connectPins,
  disconnectPin,
  writeFirmware,
  compileFirmwareTool,
  runSimulationTool,
  generateChassisTool,
  generateEnclosureTool,
  addMountForPartTool,
  addCadCutoutTool,
  autoArrangeForChassisTool,
  runPrintabilityCheckTool,
];

export const TOOL_MAP: Record<string, ToolDefinition> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
