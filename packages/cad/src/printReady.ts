// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Canonical 3D-print readiness gate shared by every CAD result.
 *
 * Defaults target a common 220 x 220 x 250 mm FDM printer:
 * - minimum wall 0.8 mm (two 0.4 mm extrusion lines)
 * - maximum overhang angle 50 degrees from vertical
 * - build-plate contact tolerance 0.2 mm
 *
 * Overhang is reported as a warning because supports can make a valid part
 * printable. Structural, bed-fit, bed-contact, and topology failures are
 * errors and make `printReady` false.
 */
import type { CadDfmMetrics, CadShellInfo, Vec3 } from './dfm.js';

export interface PrintReadyDefaults {
  buildVolumeMm: Vec3;
  minWallMm: number;
  maxOverhangDeg: number;
  bedContactToleranceMm: number;
  minPartDimensionMm: number;
  overhangWarnPct: number;
}

export const PRINT_READY_DEFAULTS: PrintReadyDefaults = {
  buildVolumeMm: [220, 220, 250],
  minWallMm: 0.8,
  maxOverhangDeg: 50,
  bedContactToleranceMm: 0.2,
  minPartDimensionMm: 0.8,
  overhangWarnPct: 5,
};

export type CadPrintIssueCode =
  | 'NON_MANIFOLD'
  | 'NOT_VOLUME'
  | 'MIN_WALL'
  | 'OVERHANG'
  | 'NOT_FLAT_BASE'
  | 'BED_TOO_SMALL'
  | 'TOO_SMALL'
  | 'FLOATING_SHELL'
  | 'DISCONNECTED_SHELL';

export interface CadPrintIssue {
  code: CadPrintIssueCode;
  severity: 'error' | 'warning';
  message: string;
  value?: number;
  threshold?: number;
  data?: Record<string, unknown>;
}

export interface PrintReadinessOptions {
  buildVolumeMm?: Vec3;
  minWallMm?: number;
  maxOverhangDeg?: number;
  bedContactToleranceMm?: number;
  minPartDimensionMm?: number;
  overhangWarnPct?: number;
  allowMultiPart?: boolean;
}

export interface PrintReadinessInput {
  watertight: boolean;
  isVolume?: boolean;
  boundaryEdges?: number;
  nonManifoldEdges?: number;
  inconsistentWindingEdges?: number;
  invertedNormals?: boolean;
  bboxMm: Vec3;
  minZ?: number;
  flatBase?: boolean;
  minWallMm?: number;
  measuredMinWallMm?: number | null;
  overhangAreaPct?: number;
  maxOverhangAngleDeg?: number;
  shellCount?: number;
  bodies?: number;
  floatingShells?: number;
  multiPart?: boolean;
}

export interface PrintReadinessResult {
  printReady: boolean;
  printIssues: CadPrintIssue[];
  fitsBed: boolean;
  flatBase: boolean;
  multiPart: boolean;
}

export interface CadPrintability {
  watertight: boolean;
  minWallMm: number;
  fitToleranceMm: number;
  bedSizeMm: [number, number];
  fitsBed: boolean;
  flatBase: boolean;
  multiPart: boolean;
}

export interface CadPartSummary {
  name: string;
  bboxMm: Vec3;
  minZ: number;
  flatBase: boolean;
  fitsBed: boolean;
  floating: boolean;
  volumeMm3: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizedBbox(value: unknown): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) return [0, 0, 0];
  return [
    Math.max(0, finiteNumber(value[0], 0)),
    Math.max(0, finiteNumber(value[1], 0)),
    Math.max(0, finiteNumber(value[2], 0)),
  ];
}

function fitsBuildVolume(bbox: Vec3, buildVolume: Vec3): boolean {
  return (
    bbox[0] <= buildVolume[0] + 0.05 &&
    bbox[1] <= buildVolume[1] + 0.05 &&
    bbox[2] <= buildVolume[2] + 0.05
  );
}

/**
 * Evaluate one CAD part against the canonical print-readiness gate.
 */
