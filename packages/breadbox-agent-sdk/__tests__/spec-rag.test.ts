// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import {
  CORE_DATASHEET_SNIPPETS,
  DatasheetRagIndex,
  createDefaultDatasheetRag,
  formatGroundedContext,
  retrieveDatasheetSnippets,
  validateCitations,
} from '../src/datasheetRag.js';
import {
  PIPELINE_STAGES,
  UnrecoverablePipelineError,
  canAdvanceStage,
  computeSpecHash,
  evaluateOverallPass,
  parseProjectSpec,
  runSpecPipeline,
  validateProjectSpec,
  type GateEvidence,
  type PipelineEvent,
  type ProjectSpecInput,
} from '../src/specPipeline.js';

function makeValidSpec(overrides: Partial<ProjectSpecInput> = {}): ProjectSpecInput {
  return {
    id: 'env-node-1',
    goal: 'Build a compact indoor temperature, humidity, and pressure monitor with OLED readout.',
    targetBoard: 'esp32-devkit-v1',
    powerSource: { kind: 'usb', voltageV: 5, maxCurrentMa: 1000, description: 'USB 5V 1A supply' },
    budgetUsd: 35,
    sizeEnvelopeMm: { width: 90, depth: 65, height: 35 },
    requiredSensors: [
      { partId: 'bmp280-barometer', kind: 'pressure sensor', count: 1 },
      { partId: 'dht22', kind: 'temperature and humidity sensor', count: 1 },
    ],
    requiredActuators: [{ partId: 'ssd1306-oled-i2c', kind: 'oled display', count: 1 }],
    requiredConnectivity: ['wifi', 'i2c'],
    environmentConstraints: [{ indoorOutdoor: 'indoor', operatingTempC: { min: 0, max: 45 } }],
    acceptanceTests: [
      { id: 't1', description: 'Reads BMP280 pressure within 300-1100 hPa', gate: 'sim' },
      { id: 't2', description: 'Fits within 90x65x35 mm enclosure', gate: 'cad_envelope' },
    ],
    ...overrides,
  };
}

function makeDeterministicClock(start = 1000, step = 10): () => number {
  let t = start;
  return () => {
    const current = t;
    t += step;
    return current;
  };
}

