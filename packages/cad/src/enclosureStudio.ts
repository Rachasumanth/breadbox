// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Parametric Enclosure Studio & Live DFM Heatmap Analyzer.
 *
 * All coordinates and dimensions are in millimeters (mm), Z-up, build plate at Z = 0.
 * Zero external runtime dependencies.
 */
import type { RawTriangleMesh, Vec3 } from './dfm.js';
import {
  DEFAULT_BED_CONTACT_TOLERANCE_MM,
  DEFAULT_BUILD_VOLUME_MM,
  DEFAULT_MAX_OVERHANG_DEG,
  DEFAULT_MIN_WALL_MM,
} from './dfm.js';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const safeFinite = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

// ── Parametric Enclosure Studio ──────────────────────────────────────────────

export type EnclosureLidType = 'snap' | 'screw';
export type EnclosureSealType = 'none' | 'lip' | 'gasket-groove';
export type EnclosureScrewSize = 'M2' | 'M2.5' | 'M3' | 'M4';
export type EnclosureFace = 'left' | 'right' | 'front' | 'back' | 'top';
export type EnclosureCutoutKind =
  | 'usb-c'
  | 'micro-usb'
  | 'usb-a'
  | 'dc-barrel'
  | 'rj45'
  | 'cable-gland'
  | 'rect'
  | 'round';
export type CableGlandSize = 'PG7' | 'PG9' | 'PG11' | 'PG13.5' | 'M12' | 'M16' | 'M20';

interface ScrewPreset {
  nominalMm: number;
  clearanceHoleMm: number;
  pilotHoleMm: number;
  insertHoleMm: number;
  minBossRadiusMm: number;
  headDiameterMm: number;
  defaultLengthMm: number;
}

const SCREW_PRESETS: Record<EnclosureScrewSize, ScrewPreset> = {
  M2: {
    nominalMm: 2.0,
    clearanceHoleMm: 2.4,
    pilotHoleMm: 1.7,
    insertHoleMm: 3.2,
    minBossRadiusMm: 2.8,
    headDiameterMm: 3.8,
    defaultLengthMm: 8,
  },
  'M2.5': {
    nominalMm: 2.5,
    clearanceHoleMm: 2.9,
    pilotHoleMm: 2.1,
    insertHoleMm: 3.8,
    minBossRadiusMm: 3.2,
    headDiameterMm: 4.5,
    defaultLengthMm: 10,
  },
  M3: {
    nominalMm: 3.0,
    clearanceHoleMm: 3.4,
    pilotHoleMm: 2.6,
    insertHoleMm: 4.2,
    minBossRadiusMm: 3.8,
    headDiameterMm: 5.5,
    defaultLengthMm: 12,
  },
  M4: {
    nominalMm: 4.0,
    clearanceHoleMm: 4.5,
    pilotHoleMm: 3.5,
    insertHoleMm: 5.6,
    minBossRadiusMm: 5.0,
    headDiameterMm: 7.0,
    defaultLengthMm: 16,
  },
};

const CUTOUT_PRESETS: Record<
  Exclude<EnclosureCutoutKind, 'cable-gland' | 'rect' | 'round'>,
  { widthMm: number; heightMm: number; label: string }
> = {
  'usb-c': { widthMm: 9.6, heightMm: 3.8, label: 'USB-C' },
  'micro-usb': { widthMm: 8.4, heightMm: 3.4, label: 'Micro-USB' },
  'usb-a': { widthMm: 13.5, heightMm: 6.2, label: 'USB-A' },
  'dc-barrel': { widthMm: 9.0, heightMm: 9.0, label: 'DC Barrel 5.5mm' },
  rj45: { widthMm: 16.2, heightMm: 13.8, label: 'RJ45 Ethernet' },
};

const CABLE_GLAND_PRESETS: Record<CableGlandSize, { holeDiameterMm: number; nutWidthMm: number; label: string }> = {
  PG7: { holeDiameterMm: 12.5, nutWidthMm: 16.0, label: 'PG7 cable gland (3–6.5 mm)' },
  PG9: { holeDiameterMm: 15.2, nutWidthMm: 19.0, label: 'PG9 cable gland (4–8 mm)' },
  PG11: { holeDiameterMm: 18.6, nutWidthMm: 23.0, label: 'PG11 cable gland (5–10 mm)' },
  'PG13.5': { holeDiameterMm: 20.4, nutWidthMm: 25.0, label: 'PG13.5 cable gland (6–12 mm)' },
  M12: { holeDiameterMm: 12.2, nutWidthMm: 16.0, label: 'M12×1.5 cable gland' },
  M16: { holeDiameterMm: 16.2, nutWidthMm: 21.0, label: 'M16×1.5 cable gland' },
  M20: { holeDiameterMm: 20.2, nutWidthMm: 26.0, label: 'M20×1.5 cable gland' },
};

export interface PcbStandoffSpec {
  id?: string;
  /** X offset from inner cavity center (mm). */
  xMm: number;
  /** Y offset from inner cavity center (mm). */
  yMm: number;
  /** Standoff height above inner floor (mm). Default 5. */
  heightMm?: number;
  /** Outer diameter of standoff (mm). Defaults from screw size. */
  outerDiameterMm?: number;
  /** Bore diameter (mm). Defaults from screw size & insert flag. */
  holeDiameterMm?: number;
  /** Mounting screw size. Default 'M3'. */
  screwSize?: EnclosureScrewSize;
  /** Use heat-set threaded insert. Default false. */
  threadedInsert?: boolean;
}

export interface VentSlotGroupSpec {
  id?: string;
  face: EnclosureFace;
  count: number;
  slotWidthMm: number;
  slotLengthMm: number;
  /** Center-to-center pitch between slots (mm). Defaults to slotWidthMm * 2.2. */
  pitchMm?: number;
  /** Offset along face horizontal axis from center (mm). Default 0. */
  offsetUMm?: number;
  /** Offset along face vertical axis from center (mm). Default 0. */
  offsetVMm?: number;
  /** Slot orientation relative to face horizontal axis. Default 'vertical'. */
  orientation?: 'vertical' | 'horizontal';
}

export interface EnclosureCutoutSpec {
  id?: string;
  name?: string;
  kind: EnclosureCutoutKind;
  face: EnclosureFace;
  /** Offset along face horizontal axis from center (mm). Default 0. */
  offsetUMm?: number;
  /** Offset along face vertical axis from center (mm). Default 0. */
  offsetVMm?: number;
  /** Width (for rect or overriding presets) in mm. */
  widthMm?: number;
  /** Height (for rect or overriding presets) in mm. */
  heightMm?: number;
  /** Diameter (for round or overriding cable gland) in mm. */
  diameterMm?: number;
  /** Standard gland thread size when kind === 'cable-gland'. Default 'PG7'. */
  glandSize?: CableGlandSize;
}

export interface SnapTabSpec {
  /** Snap tabs placed per long side (front/back or left/right). Default 2. */
  countPerLongSide?: number;
  tabWidthMm?: number;
  tabDepthMm?: number;
  tabHeightMm?: number;
  clearanceMm?: number;
}

export interface ParametricEnclosureSpec {
  name?: string;
  innerWidthMm: number;
  innerDepthMm: number;
  innerHeightMm: number;
  /** Wall thickness (mm). Default 2.4. */
  wallMm?: number;
  /** Floor thickness (mm). Default 2.4. */
  floorMm?: number;
  /** Lid thickness (mm). Default 2.4. */
  lidThicknessMm?: number;
  /** Outer corner fillet radius (mm). Default 4.0. */
  cornerRadiusMm?: number;
  /** Lid attachment style. Default 'screw'. */
  lidType?: EnclosureLidType;
  /** Perimeter seal style. Default 'lip'. */
  sealType?: EnclosureSealType;
  /** Lip overlap height (mm) when sealType === 'lip'. Default 2.5. */
  lipHeightMm?: number;
  /** Gasket groove width (mm) when sealType === 'gasket-groove'. Default 1.8. */
  gasketWidthMm?: number;
  /** Gasket groove depth (mm) when sealType === 'gasket-groove'. Default 1.2. */
  gasketDepthMm?: number;
  /** Fit clearance between body and lid (mm). Default 0.3. */
  clearanceMm?: number;
  /** Corner screw size (when lidType === 'screw'). Default 'M3'. */
  screwSize?: EnclosureScrewSize;
  /** Use heat-set threaded inserts in corner bosses. Default true. */
  cornerHeatSetInserts?: boolean;
  /** Outer radius of corner screw bosses (mm). Defaults from screw size. */
  bossRadiusMm?: number;
  /** Override bore diameter of corner bosses (mm). */
  bossHoleDiameterMm?: number;
  /** Snap tab configuration when lidType === 'snap'. */
  snapTabs?: SnapTabSpec;
  pcbStandoffs?: PcbStandoffSpec[];
  ventSlots?: VentSlotGroupSpec[];
  cutouts?: EnclosureCutoutSpec[];
  /** Printer build volume to check against [X, Y, Z] mm. Default [220, 220, 250]. */
  buildVolumeMm?: Vec3;
}

