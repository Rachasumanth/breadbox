import * as Y from 'yjs';
import type { ProjectDoc, ComponentInstance, Net, Wire, Mate } from '@breadbox/schema';

export interface CollabMaps {
  meta: Y.Map<any>;
  components: Y.Map<Y.Map<any>>;
  nets: Y.Map<Y.Map<any>>;
  wires: Y.Map<Y.Map<any>>;
  mates: Y.Map<Y.Map<any>>;
  firmware: Y.Map<any>;
  files: Y.Map<string>;
  fileTexts: Y.Map<Y.Text>;
  build: Y.Map<any>;
  simulation: Y.Map<any>;
}

export function getCollabMaps(ydoc: Y.Doc): CollabMaps {
  return {
    meta: ydoc.getMap('meta'),
    components: ydoc.getMap('components'),
    nets: ydoc.getMap('nets'),
    wires: ydoc.getMap('wires'),
    mates: ydoc.getMap('mates'),
    firmware: ydoc.getMap('firmware'),
    files: ydoc.getMap('firmwareFiles'),
    fileTexts: ydoc.getMap('fileTexts'),
    build: ydoc.getMap('build'),
    simulation: ydoc.getMap('simulation'),
  };
}

function syncFileText(ydoc: Y.Doc, texts: Y.Map<Y.Text>, path: string, content: string): void {
  let text = texts.get(path);
  if (!text) {
    text = new Y.Text();
    texts.set(path, text);
  }
  if (text.toString() !== content) {
    ydoc.transact(() => {
      if (text!.length > 0) text!.delete(0, text!.length);
      if (content.length > 0) text!.insert(0, content);
    });
  }
}

function setIfChanged(map: Y.Map<any>, key: string, value: unknown): boolean {
  const prev = map.get(key);
  if (JSON.stringify(prev) === JSON.stringify(value)) return false;
  if (value === undefined) map.delete(key);
  else map.set(key, value);
  return true;
}

function readOptional<T>(map: Y.Map<any>, key: string, fallback: T | undefined): T | undefined {
  const value = map.get(key) as T | null | undefined;
  // Null is an explicit tombstone: an initialized peer must not resurrect a
  // removed optional value from its (possibly stale) base ProjectDoc.
  if (value === undefined) return fallback;
  return value ?? undefined;
}

function writeComponent(map: Y.Map<any>, c: ComponentInstance): void {
  setIfChanged(map, 'id', c.id);
  setIfChanged(map, 'partId', c.partId);
  setIfChanged(map, 'label', c.label);
  setIfChanged(map, 'position', c.transform.position);
  setIfChanged(map, 'rotation', c.transform.rotation);
  setIfChanged(map, 'layout2D', c.layout2D);
  setIfChanged(map, 'locked', c.locked);
  setIfChanged(map, 'config', c.config);
}

function writeNet(map: Y.Map<any>, n: Net): void {
  setIfChanged(map, 'id', n.id);
  setIfChanged(map, 'name', n.name);
  setIfChanged(map, 'kind', n.kind);
  setIfChanged(map, 'connections', n.connections);
  setIfChanged(map, 'locked', n.locked);
}

function writeWire(map: Y.Map<any>, w: Wire): void {
  setIfChanged(map, 'id', w.id);
  setIfChanged(map, 'netId', w.netId);
  setIfChanged(map, 'from', w.from);
  setIfChanged(map, 'to', w.to);
  setIfChanged(map, 'waypoints', w.waypoints);
  setIfChanged(map, 'color', w.color);
}

function writeMate(map: Y.Map<any>, m: Mate): void {
  setIfChanged(map, 'id', m.id);
  setIfChanged(map, 'type', m.type);
  setIfChanged(map, 'a', m.a);
  setIfChanged(map, 'b', m.b);
}

