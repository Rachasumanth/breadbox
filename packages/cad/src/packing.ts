// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Auto Print-Bed Packing, Orientation Advisor & Slicer Estimator.
 *
 * All coordinates and dimensions are in millimeters (mm), Z-up, build plate at Z = 0.
 * Zero external runtime dependencies.
 */
import type { RawTriangleMesh, Vec3 } from './dfm.js';
import { DEFAULT_BUILD_VOLUME_MM, DEFAULT_MAX_OVERHANG_DEG, DEFAULT_BED_CONTACT_TOLERANCE_MM } from './dfm.js';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const safeFinite = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

// ── Printer Bed Presets ──────────────────────────────────────────────────────

export interface PrinterBedPreset {
  id: 'compact-180' | 'standard-220' | 'corexy-256' | 'large-350';
  label: string;
  bedSizeMm: Vec3;
}

export const DEFAULT_PRINTER_BED_MM: Vec3 = [
  DEFAULT_BUILD_VOLUME_MM[0],
  DEFAULT_BUILD_VOLUME_MM[1],
  DEFAULT_BUILD_VOLUME_MM[2],
];

export const PRINTER_BED_PRESETS: Record<PrinterBedPreset['id'], PrinterBedPreset> = {
  'compact-180': {
    id: 'compact-180',
    label: 'Compact 180×180×180 mm',
    bedSizeMm: [180, 180, 180],
  },
  'standard-220': {
    id: 'standard-220',
    label: 'Standard 220×220×250 mm',
    bedSizeMm: [220, 220, 250],
  },
  'corexy-256': {
    id: 'corexy-256',
    label: 'CoreXY 256×256×256 mm',
    bedSizeMm: [256, 256, 256],
  },
  'large-350': {
    id: 'large-350',
    label: 'Large 350×350×350 mm',
    bedSizeMm: [350, 350, 350],
  },
};

export type PrinterBedPresetId = PrinterBedPreset['id'];

// ── 2D MaxRects Bin-Packing ──────────────────────────────────────────────────

export interface PackPartInput {
  id: string;
  name?: string;
  /** Part dimensions [X, Y, Z] in mm. */
  sizeMm: Vec3;
  /** Number of copies to place. Default 1. */
  quantity?: number;
  /** Override global allowRotation for this part. */
  allowRotation?: boolean;
}

export interface PackingOptions {
  /** Printer build volume [X, Y, Z] in mm. Overrides preset if both given. Default [220, 220, 250]. */
  bedSizeMm?: Vec3;
  /** Named bed preset ID. Default 'standard-220'. */
  preset?: PrinterBedPresetId;
  /** Margin from bed edge (mm). Default 5. */
  marginMm?: number;
  /** Additional skirt clearance inset around printable area (mm). Default 4. */
  skirtMm?: number;
  /** Gap between adjacent parts on the same plate (mm). Default 4. */
  spacingMm?: number;
  /** Allow automatic 90° Z-axis rotation to improve packing density. Default true. */
  allowRotation?: boolean;
  /** Packing heuristic. Default 'bssf' (Best Short Side Fit). */
  heuristic?: 'bssf' | 'baf';
  /** Safety cap on number of overflow plates generated. Default 64. */
  maxPlates?: number;
}

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackedPlacement {
  partId: string;
  instanceIndex: number;
  name: string;
  plateIndex: number;
  /** Lower-left corner X coordinate in bed frame [0..bedX] (mm). */
  x: number;
  /** Lower-left corner Y coordinate in bed frame [0..bedY] (mm). */
  y: number;
  /** Placed footprint width along X (mm). */
  widthMm: number;
  /** Placed footprint depth along Y (mm). */
  depthMm: number;
  /** Placed height along Z (mm). */
  heightMm: number;
  /** Center position [cx, cy] in bed frame (mm). */
  centerMm: [number, number];
  /** Whether the part was rotated 90° around Z. */
  rotated: boolean;
}

export interface PackedPlate {
  plateIndex: number;
  placements: PackedPlacement[];
  usedAreaMm2: number;
  usableAreaMm2: number;
  utilizationPct: number;
  maxHeightMm: number;
  freeRects: Rect2D[];
}

export interface RejectedPart {
  partId: string;
  instanceIndex: number;
  name: string;
  sizeMm: Vec3;
  reason: 'exceeds_footprint' | 'exceeds_height' | 'invalid_dimensions' | 'max_plates_exceeded';
  message: string;
}

export interface PackingDiagnostic {
  code: 'PACK_OUT_OF_BED' | 'PACK_HEIGHT_EXCEEDED' | 'PACK_INVALID_PART' | 'PACK_MULTI_PLATE' | 'PACK_MAX_PLATES';
  severity: 'error' | 'warning' | 'info';
  message: string;
  partId?: string;
}

export interface PackingResult {
  ok: boolean;
  bedSizeMm: Vec3;
  usableBounds: { minX: number; minY: number; maxX: number; maxY: number; widthMm: number; depthMm: number };
  marginMm: number;
  skirtMm: number;
  spacingMm: number;
  totalPartsRequested: number;
  totalPartsPlaced: number;
  plateCount: number;
  plates: PackedPlate[];
  rejected: RejectedPart[];
  diagnostics: PackingDiagnostic[];
}

interface MaxRectsBin {
  freeRects: Rect2D[];
  usedArea: number;
  placements: PackedPlacement[];
  maxHeight: number;
}

function rectsIntersect(a: Rect2D, b: Rect2D): boolean {
  return a.x < b.x + b.w - 1e-9 && a.x + a.w > b.x + 1e-9 && a.y < b.y + b.h - 1e-9 && a.y + a.h > b.y + 1e-9;
}

function rectContains(outer: Rect2D, inner: Rect2D): boolean {
  return (
    inner.x >= outer.x - 1e-9 &&
    inner.y >= outer.y - 1e-9 &&
    inner.x + inner.w <= outer.x + outer.w + 1e-9 &&
    inner.y + inner.h <= outer.y + outer.h + 1e-9
  );
}

