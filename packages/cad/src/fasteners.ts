// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Standard metric mechanical fastener, heat-set insert, clearance, snap-fit,
 * and airflow vent pattern library producing DXF-compatible 2D cutouts.
 *
 * All dimensions are in millimeters (mm), forces in Newtons (N), stresses in MPa.
 * Zero external runtime dependencies beyond pure types/constants from `./dxf.js`.
 */
import {
  DXF_LAYER_NAMES,
  assertSafeDxfLayerName,
  buildRegularPolygonPoints,
  type DxfCircleEntity,
  type DxfEntity,
  type DxfRegularPolygonEntity,
  type DxfSlotEntity,
} from './dxf.js';

export type MetricThreadSize = 'M2' | 'M2.5' | 'M3' | 'M4' | 'M5' | 'M6';
export type ClearanceFit = 'close' | 'slip' | 'loose';
export type SnapFitMaterial = 'ABS' | 'PLA' | 'PETG' | 'Nylon';

export interface SocketHeadCapScrewSpec {
  standard: 'ISO 4762';
  headDiameterMm: number;
  headHeightMm: number;
  socketHexMm: number;
  counterboreDiameterMm: number;
  counterboreDepthMm: number;
  minThreadEngageMm: number;
}

export interface ButtonHeadCapScrewSpec {
  standard: 'ISO 7380';
  headDiameterMm: number;
  headHeightMm: number;
  socketHexMm: number;
}

export interface CountersinkSpec {
  standard: 'ISO 10642';
  diameterMm: number;
  angleDeg: number;
  depthMm: number;
}

export interface HexNutTrapSpec {
  standard: 'DIN 934';
  acrossFlatsMm: number;
  acrossCornersMm: number;
  thicknessMm: number;
  /** Recommended printed trap across-flats including FDM clearance. */
  trapAcrossFlatsMm: number;
  /** Recommended printed trap circumradius (for DXF/CAD hex cutout). */
  trapCircumradiusMm: number;
  trapDepthMm: number;
}

export interface HeatSetInsertSpec {
  source: string;
  outerDiameterMm: number;
  /** Recommended printed pilot hole diameter in mm (interference for brass knurl). */
  holeDiameterMm: number;
  lengthMm: number;
  /** Minimum blind hole depth (insert length + melt clearance). */
  minBossDepthMm: number;
  /** Minimum solid plastic wall thickness around the hole perimeter. */
  minWallAroundMm: number;
  /** Minimum recommended boss outer diameter (`holeDiameterMm + 2 * minWallAroundMm`). */
  minBossOuterDiameterMm: number;
}

export interface MetricClearanceTable {
  closeMm: number;
  slipMm: number;
  looseMm: number;
}

export interface MetricFastenerSpec {
  size: MetricThreadSize;
  nominalDiameterMm: number;
  coarsePitchMm: number;
  tapDrillMm: number;
  clearance: MetricClearanceTable;
  shcs: SocketHeadCapScrewSpec;
  bhcs: ButtonHeadCapScrewSpec;
  countersink: CountersinkSpec;
  nutTrap: HexNutTrapSpec;
  heatSetInsert: HeatSetInsertSpec;
}

const SQRT3 = Math.sqrt(3);

function buildNutTrap(acrossFlatsMm: number, thicknessMm: number, clearanceMm: number): HexNutTrapSpec {
  const acrossCornersMm = Number(((acrossFlatsMm * 2) / SQRT3).toFixed(2));
  const trapAcrossFlatsMm = Number((acrossFlatsMm + clearanceMm).toFixed(2));
  const trapCircumradiusMm = Number((trapAcrossFlatsMm / SQRT3).toFixed(3));
  const trapDepthMm = Number((thicknessMm + 0.3).toFixed(2));
  return {
    standard: 'DIN 934',
    acrossFlatsMm,
    acrossCornersMm,
    thicknessMm,
    trapAcrossFlatsMm,
    trapCircumradiusMm,
    trapDepthMm,
  };
}

function buildInsert(
  outerDiameterMm: number,
  holeDiameterMm: number,
  lengthMm: number,
  minWallAroundMm: number,
  source = 'CNC Kitchen standard',
): HeatSetInsertSpec {
  return {
    source,
    outerDiameterMm,
    holeDiameterMm,
    lengthMm,
    minBossDepthMm: Number((lengthMm + 1.0).toFixed(2)),
    minWallAroundMm,
    minBossOuterDiameterMm: Number((holeDiameterMm + 2 * minWallAroundMm).toFixed(2)),
  };
}

