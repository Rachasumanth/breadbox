import type { Diagnostic, Net, PinRef, ProjectDoc } from '@breadbox/schema';
import { verifyProject, simulatePowerBudget, buildNetlist, pinKey } from '@breadbox/verifiers';
import { compileFirmware, detectQemu, mergeEsp32FlashImage, Esp32QemuRuntime } from '@breadbox/sim';
import { AvrSimulator } from '@breadbox/sim/runtime';
import { Rp2040Simulator } from '@breadbox/sim';
import { compactDiagnostic, type ToolContext, type ToolDefinition, type ToolResult } from './types.js';

function parseRef(ref: string): PinRef | undefined {
  if (typeof ref !== 'string') return undefined;
  const idx = ref.indexOf('.');
  if (idx <= 0) return undefined;
  return { componentId: ref.slice(0, idx), pinId: ref.slice(idx + 1) };
}

function partOf(ctx: ToolContext, componentId: string) {
  const comp = ctx.doc.components[componentId];
  if (!comp) return undefined;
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
  let i = 1;
  while (existing[`${prefix}-${i}`]) i++;
  return `${prefix}-${i}`;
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
  description: 'List available catalog parts (optionally filtered by search query or category). Use this to find parts before placing them.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Optional case-insensitive search over id, name, category and summary' },
      category: { type: 'string', description: 'Optional category filter: board, sensor, actuator, display, driver, power, passive, mechanical' },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: (ctx, args) => {
    const q = typeof args?.query === 'string' ? args.query.toLowerCase() : undefined;
    const cat = typeof args?.category === 'string' ? args.category : undefined;
    const parts = ctx.catalog
      .all()
      .filter((p) => (!cat || p.category === cat) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)))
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
    properties: { partId: { type: 'string', description: 'Catalog part id, e.g. "hc-sr04"' } },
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
      const best = offers.sort((a, b) => a.priceMinor - b.priceMinor)[0];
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
      partId: { type: 'string' },
      id: { type: 'string', description: 'Optional component id (must be unique)' },
      label: { type: 'string' },
      position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      rotation: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
    },
    required: ['partId', 'position'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const part = ctx.catalog.get(args?.partId);
    if (!part) return { ok: false, error: `Unknown partId "${args?.partId}". Use list_catalog first.` };
    const id = typeof args.id === 'string' && args.id ? args.id : nextId(part.id.split('-')[0], ctx.doc.components);
    if (ctx.doc.components[id]) return { ok: false, error: `Component id "${id}" already exists.` };
    const pos = Array.isArray(args.position) && args.position.length === 3 ? args.position.map(Number) : [0, 0, 0];
    ctx.doc.components[id] = {
      id,
      partId: part.id,
      ...(args.label ? { label: String(args.label) } : {}),
      transform: {
        position: [pos[0], pos[1], pos[2]] as [number, number, number],
        rotation: Array.isArray(args.rotation) && args.rotation.length === 4 ? args.rotation : [0, 0, 0, 1],
      },
    };
    return { ok: true, data: { componentId: id, partId: part.id, name: part.name } };
  },
};