function splitFreeRect(free: Rect2D, placed: Rect2D): Rect2D[] {
  if (!rectsIntersect(free, placed)) return [free];
  const out: Rect2D[] = [];
  const freeRight = free.x + free.w;
  const freeTop = free.y + free.h;
  const placedRight = placed.x + placed.w;
  const placedTop = placed.y + placed.h;

  // Left slice
  if (placed.x > free.x + 1e-6) {
    out.push({ x: free.x, y: free.y, w: placed.x - free.x, h: free.h });
  }
  // Right slice
  if (placedRight < freeRight - 1e-6) {
    out.push({ x: placedRight, y: free.y, w: freeRight - placedRight, h: free.h });
  }
  // Bottom slice
  if (placed.y > free.y + 1e-6) {
    out.push({ x: free.x, y: free.y, w: free.w, h: placed.y - free.y });
  }
  // Top slice
  if (placedTop < freeTop - 1e-6) {
    out.push({ x: free.x, y: placedTop, w: free.w, h: freeTop - placedTop });
  }
  return out;
}

function pruneFreeRects(rects: Rect2D[]): Rect2D[] {
  const keep = new Uint8Array(rects.length);
  keep.fill(1);
  for (let i = 0; i < rects.length; i++) {
    if (!keep[i]) continue;
    if (rects[i].w <= 1e-6 || rects[i].h <= 1e-6) {
      keep[i] = 0;
      continue;
    }
    for (let j = 0; j < rects.length; j++) {
      if (i === j || !keep[j]) continue;
      if (rectContains(rects[j], rects[i])) {
        keep[i] = 0;
        break;
      }
    }
  }
  const result: Rect2D[] = [];
  for (let i = 0; i < rects.length; i++) {
    if (keep[i]) result.push(rects[i]);
  }
  return result;
}

interface CandidateFit {
  rect: Rect2D;
  rotated: boolean;
  primaryScore: number;
  secondaryScore: number;
}

function findBestFit(
  freeRects: Rect2D[],
  w: number,
  h: number,
  allowRotation: boolean,
  heuristic: 'bssf' | 'baf',
): CandidateFit | null {
  let best: CandidateFit | null = null;

  const tryFit = (free: Rect2D, rw: number, rh: number, rotated: boolean) => {
    if (rw > free.w + 1e-9 || rh > free.h + 1e-9) return;
    const remW = Math.max(0, free.w - rw);
    const remH = Math.max(0, free.h - rh);
    const shortSide = Math.min(remW, remH);
    const longSide = Math.max(remW, remH);
    const areaFit = free.w * free.h - rw * rh;

    const primaryScore = heuristic === 'baf' ? areaFit : shortSide;
    const secondaryScore = heuristic === 'baf' ? shortSide : longSide;

    if (
      !best ||
      primaryScore < best.primaryScore - 1e-9 ||
      (Math.abs(primaryScore - best.primaryScore) <= 1e-9 && secondaryScore < best.secondaryScore - 1e-9) ||
      (Math.abs(primaryScore - best.primaryScore) <= 1e-9 &&
        Math.abs(secondaryScore - best.secondaryScore) <= 1e-9 &&
        (free.y < best.rect.y - 1e-9 || (Math.abs(free.y - best.rect.y) <= 1e-9 && free.x < best.rect.x - 1e-9)))
    ) {
      best = {
        rect: { x: free.x, y: free.y, w: rw, h: rh },
        rotated,
        primaryScore,
        secondaryScore,
      };
    }
  };

  for (const free of freeRects) {
    tryFit(free, w, h, false);
    if (allowRotation && Math.abs(w - h) > 1e-6) {
      tryFit(free, h, w, true);
    }
  }
  return best;
}

function commitPlacement(bin: MaxRectsBin, occupied: Rect2D): void {
  const nextFree: Rect2D[] = [];
  for (const f of bin.freeRects) {
    const pieces = splitFreeRect(f, occupied);
    for (const p of pieces) nextFree.push(p);
  }
  bin.freeRects = pruneFreeRects(nextFree);
}

/**
 * Pack multiple parts onto one or more printer build plates using MaxRects 2D bin-packing.
 *
 * Spacing is applied strictly between adjacent parts without stealing margin at the outer
 * border: internally the usable region is expanded by `spacingMm` on +X and +Y, and each
 * part occupies `(w + spacingMm) × (h + spacingMm)`, so the placed geometry always fits
 * inside `[minX..maxX] × [minY..maxY]` with at least `spacingMm` clearance between every pair.
 */