export const METRIC_FASTENER_SIZES: readonly MetricThreadSize[] = [
  'M2',
  'M2.5',
  'M3',
  'M4',
  'M5',
  'M6',
] as const;

export const METRIC_FASTENER_CATALOG: Readonly<Record<MetricThreadSize, MetricFastenerSpec>> = {
  M2: {
    size: 'M2',
    nominalDiameterMm: 2.0,
    coarsePitchMm: 0.4,
    tapDrillMm: 1.6,
    clearance: { closeMm: 2.2, slipMm: 2.4, looseMm: 2.6 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 3.8,
      headHeightMm: 2.0,
      socketHexMm: 1.5,
      counterboreDiameterMm: 4.3,
      counterboreDepthMm: 2.3,
      minThreadEngageMm: 3.0,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 3.5,
      headHeightMm: 1.3,
      socketHexMm: 1.3,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 4.0,
      angleDeg: 90,
      depthMm: 1.2,
    },
    nutTrap: buildNutTrap(4.0, 1.6, 0.25),
    heatSetInsert: buildInsert(3.2, 3.0, 3.0, 1.6),
  },
  'M2.5': {
    size: 'M2.5',
    nominalDiameterMm: 2.5,
    coarsePitchMm: 0.45,
    tapDrillMm: 2.05,
    clearance: { closeMm: 2.7, slipMm: 2.9, looseMm: 3.1 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 4.5,
      headHeightMm: 2.5,
      socketHexMm: 2.0,
      counterboreDiameterMm: 5.0,
      counterboreDepthMm: 2.8,
      minThreadEngageMm: 3.8,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 4.5,
      headHeightMm: 1.5,
      socketHexMm: 1.5,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 5.0,
      angleDeg: 90,
      depthMm: 1.5,
    },
    nutTrap: buildNutTrap(5.0, 2.0, 0.25),
    heatSetInsert: buildInsert(4.0, 3.6, 4.0, 1.8),
  },
  M3: {
    size: 'M3',
    nominalDiameterMm: 3.0,
    coarsePitchMm: 0.5,
    tapDrillMm: 2.5,
    clearance: { closeMm: 3.2, slipMm: 3.4, looseMm: 3.6 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 5.5,
      headHeightMm: 3.0,
      socketHexMm: 2.5,
      counterboreDiameterMm: 6.0,
      counterboreDepthMm: 3.4,
      minThreadEngageMm: 4.5,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 5.7,
      headHeightMm: 1.65,
      socketHexMm: 2.0,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 6.0,
      angleDeg: 90,
      depthMm: 1.7,
    },
    nutTrap: buildNutTrap(5.5, 2.4, 0.25),
    heatSetInsert: buildInsert(4.6, 4.0, 5.7, 2.0),
  },
  M4: {
    size: 'M4',
    nominalDiameterMm: 4.0,
    coarsePitchMm: 0.7,
    tapDrillMm: 3.3,
    clearance: { closeMm: 4.3, slipMm: 4.5, looseMm: 4.8 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 7.0,
      headHeightMm: 4.0,
      socketHexMm: 3.0,
      counterboreDiameterMm: 7.6,
      counterboreDepthMm: 4.4,
      minThreadEngageMm: 6.0,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 7.6,
      headHeightMm: 2.2,
      socketHexMm: 2.5,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 8.0,
      angleDeg: 90,
      depthMm: 2.3,
    },
    nutTrap: buildNutTrap(7.0, 3.2, 0.3),
    heatSetInsert: buildInsert(6.3, 5.6, 8.1, 2.4),
  },
  M5: {
    size: 'M5',
    nominalDiameterMm: 5.0,
    coarsePitchMm: 0.8,
    tapDrillMm: 4.2,
    clearance: { closeMm: 5.3, slipMm: 5.5, looseMm: 5.8 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 8.5,
      headHeightMm: 5.0,
      socketHexMm: 4.0,
      counterboreDiameterMm: 9.2,
      counterboreDepthMm: 5.5,
      minThreadEngageMm: 7.5,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 9.5,
      headHeightMm: 2.75,
      socketHexMm: 3.0,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 10.0,
      angleDeg: 90,
      depthMm: 2.8,
    },
    nutTrap: buildNutTrap(8.0, 4.0, 0.3),
    heatSetInsert: buildInsert(7.1, 6.4, 9.5, 2.8),
  },
  M6: {
    size: 'M6',
    nominalDiameterMm: 6.0,
    coarsePitchMm: 1.0,
    tapDrillMm: 5.0,
    clearance: { closeMm: 6.4, slipMm: 6.6, looseMm: 7.0 },
    shcs: {
      standard: 'ISO 4762',
      headDiameterMm: 10.0,
      headHeightMm: 6.0,
      socketHexMm: 5.0,
      counterboreDiameterMm: 10.8,
      counterboreDepthMm: 6.6,
      minThreadEngageMm: 9.0,
    },
    bhcs: {
      standard: 'ISO 7380',
      headDiameterMm: 10.5,
      headHeightMm: 3.3,
      socketHexMm: 4.0,
    },
    countersink: {
      standard: 'ISO 10642',
      diameterMm: 12.0,
      angleDeg: 90,
      depthMm: 3.3,
    },
    nutTrap: buildNutTrap(10.0, 5.0, 0.35),
    heatSetInsert: buildInsert(8.7, 8.0, 12.7, 3.2),
  },
};

function assertFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
  return value;
}

function assertPositiveNumber(value: unknown, label: string): number {
  const n = assertFiniteNumber(value, label);
  if (n <= 0) {
    throw new Error(`${label} (${n}) must be > 0.`);
  }
  return n;
}

export function getMetricFastenerSpec(size: MetricThreadSize): MetricFastenerSpec {
  const spec = METRIC_FASTENER_CATALOG[size];
  if (!spec) {
    throw new Error(
      `Unsupported metric fastener size "${String(size)}". Expected one of: ${METRIC_FASTENER_SIZES.join(', ')}.`,
    );
  }
  return spec;
}

export function getClearanceHoleDiameter(
  size: MetricThreadSize,
  fit: ClearanceFit = 'slip',
): number {
  const spec = getMetricFastenerSpec(size);
  switch (fit) {
    case 'close':
      return spec.clearance.closeMm;
    case 'slip':
      return spec.clearance.slipMm;
    case 'loose':
      return spec.clearance.looseMm;
    default:
      throw new Error(`Unsupported clearance fit "${String(fit)}". Expected close, slip, or loose.`);
  }
}

export interface BossRecommendation {
  size: MetricThreadSize;
  innerDiameterMm: number;
  outerDiameterMm: number;
  minDepthMm: number;
  wallThicknessMm: number;
}

/** Recommend printed boss geometry for a brass heat-set insert. */
export function recommendHeatSetBoss(
  size: MetricThreadSize,
  options: { wallThicknessMm?: number; screwPenetrationMm?: number } = {},
): BossRecommendation {
  const spec = getMetricFastenerSpec(size);
  const insert = spec.heatSetInsert;
  const wall =
    options.wallThicknessMm !== undefined
      ? Math.max(assertPositiveNumber(options.wallThicknessMm, 'wallThicknessMm'), insert.minWallAroundMm)
      : insert.minWallAroundMm;
  const minDepth =
    options.screwPenetrationMm !== undefined
      ? Math.max(assertPositiveNumber(options.screwPenetrationMm, 'screwPenetrationMm') + 1.0, insert.minBossDepthMm)
      : insert.minBossDepthMm;
  return {
    size,
    innerDiameterMm: insert.holeDiameterMm,
    outerDiameterMm: Number((insert.holeDiameterMm + 2 * wall).toFixed(2)),
    minDepthMm: Number(minDepth.toFixed(2)),
    wallThicknessMm: Number(wall.toFixed(2)),
  };
}

/** Create a DXF circle cutout entity for a fastener hole, counterbore, countersink, or heat-set insert. */
export function createFastenerHoleEntity(
  size: MetricThreadSize,
  cx: number,
  cy: number,
  options: {
    mode?: 'clearance' | 'counterbore' | 'countersink' | 'heat-set-insert';
    fit?: ClearanceFit;
    layer?: string;
  } = {},
): DxfCircleEntity {
  const spec = getMetricFastenerSpec(size);
  const mode = options.mode ?? 'clearance';
  let diameterMm: number;
  switch (mode) {
    case 'clearance':
      diameterMm = getClearanceHoleDiameter(size, options.fit ?? 'slip');
      break;
    case 'counterbore':
      diameterMm = spec.shcs.counterboreDiameterMm;
      break;
    case 'countersink':
      diameterMm = spec.countersink.diameterMm;
      break;
    case 'heat-set-insert':
      diameterMm = spec.heatSetInsert.holeDiameterMm;
      break;
    default:
      throw new Error(`Unsupported fastener hole mode "${String(mode)}".`);
  }
  return {
    type: 'circle',
    cx: assertFiniteNumber(cx, 'hole.cx'),
    cy: assertFiniteNumber(cy, 'hole.cy'),
    radius: Number((diameterMm / 2).toFixed(4)),
    layer: assertSafeDxfLayerName(options.layer ?? DXF_LAYER_NAMES.innerCut),
  };
}

