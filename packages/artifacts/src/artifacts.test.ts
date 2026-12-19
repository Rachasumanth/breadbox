import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { bomToCsv, buildAssemblyGuide, buildBom, buildGuideMarkdown, buildWiringTable, wiringToCsv } from './index.js';

describe('artifacts: wiring table, BOM CSV and assembly guide', () => {
  const doc = getTemplate('line-follower')!;

  it('builds a wiring table ordered power → ground → signal', () => {
    const rows = buildWiringTable(doc, catalog);
    expect(rows.length).toBe(Object.keys(doc.nets).length);
    const kinds = rows.map((r) => r.kind);
    expect(kinds.indexOf('power')).toBeLessThan(kinds.indexOf('ground'));
    expect(kinds.indexOf('ground')).toBeLessThan(kinds.indexOf('signal'));
    expect(rows.some((r) => r.connections.includes('uno.VIN') && r.connections.includes('battery.PLUS'))).toBe(true);
  });

  it('builds a BOM with INR totals and CSV export', () => {
    const bom = buildBom(doc, catalog);
    expect(bom.items.length).toBeGreaterThanOrEqual(7);
    expect(bom.totalInr).toBeGreaterThan(500);
    const csv = bomToCsv(bom.items);
    expect(csv.split('\n')[0]).toBe('partId,part,qty,unit_inr,line_inr,vendor,url');
    expect(csv).toContain('tt-gear-motor');
    expect(csv).toMatch(/robocraze|zbotic/);
    const wiringCsv = wiringToCsv(buildWiringTable(doc, catalog));
    expect(wiringCsv).toContain('net,kind,connections,wires');
    expect(wiringCsv).toContain('vin,power');
  });

  it('produces step-by-step assembly instructions ending with the pre-power checklist', () => {
    const steps = buildAssemblyGuide(doc, catalog);
    expect(steps.length).toBeGreaterThan(15);
    expect(steps[0].title).toBe('Gather the parts');
    expect(steps[1].title).toContain('Place Arduino Uno');
    expect(steps.some((s) => s.title.includes('power net'))).toBe(true);
    expect(steps.some((s) => s.title.includes('ground net'))).toBe(true);
    expect(steps[steps.length - 1].title).toBe('Run the pre-power checklist');
    // Step indices are sequential
    steps.forEach((s, i) => expect(s.index).toBe(i + 1));
  });

  it('renders a complete markdown build guide', () => {
    const md = buildGuideMarkdown(doc, catalog);
    expect(md).toContain('# Line-Following Robot — build guide');
    expect(md).toContain('## Bill of materials');
    expect(md).toContain('## Wiring table');
    expect(md).toContain('## Assembly steps');
    expect(md).toContain('```cpp');
    expect(md).toContain('Errors: 0');
  });
});