export function packPartsOnBed(parts: PackPartInput[], options: PackingOptions = {}): PackingResult {
  const presetBed = options.preset ? PRINTER_BED_PRESETS[options.preset]?.bedSizeMm : undefined;
  const rawBed = options.bedSizeMm ?? presetBed ?? DEFAULT_PRINTER_BED_MM;
  const bedSizeMm: Vec3 = [
    Math.max(10, safeFinite(rawBed[0], DEFAULT_PRINTER_BED_MM[0])),
    Math.max(10, safeFinite(rawBed[1], DEFAULT_PRINTER_BED_MM[1])),
    Math.max(10, safeFinite(rawBed[2], DEFAULT_PRINTER_BED_MM[2])),
  ];

  const marginMm = Math.max(0, safeFinite(options.marginMm ?? 5, 5));
  const skirtMm = Math.max(0, safeFinite(options.skirtMm ?? 4, 4));
  const spacingMm = Math.max(0, safeFinite(options.spacingMm ?? 4, 4));
  const globalAllowRotation = options.allowRotation ?? true;
  const heuristic = options.heuristic ?? 'bssf';
  const maxPlates = Math.max(1, Math.floor(safeFinite(options.maxPlates ?? 64, 64)));

  const inset = marginMm + skirtMm;
  const minX = inset;
  const minY = inset;
  const usableW = Math.max(0, bedSizeMm[0] - 2 * inset);
  const usableD = Math.max(0, bedSizeMm[1] - 2 * inset);
  const maxX = minX + usableW;
  const maxY = minY + usableD;
  const usableArea = usableW * usableD;

  interface ExpandedItem {
    partId: string;
    instanceIndex: number;
    name: string;
    w: number;
    d: number;
    h: number;
    allowRotation: boolean;
    area: number;
    maxSide: number;
  }

  const expanded: ExpandedItem[] = [];
  const rejected: RejectedPart[] = [];
  const diagnostics: PackingDiagnostic[] = [];
  let totalRequested = 0;

  for (const part of parts) {
    const qty = Math.max(0, Math.floor(safeFinite(part.quantity ?? 1, 1)));
    const name = part.name ?? part.id;
    const [w, d, h] = part.sizeMm;
    const allowRot = part.allowRotation ?? globalAllowRotation;

    for (let i = 0; i < qty; i++) {
      totalRequested++;
      if (!Number.isFinite(w) || !Number.isFinite(d) || !Number.isFinite(h) || w <= 0 || d <= 0 || h <= 0) {
        const msg = `Part "${name}" has invalid dimensions [${w}, ${d}, ${h}] mm.`;
        rejected.push({
          partId: part.id,
          instanceIndex: i,
          name,
          sizeMm: [safeFinite(w), safeFinite(d), safeFinite(h)],
          reason: 'invalid_dimensions',
          message: msg,
        });
        diagnostics.push({ code: 'PACK_INVALID_PART', severity: 'error', message: msg, partId: part.id });
        continue;
      }

      if (h > bedSizeMm[2] + 1e-6) {
        const msg = `Part "${name}" height (${r2(h)} mm) exceeds bed Z limit (${r2(bedSizeMm[2])} mm).`;
        rejected.push({
          partId: part.id,
          instanceIndex: i,
          name,
          sizeMm: [r2(w), r2(d), r2(h)],
          reason: 'exceeds_height',
          message: msg,
        });
        diagnostics.push({ code: 'PACK_HEIGHT_EXCEEDED', severity: 'error', message: msg, partId: part.id });
        continue;
      }

      const fitsNormal = w <= usableW + 1e-6 && d <= usableD + 1e-6;
      const fitsRotated = allowRot && d <= usableW + 1e-6 && w <= usableD + 1e-6;
      if (!fitsNormal && !fitsRotated) {
        const msg = `Part "${name}" (${r2(w)}×${r2(d)} mm) exceeds usable bed footprint (${r2(usableW)}×${r2(usableD)} mm after ${r2(marginMm)} mm margin + ${r2(skirtMm)} mm skirt).`;
        rejected.push({
          partId: part.id,
          instanceIndex: i,
          name,
          sizeMm: [r2(w), r2(d), r2(h)],
          reason: 'exceeds_footprint',
          message: msg,
        });
        diagnostics.push({ code: 'PACK_OUT_OF_BED', severity: 'error', message: msg, partId: part.id });
        continue;
      }

      expanded.push({
        partId: part.id,
        instanceIndex: i,
        name,
        w,
        d,
        h,
        allowRotation: allowRot,
        area: w * d,
        maxSide: Math.max(w, d),
      });
    }
  }

  // Deterministic decreasing-area, then max-side, then id/instance sort
  expanded.sort((a, b) => {
    if (Math.abs(b.area - a.area) > 1e-6) return b.area - a.area;
    if (Math.abs(b.maxSide - a.maxSide) > 1e-6) return b.maxSide - a.maxSide;
    if (a.partId !== b.partId) return a.partId < b.partId ? -1 : 1;
    return a.instanceIndex - b.instanceIndex;
  });

  const bins: MaxRectsBin[] = [];
  const createBin = (): MaxRectsBin => ({
    // Expand +X and +Y by spacingMm so parts occupy (w+spacing)×(d+spacing) without wasting border space.
    freeRects: [{ x: minX, y: minY, w: usableW + spacingMm, h: usableD + spacingMm }],
    usedArea: 0,
    placements: [],
    maxHeight: 0,
  });

  let placedCount = 0;

  for (const item of expanded) {
    const reqW = item.w + spacingMm;
    const reqD = item.d + spacingMm;

    let bestBinIdx = -1;
    let bestFit: CandidateFit | null = null;

    for (let b = 0; b < bins.length; b++) {
      const fit = findBestFit(bins[b].freeRects, reqW, reqD, item.allowRotation, heuristic);
      if (!fit) continue;
      if (
        !bestFit ||
        fit.primaryScore < bestFit.primaryScore - 1e-9 ||
        (Math.abs(fit.primaryScore - bestFit.primaryScore) <= 1e-9 &&
          fit.secondaryScore < bestFit.secondaryScore - 1e-9)
      ) {
        bestFit = fit;
        bestBinIdx = b;
      }
    }

    if (bestBinIdx === -1 || !bestFit) {
      if (bins.length >= maxPlates) {
        const msg = `Part "${item.name}" could not be packed within maxPlates=${maxPlates}.`;
        rejected.push({
          partId: item.partId,
          instanceIndex: item.instanceIndex,
          name: item.name,
          sizeMm: [r2(item.w), r2(item.d), r2(item.h)],
          reason: 'max_plates_exceeded',
          message: msg,
        });
        diagnostics.push({ code: 'PACK_MAX_PLATES', severity: 'error', message: msg, partId: item.partId });
        continue;
      }
      const newBin = createBin();
      const fit = findBestFit(newBin.freeRects, reqW, reqD, item.allowRotation, heuristic);
      if (!fit) {
        const msg = `Part "${item.name}" failed to fit on an empty plate (${r2(usableW)}×${r2(usableD)} mm).`;
        rejected.push({
          partId: item.partId,
          instanceIndex: item.instanceIndex,
          name: item.name,
          sizeMm: [r2(item.w), r2(item.d), r2(item.h)],
          reason: 'exceeds_footprint',
          message: msg,
        });
        diagnostics.push({ code: 'PACK_OUT_OF_BED', severity: 'error', message: msg, partId: item.partId });
        continue;
      }
      bins.push(newBin);
      bestBinIdx = bins.length - 1;
      bestFit = fit;
    }

    const bin = bins[bestBinIdx];
    const placedW = bestFit.rotated ? item.d : item.w;
    const placedD = bestFit.rotated ? item.w : item.d;

    commitPlacement(bin, bestFit.rect);
    bin.usedArea += placedW * placedD;
    if (item.h > bin.maxHeight) bin.maxHeight = item.h;

    const px = bestFit.rect.x;
    const py = bestFit.rect.y;
    bin.placements.push({
      partId: item.partId,
      instanceIndex: item.instanceIndex,
      name: item.name,
      plateIndex: bestBinIdx,
      x: r3(px),
      y: r3(py),
      widthMm: r3(placedW),
      depthMm: r3(placedD),
      heightMm: r3(item.h),
      centerMm: [r3(px + placedW / 2), r3(py + placedD / 2)],
      rotated: bestFit.rotated,
    });
    placedCount++;
  }

  if (bins.length > 1) {
    diagnostics.push({
      code: 'PACK_MULTI_PLATE',
      severity: 'info',
      message: `Parts overflowed onto ${bins.length} build plates.`,
    });
  }

  const plates: PackedPlate[] = bins.map((bin, idx) => ({
    plateIndex: idx,
    placements: bin.placements,
    usedAreaMm2: r2(bin.usedArea),
    usableAreaMm2: r2(usableArea),
    utilizationPct: usableArea > 0 ? r2(clamp((bin.usedArea / usableArea) * 100, 0, 100)) : 0,
    maxHeightMm: r2(bin.maxHeight),
    freeRects: bin.freeRects
      .map((f) => ({
        x: r2(f.x),
        y: r2(f.y),
        w: r2(Math.min(f.w, Math.max(0, maxX - f.x))),
        h: r2(Math.min(f.h, Math.max(0, maxY - f.y))),
      }))
      .filter((f) => f.w > 0.1 && f.h > 0.1),
  }));

  return {
    ok: rejected.length === 0,
    bedSizeMm: [r2(bedSizeMm[0]), r2(bedSizeMm[1]), r2(bedSizeMm[2])],
    usableBounds: {
      minX: r2(minX),
      minY: r2(minY),
      maxX: r2(maxX),
      maxY: r2(maxY),
      widthMm: r2(usableW),
      depthMm: r2(usableD),
    },
    marginMm: r2(marginMm),
    skirtMm: r2(skirtMm),
    spacingMm: r2(spacingMm),
    totalPartsRequested: totalRequested,
    totalPartsPlaced: placedCount,
    plateCount: plates.length,
    plates,
    rejected,
    diagnostics,
  };
}