/** Populate a (fresh) Y.Doc from a ProjectDoc. */
export function docToYDoc(doc: ProjectDoc, ydoc: Y.Doc = new Y.Doc()): Y.Doc {
  const m = getCollabMaps(ydoc);
  ydoc.transact(() => {
    setIfChanged(m.meta, 'name', doc.meta.name);
    setIfChanged(m.meta, 'description', doc.meta.description);
    setIfChanged(m.meta, 'updatedAt', doc.meta.updatedAt);
    setIfChanged(m.build, 'value', doc.build ?? null);
    setIfChanged(m.simulation, 'value', doc.simulation ?? null);
    for (const [id, c] of Object.entries(doc.components)) {
      const cm = new Y.Map<any>();
      writeComponent(cm, c);
      m.components.set(id, cm);
    }
    for (const [id, n] of Object.entries(doc.nets)) {
      const nm = new Y.Map<any>();
      writeNet(nm, n);
      m.nets.set(id, nm);
    }
    for (const [id, w] of Object.entries(doc.wires)) {
      const wm = new Y.Map<any>();
      writeWire(wm, w);
      m.wires.set(id, wm);
    }
    for (const [id, mate] of Object.entries(doc.mates)) {
      const mm = new Y.Map<any>();
      writeMate(mm, mate);
      m.mates.set(id, mm);
    }
    setIfChanged(m.firmware, 'board', doc.firmware.board);
    setIfChanged(m.firmware, 'framework', doc.firmware.framework);
    setIfChanged(m.firmware, 'entry', doc.firmware.entry);
    setIfChanged(m.firmware, 'libraries', doc.firmware.libraries);
    setIfChanged(m.firmware, 'vfs', doc.firmware.vfs ?? null);
    setIfChanged(m.firmware, 'language', doc.firmware.language ?? null);
    setIfChanged(m.firmware, 'activeBoardId', doc.firmware.activeBoardId ?? null);
    for (const [name, src] of Object.entries(doc.firmware.files)) {
      m.files.set(name, src);
      syncFileText(ydoc, m.fileTexts, name, src);
    }
  });
  return ydoc;
}

