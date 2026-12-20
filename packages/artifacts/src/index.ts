// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectDoc } from '@breadbox/schema';
import type { Catalog } from '@breadbox/catalog';

export interface BomRow {
  partId: string;
  name: string;
  qty: number;
  unitInr: number | null;
  lineInr: number | null;
  vendor?: string;
  url?: string;
}

export interface WiringRow {
  net: string;
  kind: string;
  from: string;
  to: string;
  part: string;
}

export interface AssemblyStep {
  index: number;
  title: string;
  detail: string;
}

function componentName(doc: ProjectDoc, catalog: Catalog, id: string): string {
  const comp = doc.components[id];
  if (!comp) return id;
  const part = catalog.get(comp.partId);
  return `${comp.label ?? part?.name ?? comp.partId} (${id})`;
}

export function buildBom(doc: ProjectDoc, catalog: Catalog): { items: BomRow[]; totalInr: number } {
  const counts = new Map<string, number>();
  for (const c of Object.values(doc.components)) counts.set(c.partId, (counts.get(c.partId) ?? 0) + 1);
  const items: BomRow[] = [];
  let totalMinor = 0;
  for (const [partId, qty] of counts) {
    const part = catalog.get(partId);
    if (!part) continue;
    const offers = [...part.sourcing.offers].filter((o) => o.currency === 'INR').sort((a, b) => a.priceMinor - b.priceMinor);
    const best = offers[0];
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
  return { items, totalInr: totalMinor / 100 };
}

export function buildWiringTable(doc: ProjectDoc, catalog: Catalog): WiringRow[] {
  const rows: WiringRow[] = [];
  for (const net of Object.values(doc.nets)) {
    const conns = net.connections;
    for (let i = 0; i + 1 < conns.length; i++) {
      const a = conns[i];
      const b = conns[i + 1];
      rows.push({
        net: net.name ?? net.id,
        kind: net.kind,
        from: `${componentName(doc, catalog, a.componentId)}.${a.pinId}`,
        to: `${componentName(doc, catalog, b.componentId)}.${b.pinId}`,
        part: catalog.get(doc.components[a.componentId]?.partId ?? '')?.name ?? a.componentId,
      });
    }
  }
  return rows;
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function wiringToCsv(rows: WiringRow[]): string {
  const header = ['net', 'kind', 'from', 'to'];
  return [header.join(','), ...rows.map((r) => [r.net, r.kind, r.from, r.to].map(csvCell).join(','))].join('\n');
}

export function bomToCsv(items: BomRow[]): string {
  const header = ['partId', 'name', 'qty', 'unitInr', 'lineInr', 'vendor', 'url'];
  return [header.join(','), ...items.map((r) => header.map((h) => csvCell((r as unknown as Record<string, unknown>)[h])).join(','))].join('\n');
}

export function buildAssemblyGuide(doc: ProjectDoc, catalog: Catalog): AssemblyStep[] {
  const steps: AssemblyStep[] = [];
  let i = 1;
  const comps = Object.values(doc.components);
  steps.push({
    index: i++,
    title: 'Mount the controller',
    detail: comps.length ? `Place ${componentName(doc, catalog, comps[0].id)} on a flat, non-conductive surface.` : 'Place your controller board on the workbench.',
  });
  for (const comp of comps.slice(1)) {
    steps.push({
      index: i++,
      title: `Mount ${catalog.get(comp.partId)?.name ?? comp.partId}`,
      detail: `Fix ${componentName(doc, catalog, comp.id)} in place and keep clear of moving parts.`,
    });
  }
  for (const row of buildWiringTable(doc, catalog)) {
    steps.push({ index: i++, title: `Wire ${row.net}`, detail: `Connect ${row.from} to ${row.to}.` });
  }
  steps.push({
    index: i++,
    title: 'Verify and power on',
    detail: 'Run ERC and power checks before connecting the battery.',
  });
  return steps;
}

export function buildGuideMarkdown(doc: ProjectDoc, catalog: Catalog): string {
  const bom = buildBom(doc, catalog);
  const wiring = buildWiringTable(doc, catalog);
  const steps = buildAssemblyGuide(doc, catalog);
  const lines: string[] = [];
  lines.push(`# ${doc.meta.name} — Build Guide`, '');
  if (doc.meta.description) lines.push(doc.meta.description, '');
  lines.push('## Bill of Materials', '', '| Part | Qty | Unit (INR) | Line (INR) | Vendor |', '|---|---:|---:|---:|---|');
  for (const item of bom.items) {
    lines.push(`| ${item.name} | ${item.qty} | ${item.unitInr ?? '—'} | ${item.lineInr ?? '—'} | ${item.vendor ?? '—'} |`);
  }
  lines.push('', `**Estimated total: ₹${bom.totalInr.toFixed(2)}**`, '');
  lines.push('## Wiring', '', '| Net | Kind | From | To |', '|---|---|---|---|');
  for (const row of wiring) lines.push(`| ${row.net} | ${row.kind} | ${row.from} | ${row.to} |`);
  lines.push('', '## Assembly Steps', '');
  for (const step of steps) lines.push(`${step.index}. **${step.title}** — ${step.detail}`);
  lines.push('');
  return lines.join('\n');
}

// ── Pilot scorecard ──────────────────────────────────────────────────────────
// The pilot-specific scoring rules live in pilot.ts; keep the package root API aligned.
import type { PilotTeamResult } from './pilot.js';
export * from './pilot.js';

/** @deprecated Use PilotTeamResult. */
export type PilotTeam = PilotTeamResult;
/** @deprecated Use the mismatch entries on PilotTeamResult. */
export type PilotMismatch = NonNullable<PilotTeamResult['simRealMismatches']>[number];

export * from './otaBundle.js';
export * from './harnessSheet.js';