// ── Orientation Advisor (6 Axis-Aligned Orientations) ────────────────────────

export type OrientationId = '+Z' | '-Z' | '+X' | '-X' | '+Y' | '-Y';

interface OrientationDef {
  id: OrientationId;
  label: string;
  /** Local axis pointing straight up (+Z) after rotation. */
  upAxis: OrientationId;
  /** Right-handed Euler rotation degrees [rx, ry, rz] representing this orientation. */
  rotationDeg: Vec3;
  /** Right-handed orthonormal 3×3 rotation matrix (det = +1). */
  matrix: [Vec3, Vec3, Vec3];
}

// Each matrix maps a local vector v -> rotated vector v' with det(M) = +1 so outward winding is preserved.
const ORIENTATIONS: OrientationDef[] = [
  {
    id: '+Z',
    label: 'Original (+Z up)',
    upAxis: '+Z',
    rotationDeg: [0, 0, 0],
    matrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  },
  {
    id: '-Z',
    label: 'Flipped (-Z up)',
    upAxis: '-Z',
    rotationDeg: [180, 0, 0],
    matrix: [
      [1, 0, 0],
      [0, -1, 0],
      [0, 0, -1],
    ],
  },
  {
    id: '+X',
    label: '+X face up',
    upAxis: '+X',
    rotationDeg: [0, -90, 0],
    // Local +X -> World +Z, Local +Z -> World -X, Local +Y -> World +Y (det = +1)
    matrix: [
      [0, 0, -1],
      [0, 1, 0],
      [1, 0, 0],
    ],
  },
  {
    id: '-X',
    label: '-X face up',
    upAxis: '-X',
    rotationDeg: [0, 90, 0],
    // Local -X -> World +Z, Local +Z -> World +X, Local +Y -> World +Y (det = +1)
    matrix: [
      [0, 0, 1],
      [0, 1, 0],
      [-1, 0, 0],
    ],
  },
  {
    id: '+Y',
    label: '+Y face up',
    upAxis: '+Y',
    rotationDeg: [90, 0, 0],
    // Local +Y -> World +Z, Local +Z -> World -Y, Local +X -> World +X (det = +1)
    matrix: [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
  },
  {
    id: '-Y',
    label: '-Y face up',
    upAxis: '-Y',
    rotationDeg: [-90, 0, 0],
    // Local -Y -> World +Z, Local +Z -> World +Y, Local +X -> World +X (det = +1)
    matrix: [
      [1, 0, 0],
      [0, 0, 1],
      [0, -1, 0],
    ],
  },
];

export interface OrientationAdvisorOptions {
  /** Overhang angle threshold from vertical in degrees. Default 45. */
  maxOverhangDeg?: number;
  /** Tolerance for build plate contact (mm). Default 0.3. */
  bedContactToleranceMm?: number;
  /** Optional build volume [X, Y, Z] to check fit for each orientation. Default [220, 220, 250]. */
  bedSizeMm?: Vec3;
  /** Support infill density multiplier for estimated support volume. Default 0.2. */
  supportFillFactor?: number;
}

export interface OrientationScore {
  id: OrientationId;
  label: string;
  rotationDeg: Vec3;
  rotationMatrix: [Vec3, Vec3, Vec3];
  footprintMm: [number, number];
  zHeightMm: number;
  fitsBed: boolean;
  contactBedAreaMm2: number;
  contactRatio: number;
  overhangAreaMm2: number;
  overhangAreaPct: number;
  maxOverhangAngleDeg: number;
  estimatedSupportVolumeMm3: number;
  stabilityRatio: number;
  /** Composite score in [0..100], higher is better. */
  score: number;
  breakdown: {
    contactScore: number;
    overhangPenalty: number;
    heightPenalty: number;
    supportPenalty: number;
    bedFitPenalty: number;
  };
}

export interface OrientationAdvisorResult {
  recommended: OrientationScore;
  orientations: OrientationScore[];
  warnings: string[];
}

function mulMatVec(m: [Vec3, Vec3, Vec3], v: number[]): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/**
 * Score all 6 axis-aligned orientations of a triangle mesh for FDM printability.
 * Considers bed contact area, overhang area (>45° default), Z-height, and estimated support volume.
 */
export function advisePartOrientation(
  mesh: RawTriangleMesh,
  options: OrientationAdvisorOptions = {},
): OrientationAdvisorResult {
  const maxOverhangDeg = clamp(safeFinite(options.maxOverhangDeg ?? DEFAULT_MAX_OVERHANG_DEG, DEFAULT_MAX_OVERHANG_DEG), 1, 89);
  const bedTol = Math.max(0.01, safeFinite(options.bedContactToleranceMm ?? DEFAULT_BED_CONTACT_TOLERANCE_MM, DEFAULT_BED_CONTACT_TOLERANCE_MM));
  const bedSizeMm = options.bedSizeMm ?? DEFAULT_PRINTER_BED_MM;
  const supportFillFactor = clamp(safeFinite(options.supportFillFactor ?? 0.2, 0.2), 0.05, 1);
  const warnings: string[] = [];

  if (mesh.verts.length === 0 || mesh.tris.length === 0) {
    const empty: OrientationScore = {
      id: '+Z',
      label: 'Original (+Z up)',
      rotationDeg: [0, 0, 0],
      rotationMatrix: ORIENTATIONS[0].matrix,
      footprintMm: [0, 0],
      zHeightMm: 0,
      fitsBed: true,
      contactBedAreaMm2: 0,
      contactRatio: 0,
      overhangAreaMm2: 0,
      overhangAreaPct: 0,
      maxOverhangAngleDeg: 0,
      estimatedSupportVolumeMm3: 0,
      stabilityRatio: 0,
      score: 0,
      breakdown: { contactScore: 0, overhangPenalty: 0, heightPenalty: 0, supportPenalty: 0, bedFitPenalty: 0 },
    };
    return { recommended: empty, orientations: [empty], warnings: ['Mesh contains no triangles.'] };
  }

  // First pass: evaluate raw metrics for all 6 orientations
  interface RawMetrics {
    def: OrientationDef;
    sizeX: number;
    sizeY: number;
    sizeZ: number;
    fitsBed: boolean;
    surfaceArea: number;
    modelVolume: number;
    contactArea: number;
    overhangArea: number;
    overhangPct: number;
    maxOverhangAngle: number;
    supportVol: number;
    stabilityRatio: number;
  }

  const rawList: RawMetrics[] = [];

  for (const def of ORIENTATIONS) {
    const rVerts: Vec3[] = new Array(mesh.verts.length);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < mesh.verts.length; i++) {
      const rv = mulMatVec(def.matrix, mesh.verts[i]);
      rVerts[i] = rv;
      if (rv[0] < minX) minX = rv[0];
      if (rv[1] < minY) minY = rv[1];
      if (rv[2] < minZ) minZ = rv[2];
      if (rv[0] > maxX) maxX = rv[0];
      if (rv[1] > maxY) maxY = rv[1];
      if (rv[2] > maxZ) maxZ = rv[2];
    }

    const sizeX = Math.max(0, maxX - minX);
    const sizeY = Math.max(0, maxY - minY);
    const sizeZ = Math.max(0, maxZ - minZ);
    const fitsBed =
      sizeZ <= bedSizeMm[2] + 1e-6 &&
      ((sizeX <= bedSizeMm[0] + 1e-6 && sizeY <= bedSizeMm[1] + 1e-6) ||
        (sizeY <= bedSizeMm[0] + 1e-6 && sizeX <= bedSizeMm[1] + 1e-6));

    let totalArea = 0;
    let signedVol = 0;
    let contactArea = 0;
    let overhangArea = 0;
    let maxOverhangAngle = 0;
    let supportColumnVol = 0;

    for (const [a, b, c] of mesh.tris) {
      const va = rVerts[a];
      const vb = rVerts[b];
      const vc = rVerts[c];
      if (!va || !vb || !vc) continue;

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
      if (!Number.isFinite(len) || len < 1e-9) continue;

      const area = len * 0.5;
      totalArea += area;
      const unz = nz / len;

      // Shift Z so build plate sits at 0
      const az = va[2] - minZ;
      const bz = vb[2] - minZ;
      const cz = vc[2] - minZ;
      const triMaxZ = Math.max(az, bz, cz);
      const triCentroidZ = (az + bz + cz) / 3;

      signedVol +=
        (va[0] * (vb[1] * cz - bz * vc[1]) -
          va[1] * (vb[0] * cz - bz * vc[0]) +
          az * (vb[0] * vc[1] - vb[1] * vc[0])) /
        6;

      if (unz < -0.7 && triMaxZ <= bedTol) {
        contactArea += area;
      } else if (unz < -1e-4 && triMaxZ > bedTol) {
        // Angle from vertical: 0° = vertical wall, 90° = completely horizontal downward overhang.
        const overhangAngleDeg = (Math.asin(clamp(-unz, 0, 1)) * 180) / Math.PI;
        if (overhangAngleDeg > maxOverhangAngle) maxOverhangAngle = overhangAngleDeg;
        if (overhangAngleDeg > maxOverhangDeg) {
          overhangArea += area;
          // Downward projected horizontal area * height above build plate * support fill factor
          const projArea = area * Math.abs(unz);
          supportColumnVol += projArea * Math.max(0, triCentroidZ) * supportFillFactor;
        }
      }
    }

    const modelVolume = Math.max(0, Math.abs(signedVol));
    const overhangPct = totalArea > 0 ? (overhangArea / totalArea) * 100 : 0;
    const stabilityRatio = sizeZ > 1e-3 ? Math.sqrt(Math.max(0, contactArea)) / sizeZ : 10;

    rawList.push({
      def,
      sizeX,
      sizeY,
      sizeZ,
      fitsBed,
      surfaceArea: totalArea,
      modelVolume,
      contactArea,
      overhangArea,
      overhangPct,
      maxOverhangAngle,
      supportVol: supportColumnVol,
      stabilityRatio,
    });
  }

  const maxContact = Math.max(1e-6, ...rawList.map((r) => r.contactArea));
  const minHeight = Math.min(...rawList.map((r) => r.sizeZ));
  const maxHeight = Math.max(1e-6, ...rawList.map((r) => r.sizeZ));
  const maxSupport = Math.max(1e-6, ...rawList.map((r) => r.supportVol));
  const heightSpan = Math.max(0, maxHeight - minHeight);

  const scored: OrientationScore[] = rawList.map((r) => {
    const contactRatio = r.contactArea / maxContact;
    const footprintArea = Math.max(1e-6, r.sizeX * r.sizeY);
    const contactToFootprint = clamp(r.contactArea / footprintArea, 0, 1);

    // Base score starts at 50 + up to 35 from bed contact (favoring high contact area & flat base)
    const contactScore = r2(20 * contactRatio + 15 * contactToFootprint);
    // Overhang penalty: up to 35 points based on overhang area percentage
    const overhangPenalty = r2(clamp(r.overhangPct * 1.4, 0, 35));
    // Height penalty: up to 15 points relative to shortest orientation
    const heightNorm = heightSpan > 1e-3 ? (r.sizeZ - minHeight) / heightSpan : 0;
    const heightPenalty = r2(heightNorm * 15);
    // Support volume penalty: up to 15 points relative to worst support volume (only when supports needed)
    const supportPenalty = r.supportVol > 1e-3 ? r2((r.supportVol / maxSupport) * 15) : 0;
    // Bed fit penalty
    const bedFitPenalty = r.fitsBed ? 0 : 25;

    const score = r2(clamp(65 + contactScore - overhangPenalty - heightPenalty - supportPenalty - bedFitPenalty, 0, 100));

    return {
      id: r.def.id,
      label: r.def.label,
      rotationDeg: r.def.rotationDeg,
      rotationMatrix: r.def.matrix,
      footprintMm: [r2(r.sizeX), r2(r.sizeY)],
      zHeightMm: r2(r.sizeZ),
      fitsBed: r.fitsBed,
      contactBedAreaMm2: r2(r.contactArea),
      contactRatio: r4(clamp(contactToFootprint, 0, 1)),
      overhangAreaMm2: r2(r.overhangArea),
      overhangAreaPct: r2(r.overhangPct),
      maxOverhangAngleDeg: r2(r.maxOverhangAngle),
      estimatedSupportVolumeMm3: r2(r.supportVol),
      stabilityRatio: r3(r.stabilityRatio),
      score,
      breakdown: {
        contactScore,
        overhangPenalty,
        heightPenalty,
        supportPenalty,
        bedFitPenalty,
      },
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.overhangAreaMm2 !== b.overhangAreaMm2) return a.overhangAreaMm2 - b.overhangAreaMm2;
    if (b.contactBedAreaMm2 !== a.contactBedAreaMm2) return b.contactBedAreaMm2 - a.contactBedAreaMm2;
    return a.zHeightMm - b.zHeightMm;
  });

  const recommended = scored[0];
  if (!recommended.fitsBed) {
    warnings.push(`No axis-aligned orientation fits within bed [${bedSizeMm.join('×')}] mm.`);
  }
  if (recommended.overhangAreaPct > 5) {
    warnings.push(
      `Best orientation (${recommended.id}) still has ${recommended.overhangAreaPct}% overhang area above ${maxOverhangDeg}°; enable supports.`,
    );
  }
  if (recommended.stabilityRatio < 0.35 && recommended.zHeightMm > 20) {
    warnings.push(`Low bed stability ratio (${recommended.stabilityRatio}) in orientation ${recommended.id}; add a brim.`);
  }

  return {
    recommended,
    orientations: scored,
    warnings,
  };
}

