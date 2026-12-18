import type { ProjectDoc, Vec3, Net, Wire } from '@breadbox/schema';

export interface TemplateSpec {
  id: string;
  name: string;
  description: string;
  boardPartId: string;
  components: Array<{ id: string; partId: string; label?: string; position: Vec3 }>;
  /** Nets are declared as lists of "componentId.pinId" refs. */
  nets: Array<{ id: string; name?: string; kind: Net['kind']; pins: string[] }>;
  firmware: { entry: string; files: Record<string, string>; libraries: string[] };
}

export function buildProject(spec: TemplateSpec, opts: { id?: string; now?: string } = {}): ProjectDoc {
  const now = opts.now ?? '2026-12-18T00:00:00.000Z';
  const components: ProjectDoc['components'] = {};
  for (const c of spec.components) {
    components[c.id] = {
      id: c.id,
      partId: c.partId,
      ...(c.label ? { label: c.label } : {}),
      transform: { position: c.position, rotation: [0, 0, 0, 1] },
    };
  }
  const nets: ProjectDoc['nets'] = {};
  const wires: ProjectDoc['wires'] = {};
  for (const n of spec.nets) {
    const connections = n.pins.map((p) => {
      const idx = p.indexOf('.');
      return { componentId: p.slice(0, idx), pinId: p.slice(idx + 1) };
    });
    nets[n.id] = { id: n.id, ...(n.name ? { name: n.name } : {}), kind: n.kind, connections };
    for (let i = 1; i < connections.length; i++) {
      const wid = `${n.id}-w${i}`;
      const wire: Wire = { id: wid, netId: n.id, from: connections[0], to: connections[i] };
      wires[wid] = wire;
    }
  }
  return {
    schemaVersion: '0.1',
    id: opts.id ?? `tpl-${spec.id}`,
    meta: {
      name: spec.name,
      description: spec.description,
      ownerId: 'template',
      createdAt: now,
      updatedAt: now,
      rev: 0,
    },
    catalogVersion: '0.1.0',
    components,
    mates: {},
    nets,
    wires,
    firmware: {
      board: spec.boardPartId,
      framework: 'arduino',
      files: spec.firmware.files,
      entry: spec.firmware.entry,
      libraries: spec.firmware.libraries,
    },
    simulation: { environment: 'workbench' },
  };
}
