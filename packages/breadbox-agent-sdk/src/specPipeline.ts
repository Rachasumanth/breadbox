// SPDX-License-Identifier: AGPL-3.0-only
/**
 * End-to-end autonomous spec-to-verified-build pipeline (W10-1).
 *
 * Pure deterministic planner and finite-budget state machine executing:
 *   parse_spec -> select_parts -> wire_plan -> cad_envelope
 *              -> firmware_plan -> verify_gates -> report
 *
 * Guarantees:
 * - Strict zod validation of structured `ProjectSpec`.
 * - Injectable tool/verifier callbacks with deterministic offline defaults.
 * - Finite iteration, retry, repair-cycle, and tool-call budgets.
 * - Clean halt on unrecoverable errors or exhausted budgets.
 * - Honest auditable `BuildReport`: `overallPass` is true ONLY when every
 *   required gate passed with evidence and no errors or early stops occurred.
 */

import { z } from 'zod';
import {
  createDefaultDatasheetRag,
  type DatasheetCitation,
  type DatasheetRetriever,
} from './datasheetRag.js';

// ───────────────────────────── Stages & State Machine ─────────────────────────────

export const PIPELINE_STAGES = [
  'parse_spec',
  'select_parts',
  'wire_plan',
  'cad_envelope',
  'firmware_plan',
  'verify_gates',
  'report',
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export type PipelineGateName =
  | 'erc'
  | 'power_budget'
  | 'bom_budget'
  | 'cad_envelope'
  | 'compile'
  | 'sim'
  | 'acceptance';

export type GateStatus = 'pass' | 'fail' | 'skipped' | 'error';

export type PipelineStopReason =
  | 'completed'
  | 'spec_invalid'
  | 'budget_exhausted'
  | 'unrecoverable_error'
  | 'gate_failed'
  | 'aborted';

export type PipelineRunStatus = 'completed' | 'failed' | 'halted';

// ───────────────────────────── Structured ProjectSpec Schema ─────────────────────────────

export const PowerSourceSchema = z.object({
  kind: z.enum(['usb', 'battery', 'wall', 'solar', 'custom']),
  voltageV: z.number().finite().positive(),
  maxCurrentMa: z.number().finite().positive().optional(),
  partId: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
});

export type PowerSourceSpec = z.infer<typeof PowerSourceSchema>;

export const SizeEnvelopeSchema = z.object({
  width: z.number().finite().positive(),
  depth: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export type SizeEnvelopeMm = z.infer<typeof SizeEnvelopeSchema>;

export const ComponentRequirementSchema = z.union([
  z.string().min(1),
  z.object({
    partId: z.string().min(1).optional(),
    kind: z.string().min(1),
    count: z.number().int().positive().default(1),
    notes: z.string().optional(),
  }),
]);

export type ComponentRequirement = z.infer<typeof ComponentRequirementSchema>;

export const EnvironmentConstraintSchema = z.union([
  z.string().min(1),
  z.object({
    operatingTempC: z
      .object({ min: z.number().finite(), max: z.number().finite() })
      .refine((v) => v.max >= v.min, 'operatingTempC.max must be >= min')
      .optional(),
    ingressProtection: z.string().min(1).optional(),
    indoorOutdoor: z.enum(['indoor', 'outdoor', 'mixed']).optional(),
    mounting: z.string().min(1).optional(),
    notes: z.string().optional(),
  }),
]);

export type EnvironmentConstraint = z.infer<typeof EnvironmentConstraintSchema>;

export const AcceptanceTestSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  metric: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  gate: z
    .enum(['erc', 'power_budget', 'bom_budget', 'cad_envelope', 'compile', 'sim', 'acceptance'])
    .optional(),
});

export type AcceptanceTestSpec = z.infer<typeof AcceptanceTestSchema>;

export const ProjectSpecSchema = z.object({
  id: z.string().min(1).optional(),
  goal: z.string().trim().min(1, 'goal is required'),
  targetBoard: z.string().trim().min(1, 'targetBoard is required'),
  powerSource: PowerSourceSchema,
  budgetUsd: z.number().finite().positive('budgetUsd must be > 0'),
  sizeEnvelopeMm: SizeEnvelopeSchema,
  requiredSensors: z.array(ComponentRequirementSchema).default([]),
  requiredActuators: z.array(ComponentRequirementSchema).default([]),
  requiredConnectivity: z.array(z.string().trim().min(1)).default([]),
  environmentConstraints: z.array(EnvironmentConstraintSchema).default([]),
  acceptanceTests: z.array(AcceptanceTestSchema).min(1, 'at least one acceptanceTest is required'),
  notes: z.string().optional(),
});

export type ProjectSpec = z.infer<typeof ProjectSpecSchema>;
export type ProjectSpecInput = z.input<typeof ProjectSpecSchema>;

export interface NormalizedRequirement {
  partId?: string;
  kind: string;
  count: number;
  notes?: string;
}

export function normalizeRequirement(req: ComponentRequirement): NormalizedRequirement {
  if (typeof req === 'string') {
    const trimmed = req.trim();
    return { kind: trimmed, count: 1 };
  }
  return {
    partId: req.partId?.trim(),
    kind: req.kind.trim(),
    count: req.count ?? 1,
    notes: req.notes,
  };
}

export function validateProjectSpec(
  input: unknown,
): { ok: true; spec: ProjectSpec } | { ok: false; errors: string[] } {
  const result = ProjectSpecSchema.safeParse(input);
  if (result.success) return { ok: true, spec: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      return `${path}: ${issue.message}`;
    }),
  };
}

export function parseProjectSpec(input: unknown): ProjectSpec {
  const res = validateProjectSpec(input);
  if (!res.ok) {
    throw new UnrecoverablePipelineError(`Invalid ProjectSpec: ${res.errors.join('; ')}`, 'SPEC_INVALID');
  }
  return res.spec;
}

// ───────────────────────────── Artifacts & Evidence Types ─────────────────────────────

export interface SelectedPart {
  partId: string;
  role: 'board' | 'sensor' | 'actuator' | 'driver' | 'power' | 'display' | 'connectivity' | 'passive';
  quantity: number;
  unitCostUsd: number;
  rationale: string;
  citations: DatasheetCitation[];
}

export interface SelectedPartsArtifact {
  parts: SelectedPart[];
  totalCostUsd: number;
  estimatedPeakCurrentMa: number;
  warnings: string[];
  citations: DatasheetCitation[];
}

export interface WireConnection {
  from: string;
  to: string;
  net: string;
  voltageV?: number;
  note?: string;
}

export interface WirePlanArtifact {
  connections: WireConnection[];
  levelShiftersNeeded: string[];
  warnings: string[];
  citations: DatasheetCitation[];
}

