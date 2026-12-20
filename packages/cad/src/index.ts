import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Diagnostic, ProjectDoc, PartLookup } from '@breadbox/schema';
import { runManifoldCad, type EngineComponent, type EngineOptions } from './manifoldEngine.js';
import { analyzeStlDfm, type CadDfmMetrics, type CadShellInfo } from './dfm.js';
import {
  buildPrintability,
  evaluatePrintReadiness,
  normalizeDfmMetrics,
  PRINT_READY_DEFAULTS,
  summarizeCadParts,
  type CadPrintIssue,
  type CadPrintability,
} from './printReady.js';
import type { CadPrimitive, CustomCadSpec } from './custom.js';

export type { CadPrimitive, CustomCadSpec, CadPrimitiveType, CadBooleanOperation } from './custom.js';
export {
  MIN_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_POSITION_MM,
  MAX_CUSTOM_PRIMITIVE_ROTATION_DEG,
  MAX_CUSTOM_PRIMITIVE_SEGMENTS,
} from './custom.js';
export { STEP_EXPORT_UNAVAILABLE_REASON } from './manifoldEngine.js';
export {
  PRINT_READY_DEFAULTS,
  evaluatePrintReadiness,
  buildPrintability,
  normalizeDfmMetrics,
  summarizeCadParts,
  type PrintReadyDefaults,
  type PrintReadinessOptions,
  type PrintReadinessInput,
  type PrintReadinessResult,
  type CadPrintIssue,
  type CadPrintIssueCode,
  type CadPrintability,
  type CadPartSummary,
} from './printReady.js';
export {
  analyzeMeshDfm,
  analyzeStlDfm,
  analyzeCadSolids,
  checkComponentAgainstCad,
  parseBinaryStl,
  primitiveToSolidBox,
  DEFAULT_BUILD_VOLUME_MM,
  DEFAULT_MIN_WALL_MM,
  DEFAULT_MAX_OVERHANG_DEG,
  DEFAULT_BED_CONTACT_TOLERANCE_MM,
  type Vec3,
  type RawTriangleMesh,
  type CadShellInfo,
  type CadOverhangRegion,
  type CadSolidBox,
  type CadDfmOptions,
  type CadDfmMetrics,
  type CadDfmReport,
  type ComponentAabbInput,
  type CadGeometryInput,
  type CadCollisionFix,
  type CadCollisionDetail,
  type ComponentCadCheckOptions,
  type ComponentCadCheckResult,
  type CadSolidsAnalysis,
} from './dfm.js';
export {
  packPartsOnBed,
  advisePartOrientation,
  estimatePrintJob,
  DEFAULT_PRINTER_BED_MM,
  PRINTER_BED_PRESETS,
  FILAMENT_MATERIALS,
  type PrinterBedPreset,
  type PrinterBedPresetId,
  type PackPartInput,
  type PackingOptions,
  type Rect2D,
  type PackedPlacement,
  type PackedPlate,
  type RejectedPart,
  type PackingDiagnostic,
  type PackingResult,
  type OrientationId,
  type OrientationAdvisorOptions,
  type OrientationScore,
  type OrientationAdvisorResult,
  type FilamentMaterialId,
  type FilamentMaterialSpec,
  type SlicerGeometryInput,
  type SlicerOptions,
  type SlicerLayerBreakdown,
  type SlicerDurationBreakdown,
  type SlicerEstimate,
} from './packing.js';
export {
  buildEnclosurePlan,
  validateEnclosureSpec,
  analyzeDfmHeatmap,
  type EnclosureLidType,
  type EnclosureSealType,
  type EnclosureScrewSize,
  type EnclosureFace,
  type EnclosureCutoutKind,
  type CableGlandSize,
  type PcbStandoffSpec,
  type VentSlotGroupSpec,
  type EnclosureCutoutSpec,
  type SnapTabSpec,
  type ParametricEnclosureSpec,
  type EnclosureIssue,
  type FastenerBomItem,
  type ResolvedBoss,
  type ResolvedStandoff,
  type ResolvedVentSlot,
  type ResolvedCutout,
  type ResolvedSnapTab,
  type ResolvedSealProfile,
  type EnclosureGeometryPlan,
  type EnclosurePlanResult,
  type HeatmapRiskCategory,
  type DfmHeatmapOptions,
  type DfmHeatmapFace,
  type DfmHeatmapFix,
  type DfmHeatmapSummary,
  type DfmHeatmapResult,
} from './enclosureStudio.js';

