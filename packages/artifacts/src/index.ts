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
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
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

export interface PilotMismatch {
  kit: string;
  behavior: string;
  sim: string;
  real: string;
  cause: string;
  resolved: boolean;
}

export interface PilotTeam {
  team: string;
  project: string;
  completed: boolean;
  timeMinutes: number;
  mentorInterventions: number;
  rulesExplained: number;
  aiProposed: boolean;
  aiAccepted: boolean;
  simRealMismatches: PilotMismatch[];
  safetyIncidents: number;
}

export interface PilotResults {
  pilot: string;
  date: string;
  notes?: string;
  teams: PilotTeam[];
}

export interface PilotScorecard {
  pilot: string;
  teams: number;
  completionRate: number;
  avgTimeMinutes: number;
  avgInterventions: number;
  avgRulesExplained: number;
  aiAcceptanceRate: number;
  unresolvedMismatches: number;
  safetyIncidents: number;
  checks: Array<{ name: string; value: string; target: string; pass: boolean }>;
  verdict: 'go' | 'no-go';
}

export function scorePilot(results: PilotResults): PilotScorecard {
  const teams = results.teams;
  const n = Math.max(1, teams.length);
  const completed = teams.filter((t) => t.completed).length;
  const completionRate = completed / n;
  const avgTimeMinutes = teams.reduce((s, t) => s + t.timeMinutes, 0) / n;
  const avgInterventions = teams.reduce((s, t) => s + t.mentorInterventions, 0) / n;
  const avgRulesExplained = teams.reduce((s, t) => s + t.rulesExplained, 0) / n;
  const proposed = teams.filter((t) => t.aiProposed).length;
  const accepted = teams.filter((t) => t.aiProposed && t.aiAccepted).length;
  const aiAcceptanceRate = proposed ? accepted / proposed : 0;
  const unresolvedMismatches = teams.reduce((s, t) => s + (t.simRealMismatches ?? []).filter((m) => !m.resolved).length, 0);
  const safetyIncidents = teams.reduce((s, t) => s + (t.safetyIncidents ?? 0), 0);
  const workingWithLowHelp = teams.filter((t) => t.completed && t.mentorInterventions <= 1).length / n;

  const checks = [
    { name: 'Completion rate', value: `${Math.round(completionRate * 100)}%`, target: '>= 80%', pass: completionRate >= 0.8 },
    { name: 'Working kit with <= 1 intervention', value: `${Math.round(workingWithLowHelp * 100)}%`, target: '>= 70%', pass: workingWithLowHelp >= 0.7 },
    { name: 'Avg mentor interventions', value: avgInterventions.toFixed(2), target: '<= 1.0', pass: avgInterventions <= 1.0 },
    { name: 'Avg time (minutes)', value: avgTimeMinutes.toFixed(1), target: 'informational', pass: true },
    { name: 'Avg rules explained', value: avgRulesExplained.toFixed(1), target: '>= 3', pass: avgRulesExplained >= 3 },
    { name: 'AI acceptance rate', value: `${Math.round(aiAcceptanceRate * 100)}%`, target: '>= 60%', pass: aiAcceptanceRate >= 0.6 },
    { name: 'Unresolved sim/real mismatches', value: String(unresolvedMismatches), target: '0', pass: unresolvedMismatches === 0 },
    { name: 'Safety incidents', value: String(safetyIncidents), target: '0', pass: safetyIncidents === 0 },
  ];
  const verdict: 'go' | 'no-go' = checks.every((c) => c.pass) ? 'go' : 'no-go';
  return {
    pilot: results.pilot,
    teams: teams.length,
    completionRate,
    avgTimeMinutes,
    avgInterventions,
    avgRulesExplained,
    aiAcceptanceRate,
    unresolvedMismatches,
    safetyIncidents,
    checks,
    verdict,
  };
}

export function formatScorecard(card: PilotScorecard): string {
  const lines = [`Breadbox pilot scorecard — ${card.pilot} (${card.teams} teams)`];
  for (const c of card.checks) {
    lines.push(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.name}: ${c.value} (target ${c.target})`);
  }
  lines.push(`Verdict: ${card.verdict.toUpperCase()}`);
  return lines.join('\n');
}