export interface CadEnvelopeArtifact {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  fitsSpecEnvelope: boolean;
  mountHoles?: number;
  wallThicknessMm?: number;
  notes: string[];
}

export interface FirmwarePlanArtifact {
  boardTarget: string;
  framework: 'arduino' | 'esp-idf' | 'micropython' | 'pico-sdk' | 'custom';
  files: Array<{ path: string; purpose: string }>;
  libraries: string[];
  pinDefines: Record<string, string>;
  testHooks: string[];
  notes: string[];
}

export interface GateEvidence {
  gate: PipelineGateName;
  required: boolean;
  status: GateStatus;
  summary: string;
  evidence: string[];
  errors: string[];
  warnings: string[];
  metrics?: Record<string, number | string | boolean>;
  attempts: number;
  durationMs: number;
}

export interface GateCallbackResult {
  status: GateStatus;
  summary: string;
  evidence?: string[];
  errors?: string[];
  warnings?: string[];
  metrics?: Record<string, number | string | boolean>;
  required?: boolean;
}

export interface StageTraceEntry {
  stage: PipelineStage;
  status: 'ok' | 'failed' | 'skipped';
  attempt: number;
  cycle: number;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
  summary: string;
  toolCalls: number;
  citationsCount: number;
  error?: string;
  errorCode?: string;
  unrecoverable?: boolean;
}

export interface PipelineBudget {
  /** Maximum total stage executions across the entire run (including retries/repairs). */
  maxTotalIterations: number;
  /** Maximum retries after a recoverable error inside a single stage. */
  maxRetriesPerStage: number;
  /** Maximum repair cycles (re-running select/wire/cad/firmware after gate failures). */
  maxRepairCycles: number;
  /** Maximum tool invocations reported by callbacks across the run. */
  maxToolCalls: number;
  /** Optional wall-clock limit in milliseconds. */
  maxDurationMs?: number;
}

export const DEFAULT_PIPELINE_BUDGET: PipelineBudget = {
  maxTotalIterations: 16,
  maxRetriesPerStage: 1,
  maxRepairCycles: 0,
  maxToolCalls: 64,
};

export interface PipelineState {
  currentStage: PipelineStage;
  completedStages: PipelineStage[];
  spec?: ProjectSpec;
  specHash?: string;
  selectedParts?: SelectedPartsArtifact;
  wirePlan?: WirePlanArtifact;
  cadEnvelope?: CadEnvelopeArtifact;
  firmwarePlan?: FirmwarePlanArtifact;
  gates: GateEvidence[];
  trace: StageTraceEntry[];
  citations: DatasheetCitation[];
  iterationsUsed: number;
  toolCallsUsed: number;
  repairCyclesUsed: number;
  stageAttempts: Record<PipelineStage, number>;
  startedAtMs: number;
}

export interface PipelineCallbackContext {
  spec: ProjectSpec;
  specHash: string;
  state: Readonly<PipelineState>;
  rag: DatasheetRetriever;
  cycle: number;
  attempt: number;
  failedGates: readonly GateEvidence[];
  /** Call this to charge a tool invocation against `budget.maxToolCalls`. */
  recordToolCall: (count?: number) => void;
}

export interface PipelineCallbacks {
  selectParts?: (ctx: PipelineCallbackContext) => Promise<SelectedPartsArtifact> | SelectedPartsArtifact;
  planWiring?: (ctx: PipelineCallbackContext) => Promise<WirePlanArtifact> | WirePlanArtifact;
  planCadEnvelope?: (ctx: PipelineCallbackContext) => Promise<CadEnvelopeArtifact> | CadEnvelopeArtifact;
  planFirmware?: (ctx: PipelineCallbackContext) => Promise<FirmwarePlanArtifact> | FirmwarePlanArtifact;
  verifyGate?: (
    gate: PipelineGateName,
    ctx: PipelineCallbackContext,
  ) => Promise<GateCallbackResult> | GateCallbackResult;
  /** Return true when a failed gate run should trigger a repair cycle (bounded by `maxRepairCycles`). */
  shouldRepair?: (failedGates: readonly GateEvidence[], ctx: PipelineCallbackContext) => boolean;
  onEvent?: (event: PipelineEvent) => void;
}

export type PipelineEvent =
  | { type: 'stage_start'; stage: PipelineStage; attempt: number; cycle: number }
  | { type: 'stage_end'; entry: StageTraceEntry }
  | { type: 'gate_result'; gate: GateEvidence }
  | { type: 'repair_cycle'; cycle: number; failedGates: PipelineGateName[] }
  | { type: 'halt'; stage: PipelineStage; reason: PipelineStopReason; error: string };

export interface PipelineRunOptions {
  budget?: Partial<PipelineBudget>;
  callbacks?: PipelineCallbacks;
  rag?: DatasheetRetriever;
  /** Gates to execute during `verify_gates`. Defaults to all core gates. */
  gates?: readonly PipelineGateName[];
  /** Gates that are optional (skipped won't fail the build; fail/error still fails). */
  optionalGates?: readonly PipelineGateName[];
  /** External abort signal. */
  signal?: AbortSignal;
  /** Injectable deterministic clock in milliseconds. */
  now?: () => number;
}

export interface BuildReport {
  id: string;
  status: PipelineRunStatus;
  overallPass: boolean;
  stopReason: PipelineStopReason;
  spec?: ProjectSpec;
  specHash?: string;
  stagesExecuted: PipelineStage[];
  selectedParts?: SelectedPartsArtifact;
  wirePlan?: WirePlanArtifact;
  cadEnvelope?: CadEnvelopeArtifact;
  firmwarePlan?: FirmwarePlanArtifact;
  gates: GateEvidence[];
  passedGates: PipelineGateName[];
  failedGates: PipelineGateName[];
  skippedGates: PipelineGateName[];
  trace: StageTraceEntry[];
  groundingCitations: DatasheetCitation[];
  budget: {
    limits: PipelineBudget;
    iterationsUsed: number;
    toolCallsUsed: number;
    repairCyclesUsed: number;
    durationMs: number;
  };
  error?: string;
  summary: string;
  createdAtMs: number;
}

// ───────────────────────────── Errors & Pure Helpers ─────────────────────────────

export class UnrecoverablePipelineError extends Error {
  readonly unrecoverable = true;
  readonly code: string;

  constructor(message: string, code: string = 'UNRECOVERABLE') {
    super(message);
    this.name = 'UnrecoverablePipelineError';
    this.code = code;
  }
}

export function isUnrecoverableError(err: unknown): boolean {
  return Boolean(
    err instanceof UnrecoverablePipelineError ||
      (typeof err === 'object' && err !== null && (err as { unrecoverable?: boolean }).unrecoverable === true),
  );
}