// ── Slicer Estimator ─────────────────────────────────────────────────────────

export type FilamentMaterialId = 'PLA' | 'PETG' | 'ABS' | 'TPU' | 'Nylon';

export interface FilamentMaterialSpec {
  id: FilamentMaterialId;
  label: string;
  /** Density in g/cm³. */
  densityGPerCm3: number;
  /** Default spool price in USD per 1 kg. */
  defaultCostPerKgUsd: number;
  /** Relative print speed multiplier vs PLA (1.0). */
  speedMultiplier: number;
  nozzleTempC: number;
  bedTempC: number;
}

export const FILAMENT_MATERIALS: Record<FilamentMaterialId, FilamentMaterialSpec> = {
  PLA: {
    id: 'PLA',
    label: 'PLA',
    densityGPerCm3: 1.24,
    defaultCostPerKgUsd: 22,
    speedMultiplier: 1.0,
    nozzleTempC: 205,
    bedTempC: 60,
  },
  PETG: {
    id: 'PETG',
    label: 'PETG',
    densityGPerCm3: 1.27,
    defaultCostPerKgUsd: 25,
    speedMultiplier: 0.85,
    nozzleTempC: 240,
    bedTempC: 80,
  },
  ABS: {
    id: 'ABS',
    label: 'ABS',
    densityGPerCm3: 1.04,
    defaultCostPerKgUsd: 24,
    speedMultiplier: 0.82,
    nozzleTempC: 245,
    bedTempC: 100,
  },
  TPU: {
    id: 'TPU',
    label: 'TPU 95A',
    densityGPerCm3: 1.21,
    defaultCostPerKgUsd: 32,
    speedMultiplier: 0.55,
    nozzleTempC: 225,
    bedTempC: 50,
  },
  Nylon: {
    id: 'Nylon',
    label: 'PA6 Nylon',
    densityGPerCm3: 1.14,
    defaultCostPerKgUsd: 48,
    speedMultiplier: 0.7,
    nozzleTempC: 265,
    bedTempC: 90,
  },
};