export type CadKind = 'plate' | 'enclosure' | 'standoffs' | 'bracket-motor' | 'bracket-servo' | 'bracket-ultrasonic' | 'custom';

export interface CadCutoutOption {
  name?: string;
  widthMm?: number;
  heightMm?: number;
  depthMm?: number;
  target?: string;
  xMm?: number;
  zMm?: number;
}

export interface CadOptions {
  thicknessMm?: number;
  marginMm?: number;
  wallMm?: number;
  clearanceMm?: number;
  holeDiameterMm?: number;
  filletMm?: number;
  slotCount?: number;
  targetComponentId?: string;
  pillarHeightMm?: number;
  ventCount?: number;
  cutouts?: CadCutoutOption[];
  /** Parametric custom model spec (used when kind === 'custom'). */
  custom?: CustomCadSpec;
  /** Allow multiple disconnected solid shells (e.g. enclosure + lid, standoffs). */
  multiPart?: boolean;
  name?: string;
}

export interface CadComponentInput {
  id: string;
  name: string;
  bbox: [number, number, number];
  position: [number, number, number];
  category: string;
  partId?: string;
  frames: Array<{ id: string; type: string; position: [number, number, number] }>;
}

export interface CadRequest {
  kind: CadKind;
  components: CadComponentInput[];
  options?: CadOptions;
}

export interface RawCadDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  why?: string;
  data?: Record<string, unknown>;
}

export interface CadResult {
  ok: boolean;
  error?: string;
  kind?: CadKind;
  /** Echo of options.name (or the custom spec name / kind fallback). */
  name?: string;
  /** Canonical print-readiness decision from printReady.ts. */
  printReady?: boolean;
  /** Structured print-readiness issues behind printReady. */
  printIssues?: CadPrintIssue[];
  stlBase64?: string;
  stepBase64?: string;
  /** Explanation for an omitted STEP payload; STL and 3MF may still be available. */
  stepUnavailableReason?: string;
  threeMfBase64?: string;
  printability?: CadPrintability;
  dfm?: {
    watertight: boolean;
    isVolume: boolean;
    bodies: number;
    shellCount?: number;
    floatingShells?: number;
    triangles: number;
    volumeMm3: number;
    surfaceAreaMm2: number;
    overhangAreaPct: number;
    maxOverhangAngleDeg?: number;
    minWallMm: number;
    measuredMinWallMm?: number | null;
    printReady?: boolean;
    score?: number;
    multiPart?: boolean;
    bboxMm: [number, number, number];
    boundaryEdges?: number;
    nonManifoldEdges?: number;
    vertices?: number;
    minZ?: number;
    flatBase?: boolean;
    fitToleranceMm?: number;
  };
  extra?: Record<string, unknown>;
  diagnostics: Diagnostic[];
  options?: CadOptions;
}

const SCRIPT_CANDIDATES = [
  resolve(import.meta.dirname, '../../../services/cad/generate.py'),
  resolve(process.cwd(), 'services/cad/generate.py'),
];

export function cadScriptPath(): string {
  const found = SCRIPT_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('services/cad/generate.py not found');
  return found;
}

export function buildCadRequest(doc: ProjectDoc, catalog: PartLookup, kind: CadKind, options: CadOptions = {}): CadRequest {
  const components: CadComponentInput[] = [];
  for (const [id, comp] of Object.entries(doc.components)) {
    const part = catalog.get(comp.partId);
    if (!part) continue;
    // Pure mechanical helpers (breadboard/caster) stay out of the enclosure footprint unless they are the only parts.
    components.push({
      id,
      name: comp.label ?? part.name,
      bbox: part.mechanical.bbox as [number, number, number],
      position: comp.transform.position as [number, number, number],
      category: part.category,
      partId: comp.partId,
      frames: part.mechanical.frames.map((f) => ({
        id: f.id,
        type: f.type,
        position: f.position as [number, number, number],
      })),
    });
  }
  const docCutouts = (doc as any).build?.cadCutouts;
  const cutouts = options.cutouts ?? (Array.isArray(docCutouts) ? docCutouts : undefined);
  const mergedOptions: CadOptions = cutouts && cutouts.length > 0 ? { ...options, cutouts } : options;
  return { kind, components, options: mergedOptions };
}

