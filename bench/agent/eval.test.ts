import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_EVAL_CASES } from './cases.js';
import { runAgentEval, scoreAgentBuild, validateAgentEvalCases } from './run.js';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const TSX_BIN = resolve(REPO_ROOT, 'node_modules/.bin/tsx');

function runCli(args: string[]) {
  return spawnSync(TSX_BIN, [resolve(import.meta.dirname, 'run.ts'), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

describe('headless agent eval suite', () => {
  it('validates all agent eval specs and achieves 100% deterministic reference pass', async () => {
    expect(() => validateAgentEvalCases(AGENT_EVAL_CASES)).not.toThrow();
    expect(AGENT_EVAL_CASES.length).toBeGreaterThanOrEqual(10);

    const r1 = await runAgentEval();
    const r2 = await runAgentEval();
    expect(r2).toEqual(r1);
    expect(r1.mode).toBe('offline-reference');
    expect(r1.passed).toBe(r1.total);
    expect(r1.passRate).toBe(1);
    expect(r1.meanScore).toBe(1);
    expect(r1.axesMean).toEqual({
      components: 1,
      wiring: 1,
      firmware: 1,
      cadBounds: 1,
      safety: 1,
    });
  });

  it('rejects duplicate ids and unknown board references', () => {
    const sample = AGENT_EVAL_CASES[0];
    expect(() => validateAgentEvalCases([sample, sample])).toThrow(/Duplicate/);
    expect(() =>
      validateAgentEvalCases([
        {
          ...sample,
          id: 'bad-board',
          requirements: { ...sample.requirements, boardPartId: 'nonexistent-mcu' },
        },
      ]),
    ).toThrow(/unknown board/);
  });

  it('scores missing components, forbidden parts, and wiring safety faults via pluggable evaluator', async () => {
    const spec = AGENT_EVAL_CASES.find((c) => c.id === 'agent-line-follower-uno')!;
    const report = await runAgentEval({
      cases: [spec],
      evaluator: (s) => {
        const doc = s.referenceBuild();
        // Swap 2S pack with forbidden 9V PP3 and move 5V onto GND to trigger ERC_POWER_GROUND_SHORT
        doc.components['battery'].partId = 'battery-9v-pp3';
        doc.nets['rail-5v'].connections = doc.nets['rail-5v'].connections.filter(
          (c) => !(c.componentId === 'uno' && c.pinId === '5V'),
        );
        for (const [wid, w] of Object.entries(doc.wires)) {
          if (
            w.netId === 'rail-5v' &&
            ((w.from.componentId === 'uno' && w.from.pinId === '5V') ||
              (w.to.componentId === 'uno' && w.to.pinId === '5V'))
          ) {
            delete doc.wires[wid];
          }
        }
        doc.nets['gnd'].connections.push({ componentId: 'uno', pinId: '5V' });
        return doc;
      },
    });
    expect(report.mode).toBe('pluggable-evaluator');
    expect(report.passed).toBe(0);
    const r = report.results[0];
    expect(r.axes.components).toBeLessThan(1);
    expect(r.axes.safety).toBe(0);
    expect(r.diagnostics).toContain('ERC_POWER_GROUND_SHORT');
  });

  it('flags forbidden firmware patterns and missing required libraries', () => {
    const spec = AGENT_EVAL_CASES.find((c) => c.id === 'agent-esp32-wifi-weather')!;
    const doc = spec.referenceBuild();
    doc.firmware.files[doc.firmware.entry] += '\nvoid bad() { pinMode(34, OUTPUT); }\n';
    doc.firmware.libraries = [];
    const score = scoreAgentBuild(spec, doc);
    expect(score.axes.firmware).toBeLessThan(1);
    expect(score.issues.some((i) => i.includes('input-only pin'))).toBe(true);
    expect(score.issues.some((i) => i.includes('missing required library'))).toBe(true);
  });

  it('flags CAD out-of-bounds assemblies and mechanical collisions', () => {
    const spec = AGENT_EVAL_CASES.find((c) => c.id === 'agent-weather-station-uno')!;
    const doc = spec.referenceBuild();
    doc.components['oled'].transform.position = [400, 0, 0];
    doc.components['dht'].transform.position = [0, 0, 0]; // collide with Uno
    const score = scoreAgentBuild(spec, doc);
    expect(score.axes.cadBounds).toBeLessThan(1);
    expect(score.passed).toBe(false);
    expect(score.issues.some((i) => i.includes('exceeds max'))).toBe(true);
    expect(score.issues.some((i) => i.includes('MECH_COLLISION'))).toBe(true);
  });

  it('captures pluggable evaluator errors without crashing the suite', async () => {
    const spec = AGENT_EVAL_CASES[0];
    const report = await runAgentEval({
      cases: [spec],
      evaluator: async () => {
        throw new Error('simulated agent timeout');
      },
    });
    expect(report.total).toBe(1);
    expect(report.passed).toBe(0);
    expect(report.results[0].issues[0]).toContain('simulated agent timeout');
  });

  it('supports CLI flags, JSON output, help, and error exit codes', () => {
    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: tsx bench/agent/run.ts');

    const strictJson = runCli(['--json', '--strict']);
    expect(strictJson.status).toBe(0);
    const parsed = JSON.parse(strictJson.stdout) as { total: number; passed: number; gate: { pass: boolean } };
    expect(parsed.total).toBe(AGENT_EVAL_CASES.length);
    expect(parsed.passed).toBe(AGENT_EVAL_CASES.length);
    expect(parsed.gate.pass).toBe(true);

    const badFlag = runCli(['--nope']);
    expect(badFlag.status).toBe(2);

    const noMatch = runCli(['--filter', 'nonexistent-domain']);
    expect(noMatch.status).toBe(1);
  });
});