/** Create a DXF regular hexagon cutout entity for a DIN 934 nut trap. */
export function createNutTrapEntity(
  size: MetricThreadSize,
  cx: number,
  cy: number,
  options: {
    extraClearanceMm?: number;
    angleDeg?: number;
    layer?: string;
  } = {},
): DxfRegularPolygonEntity {
  const spec = getMetricFastenerSpec(size);
  const extra = options.extraClearanceMm ?? 0;
  assertFiniteNumber(extra, 'nutTrap.extraClearanceMm');
  const acrossFlats = spec.nutTrap.trapAcrossFlatsMm + extra;
  if (acrossFlats <= spec.nominalDiameterMm) {
    throw new Error(`Nut trap across-flats (${acrossFlats} mm) must exceed nominal thread diameter.`);
  }
  return {
    type: 'polygon',
    cx: assertFiniteNumber(cx, 'nutTrap.cx'),
    cy: assertFiniteNumber(cy, 'nutTrap.cy'),
    radius: Number((acrossFlats / SQRT3).toFixed(4)),
    sides: 6,
    angleDeg: assertFiniteNumber(options.angleDeg ?? 0, 'nutTrap.angleDeg'),
    layer: assertSafeDxfLayerName(options.layer ?? DXF_LAYER_NAMES.innerCut),
  };
}

/* -------------------------------------------------------------------------- */
/*                     Cantilever Snap-Fit Beam Calculator                    */
/* -------------------------------------------------------------------------- */

export interface SnapFitMaterialProps {
  name: SnapFitMaterial;
  /** Flexural modulus E in MPa. */
  flexuralModulusMPa: number;
  /** Representative tensile/flexural yield stress in MPa. */
  yieldStressMPa: number;
  /** Recommended cyclic design strain (dimensionless fraction, e.g. 0.01 = 1.0%). */
  allowableStrain: number;
  /** Single-assembly maximum short-term strain before cracking/permanent yield. */
  maxShortTermStrain: number;
  /** Typical polymer-on-polymer coefficient of friction. */
  frictionCoeff: number;
}

export const SNAP_FIT_MATERIALS: Readonly<Record<SnapFitMaterial, SnapFitMaterialProps>> = {
  ABS: {
    name: 'ABS',
    flexuralModulusMPa: 2100,
    yieldStressMPa: 40,
    allowableStrain: 0.01,
    maxShortTermStrain: 0.015,
    frictionCoeff: 0.35,
  },
  PLA: {
    name: 'PLA',
    flexuralModulusMPa: 3200,
    yieldStressMPa: 55,
    allowableStrain: 0.005,
    maxShortTermStrain: 0.01,
    frictionCoeff: 0.3,
  },
  PETG: {
    name: 'PETG',
    flexuralModulusMPa: 2000,
    yieldStressMPa: 45,
    allowableStrain: 0.012,
    maxShortTermStrain: 0.018,
    frictionCoeff: 0.32,
  },
  Nylon: {
    name: 'Nylon',
    flexuralModulusMPa: 1600,
    yieldStressMPa: 50,
    allowableStrain: 0.018,
    maxShortTermStrain: 0.028,
    frictionCoeff: 0.25,
  },
};

export interface SnapFitInput {
  material: SnapFitMaterial;
  /** Effective beam length from root to hook contact in mm. */
  lengthMm: number;
  /** Beam thickness at the root (in the deflection direction) in mm. */
  thicknessMm: number;
  /** Beam width at the root in mm. */
  widthMm: number;
  /** Required deflection / undercut height in mm. */
  deflectionMm: number;
  /** Optional linear thickness/width taper (reduces peak root strain by constant-stress factor ~0.73). */
  tapered?: boolean;
  /** Optional root fillet radius in mm (checked for stress concentration). */
  rootFilletMm?: number;
  /** Optional insertion ramp angle in degrees (0..89) to compute mating force. */
  hookAngleDeg?: number;
  /** Optional minimum target safety factor vs allowable cyclic strain. Default 1.0. */
  minSafetyFactor?: number;
}