export function isRealStepPayload(stepBase64: string | undefined): boolean {
  if (typeof stepBase64 !== 'string' || !stepBase64.trim()) return false;
  const stepText = Buffer.from(stepBase64, 'base64').toString('utf8');
  return (
    stepText.includes('ISO-10303-21;') &&
    /\bDATA\s*;/.test(stepText) &&
    /^#\d+\s*=/m.test(stepText) &&
    stepText.includes('END-ISO-10303-21;')
  );
}

export function runCad(request: CadRequest, opts: { python?: string; timeoutMs?: number } = {}): CadResult {
  const python = opts.python ?? process.env.BREADBOX_PYTHON ?? 'python3';
  let script: string;
  try {
    script = cadScriptPath();
  } catch (e) {
    return { ok: false, error: (e as Error).message, diagnostics: [] };
  }
  const res = spawnSync(python, [script], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) {
    return { ok: false, error: `CAD worker failed to start: ${res.error.message}`, diagnostics: [] };
  }
  if (res.status !== 0) {
    return { ok: false, error: `CAD worker exited with ${res.status}: ${(res.stderr || '').slice(-400)}`, diagnostics: [] };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    return { ok: false, error: `CAD worker returned invalid JSON: ${(e as Error).message}`, diagnostics: [] };
  }
  const diagnostics: Diagnostic[] = (parsed.diagnostics ?? []).map((d: RawCadDiagnostic) => ({
    code: d.code,
    severity: d.severity,
    title: d.title,
    message: d.message,
    ...(d.why ? { why: d.why } : {}),
    anchors: [],
    ...(d.data ? { data: d.data } : {}),
  }));
  if (!parsed.ok) {
    return { ok: false, error: parsed.error ?? 'CAD generation failed', diagnostics };
  }
  let stepBase64: string | undefined = typeof parsed.stepBase64 === 'string' && parsed.stepBase64.trim() ? parsed.stepBase64 : undefined;
  let stepUnavailableReason: string | undefined = typeof parsed.stepUnavailableReason === 'string' ? parsed.stepUnavailableReason : undefined;
  if (stepBase64 && !isRealStepPayload(stepBase64)) {
    stepBase64 = undefined;
    stepUnavailableReason =
      stepUnavailableReason ??
      'Exact STEP (B-rep) payload from CAD worker was empty or contained no geometry entities. Use STL or 3MF instead.';
    diagnostics.push({
      code: 'STEP_UNAVAILABLE',
      severity: 'info',
      title: 'STEP export unavailable',
      message: stepUnavailableReason,
      anchors: [],
    });
  }

  const requestOptions = request.options ?? {};
  const multiPart = Boolean(
    parsed.extra?.multiPart ||
      parsed.dfm?.multiPart ||
      requestOptions.multiPart ||
      request.kind === 'enclosure' ||
      request.kind === 'standoffs',
  );

  let metrics: CadDfmMetrics | null = null;
  let shells: CadShellInfo[] = [];
  let score: number | undefined = typeof parsed.dfm?.score === 'number' ? parsed.dfm.score : undefined;
  if (typeof parsed.stlBase64 === 'string' && parsed.stlBase64.trim()) {
    try {
      const stlReport = analyzeStlDfm(parsed.stlBase64, {
        allowMultiPart: multiPart,
        buildVolumeMm: PRINT_READY_DEFAULTS.buildVolumeMm,
        minWallMm: PRINT_READY_DEFAULTS.minWallMm,
        maxOverhangDeg: PRINT_READY_DEFAULTS.maxOverhangDeg,
        bedContactToleranceMm: PRINT_READY_DEFAULTS.bedContactToleranceMm,
        ...(request.kind === 'custom' && requestOptions.custom?.primitives
          ? { primitives: requestOptions.custom.primitives }
          : {}),
      });
      metrics = stlReport.metrics;
      shells = stlReport.shells;
      score = stlReport.score;
    } catch {
      // Fall back to the worker's DFM payload below.
    }
  }
  if (!metrics) metrics = normalizeDfmMetrics(parsed.dfm ?? {});
  const readiness = evaluatePrintReadiness(
    { ...metrics, multiPart },
    {
      buildVolumeMm: PRINT_READY_DEFAULTS.buildVolumeMm,
      minWallMm: PRINT_READY_DEFAULTS.minWallMm,
      maxOverhangDeg: PRINT_READY_DEFAULTS.maxOverhangDeg,
      bedContactToleranceMm: PRINT_READY_DEFAULTS.bedContactToleranceMm,
      allowMultiPart: multiPart,
    },
  );
  const fitTolerance = Number(parsed.options?.clearanceMm ?? requestOptions.clearanceMm ?? 0.3);
  const requestedName = typeof requestOptions.name === 'string' ? requestOptions.name.trim() : '';
  const workerName = typeof parsed.extra?.name === 'string' ? parsed.extra.name.trim() : '';
  const customName =
    request.kind === 'custom' && typeof requestOptions.custom?.name === 'string'
      ? requestOptions.custom.name.trim()
      : '';
  const partName = requestedName || workerName || customName || request.kind;
  const extra: Record<string, unknown> = {
    ...(parsed.extra ?? {}),
    name: partName,
    ...(shells.length > 0
      ? {
          parts: summarizeCadParts(
            shells,
            request.kind,
            partName,
            PRINT_READY_DEFAULTS.buildVolumeMm,
            PRINT_READY_DEFAULTS.bedContactToleranceMm,
          ),
        }
      : {}),
  };
  const dfm: NonNullable<CadResult['dfm']> = {
    watertight: metrics.watertight,
    isVolume: metrics.isVolume,
    bodies: metrics.shellCount,
    shellCount: metrics.shellCount,
    floatingShells: metrics.floatingShells,
    triangles: metrics.triangles,
    volumeMm3: metrics.volumeMm3,
    surfaceAreaMm2: metrics.surfaceAreaMm2,
    overhangAreaPct: metrics.overhangAreaPct,
    maxOverhangAngleDeg: metrics.maxOverhangAngleDeg,
    minWallMm: metrics.minWallMm,
    measuredMinWallMm: metrics.measuredMinWallMm,
    printReady: readiness.printReady,
    score: score ?? (readiness.printReady ? 100 : 0),
    multiPart,
    bboxMm: metrics.bboxMm,
    boundaryEdges: metrics.boundaryEdges,
    nonManifoldEdges: metrics.nonManifoldEdges,
    vertices: metrics.vertices,
    minZ: metrics.minZ,
    flatBase: metrics.flatBase,
    fitToleranceMm: fitTolerance,
  };
  const printability = buildPrintability(
    {
      watertight: metrics.watertight,
      minWallMm: metrics.minWallMm,
      fitToleranceMm: fitTolerance,
      bboxMm: metrics.bboxMm,
    },
    readiness,
  );
  return {
    ok: true,
    kind: parsed.kind,
    name: partName,
    printReady: readiness.printReady,
    printIssues: readiness.printIssues,
    stlBase64: parsed.stlBase64,
    ...(stepBase64 ? { stepBase64 } : {}),
    ...(stepUnavailableReason ? { stepUnavailableReason } : {}),
    ...(typeof parsed.threeMfBase64 === 'string' ? { threeMfBase64: parsed.threeMfBase64 } : {}),
    dfm,
    printability,
    extra,
    diagnostics,
    options: parsed.options,
  };
}

