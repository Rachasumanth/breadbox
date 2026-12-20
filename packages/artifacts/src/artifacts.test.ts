import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { bomToCsv, buildAssemblyGuide, buildBom, buildGuideMarkdown, buildWiringTable, wiringToCsv } from './index.js';

describe('artifacts: wiring table, BOM CSV and assembly guide', () => {
  const doc = getTemplate('line-follower')!;

  it('builds adjacent-connection wiring rows ordered power → ground → signal', () => {
    const rows = buildWiringTable(doc, catalog);
    const expectedRows = Object.values(doc.nets).reduce((sum, net) => sum + Math.max(0, net.connections.length - 1), 0);
    expect(rows.length).toBe(expectedRows);
    const kinds = rows.map((r) => r.kind);
    expect(kinds.indexOf('power')).toBeLessThan(kinds.indexOf('ground'));
    expect(kinds.indexOf('ground')).toBeLessThan(kinds.indexOf('signal'));
    expect(rows).toContainEqual(expect.objectContaining({
      net: 'vin',
      from: 'L298N Driver (driver).12V',
      to: 'Arduino Uno (uno).VIN',
    }));
  });

  it('builds a BOM with INR totals and CSV export', () => {
    const bom = buildBom(doc, catalog);
    expect(bom.items.length).toBeGreaterThanOrEqual(7);
    expect(bom.totalInr).toBeGreaterThan(500);
    const csv = bomToCsv(bom.items);
    expect(csv.split('\n')[0]).toBe('partId,name,qty,unitInr,lineInr,vendor,url');
    expect(csv).toContain('tt-gear-motor');
    expect(csv).toMatch(/robocraze|zbotic/);
    const wiringCsv = wiringToCsv(buildWiringTable(doc, catalog));
    expect(wiringCsv.split('\n')[0]).toBe('net,kind,from,to');
    expect(wiringCsv).toContain('vin,power');
  });

  it('neutralizes spreadsheet formulas and preserves CSV escaping', () => {
    const dangerousPrefixes = ['=', '+', '-', '@', '\t', '\r'];
    const bomItems = dangerousPrefixes.map((prefix) => ({
      partId: 'part',
      name: `${prefix}2+2`,
      qty: 1,
      unitInr: null,
      lineInr: null,
    }));
    const bomLines = bomToCsv(bomItems).split('\n').slice(1);
    expect(bomLines).toHaveLength(dangerousPrefixes.length);
    bomLines.forEach((line, i) => {
      const expected = `'${dangerousPrefixes[i]}2+2`;
      expect(line).toBe(`part,${i === 5 ? `"${expected}"` : expected},1,,,,`);
    });
    const wiringRows = dangerousPrefixes.map((prefix) => ({
      net: `${prefix}cmd()`,
      kind: 'signal',
      from: 'a.1',
      to: 'b.1',
      part: 'part',
    }));
    const wiringLines = wiringToCsv(wiringRows).split('\n').slice(1);
    expect(wiringLines).toHaveLength(dangerousPrefixes.length);
    wiringLines.forEach((line, i) => {
      const expected = `'${dangerousPrefixes[i]}cmd()`;
      expect(line).toBe(i === 5 ? `"${expected}",signal,a.1,b.1` : `${expected},signal,a.1,b.1`);
    });

    expect(bomToCsv([{ partId: 'part', name: 'Plain "quoted", text\nnext line', qty: 1, unitInr: null, lineInr: null }]))
      .toBe('partId,name,qty,unitInr,lineInr,vendor,url\npart,"Plain ""quoted"", text\nnext line",1,,,,');
  });

  it('produces component mounting and wiring steps ending with the pre-power check', () => {
    const steps = buildAssemblyGuide(doc, catalog);
    expect(steps.length).toBeGreaterThan(15);
    expect(steps[0].title).toBe('Mount the controller');
    expect(steps[0].detail).toContain('Place Arduino Uno (uno)');
    expect(steps.find((s) => s.title === 'Wire vin')?.detail).toBe('Connect 2S 18650 Pack (battery).PLUS to L298N Driver (driver).12V.');
    expect(steps.filter((s) => s.title === 'Wire vin').length).toBe(doc.nets.vin.connections.length - 1);
    expect(steps.filter((s) => s.title === 'Wire gnd').length).toBe(doc.nets.gnd.connections.length - 1);
    expect(steps[steps.length - 1].title).toBe('Verify and power on');
    expect(steps[steps.length - 1].detail).toContain('before connecting the battery');
    // Step indices are sequential
    steps.forEach((s, i) => expect(s.index).toBe(i + 1));
  });

  it('renders a complete markdown build guide', () => {
    const md = buildGuideMarkdown(doc, catalog);
    expect(md).toContain('# Line-Following Robot — Build Guide');
    expect(md).toContain('## Bill of Materials');
    expect(md).toContain('## Wiring');
    expect(md).toContain('## Assembly Steps');
    expect(md).toContain('**Estimated total: ₹');
    expect(md).toContain('Run ERC and power checks before connecting the battery.');
  });
});