export interface EnclosureIssue {
  code: string;
  field: string;
  message: string;
  fix?: string;
}

export interface FastenerBomItem {
  sku: string;
  category: 'screw' | 'insert' | 'gasket' | 'gland';
  description: string;
  spec: string;
  quantity: number;
  lengthMm?: number;
  notes?: string;
}

export interface ResolvedBoss {
  id: string;
  corner: 'front-left' | 'front-right' | 'back-left' | 'back-right';
  centerMm: [number, number];
  outerRadiusMm: number;
  boreDiameterMm: number;
  heightMm: number;
  usesInsert: boolean;
}

export interface ResolvedStandoff {
  id: string;
  centerMm: [number, number];
  heightMm: number;
  outerDiameterMm: number;
  holeDiameterMm: number;
  screwSize: EnclosureScrewSize;
  threadedInsert: boolean;
}

export interface ResolvedVentSlot {
  groupId: string;
  face: EnclosureFace;
  index: number;
  centerUMm: number;
  centerVMm: number;
  widthMm: number;
  heightMm: number;
}

export interface ResolvedCutout {
  id: string;
  name: string;
  kind: EnclosureCutoutKind;
  face: EnclosureFace;
  centerUMm: number;
  centerVMm: number;
  widthMm: number;
  heightMm: number;
  diameterMm?: number;
  glandSize?: CableGlandSize;
}

export interface ResolvedSnapTab {
  id: string;
  face: EnclosureFace;
  centerUMm: number;
  tabWidthMm: number;
  tabDepthMm: number;
  tabHeightMm: number;
  clearanceMm: number;
}

export interface ResolvedSealProfile {
  type: EnclosureSealType;
  clearanceMm: number;
  lipHeightMm?: number;
  lipThicknessMm?: number;
  gasketWidthMm?: number;
  gasketDepthMm?: number;
  grooveCenterlineWidthMm?: number;
  grooveCenterlineDepthMm?: number;
  gasketPerimeterMm?: number;
  outerWallMarginMm?: number;
  innerWallMarginMm?: number;
}

export interface EnclosureGeometryPlan {
  outerWidthMm: number;
  outerDepthMm: number;
  outerHeightMm: number;
  bodyHeightMm: number;
  lidOuterHeightMm: number;
  wallMm: number;
  floorMm: number;
  lidThicknessMm: number;
  cornerRadiusMm: number;
  innerWidthMm: number;
  innerDepthMm: number;
  innerHeightMm: number;
  bodyBboxMm: Vec3;
  lidBboxMm: Vec3;
  packedFootprintMm: [number, number];
  fitsBed: boolean;
  seal: ResolvedSealProfile;
  bosses: ResolvedBoss[];
  standoffs: ResolvedStandoff[];
  vents: ResolvedVentSlot[];
  cutouts: ResolvedCutout[];
  snapTabs: ResolvedSnapTab[];
  estimatedInternalVolumeMm3: number;
  estimatedMaterialVolumeMm3: number;
}

export interface EnclosurePlanResult {
  valid: boolean;
  errors: EnclosureIssue[];
  warnings: EnclosureIssue[];
  geometry: EnclosureGeometryPlan;
  billOfFasteners: FastenerBomItem[];
}

function faceDimensions(face: EnclosureFace, innerW: number, innerD: number, innerH: number): [number, number] {
  switch (face) {
    case 'front':
    case 'back':
      return [innerW, innerH];
    case 'left':
    case 'right':
      return [innerD, innerH];
    case 'top':
      return [innerW, innerD];
  }
}

function rectOverlap2D(
  a: { u: number; v: number; w: number; h: number },
  b: { u: number; v: number; w: number; h: number },
  pad = 0,
): boolean {
  return (
    Math.abs(a.u - b.u) < (a.w + b.w) * 0.5 + pad - 1e-6 &&
    Math.abs(a.v - b.v) < (a.h + b.h) * 0.5 + pad - 1e-6
  );
}

/**
 * Validate a parametric enclosure specification and return resolved geometry plan + bill-of-fasteners.
 */
