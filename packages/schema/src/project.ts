import { z } from 'zod';

export const vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
export const quatSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

export type Vec3 = z.infer<typeof vec3Schema>;
export type Quat = z.infer<typeof quatSchema>;

export const pinRefSchema = z.object({
  componentId: z.string().min(1),
  pinId: z.string().min(1),
});
export type PinRef = z.infer<typeof pinRefSchema>;

export const layout2DSchema = z.object({
  x: z.number(),
  y: z.number(),
  rotationDeg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
});
export type Layout2D = z.infer<typeof layout2DSchema>;

export const componentInstanceSchema = z.object({
  id: z.string().min(1),
  partId: z.string().min(1),
  label: z.string().optional(),
  transform: z.object({
    position: vec3Schema,
    rotation: quatSchema,
  }),
  layout2D: layout2DSchema.optional(),
  locked: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type ComponentInstance = z.infer<typeof componentInstanceSchema>;

export const mateSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['fastened', 'revolute', 'slider']),
  a: z.object({ componentId: z.string(), frameId: z.string() }),
  b: z.object({ componentId: z.string(), frameId: z.string() }),
});
export type Mate = z.infer<typeof mateSchema>;

export const netSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  kind: z.enum(['signal', 'power', 'ground']),
  connections: z.array(pinRefSchema),
  locked: z.boolean().optional(),
});
export type Net = z.infer<typeof netSchema>;

export const wireSchema = z.object({
  id: z.string().min(1),
  netId: z.string().min(1),
  from: pinRefSchema,
  to: pinRefSchema,
  waypoints: z.array(vec3Schema).optional(),
  color: z.string().optional(),
});
export type Wire = z.infer<typeof wireSchema>;

export const firmwareSchema = z.object({
  board: z.string().min(1),
  framework: z.enum(['arduino', 'micropython', 'circuitpython', 'esp-idf']).default('arduino'),
  files: z.record(z.string(), z.string()),
  entry: z.string().min(1),
  libraries: z.array(z.string()).default([]),
  vfs: z.boolean().optional(),
  language: z.enum(['cpp', 'python']).optional(),
  activeBoardId: z.string().min(1).optional(),
});
export type Firmware = z.infer<typeof firmwareSchema>;

export const projectDocSchema = z.object({
  schemaVersion: z.literal('0.1'),
  id: z.string().min(1),
  meta: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    ownerId: z.string().default('local'),
    createdAt: z.string(),
    updatedAt: z.string(),
    rev: z.number().int().nonnegative().default(0),
  }),
  catalogVersion: z.string(),
  components: z.record(z.string(), componentInstanceSchema),
  mates: z.record(z.string(), mateSchema).default({}),
  nets: z.record(z.string(), netSchema).default({}),
  wires: z.record(z.string(), wireSchema).default({}),
  firmware: firmwareSchema,
  simulation: z
    .object({
      scenario: z.enum(['idle', 'wifi_burst', 'motor_start', 'motor_stall']).optional(),
      environment: z.enum(['workbench', 'table']).optional(),
    })
    .optional(),
  build: z
    .object({
      plate: z.boolean().optional(),
      enclosure: z
        .object({
          enabled: z.boolean(),
          wallMm: z.number().optional(),
          clearanceMm: z.number().optional(),
        })
        .optional(),
      cad: z.array(z.record(z.string(), z.unknown())).optional(),
      cadCutouts: z.array(z.record(z.string(), z.unknown())).optional(),
      // Simulation arena / battery SoC persisted with the project so agent
      // `configure_sim_arena` changes survive cloud save + reload.
      arena: z.record(z.string(), z.unknown()).optional(),
      initialSoc: z.number().min(0).max(1).optional(),
      // Simulated physical environment for generic IoT sensors (soil moisture, LDR,
      // gas, temperature, etc.): componentId -> normalized 0..1 reading.
      environment: z.record(z.string(), z.number().min(0).max(1)).optional(),
      // Optional procedural rig preset for premade starter assemblies and 3D visuals.
      rigType: z.enum(['traffic-light', 'robot-dog', 'rl-robot-spider', 'smart-dustbin']).optional(),
      // Optional bundled RL policy artifact URLs loaded automatically on Simulate.
      policyUrl: z.string().min(1).optional(),
      policySpecUrl: z.string().min(1).optional(),
      // Concise quick-test guidance shown to users exploring a premade starter.
      quickTestHint: z.string().optional(),
    })
    .optional(),
});

export type ProjectDoc = z.infer<typeof projectDocSchema>;

export interface ValidationIssue {
  path: string;
  message: string;
  code: string;
}