/** Deterministic FNV-1a 32-bit hex hash of a JSON-canonicalized value. */
function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function computeSpecHash(spec: ProjectSpec): string {
  const canonical = canonicalStringify(spec);
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `spec-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function createInitialPipelineState(startedAtMs: number = 0): PipelineState {
  return {
    currentStage: 'parse_spec',
    completedStages: [],
    gates: [],
    trace: [],
    citations: [],
    iterationsUsed: 0,
    toolCallsUsed: 0,
    repairCyclesUsed: 0,
    stageAttempts: {
      parse_spec: 0,
      select_parts: 0,
      wire_plan: 0,
      cad_envelope: 0,
      firmware_plan: 0,
      verify_gates: 0,
      report: 0,
    },
    startedAtMs,
  };
}

/** Enforce valid sequential stage transitions (or entering `report` on halt). */
export function canAdvanceStage(from: PipelineStage, to: PipelineStage): boolean {
  if (to === 'report') return true;
  const fromIdx = PIPELINE_STAGES.indexOf(from);
  const toIdx = PIPELINE_STAGES.indexOf(to);
  if (fromIdx === -1 || toIdx === -1) return false;
  return toIdx === fromIdx + 1;
}

/**
 * Single source of truth for build honesty:
 * NEVER returns true if any gate failed/errored, any required gate was skipped,
 * there are no gates evaluated, the pipeline halted, or an error occurred.
 */
export function evaluateOverallPass(params: {
  stopReason: PipelineStopReason;
  gates: readonly GateEvidence[];
  error?: string;
}): boolean {
  if (params.stopReason !== 'completed') return false;
  if (params.error !== undefined) return false;
  if (params.gates.length === 0) return false;
  for (const g of params.gates) {
    if (g.status === 'fail' || g.status === 'error') return false;
    if (g.status === 'skipped' && g.required) return false;
  }
  return true;
}

function dedupeCitations(citations: readonly DatasheetCitation[]): DatasheetCitation[] {
  const seen = new Set<string>();
  const out: DatasheetCitation[] = [];
  for (const c of citations) {
    if (seen.has(c.snippetId)) continue;
    seen.add(c.snippetId);
    out.push(c);
  }
  return out;
}

// ───────────────────────────── Deterministic Default Reference Table ─────────────────────────────

interface RefPartSpec {
  costUsd: number;
  logicV: number;
  supplyMinV: number;
  supplyMaxV: number;
  peakMa: number;
  role: SelectedPart['role'];
  bus?: 'i2c' | 'spi' | 'uart' | 'single' | 'pwm' | 'analog' | 'power';
  defaultPins?: readonly string[];
}

const REFERENCE_PART_SPECS: Record<string, RefPartSpec> = {
  'arduino-uno-r3': { costUsd: 12, logicV: 5, supplyMinV: 5, supplyMaxV: 12, peakMa: 50, role: 'board' },
  'arduino-nano-v3': { costUsd: 6, logicV: 5, supplyMinV: 5, supplyMaxV: 12, peakMa: 45, role: 'board' },
  'arduino-mega-2560': { costUsd: 18, logicV: 5, supplyMinV: 5, supplyMaxV: 12, peakMa: 70, role: 'board' },
  'esp32-devkit-v1': { costUsd: 6, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5.5, peakMa: 400, role: 'board' },
  'esp32-s3-devkitc-1': { costUsd: 9, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5.5, peakMa: 450, role: 'board' },
  'raspberry-pi-pico': { costUsd: 4, logicV: 3.3, supplyMinV: 1.8, supplyMaxV: 5.5, peakMa: 100, role: 'board' },
  'hc-sr04': { costUsd: 2, logicV: 5, supplyMinV: 5, supplyMaxV: 5.5, peakMa: 15, role: 'sensor', bus: 'single', defaultPins: ['TRIG', 'ECHO'] },
  'mpu6050-imu': { costUsd: 2.5, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5, peakMa: 4, role: 'sensor', bus: 'i2c', defaultPins: ['SDA', 'SCL'] },
  'bmp280-barometer': { costUsd: 2, logicV: 3.3, supplyMinV: 1.8, supplyMaxV: 3.6, peakMa: 2, role: 'sensor', bus: 'i2c', defaultPins: ['SDA', 'SCL'] },
  'bh1750-light': { costUsd: 2, logicV: 3.3, supplyMinV: 2.4, supplyMaxV: 5, peakMa: 1, role: 'sensor', bus: 'i2c', defaultPins: ['SDA', 'SCL'] },
  'dht11': { costUsd: 1.5, logicV: 5, supplyMinV: 3.3, supplyMaxV: 5.5, peakMa: 3, role: 'sensor', bus: 'single', defaultPins: ['DATA'] },
  'dht22': { costUsd: 3.5, logicV: 5, supplyMinV: 3.3, supplyMaxV: 5.5, peakMa: 2, role: 'sensor', bus: 'single', defaultPins: ['DATA'] },
  'vl53l0x-tof': { costUsd: 4.5, logicV: 3.3, supplyMinV: 2.8, supplyMaxV: 5, peakMa: 40, role: 'sensor', bus: 'i2c', defaultPins: ['SDA', 'SCL', 'XSHUT'] },
  'soil-moisture-sensor': { costUsd: 2, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5, peakMa: 15, role: 'sensor', bus: 'analog', defaultPins: ['AO'] },
  'ldr-module': { costUsd: 1, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5, peakMa: 5, role: 'sensor', bus: 'analog', defaultPins: ['AO'] },
  'sg90-servo': { costUsd: 2.5, logicV: 3.3, supplyMinV: 4.8, supplyMaxV: 6, peakMa: 650, role: 'actuator', bus: 'pwm', defaultPins: ['SIG'] },
  'l298n-module': { costUsd: 3, logicV: 5, supplyMinV: 7, supplyMaxV: 35, peakMa: 20, role: 'driver', bus: 'pwm', defaultPins: ['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'] },
  'tb6612fng-module': { costUsd: 3.5, logicV: 3.3, supplyMinV: 2.5, supplyMaxV: 13.5, peakMa: 5, role: 'driver', bus: 'pwm', defaultPins: ['PWMA', 'AIN1', 'AIN2', 'STBY', 'PWMB', 'BIN1', 'BIN2'] },
  'ssd1306-oled-i2c': { costUsd: 3.5, logicV: 3.3, supplyMinV: 3.3, supplyMaxV: 5, peakMa: 25, role: 'display', bus: 'i2c', defaultPins: ['SDA', 'SCL'] },
  'lcd-16x2-i2c': { costUsd: 4, logicV: 5, supplyMinV: 5, supplyMaxV: 5.5, peakMa: 40, role: 'display', bus: 'i2c', defaultPins: ['SDA', 'SCL'] },
  'ws2812b-led-strip': { costUsd: 5, logicV: 5, supplyMinV: 5, supplyMaxV: 5.3, peakMa: 480, role: 'display', bus: 'single', defaultPins: ['DIN'] },
  'lm2596-buck-converter': { costUsd: 1.5, logicV: 5, supplyMinV: 4.5, supplyMaxV: 40, peakMa: 10, role: 'power', bus: 'power' },
  'ams1117-3v3': { costUsd: 0.5, logicV: 3.3, supplyMinV: 4.5, supplyMaxV: 15, peakMa: 10, role: 'power', bus: 'power' },
  'lipo-2s': { costUsd: 10, logicV: 7.4, supplyMinV: 6.4, supplyMaxV: 8.4, peakMa: 0, role: 'power', bus: 'power' },
  'lipo-3s': { costUsd: 14, logicV: 11.1, supplyMinV: 9.6, supplyMaxV: 12.6, peakMa: 0, role: 'power', bus: 'power' },
};

function resolveBoardId(boardInput: string, rag: DatasheetRetriever): string {
  const hits = rag.retrieve(boardInput, { topK: 1 });
  const top = hits.hits[0];
  if (top && REFERENCE_PART_SPECS[top.snippet.partId]?.role === 'board') {
    return top.snippet.partId;
  }
  const normalized = boardInput.toLowerCase().replace(/\s+/g, '-');
  if (REFERENCE_PART_SPECS[normalized]) return normalized;
  return boardInput;
}

function defaultSelectParts(ctx: PipelineCallbackContext): SelectedPartsArtifact {
  const { spec, rag } = ctx;
  const parts: SelectedPart[] = [];
  const warnings: string[] = [];
  const allCitations: DatasheetCitation[] = [];

  const boardId = resolveBoardId(spec.targetBoard, rag);
  const boardRef = REFERENCE_PART_SPECS[boardId];
  const boardHit = rag.retrieve(boardId, { topK: 2, partIds: [boardId] });
  const boardCitations = boardHit.citations;
  allCitations.push(...boardCitations);

  parts.push({
    partId: boardId,
    role: 'board',
    quantity: 1,
    unitCostUsd: boardRef?.costUsd ?? 10,
    rationale: `Selected target board '${spec.targetBoard}' (resolved: ${boardId}).`,
    citations: boardCitations,
  });

  if (!boardRef) {
    warnings.push(`Board '${spec.targetBoard}' is not in curated reference specs; using conservative cost/current defaults.`);
  }

  const addReqs = (reqs: readonly ComponentRequirement[], expectedRole: 'sensor' | 'actuator') => {
    for (const raw of reqs) {
      const req = normalizeRequirement(raw);
      const query = req.partId ? `${req.partId} ${req.kind}` : req.kind;
      const retrieved = rag.retrieve(query, { topK: 2 });
      const top = retrieved.hits[0];
      const partId = req.partId ?? top?.snippet.partId ?? req.kind.toLowerCase().replace(/\s+/g, '-');
      const ref = REFERENCE_PART_SPECS[partId];
      const citations = top ? [top.citation] : [];
      allCitations.push(...citations);
      if (!top) {
        warnings.push(`No curated datasheet hit found for ${expectedRole} '${req.kind}'.`);
      }
      parts.push({
        partId,
        role: ref?.role ?? expectedRole,
        quantity: req.count,
        unitCostUsd: ref?.costUsd ?? 4,
        rationale: top
          ? `Matched ${expectedRole} '${req.kind}' to ${top.snippet.partName} (score=${top.score.toFixed(2)}).`
          : `Unmatched ${expectedRole} '${req.kind}' carried forward verbatim.`,
        citations,
      });
    }
  };

  addReqs(spec.requiredSensors, 'sensor');
  addReqs(spec.requiredActuators, 'actuator');

  // Add buck converter automatically when power supply exceeds 6V and no regulator is listed
  const hasRegulator = parts.some((p) => p.partId === 'lm2596-buck-converter' || p.partId === 'ams1117-3v3');
  if (spec.powerSource.voltageV > 6.0 && !hasRegulator) {
    const buckHit = rag.retrieve('lm2596 buck step down 5v', { topK: 1, partIds: ['lm2596-buck-converter'] });
    allCitations.push(...buckHit.citations);
    parts.push({
      partId: 'lm2596-buck-converter',
      role: 'power',
      quantity: 1,
      unitCostUsd: REFERENCE_PART_SPECS['lm2596-buck-converter'].costUsd,
      rationale: `Added switching buck converter to step ${spec.powerSource.voltageV}V ${spec.powerSource.kind} supply down to regulated 5V.`,
      citations: buckHit.citations,
    });
  }

  // Flag Wi-Fi / BLE mismatch if Uno/Nano/Mega/Pico chosen without radio
  const needsWifi = spec.requiredConnectivity.some((c) => /wi-?fi/i.test(c));
  const boardHasWifi = boardId === 'esp32-devkit-v1' || boardId === 'esp32-s3-devkitc-1';
  if (needsWifi && !boardHasWifi) {
    warnings.push(`Spec requires Wi-Fi connectivity, but '${boardId}' does not have built-in Wi-Fi.`);
  }

  const totalCostUsd = Number(parts.reduce((s, p) => s + p.unitCostUsd * p.quantity, 0).toFixed(2));
  const estimatedPeakCurrentMa = parts.reduce((s, p) => {
    const ref = REFERENCE_PART_SPECS[p.partId];
    return s + (ref?.peakMa ?? 30) * p.quantity;
  }, 0);

  return {
    parts,
    totalCostUsd,
    estimatedPeakCurrentMa,
    warnings,
    citations: dedupeCitations(allCitations),
  };
}

function defaultPlanWiring(ctx: PipelineCallbackContext): WirePlanArtifact {
  const { state, spec, rag } = ctx;
  const parts = state.selectedParts?.parts ?? [];
  const board = parts.find((p) => p.role === 'board');
  const boardId = board?.partId ?? spec.targetBoard;
  const boardRef = REFERENCE_PART_SPECS[boardId];
  const boardLogicV = boardRef?.logicV ?? 3.3;

  const connections: WireConnection[] = [];
  const levelShiftersNeeded: string[] = [];
  const warnings: string[] = [];
  const citations: DatasheetCitation[] = [];

  for (const part of parts) {
    if (part.role === 'board') continue;
    const ref = REFERENCE_PART_SPECS[part.partId];
    if (part.role === 'power' && part.partId === 'lm2596-buck-converter') {
      connections.push(
        { from: 'POWER.PLUS', to: `${part.partId}.IN+`, net: 'VIN', voltageV: spec.powerSource.voltageV },
        { from: 'POWER.MINUS', to: `${part.partId}.IN-`, net: 'GND', voltageV: 0 },
        { from: `${part.partId}.OUT+`, to: `${boardId}.${boardLogicV === 5 ? '5V' : 'VIN'}`, net: '5V', voltageV: 5 },
      );
      citations.push(...part.citations);
      continue;
    }

    const rail = ref && ref.supplyMinV >= 4.8 ? '5V' : boardLogicV === 3.3 ? '3V3' : '5V';
    const railV = rail === '5V' ? 5 : 3.3;
    connections.push(
      { from: `${boardId}.${rail}`, to: `${part.partId}.VCC`, net: rail, voltageV: railV },
      { from: `${boardId}.GND`, to: `${part.partId}.GND`, net: 'GND', voltageV: 0 },
    );

    if (ref?.bus === 'i2c') {
      const sdaPin = boardId.includes('esp32-s3') ? 'GPIO8' : boardId.includes('esp32') ? 'GPIO21' : boardId.includes('mega') ? 'D20' : boardId.includes('pico') ? 'GP4' : 'A4';
      const sclPin = boardId.includes('esp32-s3') ? 'GPIO9' : boardId.includes('esp32') ? 'GPIO22' : boardId.includes('mega') ? 'D21' : boardId.includes('pico') ? 'GP5' : 'A5';
      connections.push(
        { from: `${boardId}.${sdaPin}`, to: `${part.partId}.SDA`, net: 'I2C_SDA', voltageV: boardLogicV },
        { from: `${boardId}.${sclPin}`, to: `${part.partId}.SCL`, net: 'I2C_SCL', voltageV: boardLogicV },
      );
    } else if (ref?.defaultPins) {
      for (const pin of ref.defaultPins) {
        connections.push({
          from: `${boardId}.SIG_${part.partId}_${pin}`,
          to: `${part.partId}.${pin}`,
          net: `${part.partId.toUpperCase()}_${pin}`,
          voltageV: boardLogicV,
        });
      }
    }

    // Check 5V logic output into 3.3V MCU
    if (boardLogicV === 3.3 && ref && ref.logicV >= 5) {
      const msg = `${part.partId} uses 5V logic while ${boardId} is 3.3V (not 5V tolerant) — add divider or logic level shifter.`;
      levelShiftersNeeded.push(msg);
      warnings.push(msg);
      const hit = rag.retrieve(`${part.partId} level shifter 3.3v`, { topK: 1, partIds: [part.partId] });
      citations.push(...hit.citations);
    }
  }

  return {
    connections,
    levelShiftersNeeded,
    warnings,
    citations: dedupeCitations(citations),
  };
}

function defaultPlanCadEnvelope(ctx: PipelineCallbackContext): CadEnvelopeArtifact {
  const { spec } = ctx;
  const { width, depth, height } = spec.sizeEnvelopeMm;
  const wallThicknessMm = 2.5;
  return {
    widthMm: width,
    depthMm: depth,
    heightMm: height,
    fitsSpecEnvelope: true,
    mountHoles: 4,
    wallThicknessMm,
    notes: [`Enclosure shell sized to ${width}x${depth}x${height} mm (wall ${wallThicknessMm} mm, 4 mount holes).`],
  };
}

function defaultPlanFirmware(ctx: PipelineCallbackContext): FirmwarePlanArtifact {
  const { spec, state } = ctx;
  const boardId = state.selectedParts?.parts.find((p) => p.role === 'board')?.partId ?? spec.targetBoard;
  const framework = boardId.includes('pico') ? 'arduino' : 'arduino';
  const libraries = new Set<string>();
  const pinDefines: Record<string, string> = {};

  for (const conn of state.wirePlan?.connections ?? []) {
    if (conn.net === 'I2C_SDA' || conn.net === 'I2C_SCL') {
      libraries.add('Wire');
      pinDefines[conn.net] = conn.from.split('.')[1] ?? conn.from;
    }
  }
  for (const p of state.selectedParts?.parts ?? []) {
    if (p.partId === 'ssd1306-oled-i2c') libraries.add('Adafruit_SSD1306');
    if (p.partId === 'mpu6050-imu') libraries.add('Adafruit_MPU6050');
    if (p.partId === 'bmp280-barometer') libraries.add('Adafruit_BMP280');
    if (p.partId === 'bh1750-light') libraries.add('BH1750');
    if (p.partId === 'dht11' || p.partId === 'dht22') libraries.add('DHT');
    if (p.partId === 'vl53l0x-tof') libraries.add('Adafruit_VL53L0X');
    if (p.partId === 'sg90-servo') libraries.add('Servo');
    if (p.partId === 'ws2812b-led-strip') libraries.add('Adafruit_NeoPixel');
    if (p.partId === 'lcd-16x2-i2c') libraries.add('LiquidCrystal_I2C');
  }

  return {
    boardTarget: boardId,
    framework,
    files: [
      { path: 'src/main.ino', purpose: 'Main setup/loop implementing project spec control logic.' },
      { path: 'src/pins.h', purpose: 'Canonical pin definitions matching wire_plan.' },
    ],
    libraries: [...libraries].sort(),
    pinDefines,
    testHooks: spec.acceptanceTests.map((t) => `${t.id}: ${t.description}`),
    notes: [`Firmware plan targets '${boardId}' (${framework}).`],
  };
}

function defaultVerifyGate(gate: PipelineGateName, ctx: PipelineCallbackContext): GateCallbackResult {
  const { spec, state } = ctx;
  switch (gate) {
    case 'bom_budget': {
      const cost = state.selectedParts?.totalCostUsd ?? 0;
      const ok = cost <= spec.budgetUsd;
      return {
        status: ok ? 'pass' : 'fail',
        summary: ok
          ? `BOM $${cost.toFixed(2)} <= budget $${spec.budgetUsd.toFixed(2)}`
          : `BOM $${cost.toFixed(2)} exceeds budget $${spec.budgetUsd.toFixed(2)}`,
        evidence: [`totalCostUsd=${cost.toFixed(2)}`, `budgetUsd=${spec.budgetUsd.toFixed(2)}`],
        errors: ok ? [] : [`Over budget by $${(cost - spec.budgetUsd).toFixed(2)}`],
        metrics: { totalCostUsd: cost, budgetUsd: spec.budgetUsd },
      };
    }
    case 'power_budget': {
      const peakMa = state.selectedParts?.estimatedPeakCurrentMa ?? 0;
      const supplyMa = spec.powerSource.maxCurrentMa;
      if (supplyMa !== undefined && peakMa > supplyMa) {
        return {
          status: 'fail',
          summary: `Peak load ${peakMa} mA exceeds supply limit ${supplyMa} mA`,
          evidence: [`estimatedPeakCurrentMa=${peakMa}`, `supplyMaxCurrentMa=${supplyMa}`],
          errors: [`Power deficit: ${peakMa - supplyMa} mA`],
          metrics: { estimatedPeakCurrentMa: peakMa, supplyMaxCurrentMa: supplyMa },
        };
      }
      return {
        status: 'pass',
        summary: supplyMa !== undefined
          ? `Peak load ${peakMa} mA within supply limit ${supplyMa} mA`
          : `Estimated peak load ${peakMa} mA (no explicit maxCurrentMa constraint)`,
        evidence: [`estimatedPeakCurrentMa=${peakMa}`, `supplyVoltageV=${spec.powerSource.voltageV}`],
        warnings: supplyMa === undefined ? ['powerSource.maxCurrentMa not specified'] : [],
        metrics: { estimatedPeakCurrentMa: peakMa, supplyVoltageV: spec.powerSource.voltageV },
      };
    }
    case 'cad_envelope': {
      const cad = state.cadEnvelope;
      if (!cad) {
        return { status: 'error', summary: 'No CAD envelope artifact produced', errors: ['Missing cadEnvelope'] };
      }
      const env = spec.sizeEnvelopeMm;
      const fits = cad.widthMm <= env.width && cad.depthMm <= env.depth && cad.heightMm <= env.height && cad.fitsSpecEnvelope;
      return {
        status: fits ? 'pass' : 'fail',
        summary: fits
          ? `Enclosure ${cad.widthMm}x${cad.depthMm}x${cad.heightMm} mm fits ${env.width}x${env.depth}x${env.height} mm`
          : `Enclosure ${cad.widthMm}x${cad.depthMm}x${cad.heightMm} mm exceeds ${env.width}x${env.depth}x${env.height} mm`,
        evidence: [
          `actual=${cad.widthMm}x${cad.depthMm}x${cad.heightMm}mm`,
          `limit=${env.width}x${env.depth}x${env.height}mm`,
        ],
        errors: fits ? [] : ['CAD dimensions exceed ProjectSpec.sizeEnvelopeMm'],
        metrics: { widthMm: cad.widthMm, depthMm: cad.depthMm, heightMm: cad.heightMm },
      };
    }
    case 'erc': {
      const shifters = state.wirePlan?.levelShiftersNeeded ?? [];
      if (shifters.length > 0) {
        return {
          status: 'fail',
          summary: `ERC flagged ${shifters.length} logic-level mismatch(es)`,
          evidence: shifters,
          errors: shifters,
        };
      }
      const connCount = state.wirePlan?.connections.length ?? 0;
      return {
        status: 'pass',
        summary: `ERC passed across ${connCount} planned connection(s)`,
        evidence: [`connections=${connCount}`, 'levelShiftersNeeded=0'],
        metrics: { connections: connCount },
      };
    }
    case 'compile':
    case 'sim':
    case 'acceptance': {
      // Without an injected verifier callback, do NOT fabricate a pass for compile/sim/acceptance.
      return {
        status: 'skipped',
        summary: `${gate} verifier not provided (not verified)`,
        evidence: [`gate=${gate}`, 'reason=no_verifier_callback'],
        warnings: [`${gate} was skipped because no verifier callback was injected.`],
      };
    }
  }
}

export const DEFAULT_PIPELINE_GATES: readonly PipelineGateName[] = [
  'bom_budget',
  'power_budget',
  'erc',
  'cad_envelope',
  'compile',
  'sim',
  'acceptance',
];

// ───────────────────────────── Main Pipeline Runner ─────────────────────────────

export async function runSpecPipeline(
  rawSpec: unknown,
  options: PipelineRunOptions = {},
): Promise<BuildReport> {
  const now = options.now ?? (() => Date.now());
  const startedAtMs = now();
  const rag = options.rag ?? createDefaultDatasheetRag();
  const callbacks = options.callbacks ?? {};
  const emit = callbacks.onEvent ?? (() => {});

  const budget: PipelineBudget = {
    maxTotalIterations: options.budget?.maxTotalIterations ?? DEFAULT_PIPELINE_BUDGET.maxTotalIterations,
    maxRetriesPerStage: options.budget?.maxRetriesPerStage ?? DEFAULT_PIPELINE_BUDGET.maxRetriesPerStage,
    maxRepairCycles: options.budget?.maxRepairCycles ?? DEFAULT_PIPELINE_BUDGET.maxRepairCycles,
    maxToolCalls: options.budget?.maxToolCalls ?? DEFAULT_PIPELINE_BUDGET.maxToolCalls,
    maxDurationMs: options.budget?.maxDurationMs,
  };

  const gatesToRun = options.gates ?? DEFAULT_PIPELINE_GATES;
  const optionalSet = new Set<PipelineGateName>(options.optionalGates ?? []);
  const state = createInitialPipelineState(startedAtMs);

  let stopReason: PipelineStopReason = 'completed';
  let fatalError: string | undefined;
  let lastFailedGates: GateEvidence[] = [];

  const checkBudgetsBeforeIteration = (stage: PipelineStage): { ok: true } | { ok: false; reason: PipelineStopReason; error: string } => {
    if (options.signal?.aborted) {
      return { ok: false, reason: 'aborted', error: `Pipeline aborted before stage '${stage}'.` };
    }
    if (state.iterationsUsed >= budget.maxTotalIterations) {
      return {
        ok: false,
        reason: 'budget_exhausted',
        error: `Iteration budget exhausted (${state.iterationsUsed}/${budget.maxTotalIterations}) before stage '${stage}'.`,
      };
    }
    if (budget.maxDurationMs !== undefined && now() - startedAtMs > budget.maxDurationMs) {
      return {
        ok: false,
        reason: 'budget_exhausted',
        error: `Duration budget exhausted (${now() - startedAtMs}ms/${budget.maxDurationMs}ms) before stage '${stage}'.`,
      };
    }
    return { ok: true };
  };

  const buildReport = (reportEntry?: StageTraceEntry): BuildReport => {
    if (reportEntry) state.trace.push(reportEntry);

    const passedGates = state.gates.filter((g) => g.status === 'pass').map((g) => g.gate);
    const failedGates = state.gates
      .filter((g) => g.status === 'fail' || g.status === 'error')
      .map((g) => g.gate);
    const skippedGates = state.gates.filter((g) => g.status === 'skipped').map((g) => g.gate);
    const requiredSkipped = state.gates.filter((g) => g.status === 'skipped' && g.required).map((g) => g.gate);

    if (stopReason === 'completed' && (failedGates.length > 0 || requiredSkipped.length > 0)) {
      stopReason = 'gate_failed';
    }

    const overallPass = evaluateOverallPass({
      stopReason,
      gates: state.gates,
      error: fatalError,
    });

    const status: PipelineRunStatus =
      overallPass
        ? 'completed'
        : stopReason === 'completed' || stopReason === 'gate_failed'
          ? 'failed'
          : 'halted';

    const stagesExecuted = state.trace.map((t) => t.stage);
    const finishedAtMs = now();
    const parts: string[] = [
      overallPass ? 'PASS' : `FAIL (${stopReason})`,
      `${passedGates.length}/${state.gates.length} gates passed`,
    ];
    if (failedGates.length > 0) parts.push(`failed: ${failedGates.join(', ')}`);
    if (requiredSkipped.length > 0) parts.push(`unverified: ${requiredSkipped.join(', ')}`);
    if (fatalError) parts.push(`error: ${fatalError}`);

    return {
      id: `${state.specHash ?? 'spec-invalid'}-build`,
      status,
      overallPass,
      stopReason,
      spec: state.spec,
      specHash: state.specHash,
      stagesExecuted,
      selectedParts: state.selectedParts,
      wirePlan: state.wirePlan,
      cadEnvelope: state.cadEnvelope,
      firmwarePlan: state.firmwarePlan,
      gates: state.gates,
      passedGates,
      failedGates,
      skippedGates,
      trace: state.trace,
      groundingCitations: dedupeCitations(state.citations),
      budget: {
        limits: budget,
        iterationsUsed: state.iterationsUsed,
        toolCallsUsed: state.toolCallsUsed,
        repairCyclesUsed: state.repairCyclesUsed,
        durationMs: Math.max(0, finishedAtMs - startedAtMs),
      },
      error: fatalError,
      summary: parts.join(' · '),
      createdAtMs: finishedAtMs,
    };
  };

  const finalizeWithReportStage = (): BuildReport => {
    const t0 = now();
    state.currentStage = 'report';
    state.stageAttempts.report += 1;
    const t1 = now();
    const entry: StageTraceEntry = {
      stage: 'report',
      status: fatalError ? 'failed' : 'ok',
      attempt: state.stageAttempts.report,
      cycle: state.repairCyclesUsed,
      startedAtMs: t0,
      endedAtMs: t1,
      durationMs: Math.max(0, t1 - t0),
      summary: fatalError ? `Report emitted after halt: ${stopReason}` : 'Audit report generated.',
      toolCalls: 0,
      citationsCount: dedupeCitations(state.citations).length,
      ...(fatalError ? { error: fatalError } : {}),
    };
    emit({ type: 'stage_start', stage: 'report', attempt: entry.attempt, cycle: entry.cycle });
    emit({ type: 'stage_end', entry });
    return buildReport(entry);
  };

  const executeStage = async <T>(
    stage: Exclude<PipelineStage, 'report'>,
    cycle: number,
    fn: (ctx: PipelineCallbackContext) => Promise<T> | T,
    summarize: (out: T) => { summary: string; citationsCount?: number },
  ): Promise<{ ok: true; value: T } | { ok: false }> => {
    const maxAttempts = Math.max(1, 1 + budget.maxRetriesPerStage);
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const budgetCheck = checkBudgetsBeforeIteration(stage);
      if (!budgetCheck.ok) {
        stopReason = budgetCheck.reason;
        fatalError = budgetCheck.error;
        emit({ type: 'halt', stage, reason: budgetCheck.reason, error: budgetCheck.error });
        return { ok: false };
      }

      state.currentStage = stage;
      state.iterationsUsed += 1;
      state.stageAttempts[stage] += 1;
      const t0 = now();
      let stageToolCalls = 0;

      emit({ type: 'stage_start', stage, attempt, cycle });

      const ctx: PipelineCallbackContext = {
        spec: state.spec!,
        specHash: state.specHash!,
        state,
        rag,
        cycle,
        attempt,
        failedGates: lastFailedGates,
        recordToolCall: (count: number = 1) => {
          const n = Math.max(0, Math.floor(count));
          stageToolCalls += n;
          state.toolCallsUsed += n;
          if (state.toolCallsUsed > budget.maxToolCalls) {
            throw new UnrecoverablePipelineError(
              `Tool call budget exhausted (${state.toolCallsUsed}/${budget.maxToolCalls}) in stage '${stage}'.`,
              'TOOL_BUDGET_EXHAUSTED',
            );
          }
        },
      };

      try {
        const value = await fn(ctx);
        const t1 = now();
        const meta = summarize(value);
        const entry: StageTraceEntry = {
          stage,
          status: 'ok',
          attempt,
          cycle,
          startedAtMs: t0,
          endedAtMs: t1,
          durationMs: Math.max(0, t1 - t0),
          summary: meta.summary,
          toolCalls: stageToolCalls,
          citationsCount: meta.citationsCount ?? 0,
        };
        state.trace.push(entry);
        if (!state.completedStages.includes(stage)) state.completedStages.push(stage);
        emit({ type: 'stage_end', entry });
        return { ok: true, value };
      } catch (err) {
        lastError = err;
        const t1 = now();
        const message = err instanceof Error ? err.message : String(err);
        const unrec = isUnrecoverableError(err);
        const code =
          err instanceof UnrecoverablePipelineError ? err.code : unrec ? 'UNRECOVERABLE' : 'STAGE_ERROR';
        const entry: StageTraceEntry = {
          stage,
          status: 'failed',
          attempt,
          cycle,
          startedAtMs: t0,
          endedAtMs: t1,
          durationMs: Math.max(0, t1 - t0),
          summary: `Stage '${stage}' failed: ${message}`,
          toolCalls: stageToolCalls,
          citationsCount: 0,
          error: message,
          errorCode: code,
          unrecoverable: unrec,
        };
        state.trace.push(entry);
        emit({ type: 'stage_end', entry });

        if (unrec) {
          stopReason =
            code === 'TOOL_BUDGET_EXHAUSTED' ? 'budget_exhausted' : 'unrecoverable_error';
          fatalError = message;
          emit({ type: 'halt', stage, reason: stopReason, error: message });
          return { ok: false };
        }
      }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    stopReason = 'unrecoverable_error';
    fatalError = `Stage '${stage}' failed after ${maxAttempts} attempt(s): ${message}`;
    emit({ type: 'halt', stage, reason: stopReason, error: fatalError });
    return { ok: false };
  };

  // ── Stage 1: parse_spec ──
  const parseStart = now();
  state.currentStage = 'parse_spec';
  state.iterationsUsed += 1;
  state.stageAttempts.parse_spec += 1;
  emit({ type: 'stage_start', stage: 'parse_spec', attempt: 1, cycle: 0 });

  const validation = validateProjectSpec(rawSpec);
  const parseEnd = now();
  if (!validation.ok) {
    const errMsg = `Invalid ProjectSpec: ${validation.errors.join('; ')}`;
    const entry: StageTraceEntry = {
      stage: 'parse_spec',
      status: 'failed',
      attempt: 1,
      cycle: 0,
      startedAtMs: parseStart,
      endedAtMs: parseEnd,
      durationMs: Math.max(0, parseEnd - parseStart),
      summary: 'Spec validation failed.',
      toolCalls: 0,
      citationsCount: 0,
      error: errMsg,
      errorCode: 'SPEC_INVALID',
      unrecoverable: true,
    };
    state.trace.push(entry);
    emit({ type: 'stage_end', entry });
    stopReason = 'spec_invalid';
    fatalError = errMsg;
    emit({ type: 'halt', stage: 'parse_spec', reason: 'spec_invalid', error: errMsg });
    return finalizeWithReportStage();
  }

  state.spec = validation.spec;
  state.specHash = computeSpecHash(validation.spec);
  state.completedStages.push('parse_spec');
  const parseOkEntry: StageTraceEntry = {
    stage: 'parse_spec',
    status: 'ok',
    attempt: 1,
    cycle: 0,
    startedAtMs: parseStart,
    endedAtMs: parseEnd,
    durationMs: Math.max(0, parseEnd - parseStart),
    summary: `Validated spec ${state.specHash} (${validation.spec.targetBoard}, $${validation.spec.budgetUsd}).`,
    toolCalls: 0,
    citationsCount: 0,
  };
  state.trace.push(parseOkEntry);
  emit({ type: 'stage_end', entry: parseOkEntry });

  // ── Stages 2-6 (with optional bounded repair cycles) ──
  const maxCycles = 1 + Math.max(0, budget.maxRepairCycles);
  for (let cycle = 0; cycle < maxCycles; cycle++) {
    if (cycle > 0) {
      state.repairCyclesUsed = cycle;
      emit({
        type: 'repair_cycle',
        cycle,
        failedGates: lastFailedGates.map((g) => g.gate),
      });
    }

    // select_parts
    const partsRes = await executeStage(
      'select_parts',
      cycle,
      (ctx) => (callbacks.selectParts ? callbacks.selectParts(ctx) : defaultSelectParts(ctx)),
      (out) => ({
        summary: `Selected ${out.parts.length} part(s), total $${out.totalCostUsd.toFixed(2)}, peak ${out.estimatedPeakCurrentMa} mA.`,
        citationsCount: out.citations.length,
      }),
    );
    if (!partsRes.ok) return finalizeWithReportStage();
    state.selectedParts = partsRes.value;
    state.citations.push(...partsRes.value.citations);

    // wire_plan
    const wireRes = await executeStage(
      'wire_plan',
      cycle,
      (ctx) => (callbacks.planWiring ? callbacks.planWiring(ctx) : defaultPlanWiring(ctx)),
      (out) => ({
        summary: `Planned ${out.connections.length} connection(s), ${out.levelShiftersNeeded.length} level-shift warning(s).`,
        citationsCount: out.citations.length,
      }),
    );
    if (!wireRes.ok) return finalizeWithReportStage();
    state.wirePlan = wireRes.value;
    state.citations.push(...wireRes.value.citations);

    // cad_envelope
    const cadRes = await executeStage(
      'cad_envelope',
      cycle,
      (ctx) => (callbacks.planCadEnvelope ? callbacks.planCadEnvelope(ctx) : defaultPlanCadEnvelope(ctx)),
      (out) => ({
        summary: `CAD envelope ${out.widthMm}x${out.depthMm}x${out.heightMm} mm (fits=${out.fitsSpecEnvelope}).`,
      }),
    );
    if (!cadRes.ok) return finalizeWithReportStage();
    state.cadEnvelope = cadRes.value;

    // firmware_plan
    const fwRes = await executeStage(
      'firmware_plan',
      cycle,
      (ctx) => (callbacks.planFirmware ? callbacks.planFirmware(ctx) : defaultPlanFirmware(ctx)),
      (out) => ({
        summary: `Firmware plan: ${out.files.length} file(s), ${out.libraries.length} lib(s), ${out.testHooks.length} test hook(s).`,
      }),
    );
    if (!fwRes.ok) return finalizeWithReportStage();
    state.firmwarePlan = fwRes.value;

    // verify_gates
    const verifyRes = await executeStage(
      'verify_gates',
      cycle,
      async (ctx) => {
        const results: GateEvidence[] = [];
        for (const gate of gatesToRun) {
          const g0 = now();
          const required = !optionalSet.has(gate);
          try {
            const raw = callbacks.verifyGate
              ? await callbacks.verifyGate(gate, ctx)
              : defaultVerifyGate(gate, ctx);
            const g1 = now();
            const evidence: GateEvidence = {
              gate,
              required: raw.required ?? required,
              status: raw.status,
              summary: raw.summary,
              evidence: raw.evidence ?? [],
              errors: raw.errors ?? [],
              warnings: raw.warnings ?? [],
              metrics: raw.metrics,
              attempts: cycle + 1,
              durationMs: Math.max(0, g1 - g0),
            };
            results.push(evidence);
            emit({ type: 'gate_result', gate: evidence });
          } catch (err) {
            const g1 = now();
            const message = err instanceof Error ? err.message : String(err);
            const evidence: GateEvidence = {
              gate,
              required,
              status: 'error',
              summary: `Verifier threw error: ${message}`,
              evidence: [`exception=${message}`],
              errors: [message],
              warnings: [],
              attempts: cycle + 1,
              durationMs: Math.max(0, g1 - g0),
            };
            results.push(evidence);
            emit({ type: 'gate_result', gate: evidence });
            if (isUnrecoverableError(err)) throw err;
          }
        }
        return results;
      },
      (out) => {
        const p = out.filter((g) => g.status === 'pass').length;
        const f = out.filter((g) => g.status === 'fail' || g.status === 'error').length;
        const s = out.filter((g) => g.status === 'skipped').length;
        return { summary: `Verified ${out.length} gate(s): ${p} pass, ${f} fail/error, ${s} skipped.` };
      },
    );
    if (!verifyRes.ok) return finalizeWithReportStage();

    state.gates = verifyRes.value;
    lastFailedGates = state.gates.filter(
      (g) => g.status === 'fail' || g.status === 'error' || (g.status === 'skipped' && g.required),
    );

    if (lastFailedGates.length === 0) break;

    const wantsRepair =
      cycle < maxCycles - 1 &&
      Boolean(callbacks.shouldRepair?.(lastFailedGates, {
        spec: state.spec!,
        specHash: state.specHash!,
        state,
        rag,
        cycle,
        attempt: 1,
        failedGates: lastFailedGates,
        recordToolCall: () => {},
      }));
    if (!wantsRepair) break;
  }

  return finalizeWithReportStage();
}
