import type { ProjectDoc, Vec3, Quat, Layout2D, Net, Wire, Firmware } from '@breadbox/schema';

export interface TemplateComponentSpec {
  id: string;
  partId: string;
  label?: string;
  position: Vec3;
  rotation?: Quat;
  layout2D?: Layout2D;
  locked?: boolean;
  config?: Record<string, unknown>;
}

export interface TemplateSpec {
  id: string;
  name: string;
  description: string;
  boardPartId: string;
  components: TemplateComponentSpec[];
  mates?: ProjectDoc['mates'];
  /** Nets are declared as lists of "componentId.pinId" refs. */
  nets: Array<{ id: string; name?: string; kind: Net['kind']; pins: string[]; color?: string }>;
  firmware: {
    entry: string;
    files: Record<string, string>;
    libraries: string[];
    framework?: Firmware['framework'];
    vfs?: boolean;
    language?: Firmware['language'];
    activeBoardId?: string;
  };
  simulation?: ProjectDoc['simulation'];
  build?: ProjectDoc['build'];
}

export function buildProject(spec: TemplateSpec, opts: { id?: string; now?: string } = {}): ProjectDoc {
  const now = opts.now ?? '2026-12-18T00:00:00.000Z';
  const components: ProjectDoc['components'] = {};
  for (const c of spec.components) {
    components[c.id] = {
      id: c.id,
      partId: c.partId,
      ...(c.label ? { label: c.label } : {}),
      transform: { position: c.position, rotation: c.rotation ?? [0, 0, 0, 1] },
      ...(c.layout2D ? { layout2D: c.layout2D } : {}),
      ...(c.locked !== undefined ? { locked: c.locked } : {}),
      ...(c.config ? { config: c.config } : {}),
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
      const wire: Wire = {
        id: wid,
        netId: n.id,
        from: connections[0],
        to: connections[i],
        ...(n.color ? { color: n.color } : {}),
      };
      wires[wid] = wire;
    }
  }
  const doc: ProjectDoc = {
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
    mates: spec.mates ?? {},
    nets,
    wires,
    firmware: {
      board: spec.boardPartId,
      framework: spec.firmware.framework ?? 'arduino',
      files: { ...spec.firmware.files },
      entry: spec.firmware.entry,
      libraries: [...spec.firmware.libraries],
      ...(spec.firmware.vfs !== undefined ? { vfs: spec.firmware.vfs } : {}),
      ...(spec.firmware.language ? { language: spec.firmware.language } : {}),
      ...(spec.firmware.activeBoardId ? { activeBoardId: spec.firmware.activeBoardId } : {}),
    },
    simulation: spec.simulation ?? { environment: 'workbench' },
  };
  if (spec.build) {
    doc.build = spec.build;
  }
  return doc;
}