export function buildEnclosurePlan(spec: ParametricEnclosureSpec): EnclosurePlanResult {
  const errors: EnclosureIssue[] = [];
  const warnings: EnclosureIssue[] = [];

  const innerW = safeFinite(spec.innerWidthMm, 0);
  const innerD = safeFinite(spec.innerDepthMm, 0);
  const innerH = safeFinite(spec.innerHeightMm, 0);

  if (innerW <= 0) errors.push({ code: 'ENC_INVALID_DIM', field: 'innerWidthMm', message: 'innerWidthMm must be > 0.' });
  if (innerD <= 0) errors.push({ code: 'ENC_INVALID_DIM', field: 'innerDepthMm', message: 'innerDepthMm must be > 0.' });
  if (innerH <= 0) errors.push({ code: 'ENC_INVALID_DIM', field: 'innerHeightMm', message: 'innerHeightMm must be > 0.' });

  const wallMm = safeFinite(spec.wallMm ?? 2.4, 2.4);
  const floorMm = safeFinite(spec.floorMm ?? 2.4, 2.4);
  const lidThicknessMm = safeFinite(spec.lidThicknessMm ?? 2.4, 2.4);
  const clearanceMm = safeFinite(spec.clearanceMm ?? 0.3, 0.3);
  const cornerRadiusMm = safeFinite(spec.cornerRadiusMm ?? 4.0, 4.0);
  const lidType: EnclosureLidType = spec.lidType ?? 'screw';
  const sealType: EnclosureSealType = spec.sealType ?? 'lip';
  const screwSize: EnclosureScrewSize = spec.screwSize ?? 'M3';
  const screwPreset = SCREW_PRESETS[screwSize] ?? SCREW_PRESETS.M3;
  const usesCornerInserts = spec.cornerHeatSetInserts ?? true;
  const buildVolumeMm = spec.buildVolumeMm ?? DEFAULT_BUILD_VOLUME_MM;

  if (wallMm <= 0) {
    errors.push({ code: 'ENC_INVALID_WALL', field: 'wallMm', message: 'wallMm must be > 0.' });
  } else if (wallMm < 1.2) {
    errors.push({
      code: 'ENC_WALL_TOO_THIN',
      field: 'wallMm',
      message: `wallMm (${r2(wallMm)} mm) is below structural minimum 1.2 mm.`,
      fix: 'Increase wallMm to at least 1.6–2.4 mm for FDM printing.',
    });
  } else if (wallMm < DEFAULT_MIN_WALL_MM) {
    warnings.push({
      code: 'ENC_WALL_THIN',
      field: 'wallMm',
      message: `wallMm (${r2(wallMm)} mm) is thinner than recommended ${DEFAULT_MIN_WALL_MM} mm.`,
      fix: `Increase wallMm to >= ${DEFAULT_MIN_WALL_MM} mm for 3+ perimeter loops.`,
    });
  }

  if (floorMm <= 0) errors.push({ code: 'ENC_INVALID_FLOOR', field: 'floorMm', message: 'floorMm must be > 0.' });
  if (lidThicknessMm <= 0) errors.push({ code: 'ENC_INVALID_LID', field: 'lidThicknessMm', message: 'lidThicknessMm must be > 0.' });

  if (clearanceMm < 0) {
    errors.push({ code: 'ENC_INVALID_CLEARANCE', field: 'clearanceMm', message: 'clearanceMm must be >= 0.' });
  } else if (clearanceMm < 0.15) {
    warnings.push({
      code: 'ENC_CLEARANCE_TIGHT',
      field: 'clearanceMm',
      message: `Lid clearance (${r2(clearanceMm)} mm) may bind on FDM printers.`,
      fix: 'Use 0.25–0.35 mm clearance for a slip fit.',
    });
  } else if (clearanceMm > 1.0) {
    warnings.push({
      code: 'ENC_CLEARANCE_LOOSE',
      field: 'clearanceMm',
      message: `Lid clearance (${r2(clearanceMm)} mm) is unusually large and may rattle.`,
      fix: 'Reduce clearanceMm to 0.25–0.4 mm.',
    });
  }

  const safeInnerW = Math.max(0, innerW);
  const safeInnerD = Math.max(0, innerD);
  const safeInnerH = Math.max(0, innerH);
  const safeWall = Math.max(0, wallMm);
  const safeFloor = Math.max(0, floorMm);
  const safeLidT = Math.max(0, lidThicknessMm);

  const outerW = safeInnerW + 2 * safeWall;
  const outerD = safeInnerD + 2 * safeWall;
  const bodyH = safeInnerH + safeFloor;
  const outerH = bodyH + safeLidT;

  const maxCornerR = Math.min(outerW, outerD) * 0.5;
  if (cornerRadiusMm < 0) {
    errors.push({ code: 'ENC_INVALID_RADIUS', field: 'cornerRadiusMm', message: 'cornerRadiusMm must be >= 0.' });
  } else if (cornerRadiusMm > maxCornerR) {
    errors.push({
      code: 'ENC_RADIUS_EXCEEDS_BOUNDS',
      field: 'cornerRadiusMm',
      message: `cornerRadiusMm (${r2(cornerRadiusMm)} mm) exceeds half of outer footprint (${r2(maxCornerR)} mm).`,
      fix: `Reduce cornerRadiusMm to <= ${r2(maxCornerR * 0.5)} mm.`,
    });
  }

  // Seal / lip / gasket groove validation
  let seal: ResolvedSealProfile = { type: sealType, clearanceMm: r2(clearanceMm) };
  let lidOuterH = safeLidT;

  if (sealType === 'lip') {
    const lipH = safeFinite(spec.lipHeightMm ?? 2.5, 2.5);
    const lipT = Math.max(0.8, safeWall * 0.45);
    if (lipH <= 0) {
      errors.push({ code: 'ENC_INVALID_LIP', field: 'lipHeightMm', message: 'lipHeightMm must be > 0.' });
    } else if (lipH > safeInnerH * 0.5) {
      warnings.push({
        code: 'ENC_LIP_TALL',
        field: 'lipHeightMm',
        message: `Lip height (${r2(lipH)} mm) consumes over 50% of inner height.`,
        fix: 'Reduce lipHeightMm to 2.0–3.5 mm.',
      });
    }
    lidOuterH = safeLidT + Math.max(0, lipH);
    seal = {
      type: 'lip',
      clearanceMm: r2(clearanceMm),
      lipHeightMm: r2(lipH),
      lipThicknessMm: r2(lipT),
      outerWallMarginMm: r2(safeWall - lipT - clearanceMm),
      innerWallMarginMm: r2(lipT),
    };
  } else if (sealType === 'gasket-groove') {
    const gW = safeFinite(spec.gasketWidthMm ?? 1.8, 1.8);
    const gD = safeFinite(spec.gasketDepthMm ?? 1.2, 1.2);
    const remainingWall = safeWall - gW;
    const marginEachSide = remainingWall * 0.5;
    if (gW <= 0 || gD <= 0) {
      errors.push({ code: 'ENC_INVALID_GASKET', field: 'gasketWidthMm', message: 'Gasket width and depth must be > 0.' });
    } else if (remainingWall < 1.6) {
      errors.push({
        code: 'ENC_WALL_TOO_THIN_FOR_GASKET',
        field: 'wallMm',
        message: `Wall (${r2(safeWall)} mm) cannot accommodate ${r2(gW)} mm gasket groove with >= 0.8 mm sealing lips on each side.`,
        fix: `Increase wallMm to >= ${r2(gW + 1.6)} mm or narrow gasketWidthMm.`,
      });
    }
    if (gD > Math.max(0.5, safeInnerH * 0.25)) {
      warnings.push({
        code: 'ENC_GASKET_DEEP',
        field: 'gasketDepthMm',
        message: `Gasket groove depth (${r2(gD)} mm) is deep relative to cavity height.`,
      });
    }
    const clW = safeInnerW + safeWall;
    const clD = safeInnerD + safeWall;
    const effR = Math.min(Math.max(0, cornerRadiusMm - safeWall * 0.5), Math.min(clW, clD) * 0.5);
    const straightPerimeter = 2 * (clW - 2 * effR) + 2 * (clD - 2 * effR);
    const cornerPerimeter = 2 * Math.PI * effR;
    const perimeter = Math.max(0, straightPerimeter + cornerPerimeter);

    seal = {
      type: 'gasket-groove',
      clearanceMm: r2(clearanceMm),
      gasketWidthMm: r2(gW),
      gasketDepthMm: r2(gD),
      grooveCenterlineWidthMm: r2(clW),
      grooveCenterlineDepthMm: r2(clD),
      gasketPerimeterMm: r2(perimeter),
      outerWallMarginMm: r2(Math.max(0, marginEachSide)),
      innerWallMarginMm: r2(Math.max(0, marginEachSide)),
    };
  }

  // Corner bosses (for screw lid)
  const bosses: ResolvedBoss[] = [];
  if (lidType === 'screw') {
    const defaultBossR = Math.max(screwPreset.minBossRadiusMm, cornerRadiusMm > 0 ? cornerRadiusMm * 0.9 : screwPreset.minBossRadiusMm);
    const bossR = safeFinite(spec.bossRadiusMm ?? defaultBossR, defaultBossR);
    const defaultBore = usesCornerInserts ? screwPreset.insertHoleMm : screwPreset.pilotHoleMm;
    const boreD = safeFinite(spec.bossHoleDiameterMm ?? defaultBore, defaultBore);

    if (bossR <= 0) {
      errors.push({ code: 'ENC_INVALID_BOSS', field: 'bossRadiusMm', message: 'bossRadiusMm must be > 0.' });
    } else if (bossR * 2 > Math.min(safeInnerW, safeInnerD) * 0.6) {
      errors.push({
        code: 'ENC_BOSS_TOO_LARGE',
        field: 'bossRadiusMm',
        message: `Corner bosses (diameter ${r2(bossR * 2)} mm) crowd the inner cavity (${r2(safeInnerW)}×${r2(safeInnerD)} mm).`,
        fix: `Reduce bossRadiusMm or increase inner cavity dimensions.`,
      });
    }

    const radialWall = bossR - boreD * 0.5;
    if (boreD <= 0 || radialWall < 0.4) {
      errors.push({
        code: 'ENC_BOSS_WALL_COLLAPSED',
        field: 'bossHoleDiameterMm',
        message: `Boss bore (${r2(boreD)} mm) leaves insufficient radial wall (${r2(radialWall)} mm) on radius ${r2(bossR)} mm.`,
        fix: `Increase bossRadiusMm to >= ${r2(boreD * 0.5 + 1.4)} mm.`,
      });
    } else if (radialWall < 1.2) {
      warnings.push({
        code: 'ENC_BOSS_WALL_THIN',
        field: 'bossRadiusMm',
        message: `Boss radial wall (${r2(radialWall)} mm) is thin; screws or heat-set inserts may crack it.`,
        fix: `Increase bossRadiusMm to >= ${r2(boreD * 0.5 + 1.6)} mm.`,
      });
    }

    const ox = Math.max(0, safeInnerW * 0.5 - bossR);
    const oy = Math.max(0, safeInnerD * 0.5 - bossR);
    const corners: Array<{ corner: ResolvedBoss['corner']; sx: number; sy: number }> = [
      { corner: 'front-left', sx: -1, sy: -1 },
      { corner: 'front-right', sx: 1, sy: -1 },
      { corner: 'back-left', sx: -1, sy: 1 },
      { corner: 'back-right', sx: 1, sy: 1 },
    ];
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      bosses.push({
        id: `boss-${c.corner}`,
        corner: c.corner,
        centerMm: [r3(c.sx * ox), r3(c.sy * oy)],
        outerRadiusMm: r2(bossR),
        boreDiameterMm: r2(boreD),
        heightMm: r2(safeInnerH),
        usesInsert: usesCornerInserts,
      });
    }
  }

  // Snap tabs (for snap lid)
  const snapTabs: ResolvedSnapTab[] = [];
  if (lidType === 'snap') {
    const countPerSide = Math.max(1, Math.floor(safeFinite(spec.snapTabs?.countPerLongSide ?? 2, 2)));
    const tabW = safeFinite(spec.snapTabs?.tabWidthMm ?? 10, 10);
    const tabD = safeFinite(spec.snapTabs?.tabDepthMm ?? 1.2, 1.2);
    const tabH = safeFinite(spec.snapTabs?.tabHeightMm ?? 6, 6);
    const tabClear = safeFinite(spec.snapTabs?.clearanceMm ?? clearanceMm, clearanceMm);
    const longIsFrontBack = safeInnerW >= safeInnerD;
    const longSpan = longIsFrontBack ? safeInnerW : safeInnerD;
    const faces: EnclosureFace[] = longIsFrontBack ? ['front', 'back'] : ['left', 'right'];

    if (tabW * countPerSide + (countPerSide - 1) * 4 > longSpan) {
      errors.push({
        code: 'ENC_SNAP_TABS_CROWDED',
        field: 'snapTabs',
        message: `${countPerSide} snap tabs of width ${r2(tabW)} mm do not fit along ${r2(longSpan)} mm side.`,
        fix: 'Reduce tabWidthMm or countPerLongSide.',
      });
    }
    if (tabH > safeInnerH - 2) {
      warnings.push({
        code: 'ENC_SNAP_TAB_TALL',
        field: 'snapTabs.tabHeightMm',
        message: `Snap tab height (${r2(tabH)} mm) leaves little clearance above floor.`,
      });
    }

    for (const face of faces) {
      const step = longSpan / (countPerSide + 1);
      for (let i = 0; i < countPerSide; i++) {
        const u = -longSpan * 0.5 + step * (i + 1);
        snapTabs.push({
          id: `snap-${face}-${i + 1}`,
          face,
          centerUMm: r2(u),
          tabWidthMm: r2(tabW),
          tabDepthMm: r2(tabD),
          tabHeightMm: r2(tabH),
          clearanceMm: r2(tabClear),
        });
      }
    }
  }

  // PCB standoffs
  const standoffs: ResolvedStandoff[] = [];
  const rawStandoffs = spec.pcbStandoffs ?? [];
  for (let i = 0; i < rawStandoffs.length; i++) {
    const st = rawStandoffs[i];
    const id = st.id ?? `standoff-${i + 1}`;
    const sz: EnclosureScrewSize = st.screwSize ?? 'M3';
    const sp = SCREW_PRESETS[sz] ?? SCREW_PRESETS.M3;
    const threadedInsert = st.threadedInsert ?? false;
    const h = safeFinite(st.heightMm ?? 5, 5);
    const holeD = safeFinite(st.holeDiameterMm ?? (threadedInsert ? sp.insertHoleMm : sp.pilotHoleMm), sp.pilotHoleMm);
    const outerD = safeFinite(st.outerDiameterMm ?? Math.max(holeD + 2.8, sp.minBossRadiusMm * 2), sp.minBossRadiusMm * 2);
    const x = safeFinite(st.xMm, 0);
    const y = safeFinite(st.yMm, 0);
    const rad = outerD * 0.5;

    if (h <= 0 || h >= safeInnerH) {
      errors.push({
        code: 'ENC_STANDOFF_HEIGHT_INVALID',
        field: `pcbStandoffs[${i}].heightMm`,
        message: `Standoff "${id}" height (${r2(h)} mm) must be > 0 and < innerHeightMm (${r2(safeInnerH)} mm).`,
      });
    }
    if (Math.abs(x) + rad > safeInnerW * 0.5 + 1e-6 || Math.abs(y) + rad > safeInnerD * 0.5 + 1e-6) {
      errors.push({
        code: 'ENC_STANDOFF_OUT_OF_BOUNDS',
        field: `pcbStandoffs[${i}]`,
        message: `Standoff "${id}" at (${r2(x)}, ${r2(y)}) extends outside inner cavity.`,
      });
    }
    if (outerD <= holeD + 1.0) {
      errors.push({
        code: 'ENC_STANDOFF_WALL_THIN',
        field: `pcbStandoffs[${i}].outerDiameterMm`,
        message: `Standoff "${id}" radial wall (${r2((outerD - holeD) * 0.5)} mm) is too thin.`,
      });
    }
    for (const boss of bosses) {
      const dist = Math.hypot(x - boss.centerMm[0], y - boss.centerMm[1]);
      if (dist < rad + boss.outerRadiusMm - 0.1) {
        errors.push({
          code: 'ENC_STANDOFF_COLLIDES_BOSS',
          field: `pcbStandoffs[${i}]`,
          message: `Standoff "${id}" overlaps corner boss "${boss.id}".`,
          fix: 'Move standoff inward away from corner boss.',
        });
      }
    }
    for (const prev of standoffs) {
      const dist = Math.hypot(x - prev.centerMm[0], y - prev.centerMm[1]);
      if (dist < rad + prev.outerDiameterMm * 0.5 - 0.1) {
        errors.push({
          code: 'ENC_STANDOFF_OVERLAP',
          field: `pcbStandoffs[${i}]`,
          message: `Standoff "${id}" overlaps standoff "${prev.id}".`,
        });
      }
    }

    standoffs.push({
      id,
      centerMm: [r3(x), r3(y)],
      heightMm: r2(h),
      outerDiameterMm: r2(outerD),
      holeDiameterMm: r2(holeD),
      screwSize: sz,
      threadedInsert,
    });
  }

  // Vent slots
  const vents: ResolvedVentSlot[] = [];
  const rawVents = spec.ventSlots ?? [];
  const faceOccupants = new Map<EnclosureFace, Array<{ id: string; u: number; v: number; w: number; h: number }>>();
  const pushOccupant = (face: EnclosureFace, occ: { id: string; u: number; v: number; w: number; h: number }) => {
    let arr = faceOccupants.get(face);
    if (!arr) {
      arr = [];
      faceOccupants.set(face, arr);
    }
    arr.push(occ);
  };

  for (let i = 0; i < rawVents.length; i++) {
    const vg = rawVents[i];
    const gid = vg.id ?? `vent-${i + 1}`;
    const count = Math.max(0, Math.floor(safeFinite(vg.count, 0)));
    const sw = safeFinite(vg.slotWidthMm, 0);
    const sl = safeFinite(vg.slotLengthMm, 0);
    const orientation = vg.orientation ?? 'vertical';
    const pitch = safeFinite(vg.pitchMm ?? sw * 2.2, sw * 2.2);
    const offU = safeFinite(vg.offsetUMm ?? 0, 0);
    const offV = safeFinite(vg.offsetVMm ?? 0, 0);
    const [faceW, faceH] = faceDimensions(vg.face, safeInnerW, safeInnerD, safeInnerH);

    if (count <= 0 || sw <= 0 || sl <= 0) {
      errors.push({ code: 'ENC_INVALID_VENT', field: `ventSlots[${i}]`, message: `Vent group "${gid}" requires positive count, slotWidthMm, and slotLengthMm.` });
      continue;
    }
    const web = pitch - sw;
    if (web < 1.0) {
      errors.push({
        code: 'ENC_VENT_WEB_THIN',
        field: `ventSlots[${i}].pitchMm`,
        message: `Vent group "${gid}" web between slots (${r2(web)} mm) is below 1.0 mm minimum.`,
        fix: `Increase pitchMm to >= ${r2(sw + 1.2)} mm.`,
      });
    }

    const totalArraySpan = (count - 1) * pitch + sw;
    const arrayW = orientation === 'vertical' ? totalArraySpan : sl;
    const arrayH = orientation === 'vertical' ? sl : totalArraySpan;

    if (Math.abs(offU) + arrayW * 0.5 > faceW * 0.5 - 1.5 || Math.abs(offV) + arrayH * 0.5 > faceH * 0.5 - 1.5) {
      errors.push({
        code: 'ENC_VENT_OUT_OF_BOUNDS',
        field: `ventSlots[${i}]`,
        message: `Vent group "${gid}" (${r2(arrayW)}×${r2(arrayH)} mm) does not fit inside ${vg.face} face (${r2(faceW)}×${r2(faceH)} mm) with 1.5 mm margin.`,
      });
    }

    pushOccupant(vg.face, { id: gid, u: offU, v: offV, w: arrayW, h: arrayH });

    const startOffset = -((count - 1) * pitch) * 0.5;
    for (let k = 0; k < count; k++) {
      const step = startOffset + k * pitch;
      const cu = orientation === 'vertical' ? offU + step : offU;
      const cv = orientation === 'vertical' ? offV : offV + step;
      vents.push({
        groupId: gid,
        face: vg.face,
        index: k,
        centerUMm: r2(cu),
        centerVMm: r2(cv),
        widthMm: r2(orientation === 'vertical' ? sw : sl),
        heightMm: r2(orientation === 'vertical' ? sl : sw),
      });
    }
  }

  // Cutouts (USB, RJ45, DC barrel, cable glands, custom rect/round)
  const cutouts: ResolvedCutout[] = [];
  const rawCutouts = spec.cutouts ?? [];
  for (let i = 0; i < rawCutouts.length; i++) {
    const c = rawCutouts[i];
    const id = c.id ?? `cutout-${i + 1}`;
    const name = c.name ?? id;
    const offU = safeFinite(c.offsetUMm ?? 0, 0);
    const offV = safeFinite(c.offsetVMm ?? 0, 0);
    const [faceW, faceH] = faceDimensions(c.face, safeInnerW, safeInnerD, safeInnerH);

    let w = 0;
    let h = 0;
    let d: number | undefined;
    let glandSize: CableGlandSize | undefined;

    if (c.kind === 'cable-gland') {
      glandSize = c.glandSize ?? 'PG7';
      const gp = CABLE_GLAND_PRESETS[glandSize] ?? CABLE_GLAND_PRESETS.PG7;
      d = safeFinite(c.diameterMm ?? gp.holeDiameterMm, gp.holeDiameterMm);
      w = d;
      h = d;
    } else if (c.kind === 'round') {
      d = safeFinite(c.diameterMm ?? 8, 8);
      w = d;
      h = d;
    } else if (c.kind === 'rect') {
      w = safeFinite(c.widthMm ?? 0, 0);
      h = safeFinite(c.heightMm ?? 0, 0);
    } else {
      const preset = CUTOUT_PRESETS[c.kind];
      w = safeFinite(c.widthMm ?? preset.widthMm, preset.widthMm);
      h = safeFinite(c.heightMm ?? preset.heightMm, preset.heightMm);
    }

    if (w <= 0 || h <= 0) {
      errors.push({ code: 'ENC_INVALID_CUTOUT', field: `cutouts[${i}]`, message: `Cutout "${name}" requires positive dimensions.` });
      continue;
    }

    const edgeMargin = c.kind === 'cable-gland' ? 2.5 : 1.5;
    if (Math.abs(offU) + w * 0.5 > faceW * 0.5 - edgeMargin || Math.abs(offV) + h * 0.5 > faceH * 0.5 - edgeMargin) {
      errors.push({
        code: 'ENC_CUTOUT_OUT_OF_BOUNDS',
        field: `cutouts[${i}]`,
        message: `Cutout "${name}" (${r2(w)}×${r2(h)} mm) exceeds usable ${c.face} face (${r2(faceW)}×${r2(faceH)} mm) with ${edgeMargin} mm margin.`,
        fix: 'Center the cutout or reduce its size / enlarge the enclosure.',
      });
    }

    // Check overlap with corner bosses on side faces
    if (lidType === 'screw' && c.face !== 'top' && bosses.length > 0) {
      const bossR = bosses[0].outerRadiusMm;
      const clearanceFromCorner = faceW * 0.5 - (Math.abs(offU) + w * 0.5);
      if (clearanceFromCorner < bossR * 2 - 0.5) {
        warnings.push({
          code: 'ENC_CUTOUT_NEAR_BOSS',
          field: `cutouts[${i}]`,
          message: `Cutout "${name}" sits close to a corner screw boss on ${c.face} face.`,
          fix: 'Shift cutout toward face center to avoid boss interference.',
        });
      }
    }

    // Check overlap against existing cutouts/vents on the same face
    const existing = faceOccupants.get(c.face) ?? [];
    for (const occ of existing) {
      if (rectOverlap2D({ u: offU, v: offV, w, h }, occ, 1.0)) {
        errors.push({
          code: 'ENC_FEATURE_OVERLAP',
          field: `cutouts[${i}]`,
          message: `Cutout "${name}" overlaps or is within 1.0 mm of "${occ.id}" on ${c.face} face.`,
        });
      }
    }
    pushOccupant(c.face, { id: name, u: offU, v: offV, w, h });

    cutouts.push({
      id,
      name,
      kind: c.kind,
      face: c.face,
      centerUMm: r2(offU),
      centerVMm: r2(offV),
      widthMm: r2(w),
      heightMm: r2(h),
      ...(d !== undefined ? { diameterMm: r2(d) } : {}),
      ...(glandSize ? { glandSize } : {}),
    });
  }

  // Side-by-side bed footprint (body + lid separated by 10 mm)
  const packedW = outerW * 2 + 10;
  const packedD = outerD;
  const fitsBed =
    Math.max(bodyH, lidOuterH) <= buildVolumeMm[2] + 1e-6 &&
    ((packedW <= buildVolumeMm[0] + 1e-6 && packedD <= buildVolumeMm[1] + 1e-6) ||
      (packedD <= buildVolumeMm[0] + 1e-6 && packedW <= buildVolumeMm[1] + 1e-6));

  if (!fitsBed) {
    warnings.push({
      code: 'ENC_EXCEEDS_BED',
      field: 'buildVolumeMm',
      message: `Combined body + lid print footprint (${r2(packedW)}×${r2(packedD)} mm) exceeds [${buildVolumeMm.join('×')}] mm bed.`,
      fix: 'Print body and lid on separate build plates or reduce dimensions.',
    });
  }

  // Bill of Fasteners
  const billOfFasteners: FastenerBomItem[] = [];
  if (lidType === 'screw') {
    const screwLen = Math.max(screwPreset.defaultLengthMm, Math.ceil(safeLidT + 6));
    billOfFasteners.push({
      sku: `SHCS-${screwSize}x${screwLen}`,
      category: 'screw',
      description: `${screwSize} socket head cap screw (lid fasteners)`,
      spec: `${screwSize}×${screwLen} mm`,
      quantity: 4,
      lengthMm: screwLen,
      notes: usesCornerInserts ? 'Pairs with corner heat-set inserts' : 'Self-tapping into pilot boss',
    });
    if (usesCornerInserts) {
      billOfFasteners.push({
        sku: `INSERT-${screwSize}-BRASS`,
        category: 'insert',
        description: `${screwSize} brass heat-set threaded insert`,
        spec: `${screwSize} OD ${screwPreset.insertHoleMm} mm`,
        quantity: 4,
        notes: 'Install into corner bosses with soldering tip',
      });
    }
  }

  // Group PCB standoff fasteners by screw size + insert flag
  const standoffGroups = new Map<string, { screwSize: EnclosureScrewSize; insert: boolean; qty: number }>();
  for (const st of standoffs) {
    const key = `${st.screwSize}:${st.threadedInsert ? 1 : 0}`;
    const entry = standoffGroups.get(key) ?? { screwSize: st.screwSize, insert: st.threadedInsert, qty: 0 };
    entry.qty++;
    standoffGroups.set(key, entry);
  }
  for (const grp of standoffGroups.values()) {
    const len = grp.screwSize === 'M2' ? 6 : 8;
    billOfFasteners.push({
      sku: `BHCS-${grp.screwSize}x${len}`,
      category: 'screw',
      description: `${grp.screwSize} PCB mounting screw`,
      spec: `${grp.screwSize}×${len} mm`,
      quantity: grp.qty,
      lengthMm: len,
    });
    if (grp.insert) {
      const sp = SCREW_PRESETS[grp.screwSize];
      billOfFasteners.push({
        sku: `INSERT-${grp.screwSize}-PCB`,
        category: 'insert',
        description: `${grp.screwSize} brass heat-set insert (PCB standoff)`,
        spec: `${grp.screwSize} OD ${sp.insertHoleMm} mm`,
        quantity: grp.qty,
      });
    }
  }

  if (sealType === 'gasket-groove' && seal.gasketPerimeterMm && seal.gasketWidthMm) {
    billOfFasteners.push({
      sku: `GASKET-SIL-${r2(seal.gasketWidthMm)}MM`,
      category: 'gasket',
      description: 'Silicone gasket cord / O-ring seal',
      spec: `Ø${r2(seal.gasketWidthMm)} mm × ${Math.ceil(seal.gasketPerimeterMm)} mm`,
      quantity: 1,
      lengthMm: Math.ceil(seal.gasketPerimeterMm),
      notes: 'Cut slightly oversized (+2%) for compressed butt joint',
    });
  }

  const glandCounts = new Map<CableGlandSize, number>();
  for (const c of cutouts) {
    if (c.kind === 'cable-gland' && c.glandSize) {
      glandCounts.set(c.glandSize, (glandCounts.get(c.glandSize) ?? 0) + 1);
    }
  }
  for (const [sz, qty] of glandCounts.entries()) {
    const gp = CABLE_GLAND_PRESETS[sz];
    billOfFasteners.push({
      sku: `GLAND-${sz}`,
      category: 'gland',
      description: gp.label,
      spec: `${sz} (Ø${gp.holeDiameterMm} mm cutout)`,
      quantity: qty,
    });
  }

  // Approximate internal & material volumes
  const internalVol = safeInnerW * safeInnerD * safeInnerH;
  const outerBoxVol = outerW * outerD * outerH;
  const bossVol = bosses.reduce((sum, b) => sum + (Math.PI * b.outerRadiusMm ** 2 * 0.5) * b.heightMm, 0);
  const standoffVol = standoffs.reduce(
    (sum, s) => sum + Math.PI * ((s.outerDiameterMm * 0.5) ** 2 - (s.holeDiameterMm * 0.5) ** 2) * s.heightMm,
    0,
  );
  const materialVol = Math.max(0, outerBoxVol - internalVol + bossVol + standoffVol);

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    geometry: {
      outerWidthMm: r2(outerW),
      outerDepthMm: r2(outerD),
      outerHeightMm: r2(outerH),
      bodyHeightMm: r2(bodyH),
      lidOuterHeightMm: r2(lidOuterH),
      wallMm: r2(safeWall),
      floorMm: r2(safeFloor),
      lidThicknessMm: r2(safeLidT),
      cornerRadiusMm: r2(cornerRadiusMm),
      innerWidthMm: r2(safeInnerW),
      innerDepthMm: r2(safeInnerD),
      innerHeightMm: r2(safeInnerH),
      bodyBboxMm: [r2(outerW), r2(outerD), r2(bodyH)],
      lidBboxMm: [r2(outerW), r2(outerD), r2(lidOuterH)],
      packedFootprintMm: [r2(packedW), r2(packedD)],
      fitsBed,
      seal,
      bosses,
      standoffs,
      vents,
      cutouts,
      snapTabs,
      estimatedInternalVolumeMm3: r2(internalVol),
      estimatedMaterialVolumeMm3: r2(materialVol),
    },
    billOfFasteners,
  };
}