export interface SlicerGeometryInput {
  /** Raw triangle mesh (preferred for accurate surface/normal breakdown). */
  mesh?: RawTriangleMesh;
  /** Precomputed model volume in mm³ (used if mesh is omitted). */
  volumeMm3?: number;
  /** Precomputed model surface area in mm² (used if mesh is omitted). */
  surfaceAreaMm2?: number;
  /** Precomputed Z height in mm (used if mesh is omitted). */
  heightMm?: number;
  /** Optional support volume in mm³ (e.g. from orientation advisor). */
  supportVolumeMm3?: number;
}

export interface SlicerOptions {
  /** Filament material preset. Default 'PLA'. */
  material?: FilamentMaterialId;
  /** Override spool cost (USD/kg). */
  spoolCostPerKgUsd?: number;
  /** Layer height (mm). Default 0.2. */
  layerHeightMm?: number;
  /** Nozzle diameter (mm). Default 0.4. */
  nozzleDiameterMm?: number;
  /** Extrusion line width (mm). Defaults to nozzleDiameterMm * 1.125. */
  lineWidthMm?: number;
  /** Number of outer wall perimeters. Default 3. */
  wallLoops?: number;
  /** Infill density percentage [0..100]. Default 20. */
  infillPct?: number;
  /** Number of solid top layers. Default 4. */
  topLayers?: number;
  /** Number of solid bottom layers. Default 4. */
  bottomLayers?: number;
  /** Nominal print speed (mm/s). Default 60. */
  printSpeedMmS?: number;
  /** Travel speed (mm/s). Default 150. */
  travelSpeedMmS?: number;
  /** Filament diameter (mm). Default 1.75. */
  filamentDiameterMm?: number;
  /** Number of identical copies on plate. Default 1. */
  quantity?: number;
}

export interface SlicerLayerBreakdown {
  perimeterVolumeMm3: number;
  topBottomVolumeMm3: number;
  infillVolumeMm3: number;
  supportVolumeMm3: number;
  perimeterPct: number;
  topBottomPct: number;
  infillPct: number;
  supportPct: number;
}

export interface SlicerDurationBreakdown {
  warmupSec: number;
  firstLayerSec: number;
  perimeterSec: number;
  topBottomSec: number;
  infillSec: number;
  supportSec: number;
  layerChangeSec: number;
  totalSec: number;
  totalMinutes: number;
  totalHours: number;
}