export interface SnapFitResult {
  material: SnapFitMaterial;
  status: 'ok' | 'warning' | 'fail';
  bendingStrain: number;
  bendingStrainPct: number;
  allowableStrain: number;
  maxShortTermStrain: number;
  maxPermissibleDeflectionMm: number;
  rootStressMPa: number;
  yieldStressMPa: number;
  deflectionForceN: number;
  insertionForceN: number | null;
  strainUtilizationPct: number;
  safetyFactorVsAllowable: number;
  safetyFactorVsYield: number;
  lengthToThicknessRatio: number;
  warnings: string[];
}

/**
 * Evaluate bending strain, root stress, deflection force, and insertion force
 * for a rectangular cantilever snap-fit beam (BASF/Bayer design equations).
 *
 * For uniform rectangular beams:
 * - ε = 1.5 * t * y / L²
 * - σ = E * ε
 * - F = (E * b * t³ * y) / (4 * L³)
 */
export function calculateCantileverSnapFit(input: SnapFitInput): SnapFitResult {
  const mat = SNAP_FIT_MATERIALS[input.material];
  if (!mat) {
    throw new Error(
      `Unsupported snap-fit material "${String(input.material)}". Expected one of: ${Object.keys(SNAP_FIT_MATERIALS).join(', ')}.`,
    );
  }

  const L = assertPositiveNumber(input.lengthMm, 'snapFit.lengthMm');
  const t = assertPositiveNumber(input.thicknessMm, 'snapFit.thicknessMm');
  const b = assertPositiveNumber(input.widthMm, 'snapFit.widthMm');
  const y = assertPositiveNumber(input.deflectionMm, 'snapFit.deflectionMm');
  const minSF = input.minSafetyFactor ?? 1.0;
  assertPositiveNumber(minSF, 'snapFit.minSafetyFactor');

  const warnings: string[] = [];
  const ratio = L / t;
  if (ratio < 5) {
    warnings.push(
      `Short beam aspect ratio L/t = ${ratio.toFixed(2)} (< 5): Euler-Bernoulli bending underestimates shear stress and stiffness.`,
    );
  }

  if (input.rootFilletMm !== undefined) {
    const fillet = assertFiniteNumber(input.rootFilletMm, 'snapFit.rootFilletMm');
    if (fillet < 0) {
      throw new Error('snapFit.rootFilletMm must be non-negative.');
    }
    if (fillet < 0.5 * t) {
      warnings.push(
        `Root fillet (${fillet.toFixed(2)} mm) is below 0.5× thickness (${(0.5 * t).toFixed(2)} mm); expect elevated stress concentration.`,
      );
    }
  }

  const tapered = input.tapered === true;
  // Standard linear-taper constant-stress cantilever reduces peak strain relative to uniform beam.
  const strainFactor = tapered ? 0.73 : 1.0;
  const forceFactor = tapered ? 0.75 : 1.0;

  const bendingStrain = (1.5 * t * y) / (L * L) * strainFactor;
  const rootStressMPa = bendingStrain * mat.flexuralModulusMPa;
  const deflectionForceN = ((mat.flexuralModulusMPa * b * t * t * t * y) / (4 * L * L * L)) * forceFactor;
  const maxPermissibleDeflectionMm = (mat.allowableStrain * L * L) / (1.5 * t * strainFactor);

  const safetyFactorVsAllowable = mat.allowableStrain / bendingStrain;
  const safetyFactorVsYield = mat.yieldStressMPa / rootStressMPa;
  const strainUtilizationPct = (bendingStrain / mat.allowableStrain) * 100;

  let insertionForceN: number | null = null;
  if (input.hookAngleDeg !== undefined) {
    const angleDeg = assertFiniteNumber(input.hookAngleDeg, 'snapFit.hookAngleDeg');
    if (angleDeg <= 0 || angleDeg >= 90) {
      throw new Error('snapFit.hookAngleDeg must be in (0, 90).');
    }
    const tanA = Math.tan((angleDeg * Math.PI) / 180);
    const denom = 1 - mat.frictionCoeff * tanA;
    if (denom <= 0.05) {
      warnings.push(
        `Hook angle (${angleDeg}°) approaches or exceeds self-locking friction limit for ${mat.name} (μ=${mat.frictionCoeff}).`,
      );
    } else {
      insertionForceN = deflectionForceN * ((mat.frictionCoeff + tanA) / denom);
    }
  }

  if (mat.name === 'PLA' && bendingStrain > mat.allowableStrain * 0.75) {
    warnings.push('PLA is brittle with low creep/fatigue tolerance; consider PETG, ABS, or Nylon for repeated snap cycles.');
  }

  let status: 'ok' | 'warning' | 'fail' = 'ok';
  if (bendingStrain > mat.maxShortTermStrain || rootStressMPa > mat.yieldStressMPa) {
    status = 'fail';
    warnings.push(
      `Peak bending strain (${(bendingStrain * 100).toFixed(2)}%) exceeds ${mat.name} short-term limit (${(mat.maxShortTermStrain * 100).toFixed(2)}%) or yield stress (${mat.yieldStressMPa} MPa).`,
    );
  } else if (bendingStrain > mat.allowableStrain || safetyFactorVsAllowable < minSF) {
    status = 'warning';
    warnings.push(
      `Peak bending strain (${(bendingStrain * 100).toFixed(2)}%) exceeds ${mat.name} cyclic design limit (${(mat.allowableStrain * 100).toFixed(2)}%).`,
    );
  }

  return {
    material: mat.name,
    status,
    bendingStrain: Number(bendingStrain.toFixed(6)),
    bendingStrainPct: Number((bendingStrain * 100).toFixed(3)),
    allowableStrain: mat.allowableStrain,
    maxShortTermStrain: mat.maxShortTermStrain,
    maxPermissibleDeflectionMm: Number(maxPermissibleDeflectionMm.toFixed(3)),
    rootStressMPa: Number(rootStressMPa.toFixed(2)),
    yieldStressMPa: mat.yieldStressMPa,
    deflectionForceN: Number(deflectionForceN.toFixed(3)),
    insertionForceN: insertionForceN !== null ? Number(insertionForceN.toFixed(3)) : null,
    strainUtilizationPct: Number(strainUtilizationPct.toFixed(1)),
    safetyFactorVsAllowable: Number(safetyFactorVsAllowable.toFixed(3)),
    safetyFactorVsYield: Number(safetyFactorVsYield.toFixed(3)),
    lengthToThicknessRatio: Number(ratio.toFixed(2)),
    warnings,
  };
}