/** Validate a parametric enclosure spec and return only validity + errors/warnings. */
export function validateEnclosureSpec(spec: ParametricEnclosureSpec): {
  valid: boolean;
  errors: EnclosureIssue[];
  warnings: EnclosureIssue[];
} {
  const { valid, errors, warnings } = buildEnclosurePlan(spec);
  return { valid, errors, warnings };
}

// ── Live DFM Heatmap Analyzer ────────────────────────────────────────────────

export type HeatmapRiskCategory = 'ok' | 'caution' | 'warning' | 'critical';

export interface DfmHeatmapOptions {
  /** Minimum structural wall thickness (mm). Default 1.6. */
  minWallMm?: number;
  /** Critical wall thickness below which risk hits 1.0 (mm). Default 0.8. */
  criticalWallMm?: number;
  /** Safe overhang angle from vertical (deg). Default 35. */
  safeOverhangDeg?: number;
  /** Overhang angle threshold needing support (deg). Default 45. */
  maxOverhangDeg?: number;
  /** Severe overhang angle where risk reaches 1.0 (deg). Default 70. */
  severeOverhangDeg?: number;
  /** Sharp internal corner interior-angle threshold (deg). Default 110. */
  sharpCornerAngleDeg?: number;
  /** Critical internal corner interior-angle where risk reaches 1.0 (deg). Default 55. */
  criticalCornerAngleDeg?: number;
  /** Bed contact tolerance (mm). Default 0.3. */
  bedContactToleranceMm?: number;
  /** Max opposing-normal rays cast for wall thickness sampling. Default 400. */
  maxWallRays?: number;
  /** Max ray-grid cell traversal steps per ray. Default 48. */
  maxRayCellSteps?: number;
}

