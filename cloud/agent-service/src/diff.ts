import type { ProjectDoc } from '@breadbox/schema';

export interface DiffSummary {
  addedComponents: Array<{ id: string; partId: string; label?: string }>;
  removedComponents: Array<{ id: string; partId: string }>;
  movedComponents: Array<{ id: string; from: number[]; to: number[] }>;
  addedNets: Array<{ id: string; connections: string[] }>;
  removedNets: Array<{ id: string; connections: string[] }>;
  changedNets: Array<{ id: string; before: string[]; after: string[] }>;
  firmwareChanged: boolean;
  summaryLines: string[];
}

export type PatchOp = { op: 'add' | 'replace' | 'remove'; path: string; value?: unknown };

const refs = (c: Array<{ componentId: string; pinId: string }>) => c.map((r) => `${r.componentId}.${r.pinId}`).sort();

export function diffProjects(before: ProjectDoc, after: ProjectDoc): { summary: DiffSummary; patch: PatchOp[] } {
  const addedComponents: DiffSummary['addedComponents'] = [];
  const removedComponents: DiffSummary['removedComponents'] = [];
  const movedComponents: DiffSummary['movedComponents'] = [];

  for (const [id, c] of Object.entries(after.components)) {
    const prev = before.components[id];
    if (!prev) addedComponents.push({ id, partId: c.partId, label: c.label });
    else if (JSON.stringify(prev.transform.position) !== JSON.stringify(c.transform.position)) {
      movedComponents.push({ id, from: prev.transform.position, to: c.transform.position });
    }
  }
  for (const [id, c] of Object.entries(before.components)) {
    if (!after.components[id]) removedComponents.push({ id, partId: c.partId });
  }

  const addedNets: DiffSummary['addedNets'] = [];
  const removedNets: DiffSummary['removedNets'] = [];
  const changedNets: DiffSummary['changedNets'] = [];
  for (const [id, n] of Object.entries(after.nets)) {
    const prev = before.nets[id];
    if (!prev) addedNets.push({ id, connections: refs(n.connections) });
    else if (JSON.stringify(refs(prev.connections)) !== JSON.stringify(refs(n.connections))) {
      changedNets.push({ id, before: refs(prev.connections), after: refs(n.connections) });
    }
  }
  for (const [id, n] of Object.entries(before.nets)) {
    if (!after.nets[id]) removedNets.push({ id, connections: refs(n.connections) });
  }

  const firmwareChanged =
    JSON.stringify(before.firmware.files) !== JSON.stringify(after.firmware.files) ||
    before.firmware.entry !== after.firmware.entry ||
    JSON.stringify(before.firmware.libraries) !== JSON.stringify(after.firmware.libraries);

  const lines: string[] = [];
  for (const c of addedComponents) lines.push(`+ component ${c.id} (${c.partId})${c.label ? ` "${c.label}"` : ''}`);
  for (const c of removedComponents) lines.push(`- component ${c.id} (${c.partId})`);
  for (const c of movedComponents) lines.push(`~ moved ${c.id} ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
  for (const n of addedNets) lines.push(`+ net ${n.id}: ${n.connections.join(' ↔ ')}`);
  for (const n of removedNets) lines.push(`- net ${n.id}: ${n.connections.join(' ↔ ')}`);
  for (const n of changedNets) lines.push(`~ net ${n.id}: ${n.after.join(' ↔ ')}`);
  if (firmwareChanged) lines.push('~ firmware changed');
  if (lines.length === 0) lines.push('no changes');

  const patch: PatchOp[] = [];
  for (const key of ['components', 'nets', 'wires', 'mates', 'firmware'] as const) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      patch.push({ op: 'replace', path: `/${key}`, value: after[key] });
    }
  }
  if (JSON.stringify(before.simulation) !== JSON.stringify(after.simulation)) {
    patch.push({ op: 'replace', path: '/simulation', value: after.simulation ?? null });
  }
  return {
    summary: { addedComponents, removedComponents, movedComponents, addedNets, removedNets, changedNets, firmwareChanged, summaryLines: lines },
    patch,
  };
}