export function generateCad(doc: ProjectDoc, catalog: PartLookup, kind: CadKind, options: CadOptions = {}): CadResult {
  const request = buildCadRequest(doc, catalog, kind, options);
  if (kind === 'custom') {
    const spec = (request.options ?? options).custom;
    if (!spec || !Array.isArray(spec.primitives) || spec.primitives.length === 0) {
      return { ok: false, error: 'Custom CAD model needs at least one primitive.', diagnostics: [], kind };
    }
  } else if (request.components.length === 0 && !kind.startsWith('bracket-')) {
    return { ok: false, error: 'Add at least one component before generating a part.', diagnostics: [], kind };
  }
  // Default path: manifold-3d WASM kernel (guaranteed watertight solids, STL + 3MF).
  const result = runManifoldCad(kind, request.components as EngineComponent[], (request.options ?? options) as EngineOptions);
  const diagnostics: Diagnostic[] = result.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    title: d.title,
    message: d.message,
    ...(d.why ? { why: d.why } : {}),
    anchors: [],
    ...(d.data ? { data: d.data } : {}),
  }));
  if (!result.ok) return { ok: false, error: result.error, diagnostics };
  return {
    ok: true,
    kind: result.kind as CadKind,
    name: result.name,
    printReady: result.printReady,
    printIssues: result.printIssues,
    stlBase64: result.stlBase64,
    stepBase64: result.stepBase64,
    stepUnavailableReason: result.stepUnavailableReason,
    threeMfBase64: result.threeMfBase64,
    dfm: result.dfm,
    printability: result.printability,
    extra: result.extra,
    diagnostics,
    options: result.options as CadOptions,
  };
}
export * from './dxf.js';
export * from './fasteners.js';