/**
 * Validate a ProjectDoc including referential integrity against a catalog lookup.
 * Returns a list of issues (empty = valid).
 */
export function validateProjectDoc(
  input: unknown,
  getPart?: (partId: string) => { electrical: { pins: Array<{ id: string }> } } | undefined,
): { ok: boolean; doc?: ProjectDoc; issues: ValidationIssue[] } {
  const parsed = projectDocSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
        code: 'SCHEMA',
      })),
    };
  }
  const doc = parsed.data;
  const issues: ValidationIssue[] = [];
  const partCache = new Map<string, { electrical: { pins: Array<{ id: string }> } } | undefined>();
  const get = (partId: string) => {
    if (!getPart) return undefined;
    if (!partCache.has(partId)) partCache.set(partId, getPart(partId));
    return partCache.get(partId);
  };

  const pinExists = (componentId: string, pinId: string): boolean => {
    const comp = doc.components[componentId];
    if (!comp) return false;
    if (!getPart) return true;
    const part = get(comp.partId);
    return !!part && part.electrical.pins.some((p) => p.id === pinId);
  };

  // Components reference known parts
  for (const [cid, comp] of Object.entries(doc.components)) {
    if (getPart && !get(comp.partId)) {
      issues.push({ path: `components.${cid}.partId`, message: `Unknown part "${comp.partId}"`, code: 'UNKNOWN_PART' });
    }
  }

  // Nets: pin refs resolve, a pin belongs to at most one net
  const pinToNet = new Map<string, string>();
  for (const [nid, net] of Object.entries(doc.nets)) {
    if (net.connections.length < 1) {
      issues.push({ path: `nets.${nid}`, message: 'Net has no connections', code: 'EMPTY_NET' });
    }
    const seen = new Set<string>();
    for (const ref of net.connections) {
      const key = `${ref.componentId}:${ref.pinId}`;
      if (!doc.components[ref.componentId]) {
        issues.push({ path: `nets.${nid}`, message: `Unknown component "${ref.componentId}"`, code: 'UNKNOWN_COMPONENT' });
        continue;
      }
      if (!pinExists(ref.componentId, ref.pinId)) {
        issues.push({ path: `nets.${nid}`, message: `Unknown pin "${ref.pinId}" on ${ref.componentId}`, code: 'UNKNOWN_PIN' });
      }
      if (seen.has(key)) {
        issues.push({ path: `nets.${nid}`, message: `Duplicate pin ${key} in net`, code: 'DUPLICATE_PIN' });
      }
      seen.add(key);
      const prev = pinToNet.get(key);
      if (prev && prev !== nid) {
        issues.push({ path: `nets.${nid}`, message: `Pin ${key} appears in nets ${prev} and ${nid}`, code: 'PIN_IN_MULTIPLE_NETS' });
      }
      pinToNet.set(key, nid);
    }
  }

  // Wires reference a net and pins in that net
  for (const [wid, wire] of Object.entries(doc.wires)) {
    const net = doc.nets[wire.netId];
    if (!net) {
      issues.push({ path: `wires.${wid}.netId`, message: `Unknown net "${wire.netId}"`, code: 'UNKNOWN_NET' });
      continue;
    }
    for (const ref of [wire.from, wire.to]) {
      if (!pinExists(ref.componentId, ref.pinId)) {
        issues.push({ path: `wires.${wid}`, message: `Unknown pin ${ref.componentId}:${ref.pinId}`, code: 'UNKNOWN_PIN' });
      }
      const inNet = net.connections.some((c) => c.componentId === ref.componentId && c.pinId === ref.pinId);
      if (!inNet) {
        issues.push({
          path: `wires.${wid}`,
          message: `Wire endpoint ${ref.componentId}:${ref.pinId} is not a member of net ${wire.netId}`,
          code: 'WIRE_NOT_IN_NET',
        });
      }
    }
  }

  // Mates reference existing components/frames
  for (const [mid, mate] of Object.entries(doc.mates)) {
    for (const side of ['a', 'b'] as const) {
      const ref = mate[side];
      if (!doc.components[ref.componentId]) {
        issues.push({ path: `mates.${mid}.${side}`, message: `Unknown component "${ref.componentId}"`, code: 'UNKNOWN_COMPONENT' });
      }
    }
  }

  // Firmware board matches a board component when present
  if (doc.firmware.entry && !(doc.firmware.entry in doc.firmware.files)) {
    issues.push({ path: 'firmware.entry', message: `Entry file "${doc.firmware.entry}" not found in files`, code: 'MISSING_ENTRY' });
  }

  return { ok: issues.length === 0, doc, issues };
}