export function evaluatePrintReadiness(
  input: PrintReadinessInput,
  options: PrintReadinessOptions = {},
): PrintReadinessResult {
  const buildVolume = options.buildVolumeMm ?? PRINT_READY_DEFAULTS.buildVolumeMm;
  const minWallThreshold = options.minWallMm ?? PRINT_READY_DEFAULTS.minWallMm;
  const maxOverhangDeg = options.maxOverhangDeg ?? PRINT_READY_DEFAULTS.maxOverhangDeg;
  const bedContactTol = options.bedContactToleranceMm ?? PRINT_READY_DEFAULTS.bedContactToleranceMm;
  const minPartDimension = options.minPartDimensionMm ?? PRINT_READY_DEFAULTS.minPartDimensionMm;
  const overhangWarnPct = options.overhangWarnPct ?? PRINT_READY_DEFAULTS.overhangWarnPct;
  const multiPart = Boolean(options.allowMultiPart ?? input.multiPart ?? false);

  const bbox = normalizedBbox(input.bboxMm);
  const issues: CadPrintIssue[] = [];

  const boundaryEdges = Math.max(0, finiteNumber(input.boundaryEdges, 0));
  const nonManifoldEdges = Math.max(0, finiteNumber(input.nonManifoldEdges, 0));
  const inconsistentWindingEdges = Math.max(0, finiteNumber(input.inconsistentWindingEdges, 0));
  const watertight =
    Boolean(input.watertight) &&
    boundaryEdges === 0 &&
    nonManifoldEdges === 0 &&
    inconsistentWindingEdges === 0;

  if (!watertight) {
    issues.push({
      code: 'NON_MANIFOLD',
      severity: 'error',
      message: input.watertight
        ? `Mesh has ${boundaryEdges} open edge(s), ${nonManifoldEdges} non-manifold edge(s), and ${inconsistentWindingEdges} inconsistently wound edge(s).`
        : 'Mesh is not watertight/manifold.',
      data: { boundaryEdges, nonManifoldEdges, inconsistentWindingEdges },
    });
  }

  if (input.isVolume === false || input.invertedNormals === true) {
    issues.push({
      code: 'NOT_VOLUME',
      severity: 'error',
      message: input.invertedNormals
        ? 'Mesh normals are inverted and do not enclose a valid positive volume.'
        : 'Mesh does not enclose a valid positive volume.',
    });
  }

  const shellCount = Math.max(1, Math.round(finiteNumber(input.shellCount ?? input.bodies, 1)));
  const floatingShells = Math.max(0, Math.round(finiteNumber(input.floatingShells, 0)));
  if (floatingShells > 0) {
    issues.push({
      code: 'FLOATING_SHELL',
      severity: 'error',
      message: `${floatingShells} disconnected shell(s) float above the build plate.`,
      value: floatingShells,
      threshold: 0,
    });
  }
  if (shellCount > 1 && !multiPart) {
    issues.push({
      code: 'DISCONNECTED_SHELL',
      severity: 'error',
      message: `Mesh contains ${shellCount} disconnected solid shells. Join them or mark the result as multi-part.`,
      value: shellCount,
      threshold: 1,
    });
  }

  const measuredWall =
    typeof input.measuredMinWallMm === 'number' && Number.isFinite(input.measuredMinWallMm) && input.measuredMinWallMm > 0
      ? input.measuredMinWallMm
      : undefined;
  const effectiveWall =
    measuredWall ??
    (typeof input.minWallMm === 'number' && Number.isFinite(input.minWallMm) && input.minWallMm > 0
      ? input.minWallMm
      : undefined);
  if (effectiveWall !== undefined && effectiveWall < minWallThreshold) {
    issues.push({
      code: 'MIN_WALL',
      severity: 'error',
      message: `Minimum wall thickness ${round2(effectiveWall)} mm is below the ${minWallThreshold} mm printable threshold.`,
      value: round2(effectiveWall),
      threshold: minWallThreshold,
    });
  }

  const overhangPct = Math.max(0, finiteNumber(input.overhangAreaPct, 0));
  if (overhangPct > overhangWarnPct) {
    issues.push({
      code: 'OVERHANG',
      severity: 'warning',
      message: `${round2(overhangPct)}% of the surface exceeds the ${maxOverhangDeg} degree overhang limit and may need supports.`,
      value: round2(overhangPct),
      threshold: overhangWarnPct,
      data: {
        maxOverhangDeg,
        maxOverhangAngleDeg: round2(finiteNumber(input.maxOverhangAngleDeg, 0)),
      },
    });
  }

  const flatBase =
    typeof input.minZ === 'number' && Number.isFinite(input.minZ)
      ? Math.abs(input.minZ) <= bedContactTol
      : Boolean(input.flatBase ?? true);
  if (!flatBase) {
    const minZ = typeof input.minZ === 'number' && Number.isFinite(input.minZ) ? input.minZ : null;
    issues.push({
      code: 'NOT_FLAT_BASE',
      severity: 'error',
      message:
        minZ === null
          ? `Part does not have a flat base within ${bedContactTol} mm of the build plate.`
          : `Lowest point is at Z=${round3(minZ)} mm; seat the part within ${bedContactTol} mm of the build plate.`,
      ...(minZ !== null ? { value: round3(minZ) } : {}),
      threshold: bedContactTol,
    });
  }

  const fitsBed = fitsBuildVolume(bbox, buildVolume);
  if (!fitsBed) {
    issues.push({
      code: 'BED_TOO_SMALL',
      severity: 'error',
      message: `Part size ${bbox.join('x')} mm exceeds the ${buildVolume.join('x')} mm printer bed.`,
      data: { bboxMm: bbox, buildVolumeMm: buildVolume },
    });
  }

  const minDimension = Math.min(bbox[0], bbox[1], bbox[2]);
  if (bbox.some((n) => n <= 0) || minDimension < minPartDimension) {
    issues.push({
      code: 'TOO_SMALL',
      severity: 'error',
      message: `Part bounding box ${bbox.join('x')} mm is below the ${minPartDimension} mm minimum printable extent.`,
      value: round2(minDimension),
      threshold: minPartDimension,
      data: { bboxMm: bbox },
    });
  }

  return {
    printReady: !issues.some((issue) => issue.severity === 'error'),
    printIssues: issues,
    fitsBed,
    flatBase,
    multiPart,
  };
}