/** Apply only the difference between `before` and `after` into the Y.Doc (granular CRDT updates). */
export function applyDocDiff(ydoc: Y.Doc, before: ProjectDoc, after: ProjectDoc, origin: unknown = 'local'): boolean {
  const m = getCollabMaps(ydoc);
  let changed = false;
  ydoc.transact(() => {
    if (before.meta.name !== after.meta.name) changed = setIfChanged(m.meta, 'name', after.meta.name) || changed;
    if (before.meta.description !== after.meta.description) changed = setIfChanged(m.meta, 'description', after.meta.description) || changed;
    if (before.meta.updatedAt !== after.meta.updatedAt) changed = setIfChanged(m.meta, 'updatedAt', after.meta.updatedAt) || changed;
    if (JSON.stringify(before.build) !== JSON.stringify(after.build)) {
      changed = setIfChanged(m.build, 'value', after.build ?? null) || changed;
    }
    if (JSON.stringify(before.simulation) !== JSON.stringify(after.simulation)) {
      changed = setIfChanged(m.simulation, 'value', after.simulation ?? null) || changed;
    }

    // Components
    for (const id of Object.keys(before.components)) {
      if (!after.components[id]) {
        m.components.delete(id);
        changed = true;
      }
    }
    for (const [id, c] of Object.entries(after.components)) {
      const prev = before.components[id];
      if (!prev) {
        const cm = new Y.Map<any>();
        writeComponent(cm, c);
        m.components.set(id, cm);
        changed = true;
      } else if (JSON.stringify(prev) !== JSON.stringify(c)) {
        let cm = m.components.get(id);
        if (!cm) {
          cm = new Y.Map<any>();
          m.components.set(id, cm);
        }
        writeComponent(cm, c);
        changed = true;
      }
    }

    // Nets
    for (const id of Object.keys(before.nets)) {
      if (!after.nets[id]) {
        m.nets.delete(id);
        changed = true;
      }
    }
    for (const [id, n] of Object.entries(after.nets)) {
      const prev = before.nets[id];
      if (!prev) {
        const nm = new Y.Map<any>();
        writeNet(nm, n);
        m.nets.set(id, nm);
        changed = true;
      } else if (JSON.stringify(prev) !== JSON.stringify(n)) {
        let nm = m.nets.get(id);
        if (!nm) {
          nm = new Y.Map<any>();
          m.nets.set(id, nm);
        }
        writeNet(nm, n);
        changed = true;
      }
    }

    // Wires
    for (const id of Object.keys(before.wires)) {
      if (!after.wires[id]) {
        m.wires.delete(id);
        changed = true;
      }
    }
    for (const [id, w] of Object.entries(after.wires)) {
      const prev = before.wires[id];
      if (!prev) {
        const wm = new Y.Map<any>();
        writeWire(wm, w);
        m.wires.set(id, wm);
        changed = true;
      } else if (JSON.stringify(prev) !== JSON.stringify(w)) {
        let wm = m.wires.get(id);
        if (!wm) {
          wm = new Y.Map<any>();
          m.wires.set(id, wm);
        }
        writeWire(wm, w);
        changed = true;
      }
    }

    // Mates
    for (const id of Object.keys(before.mates)) {
      if (!after.mates[id]) {
        m.mates.delete(id);
        changed = true;
      }
    }
    for (const [id, mate] of Object.entries(after.mates)) {
      const prev = before.mates[id];
      if (!prev) {
        const mm = new Y.Map<any>();
        writeMate(mm, mate);
        m.mates.set(id, mm);
        changed = true;
      } else if (JSON.stringify(prev) !== JSON.stringify(mate)) {
        let mm = m.mates.get(id);
        if (!mm) {
          mm = new Y.Map<any>();
          m.mates.set(id, mm);
        }
        writeMate(mm, mate);
        changed = true;
      }
    }

    // Firmware
    if (before.firmware.board !== after.firmware.board) changed = setIfChanged(m.firmware, 'board', after.firmware.board) || changed;
    if (before.firmware.framework !== after.firmware.framework) {
      changed = setIfChanged(m.firmware, 'framework', after.firmware.framework) || changed;
    }
    if (before.firmware.entry !== after.firmware.entry) changed = setIfChanged(m.firmware, 'entry', after.firmware.entry) || changed;
    if (JSON.stringify(before.firmware.libraries) !== JSON.stringify(after.firmware.libraries)) {
      changed = setIfChanged(m.firmware, 'libraries', after.firmware.libraries) || changed;
    }
    if (before.firmware.vfs !== after.firmware.vfs) changed = setIfChanged(m.firmware, 'vfs', after.firmware.vfs ?? null) || changed;
    if (before.firmware.language !== after.firmware.language) {
      changed = setIfChanged(m.firmware, 'language', after.firmware.language ?? null) || changed;
    }
    if (before.firmware.activeBoardId !== after.firmware.activeBoardId) {
      changed = setIfChanged(m.firmware, 'activeBoardId', after.firmware.activeBoardId ?? null) || changed;
    }
    for (const name of Object.keys(before.firmware.files)) {
      if (!(name in after.firmware.files)) {
        m.files.delete(name);
        m.fileTexts.delete(name);
        changed = true;
      }
    }
    for (const [name, src] of Object.entries(after.firmware.files)) {
      if (before.firmware.files[name] !== src) {
        m.files.set(name, src);
        syncFileText(ydoc, m.fileTexts, name, src);
        changed = true;
      }
    }
  }, origin);
  return changed;
}