describe('datasheetRag (W10-2)', () => {
  it('contains verified curated snippets with provenance for all 25 core Breadbox parts', () => {
    const rag = createDefaultDatasheetRag();
    const partIds = new Set(rag.listPartIds());
    const expectedParts = [
      'arduino-uno-r3',
      'arduino-nano-v3',
      'arduino-mega-2560',
      'esp32-devkit-v1',
      'esp32-s3-devkitc-1',
      'raspberry-pi-pico',
      'hc-sr04',
      'sg90-servo',
      'l298n-module',
      'tb6612fng-module',
      'mpu6050-imu',
      'bmp280-barometer',
      'bh1750-light',
      'dht11',
      'dht22',
      'vl53l0x-tof',
      'ssd1306-oled-i2c',
      'lcd-16x2-i2c',
      'ws2812b-led-strip',
      'soil-moisture-sensor',
      'ldr-module',
      'lipo-2s',
      'lipo-3s',
      'lm2596-buck-converter',
      'ams1117-3v3',
    ];
    for (const id of expectedParts) {
      expect(partIds.has(id), `missing curated datasheet for ${id}`).toBe(true);
    }
    for (const s of CORE_DATASHEET_SNIPPETS) {
      expect(s.verified).toBe(true);
      expect(s.source.document.length).toBeGreaterThan(3);
      expect(s.source.publisher.length).toBeGreaterThan(2);
      expect(s.content.length).toBeGreaterThan(40);
    }
  });

  it('retrieves exact part IDs and pin names at top-1 deterministically', () => {
    const rag = new DatasheetRagIndex();

    const pinCases: Array<[string, string]> = [
      ['STBY motor enable pin', 'tb6612fng-module'],
      ['GPIO34 input only strapping', 'esp32-devkit-v1'],
      ['HC-SR04 ECHO 5V voltage divider', 'hc-sr04'],
      ['XSHUT multi sensor address', 'vl53l0x-tof'],
      ['A6 A7 analog only', 'arduino-nano-v3'],
      ['GP26 ADC0 VSYS', 'raspberry-pi-pico'],
      ['D20 D21 I2C Serial2', 'arduino-mega-2560'],
    ];

    for (const [query, expectedPartId] of pinCases) {
      const res1 = rag.retrieve(query, { topK: 3 });
      const res2 = rag.retrieve(query, { topK: 3 });
      expect(res1.hits.length).toBeGreaterThan(0);
      expect(res1.hits[0].snippet.partId, `query="${query}"`).toBe(expectedPartId);
      // Determinism check
      expect(res1.hits.map((h) => [h.snippet.id, h.score])).toEqual(
        res2.hits.map((h) => [h.snippet.id, h.score]),
      );
    }
  });

  it('handles typos via hashed character-ngram cosine similarity', () => {
    const typoCases: Array<[string, string]> = [
      ['ultrasonc distnce trig', 'hc-sr04'],
      ['acelerometer gyroscop gy521', 'mpu6050-imu'],
      ['barometrc presure sensor', 'bmp280-barometer'],
      ['tb6612fgn mosfet driver', 'tb6612fng-module'],
      ['neopixl addressable strp', 'ws2812b-led-strip'],
      ['soil mositure corosion', 'soil-moisture-sensor'],
      ['ams1117 linear regulater dropout', 'ams1117-3v3'],
    ];

    for (const [query, expectedPartId] of typoCases) {
      const res = retrieveDatasheetSnippets(query, { topK: 3 });
      const topIds = res.hits.map((h) => h.snippet.partId);
      expect(topIds, `typo query="${query}" returned ${topIds.join(', ')}`).toContain(expectedPartId);
      expect(res.hits[0].cosineScore).toBeGreaterThan(0);
    }
  });

  it('expands domain synonyms for indirect queries', () => {
    const synCases: Array<[string, string]> = [
      ['sonar rangefinder pulse', 'hc-sr04'],
      ['ambient lux illuminance i2c', 'bh1750-light'],
      ['photoresistor cds threshold', 'ldr-module'],
      ['step down switching converter 3A', 'lm2596-buck-converter'],
      ['character screen 1602 pcf8574', 'lcd-16x2-i2c'],
      ['128x64 monochrome screen 0x3c', 'ssd1306-oled-i2c'],
    ];

    for (const [query, expectedPartId] of synCases) {
      const res = retrieveDatasheetSnippets(query, { topK: 3 });
      expect(res.hits[0]?.snippet.partId, `synonym query="${query}"`).toBe(expectedPartId);
    }
  });

  it('supports partIds and section filtering', () => {
    const res = retrieveDatasheetSnippets('voltage current pinout', {
      topK: 5,
      partIds: ['esp32-devkit-v1'],
      sections: ['pinout'],
    });
    expect(res.hits.length).toBe(1);
    expect(res.hits[0].snippet.id).toBe('esp32-devkit-v1:pinout');
  });

  it('attaches valid provenance citations and formats grounded context', () => {
    const res = retrieveDatasheetSnippets('BMP280 I2C 0x76 3.3V', { topK: 2 });
    expect(res.citations.length).toBe(res.hits.length);
    for (const c of res.citations) {
      expect(c.partId).toBeTruthy();
      expect(c.section).toBeTruthy();
      expect(c.formatted).toContain(c.snippetId);
      expect(c.formatted).toContain(c.source.publisher);
    }
    expect(validateCitations(res.citations)).toEqual({ valid: true, unknownIds: [] });
    expect(validateCitations([{ ...res.citations[0], snippetId: 'fake-part:pinout' }]).valid).toBe(false);

    const ctx = formatGroundedContext(res);
    expect(ctx).toContain('Source:');
    expect(ctx).toContain(res.citations[0].formatted);
  });

  it('strictly enforces maxChars and maxTokens budgets with truncation metadata', () => {
    const charRes = retrieveDatasheetSnippets('esp32 gpio i2c power motor servo', {
      topK: 6,
      maxChars: 220,
      allowPartialLast: true,
    });
    expect(charRes.totalChars).toBeLessThanOrEqual(220);
    expect(charRes.truncated).toBe(true);
    expect(charRes.droppedCount).toBeGreaterThanOrEqual(1);
    expect(charRes.hits.length).toBeGreaterThanOrEqual(1);

    const tokenRes = retrieveDatasheetSnippets('esp32 gpio i2c power motor servo', {
      topK: 6,
      maxTokens: 100,
      allowPartialLast: false,
    });
    expect(tokenRes.estimatedTokens).toBeLessThanOrEqual(100);
    expect(tokenRes.totalChars).toBeLessThanOrEqual(400);
    expect(tokenRes.truncated).toBe(true);
    expect(tokenRes.hits.every((h) => !h.truncatedContent)).toBe(true);
  });

  it('returns empty results cleanly for empty query or topK=0', () => {
    const empty = retrieveDatasheetSnippets('   ');
    expect(empty.hits).toEqual([]);
    expect(empty.totalChars).toBe(0);
    expect(empty.truncated).toBe(false);

    const zeroK = retrieveDatasheetSnippets('esp32', { topK: 0 });
    expect(zeroK.hits).toEqual([]);
  });
});