export interface SlicerEstimate {
  material: FilamentMaterialId;
  densityGPerCm3: number;
  spoolCostPerKgUsd: number;
  quantity: number;
  layerHeightMm: number;
  layerCount: number;
  modelVolumeMm3: number;
  surfaceAreaMm2: number;
  heightMm: number;
  totalFilamentVolumeMm3: number;
  filamentLengthMm: number;
  filamentLengthM: number;
  massG: number;
  costUsd: number;
  breakdown: SlicerLayerBreakdown;
  duration: SlicerDurationBreakdown;
  formattedDuration: string;
  warnings: string[];
}

const MAX_BOUNDED_VOLUME_MM3 = 1e9; // 1 m³ safety cap
const MAX_BOUNDED_DURATION_SEC = 7 * 24 * 3600; // 1 week safety cap

function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function measureMeshForSlicer(mesh: RawTriangleMesh): {
  volumeMm3: number;
  surfaceAreaMm2: number;
  heightMm: number;
  horizontalAreaMm2: number;
  sideAreaMm2: number;
} {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of mesh.verts) {
    if (v[2] < minZ) minZ = v[2];
    if (v[2] > maxZ) maxZ = v[2];
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    return { volumeMm3: 0, surfaceAreaMm2: 0, heightMm: 0, horizontalAreaMm2: 0, sideAreaMm2: 0 };
  }

  let signedVol = 0;
  let surfaceArea = 0;
  let horizontalArea = 0;
  let sideArea = 0;

  for (const [a, b, c] of mesh.tris) {
    const va = mesh.verts[a];
    const vb = mesh.verts[b];
    const vc = mesh.verts[c];
    if (!va || !vb || !vc) continue;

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
    if (!Number.isFinite(len) || len < 1e-9) continue;

    const area = len * 0.5;
    surfaceArea += area;
    const absNz = Math.abs(nz / len);
    // Split horizontal (top/bottom skin) vs vertical/sloped (perimeter walls)
    horizontalArea += area * absNz * absNz;
    sideArea += area * (1 - absNz * absNz);

    signedVol +=
      (va[0] * (vb[1] * vc[2] - vb[2] * vc[1]) -
        va[1] * (vb[0] * vc[2] - vb[2] * vc[0]) +
        va[2] * (vb[0] * vc[1] - vb[1] * vc[0])) /
      6;
  }

  return {
    volumeMm3: Math.min(MAX_BOUNDED_VOLUME_MM3, Math.max(0, Math.abs(safeFinite(signedVol)))),
    surfaceAreaMm2: Math.max(0, safeFinite(surfaceArea)),
    heightMm: Math.max(0, safeFinite(maxZ - minZ)),
    horizontalAreaMm2: Math.max(0, safeFinite(horizontalArea)),
    sideAreaMm2: Math.max(0, safeFinite(sideArea)),
  };
}

/**
 * Estimate filament usage, mass, spool cost, layer breakdown, and print duration
 * from a triangle mesh or precomputed volume/surface-area/height metrics.
 */