export interface DfmHeatmapFace {
  index: number;
  centroid: Vec3;
  normal: Vec3;
  areaMm2: number;
  /** Overhang angle from vertical (deg) for downward non-bed faces, else 0. */
  overhangAngleDeg: number;
  overhangRisk: number;
  /** Measured opposing-wall thickness in mm if sampled, else null. */
  wallThicknessMm: number | null;
  thinWallRisk: number;
  /** Worst sharp internal corner risk on edges touching this face. */
  cornerRisk: number;
  /** Bed adhesion / near-bed gap risk. */
  bedContactRisk: number;
  /** Composite normalized risk score in [0..1]. */
  overallRisk: number;
  category: HeatmapRiskCategory;
}

export interface DfmHeatmapFix {
  code: 'HEATMAP_OVERHANG' | 'HEATMAP_THIN_WALL' | 'HEATMAP_SHARP_CORNER' | 'HEATMAP_BED_CONTACT';
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  affectedFaces: number;
  estimatedImpact: string;
}

export interface DfmHeatmapSummary {
  triangleCount: number;
  sampledWallRays: number;
  bedContactAreaMm2: number;
  stabilityRatio: number;
  maxOverhangAngleDeg: number;
  minMeasuredWallMm: number | null;
  overhangFaces: number;
  thinWallFaces: number;
  sharpCornerFaces: number;
  bedIssueFaces: number;
  criticalFaces: number;
  warningFaces: number;
  cautionFaces: number;
  okFaces: number;
  /** Overall mesh risk in [0..1] (0 = clean, 1 = severe). */
  overallRisk: number;
  /** Overall printability score in [0..100]. */
  overallScore: number;
}