describe('specPipeline (W10-1)', () => {
  it('validates ProjectSpec strictly and hashes deterministically', () => {
    const valid = parseProjectSpec(makeValidSpec());
    expect(valid.targetBoard).toBe('esp32-devkit-v1');
    expect(valid.budgetUsd).toBe(35);

    // Same content, different key order -> identical hash
    const h1 = computeSpecHash(parseProjectSpec({ goal: 'A', targetBoard: 'esp32-devkit-v1', powerSource: { kind: 'usb', voltageV: 5 }, budgetUsd: 10, sizeEnvelopeMm: { width: 50, depth: 50, height: 20 }, acceptanceTests: [{ id: 't1', description: 'ok' }] }));
    const h2 = computeSpecHash(parseProjectSpec({ acceptanceTests: [{ description: 'ok', id: 't1' }], sizeEnvelopeMm: { height: 20, width: 50, depth: 50 }, budgetUsd: 10, powerSource: { voltageV: 5, kind: 'usb' }, targetBoard: 'esp32-devkit-v1', goal: 'A' }));
    expect(h1).toBe(h2);

    const bad = validateProjectSpec({
      goal: '',
      targetBoard: 'esp32-devkit-v1',
      powerSource: { kind: 'usb', voltageV: -5 },
      budgetUsd: 0,
      sizeEnvelopeMm: { width: 10, depth: -2, height: 5 },
      environmentConstraints: [{ operatingTempC: { min: 50, max: 10 } }],
      acceptanceTests: [],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('enforces sequential stage transitions in canAdvanceStage', () => {
    for (let i = 0; i < PIPELINE_STAGES.length - 1; i++) {
      expect(canAdvanceStage(PIPELINE_STAGES[i], PIPELINE_STAGES[i + 1])).toBe(true);
    }
    expect(canAdvanceStage('parse_spec', 'firmware_plan')).toBe(false);
    expect(canAdvanceStage('wire_plan', 'parse_spec')).toBe(false);
    expect(canAdvanceStage('wire_plan', 'report')).toBe(true);
  });

  it('executes exact staged order and passes honestly when all gates pass', async () => {
    const events: PipelineEvent[] = [];
    const report = await runSpecPipeline(makeValidSpec(), {
      now: makeDeterministicClock(),
      callbacks: {
        onEvent: (e) => events.push(e),
        verifyGate: (gate) => ({
          status: 'pass',
          summary: `${gate} verified OK`,
          evidence: [`${gate}:verified=true`],
          metrics: { ok: true },
        }),
      },
    });

    expect(report.stagesExecuted).toEqual([...PIPELINE_STAGES]);
    expect(report.status).toBe('completed');
    expect(report.overallPass).toBe(true);
    expect(report.stopReason).toBe('completed');
    expect(report.failedGates).toEqual([]);
    expect(report.skippedGates).toEqual([]);
    expect(report.passedGates).toEqual([
      'bom_budget',
      'power_budget',
      'erc',
      'cad_envelope',
      'compile',
      'sim',
      'acceptance',
    ]);
    expect(report.groundingCitations.length).toBeGreaterThan(0);
    expect(validateCitations(report.groundingCitations).valid).toBe(true);
    expect(report.summary).toContain('PASS');
    expect(events.some((e) => e.type === 'stage_end' && e.entry.stage === 'report')).toBe(true);
  });

  it('refuses to claim pass when default compile/sim/acceptance verifiers are skipped', async () => {
    const report = await runSpecPipeline(makeValidSpec(), { now: makeDeterministicClock() });
    expect(report.stagesExecuted).toEqual([...PIPELINE_STAGES]);
    expect(report.overallPass).toBe(false);
    expect(report.status).toBe('failed');
    expect(report.stopReason).toBe('gate_failed');
    expect(report.skippedGates).toEqual(['compile', 'sim', 'acceptance']);
    expect(report.summary).toContain('unverified: compile, sim, acceptance');
  });

  it('never claims pass when any gate fails or throws (even optional gates)', async () => {
    const failReport = await runSpecPipeline(makeValidSpec(), {
      gates: ['bom_budget', 'erc', 'compile'],
      optionalGates: ['compile'],
      callbacks: {
        verifyGate: (gate) => {
          if (gate === 'compile') return { status: 'fail', summary: 'missing header', errors: ['DHT.h not found'] };
          return { status: 'pass', summary: 'ok', evidence: ['ok'] };
        },
      },
    });
    expect(failReport.overallPass).toBe(false);
    expect(failReport.status).toBe('failed');
    expect(failReport.failedGates).toEqual(['compile']);

    const errReport = await runSpecPipeline(makeValidSpec(), {
      gates: ['erc', 'sim'],
      callbacks: {
        verifyGate: (gate) => {
          if (gate === 'sim') throw new Error('sim worker crashed');
          return { status: 'pass', summary: 'ok' };
        },
      },
    });
    expect(errReport.overallPass).toBe(false);
    expect(errReport.failedGates).toEqual(['sim']);
    expect(errReport.gates.find((g) => g.gate === 'sim')?.status).toBe('error');

    // Direct helper check: empty gates must also be false
    expect(evaluateOverallPass({ stopReason: 'completed', gates: [] })).toBe(false);
    const skippedReq: GateEvidence[] = [
      { gate: 'sim', required: true, status: 'skipped', summary: 'skip', evidence: [], errors: [], warnings: [], attempts: 1, durationMs: 0 },
    ];
    expect(evaluateOverallPass({ stopReason: 'completed', gates: skippedReq })).toBe(false);
  });

  it('flags 5V sensor on 3.3V MCU in wire_plan and fails ERC, and auto-adds LM2596 for 2S LiPo', async () => {
    const roverSpec = makeValidSpec({
      goal: '2S LiPo rover obstacle detector',
      targetBoard: 'esp32-devkit-v1',
      powerSource: { kind: 'battery', voltageV: 7.4, maxCurrentMa: 2500, partId: 'lipo-2s' },
      requiredSensors: [{ partId: 'hc-sr04', kind: 'ultrasonic distance sensor', count: 1 }],
      requiredActuators: [{ partId: 'sg90-servo', kind: 'servo', count: 1 }],
    });
    const report = await runSpecPipeline(roverSpec, {
      gates: ['bom_budget', 'power_budget', 'erc', 'cad_envelope'],
    });

    expect(report.selectedParts?.parts.some((p) => p.partId === 'lm2596-buck-converter')).toBe(true);
    expect(report.wirePlan?.levelShiftersNeeded.length).toBeGreaterThan(0);
    expect(report.failedGates).toContain('erc');
    expect(report.overallPass).toBe(false);
    expect(report.groundingCitations.some((c) => c.partId === 'hc-sr04')).toBe(true);
  });

  it('halts cleanly on iteration budget exhaustion without claiming pass', async () => {
    const report = await runSpecPipeline(makeValidSpec(), {
      budget: { maxTotalIterations: 3 },
    });
    expect(report.stopReason).toBe('budget_exhausted');
    expect(report.status).toBe('halted');
    expect(report.overallPass).toBe(false);
    expect(report.budget.iterationsUsed).toBe(3);
    expect(report.stagesExecuted).toEqual(['parse_spec', 'select_parts', 'wire_plan', 'report']);
    expect(report.error).toContain('Iteration budget exhausted');
  });

  it('halts cleanly on tool-call budget exhaustion', async () => {
    const report = await runSpecPipeline(makeValidSpec(), {
      budget: { maxToolCalls: 2 },
      callbacks: {
        selectParts: (ctx) => {
          ctx.recordToolCall(3);
          return { parts: [], totalCostUsd: 0, estimatedPeakCurrentMa: 0, warnings: [], citations: [] };
        },
      },
    });
    expect(report.stopReason).toBe('budget_exhausted');
    expect(report.status).toBe('halted');
    expect(report.overallPass).toBe(false);
    expect(report.error).toContain('Tool call budget exhausted');
  });

  it('retries recoverable stage errors within budget and halts on unrecoverable errors immediately', async () => {
    let calls = 0;
    const recovered = await runSpecPipeline(makeValidSpec(), {
      gates: ['bom_budget'],
      budget: { maxRetriesPerStage: 2 },
      callbacks: {
        planCadEnvelope: () => {
          calls += 1;
          if (calls === 1) throw new Error('transient CAD glitch');
          return { widthMm: 80, depthMm: 60, heightMm: 30, fitsSpecEnvelope: true, notes: ['ok'] };
        },
      },
    });
    expect(calls).toBe(2);
    expect(recovered.overallPass).toBe(true);

    let unrecCalls = 0;
    const halted = await runSpecPipeline(makeValidSpec(), {
      budget: { maxRetriesPerStage: 3 },
      callbacks: {
        planWiring: () => {
          unrecCalls += 1;
          throw new UnrecoverablePipelineError('pin conflict cannot be resolved', 'PIN_DEADLOCK');
        },
      },
    });
    expect(unrecCalls).toBe(1);
    expect(halted.stopReason).toBe('unrecoverable_error');
    expect(halted.status).toBe('halted');
    expect(halted.overallPass).toBe(false);
    expect(halted.stagesExecuted).toEqual(['parse_spec', 'select_parts', 'wire_plan', 'report']);
  });

  it('supports bounded repair cycle when verify_gates fails once and succeeds after repair', async () => {
    let verifyCount = 0;
    const report = await runSpecPipeline(makeValidSpec(), {
      gates: ['bom_budget'],
      budget: { maxRepairCycles: 1, maxTotalIterations: 20 },
      callbacks: {
        selectParts: (ctx) => ({
          parts: [
            {
              partId: 'esp32-devkit-v1',
              role: 'board',
              quantity: 1,
              unitCostUsd: ctx.cycle === 0 ? 50 : 6,
              rationale: ctx.cycle === 0 ? 'initial expensive BOM' : 'repaired BOM',
              citations: [],
            },
          ],
          totalCostUsd: ctx.cycle === 0 ? 50 : 6,
          estimatedPeakCurrentMa: 400,
          warnings: [],
          citations: [],
        }),
        verifyGate: (gate, ctx) => {
          verifyCount += 1;
          const cost = ctx.state.selectedParts?.totalCostUsd ?? 0;
          return {
            status: cost <= ctx.spec.budgetUsd ? 'pass' : 'fail',
            summary: `cost=${cost}`,
            evidence: [`cycle=${ctx.cycle}`, `cost=${cost}`],
          };
        },
        shouldRepair: (failed) => failed.some((g) => g.gate === 'bom_budget'),
      },
    });

    expect(verifyCount).toBe(2);
    expect(report.budget.repairCyclesUsed).toBe(1);
    expect(report.overallPass).toBe(true);
    expect(report.status).toBe('completed');
  });

  it('stops cleanly on invalid spec and on AbortSignal', async () => {
    const invalid = await runSpecPipeline({ goal: '' });
    expect(invalid.stopReason).toBe('spec_invalid');
    expect(invalid.overallPass).toBe(false);
    expect(invalid.stagesExecuted).toEqual(['parse_spec', 'report']);

    const ac = new AbortController();
    ac.abort();
    const aborted = await runSpecPipeline(makeValidSpec(), { signal: ac.signal });
    expect(aborted.stopReason).toBe('aborted');
    expect(aborted.overallPass).toBe(false);
    expect(aborted.stagesExecuted).toEqual(['parse_spec', 'report']);
  });
});