/** Reconstruct a ProjectDoc from the Y.Doc (static fields like id/owner/createdAt come from `base`). */
export function yDocToDoc(ydoc: Y.Doc, base: ProjectDoc): ProjectDoc {
  const m = getCollabMaps(ydoc);
  const components: Record<string, ComponentInstance> = {};
  m.components.forEach((cm, id) => {
    const partId = cm.get('partId');
    if (!partId) return;
    const position = (cm.get('position') ?? [0, 0, 0]) as [number, number, number];
    const rotation = (cm.get('rotation') ?? [0, 0, 0, 1]) as [number, number, number, number];
    const label = cm.get('label');
    const layout2D = cm.get('layout2D');
    const locked = cm.get('locked');
    const config = cm.get('config');
    components[id] = {
      id,
      partId,
      ...(label !== undefined ? { label } : {}),
      transform: { position, rotation },
      ...(layout2D !== undefined ? { layout2D } : {}),
      ...(locked !== undefined ? { locked } : {}),
      ...(config !== undefined ? { config } : {}),
    };
  });

  const nets: Record<string, Net> = {};
  m.nets.forEach((nm, id) => {
    const kind = nm.get('kind');
    if (!kind) return;
    const name = nm.get('name');
    const locked = nm.get('locked');
    nets[id] = {
      id,
      kind,
      connections: nm.get('connections') ?? [],
      ...(name !== undefined ? { name } : {}),
      ...(locked !== undefined ? { locked } : {}),
    };
  });

  const wires: Record<string, Wire> = {};
  m.wires.forEach((wm, id) => {
    const netId = wm.get('netId');
    if (!netId) return;
    const waypoints = wm.get('waypoints');
    const color = wm.get('color');
    wires[id] = {
      id,
      netId,
      from: wm.get('from'),
      to: wm.get('to'),
      ...(waypoints !== undefined ? { waypoints } : {}),
      ...(color !== undefined ? { color } : {}),
    };
  });

  const mates: Record<string, Mate> = {};
  m.mates.forEach((mm, id) => {
    const type = mm.get('type');
    if (!type) return;
    mates[id] = { id, type, a: mm.get('a'), b: mm.get('b') };
  });

  const files: Record<string, string> = {};
  m.fileTexts.forEach((text, name) => {
    files[name] = text.toString();
  });
  if (Object.keys(files).length === 0) {
    m.files.forEach((src, name) => {
      files[name] = src;
    });
  }
  const build = readOptional<ProjectDoc['build']>(m.build, 'value', base.build);
  const simulation = readOptional<ProjectDoc['simulation']>(m.simulation, 'value', base.simulation);
  const vfs = readOptional<boolean>(m.firmware, 'vfs', base.firmware.vfs);
  const language = readOptional<'cpp' | 'python'>(m.firmware, 'language', base.firmware.language);
  const activeBoardId = readOptional<string>(m.firmware, 'activeBoardId', base.firmware.activeBoardId);
  const hasFirmwareState = m.firmware.size > 0 || m.files.size > 0 || m.fileTexts.size > 0;
  const firmware = hasFirmwareState
    ? {
        board: m.firmware.get('board') ?? base.firmware.board,
        framework: m.firmware.get('framework') ?? base.firmware.framework,
        entry: m.firmware.get('entry') ?? base.firmware.entry,
        libraries: m.firmware.get('libraries') ?? base.firmware.libraries,
        files,
        ...(vfs !== undefined ? { vfs } : {}),
        ...(language !== undefined ? { language } : {}),
        ...(activeBoardId !== undefined ? { activeBoardId } : {}),
      }
    : base.firmware;

  const { build: _baseBuild, simulation: _baseSimulation, ...baseWithoutFidelitySections } = base;
  return {
    ...baseWithoutFidelitySections,
    meta: {
      ...base.meta,
      name: m.meta.get('name') ?? base.meta.name,
      description: m.meta.get('description') ?? base.meta.description,
      updatedAt: m.meta.get('updatedAt') ?? base.meta.updatedAt,
    },
    components,
    nets,
    wires,
    mates,
    ...(build !== undefined ? { build } : {}),
    ...(simulation !== undefined ? { simulation } : {}),
    firmware,
  };
}

export function encodeUpdate(update: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(update).toString('base64');
  let bin = '';
  for (let i = 0; i < update.length; i++) bin += String.fromCharCode(update[i]);
  return btoa(bin);
}

export function decodeUpdate(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface PeerInfo {
  id: string;
  name: string;
  email?: string | null;
  color: string;
  role?: 'owner' | 'editor' | 'viewer';
  selection?: string | null;
  tab?: string;
  activeFile?: string;
  cursor?: { x: number; y: number } | null;
  typing?: boolean;
  userId?: string;
}