export interface DfmHeatmapResult {
  faces: DfmHeatmapFace[];
  summary: DfmHeatmapSummary;
  fixes: DfmHeatmapFix[];
  thresholds: {
    minWallMm: number;
    criticalWallMm: number;
    safeOverhangDeg: number;
    maxOverhangDeg: number;
    severeOverhangDeg: number;
    sharpCornerAngleDeg: number;
    criticalCornerAngleDeg: number;
    bedContactToleranceMm: number;
    maxWallRays: number;
  };
}

interface InternalTri {
  index: number;
  a: number;
  b: number;
  c: number;
  va: number[];
  vb: number[];
  vc: number[];
  normal: Vec3;
  centroid: Vec3;
  area: number;
  minZ: number;
  maxZ: number;
  degenerate: boolean;
}

function classifyRisk(risk: number): HeatmapRiskCategory {
  if (risk >= 0.75) return 'critical';
  if (risk >= 0.4) return 'warning';
  if (risk >= 0.15) return 'caution';
  return 'ok';
}

function rayTriIntersect(origin: Vec3, dir: Vec3, t: InternalTri): number | null {
  const EPS = 1e-7;
  const e1x = t.vb[0] - t.va[0];
  const e1y = t.vb[1] - t.va[1];
  const e1z = t.vb[2] - t.va[2];
  const e2x = t.vc[0] - t.va[0];
  const e2y = t.vc[1] - t.va[1];
  const e2z = t.vc[2] - t.va[2];

  const px = dir[1] * e2z - dir[2] * e2y;
  const py = dir[2] * e2x - dir[0] * e2z;
  const pz = dir[0] * e2y - dir[1] * e2x;

  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -EPS && det < EPS) return null;
  const invDet = 1 / det;

  const tx = origin[0] - t.va[0];
  const ty = origin[1] - t.va[1];
  const tz = origin[2] - t.va[2];

  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-6 || u > 1 + 1e-6) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;

  const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * invDet;
  if (v < -1e-6 || u + v > 1 + 1e-6) return null;

  const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return dist > 1e-4 ? dist : null;
}

/**
 * Evaluate a triangle mesh for live DFM heatmap visualization:
 * overhang angles, thin-wall estimation (bounded opposing-normal ray sampling),
 * sharp internal corners, and bed-contact quality.
 */