/* -------------------------------------------------------------------------- */
/*                     Airflow Vent Slot & Hex Generators                     */
/* -------------------------------------------------------------------------- */

export interface VentPatternBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface VentSlotPatternOptions {
  cx: number;
  cy: number;
  areaWidthMm: number;
  areaHeightMm: number;
  slotWidthMm: number;
  /** Optional explicit slot total length; defaults to maximum length inside border. */
  slotLengthMm?: number;
  orientation?: 'horizontal' | 'vertical';
  /** Center-to-center pitch between adjacent slots. Defaults to `slotWidthMm + minWebMm`. */
  pitchMm?: number;
  /** Minimum solid bridge/web between neighboring slots. Default 2.0 mm. */
  minWebMm?: number;
  /** Minimum solid border around outer vent area rectangle. Default 2.0 mm. */
  minBorderMm?: number;
  /** Optional max slot count cap. */
  maxSlots?: number;
  /** Output DXF layer name. Default 'INNER_CUT'. */
  layer?: string;
}

export interface VentPatternResult<T extends DxfEntity> {
  entities: T[];
  count: number;
  openAreaMm2: number;
  openAreaPct: number;
  /** Bounding box enclosing all generated cutout vertices. */
  bounds: VentPatternBounds;
}

/**
 * Generate bounded stadium/obround airflow vent slots strictly inside the
 * safe inset rectangle of `[cx ± areaWidth/2, cy ± areaHeight/2]`.
 */