export function estimatePrintJob(input: SlicerGeometryInput, options: SlicerOptions = {}): SlicerEstimate {
  const matId: FilamentMaterialId = options.material && FILAMENT_MATERIALS[options.material] ? options.material : 'PLA';
  const mat = FILAMENT_MATERIALS[matId];
  const spoolCostPerKgUsd = Math.max(0, safeFinite(options.spoolCostPerKgUsd ?? mat.defaultCostPerKgUsd, mat.defaultCostPerKgUsd));
  const quantity = Math.max(1, Math.floor(safeFinite(options.quantity ?? 1, 1)));

  const layerHeightMm = clamp(safeFinite(options.layerHeightMm ?? 0.2, 0.2), 0.04, 0.8);
  const nozzleDiameterMm = clamp(safeFinite(options.nozzleDiameterMm ?? 0.4, 0.4), 0.15, 1.2);
  const lineWidthMm = clamp(safeFinite(options.lineWidthMm ?? nozzleDiameterMm * 1.125, nozzleDiameterMm * 1.125), 0.15, 1.6);
  const wallLoops = clamp(Math.floor(safeFinite(options.wallLoops ?? 3, 3)), 1, 20);
  const infillPct = clamp(safeFinite(options.infillPct ?? 20, 20), 0, 100);
  const topLayers = clamp(Math.floor(safeFinite(options.topLayers ?? 4, 4)), 0, 50);
  const bottomLayers = clamp(Math.floor(safeFinite(options.bottomLayers ?? 4, 4)), 0, 50);
  const basePrintSpeed = clamp(safeFinite(options.printSpeedMmS ?? 60, 60), 10, 400);
  const travelSpeed = clamp(safeFinite(options.travelSpeedMmS ?? 150, 150), 20, 600);
  const filamentDiameterMm = clamp(safeFinite(options.filamentDiameterMm ?? 1.75, 1.75), 1.0, 3.2);

  const warnings: string[] = [];

  let singleVol = 0;
  let singleSurface = 0;
  let heightMm = 0;
  let horizontalArea = 0;
  let sideArea = 0;

  if (input.mesh && input.mesh.tris.length > 0 && input.mesh.verts.length > 0) {
    const measured = measureMeshForSlicer(input.mesh);
    singleVol = measured.volumeMm3;
    singleSurface = measured.surfaceAreaMm2;
    heightMm = measured.heightMm;
    horizontalArea = measured.horizontalAreaMm2;
    sideArea = measured.sideAreaMm2;
  } else {
    singleVol = clamp(safeFinite(input.volumeMm3 ?? 0, 0), 0, MAX_BOUNDED_VOLUME_MM3);
    singleSurface = Math.max(0, safeFinite(input.surfaceAreaMm2 ?? 0, 0));
    heightMm = Math.max(0, safeFinite(input.heightMm ?? 0, 0));
    // Reasonable split when normals aren't available: ~45% horizontal top/bottom, ~55% side walls
    horizontalArea = singleSurface * 0.45;
    sideArea = singleSurface * 0.55;
  }

  const singleSupport = clamp(safeFinite(input.supportVolumeMm3 ?? 0, 0), 0, MAX_BOUNDED_VOLUME_MM3);

  const layerCount = heightMm > 0 ? Math.max(1, Math.ceil(heightMm / layerHeightMm)) : 0;

  // Compute physical layer volume targets for a single part
  const wallThicknessMm = wallLoops * lineWidthMm;
  const avgTopBottomThicknessMm = ((topLayers + bottomLayers) * 0.5) * layerHeightMm;

  const rawPerimeterVol = sideArea * wallThicknessMm;
  const rawTopBottomVol = horizontalArea * avgTopBottomThicknessMm;
  const rawShellTotal = rawPerimeterVol + rawTopBottomVol;

  let perimeterVol = rawPerimeterVol;
  let topBottomVol = rawTopBottomVol;

  // Cap shell volume to actual solid volume so thin parts never double-count interior material
  if (singleVol > 0 && rawShellTotal > singleVol) {
    const scale = singleVol / rawShellTotal;
    perimeterVol = rawPerimeterVol * scale;
    topBottomVol = rawTopBottomVol * scale;
  } else if (singleVol === 0) {
    perimeterVol = 0;
    topBottomVol = 0;
  }

  const interiorVol = Math.max(0, singleVol - perimeterVol - topBottomVol);
  const infillVol = interiorVol * (infillPct / 100);

  // Scale by quantity
  const totalModelVol = Math.min(MAX_BOUNDED_VOLUME_MM3, singleVol * quantity);
  const totalPerimeterVol = perimeterVol * quantity;
  const totalTopBottomVol = topBottomVol * quantity;
  const totalInfillVol = infillVol * quantity;
  const totalSupportVol = Math.min(MAX_BOUNDED_VOLUME_MM3, singleSupport * quantity);

  const totalFilamentVol = Math.min(
    MAX_BOUNDED_VOLUME_MM3,
    totalPerimeterVol + totalTopBottomVol + totalInfillVol + totalSupportVol,
  );

  // Filament length = V / (π * r²)
  const filamentCrossSectionMm2 = Math.PI * (filamentDiameterMm * 0.5) ** 2;
  const filamentLengthMm = filamentCrossSectionMm2 > 0 ? totalFilamentVol / filamentCrossSectionMm2 : 0;
  const filamentLengthM = filamentLengthMm / 1000;

  // Mass (g) = V(cm³) * density(g/cm³)
  const massG = (totalFilamentVol / 1000) * mat.densityGPerCm3;
  const costUsd = (massG / 1000) * spoolCostPerKgUsd;

  // Volumetric flow rate limit (standard hotend ~12 mm³/s for PLA)
  const maxVolFlowMm3S = 12 * mat.speedMultiplier;
  const effectiveSpeed = (speedFactor: number): number => {
    const linear = basePrintSpeed * mat.speedMultiplier * speedFactor;
    const flow = linear * lineWidthMm * layerHeightMm;
    return flow > maxVolFlowMm3S ? maxVolFlowMm3S / (lineWidthMm * layerHeightMm) : linear;
  };

  const volPerMmPath = Math.max(1e-4, lineWidthMm * layerHeightMm);
  const perimeterPathMm = totalPerimeterVol / volPerMmPath;
  const topBottomPathMm = totalTopBottomVol / volPerMmPath;
  const infillPathMm = totalInfillVol / volPerMmPath;
  const supportPathMm = totalSupportVol / volPerMmPath;

  const isEmpty = totalFilamentVol <= 1e-6 || layerCount === 0;

  const perimeterSec = isEmpty ? 0 : perimeterPathMm / effectiveSpeed(0.75);
  const topBottomSec = isEmpty ? 0 : topBottomPathMm / effectiveSpeed(0.85);
  const infillSec = isEmpty ? 0 : infillPathMm / effectiveSpeed(1.1);
  const supportSec = isEmpty ? 0 : supportPathMm / effectiveSpeed(0.9);

  // Travel + retraction overhead proportional to extrusion path
  const totalExtrusionPath = perimeterPathMm + topBottomPathMm + infillPathMm + supportPathMm;
  const travelSec = isEmpty ? 0 : (totalExtrusionPath * 0.18) / travelSpeed;

  // First layer runs slower (~50% speed for adhesion)
  const firstLayerSec = isEmpty ? 0 : ((perimeterSec + topBottomSec + infillSec) / layerCount) * 0.8;
  const layerChangeSec = isEmpty ? 0 : layerCount * 1.4;
  const warmupSec = isEmpty ? 0 : mat.bedTempC >= 80 ? 240 : 120;

  const rawTotalSec = warmupSec + firstLayerSec + perimeterSec + topBottomSec + infillSec + supportSec + travelSec + layerChangeSec;
  const totalSec = clamp(safeFinite(rawTotalSec, 0), 0, MAX_BOUNDED_DURATION_SEC);

  if (rawTotalSec > MAX_BOUNDED_DURATION_SEC) {
    warnings.push('Estimated print duration hit safety cap (168h); verify geometry scale.');
  }
  if (layerHeightMm > nozzleDiameterMm * 0.8) {
    warnings.push(`Layer height (${layerHeightMm} mm) exceeds 80% of nozzle diameter (${nozzleDiameterMm} mm).`);
  }
  if (isEmpty) {
    warnings.push('Model has zero printable volume.');
  }

  const pct = (part: number): number => (totalFilamentVol > 0 ? r2((part / totalFilamentVol) * 100) : 0);

  return {
    material: matId,
    densityGPerCm3: mat.densityGPerCm3,
    spoolCostPerKgUsd: r2(spoolCostPerKgUsd),
    quantity,
    layerHeightMm: r3(layerHeightMm),
    layerCount,
    modelVolumeMm3: r2(totalModelVol),
    surfaceAreaMm2: r2(singleSurface * quantity),
    heightMm: r2(heightMm),
    totalFilamentVolumeMm3: r2(totalFilamentVol),
    filamentLengthMm: r2(filamentLengthMm),
    filamentLengthM: r3(filamentLengthM),
    massG: r2(massG),
    costUsd: r2(costUsd),
    breakdown: {
      perimeterVolumeMm3: r2(totalPerimeterVol),
      topBottomVolumeMm3: r2(totalTopBottomVol),
      infillVolumeMm3: r2(totalInfillVol),
      supportVolumeMm3: r2(totalSupportVol),
      perimeterPct: pct(totalPerimeterVol),
      topBottomPct: pct(totalTopBottomVol),
      infillPct: pct(totalInfillVol),
      supportPct: pct(totalSupportVol),
    },
    duration: {
      warmupSec: r2(warmupSec),
      firstLayerSec: r2(firstLayerSec),
      perimeterSec: r2(perimeterSec),
      topBottomSec: r2(topBottomSec),
      infillSec: r2(infillSec),
      supportSec: r2(supportSec),
      layerChangeSec: r2(layerChangeSec),
      totalSec: r2(totalSec),
      totalMinutes: r2(totalSec / 60),
      totalHours: r3(totalSec / 3600),
    },
    formattedDuration: formatDuration(totalSec),
    warnings,
  };
}