export function analyzeDfmHeatmap(mesh: RawTriangleMesh, options: DfmHeatmapOptions = {}): DfmHeatmapResult {
  const minWallMm = Math.max(0.1, safeFinite(options.minWallMm ?? DEFAULT_MIN_WALL_MM, DEFAULT_MIN_WALL_MM));
  const criticalWallMm = clamp(safeFinite(options.criticalWallMm ?? minWallMm * 0.5, minWallMm * 0.5), 0.05, minWallMm * 0.99);
  const safeOverhangDeg = clamp(safeFinite(options.safeOverhangDeg ?? 35, 35), 1, 85);
  const maxOverhangDeg = clamp(safeFinite(options.maxOverhangDeg ?? DEFAULT_MAX_OVERHANG_DEG, DEFAULT_MAX_OVERHANG_DEG), safeOverhangDeg, 88);
  const severeOverhangDeg = clamp(safeFinite(options.severeOverhangDeg ?? 70, 70), maxOverhangDeg + 1, 90);
  const sharpCornerAngleDeg = clamp(safeFinite(options.sharpCornerAngleDeg ?? 110, 110), 20, 175);
  const criticalCornerAngleDeg = clamp(safeFinite(options.criticalCornerAngleDeg ?? 55, 55), 5, sharpCornerAngleDeg - 1);
  const bedTol = Math.max(0.01, safeFinite(options.bedContactToleranceMm ?? DEFAULT_BED_CONTACT_TOLERANCE_MM, DEFAULT_BED_CONTACT_TOLERANCE_MM));
  const maxWallRays = clamp(Math.floor(safeFinite(options.maxWallRays ?? 400, 400)), 0, 5000);
  const maxRayCellSteps = clamp(Math.floor(safeFinite(options.maxRayCellSteps ?? 48, 48)), 4, 256);

  const thresholds = {
    minWallMm: r2(minWallMm),
    criticalWallMm: r2(criticalWallMm),
    safeOverhangDeg: r2(safeOverhangDeg),
    maxOverhangDeg: r2(maxOverhangDeg),
    severeOverhangDeg: r2(severeOverhangDeg),
    sharpCornerAngleDeg: r2(sharpCornerAngleDeg),
    criticalCornerAngleDeg: r2(criticalCornerAngleDeg),
    bedContactToleranceMm: r2(bedTol),
    maxWallRays,
  };

  if (mesh.verts.length === 0 || mesh.tris.length === 0) {
    return {
      faces: [],
      summary: {
        triangleCount: 0,
        sampledWallRays: 0,
        bedContactAreaMm2: 0,
        stabilityRatio: 0,
        maxOverhangAngleDeg: 0,
        minMeasuredWallMm: null,
        overhangFaces: 0,
        thinWallFaces: 0,
        sharpCornerFaces: 0,
        bedIssueFaces: 0,
        criticalFaces: 0,
        warningFaces: 0,
        cautionFaces: 0,
        okFaces: 0,
        overallRisk: 0,
        overallScore: 100,
      },
      fixes: [],
      thresholds,
    };
  }

  // Build triangle data + global bounds
  const tris: InternalTri[] = new Array(mesh.tris.length);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < mesh.tris.length; i++) {
    const [a, b, c] = mesh.tris[i];
    const va = mesh.verts[a] ?? [0, 0, 0];
    const vb = mesh.verts[b] ?? [0, 0, 0];
    const vc = mesh.verts[c] ?? [0, 0, 0];

    for (const v of [va, vb, vc]) {
      if (v[0] < minX) minX = v[0];
      if (v[1] < minY) minY = v[1];
      if (v[2] < minZ) minZ = v[2];
      if (v[0] > maxX) maxX = v[0];
      if (v[1] > maxY) maxY = v[1];
      if (v[2] > maxZ) maxZ = v[2];
    }

    const abx = vb[0] - va[0];
    const aby = vb[1] - va[1];
    const abz = vb[2] - va[2];
    const acx = vc[0] - va[0];
    const acy = vc[1] - va[1];
    const acz = vc[2] - va[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    const area = len * 0.5;
    const degenerate = a === b || b === c || c === a || !Number.isFinite(len) || area < 1e-6;
    const normal: Vec3 = len > 1e-9 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
    const centroid: Vec3 = [(va[0] + vb[0] + vc[0]) / 3, (va[1] + vb[1] + vc[1]) / 3, (va[2] + vb[2] + vc[2]) / 3];

    tris[i] = {
      index: i,
      a,
      b,
      c,
      va,
      vb,
      vc,
      normal,
      centroid,
      area: degenerate ? 0 : area,
      minZ: Math.min(va[2], vb[2], vc[2]),
      maxZ: Math.max(va[2], vb[2], vc[2]),
      degenerate,
    };
  }

  const sizeX = Math.max(1e-3, maxX - minX);
  const sizeY = Math.max(1e-3, maxY - minY);
  const sizeZ = Math.max(1e-3, maxZ - minZ);
  const maxSpan = Math.max(sizeX, sizeY, sizeZ);
  const footprintArea = Math.max(1e-3, sizeX * sizeY);

  // 1. Overhang & Bed Contact Analysis
  const overhangAngles = new Float32Array(tris.length);
  const overhangRisks = new Float32Array(tris.length);
  const bedContactRisks = new Float32Array(tris.length);
  let bedContactArea = 0;
  let maxOverhangAngle = 0;

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (t.degenerate) continue;
    const onBed = t.normal[2] < -0.7 && t.maxZ <= minZ + bedTol;
    if (onBed) {
      bedContactArea += t.area;
      continue;
    }

    if (t.normal[2] < -1e-4 && t.maxZ > minZ + bedTol) {
      const angleDeg = (Math.asin(clamp(-t.normal[2], 0, 1)) * 180) / Math.PI;
      overhangAngles[i] = angleDeg;
      if (angleDeg > maxOverhangAngle) maxOverhangAngle = angleDeg;

      if (angleDeg > safeOverhangDeg) {
        overhangRisks[i] = clamp((angleDeg - safeOverhangDeg) / (severeOverhangDeg - safeOverhangDeg), 0, 1);
      }

      // Near-bed hovering faces (poor first-layer adhesion / warping zone)
      const zGap = t.minZ - minZ;
      if (zGap > bedTol && zGap <= 2.5 && t.normal[2] < -0.5) {
        bedContactRisks[i] = Math.max(bedContactRisks[i], clamp(1 - (zGap - bedTol) / 2.2, 0.25, 0.85));
      }
    }
  }

  const stabilityRatio = sizeZ > 1e-3 ? Math.sqrt(Math.max(0, bedContactArea)) / sizeZ : 10;
  const contactFraction = clamp(bedContactArea / footprintArea, 0, 1);
  // If overall bed contact is severely deficient, apply gentle baseline bed risk to bottom-most faces
  const lowContactPenalty = bedContactArea < 1.0 ? 0.9 : contactFraction < 0.15 && stabilityRatio < 0.35 ? 0.5 : 0;
  if (lowContactPenalty > 0) {
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      if (!t.degenerate && t.minZ <= minZ + Math.max(bedTol * 2, sizeZ * 0.05)) {
        bedContactRisks[i] = Math.max(bedContactRisks[i], lowContactPenalty);
      }
    }
  }

  // 2. Sharp Internal Corners (concave dihedral edges)
  const cornerRisks = new Float32Array(tris.length);
  const edgeToTris = new Map<string, number[]>();
  const addEdge = (u: number, v: number, triIdx: number) => {
    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
    let list = edgeToTris.get(key);
    if (!list) {
      list = [];
      edgeToTris.set(key, list);
    }
    list.push(triIdx);
  };

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (t.degenerate) continue;
    addEdge(t.a, t.b, i);
    addEdge(t.b, t.c, i);
    addEdge(t.c, t.a, i);
  }

  for (const adj of edgeToTris.values()) {
    if (adj.length !== 2) continue;
    const t0 = tris[adj[0]];
    const t1 = tris[adj[1]];
    const dotN = clamp(
      t0.normal[0] * t1.normal[0] + t0.normal[1] * t1.normal[1] + t0.normal[2] * t1.normal[2],
      -1,
      1,
    );
    const bendDeg = (Math.acos(dotN) * 180) / Math.PI;
    if (bendDeg < 10) continue; // Nearly coplanar

    const dx = t1.centroid[0] - t0.centroid[0];
    const dy = t1.centroid[1] - t0.centroid[1];
    const dz = t1.centroid[2] - t0.centroid[2];
    const dLen = Math.hypot(dx, dy, dz);
    if (dLen < 1e-6) continue;

    // Concave (internal) corner: neighbor centroid sits in front of face's outward tangent plane.
    const proj0 = (dx * t0.normal[0] + dy * t0.normal[1] + dz * t0.normal[2]) / dLen;
    const proj1 = (-dx * t1.normal[0] - dy * t1.normal[1] - dz * t1.normal[2]) / dLen;
    if (proj0 > 1e-3 && proj1 > 1e-3) {
      const interiorAngleDeg = 180 - bendDeg;
      if (interiorAngleDeg < sharpCornerAngleDeg) {
        const risk = clamp(
          (sharpCornerAngleDeg - interiorAngleDeg) / (sharpCornerAngleDeg - criticalCornerAngleDeg),
          0,
          1,
        );
        if (risk > cornerRisks[t0.index]) cornerRisks[t0.index] = risk;
        if (risk > cornerRisks[t1.index]) cornerRisks[t1.index] = risk;
      }
    }
  }

  // 3. Thin-Wall Estimation (bounded opposing-normal ray sampling with uniform spatial grid)
  const wallThickness: Array<number | null> = new Array(tris.length).fill(null);
  const thinWallRisks = new Float32Array(tris.length);
  let sampledWallRays = 0;
  let minMeasuredWall: number | null = null;

  const validIndices: number[] = [];
  for (let i = 0; i < tris.length; i++) {
    if (!tris[i].degenerate) validIndices.push(i);
  }

  if (maxWallRays > 0 && validIndices.length > 0) {
    // Select evenly spaced sample indices, prioritized if <= maxWallRays (100% coverage)
    const sampleIndices: number[] = [];
    if (validIndices.length <= maxWallRays) {
      for (const idx of validIndices) sampleIndices.push(idx);
    } else {
      const step = validIndices.length / maxWallRays;
      for (let s = 0; s < maxWallRays; s++) {
        sampleIndices.push(validIndices[Math.min(validIndices.length - 1, Math.floor(s * step))]);
      }
    }

    const useGrid = tris.length > 256;
    const gridN = useGrid ? clamp(Math.round(Math.cbrt(tris.length / 4)), 6, 20) : 1;
    const cellX = sizeX / gridN;
    const cellY = sizeY / gridN;
    const cellZ = sizeZ / gridN;
    const grid = new Map<number, number[]>();
    const largeTris: number[] = [];

    const cellKey = (ix: number, iy: number, iz: number): number => ix + iy * gridN + iz * gridN * gridN;

    if (useGrid) {
      // Triangles spanning more than maxInsertPerTri cells go into largeTris so rays never miss them.
      const maxInsertPerTri = 27;
      for (const tIdx of validIndices) {
        const t = tris[tIdx];
        const tMinX = Math.min(t.va[0], t.vb[0], t.vc[0]);
        const tMaxX = Math.max(t.va[0], t.vb[0], t.vc[0]);
        const tMinY = Math.min(t.va[1], t.vb[1], t.vc[1]);
        const tMaxY = Math.max(t.va[1], t.vb[1], t.vc[1]);
        const ix0 = clamp(Math.floor((tMinX - minX) / cellX), 0, gridN - 1);
        const ix1 = clamp(Math.floor((tMaxX - minX) / cellX), 0, gridN - 1);
        const iy0 = clamp(Math.floor((tMinY - minY) / cellY), 0, gridN - 1);
        const iy1 = clamp(Math.floor((tMaxY - minY) / cellY), 0, gridN - 1);
        const iz0 = clamp(Math.floor((t.minZ - minZ) / cellZ), 0, gridN - 1);
        const iz1 = clamp(Math.floor((t.maxZ - minZ) / cellZ), 0, gridN - 1);

        const spanCells = (ix1 - ix0 + 1) * (iy1 - iy0 + 1) * (iz1 - iz0 + 1);
        if (spanCells > maxInsertPerTri) {
          largeTris.push(tIdx);
          continue;
        }
        for (let iz = iz0; iz <= iz1; iz++) {
          for (let iy = iy0; iy <= iy1; iy++) {
            for (let ix = ix0; ix <= ix1; ix++) {
              const k = cellKey(ix, iy, iz);
              let bucket = grid.get(k);
              if (!bucket) {
                bucket = [];
                grid.set(k, bucket);
              }
              bucket.push(tIdx);
            }
          }
        }
      }
    }

    const castOpposingRay = (src: InternalTri): number | null => {
      const dir: Vec3 = [-src.normal[0], -src.normal[1], -src.normal[2]];
      const eps = Math.max(1e-4, maxSpan * 1e-6);
      const origin: Vec3 = [
        src.centroid[0] + dir[0] * eps,
        src.centroid[1] + dir[1] * eps,
        src.centroid[2] + dir[2] * eps,
      ];

      let bestDist = Infinity;

      if (!useGrid) {
        for (const tIdx of validIndices) {
          if (tIdx === src.index) continue;
          const cand = tris[tIdx];
          // Must face roughly opposite to src normal (true opposing wall)
          const align =
            cand.normal[0] * src.normal[0] + cand.normal[1] * src.normal[1] + cand.normal[2] * src.normal[2];
          if (align > -0.25) continue;
          const dist = rayTriIntersect(origin, dir, cand);
          if (dist !== null && dist < bestDist) bestDist = dist;
        }
      } else {
        // Check large spanning triangles first (bounded to 128 to keep worst-case fast)
        const largeCap = Math.min(largeTris.length, 128);
        for (let li = 0; li < largeCap; li++) {
          const tIdx = largeTris[li];
          if (tIdx === src.index) continue;
          const cand = tris[tIdx];
          const align =
            cand.normal[0] * src.normal[0] + cand.normal[1] * src.normal[1] + cand.normal[2] * src.normal[2];
          if (align > -0.25) continue;
          const dist = rayTriIntersect(origin, dir, cand);
          if (dist !== null && dist < bestDist) bestDist = dist;
        }
        // Bounded 3D grid march along ray
        const stepSize = Math.min(cellX, cellY, cellZ) * 0.75;
        const visited = new Set<number>();
        const maxDist = Math.min(maxSpan * 1.1, minWallMm * 8 + stepSize * 4);
        for (let step = 0; step < maxRayCellSteps; step++) {
          const distAlong = step * stepSize;
          if (distAlong > bestDist + stepSize || distAlong > maxDist) break;
          const px = origin[0] + dir[0] * distAlong;
          const py = origin[1] + dir[1] * distAlong;
          const pz = origin[2] + dir[2] * distAlong;
          const ix = clamp(Math.floor((px - minX) / cellX), 0, gridN - 1);
          const iy = clamp(Math.floor((py - minY) / cellY), 0, gridN - 1);
          const iz = clamp(Math.floor((pz - minZ) / cellZ), 0, gridN - 1);
          const k = cellKey(ix, iy, iz);
          if (visited.has(k)) continue;
          visited.add(k);
          const bucket = grid.get(k);
          if (!bucket) continue;
          for (const tIdx of bucket) {
            if (tIdx === src.index) continue;
            const cand = tris[tIdx];
            const align =
              cand.normal[0] * src.normal[0] + cand.normal[1] * src.normal[1] + cand.normal[2] * src.normal[2];
            if (align > -0.25) continue;
            const dist = rayTriIntersect(origin, dir, cand);
            if (dist !== null && dist < bestDist) bestDist = dist;
          }
        }
      }

      return Number.isFinite(bestDist) ? bestDist + eps : null;
    };

    for (const sIdx of sampleIndices) {
      sampledWallRays++;
      const thickness = castOpposingRay(tris[sIdx]);
      if (thickness !== null) {
        wallThickness[sIdx] = thickness;
        if (minMeasuredWall === null || thickness < minMeasuredWall) {
          minMeasuredWall = thickness;
        }
        if (thickness < minWallMm) {
          thinWallRisks[sIdx] = clamp((minWallMm - thickness) / (minWallMm - criticalWallMm), 0, 1);
        }
      }
    }
  }

  // Assemble per-face results & summary counts
  const faces: DfmHeatmapFace[] = new Array(tris.length);
  let overhangFaces = 0;
  let thinWallFaces = 0;
  let sharpCornerFaces = 0;
  let bedIssueFaces = 0;
  let criticalFaces = 0;
  let warningFaces = 0;
  let cautionFaces = 0;
  let okFaces = 0;
  let weightedRiskSum = 0;
  let totalArea = 0;

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const ohRisk = r4(clamp(overhangRisks[i], 0, 1));
    const twRisk = r4(clamp(thinWallRisks[i], 0, 1));
    const cnRisk = r4(clamp(cornerRisks[i], 0, 1));
    const bdRisk = r4(clamp(bedContactRisks[i], 0, 1));

    const overall = r4(clamp(Math.max(ohRisk, twRisk, cnRisk * 0.85, bdRisk * 0.9), 0, 1));
    const category = classifyRisk(overall);

    if (ohRisk >= 0.15) overhangFaces++;
    if (twRisk >= 0.15) thinWallFaces++;
    if (cnRisk >= 0.15) sharpCornerFaces++;
    if (bdRisk >= 0.15) bedIssueFaces++;

    if (category === 'critical') criticalFaces++;
    else if (category === 'warning') warningFaces++;
    else if (category === 'caution') cautionFaces++;
    else okFaces++;

    weightedRiskSum += overall * t.area;
    totalArea += t.area;

    faces[i] = {
      index: i,
      centroid: [r3(t.centroid[0]), r3(t.centroid[1]), r3(t.centroid[2])],
      normal: [r4(t.normal[0]), r4(t.normal[1]), r4(t.normal[2])],
      areaMm2: r3(t.area),
      overhangAngleDeg: r2(overhangAngles[i]),
      overhangRisk: ohRisk,
      wallThicknessMm: wallThickness[i] !== null ? r3(wallThickness[i]!) : null,
      thinWallRisk: twRisk,
      cornerRisk: cnRisk,
      bedContactRisk: bdRisk,
      overallRisk: overall,
      category,
    };
  }

  const areaWeightedRisk = totalArea > 0 ? weightedRiskSum / totalArea : 0;
  const worstRisk = faces.reduce((m, f) => (f.overallRisk > m ? f.overallRisk : m), 0);
  // Blend area-weighted risk with worst-case risk so tiny severe defects remain visible
  const overallRisk = r4(clamp(areaWeightedRisk * 0.65 + worstRisk * 0.35, 0, 1));
  const overallScore = r2(clamp((1 - overallRisk) * 100, 0, 100));

  // Actionable fixes
  const fixes: DfmHeatmapFix[] = [];
  if (overhangFaces > 0) {
    fixes.push({
      code: 'HEATMAP_OVERHANG',
      severity: maxOverhangAngle >= severeOverhangDeg ? 'error' : 'warning',
      title: 'Reduce steep overhangs',
      message: `${overhangFaces} face(s) exceed ${safeOverhangDeg}° overhang (worst ${r2(maxOverhangAngle)}°). Reorient part, chamfer undersides to 45°, or enable tree supports.`,
      affectedFaces: overhangFaces,
      estimatedImpact: 'Prevents sagging loops and reduces support waste',
    });
  }
  if (thinWallFaces > 0) {
    fixes.push({
      code: 'HEATMAP_THIN_WALL',
      severity: minMeasuredWall !== null && minMeasuredWall <= criticalWallMm ? 'error' : 'warning',
      title: 'Thicken thin walls',
      message: `${thinWallFaces} sampled face(s) measure below ${minWallMm} mm (minimum ${minMeasuredWall !== null ? r2(minMeasuredWall) : '?'} mm). Increase wall thickness to at least ${minWallMm} mm (3–4 perimeters on a 0.4 mm nozzle).`,
      affectedFaces: thinWallFaces,
      estimatedImpact: 'Eliminates under-extrusion gaps and weak snapping features',
    });
  }
  if (sharpCornerFaces > 0) {
    fixes.push({
      code: 'HEATMAP_SHARP_CORNER',
      severity: 'info',
      title: 'Add internal fillets',
      message: `${sharpCornerFaces} face(s) meet at sharp internal corners (< ${sharpCornerAngleDeg}°). Add 1.0–2.0 mm fillets or chamfers to reduce stress concentration.`,
      affectedFaces: sharpCornerFaces,
      estimatedImpact: 'Improves mechanical fatigue life and corner strength',
    });
  }
  if (bedIssueFaces > 0) {
    fixes.push({
      code: 'HEATMAP_BED_CONTACT',
      severity: bedContactArea < 1.0 ? 'error' : 'warning',
      title: 'Improve build-plate contact',
      message: `${bedIssueFaces} face(s) have poor bed adhesion or near-bed gaps (contact area ${r2(bedContactArea)} mm², stability ratio ${r2(stabilityRatio)}). Drop flat base to Z=0 or add a 5 mm brim.`,
      affectedFaces: bedIssueFaces,
      estimatedImpact: 'Prevents warping, corner lift, and detached prints',
    });
  }

  return {
    faces,
    summary: {
      triangleCount: tris.length,
      sampledWallRays,
      bedContactAreaMm2: r2(bedContactArea),
      stabilityRatio: r3(stabilityRatio),
      maxOverhangAngleDeg: r2(maxOverhangAngle),
      minMeasuredWallMm: minMeasuredWall !== null ? r3(minMeasuredWall) : null,
      overhangFaces,
      thinWallFaces,
      sharpCornerFaces,
      bedIssueFaces,
      criticalFaces,
      warningFaces,
      cautionFaces,
      okFaces,
      overallRisk,
      overallScore,
    },
    fixes,
    thresholds,
  };
}