export function generateVentSlots(
  options: VentSlotPatternOptions,
): VentPatternResult<DxfSlotEntity> {
  const cx = assertFiniteNumber(options.cx, 'ventSlots.cx');
  const cy = assertFiniteNumber(options.cy, 'ventSlots.cy');
  const areaW = assertPositiveNumber(options.areaWidthMm, 'ventSlots.areaWidthMm');
  const areaH = assertPositiveNumber(options.areaHeightMm, 'ventSlots.areaHeightMm');
  const slotW = assertPositiveNumber(options.slotWidthMm, 'ventSlots.slotWidthMm');
  const minWeb = options.minWebMm ?? 2.0;
  const minBorder = options.minBorderMm ?? 2.0;
  if (!Number.isFinite(minWeb) || minWeb <= 0) {
    throw new Error('ventSlots.minWebMm must be a positive finite number.');
  }
  if (!Number.isFinite(minBorder) || minBorder < 0) {
    throw new Error('ventSlots.minBorderMm must be a non-negative finite number.');
  }

  const orientation = options.orientation ?? 'horizontal';
  const layer = assertSafeDxfLayerName(options.layer ?? DXF_LAYER_NAMES.innerCut);
  const maxSlots = options.maxSlots ?? 200;
  if (!Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > 2000) {
    throw new Error('ventSlots.maxSlots must be an integer between 1 and 2000.');
  }

  const availW = areaW - 2 * minBorder;
  const availH = areaH - 2 * minBorder;
  if (availW <= 0 || availH <= 0) {
    throw new Error('Vent area is too small for the requested border margin.');
  }

  const alongSpan = orientation === 'horizontal' ? availW : availH;
  const acrossSpan = orientation === 'horizontal' ? availH : availW;
  const slotLen = options.slotLengthMm ?? alongSpan;
  assertPositiveNumber(slotLen, 'ventSlots.slotLengthMm');

  if (slotLen < slotW) {
    throw new Error(`ventSlots.slotLengthMm (${slotLen}) must be >= slotWidthMm (${slotW}).`);
  }
  if (slotLen > alongSpan + 1e-9) {
    throw new Error(
      `Slot length (${slotLen} mm) exceeds usable span (${alongSpan.toFixed(2)} mm) after borders.`,
    );
  }
  if (slotW > acrossSpan + 1e-9) {
    throw new Error(
      `Slot width (${slotW} mm) exceeds usable span (${acrossSpan.toFixed(2)} mm) after borders.`,
    );
  }

  const minPitch = slotW + minWeb;
  const pitch = options.pitchMm ?? minPitch;
  assertPositiveNumber(pitch, 'ventSlots.pitchMm');
  if (pitch + 1e-9 < minPitch) {
    throw new Error(
      `ventSlots.pitchMm (${pitch} mm) violates minimum web spacing (${minPitch.toFixed(2)} mm = slotWidth + minWeb).`,
    );
  }

  const fitCount = Math.floor((acrossSpan - slotW + 1e-9) / pitch) + 1;
  const count = Math.min(Math.max(1, fitCount), maxSlots);
  const stackSpan = (count - 1) * pitch;
  const startOffset = -stackSpan / 2;

  const entities: DxfSlotEntity[] = [];
  for (let i = 0; i < count; i++) {
    const offset = startOffset + i * pitch;
    entities.push({
      type: 'slot',
      cx: orientation === 'horizontal' ? cx : cx + offset,
      cy: orientation === 'horizontal' ? cy + offset : cy,
      length: slotLen,
      width: slotW,
      angleDeg: orientation === 'horizontal' ? 0 : 90,
      layer,
    });
  }

  const r = slotW / 2;
  const slotArea = (slotLen - slotW) * slotW + Math.PI * r * r;
  const openAreaMm2 = count * slotArea;
  const openAreaPct = (openAreaMm2 / (areaW * areaH)) * 100;

  const halfAlong = slotLen / 2;
  const halfAcross = stackSpan / 2 + slotW / 2;
  const bounds: VentPatternBounds =
    orientation === 'horizontal'
      ? { minX: cx - halfAlong, maxX: cx + halfAlong, minY: cy - halfAcross, maxY: cy + halfAcross }
      : { minX: cx - halfAcross, maxX: cx + halfAcross, minY: cy - halfAlong, maxY: cy + halfAlong };

  return {
    entities,
    count,
    openAreaMm2: Number(openAreaMm2.toFixed(2)),
    openAreaPct: Number(openAreaPct.toFixed(2)),
    bounds,
  };
}

export interface HexVentPatternOptions {
  cx: number;
  cy: number;
  areaWidthMm: number;
  areaHeightMm: number;
  /** Hex flat-to-flat opening size in mm. */
  hexAcrossFlatsMm: number;
  /** Solid web thickness between parallel hex walls in mm. Default 2.0 mm. */
  wallThicknessMm?: number;
  /** Minimum solid border around outer vent area rectangle. Default 2.0 mm. */
  minBorderMm?: number;
  /** Optional max hexagon count cap. Default 500. */
  maxCells?: number;
  /** Output DXF layer name. Default 'INNER_CUT'. */
  layer?: string;
}

/**
 * Generate a staggered honeycomb hexagonal airflow vent pattern where every
 * hexagon vertex lies strictly inside `[cx ± (areaWidth/2 - minBorder), cy ± (areaHeight/2 - minBorder)]`.
 */