const moveComponent: ToolDefinition = {
  name: 'move_component',
  description: 'Move (and optionally rotate) an existing component.',
  parameters: {
    type: 'object',
    properties: {
      componentId: { type: 'string' },
      position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      rotation: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
    },
    required: ['componentId', 'position'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const comp = ctx.doc.components[args?.componentId];
    if (!comp) return { ok: false, error: `Unknown componentId "${args?.componentId}".` };
    comp.transform.position = args.position.map(Number) as [number, number, number];
    if (Array.isArray(args.rotation) && args.rotation.length === 4) comp.transform.rotation = args.rotation;
    return { ok: true, data: { componentId: args.componentId, position: comp.transform.position } };
  },
};

const removeComponent: ToolDefinition = {
  name: 'remove_component',
  description: 'Remove a component and all of its net connections and wires.',
  parameters: {
    type: 'object',
    properties: { componentId: { type: 'string' } },
    required: ['componentId'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const id = args?.componentId;
    if (!ctx.doc.components[id]) return { ok: false, error: `Unknown componentId "${id}".` };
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
      from: { type: 'string', description: 'componentId.pinId' },
      to: { type: 'string', description: 'componentId.pinId' },
      netId: { type: 'string', description: 'Optional existing net id to join' },
    },
    required: ['from', 'to'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    const a = parseRef(args?.from);
    const b = parseRef(args?.to);
    if (!a || !b) return { ok: false, error: 'from/to must be "componentId.pinId" strings.' };
    for (const ref of [a, b]) {
      const err = validatePinRef(ctx, ref);
      if (err) return { ok: false, error: err };
    }
    if (a.componentId === b.componentId && a.pinId === b.pinId) return { ok: false, error: 'Cannot connect a pin to itself.' };
    let netIdA = args.netId && ctx.doc.nets[args.netId] ? args.netId : netOfPin(ctx.doc, a);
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
    ctx.doc.wires[wireId] = { id: wireId, netId: target, from: a, to: b };
    return { ok: true, data: { netId: target, kind: net.kind, connections: net.connections.map((c) => `${c.componentId}.${c.pinId}`) } };
  },
};

const disconnectPin: ToolDefinition = {
  name: 'disconnect_pin',
  description: 'Disconnect a pin from its net (removes the pin from the net and any wires touching it).',
  parameters: {
    type: 'object',
    properties: { pin: { type: 'string', description: 'componentId.pinId' } },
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
  description: 'Replace the firmware source files. Provide all files (typically one .ino). Must be valid Arduino C++ for the project board.',
  parameters: {
    type: 'object',
    properties: {
      files: { type: 'object', additionalProperties: { type: 'string' } },
      entry: { type: 'string' },
      libraries: { type: 'array', items: { type: 'string' } },
    },
    required: ['files'],
    additionalProperties: false,
  },
  mutates: true,
  handler: (ctx, args) => {
    if (!args?.files || typeof args.files !== 'object' || Object.keys(args.files).length === 0) {
      return { ok: false, error: 'files must be a non-empty object mapping filename to source.' };
    }
    ctx.doc.firmware.files = args.files;
    ctx.doc.firmware.entry = typeof args.entry === 'string' && args.entry ? args.entry : Object.keys(args.files)[0];
    if (Array.isArray(args.libraries)) ctx.doc.firmware.libraries = args.libraries;
    return { ok: true, data: { entry: ctx.doc.firmware.entry, files: Object.keys(args.files) } };
  },
};

// Cache compiled firmware across tool calls within the agent session
const simCache = new Map<string, string>();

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
    if (res.success && res.hexBase64) simCache.set(ctx.doc.id + ':' + JSON.stringify(ctx.doc.firmware.files), res.hexBase64);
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

const runSimulationTool: ToolDefinition = {
  name: 'run_simulation',
  description: 'Compile (if needed) and run the firmware on the instruction-accurate AVR emulator. Optionally inject digital inputs at times (atMs) to exercise sensors/buttons. Returns serial output and actuator/display state.',
  parameters: {
    type: 'object',
    properties: {
      durationMs: { type: 'number', description: 'How long to run, in simulated milliseconds (default 800, max 5000)' },
      inputs: {
        type: 'array',
        description: 'Digital input injections',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number' },
            componentId: { type: 'string' },
            pinId: { type: 'string' },
            value: { type: 'number', description: '0 or 1 logic level on the component pin' },
          },
          required: ['atMs', 'componentId', 'pinId', 'value'],
        },
      },
      stalls: {
        type: 'array',
        description: 'Mechanical stall events for motors/pumps (T3 coupled power model)',
        items: {
          type: 'object',
          properties: {
            atMs: { type: 'number' },
            componentId: { type: 'string' },
            stalled: { type: 'boolean' },
          },
          required: ['atMs', 'componentId', 'stalled'],
        },
      },
    },
    additionalProperties: false,
  },
  mutates: false,
  handler: async (ctx, args) => {
    const compiled = await compileFirmware({
      board: ctx.doc.firmware.board,
      files: ctx.doc.firmware.files,
      entry: ctx.doc.firmware.entry,
      libraries: ctx.doc.firmware.libraries,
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
          const booted = await rt.waitForSerial(/ESP32 ready|ESP32 weather station ready|WiFi offline/, 12000);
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
              error: 'ESP32 firmware did not reach its boot banner within 12 s under QEMU.',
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
    const hex = Buffer.from(compiled.hexBase64, 'base64').toString('utf8');
    const sim = new AvrSimulator(ctx.doc, ctx.catalog, hex);
    const duration = Math.max(10, Math.min(5000, Number(args?.durationMs ?? 800)));
    const events: Array<{ atMs: number; apply: () => void }> = [];
    for (const inp of Array.isArray(args?.inputs) ? args.inputs : []) {
      events.push({
        atMs: Math.max(0, Math.min(duration, Number(inp.atMs ?? 0))),
        apply: () => sim.setDigitalInput(String(inp.componentId), String(inp.pinId), Number(inp.value) ? 1 : 0),
      });
    }
    for (const st of Array.isArray(args?.stalls) ? args.stalls : []) {
      events.push({
        atMs: Math.max(0, Math.min(duration, Number(st.atMs ?? 0))),
        apply: () => sim.setMotorStall(String(st.componentId), !!st.stalled),
      });
    }
    events.sort((a, b) => a.atMs - b.atMs);
    let now = 0;
    for (const ev of events) {
      if (ev.atMs > now) {
        sim.runMs(ev.atMs - now);
        now = ev.atMs;
      }
      ev.apply();
    }
    if (duration > now) sim.runMs(duration - now);
    const st = sim.state();
    const displays: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st.displays)) {
      displays[k] = v.kind === 'lcd' ? { kind: 'lcd', text: v.text } : { kind: 'oled', litPixels: v.litPixels, displayOn: v.displayOn };
    }
    return {
      ok: true,
      data: {
        timeMs: st.timeMs,
        serial: st.serial.slice(-1200),
        leds: st.leds,
        buzzers: st.buzzers,
        servos: st.servos,
        motors: st.motors,
        displays,
        ...(st.power ? { power: st.power } : {}),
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
      thicknessMm: { type: 'number', description: 'Plate thickness in mm (min 2.5, default 3)' },
      marginMm: { type: 'number', description: 'Margin around components in mm (default 8)' },
      filletMm: { type: 'number', description: 'Corner fillet radius in mm (default 6)' },
      slotCount: { type: 'number', description: 'Wire routing slots (default 2)' },
      holeDiameterMm: { type: 'number', description: 'Corner mounting hole diameter in mm (default 3.2)' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const options = { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2, holeDiameterMm: 3.2, ...args };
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
      wallMm: { type: 'number', description: 'Wall thickness in mm (>= 2.0, default 2.4)' },
      marginMm: { type: 'number', description: 'Margin around components in mm (default 8)' },
      clearanceMm: { type: 'number', description: 'Fit clearance in mm (default 0.3)' },
      ventCount: { type: 'number', description: 'Ventilation slots per wall (default 4)' },
      filletMm: { type: 'number', description: 'Corner fillet radius in mm (default 5)' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const options = { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, ventCount: 4, filletMm: 5, ...args };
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
      targetComponentId: { type: 'string', description: 'Component instance id (defaults to first board or selected part)' },
      pillarHeightMm: { type: 'number', description: 'Standoff pillar height in mm' },
      holeDiameterMm: { type: 'number', description: 'Screw hole diameter in mm' },
      thicknessMm: { type: 'number', description: 'Bracket wall thickness in mm' },
    },
    additionalProperties: false,
  },
  mutates: true,
  handler: async (ctx, args) => {
    const { generateCad } = await import('@breadbox/cad');
    const kind = args.kind ?? 'standoffs';
    const target = args.targetComponentId ?? Object.entries(ctx.doc.components).find(([, c]) => ctx.catalog.get(c.partId)?.electrical.boardRules)?.[0] ?? Object.keys(ctx.doc.components)[0];
    const options: Record<string, number | string> = { ...args, ...(target ? { targetComponentId: target } : {}) };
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
      name: { type: 'string' },
      target: { type: 'string', enum: ['enclosure', 'plate'] },
      widthMm: { type: 'number' },
      heightMm: { type: 'number' },
      depthMm: { type: 'number' },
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
  description: 'Neatly arrange all placed components in a compact grid on the Y=0 build plane so they fit a 3D-printable chassis.',
  parameters: {
    type: 'object',
    properties: {
      spacingMm: { type: 'number', description: 'Gap between parts in mm (default 10)' },
      columns: { type: 'number', description: 'Number of columns (default auto)' },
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
    const defaults = kind === 'plate' ? { thicknessMm: 3, marginMm: 8 } : kind === 'enclosure' ? { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3 } : { thicknessMm: 3 };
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

export const TOOLS: ToolDefinition[] = [
  getSceneSummary,
  listCatalog,
  getComponentSpec,
  runErcTool,
  simulatePowerTool,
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