export function buildPrintability(
  input: {
    watertight: boolean;
    minWallMm: number;
    fitToleranceMm: number;
    bboxMm: Vec3;
  },
  readiness: Pick<PrintReadinessResult, 'fitsBed' | 'flatBase' | 'multiPart'>,
): CadPrintability {
  const bbox = normalizedBbox(input.bboxMm);
  return {
    watertight: input.watertight,
    minWallMm: round2(finiteNumber(input.minWallMm, 0)),
    fitToleranceMm: round2(finiteNumber(input.fitToleranceMm, 0)),
    bedSizeMm: [round2(bbox[0]), round2(bbox[1])],
    fitsBed: readiness.fitsBed,
    flatBase: readiness.flatBase,
    multiPart: readiness.multiPart,
  };
}

/**
 * Normalize a partial DFM payload (for example from the optional Python worker)
 * into the complete metric shape consumed by the gate and UI.
 */
export function normalizeDfmMetrics(raw: Partial<CadDfmMetrics> & Record<string, unknown> = {}): CadDfmMetrics {
  const bbox = normalizedBbox(raw.bboxMm);
  const watertight = Boolean(raw.watertight);
  const minZ = finiteNumber(raw.minZ, 0);
  const buildVolume = Array.isArray(raw.buildVolumeMm) && raw.buildVolumeMm.length === 3
    ? normalizedBbox(raw.buildVolumeMm)
    : PRINT_READY_DEFAULTS.buildVolumeMm;
  const minWallMm = finiteNumber(raw.minWallMm, PRINT_READY_DEFAULTS.minWallMm);
  const measuredMinWallMm =
    typeof raw.measuredMinWallMm === 'number' && Number.isFinite(raw.measuredMinWallMm)
      ? raw.measuredMinWallMm
      : null;

  return {
    watertight,
    isVolume: Boolean(raw.isVolume),
    boundaryEdges: Math.max(0, finiteNumber(raw.boundaryEdges, watertight ? 0 : 1)),
    nonManifoldEdges: Math.max(0, finiteNumber(raw.nonManifoldEdges, 0)),
    degenerateTriangles: Math.max(0, finiteNumber(raw.degenerateTriangles, 0)),
    inconsistentWindingEdges: Math.max(0, finiteNumber(raw.inconsistentWindingEdges, 0)),
    invertedNormals: Boolean(raw.invertedNormals),
    shellCount: Math.max(1, Math.round(finiteNumber(raw.shellCount ?? raw.bodies, 1))),
    floatingShells: Math.max(0, Math.round(finiteNumber(raw.floatingShells, 0))),
    triangles: Math.max(0, Math.round(finiteNumber(raw.triangles, 0))),
    vertices: Math.max(0, Math.round(finiteNumber(raw.vertices, 0))),
    volumeMm3: finiteNumber(raw.volumeMm3, 0),
    surfaceAreaMm2: finiteNumber(raw.surfaceAreaMm2, 0),
    bboxMm: bbox,
    boundsMin: [0, 0, minZ],
    boundsMax: [bbox[0], bbox[1], minZ + bbox[2]],
    minZ,
    flatBase: typeof raw.flatBase === 'boolean' ? raw.flatBase : Math.abs(minZ) <= PRINT_READY_DEFAULTS.bedContactToleranceMm,
    bedContactAreaMm2: finiteNumber(raw.bedContactAreaMm2, 0),
    stabilityRatio: finiteNumber(raw.stabilityRatio, 0),
    overhangAreaMm2: finiteNumber(raw.overhangAreaMm2, 0),
    overhangAreaPct: Math.max(0, finiteNumber(raw.overhangAreaPct, 0)),
    maxOverhangAngleDeg: Math.max(0, finiteNumber(raw.maxOverhangAngleDeg, 0)),
    needsSupports: Boolean(raw.needsSupports),
    worstOverhangRegion: raw.worstOverhangRegion ?? null,
    minWallMm,
    measuredMinWallMm,
    buildVolumeMm: buildVolume,
    fitsBuildVolume: fitsBuildVolume(bbox, buildVolume),
  };
}