export function generateHexVentPattern(
  options: HexVentPatternOptions,
): VentPatternResult<DxfRegularPolygonEntity> {
  const cx = assertFiniteNumber(options.cx, 'hexVent.cx');
  const cy = assertFiniteNumber(options.cy, 'hexVent.cy');
  const areaW = assertPositiveNumber(options.areaWidthMm, 'hexVent.areaWidthMm');
  const areaH = assertPositiveNumber(options.areaHeightMm, 'hexVent.areaHeightMm');
  const af = assertPositiveNumber(options.hexAcrossFlatsMm, 'hexVent.hexAcrossFlatsMm');
  const wall = options.wallThicknessMm ?? 2.0;
  const minBorder = options.minBorderMm ?? 2.0;
  if (!Number.isFinite(wall) || wall <= 0) {
    throw new Error('hexVent.wallThicknessMm must be a positive finite number.');
  }
  if (!Number.isFinite(minBorder) || minBorder < 0) {
    throw new Error('hexVent.minBorderMm must be a non-negative finite number.');
  }
  const layer = assertSafeDxfLayerName(options.layer ?? DXF_LAYER_NAMES.innerCut);
  const maxCells = options.maxCells ?? 500;
  if (!Number.isInteger(maxCells) || maxCells < 1 || maxCells > 5000) {
    throw new Error('hexVent.maxCells must be an integer between 1 and 5000.');
  }

  const safeMinX = cx - areaW / 2 + minBorder;
  const safeMaxX = cx + areaW / 2 - minBorder;
  const safeMinY = cy - areaH / 2 + minBorder;
  const safeMaxY = cy + areaH / 2 - minBorder;
  if (safeMaxX <= safeMinX || safeMaxY <= safeMinY) {
    throw new Error('Hex vent area is too small for the requested border margin.');
  }

  // Pointy-top hex (first vertex at 30°): flat sides face ±X, tips face ±Y.
  // Flat-to-flat width = AF, circumradius = AF / sqrt(3), exact parallel wall pitch = AF + wall.
  const circumradius = af / SQRT3;
  const pitchX = af + wall;
  const pitchY = (SQRT3 / 2) * pitchX;

  const maxHalfRows = Math.ceil((safeMaxY - safeMinY) / pitchY) + 1;
  const maxHalfCols = Math.ceil((safeMaxX - safeMinX) / pitchX) + 1;

  const entities: DxfRegularPolygonEntity[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const eps = 1e-6;
  for (let row = -maxHalfRows; row <= maxHalfRows && entities.length < maxCells; row++) {
    const py = cy + row * pitchY;
    const xShift = Math.abs(row % 2) === 1 ? pitchX / 2 : 0;
    for (let col = -maxHalfCols; col <= maxHalfCols && entities.length < maxCells; col++) {
      const px = cx + col * pitchX + xShift;
      const cell: DxfRegularPolygonEntity = {
        type: 'polygon',
        cx: Number(px.toFixed(4)),
        cy: Number(py.toFixed(4)),
        radius: Number(circumradius.toFixed(4)),
        sides: 6,
        angleDeg: 30,
        layer,
      };
      const pts = buildRegularPolygonPoints(cell);
      const inside = pts.every(
        ([vx, vy]) =>
          vx >= safeMinX - eps &&
          vx <= safeMaxX + eps &&
          vy >= safeMinY - eps &&
          vy <= safeMaxY + eps,
      );
      if (!inside) continue;

      entities.push(cell);
      for (const [vx, vy] of pts) {
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
      }
    }
  }

  if (entities.length === 0) {
    throw new Error(
      `No hex vent cells (across-flats ${af} mm) fit inside ${areaW}x${areaH} mm area with ${minBorder} mm border.`,
    );
  }

  const singleHexArea = (SQRT3 / 2) * af * af;
  const openAreaMm2 = entities.length * singleHexArea;
  const openAreaPct = (openAreaMm2 / (areaW * areaH)) * 100;

  return {
    entities,
    count: entities.length,
    openAreaMm2: Number(openAreaMm2.toFixed(2)),
    openAreaPct: Number(openAreaPct.toFixed(2)),
    bounds: {
      minX: Number(minX.toFixed(4)),
      minY: Number(minY.toFixed(4)),
      maxX: Number(maxX.toFixed(4)),
      maxY: Number(maxY.toFixed(4)),
    },
  };
}