/**
 * Build per-part summaries from disconnected shells so multi-part results
 * (enclosure body + lid, standoff set) expose each printable part explicitly.
 */
export function summarizeCadParts(
  shells: CadShellInfo[],
  kind: string,
  partName: string,
  buildVolumeMm: Vec3 = PRINT_READY_DEFAULTS.buildVolumeMm,
  bedContactToleranceMm: number = PRINT_READY_DEFAULTS.bedContactToleranceMm,
): CadPartSummary[] {
  if (shells.length === 0) return [];
  const ordered = kind === 'enclosure' ? [...shells].sort((a, b) => b.volumeMm3 - a.volumeMm3) : shells;
  return ordered.map((shell, index) => {
    let name = partName;
    if (kind === 'enclosure' && ordered.length > 1) {
      name = index === 0 ? 'body' : index === 1 ? 'lid' : `lid-${index}`;
    } else if (kind === 'standoffs' && ordered.length > 1) {
      name = `standoff-${index + 1}`;
    } else if (ordered.length > 1) {
      name = `${partName}-part-${index + 1}`;
    }
    const minZ = shell.min[2];
    return {
      name,
      bboxMm: shell.bboxMm,
      minZ: round3(minZ),
      flatBase: Math.abs(minZ) <= bedContactToleranceMm,
      fitsBed: fitsBuildVolume(shell.bboxMm, buildVolumeMm),
      floating: shell.floating,
      volumeMm3: shell.volumeMm3,
    };
  });
}
