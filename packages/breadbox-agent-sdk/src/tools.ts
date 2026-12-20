// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { runFmeaMatrix, buildFmeaJsonSummary, formatFmeaMarkdown, type FaultId } from '@breadbox/verifiers';
import {
  analyzeStlDfm,
  generateCad,
  MAX_CUSTOM_PRIMITIVE_DIMENSION_MM,
  MAX_CUSTOM_PRIMITIVE_POSITION_MM,
  MAX_CUSTOM_PRIMITIVE_ROTATION_DEG,
  MAX_CUSTOM_PRIMITIVE_SEGMENTS,
  MIN_CUSTOM_PRIMITIVE_DIMENSION_MM,
  type CadDfmReport as CadEngineDfmReport,
  type CadPrimitive,
} from '@breadbox/cad';
import { compileFirmware } from '@breadbox/sim';
import type { AgentTool, ToolContext } from './types.js';
import { computeComponentWorldBounds, eulerDegToQuaternion, extractCadSolids, runVerifiers } from './verifiers.js';
import { diffSnapshots } from './ShadowWorkspace.js';
import { listAllAvailableSkills, loadSkill } from './skills.js';
import { SCREENSHOT_TOOLS } from './screenshotTools.js';
import { fetchPublicHttp, readResponseWithLimit, type ValidatedLookup } from './skillRegistry.js';

const ok = (data?: unknown, summary?: string) => ({ ok: true, data, summary });
const fail = (error: string, errorCode: string) => ({ ok: false, error, errorCode });

function guardMode(ctx: ToolContext, mutates: boolean) {
  if (mutates && ctx.mode === 'guide') return fail('Guide mode is strictly read-only. Switch to Co-Build or Auto-Pilot to make changes.', 'ERR_GUIDE_READONLY');
  return null;
}

function isSafeVfsPath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.length > 512) return false;
  if (/[\0-\x1f\x7f\\]/.test(rawPath) || rawPath.startsWith('/')) return false;
  const segments = rawPath.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '' || seg === '__proto__' || seg === 'prototype' || seg === 'constructor')) return false;
  return true;
}

function guardExternalExecution(ctx: ToolContext) {
  if (process.env.AGENT_ALLOW_EXTERNAL_TOOLS !== 'true') {
    return fail('External host tools are disabled unless AGENT_ALLOW_EXTERNAL_TOOLS=true is explicitly set.', 'ERR_EXTERNAL_DISABLED');
  }
  if (!ctx.user?.verifiedEmail) {
    return fail('Google sign-in is required to execute tools on the host.', 'EMAIL_VERIFIED_REQUIRED');
  }
  return null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round1 = (n: number): number => Math.round(n * 10) / 10;

// ── CAD DFM, solid faces & component-to-CAD collision helpers ────────────────

type Vec3 = [number, number, number];
type MountFace = 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';

interface SolidBoxInfo {
  name: string;
  modelLabel?: string;
  kind: string;
  min: Vec3;
  max: Vec3;
  topZ: number;
  bottomZ: number;
  sizeMm: Vec3;
  isCutout?: boolean;
}

interface CadDfmReport {
  printReady: boolean;
  score: number;
  watertight: boolean;
  shells: number;
  minWallMm: number;
  overhangPct: number;
  bedContactMm2: number;
  buildPlateFit: boolean;
  bboxMm: Vec3;
  errors: string[];
  warnings: string[];
  fixHints: string[];
}

interface CadCollisionEntry {
  solidName: string;
  penetrationMm: number;
  axisPenetrationMm: Vec3;
  fixHint: string;
}

interface CadCheckResult {
  clipsInto: CadCollisionEntry[];
  penetrationMm: number;
  supportedBy: string | null;
  gapMm: number | null;
  nearestSolidFace: {
    solidName: string;
    face: MountFace;
    coordMm: number;
    distanceMm: number;
  } | null;
  fixSuggestion: string | null;
}

const DEFAULT_BUILD_VOLUME_MM: Vec3 = [220, 220, 250];
const MIN_STRUCTURAL_WALL_MM = 1.6;
const OVERLAP_TOLERANCE_MM = 0.5;
const SUPPORT_TOLERANCE_MM = 1.0;

function extractCadSolidBoxes(doc: any, catalog: any, cadSolids?: any[]): SolidBoxInfo[] {
  const compEntries = Object.entries<any>(doc?.components ?? {}).map(([id, c]) => {
    const part = catalog.get(c.partId);
    const b = computeComponentWorldBounds(c, part);
    return { id, name: part?.name ?? c.partId, partId: c.partId, center: b.center, half: b.half, axes: b.axes, min: b.min, max: b.max };
  });
  const models = extractCadSolids({ doc, cadSolids }, compEntries);
  const boxes: SolidBoxInfo[] = [];
  for (const m of models) {
    for (const s of [...m.solids, ...m.cutouts]) {
      const min: Vec3 = [round2(s.min[0]), round2(s.min[1]), round2(s.min[2])];
      const max: Vec3 = [round2(s.max[0]), round2(s.max[1]), round2(s.max[2])];
      boxes.push({
        name: s.name,
        modelLabel: s.modelLabel,
        kind: s.isCutout ? 'cutout' : s.kind,
        min,
        max,
        topZ: round2(s.topZ),
        bottomZ: min[2],
        sizeMm: [round2(max[0] - min[0]), round2(max[1] - min[1]), round2(max[2] - min[2])],
        ...(s.isCutout ? { isCutout: true } : {}),
      });
    }
  }
  return boxes;
}

function buildSolidFacesSummary(boxes: SolidBoxInfo[]) {
  const solids = boxes.filter((b) => !b.isCutout);
  const cutouts = boxes.filter((b) => b.isCutout);
  const deckTopZs = [...new Set(solids.map((s) => round1(s.topZ)))].sort((a, b) => a - b);
  return {
    solids: solids.map((s) => ({
      name: s.name,
      kind: s.kind,
      xRangeMm: [s.min[0], s.max[0]] as [number, number],
      yRangeMm: [s.min[1], s.max[1]] as [number, number],
      zRangeMm: [s.min[2], s.max[2]] as [number, number],
      topZ: s.topZ,
      faces: {
        top: s.max[2],
        bottom: s.min[2],
        left: s.min[0],
        right: s.max[0],
        front: s.min[1],
        back: s.max[1],
      },
    })),
    deckTopZs,
    cutouts: cutouts.map((c) => ({
      name: c.name,
      xRangeMm: [c.min[0], c.max[0]] as [number, number],
      yRangeMm: [c.min[1], c.max[1]] as [number, number],
      zRangeMm: [c.min[2], c.max[2]] as [number, number],
    })),
  };
}

function buildDfmReport(
  rawDfm: any,
  printability: any,
  solidBoxes: SolidBoxInfo[],
  stlDfm?: CadEngineDfmReport | null,
  opts?: { multiPart?: boolean; waiveThinWall?: boolean },
): CadDfmReport {
  const m = stlDfm?.metrics;
  const bbox: Vec3 = m?.bboxMm
    ? [round2(m.bboxMm[0]), round2(m.bboxMm[1]), round2(m.bboxMm[2])]
    : Array.isArray(rawDfm?.bboxMm) && rawDfm.bboxMm.length === 3
      ? [round2(Number(rawDfm.bboxMm[0])), round2(Number(rawDfm.bboxMm[1])), round2(Number(rawDfm.bboxMm[2]))]
      : [0, 0, 0];
  const watertight = Boolean(m?.watertight ?? rawDfm?.watertight ?? printability?.watertight ?? false);
  const shells = Number(m?.shellCount ?? rawDfm?.shells ?? rawDfm?.bodies ?? 1);
  const minWallMm = round2(Number(m?.minWallMm ?? rawDfm?.minWallMm ?? printability?.minWallMm ?? 0));
  const overhangPct = round1(Number(m?.overhangAreaPct ?? rawDfm?.overhangPct ?? rawDfm?.overhangAreaPct ?? 0));
  const flatBase = Boolean(m?.flatBase ?? rawDfm?.flatBase ?? printability?.flatBase ?? true);
  const bedContactMm2 = round1(Number(m?.bedContactAreaMm2 ?? rawDfm?.bedContactMm2 ?? (flatBase ? Math.max(0, bbox[0] * bbox[1] * 0.5) : 0)));
  const buildPlateFit = Boolean(
    m?.fitsBuildVolume ??
      rawDfm?.buildPlateFit ??
      printability?.fitsBed ??
      (bbox[0] <= DEFAULT_BUILD_VOLUME_MM[0] &&
        bbox[1] <= DEFAULT_BUILD_VOLUME_MM[1] &&
        bbox[2] <= DEFAULT_BUILD_VOLUME_MM[2]),
  );

  const errors: string[] = stlDfm
    ? [...stlDfm.errors]
    : Array.isArray(rawDfm?.errors)
      ? [...rawDfm.errors]
      : [];
  const warnings: string[] = stlDfm
    ? [...stlDfm.warnings]
    : Array.isArray(rawDfm?.warnings)
      ? [...rawDfm.warnings]
      : [];
  const fixHints: string[] = Array.isArray(rawDfm?.fixHints) ? [...rawDfm.fixHints] : [];

  if (!watertight && !errors.some((e) => /watertight|manifold/i.test(e))) {
    errors.push('Mesh is not watertight/manifold.');
    fixHints.push('Ensure all boolean primitives overlap cleanly (by >=0.2mm) with valid outward normals.');
  }
  const isMultiPart = Boolean(opts?.multiPart ?? rawDfm?.multiPart);
  const waiveThinWall = Boolean(opts?.waiveThinWall);
  if (shells > 1 && !isMultiPart && !errors.some((e) => /shell|island|disconnected/i.test(e))) {
    errors.push(`Model has ${shells} disconnected floating shells/islands (must be 1 connected printable solid).`);
    fixHints.push('Join all sub-solids with overlapping structural ribs/decks/walls (>=1mm overlap) or split into separate named parts.');
  }
  if (minWallMm > 0 && minWallMm < MIN_STRUCTURAL_WALL_MM && !waiveThinWall && !errors.some((e) => /wall/i.test(e))) {
    errors.push(`Minimum wall thickness ${minWallMm} mm is below ${MIN_STRUCTURAL_WALL_MM} mm FDM minimum.`);
    fixHints.push('Thicken walls, ribs, and plates to >=2.0 mm (absolute minimum 1.6 mm).');
  }
  if (!buildPlateFit && !errors.some((e) => /build.?plate|build.?volume|oversiz/i.test(e))) {
    errors.push(`Model bbox ${bbox.join('×')} mm exceeds 220×220×250 mm build volume.`);
    fixHints.push('Scale down, tighten component layout, or split into interlocking printable sections.');
  }
  if (!flatBase && bedContactMm2 <= 0 && !errors.some((e) => /bed|flat/i.test(e))) {
    warnings.push('No flat build-plate contact detected at minZ (part may detach during printing).');
    fixHints.push('Add a flat base surface at Z=0 or reorient the part for stable bed adhesion.');
  }
  if (overhangPct > 15 && !warnings.some((w) => /overhang/i.test(w))) {
    warnings.push(`Unsupported overhangs >45° cover ${overhangPct}% of surface area (may need supports).`);
    fixHints.push('Add chamfers/gussets <=45°, rotate part orientation, or split tall cantilevered features into printable pieces.');
  }

  // Detect unjoined thin primitive gaps on custom specs even if boolean engine didn't report shells
  if (solidBoxes.length > 0 && shells <= 1 && !waiveThinWall) {
    const solids = solidBoxes.filter((b) => !b.isCutout);
    for (const s of solids) {
      const minDim = Math.min(s.sizeMm[0], s.sizeMm[1], s.sizeMm[2]);
      if (minDim > 0 && minDim < MIN_STRUCTURAL_WALL_MM) {
        if (!warnings.some((w) => w.includes(s.name))) {
          warnings.push(`Solid "${s.name}" has a thin dimension (${minDim} mm < ${MIN_STRUCTURAL_WALL_MM} mm).`);
          fixHints.push(`Increase thinnest dimension of "${s.name}" to >=2.0 mm.`);
        }
      }
    }
  }

  let score = typeof stlDfm?.score === 'number' ? stlDfm.score : typeof rawDfm?.score === 'number' ? rawDfm.score : 100;
  if (typeof stlDfm?.score !== 'number' && typeof rawDfm?.score !== 'number') {
    score -= errors.length * 25;
    score -= warnings.length * 8;
    if (overhangPct > 30) score -= 10;
    score = Math.max(0, Math.min(100, Math.round(score)));
  }

  const printReady = typeof stlDfm?.printReady === 'boolean'
    ? stlDfm.printReady && errors.length === 0
    : typeof rawDfm?.printReady === 'boolean'
      ? rawDfm.printReady && errors.length === 0
      : errors.length === 0;
  return {
    printReady,
    score,
    watertight,
    shells,
    minWallMm,
    overhangPct,
    bedContactMm2,
    buildPlateFit,
    bboxMm: bbox,
    errors,
    warnings,
    fixHints: [...new Set(fixHints)],
  };
}

function aabbContainsBox(outer: { min: Vec3; max: Vec3 }, inner: { min: Vec3; max: Vec3 }, tol = 0.2): boolean {
  return (
    inner.min[0] >= outer.min[0] - tol &&
    inner.max[0] <= outer.max[0] + tol &&
    inner.min[1] >= outer.min[1] - tol &&
    inner.max[1] <= outer.max[1] + tol &&
    inner.min[2] >= outer.min[2] - tol &&
    inner.max[2] <= outer.max[2] + tol
  );
}

function computeCadCheckForComponent(
  compId: string,
  comp: any,
  part: any,
  doc: any,
  catalog: any,
  solidBoxes: SolidBoxInfo[],
): CadCheckResult {
  const bounds = computeComponentWorldBounds(comp, part);
  const solids = solidBoxes.filter((s) => !s.isCutout);
  const cutouts = solidBoxes.filter((s) => s.isCutout);

  const clipsInto: CadCollisionEntry[] = [];
  let maxPen = 0;
  let supportedBy: string | null = null;
  let bestSupportGap: number | null = null;
  let nearestSolidFace: CadCheckResult['nearestSolidFace'] = null;
  let nearestFaceDist = Infinity;

  const compCenter: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];

  for (const s of solids) {
    const ox = Math.min(bounds.max[0], s.max[0]) - Math.max(bounds.min[0], s.min[0]);
    const oy = Math.min(bounds.max[1], s.max[1]) - Math.max(bounds.min[1], s.min[1]);
    const oz = Math.min(bounds.max[2], s.max[2]) - Math.max(bounds.min[2], s.min[2]);

    // Track nearest face distance
    const faceDistances: Array<{ face: MountFace; coord: number; dist: number }> = [
      { face: 'top', coord: s.max[2], dist: Math.abs(bounds.min[2] - s.max[2]) },
      { face: 'bottom', coord: s.min[2], dist: Math.abs(bounds.max[2] - s.min[2]) },
      { face: 'right', coord: s.max[0], dist: Math.abs(bounds.min[0] - s.max[0]) },
      { face: 'left', coord: s.min[0], dist: Math.abs(bounds.max[0] - s.min[0]) },
      { face: 'back', coord: s.max[1], dist: Math.abs(bounds.min[1] - s.max[1]) },
      { face: 'front', coord: s.min[1], dist: Math.abs(bounds.max[1] - s.min[1]) },
    ];
    for (const fd of faceDistances) {
      if (fd.dist < nearestFaceDist) {
        nearestFaceDist = fd.dist;
        nearestSolidFace = { solidName: s.name, face: fd.face, coordMm: round2(fd.coord), distanceMm: round2(fd.dist) };
      }
    }

    // Check resting support on solid top face (when XY overlaps)
    if (ox > 0 && oy > 0) {
      const zGap = bounds.min[2] - s.max[2];
      if (Math.abs(zGap) <= SUPPORT_TOLERANCE_MM) {
        if (bestSupportGap === null || Math.abs(zGap) < Math.abs(bestSupportGap)) {
          supportedBy = s.name;
          bestSupportGap = round2(zGap);
        }
      }
    }

    // Check collision (clipping inside solid beyond tolerance)
    if (ox > OVERLAP_TOLERANCE_MM && oy > OVERLAP_TOLERANCE_MM && oz > OVERLAP_TOLERANCE_MM) {
      // If intersection region is fully inside a cutout opening, skip false positive
      const interBox = {
        min: [Math.max(bounds.min[0], s.min[0]), Math.max(bounds.min[1], s.min[1]), Math.max(bounds.min[2], s.min[2])] as Vec3,
        max: [Math.min(bounds.max[0], s.max[0]), Math.min(bounds.max[1], s.max[1]), Math.min(bounds.max[2], s.max[2])] as Vec3,
      };
      const clearedByCutout = cutouts.some((c) => aabbContainsBox(c, interBox, 0.25));
      if (clearedByCutout) continue;

      const pen = round2(Math.min(ox, oy, oz));
      const solidCenter: Vec3 = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
      const dirs: Array<{ axis: string; pen: number; sign: string }> = [
        { axis: 'X', pen: ox, sign: compCenter[0] >= solidCenter[0] ? '+' : '-' },
        { axis: 'Y', pen: oy, sign: compCenter[1] >= solidCenter[1] ? '+' : '-' },
        { axis: 'Z', pen: oz, sign: compCenter[2] >= solidCenter[2] ? '+' : '-' },
      ].sort((a, b) => a.pen - b.pen);
      const best = dirs[0];
      const fixHint = `Move ${best.sign}${best.axis} by ${round2(best.pen + 0.5)} mm to clear "${s.name}" (or use attach_component_to_cad with mountFace + clearanceMm).`;
      clipsInto.push({
        solidName: s.name,
        penetrationMm: pen,
        axisPenetrationMm: [round2(ox), round2(oy), round2(oz)],
        fixHint,
      });
      if (pen > maxPen) maxPen = pen;
    }
  }

  // Fallback support checks: another component's top face, or build plate Z=0
  if (!supportedBy) {
    for (const [otherId, other] of Object.entries<any>(doc.components ?? {})) {
      if (otherId === compId) continue;
      const op = catalog.get(other.partId);
      const ob = computeComponentWorldBounds(other, op);
      const ox = Math.min(bounds.max[0], ob.max[0]) - Math.max(bounds.min[0], ob.min[0]);
      const oy = Math.min(bounds.max[1], ob.max[1]) - Math.max(bounds.min[1], ob.min[1]);
      if (ox > 0 && oy > 0) {
        const zGap = bounds.min[2] - ob.max[2];
        if (Math.abs(zGap) <= SUPPORT_TOLERANCE_MM) {
          supportedBy = otherId;
          bestSupportGap = round2(zGap);
          break;
        }
      }
    }
  }
  if (!supportedBy && Math.abs(bounds.min[2]) <= SUPPORT_TOLERANCE_MM) {
    supportedBy = 'build_plate';
    bestSupportGap = round2(bounds.min[2]);
  }
  if (!supportedBy && solids.length > 0 && bestSupportGap === null) {
    const belowSolids = solids.filter((s) => s.max[2] <= bounds.min[2]);
    if (belowSolids.length > 0) {
      const closest = belowSolids.sort((a, b) => b.max[2] - a.max[2])[0];
      bestSupportGap = round2(bounds.min[2] - closest.max[2]);
    } else {
      bestSupportGap = round2(bounds.min[2]);
    }
  }

  const fixSuggestion =
    clipsInto.length > 0
      ? clipsInto[0].fixHint
      : !supportedBy && bestSupportGap !== null && bestSupportGap > SUPPORT_TOLERANCE_MM
        ? `Component floats ${bestSupportGap} mm above nearest support; lower Z by ${bestSupportGap} mm or use mountFace="top".`
        : null;

  return {
    clipsInto,
    penetrationMm: round2(maxPen),
    supportedBy,
    gapMm: bestSupportGap,
    nearestSolidFace,
    fixSuggestion,
  };
}

function computeAllCadCollisions(doc: any, catalog: any, solidBoxes: SolidBoxInfo[]) {
  const collisions: Array<{
    componentId: string;
    partName: string;
    solidName: string;
    penetrationMm: number;
    axisPenetrationMm: Vec3;
    fixHint: string;
  }> = [];
  for (const [id, comp] of Object.entries<any>(doc.components ?? {})) {
    const part = catalog.get(comp.partId);
    const check = computeCadCheckForComponent(id, comp, part, doc, catalog, solidBoxes);
    for (const c of check.clipsInto) {
      collisions.push({
        componentId: id,
        partName: part?.name ?? comp.partId,
        solidName: c.solidName,
        penetrationMm: c.penetrationMm,
        axisPenetrationMm: c.axisPenetrationMm,
        fixHint: c.fixHint,
      });
    }
  }
  return collisions;
}

function computeMountFacePosition(
  solid: SolidBoxInfo,
  currentPos: Vec3,
  bounds: { min: Vec3; max: Vec3 },
  mountFace: MountFace,
  clearanceMm: number,
): Vec3 {
  const next: Vec3 = [...currentPos];
  const minOff: Vec3 = [
    bounds.min[0] - currentPos[0],
    bounds.min[1] - currentPos[1],
    bounds.min[2] - currentPos[2],
  ];
  const maxOff: Vec3 = [
    bounds.max[0] - currentPos[0],
    bounds.max[1] - currentPos[1],
    bounds.max[2] - currentPos[2],
  ];
  switch (mountFace) {
    case 'top':
      next[2] = round2(solid.max[2] + clearanceMm - minOff[2]);
      break;
    case 'bottom':
      next[2] = round2(solid.min[2] - clearanceMm - maxOff[2]);
      break;
    case 'right':
      next[0] = round2(solid.max[0] + clearanceMm - minOff[0]);
      break;
    case 'left':
      next[0] = round2(solid.min[0] - clearanceMm - maxOff[0]);
      break;
    case 'back':
      next[1] = round2(solid.max[1] + clearanceMm - minOff[1]);
      break;
    case 'front':
      next[1] = round2(solid.min[1] - clearanceMm - maxOff[1]);
      break;
  }
  return next;
}

function computeAutoResolvePosition(
  currentPos: Vec3,
  bounds: { min: Vec3; max: Vec3 },
  clips: CadCollisionEntry[],
  solidBoxes: SolidBoxInfo[],
): Vec3 {
  if (clips.length === 0) return [...currentPos];
  const solids = solidBoxes.filter((b) => !b.isCutout);
  const cutouts = solidBoxes.filter((b) => b.isCutout);
  const minOff: Vec3 = [bounds.min[0] - currentPos[0], bounds.min[1] - currentPos[1], bounds.min[2] - currentPos[2]];
  const maxOff: Vec3 = [bounds.max[0] - currentPos[0], bounds.max[1] - currentPos[1], bounds.max[2] - currentPos[2]];
  const next: Vec3 = [...currentPos];
  const maxIterations = Math.max(4, Math.min(12, solids.length + 2));

  for (let iter = 0; iter < maxIterations; iter++) {
    const curMin: Vec3 = [next[0] + minOff[0], next[1] + minOff[1], next[2] + minOff[2]];
    const curMax: Vec3 = [next[0] + maxOff[0], next[1] + maxOff[1], next[2] + maxOff[2]];
    let activeHit: { s: SolidBoxInfo; ox: number; oy: number; oz: number } | null = null;
    let bestPen = Infinity;

    for (const s of solids) {
      const ox = Math.min(curMax[0], s.max[0]) - Math.max(curMin[0], s.min[0]);
      const oy = Math.min(curMax[1], s.max[1]) - Math.max(curMin[1], s.min[1]);
      const oz = Math.min(curMax[2], s.max[2]) - Math.max(curMin[2], s.min[2]);
      if (ox <= OVERLAP_TOLERANCE_MM || oy <= OVERLAP_TOLERANCE_MM || oz <= OVERLAP_TOLERANCE_MM) continue;
      const interBox = {
        min: [Math.max(curMin[0], s.min[0]), Math.max(curMin[1], s.min[1]), Math.max(curMin[2], s.min[2])] as Vec3,
        max: [Math.min(curMax[0], s.max[0]), Math.min(curMax[1], s.max[1]), Math.min(curMax[2], s.max[2])] as Vec3,
      };
      if (cutouts.some((c) => aabbContainsBox(c, interBox, 0.25))) continue;
      const pen = Math.min(ox, oy, oz);
      if (pen < bestPen) {
        bestPen = pen;
        activeHit = { s, ox, oy, oz };
      }
    }

    if (!activeHit) break;

    const compCenter: Vec3 = [(curMin[0] + curMax[0]) / 2, (curMin[1] + curMax[1]) / 2, (curMin[2] + curMax[2]) / 2];
    const s = activeHit.s;
    const solidCenter: Vec3 = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
    const axes: Array<{ idx: 0 | 1 | 2; pen: number }> = [
      { idx: 0 as const, pen: activeHit.ox },
      { idx: 1 as const, pen: activeHit.oy },
      { idx: 2 as const, pen: activeHit.oz },
    ].sort((a, b) => a.pen - b.pen);

    // Try candidate push directions along axes sorted by smallest penetration, picking the first
    // move that avoids creating a collision with a neighboring solid (falling back to smallest pen).
    let moved = false;
    for (const ax of axes) {
      const sign = compCenter[ax.idx] >= solidCenter[ax.idx] ? 1 : -1;
      for (const dir of [sign, -sign]) {
        const cand: Vec3 = [...next];
        const dist = dir === sign ? ax.pen + 0.5 : (curMax[ax.idx] - curMin[ax.idx]) + (s.max[ax.idx] - s.min[ax.idx]) - ax.pen + 0.5;
        cand[ax.idx] = round2(next[ax.idx] + dir * dist);
        const cMin: Vec3 = [cand[0] + minOff[0], cand[1] + minOff[1], cand[2] + minOff[2]];
        const cMax: Vec3 = [cand[0] + maxOff[0], cand[1] + maxOff[1], cand[2] + maxOff[2]];
        const causesClip = solids.some((other) => {
          const x = Math.min(cMax[0], other.max[0]) - Math.max(cMin[0], other.min[0]);
          const y = Math.min(cMax[1], other.max[1]) - Math.max(cMin[1], other.min[1]);
          const z = Math.min(cMax[2], other.max[2]) - Math.max(cMin[2], other.min[2]);
          if (x <= OVERLAP_TOLERANCE_MM || y <= OVERLAP_TOLERANCE_MM || z <= OVERLAP_TOLERANCE_MM) return false;
          const ib = {
            min: [Math.max(cMin[0], other.min[0]), Math.max(cMin[1], other.min[1]), Math.max(cMin[2], other.min[2])] as Vec3,
            max: [Math.min(cMax[0], other.max[0]), Math.min(cMax[1], other.max[1]), Math.min(cMax[2], other.max[2])] as Vec3,
          };
          return !cutouts.some((c) => aabbContainsBox(c, ib, 0.25));
        });
        if (!causesClip) {
          next[ax.idx] = cand[ax.idx];
          moved = true;
          break;
        }
      }
      if (moved) break;
    }
    if (!moved) {
      const best = axes[0];
      const sign = compCenter[best.idx] >= solidCenter[best.idx] ? 1 : -1;
      next[best.idx] = round2(next[best.idx] + sign * (best.pen + 0.5));
    }
  }
  return next;
}

function applyToolRegistry(name: string, ctx: ToolContext, args: any) {
  const tool = TOOL_MAP[name];
  if (!tool) return fail(`Unknown tool ${name}`, 'ERR_UNKNOWN_TOOL');
  return Promise.resolve(tool.handler({ doc: ctx.shadow.doc, catalog: ctx.catalog }, args)).then((r) => ({
    ok: r.ok,
    data: r.data,
    error: r.error,
    errorCode: r.ok ? undefined : 'ERR_TOOL_FAILED',
    summary: r.ok ? `${name} ok` : r.error,
  }));
}

function genPinsHeaderFor(doc: any, catalog: any, boardId: string): string {
  const boardComp = doc.components[boardId];
  const boardPart = boardComp ? catalog.get(boardComp.partId) : undefined;
  const boardPinIds = new Set<string>(boardPart?.electrical.pins.map((p: any) => p.id) ?? []);
  const lines = ['// Auto-generated from the WIRE netlist by Breadbox Agent SDK', '#pragma once', '', '#ifndef PIN_LED_BUILTIN', '#define PIN_LED_BUILTIN LED_BUILTIN', '#endif', ''];
  const defines: string[] = [];
  const usedNames = new Set<string>();
  const sanitize = (s: string) => s.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
  for (const net of Object.values<any>(doc.nets)) {
    const bc = net.connections.find((c: any) => c.componentId === boardId && boardPinIds.has(c.pinId));
    if (!bc) continue;
    const m = bc.pinId.match(/^D(\d+)$/) ?? bc.pinId.match(/^GPIO(\d+)$/) ?? bc.pinId.match(/^GP(\d+)$/);
    if (!m) continue;
    for (const c of net.connections) {
      if (c.componentId === boardId) continue;
      const part = catalog.get(doc.components[c.componentId]?.partId);
      if (!part) continue;
      const short = part.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/_(MODULE|SENSOR|SERVO|DRIVER)$/, '').slice(0, 18);
      const pin = sanitize(c.pinId);
      let name = `PIN_${short}_${pin}`;
      if (usedNames.has(name)) {
        const suffix = sanitize(String(c.componentId));
        name = `PIN_${short}_${pin}_${suffix}`;
        let n = 2;
        while (usedNames.has(name)) name = `PIN_${short}_${pin}_${suffix}_${n++}`;
      }
      usedNames.add(name);
      defines.push(`#define ${name} ${m[1]}  // ${c.componentId}.${c.pinId} → ${bc.pinId} (${net.id})`);
    }
  }
  defines.sort();
  lines.push(...(defines.length ? defines : ['// No wired signal pins yet']), '');
  return lines.join('\n');
}

// ── Web research helpers (real internet lookup for component limitations/ideas) ──

// Wikimedia & many doc sites require a descriptive bot UA; search engines require a browser UA.
const RESEARCH_UA = 'Mozilla/5.0 (compatible; BreadboxAgent/1.0; +https://breadbox.local)';
const SEARCH_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => named[String(n).toLowerCase()] ?? m);
}

function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style|noscript|svg|template|nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Fetch a public http(s) URL as text with SSRF + size + timeout guards. */
export async function safeFetchText(rawUrl: string, timeoutMs = 12_000, fetchImpl: typeof fetch = fetch, userAgent = RESEARCH_UA, lookupImpl?: ValidatedLookup): Promise<{ ok: true; url: string; contentType: string; text: string } | { ok: false; error: string }> {
  let hostname = '';
  try {
    hostname = new URL(rawUrl).hostname;
  } catch {
    return { ok: false, error: `Invalid URL "${rawUrl}".` };
  }
  try {
    const { response: res, url } = await fetchPublicHttp(rawUrl, {
      timeoutMs,
      fetchImpl,
      lookupImpl,
      headers: { 'User-Agent': userAgent, Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5' },
    });
    if (!res.ok) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      return { ok: false, error: `HTTP ${res.status} ${res.statusText} for ${hostname}` };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (/application\/pdf|image\/|audio\/|video\/|octet-stream/i.test(contentType)) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      return { ok: false, error: `URL returned ${contentType || 'binary content'}; only HTML/JSON/text pages can be read. Use the search snippets for PDFs.` };
    }
    const text = await readResponseWithLimit(res, 600_000, url, 'Response');
    return { ok: true, url, contentType, text };
  } catch (e: any) {
    return { ok: false, error: `Fetch failed: ${e?.name === 'TimeoutError' ? 'timeout' : e?.message ?? String(e)}` };
  }
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** Parse DuckDuckGo HTML/Lite result markup (result__a / result-link + snippets). */
export function parseDuckDuckGoHtml(html: string, maxResults: number): WebSearchResult[] {
  const out: WebSearchResult[] = [];
  const snippets = [...html.matchAll(/class="[^"]*(?:result__snippet|result-snippet)[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/gi)].map((m) => htmlToText(m[1]));
  const linkRe = /<a[^>]*class="[^"]*(?:result__a|result-link)[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const linkRe2 = /<a[^>]*href="([^"]+)"[^>]*class="[^"]*(?:result__a|result-link)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  let i = 0;
  const push = (match: RegExpExecArray) => {
    let href = decodeHtmlEntities(match[1]);
    if (href.startsWith('//')) href = `https:${href}`;
    try {
      const u = new URL(href);
      const target = u.searchParams.get('uddg');
      if (target) href = decodeURIComponent(target);
    } catch {
      /* keep href */
    }
    const title = htmlToText(match[2]);
    if (!title || !href.startsWith('http')) return;
    out.push({ title, url: href, snippet: (snippets[i] ?? '').slice(0, 320) });
  };
  while ((m = linkRe.exec(html)) && out.length < maxResults) {
    push(m);
    i++;
  }
  if (out.length === 0) {
    i = 0;
    while ((m = linkRe2.exec(html)) && out.length < maxResults) {
      push(m);
      i++;
    }
  }
  return out;
}

/** Parse Bing's RSS search output (`/search?q=...&format=rss`). */
export function parseBingRss(xml: string, maxResults: number): WebSearchResult[] {
  const out: WebSearchResult[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const item = m[1];
    const title = decodeHtmlEntities(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
    const url = decodeHtmlEntities(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '').trim();
    const snippet = decodeHtmlEntities(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '').replace(/<[^>]+>/g, ' ').trim();
    if (title && url.startsWith('http')) out.push({ title, url, snippet: snippet.slice(0, 320) });
    if (out.length >= maxResults) break;
  }
  return out;
}

/** Wikipedia opensearch API: [query, titles, descriptions, urls]. */
export function parseWikipediaOpenSearch(json: any, maxResults: number): WebSearchResult[] {
  if (!Array.isArray(json) || !Array.isArray(json[1])) return [];
  const titles: string[] = json[1] ?? [];
  const descriptions: string[] = json[2] ?? [];
  const urls: string[] = json[3] ?? [];
  return titles.slice(0, maxResults).map((title, i) => ({ title, url: urls[i] ?? '', snippet: (descriptions[i] ?? '').slice(0, 320) })).filter((r) => r.url.startsWith('http'));
}

/** DuckDuckGo Instant Answer API (abstract + related topics) — last-resort general results. */
export function parseDuckDuckGoInstant(json: any, maxResults: number): WebSearchResult[] {
  const out: WebSearchResult[] = [];
  const push = (title: string, url: string, snippet: string) => {
    if (title && url && url.startsWith('http') && out.length < maxResults) out.push({ title: title.slice(0, 180), url, snippet: snippet.slice(0, 320) });
  };
  if (json?.AbstractText && json?.AbstractURL) push(json.Heading || json.AbstractSource || 'Summary', json.AbstractURL, json.AbstractText);
  for (const t of json?.Results ?? []) push(t.Text ?? '', t.FirstURL ?? '', t.Text ?? '');
  const walk = (topics: any[]) => {
    for (const t of topics ?? []) {
      if (Array.isArray(t?.Topics)) walk(t.Topics);
      else push(t?.Text ?? '', t?.FirstURL ?? '', t?.Text ?? '');
    }
  };
  walk(json?.RelatedTopics ?? []);
  return out;
}

const SEARCH_STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'for', 'with', 'how', 'what', 'which', 'use', 'using', 'to', 'of', 'in', 'on', 'is', 'are', 'project', 'datasheet']);

/**
 * Relevance sanity filter: if NONE of the significant query tokens appear anywhere in a
 * provider's results, the response is suspect (anti-bot decoy / unrelated cached page) and
 * the provider is skipped instead of feeding the model garbage.
 */
export function filterRelevantResults(query: string, results: WebSearchResult[]): WebSearchResult[] {
  if (results.length === 0) return results;
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !SEARCH_STOPWORDS.has(t));
  if (tokens.length === 0) return results;
  const hits = results.filter((r) => {
    const hay = `${r.title} ${r.snippet} ${r.url}`.toLowerCase();
    return tokens.some((t) => hay.includes(t));
  });
  return hits.length > 0 ? results : [];
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, fetchImpl: typeof fetch, timeoutMs = 12_000): Promise<any> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Multi-provider web search. Order: API-key providers (Tavily / Brave / Serper — reliable),
 * then DuckDuckGo HTML + Lite, Bing RSS, Wikipedia opensearch, DuckDuckGo Instant Answers.
 * Every provider is guarded: failures/irrelevant responses fall through to the next one.
 */
export async function webSearch(
  query: string,
  maxResults: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ results: WebSearchResult[]; source?: string; attempts: string[] }> {
  const attempts: string[] = [];
  const providers: Array<{ name: string; available: boolean; run: () => Promise<WebSearchResult[]> }> = [
    {
      name: 'tavily',
      available: !!process.env.TAVILY_API_KEY,
      run: async () => {
        const json = await postJson('https://api.tavily.com/search', { api_key: process.env.TAVILY_API_KEY, query, max_results: maxResults, search_depth: 'basic' }, {}, fetchImpl);
        return (json?.results ?? []).map((r: any) => ({ title: String(r?.title ?? ''), url: String(r?.url ?? ''), snippet: String(r?.content ?? '').slice(0, 320) }));
      },
    },
    {
      name: 'brave',
      available: !!process.env.BRAVE_API_KEY,
      run: async () => {
        const res = await fetchImpl(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`, {
          headers: { 'X-Subscription-Token': process.env.BRAVE_API_KEY!, Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        return (json?.web?.results ?? []).map((r: any) => ({ title: String(r?.title ?? ''), url: String(r?.url ?? ''), snippet: String(r?.description ?? '').slice(0, 320) }));
      },
    },
    {
      name: 'serper',
      available: !!process.env.SERPER_API_KEY,
      run: async () => {
        const json = await postJson('https://google.serper.dev/search', { q: query, num: maxResults }, { 'X-API-KEY': process.env.SERPER_API_KEY! }, fetchImpl);
        return (json?.organic ?? []).map((r: any) => ({ title: String(r?.title ?? ''), url: String(r?.link ?? ''), snippet: String(r?.snippet ?? '').slice(0, 320) }));
      },
    },
    {
      name: 'duckduckgo',
      available: true,
      run: async () => {
        const res = await safeFetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, 12_000, fetchImpl, SEARCH_UA);
        if (!res.ok) throw new Error(res.error);
        return parseDuckDuckGoHtml(res.text, maxResults);
      },
    },
    {
      name: 'duckduckgo-lite',
      available: true,
      run: async () => {
        const res = await safeFetchText(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, 12_000, fetchImpl, SEARCH_UA);
        if (!res.ok) throw new Error(res.error);
        return parseDuckDuckGoHtml(res.text, maxResults);
      },
    },
    {
      name: 'bing-rss',
      available: true,
      run: async () => {
        const res = await safeFetchText(`https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`, 12_000, fetchImpl, SEARCH_UA);
        if (!res.ok) throw new Error(res.error);
        return parseBingRss(res.text, maxResults);
      },
    },
    {
      name: 'wikipedia',
      available: true,
      run: async () => {
        const res = await safeFetchText(`https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=${maxResults}&format=json`, 12_000, fetchImpl, SEARCH_UA);
        if (!res.ok) throw new Error(res.error);
        return parseWikipediaOpenSearch(JSON.parse(res.text), maxResults);
      },
    },
    {
      name: 'duckduckgo-instant',
      available: true,
      run: async () => {
        const res = await safeFetchText(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`, 12_000, fetchImpl, SEARCH_UA);
        if (!res.ok) throw new Error(res.error);
        return parseDuckDuckGoInstant(JSON.parse(res.text), maxResults);
      },
    },
  ];
  for (const p of providers) {
    if (!p.available) continue;
    try {
      const raw = await p.run();
      const clean = raw.filter((r) => r.title && r.url.startsWith('http'));
      const results = filterRelevantResults(query, clean).slice(0, maxResults);
      if (results.length > 0) return { results, source: p.name, attempts };
      attempts.push(`${p.name}: no relevant results`);
    } catch (e: any) {
      attempts.push(`${p.name}: ${e?.message ?? String(e)}`.slice(0, 160));
    }
  }
  return { results: [], attempts };
}

const VFS_GREP_WORKER_SOURCE = String.raw`
  const { parentPort, workerData } = require('node:worker_threads');
  try {
    const re = new RegExp(workerData.pattern, 'i');
    const matches = [];
    outer: for (const [path, content] of workerData.files) {
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          matches.push({ path, line: i + 1, text: lines[i].trim().slice(0, 160) });
          if (matches.length >= 60) break outer;
        }
      }
    }
    parentPort.postMessage({ ok: true, matches });
  } catch (error) {
    parentPort.postMessage({ ok: false, error: String(error && error.message ? error.message : error) });
  }
`;

function grepVfsWithWorker(pattern: string, files: Array<[string, string]>): Promise<{ ok: true; matches: Array<{ path: string; line: number; text: string }> } | { ok: false; error: string; errorCode: string }> {
  return new Promise((resolvePromise) => {
    const worker = new Worker(VFS_GREP_WORKER_SOURCE, { eval: true, workerData: { pattern, files } });
    let settled = false;
    const finish = (result: { ok: true; matches: Array<{ path: string; line: number; text: string }> } | { ok: false; error: string; errorCode: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Regular expression search exceeded its execution deadline.', errorCode: 'ERR_REGEX_TIMEOUT' });
    }, 250);
    worker.once('message', (message: any) => {
      if (message?.ok) finish({ ok: true, matches: message.matches });
      else finish({ ok: false, error: 'Invalid regular expression.', errorCode: 'ERR_INVALID_ARGS' });
    });
    worker.once('error', () => finish({ ok: false, error: 'Could not execute VFS search.', errorCode: 'ERR_GREP_FAILED' }));
    worker.once('exit', (code) => {
      if (code !== 0 && !settled) finish({ ok: false, error: 'VFS search worker exited unexpectedly.', errorCode: 'ERR_GREP_FAILED' });
    });
  });
}

export const AGENT_TOOLS: AgentTool[] = [
  {
    name: 'get_project_summary',
    description: 'Read a compact project manifest: placed components with mm pose, canonical netlist, VFS file tree, active faults, and current selection.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => {
      const doc = ctx.shadow.doc;
      const r1 = (n: number) => Math.round(n * 10) / 10;
      const cadPlan = ((doc as any).build?.cad ?? []) as Array<{ kind?: string; options?: Record<string, any> }>;
      return ok({
        projectId: doc.id,
        name: doc.meta.name,
        components: Object.entries(doc.components).map(([id, c]) => {
          const part = ctx.catalog.get(c.partId);
          const b = computeComponentWorldBounds(c as any, part);
          return {
            id,
            partId: c.partId,
            label: c.label,
            position: c.transform.position.map(r1),
            rotationDeg: b.rotDeg,
            bounds: { min: b.min.map(r1), max: b.max.map(r1) },
            bboxMm: part?.mechanical.bbox ?? [40, 30, 12],
          };
        }),
        cad: cadPlan.map((item) => ({
          kind: item.kind ?? 'plate',
          ...(item.kind === 'custom' ? { name: item.options?.name ?? item.options?.custom?.name ?? 'custom' } : {}),
          ...(item.options?.thicknessMm !== undefined ? { thicknessMm: item.options.thicknessMm } : {}),
        })),
        nets: Object.values(doc.nets).map((n: any) => ({ id: n.id, kind: n.kind, pins: n.connections.map((c: any) => `${c.componentId}.${c.pinId}`) })),
        files: Object.keys(doc.firmware.files ?? {}).map((p) => ({ path: p, bytes: doc.firmware.files[p].length })),
        activeBoard: (doc.firmware as any).activeBoardId ?? doc.firmware.board,
      }, 'Project summary loaded');
    },
  },
  {
    name: 'search_part_catalog',
    description: 'Search the 400-part market-reference catalog by name, category, or keyword. Returns part ids and dimensions.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ query: z.string().optional(), category: z.string().optional(), limit: z.number().int().min(1).max(50).optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const q = (args.query ?? '').toLowerCase();
      const parts = ctx.catalog
        .all()
        .filter((p) => (!args.category || p.category === args.category) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)))
        .slice(0, args.limit ?? 12)
        .map((p) => ({ id: p.id, name: p.name, category: p.category, bboxMm: p.mechanical.bbox, pins: p.electrical.pins.length }));
      return ok({ parts }, `${parts.length} matching part(s)`);
    },
  },
  {
    name: 'inspect_part_specs',
    description: 'Inspect one catalog part in detail: exact mm bbox, mounting holes, keep-outs, board rules, and every pin id/role/position.',
    parameters: { type: 'object', properties: { partId: { type: 'string' } }, required: ['partId'], additionalProperties: false },
    schema: z.object({ partId: z.string().min(1) }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const part = ctx.catalog.get(args.partId);
      if (!part) return fail(`Unknown part id "${args.partId}".`, 'ERR_UNKNOWN_PART');
      return ok({ part }, `${part.name} specs`);
    },
  },
  {
    name: 'research_web',
    description:
      'Research the public internet: search the web for component datasheets, limitations, project ideas, or comparisons, or fetch a specific https page and return readable text. Use this before choosing parts or when the catalog summary is not enough. Cite the URLs you used.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Web search query, e.g. "MG996R stall current datasheet"' },
        url: { type: 'string', description: 'Specific http(s) page to read as text' },
        maxResults: { type: 'number', description: 'Maximum search results (1-8)' },
      },
      additionalProperties: false,
    },
    schema: z.object({ query: z.string().optional(), url: z.string().optional(), maxResults: z.number().int().min(1).max(8).optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: async (_ctx, args) => {
      const query = (args.query ?? '').trim();
      const url = (args.url ?? '').trim();
      if (!query && !url) return fail('Provide a search query or a page URL to research.', 'ERR_RESEARCH_INPUT');
      if (url) {
        const res = await safeFetchText(url);
        if (!res.ok) return fail(res.error, 'ERR_RESEARCH_FETCH');
        const titleMatch = res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const title = titleMatch ? htmlToText(titleMatch[1]).slice(0, 180) : '';
        const isJson = /json/i.test(res.contentType);
        const text = isJson ? res.text.slice(0, 6000) : htmlToText(res.text).slice(0, 6000);
        if (!text.trim()) return fail('The page had no readable text content.', 'ERR_RESEARCH_EMPTY');
        return ok({ url: res.url, title, contentType: res.contentType, excerpt: text.slice(0, 1200), text }, `read ${res.url} (${text.length} chars)`);
      }
      try {
        const { results, source, attempts } = await webSearch(query, args.maxResults ?? 5);
        if (results.length === 0) {
          return fail(
            `No usable web results for "${query}". Providers tried: ${attempts.join('; ') || 'none available'}. ` +
              'For reliable search set TAVILY_API_KEY, BRAVE_API_KEY or SERPER_API_KEY. ' +
              'You can also call research_web with a direct `url` to read a known page (datasheet, Wikipedia article, vendor docs).',
            'ERR_RESEARCH_EMPTY',
          );
        }
        return ok({ query, source, results }, `${results.length} web result(s) for "${query}" via ${source}`);
      } catch (e: any) {
        return fail(`Web search failed: ${e?.message ?? String(e)}`, 'ERR_RESEARCH_FETCH');
      }
    },
  },
  {
    name: 'get_netlist',
    description: 'Return the canonical netlist and wires (canonical shared state used by 2D WIRE, 3D DESIGN, CODE and SIMULATE).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ nets: ctx.shadow.doc.nets, wires: ctx.shadow.doc.wires }, 'Netlist loaded'),
  },
  {
    name: 'get_diagnostics',
    description: 'Run deterministic electrical ERC, mechanical collision, CAD DFM printability, and component-to-CAD collision checks and return structured diagnostics.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: async (ctx) => {
      const report = await runVerifiers(ctx.shadow, ctx.catalog, ['mechanical', 'cad', 'erc'], {});
      const mechData = report.results.find((r) => r.id === 'mechanical')?.data as any;
      const cadResult = report.results.find((r) => r.id === 'cad');
      const solidBoxes = extractCadSolidBoxes(ctx.shadow.doc, ctx.catalog, ctx.shadow.cadSolids);
      const cadCollisions = computeAllCadCollisions(ctx.shadow.doc, ctx.catalog, solidBoxes);
      const cadDfm = (ctx.shadow.cadSolids ?? []).map((s: any) => {
        const name = String(s?.options?.name ?? s?.options?.custom?.name ?? s?.name ?? s?.kind ?? 'cad');
        const modelLabel = s?.kind === 'custom' ? `custom:${name}` : String(s?.kind ?? name);
        const modelBoxes = solidBoxes.filter(
          (b) => b.modelLabel === modelLabel || b.name === name || b.name.startsWith(`${name}:`) || b.name.startsWith(`${name}.`),
        );
        const rep = buildDfmReport(s?.dfm, s?.printability, modelBoxes, null, {
          multiPart: Boolean(s?.options?.multiPart ?? s?.options?.custom?.multiPart ?? s?.dfm?.multiPart ?? (s?.kind === 'enclosure' || s?.kind === 'standoffs')),
          waiveThinWall: Boolean(s?.options?.waiveThinWall ?? s?.options?.custom?.waiveThinWall),
        });
        return { name, kind: s?.kind, ...rep };
      });
      const anyNotPrintReady = cadDfm.some((d) => !d.printReady);
      const pass = report.pass && cadCollisions.length === 0 && !anyNotPrintReady;
      return ok(
        {
          pass,
          errors: report.errors,
          warnings: report.warnings,
          componentBounds: mechData?.bounds ?? [],
          cadDfm,
          cadResult: cadResult ? { pass: cadResult.pass, errors: cadResult.errors, warnings: cadResult.warnings } : null,
          cadCollisions,
          solidFaces: buildSolidFacesSummary(solidBoxes),
        },
        pass
          ? 'Checks passed (ERC, MECH, CAD DFM, zero CAD collisions)'
          : `${report.errors.length} verifier issue(s), ${cadCollisions.length} CAD collision(s)${anyNotPrintReady ? ', CAD NOT print-ready' : ''}`,
      );
    },
  },
  {
    name: 'run_fmea',
    description: 'Run a deterministic, non-mutating fault-injection FMEA matrix (7 standard faults) against the shadow project using ERC and power-budget verifiers. Returns summary KPIs (detectionCoveragePct, maxRpn, meanRpn), full report rows, and Markdown report.',
    parameters: {
      type: 'object',
      properties: {
        faultIds: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'open_ground',
              'power_ground_short',
              'floating_sensor_net',
              'missing_led_resistor',
              'reversed_overvoltage_supply',
              'regulator_overload',
              'brownout_battery_sag',
            ],
          },
          description: 'Optional subset of fault IDs to inject (defaults to all 7 standard faults)',
        },
        scenarios: {
          type: 'array',
          items: { type: 'string', enum: ['idle', 'motor_start', 'motor_stall', 'wifi_burst'] },
          description: 'Optional power-budget scenarios to evaluate',
        },
      },
      additionalProperties: false,
    },
    schema: z.object({
      faultIds: z
        .array(
          z.enum([
            'open_ground',
            'power_ground_short',
            'floating_sensor_net',
            'missing_led_resistor',
            'reversed_overvoltage_supply',
            'regulator_overload',
            'brownout_battery_sag',
          ]),
        )
        .optional(),
      scenarios: z.array(z.enum(['idle', 'motor_start', 'motor_stall', 'wifi_burst'])).optional(),
    }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      const report = runFmeaMatrix(ctx.shadow.doc, ctx.catalog, {
        ...(args.faultIds && args.faultIds.length > 0 ? { faultIds: args.faultIds as FaultId[] } : {}),
        ...(args.scenarios && args.scenarios.length > 0 ? { scenarios: args.scenarios } : {}),
      });
      const summary = buildFmeaJsonSummary(report);
      const markdown = formatFmeaMarkdown(report);
      return ok(
        { summary, report, markdown },
        `FMEA ${summary.detectedScenarios}/${summary.applicableScenarios} detected (${summary.detectionCoveragePct.toFixed(1)}%), max RPN ${summary.maxRpn}`,
      );
    },
  },
  {
    name: 'vfs_list',
    description: 'List the virtual file system files with byte sizes (no file contents).',
    parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ prefix: z.string().optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      if (args.prefix && !isSafeVfsPath(args.prefix.replace(/\/$/, ''))) return fail('Unsafe VFS prefix.', 'ERR_INVALID_ARGS');
      const files = Object.entries(ctx.shadow.doc.firmware.files ?? {})
        .filter(([p]) => !args.prefix || p.startsWith(args.prefix))
        .map(([path, c]) => ({ path, bytes: c.length }));
      return ok({ files }, `${files.length} file(s)`);
    },
  },
  {
    name: 'vfs_read',
    description: 'Read a line range of a VFS file (progressive read — do not dump entire files unnecessarily).',
    parameters: { type: 'object', properties: { path: { type: 'string' }, startLine: { type: 'number' }, endLine: { type: 'number' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), startLine: z.number().int().min(1).optional(), endLine: z.number().int().min(1).optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx, args) => {
      if (!isSafeVfsPath(args.path)) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found in VFS.`, 'ERR_FILE_NOT_FOUND');
      const lines = content.split('\n');
      const start = Math.max(1, args.startLine ?? 1);
      const end = Math.min(lines.length, args.endLine ?? Math.min(lines.length, start + 120));
      return ok({ path: args.path, startLine: start, endLine: end, totalLines: lines.length, content: lines.slice(start - 1, end).join('\n') }, `Read ${args.path}:${start}-${end}`);
    },
  },
  {
    name: 'vfs_grep',
    description: 'Search VFS files with a regular expression; returns matching file/line snippets.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' }, pathPrefix: { type: 'string' } }, required: ['pattern'], additionalProperties: false },
    schema: z.object({ pattern: z.string().min(1), pathPrefix: z.string().optional() }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: async (ctx, args) => {
      if (args.pathPrefix && !isSafeVfsPath(args.pathPrefix.replace(/\/$/, ''))) return fail('Unsafe VFS path prefix.', 'ERR_INVALID_ARGS');
      if (args.pattern.length > 256) return fail('Regular expression is too long (max 256 characters).', 'ERR_INVALID_ARGS');
      try {
        new RegExp(args.pattern, 'i');
      } catch {
        return fail('Invalid regular expression.', 'ERR_INVALID_ARGS');
      }
      const files = Object.entries(ctx.shadow.doc.firmware.files ?? {})
        .filter(([path]) => !args.pathPrefix || path.startsWith(args.pathPrefix));
      const result = await grepVfsWithWorker(args.pattern, files);
      if (!result.ok) return result;
      return ok({ matches: result.matches }, `${result.matches.length} match(es)`);
    },
  },
  {
    name: 'get_sim_telemetry',
    description: 'Return the latest live simulation telemetry and control state if the UI provided one: playback, controller, manual overrides, injected faults, sensors, power, motors, and serial output.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ simConfig: ctx.shadow.simConfig ?? null, telemetry: (ctx.shadow.simConfig as any)?.telemetry ?? null }, 'Telemetry snapshot'),
  },
  {
    name: 'get_rl_job_status',
    description: 'Read the status of backend VM RL Studio jobs already linked to this project. Jobs staged via submit_rl_job in this same run are NOT visible until the client applies the proposal — do not poll for them; finish and report that submission is staged.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => {
      if (!ctx.user?.verifiedEmail) return fail('Google sign-in is required to inspect backend VM RL jobs.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ jobs: ctx.shadow.rlJobs ?? [] }, `${(ctx.shadow.rlJobs ?? []).length} RL job(s)`);
    },
  },
  {
    name: 'get_usb_status',
    description: 'Read the local WebSerial/WebUSB hardware connection status (each collaborator controls their own local USB port).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'inspect',
    mutates: false,
    parallelSafe: true,
    handler: (ctx) => ok({ usb: (ctx.shadow.simConfig as any)?.usb ?? { connected: false, note: 'Local USB status is per-browser; use the Hardware USB panel.' } }, 'USB status'),
  },
  // ── Design & CAD shadow-mutating tools ─────────────────────────────────────
  {
    name: 'place_component',
    description: 'Place a catalog component into the shadow project. Returns the new component id.',
    parameters: { type: 'object', properties: { partId: { type: 'string' }, id: { type: 'string' }, position: { type: 'array', items: { type: 'number' } }, rotation: { type: 'array', items: { type: 'number' } }, rotationDeg: { type: 'array', items: { type: 'number' } }, label: { type: 'string' } }, required: ['partId'], additionalProperties: false },
    schema: z.object({ partId: z.string().min(1), id: z.string().optional(), position: z.array(z.number()).length(3).optional(), rotation: z.array(z.number()).length(4).optional(), rotationDeg: z.array(z.number()).length(3).optional(), label: z.string().optional() }),
    kind: 'design',
    mutates: true,
    handler: async (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const part = ctx.catalog.get(args.partId);
      if (!part) return fail(`Unknown part id "${args.partId}".`, 'ERR_UNKNOWN_PART');
      const before = new Set(Object.keys(ctx.shadow.doc.components));
      const rotation = args.rotation ?? (args.rotationDeg ? eulerDegToQuaternion(args.rotationDeg) : undefined);
      const res = await applyToolRegistry('place_component', ctx, {
        partId: args.partId,
        ...(args.id !== undefined ? { id: args.id } : {}),
        position: args.position ?? [0, 0, 0],
        ...(rotation !== undefined ? { rotation } : {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
      });
      if (!res.ok) return res;
      const returnedId = (res as any).data?.componentId;
      const newId = returnedId ?? Object.keys(ctx.shadow.doc.components).find((id) => !before.has(id));
      // Auto-spread 2D WIRE layout so newly placed components don't stack on top of each other.
      let cadCheck: CadCheckResult | undefined;
      if (newId) {
        const placed = ctx.shadow.doc.components[newId];
        if (placed && (!placed.layout2D || (placed.layout2D.x === 0 && placed.layout2D.y === 0))) {
          const idx = Object.keys(ctx.shadow.doc.components).length - 1;
          const col = idx % 4;
          const row = Math.floor(idx / 4);
          placed.layout2D = { x: 140 + col * 240, y: 150 + row * 190, rotationDeg: 0 };
        }
        if (placed) {
          const solidBoxes = extractCadSolidBoxes(ctx.shadow.doc, ctx.catalog, ctx.shadow.cadSolids);
          cadCheck = computeCadCheckForComponent(newId, placed, part, ctx.shadow.doc, ctx.catalog, solidBoxes);
        }
      }
      const clipNote = cadCheck && cadCheck.clipsInto.length > 0
        ? ` · CLIPS ${cadCheck.clipsInto.map((c) => `${c.solidName} (${c.penetrationMm}mm)`).join(', ')}`
        : '';
      const resData = (res as any).data;
      return {
        ...res,
        data: { ...(typeof resData === 'object' && resData ? resData : {}), ...(cadCheck ? { cadCheck } : {}) },
        summary: `placed ${part.name}${newId ? ` (${newId})` : ''}${clipNote}`,
      };
    },
  },
  {
    name: 'move_rotate_component',
    description: 'Move and/or rotate a placed component in the shadow project (position mm, rotation degrees XYZ). Returns live cadCheck against CAD solids.',
    parameters: { type: 'object', properties: { componentId: { type: 'string' }, position: { type: 'array', items: { type: 'number' } }, rotationDeg: { type: 'array', items: { type: 'number' } } }, required: ['componentId'], additionalProperties: false },
    schema: z.object({ componentId: z.string().min(1), position: z.array(z.number()).length(3).optional(), rotationDeg: z.array(z.number()).length(3).optional() }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comp = ctx.shadow.doc.components[args.componentId];
      if (!comp) return fail(`Unknown component "${args.componentId}".`, 'ERR_UNKNOWN_COMPONENT');
      if (args.position) comp.transform.position = args.position as [number, number, number];
      if (args.rotationDeg) {
        comp.transform.rotation = eulerDegToQuaternion(args.rotationDeg);
      }
      const part = ctx.catalog.get(comp.partId);
      const solidBoxes = extractCadSolidBoxes(ctx.shadow.doc, ctx.catalog, ctx.shadow.cadSolids);
      const cadCheck = computeCadCheckForComponent(args.componentId, comp, part, ctx.shadow.doc, ctx.catalog, solidBoxes);
      const clipNote = cadCheck.clipsInto.length > 0
        ? ` · CLIPS ${cadCheck.clipsInto.map((c) => `${c.solidName} (${c.penetrationMm}mm)`).join(', ')}`
        : cadCheck.supportedBy
          ? ` · on ${cadCheck.supportedBy}`
          : '';
      return ok(
        { componentId: args.componentId, position: comp.transform.position, rotation: comp.transform.rotation, cadCheck },
        `moved/rotated ${args.componentId}${clipNote}`,
      );
    },
  },
  {
    name: 'delete_component',
    description: 'Delete a component and its attached nets/wires from the shadow project.',
    parameters: { type: 'object', properties: { componentId: { type: 'string' } }, required: ['componentId'], additionalProperties: false },
    schema: z.object({ componentId: z.string().min(1) }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      return applyToolRegistry('remove_component', ctx, { componentId: args.componentId });
    },
  },
  {
    name: 'auto_align_components',
    description: 'Align placed components on the build plane (left/center/right/front/back) or lay them out in a neat row.',
    parameters: { type: 'object', properties: { mode: { type: 'string', enum: ['left', 'centerX', 'right', 'front', 'centerY', 'back', 'row'] }, spacingMm: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ mode: z.enum(['left', 'centerX', 'right', 'front', 'centerY', 'back', 'row']).optional(), spacingMm: z.number().optional() }),
    kind: 'design',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comps = Object.values(ctx.shadow.doc.components);
      if (comps.length === 0) return ok({ arranged: 0 }, 'No components to align');
      const mode = args.mode ?? 'row';
      if (mode === 'row') {
        let x = 0;
        for (const c of comps) {
          const part = ctx.catalog.get(c.partId);
          const w = part?.mechanical.bbox[0] ?? 40;
          c.transform.position = [x + w / 2, 0, 0];
          x += w + (args.spacingMm ?? 20);
        }
      } else {
        // Compute the target coordinate ONCE from the original positions — mutating positions
        // inside the loop would skew the average for centerX/centerY.
        const xs = comps.map((c) => c.transform.position[0]);
        const ys = comps.map((c) => c.transform.position[1]);
        const targetX =
          mode === 'left' ? Math.min(...xs) : mode === 'centerX' ? xs.reduce((s, x) => s + x, 0) / xs.length : mode === 'right' ? Math.max(...xs) : undefined;
        const targetY =
          mode === 'front' ? Math.min(...ys) : mode === 'centerY' ? ys.reduce((s, y) => s + y, 0) / ys.length : mode === 'back' ? Math.max(...ys) : undefined;
        for (const c of comps) {
          if (targetX !== undefined) c.transform.position[0] = targetX;
          if (targetY !== undefined) c.transform.position[1] = targetY;
        }
      }
      return ok({ arranged: comps.length, mode }, `aligned ${comps.length} component(s) (${mode})`);
    },
  },
  {
    name: 'generate_chassis',
    description: 'Generate a watertight 3D-printable baseplate/chassis fitted under the placed electronics (manifold-3d).',
    parameters: {
      type: 'object',
      properties: {
        thicknessMm: { type: 'number', minimum: 0.2, maximum: 1000 },
        marginMm: { type: 'number', minimum: 0, maximum: 1000 },
        filletMm: { type: 'number', minimum: 0, maximum: 1000 },
        slotCount: { type: 'number', minimum: 0, maximum: 32 },
        holeDiameterMm: { type: 'number', minimum: 0.2, maximum: 1000, description: 'Corner mounting hole diameter in mm (default 3.2).' },
      },
      additionalProperties: false,
    },
    schema: z.object({
      thicknessMm: z.number().optional(),
      marginMm: z.number().optional(),
      filletMm: z.number().optional(),
      slotCount: z.number().optional(),
      holeDiameterMm: z.number().optional(),
    }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const cutouts = (ctx.shadow.doc as any).build?.cadCutouts;
      const options = { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2, ...args, ...(cutouts?.length ? { cutouts } : {}) };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, 'plate', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== 'plate'), { kind: 'plate', options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== 'plate'), { kind: 'plate', options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind: 'plate', printability: res.printability, dfm: res.dfm }, `baseplate ${res.dfm?.bboxMm.join('×')} mm · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'generate_enclosure',
    description: 'Generate a watertight 3D-printable enclosure box + separate lid around the placed electronics with screw bosses, vents and USB cutout.',
    parameters: {
      type: 'object',
      properties: {
        wallMm: { type: 'number', minimum: 0.2, maximum: 1000 },
        marginMm: { type: 'number', minimum: 0, maximum: 1000 },
        clearanceMm: { type: 'number', minimum: 0, maximum: 1000 },
        ventCount: { type: 'number', minimum: 0, maximum: 32 },
        filletMm: { type: 'number', minimum: 0, maximum: 1000, description: 'Outer corner fillet radius in mm (default 5).' },
      },
      additionalProperties: false,
    },
    schema: z.object({
      wallMm: z.number().optional(),
      marginMm: z.number().optional(),
      clearanceMm: z.number().optional(),
      ventCount: z.number().optional(),
      filletMm: z.number().optional(),
    }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const cutouts = (ctx.shadow.doc as any).build?.cadCutouts;
      const options = { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, ventCount: 4, multiPart: true, ...args, ...(cutouts?.length ? { cutouts } : {}) };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, 'enclosure', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== 'enclosure'), { kind: 'enclosure', options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== 'enclosure'), { kind: 'enclosure', options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind: 'enclosure', printability: res.printability, dfm: res.dfm }, `enclosure ${res.dfm?.bboxMm.join('×')} mm · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'generate_standoffs_and_mounts',
    description: 'Generate 3D-printable standoffs aligned to board mounting holes, or a bracket for a TT motor / SG90 servo / HC-SR04 sensor.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic'] }, targetComponentId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ kind: z.enum(['standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic']).optional(), targetComponentId: z.string().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const kind = args.kind ?? 'standoffs';
      const target = args.targetComponentId ?? Object.entries(ctx.shadow.doc.components).find(([, c]) => ctx.catalog.get(c.partId)?.electrical.boardRules)?.[0];
      const options = { ...(target ? { targetComponentId: target } : {}), ...(kind === 'standoffs' ? { multiPart: true } : {}) };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, kind as any, options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== kind), { kind, options }];
      ctx.shadow.cadSolids = [...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== kind), { kind, options, dfm: res.dfm, printability: res.printability }];
      return ok({ kind, printability: res.printability, dfm: res.dfm }, `${kind} generated · watertight ${res.dfm?.watertight}`);
    },
  },
  {
    name: 'build_cad_model',
    description:
      'Build a custom parametric 3D-printable CAD model from primitives (box/cylinder/sphere/cone/torus) with add/subtract/intersect boolean operations in mm. Exact `size` tuples: box=[w,d,h], cylinder/cone=[r,h], sphere=[r], torus=[R,r] (all positive numbers). `rotationDeg` is [rx,ry,rz] degrees applied in extrinsic global XYZ order (rotate about global X, then Y, then Z; R = Rz * Ry * Rx, matching manifold-3d). Use `name` on primitives for clear solidFaces/collision references, `multiPart: true` only for intentionally separate printable pieces, and `waiveThinWall: true` only when explicitly waiving the 1.6 mm wall rule.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique CAD model name.' },
        multiPart: { type: 'boolean', description: 'Set true only for intentionally separate printable pieces (e.g. enclosure + lid, 4 standoffs).' },
        waiveThinWall: { type: 'boolean', description: 'Set true only to waive the 1.6 mm minimum wall thickness check.' },
        primitives: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Optional sub-solid name used in solidFaces, collision diagnostics, and attach_component_to_cad.' },
              type: { type: 'string', enum: ['box', 'cylinder', 'sphere', 'cone', 'torus'] },
              size: {
                type: 'array',
                items: { type: 'number', minimum: MIN_CUSTOM_PRIMITIVE_DIMENSION_MM, maximum: MAX_CUSTOM_PRIMITIVE_DIMENSION_MM },
                minItems: 1,
                maxItems: 3,
                description: 'Positive dimensions in mm: box=[w,d,h], cylinder/cone=[r,h], sphere=[r], torus=[R,r].',
              },
              position: {
                type: 'array',
                items: { type: 'number', minimum: -MAX_CUSTOM_PRIMITIVE_POSITION_MM, maximum: MAX_CUSTOM_PRIMITIVE_POSITION_MM },
                minItems: 3,
                maxItems: 3,
              },
              rotationDeg: {
                type: 'array',
                items: { type: 'number', minimum: -MAX_CUSTOM_PRIMITIVE_ROTATION_DEG, maximum: MAX_CUSTOM_PRIMITIVE_ROTATION_DEG },
                minItems: 3,
                maxItems: 3,
                description: 'Optional [rx,ry,rz] degrees, extrinsic global XYZ order (R = Rz * Ry * Rx, matching manifold-3d).',
              },
              operation: { type: 'string', enum: ['add', 'subtract', 'intersect'] },
              segments: { type: 'number', minimum: 6, maximum: MAX_CUSTOM_PRIMITIVE_SEGMENTS },
            },
            required: ['type', 'size'],
            additionalProperties: false,
          },
        },
      },
      required: ['primitives'],
      additionalProperties: false,
    },
    schema: z.object({
      name: z.string().optional(),
      multiPart: z.boolean().optional(),
      waiveThinWall: z.boolean().optional(),
      primitives: z
        .array(
          z
            .object({
              name: z.string().min(1).optional(),
              type: z.enum(['box', 'cylinder', 'sphere', 'cone', 'torus']),
              size: z.array(z.number().min(MIN_CUSTOM_PRIMITIVE_DIMENSION_MM).max(MAX_CUSTOM_PRIMITIVE_DIMENSION_MM)).min(1).max(3),
              position: z.array(z.number().min(-MAX_CUSTOM_PRIMITIVE_POSITION_MM).max(MAX_CUSTOM_PRIMITIVE_POSITION_MM)).length(3).optional(),
              rotationDeg: z.array(z.number().min(-MAX_CUSTOM_PRIMITIVE_ROTATION_DEG).max(MAX_CUSTOM_PRIMITIVE_ROTATION_DEG)).length(3).optional(),
              operation: z.enum(['add', 'subtract', 'intersect']).optional(),
              segments: z.number().int().min(6).max(MAX_CUSTOM_PRIMITIVE_SEGMENTS).optional(),
            })
            .superRefine((p, ctx) => {
              const expected = p.type === 'box' ? 3 : p.type === 'sphere' ? 1 : 2;
              if (p.size.length !== expected) {
                const fmt =
                  p.type === 'box' ? '[w,d,h]' : p.type === 'sphere' ? '[r]' : p.type === 'torus' ? '[R,r]' : '[r,h]';
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  path: ['size'],
                  message: `${p.type} requires size=${fmt} (${expected} positive number(s)), got ${p.size.length}.`,
                });
              }
            }),
        )
        .min(1)
        .max(40),
    }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'custom';
      const primitives = args.primitives as CadPrimitive[];
      const customSpec = {
        name,
        primitives,
        ...(args.multiPart !== undefined ? { multiPart: args.multiPart } : {}),
        ...(args.waiveThinWall !== undefined ? { waiveThinWall: args.waiveThinWall } : {}),
      };
      const options = {
        name,
        ...(args.multiPart !== undefined ? { multiPart: args.multiPart } : {}),
        ...(args.waiveThinWall !== undefined ? { waiveThinWall: args.waiveThinWall } : {}),
        custom: customSpec,
      };
      const res = generateCad(ctx.shadow.doc, ctx.catalog, 'custom', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      const build = ((ctx.shadow.doc as any).build ??= {});
      const sameCustom = (c: any) =>
        c?.kind === 'custom' && String(c?.options?.name ?? c?.options?.custom?.name ?? 'custom') === name;
      let stlDfm: CadEngineDfmReport | null = null;
      if (res.stlBase64) {
        try {
          stlDfm = analyzeStlDfm(res.stlBase64, { primitives, allowMultiPart: Boolean(args.multiPart) });
        } catch {
          stlDfm = null;
        }
      }
      build.cad = [...(build.cad ?? []).filter((c: any) => !sameCustom(c)), { kind: 'custom', options }];
      const solidBoxes = extractCadSolidBoxes(ctx.shadow.doc, ctx.catalog, ctx.shadow.cadSolids);
      const modelLabel = `custom:${name}`;
      const modelSolidBoxes = solidBoxes.filter((b) => b.modelLabel === modelLabel);
      const dfmReport = buildDfmReport(res.dfm, res.printability, modelSolidBoxes, stlDfm, {
        multiPart: Boolean(args.multiPart),
        waiveThinWall: Boolean(args.waiveThinWall),
      });
      ctx.shadow.cadSolids = [
        ...(ctx.shadow.cadSolids ?? []).filter((c: any) => !sameCustom(c)),
        { kind: 'custom', options, dfm: { ...(res.dfm ?? {}), ...dfmReport }, printability: res.printability },
      ];
      const solidFaces = buildSolidFacesSummary(modelSolidBoxes);
      const componentCollisions = computeAllCadCollisions(ctx.shadow.doc, ctx.catalog, solidBoxes);
      const actionRequired = !dfmReport.printReady || componentCollisions.length > 0;
      const statusTag = !dfmReport.printReady
        ? ` · ACTION REQUIRED: NOT PRINT-READY (score ${dfmReport.score}/100: ${dfmReport.errors[0] ?? 'check DFM'})`
        : componentCollisions.length > 0
          ? ` · ACTION REQUIRED: ${componentCollisions.length} component collision(s) with CAD`
          : ` · printReady (score ${dfmReport.score}/100, zero collisions)`;
      return ok(
        {
          kind: 'custom',
          name,
          actionRequired,
          printability: res.printability,
          dfm: dfmReport,
          rawDfm: res.dfm,
          bboxMm: dfmReport.bboxMm,
          solidFaces,
          componentCollisions,
        },
        `custom ${name} ${dfmReport.bboxMm.join('×')} mm · watertight ${dfmReport.watertight} · shells ${dfmReport.shells}${statusTag}`,
      );
    },
  },
  {
    name: 'mount_components_on_chassis',
    description: 'Preferred one-step mechanical layout: arrange ALL existing premade IoT components in a collision-free grid on top of a 3D-printable chassis plate at the correct z height with clearance, and record the plate CAD plan. Use this instead of many manual move_rotate_component calls when parts overlap or need to fit a chassis.',
    parameters: { type: 'object', properties: { thicknessMm: { type: 'number' }, marginMm: { type: 'number' }, spacingMm: { type: 'number' }, columns: { type: 'number' } }, additionalProperties: false },
    schema: z.object({
      thicknessMm: z.number().positive().optional(),
      marginMm: z.number().positive().optional(),
      spacingMm: z.number().min(0).optional(),
      columns: z.number().int().min(1).max(12).optional(),
    }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const entries = Object.entries(ctx.shadow.doc.components);
      if (entries.length === 0) return fail('No components to mount on the chassis.', 'ERR_NO_COMPONENTS');
      const thicknessMm = Number(args.thicknessMm ?? 3);
      const marginMm = Number(args.marginMm ?? 8);
      const spacingMm = Number(args.spacingMm ?? 12);
      const n = entries.length;
      const columns = Math.max(1, Math.min(n, Math.round(Number(args.columns ?? Math.ceil(Math.sqrt(n))))));
      const rows = Math.ceil(n / columns);
      const items = entries.map(([id, comp]) => {
        const part = ctx.catalog.get(comp.partId);
        const bbox = (part?.mechanical.bbox ?? [30, 20, 10]) as [number, number, number];
        return { id, width: Math.max(1, Number(bbox[0]) || 30), depth: Math.max(1, Number(bbox[1]) || 20) };
      });
      // Size each grid column/row by its widest/tallest part so bboxes never overlap.
      const colWidths = new Array(columns).fill(0);
      const rowDepths = new Array(rows).fill(0);
      items.forEach((it, i) => {
        const col = i % columns;
        const row = Math.floor(i / columns);
        colWidths[col] = Math.max(colWidths[col], it.width);
        rowDepths[row] = Math.max(rowDepths[row], it.depth);
      });
      const totalW = colWidths.reduce((a, b) => a + b, 0) + spacingMm * (columns - 1);
      const totalD = rowDepths.reduce((a, b) => a + b, 0) + spacingMm * (rows - 1);
      const colX: number[] = [];
      let xCursor = -totalW / 2;
      for (let c = 0; c < columns; c++) {
        colX.push(xCursor + colWidths[c] / 2);
        xCursor += colWidths[c] + spacingMm;
      }
      const rowY: number[] = [];
      let yCursor = -totalD / 2;
      for (let r = 0; r < rows; r++) {
        rowY.push(yCursor + rowDepths[r] / 2);
        yCursor += rowDepths[r] + spacingMm;
      }
      const positions = items.map((it, i) => {
        const col = i % columns;
        const row = Math.floor(i / columns);
        return { componentId: it.id, position: [round2(colX[col]), round2(rowY[row]), thicknessMm] as [number, number, number] };
      });
      const cutouts = (ctx.shadow.doc as any).build?.cadCutouts;
      const options = { thicknessMm, marginMm, filletMm: 6, slotCount: 2, ...(cutouts?.length ? { cutouts } : {}) };
      // Verify plate generation against a candidate doc before mutating the shadow.
      const candidate = structuredClone(ctx.shadow.doc);
      for (const p of positions) {
        const c = candidate.components[p.componentId];
        if (c) c.transform.position = [...p.position] as [number, number, number];
      }
      const res = generateCad(candidate, ctx.catalog, 'plate', options);
      if (!res.ok) return fail(res.error ?? 'CAD failed', 'ERR_CAD_FAILED');
      for (const p of positions) {
        const c = ctx.shadow.doc.components[p.componentId];
        if (c) c.transform.position = [...p.position] as [number, number, number];
      }
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cad = [...(build.cad ?? []).filter((c: any) => c.kind !== 'plate'), { kind: 'plate', options }];
      ctx.shadow.cadSolids = [
        ...(ctx.shadow.cadSolids ?? []).filter((c: any) => c.kind !== 'plate'),
        { kind: 'plate', options, dfm: res.dfm, printability: res.printability },
      ];
      return ok(
        {
          arranged: positions.length,
          plate: { kind: 'plate', options, dfm: res.dfm, printability: res.printability, bboxMm: res.dfm?.bboxMm },
          positions,
        },
        `mounted ${positions.length} component(s) on ${res.dfm?.bboxMm?.join('×') ?? ''} mm chassis · watertight ${res.dfm?.watertight}`,
      );
    },
  },
  {
    name: 'attach_component_to_cad',
    description:
      'Integrate/mount a component directly onto a 3D CAD surface, deck, arm, wall, or bracket in 3D space (NOT blind mental math). Supports mountFace ("top"|"bottom"|"left"|"right"|"front"|"back") on a named solidName with clearanceMm (0.0 for flush PCB seating, >=2.0 for wheels/moving parts outside chassis walls), autoResolveOverlap to nudge out of clipped walls, direct 3D coords (position), polar/radial placement (radiusMm + angleDeg + supportZMm), or stacking relative to another component (anchorComponentId + offsetMm + stackOnTop). Always returns exact cadCheck (clipsInto, penetrationMm, supportedBy, gapMm, nearestSolidFace, fixSuggestion).',
    parameters: {
      type: 'object',
      properties: {
        componentId: { type: 'string' },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        rotationDeg: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        solidName: { type: 'string', description: 'Name of the CAD solid (or model prefix) to mount against, e.g. "chassis.deck_0" or "plate".' },
        mountFace: { type: 'string', enum: ['top', 'bottom', 'left', 'right', 'front', 'back'], description: 'Exact face of solidName to seat flush against using rotated component bounds + clearanceMm.' },
        clearanceMm: { type: 'number', description: 'Gap off the mountFace in mm (default 0.0 for flush seating; use >=2.0 for wheels/moving parts outside walls).' },
        autoResolveOverlap: { type: 'boolean', description: 'If true and the component still clips into any CAD solid, nudge it out along the minimum-penetration axis.' },
        supportZMm: { type: 'number', description: 'Height Z (mm) of the CAD deck/arm surface the component rests on.' },
        radiusMm: { type: 'number', description: 'Radial distance from origin/center in XY plane (mm) for arm/ring mounting.' },
        angleDeg: { type: 'number', description: 'Polar angle in degrees (0=+X, 90=+Y, 45=front-right diagonal).' },
        faceOutward: { type: 'boolean', description: 'Rotate component Z yaw to align with angleDeg.' },
        anchorComponentId: { type: 'string', description: 'Optional reference component id to mount relative to.' },
        offsetMm: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        stackOnTop: { type: 'boolean', description: 'Place bottom of component on top of anchor component max Z.' },
      },
      required: ['componentId'],
      additionalProperties: false,
    },
    schema: z.object({
      componentId: z.string().min(1),
      position: z.array(z.number()).length(3).optional(),
      rotationDeg: z.array(z.number()).length(3).optional(),
      solidName: z.string().optional(),
      mountFace: z.enum(['top', 'bottom', 'left', 'right', 'front', 'back']).optional(),
      clearanceMm: z.number().optional(),
      autoResolveOverlap: z.boolean().optional(),
      supportZMm: z.number().optional(),
      radiusMm: z.number().min(0).optional(),
      angleDeg: z.number().optional(),
      faceOutward: z.boolean().optional(),
      anchorComponentId: z.string().optional(),
      offsetMm: z.array(z.number()).length(3).optional(),
      stackOnTop: z.boolean().optional(),
    }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comp = ctx.shadow.doc.components[args.componentId];
      if (!comp) return fail(`Unknown component "${args.componentId}".`, 'ERR_UNKNOWN_COMPONENT');
      const part = ctx.catalog.get(comp.partId);
      const solidBoxes = extractCadSolidBoxes(ctx.shadow.doc, ctx.catalog, ctx.shadow.cadSolids);
      const nonCutoutSolids = solidBoxes.filter((s) => !s.isCutout);

      let nextPos: Vec3 = [...(comp.transform.position as Vec3)];
      let nextRotDeg: Vec3 | undefined = args.rotationDeg as Vec3 | undefined;

      if (args.position) {
        nextPos = [round2(args.position[0]), round2(args.position[1]), round2(args.position[2])];
      } else if (args.radiusMm !== undefined) {
        const rad = ((args.angleDeg ?? 0) * Math.PI) / 180;
        const baseZ = args.supportZMm ?? nextPos[2];
        nextPos = [round2(args.radiusMm * Math.cos(rad)), round2(args.radiusMm * Math.sin(rad)), round2(baseZ)];
        if (args.faceOutward && !nextRotDeg) {
          nextRotDeg = [0, 0, round2(args.angleDeg ?? 0)];
        }
      } else if (args.anchorComponentId) {
        const anchor = ctx.shadow.doc.components[args.anchorComponentId];
        if (!anchor) return fail(`Unknown anchor component "${args.anchorComponentId}".`, 'ERR_UNKNOWN_COMPONENT');
        const anchorPart = ctx.catalog.get(anchor.partId);
        const ab = computeComponentWorldBounds(anchor as any, anchorPart);
        const off = args.offsetMm ?? [0, 0, 0];
        const z = args.stackOnTop ? ab.max[2] + off[2] : anchor.transform.position[2] + off[2];
        nextPos = [round2(anchor.transform.position[0] + off[0]), round2(anchor.transform.position[1] + off[1]), round2(z)];
      } else if (args.supportZMm !== undefined) {
        nextPos[2] = round2(args.supportZMm);
      }

      // Apply tentative position/rotation first so mountFace computes using rotated half-extents.
      comp.transform.position = nextPos;
      if (nextRotDeg) comp.transform.rotation = eulerDegToQuaternion(nextRotDeg);

      if (args.mountFace) {
        const clearanceMm = Number(args.clearanceMm ?? 0);
        let targetSolid: SolidBoxInfo | undefined;
        if (args.solidName) {
          const wanted = String(args.solidName);
          const wantedColon = wanted.replace(/\./g, ':');
          targetSolid =
            nonCutoutSolids.find((s) => s.name === wanted || s.name === wantedColon) ??
            nonCutoutSolids.find(
              (s) =>
                s.name.startsWith(`${wanted}:`) ||
                s.name.startsWith(`${wanted}.`) ||
                s.modelLabel === wanted ||
                s.modelLabel === `custom:${wanted}`,
            );
          if (!targetSolid) {
            return fail(
              `CAD solid "${wanted}" not found. Available: ${nonCutoutSolids.map((s) => s.name).join(', ') || 'none'}`,
              'ERR_SOLID_NOT_FOUND',
            );
          }
        } else if (nonCutoutSolids.length > 0) {
          // Pick largest solid by footprint only when solidName was omitted.
          targetSolid = [...nonCutoutSolids].sort((a, b) => b.sizeMm[0] * b.sizeMm[1] - a.sizeMm[0] * a.sizeMm[1])[0];
        }
        if (!targetSolid) {
          return fail('No CAD solids exist yet to mount onto.', 'ERR_SOLID_NOT_FOUND');
        }
        const preBounds = computeComponentWorldBounds(comp as any, part);
        nextPos = computeMountFacePosition(targetSolid, nextPos, preBounds, args.mountFace, clearanceMm);
        comp.transform.position = nextPos;
      }

      let autoResolved = false;
      if (args.autoResolveOverlap) {
        const preCheck = computeCadCheckForComponent(args.componentId, comp, part, ctx.shadow.doc, ctx.catalog, solidBoxes);
        if (preCheck.clipsInto.length > 0) {
          const preBounds = computeComponentWorldBounds(comp as any, part);
          nextPos = computeAutoResolvePosition(nextPos, preBounds, preCheck.clipsInto, solidBoxes);
          comp.transform.position = nextPos;
          autoResolved = true;
        }
      }

      const bounds = computeComponentWorldBounds(comp as any, part);
      const cadCheck = computeCadCheckForComponent(args.componentId, comp, part, ctx.shadow.doc, ctx.catalog, solidBoxes);
      const mech = runVerifiers(ctx.shadow, ctx.catalog, ['mechanical'], {});
      return Promise.resolve(mech).then((report) => {
        const relevantOverlaps = report.errors.filter((e) => e.includes(`(${args.componentId},`) || e.includes(`(${args.componentId})`));
        const clipTag = cadCheck.clipsInto.length > 0
          ? ` · CLIPS ${cadCheck.clipsInto.map((c) => `${c.solidName} (${c.penetrationMm}mm)`).join(', ')}`
          : cadCheck.supportedBy
            ? ` · on ${cadCheck.supportedBy}`
            : '';
        return ok(
          {
            componentId: args.componentId,
            position: nextPos,
            rotationDeg: bounds.rotDeg,
            bounds: { min: bounds.min.map(round1), max: bounds.max.map(round1) },
            overlaps: relevantOverlaps,
            cadCheck,
            autoResolved,
          },
          `mounted ${args.componentId} at [${nextPos.join(',')}] mm rot=[${bounds.rotDeg.join(',')}]°${args.mountFace ? ` (${args.mountFace} face)` : ''}${autoResolved ? ' [auto-resolved]' : ''}${relevantOverlaps.length ? ` (${relevantOverlaps.length} overlap)` : ' (clear)'}${clipTag}`,
        );
      });
    },
  },
  {
    name: 'add_cad_cutout',
    description: 'Record a printable cutout (USB port, vent grille, cable pass-through) for the CAD enclosure/chassis plan. Regenerate generate_chassis / generate_enclosure afterwards so the cutout is applied to the CAD solid.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, widthMm: { type: 'number' }, heightMm: { type: 'number' }, depthMm: { type: 'number' } }, required: ['name'], additionalProperties: false },
    schema: z.object({ name: z.string().min(1), widthMm: z.number().optional(), heightMm: z.number().optional(), depthMm: z.number().optional() }),
    kind: 'cad',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const build = ((ctx.shadow.doc as any).build ??= {});
      build.cadCutouts = [...(build.cadCutouts ?? []), { name: args.name, widthMm: args.widthMm ?? 14, heightMm: args.heightMm ?? 6, depthMm: args.depthMm ?? 4 }];
      return ok({ cutouts: build.cadCutouts.length }, `cutout ${args.name} recorded`);
    },
  },
  // ── Wire tools ─────────────────────────────────────────────────────────────
  {
    name: 'connect_pins',
    description: 'Connect two pins (refs like "uno.D9" and "l298n-1.ENA") in the canonical netlist; creates or merges nets.',
    parameters: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' }, color: { type: 'string' } }, required: ['a', 'b'], additionalProperties: false },
    schema: z.object({ a: z.string().min(3), b: z.string().min(3), color: z.string().optional() }),
    kind: 'wire',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      return applyToolRegistry('connect_pins', ctx, { from: args.a, to: args.b, ...(args.color !== undefined ? { color: args.color } : {}) });
    },
  },
  {
    name: 'disconnect_net',
    description: 'Disconnect a pin (ref "componentId.pinId") from its net or remove an entire net by net id.',
    parameters: { type: 'object', properties: { pin: { type: 'string' }, netId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ pin: z.string().optional(), netId: z.string().optional() }),
    kind: 'wire',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (args.pin) return applyToolRegistry('disconnect_pin', ctx, { pin: args.pin });
      if (args.netId) {
        if (!ctx.shadow.doc.nets[args.netId]) return fail(`Unknown net "${args.netId}".`, 'ERR_UNKNOWN_NET');
        delete ctx.shadow.doc.nets[args.netId];
        for (const [id, w] of Object.entries(ctx.shadow.doc.wires)) if (w.netId === args.netId) delete ctx.shadow.doc.wires[id];
        return ok({ netId: args.netId }, `removed net ${args.netId}`);
      }
      return fail('Provide pin or netId.', 'ERR_INVALID_ARGS');
    },
  },
  {
    name: 'auto_route_2d',
    description: 'Clear manual 2D wire waypoints so the 2D WIRE canvas re-routes all nets cleanly with obstacle avoidance.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'wire',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      let count = 0;
      for (const w of Object.values(ctx.shadow.doc.wires)) {
        if (w.waypoints) {
          delete w.waypoints;
          count++;
        }
      }
      return ok({ rerouted: count }, `cleared waypoints on ${count} wire(s)`);
    },
  },
  {
    name: 'auto_arrange_2d',
    description: 'Auto-arrange 2D WIRE layout left-to-right by logical signal flow without touching 3D transform3D.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'wire',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const comps = Object.values(ctx.shadow.doc.components);
      comps.forEach((c, i) => {
        c.layout2D = { x: 140 + i * 220, y: 160 + (i % 2) * 120, rotationDeg: 0 };
      });
      return ok({ arranged: comps.length }, `arranged 2D layout for ${comps.length} part(s)`);
    },
  },
  // ── Code & library tools ───────────────────────────────────────────────────
  {
    name: 'vfs_write',
    description: 'Create or replace a VFS file with full content in the shadow workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), content: z.string() }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!isSafeVfsPath(args.path)) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      ctx.shadow.doc.firmware.files[args.path] = args.content;
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId;
      if (boardId && /\/src\/main\.(cpp|py)$/.test(args.path)) {
        const entry = args.path.endsWith('.py') ? 'sketch.py' : 'sketch.ino';
        if (ctx.shadow.doc.firmware.files[entry] !== undefined) ctx.shadow.doc.firmware.files[entry] = args.content;
      }
      return ok({ path: args.path, bytes: args.content.length }, `wrote ${args.path} (${args.content.length} B)`);
    },
  },
  {
    name: 'vfs_patch',
    description: 'Surgical search/replace patch on a VFS file. Fails if the search text is missing or ambiguous.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, all: { type: 'boolean' } }, required: ['path', 'find', 'replace'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1), find: z.string().min(1), replace: z.string(), all: z.boolean().optional() }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!isSafeVfsPath(args.path)) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      const occurrences = content.split(args.find).length - 1;
      if (occurrences === 0) return fail(`Search text not found in ${args.path}.`, 'ERR_PATCH_NOT_FOUND');
      if (occurrences > 1 && !args.all) return fail(`Search text matches ${occurrences} times — provide more context or set all=true.`, 'ERR_PATCH_AMBIGUOUS');
      // Use a replacer function so `$&`, `$1`, `$'` etc. in the replacement are inserted literally.
      const next = args.all ? content.split(args.find).join(args.replace) : content.replace(args.find, () => args.replace);
      ctx.shadow.doc.firmware.files[args.path] = next;
      if ((ctx.shadow.doc.firmware as any).activeBoardId && /\/src\/main\.(cpp|py)$/.test(args.path)) {
        const entry = args.path.endsWith('.py') ? 'sketch.py' : 'sketch.ino';
        if (ctx.shadow.doc.firmware.files[entry] !== undefined) ctx.shadow.doc.firmware.files[entry] = next;
      }
      return ok({ path: args.path, replacements: args.all ? occurrences : 1, bytes: next.length }, `patched ${args.path} (+${args.replace.length - args.find.length} B)`);
    },
  },
  {
    name: 'vfs_delete',
    description: 'Delete a file from the VFS shadow workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1) }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!isSafeVfsPath(args.path)) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      if (ctx.shadow.doc.firmware.files[args.path] === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      delete ctx.shadow.doc.firmware.files[args.path];
      return ok({ path: args.path }, `deleted ${args.path}`);
    },
  },
  {
    name: 'library_install',
    description: 'Add a library dependency to the project manifest and optionally install/check it in the local arduino-cli toolchain.',
    parameters: {
      type: 'object',
      properties: {
        library: { type: 'string' },
        installNow: { type: 'boolean', description: 'When true, attempt to run `arduino-cli lib install` on the local host.' },
      },
      required: ['library'],
      additionalProperties: false,
    },
    schema: z.object({ library: z.string().min(1), installNow: z.boolean().optional() }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (args.installNow) {
        const externalBlocked = guardExternalExecution(ctx);
        if (externalBlocked) return externalBlocked;
      }
      const lib = args.library.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(lib)) {
        return fail(`Invalid library name "${lib}".`, 'ERR_INVALID_ARGS');
      }
      const libs = new Set(ctx.shadow.doc.firmware.libraries ?? []);
      libs.add(lib);
      ctx.shadow.doc.firmware.libraries = [...libs].sort();
      if (args.installNow) {
        const res = spawnSync('arduino-cli', ['lib', 'install', '--', lib], { encoding: 'utf8', timeout: 45_000 });
        if (res.error) {
          return ok(
            { libraries: ctx.shadow.doc.firmware.libraries, installed: false, note: `arduino-cli unavailable: ${res.error.message}` },
            `added library ${lib} to manifest (arduino-cli unavailable)`,
          );
        }
        if (res.status !== 0) {
          return fail(
            `arduino-cli lib install "${lib}" failed: ${(res.stderr || res.stdout || '').trim().slice(0, 400)}`,
            'ERR_LIB_INSTALL_FAILED',
          );
        }
        return ok(
          { libraries: ctx.shadow.doc.firmware.libraries, installed: true, output: (res.stdout || '').trim().slice(0, 400) },
          `installed and added library ${lib}`,
        );
      }
      return ok(
        { libraries: ctx.shadow.doc.firmware.libraries, note: `Library "${lib}" added to manifest (pass installNow=true or use run_external_tool to install via arduino-cli).` },
        `added library ${lib} to project`,
      );
    },
  },
  {
    name: 'sync_pins_header',
    description: 'Regenerate include/breadbox_pins.h from the canonical netlist. In the sketch include it simply as #include "breadbox_pins.h" (VFS include headers are copied into the sketch directory).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    schema: z.object({}).passthrough(),
    kind: 'code',
    mutates: true,
    handler: (ctx) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId ?? Object.keys(ctx.shadow.doc.components).find((id) => ctx.catalog.get(ctx.shadow.doc.components[id].partId)?.electrical.boardRules) ?? 'board-1';
      const path = `firmware/${boardId}/include/breadbox_pins.h`;
      const content = genPinsHeaderFor(ctx.shadow.doc, ctx.catalog, boardId);
      ctx.shadow.doc.firmware.files[path] = content;
      return ok({ path, content }, `synced ${path}`);
    },
  },
  {
    name: 'format_code',
    description: 'Format whitespace in a C++ / Python VFS file.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    schema: z.object({ path: z.string().min(1) }),
    kind: 'code',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!isSafeVfsPath(args.path)) return fail('Unsafe path.', 'ERR_INVALID_ARGS');
      const content = ctx.shadow.doc.firmware.files[args.path];
      if (content === undefined) return fail(`File "${args.path}" not found.`, 'ERR_FILE_NOT_FOUND');
      const formatted = content
        .split('\n')
        .map((l) => l.replace(/[ \t]+$/g, ''))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n');
      ctx.shadow.doc.firmware.files[args.path] = formatted;
      return ok({ path: args.path }, `formatted ${args.path}`);
    },
  },
  // ── Simulate & RL tools ────────────────────────────────────────────────────
  {
    name: 'configure_sim_arena',
    description: 'Update the shared simulation arena configuration (obstacles, ramps, surfaces, initial SoC) in the shadow simConfig.',
    parameters: { type: 'object', properties: { arena: { type: 'object' }, initialSoc: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ arena: z.record(z.string(), z.any()).optional(), initialSoc: z.number().min(0).max(1).optional() }),
    kind: 'sim',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      ctx.shadow.simConfig = { ...(ctx.shadow.simConfig ?? {}), ...(args.arena ? { arena: args.arena } : {}), ...(args.initialSoc !== undefined ? { initialSoc: args.initialSoc } : {}) };
      return ok({ simConfig: ctx.shadow.simConfig }, 'simulation arena updated');
    },
  },
  {
    name: 'set_sim_environment',
    description:
      'Set simulated physical environment readings AND 3D arena effects: per-sensor overrides (0..1 for light/LDR, soil moisture, gas, water, flame, sound), global light (0=night..1=sun), wind (speedMps, dirDeg, gustiness), water (enabled, levelM, rain, flowX, flowY), temperatureC, and 3D robot spawnPose (x,y,z,yawDeg,pitchDeg,rollDeg). Stages a client action so the SIMULATE sandbox applies it live with visual + physics effects; reset clears prior sensor overrides so Auto world coupling resumes.',
    parameters: {
      type: 'object',
      properties: {
        values: { type: 'object', additionalProperties: { type: 'number', minimum: 0, maximum: 1 }, description: 'Map of componentId → normalized 0..1 sensor reading' },
        light: { type: 'number', minimum: 0, maximum: 1, description: 'Ambient/solar light level 0 (night) .. 1 (bright sun)' },
        temperatureC: { type: 'number', minimum: -40, maximum: 85, description: 'Ambient temperature in °C (-40..85)' },
        wind: {
          type: 'object',
          properties: {
            speedMps: { type: 'number', minimum: 0, maximum: 40 },
            dirDeg: { type: 'number', minimum: -360, maximum: 360, description: 'Wind heading in degrees (0 = +X, 90 = +Y).' },
            gustiness: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
        water: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            levelM: { type: 'number', minimum: 0, maximum: 5 },
            rain: { type: 'number', minimum: 0, maximum: 1 },
            flowX: { type: 'number', minimum: -5, maximum: 5 },
            flowY: { type: 'number', minimum: -5, maximum: 5 },
          },
        },
        spawnPose: {
          type: 'object',
          description: 'Arrange robot in 3D space (x,y,z in m, yaw/pitch/roll in degrees).',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            z: { type: 'number', minimum: 0, maximum: 10 },
            yawDeg: { type: 'number' },
            pitchDeg: { type: 'number' },
            rollDeg: { type: 'number' },
          },
        },
        reset: { type: 'boolean', description: 'Clear all previous sensor overrides first' },
      },
      additionalProperties: false,
    },
    schema: z.object({
      values: z.record(z.string(), z.number().min(0).max(1)).optional(),
      light: z.number().min(0).max(1).optional(),
      temperatureC: z.number().min(-40).max(85).optional(),
      wind: z.object({ speedMps: z.number().min(0).max(40), dirDeg: z.number().min(-360).max(360).optional(), gustiness: z.number().min(0).max(1).optional() }).optional(),
      water: z
        .object({
          enabled: z.boolean().optional(),
          levelM: z.number().min(0).max(5).optional(),
          rain: z.number().min(0).max(1).optional(),
          flowX: z.number().min(-5).max(5).optional(),
          flowY: z.number().min(-5).max(5).optional(),
        })
        .optional(),
      spawnPose: z
        .object({
          x: z.number().optional(),
          y: z.number().optional(),
          z: z.number().min(0).max(10).optional(),
          yawDeg: z.number().optional(),
          pitchDeg: z.number().optional(),
          rollDeg: z.number().optional(),
        })
        .optional(),
      reset: z.boolean().optional(),
    }),
    kind: 'sim',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      const prev = (ctx.shadow.simConfig?.environment as Record<string, number> | undefined) ?? {};
      const next: Record<string, number> = args.reset ? {} : { ...prev };
      const sensorIds = new Set<string>((ctx.shadow.doc as any).components ? Object.keys((ctx.shadow.doc as any).components) : []);
      const unknown: string[] = [];
      for (const [id, raw] of Object.entries(args.values ?? {})) {
        const v = Math.max(0, Math.min(1, Number.isFinite(Number(raw)) ? Number(raw) : 0.5));
        next[id] = v;
        if (sensorIds.size > 0 && !sensorIds.has(id)) unknown.push(id);
      }

      const arena = structuredClone((ctx.shadow.simConfig?.arena as any) ?? (ctx.shadow.doc as any).build?.arena ?? {});
      const arenaEnv: Record<string, any> = { ...(arena.environment ?? {}) };
      let arenaChanged = false;
      let envChanged = false;
      if (args.light !== undefined) {
        arenaEnv.light = args.light;
        envChanged = true;
      }
      if (args.temperatureC !== undefined) {
        arenaEnv.temperatureC = args.temperatureC;
        envChanged = true;
      }
      if (args.wind) {
        // Keep heading inside the arena schema's [-360, 360] range while preserving direction.
        const dirDeg = ((((args.wind.dirDeg ?? 0) + 180) % 360) + 360) % 360 - 180;
        arenaEnv.wind = { speedMps: args.wind.speedMps, dirDeg, gustiness: args.wind.gustiness ?? 0.2 };
        envChanged = true;
      }
      if (args.water) {
        arenaEnv.water = {
          enabled: args.water.enabled ?? true,
          levelM: args.water.levelM ?? 0.14,
          rain: args.water.rain ?? 0,
          flowX: args.water.flowX ?? 0,
          flowY: args.water.flowY ?? 0,
        };
        envChanged = true;
      }
      if (envChanged) {
        arena.environment = arenaEnv;
        arenaChanged = true;
      }

      let spawnAction: Record<string, number> | undefined;
      if (args.spawnPose) {
        // Wrap angles into [-180, 180) so radians stay within the arena schema's [-π, π] pitch/roll bounds.
        const wrapDeg = (deg: number | undefined) => (((((deg ?? 0) + 180) % 360) + 360) % 360) - 180;
        const sp = {
          x: args.spawnPose.x ?? arena.spawn?.x ?? 0,
          y: args.spawnPose.y ?? arena.spawn?.y ?? 0,
          z: args.spawnPose.z ?? arena.spawn?.z ?? 0,
          yaw: args.spawnPose.yawDeg !== undefined ? (wrapDeg(args.spawnPose.yawDeg) * Math.PI) / 180 : arena.spawn?.yaw ?? 0,
          pitch: args.spawnPose.pitchDeg !== undefined ? (wrapDeg(args.spawnPose.pitchDeg) * Math.PI) / 180 : arena.spawn?.pitch ?? 0,
          roll: args.spawnPose.rollDeg !== undefined ? (wrapDeg(args.spawnPose.rollDeg) * Math.PI) / 180 : arena.spawn?.roll ?? 0,
        };
        arena.spawn = sp;
        spawnAction = sp;
        arenaChanged = true;
      }

      ctx.shadow.simConfig = {
        ...(ctx.shadow.simConfig ?? {}),
        environment: next,
        ...(arenaChanged ? { arena } : {}),
      };
      const clientAction = {
        type: 'set_sim_environment',
        params: {
          values: next,
          reset: !!args.reset,
          ...(envChanged ? { arenaEnvironment: arenaEnv } : {}),
          ...(spawnAction ? { spawnPose: spawnAction } : {}),
        },
      };
      const fxDesc: string[] = [];
      if (Object.keys(next).length) fxDesc.push(`${Object.keys(next).length} sensor(s)`);
      if (args.light !== undefined) fxDesc.push(`light=${Math.round(args.light * 100)}%`);
      if (args.wind) fxDesc.push(`wind=${args.wind.speedMps}m/s`);
      if (args.water) fxDesc.push(`water=${args.water.enabled === false ? 'off' : `${args.water.levelM ?? 0.14}m`} rain=${Math.round((args.water.rain ?? 0) * 100)}%`);
      if (args.temperatureC !== undefined) fxDesc.push(`temp=${args.temperatureC}°C`);
      if (args.spawnPose) fxDesc.push(`spawnZ=${args.spawnPose.z ?? 0}m`);
      return ok(
        { environment: next, arenaEnvironment: arenaEnv, ...(spawnAction ? { spawnPose: spawnAction } : {}), clientAction, ...(unknown.length ? { unknownIds: unknown } : {}) },
        `environment updated: ${fxDesc.join(', ') || 'reset'}${unknown.length ? ` (${unknown.length} unknown sensor id)` : ''}`,
      );
    },
  },
  {
    name: 'control_simulation',
    description:
      'Control the live SIMULATE sandbox after the proposal is applied. Supports play/pause/reset/single-step, time scale, initial SoC, randomization, low-power mode, firmware/policy/manual/idle controller selection, differential drive, per-motor/servo/pump/relay overrides, buttons, fault injection/clearing, and navigation goals. Use get_sim_telemetry first when current state or component IDs matter. Null motor/servo/pump/relay/fault values clear that override; drive=null stops differential drive. This changes the browser simulation, not the canonical hardware design.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['play', 'pause', 'reset', 'step'], description: 'Transport action. step pauses first and advances steps frames.' },
        steps: { type: 'number', minimum: 1, maximum: 240, description: 'Steps for action=step (default 4; max 240 per call).' },
        timeScale: { type: 'number', minimum: 0.25, maximum: 4 },
        initialSoc: { type: 'number', minimum: 0, maximum: 1 },
        randomization: { type: 'boolean' },
        lowPower: { type: 'boolean' },
        controllerMode: { type: 'string', enum: ['firmware', 'policy', 'manual', 'idle'] },
        clearManual: { type: 'boolean', description: 'Clear all manual actuator and button overrides before applying new values.' },
        drive: {
          anyOf: [
            {
              type: 'object',
              properties: { left: { type: 'number', minimum: -1, maximum: 1 }, right: { type: 'number', minimum: -1, maximum: 1 } },
              required: ['left', 'right'],
              additionalProperties: false,
            },
            { type: 'null' },
          ],
          description: 'Normalized differential drive. Automatically selects manual mode unless controllerMode is explicit.',
        },
        motors: { type: 'object', additionalProperties: { anyOf: [{ type: 'number', minimum: -1, maximum: 1 }, { type: 'null' }] }, description: 'Motor ID → duty override; null clears.' },
        servos: { type: 'object', additionalProperties: { anyOf: [{ type: 'number', minimum: 0, maximum: 180 }, { type: 'null' }] }, description: 'Servo ID → angle in degrees; null clears.' },
        pumps: { type: 'object', additionalProperties: { anyOf: [{ type: 'boolean' }, { type: 'null' }] }, description: 'Pump ID → on/off override; null clears.' },
        relays: { type: 'object', additionalProperties: { anyOf: [{ type: 'boolean' }, { type: 'null' }] }, description: 'Relay ID → on/off override; null clears.' },
        buttons: { type: 'object', additionalProperties: { type: 'boolean' }, description: 'Button component ID → pressed state.' },
        clearFaults: { type: 'boolean', description: 'Clear every injected fault before applying faults.' },
        faults: {
          type: 'object',
          additionalProperties: {
            anyOf: [
              {
                type: 'object',
                properties: { type: { type: 'string', enum: ['open', 'short_gnd', 'stuck', 'rail_sag', 'stall'] }, value: { type: 'number' } },
                required: ['type'],
                additionalProperties: false,
              },
              { type: 'null' },
            ],
          },
          description: 'Component ID → injected fault; null clears. value optionally sets rail_sag volts or short_gnd amps.',
        },
        goal: {
          type: 'object',
          properties: { x: { type: 'number', minimum: -100, maximum: 100 }, y: { type: 'number', minimum: -100, maximum: 100 } },
          required: ['x', 'y'],
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    schema: z.object({
      action: z.enum(['play', 'pause', 'reset', 'step']).optional(),
      steps: z.number().int().min(1).max(240).optional(),
      timeScale: z.number().min(0.25).max(4).optional(),
      initialSoc: z.number().min(0).max(1).optional(),
      randomization: z.boolean().optional(),
      lowPower: z.boolean().optional(),
      controllerMode: z.enum(['firmware', 'policy', 'manual', 'idle']).optional(),
      clearManual: z.boolean().optional(),
      drive: z.object({ left: z.number().min(-1).max(1), right: z.number().min(-1).max(1) }).nullable().optional(),
      motors: z.record(z.string(), z.number().min(-1).max(1).nullable()).optional(),
      servos: z.record(z.string(), z.number().min(0).max(180).nullable()).optional(),
      pumps: z.record(z.string(), z.boolean().nullable()).optional(),
      relays: z.record(z.string(), z.boolean().nullable()).optional(),
      buttons: z.record(z.string(), z.boolean()).optional(),
      clearFaults: z.boolean().optional(),
      faults: z.record(z.string(), z.object({ type: z.enum(['open', 'short_gnd', 'stuck', 'rail_sag', 'stall']), value: z.number().optional() }).nullable()).optional(),
      goal: z.object({ x: z.number().min(-100).max(100), y: z.number().min(-100).max(100) }).optional(),
    }),
    kind: 'sim',
    mutates: true,
    handler: (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (Object.keys(args).length === 0) return fail('Provide at least one simulation control to change.', 'ERR_INVALID_ARGS');
      if (args.steps !== undefined && args.action !== 'step') return fail('steps is only valid with action="step".', 'ERR_INVALID_ARGS');
      // action="reset" already clears manual controls; tolerate a redundant clearManual instead of failing.
      const command = structuredClone(args);
      const previous = (ctx.shadow.simConfig?.controls as Record<string, unknown> | undefined) ?? {};
      ctx.shadow.simConfig = { ...(ctx.shadow.simConfig ?? {}), controls: { ...previous, ...command } };
      const details: string[] = [];
      if (args.action) details.push(args.action === 'step' ? `step ${args.steps ?? 4}` : args.action);
      if (args.controllerMode) details.push(`controller=${args.controllerMode}`);
      if (args.drive) details.push(`drive=${args.drive.left}/${args.drive.right}`);
      if (args.drive === null) details.push('drive stopped');
      const deviceCount = ['motors', 'servos', 'pumps', 'relays', 'buttons'].reduce((n, key) => n + Object.keys(args[key] ?? {}).length, 0);
      if (deviceCount) details.push(`${deviceCount} device override(s)`);
      if (args.clearFaults) details.push('faults cleared');
      if (Object.keys(args.faults ?? {}).length) details.push(`${Object.keys(args.faults).length} fault change(s)`);
      if (args.goal) details.push(`goal=(${args.goal.x},${args.goal.y})`);
      return ok(
        { command, clientAction: { type: 'control_simulation', params: command } },
        `live simulation control staged: ${details.join(', ') || 'settings updated'}`,
      );
    },
  },
  {
    name: 'run_sim_test_script',
    description:
      'CLOSED-LOOP SIMULATION TEST SCRIPT: Run a structured automated test against the compiled firmware with timed environment/input/button/stall/fault events (light, temperatureC, humidity, rain, waterLevel, pressureHpa, distanceM, or specific componentId) applied at exact simulated timestamps, and real PASS/FAIL assertions (whole-run or phase-windowed with afterMs/beforeMs/atMs: serial_contains, serial_not_contains, no_brownout, min_rail_v, max_current_a, pin_high, pin_low, pwm_range, pump_on, pump_off). Returns eventsApplied, timeline snapshots, timestamped serialLines, min/max railV, and final pin/LED/RGB states. Optionally saves the test script to the VFS (e.g. "tests/sim_test.json") so you can re-run it after editing firmware/wiring/CAD.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        durationMs: { type: 'number' },
        environment: { type: 'object', additionalProperties: { type: 'number' }, description: 'Initial (t=0) sensor overrides (componentId → 0..1).' },
        events: {
          type: 'array',
          description: 'Optional timed input/stall/env/button/fault changes applied at exact simulated time atMs during the run.',
          items: {
            type: 'object',
            properties: {
              atMs: { type: 'number' },
              type: { type: 'string', enum: ['input', 'stall', 'env', 'button', 'fault'] },
              componentId: { type: 'string' },
              pinId: { type: 'string' },
              key: { type: 'string', enum: ['light', 'temperatureC', 'humidity', 'rain', 'waterLevel', 'pressureHpa', 'distanceM'] },
              value: { type: 'number' },
              stalled: { type: 'boolean' },
              pressed: { type: 'boolean' },
              faultType: { type: 'string', enum: ['open', 'short_gnd', 'stuck', 'rail_sag', 'stall', 'clear'] },
            },
            required: ['atMs', 'type'],
          },
        },
        assertions: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              description: { type: 'string' },
              check: {
                type: 'string',
                enum: ['no_brownout', 'serial_contains', 'serial_not_contains', 'min_rail_v', 'max_current_a', 'pin_high', 'pin_low', 'pwm_range', 'pump_on', 'pump_off'],
              },
              target: { type: 'string', description: 'Component id, pin id (e.g. D9), or substring for serial checks.' },
              expected: { type: 'string' },
              min: { type: 'number' },
              max: { type: 'number' },
              afterMs: { type: 'number', description: 'Optional window start (ms, inclusive) for phase assertions.' },
              beforeMs: { type: 'number', description: 'Optional window end (ms, inclusive) for phase assertions.' },
              atMs: { type: 'number', description: 'Optional sample timestamp (ms) for phase assertions.' },
            },
            required: ['check'],
          },
        },
        savePath: { type: 'string', description: 'Optional VFS path to persist this test script (e.g. "tests/sim_test.json").' },
      },
      required: ['assertions'],
      additionalProperties: false,
    },
    schema: z.object({
      name: z.string().optional(),
      durationMs: z.number().min(100).max(5000).optional(),
      environment: z.record(z.string(), z.number().min(0).max(1)).optional(),
      events: z
        .array(
          z.object({
            atMs: z.number().min(0),
            type: z.enum(['input', 'stall', 'env', 'button', 'fault']),
            componentId: z.string().optional(),
            pinId: z.string().optional(),
            key: z.enum(['light', 'temperatureC', 'humidity', 'rain', 'waterLevel', 'pressureHpa', 'distanceM']).optional(),
            value: z.number().optional(),
            stalled: z.boolean().optional(),
            pressed: z.boolean().optional(),
            faultType: z.enum(['open', 'short_gnd', 'stuck', 'rail_sag', 'stall', 'clear']).optional(),
          }),
        )
        .optional(),
      assertions: z
        .array(
          z.object({
            id: z.string().optional(),
            description: z.string().optional(),
            check: z.enum(['no_brownout', 'serial_contains', 'serial_not_contains', 'min_rail_v', 'max_current_a', 'pin_high', 'pin_low', 'pwm_range', 'pump_on', 'pump_off']),
            target: z.string().optional(),
            expected: z.string().optional(),
            min: z.number().optional(),
            max: z.number().optional(),
            afterMs: z.number().min(0).optional(),
            beforeMs: z.number().min(0).optional(),
            atMs: z.number().min(0).optional(),
          }),
        )
        .min(1),
      savePath: z.string().optional(),
    }),
    kind: 'sim',
    mutates: false,
    handler: async (ctx, args) => {
      const name = args.name?.trim() || 'Sim Test Script';
      const durationMs = Math.min(5000, Math.max(100, Number(args.durationMs ?? 2000)));
      if (args.savePath) {
        const blocked = guardMode(ctx, true);
        if (blocked) return blocked;
        if (!isSafeVfsPath(args.savePath)) return fail('Unsafe savePath.', 'ERR_INVALID_ARGS');
        ctx.shadow.doc.firmware.files[args.savePath] = JSON.stringify(
          { name, durationMs, environment: args.environment ?? {}, events: args.events ?? [], assertions: args.assertions },
          null,
          2,
        );
        ctx.emit?.({ type: 'shadow', snapshot: ctx.shadow });
      }
      const simTool = TOOL_MAP['run_simulation'];
      if (!simTool) return fail('run_simulation tool unavailable.', 'ERR_UNKNOWN_TOOL');
      const rawEvents = args.events ?? [];
      const inputs = rawEvents
        .filter((e: any) => e.type === 'input' && e.componentId && e.pinId && e.value !== undefined)
        .map((e: any) => ({ atMs: e.atMs, componentId: e.componentId, pinId: e.pinId, value: e.value }));
      const stalls = rawEvents
        .filter((e: any) => e.type === 'stall' && e.componentId)
        .map((e: any) => ({ atMs: e.atMs, componentId: e.componentId, stalled: !!e.stalled }));
      const envEvents = rawEvents
        .filter((e: any) => e.type === 'env' && (e.componentId || e.key) && e.value !== undefined)
        .map((e: any) => ({
          atMs: e.atMs,
          ...(e.componentId ? { componentId: e.componentId } : {}),
          ...(e.key ? { key: e.key } : {}),
          value: Number(e.value),
        }));
      const buttonEvents = rawEvents
        .filter((e: any) => e.type === 'button' && e.componentId)
        .map((e: any) => ({
          atMs: e.atMs,
          componentId: e.componentId,
          pressed: e.pressed !== undefined ? !!e.pressed : Number(e.value ?? 1) > 0,
        }));
      const faultEvents = rawEvents
        .filter((e: any) => e.type === 'fault' && e.componentId && e.faultType)
        .map((e: any) => ({
          atMs: e.atMs,
          componentId: e.componentId,
          type: e.faultType,
          ...(e.value !== undefined ? { value: Number(e.value) } : {}),
        }));
      const stagedEnv = (ctx.shadow.simConfig?.environment as Record<string, number> | undefined) ?? {};
      // Initial t=0 environment ONLY — timed `type: 'env'` events are forwarded in `envEvents` with their exact `atMs`.
      const environment: Record<string, number> = { ...stagedEnv, ...(args.environment ?? {}) };
      const arenaEnvironment =
        (ctx.shadow.simConfig?.arena as any)?.environment ??
        (ctx.shadow.doc as any)?.build?.arena?.environment;

      const r: any = await simTool.handler(
        { doc: ctx.shadow.doc, catalog: ctx.catalog } as any,
        {
          durationMs,
          ...(inputs.length ? { inputs } : {}),
          ...(stalls.length ? { stalls } : {}),
          ...(envEvents.length ? { envEvents } : {}),
          ...(buttonEvents.length ? { buttonEvents } : {}),
          ...(faultEvents.length ? { faultEvents } : {}),
          ...(Object.keys(environment).length ? { environment } : {}),
          ...(arenaEnvironment && typeof arenaEnvironment === 'object' ? { arenaEnvironment } : {}),
        },
      );
      if (!r.ok) {
        const diags = Array.isArray(r.data?.diagnostics) ? r.data.diagnostics : [];
        const detail = diags
          .slice(0, 4)
          .map((d: any) => `${d.file ?? ''}${d.line ? `:${d.line}` : ''} ${d.severity ?? 'error'}: ${d.message ?? ''}`.trim())
          .join(' | ');
        return fail(`Test "${name}" failed to run simulation: ${r.error ?? 'error'}${detail ? ` (${detail})` : ''}`, 'ERR_SIM_TEST_RUN');
      }

      const data = r.data ?? {};
      const serial = String(data.serial ?? '');
      const serialLines = Array.isArray(data.serialLines) ? (data.serialLines as Array<{ atMs: number; text: string }>) : [];
      const eventsApplied = Array.isArray(data.eventsApplied) ? data.eventsApplied : [];
      const timeline = Array.isArray(data.timeline) ? (data.timeline as Array<any>) : [];
      const state = data.state ?? {};
      const pins = (data.pins ?? state.pins ?? {}) as Record<string, number>;
      const leds = (data.leds ?? state.leds ?? {}) as Record<string, number>;
      const rgbLeds = (data.rgbLeds ?? state.rgbLeds) as Record<string, { r: number; g: number; b: number }> | undefined;
      const relays = (data.relays ?? state.relays ?? {}) as Record<string, { on?: boolean }>;
      const motors = (data.motors ?? state.motors ?? {}) as Record<string, { speed?: number; duty?: number; direction?: number }>;
      const buzzers = (data.buzzers ?? state.buzzers ?? {}) as Record<string, { on?: boolean; freqHz?: number }>;
      const sensors = (data.sensors ?? state.sensors ?? {}) as Record<string, { value: number; unit?: string; label?: string }>;
      const displays = (data.displays ?? state.displays ?? {}) as Record<string, unknown>;
      const faults = data.faults ?? state.faults;
      const pumps = (state.pumps ?? {}) as Record<string, { on?: boolean; duty?: number }>;
      const power = data.power ?? {};
      const brownout = !!data.brownout || !!state.brownout;
      const minRailV = Number(data.minRailV ?? power.minRail5V ?? NaN);
      const maxRailV = Number(data.maxRailV ?? power.maxRail5V ?? NaN);
      const maxCurrentA = Number(data.maxCurrentA ?? power.maxCurrentA ?? NaN);

      const hasWindow = (a: any) => a.afterMs !== undefined || a.beforeMs !== undefined || a.atMs !== undefined;
      const windowBounds = (a: any): [number, number] => {
        if (a.afterMs !== undefined || a.beforeMs !== undefined) {
          return [Number(a.afterMs ?? 0), Number(a.beforeMs ?? durationMs)];
        }
        return [Number(a.atMs ?? 0), durationMs];
      };
      const serialForAssertion = (a: any): string => {
        if (!hasWindow(a) || serialLines.length === 0) return serial;
        const [startMs, endMs] = windowBounds(a);
        return serialLines
          .filter((l) => l.atMs >= startMs && l.atMs <= endMs)
          .map((l) => l.text)
          .join('\n');
      };
      const snapshotForAssertion = (a: any): any | undefined => {
        if (!hasWindow(a) || timeline.length === 0) return undefined;
        if (a.atMs !== undefined && a.afterMs === undefined && a.beforeMs === undefined) {
          const target = Number(a.atMs);
          let best = timeline[0];
          let bestDist = Math.abs(best.atMs - target);
          for (const snap of timeline) {
            const dist = Math.abs(snap.atMs - target);
            if (dist <= bestDist) {
              best = snap;
              bestDist = dist;
            }
          }
          return best;
        }
        const [startMs, endMs] = windowBounds(a);
        const inWin = timeline.filter((s) => s.atMs >= startMs && s.atMs <= endMs);
        if (inWin.length > 0) return inWin[inWin.length - 1];
        return undefined;
      };
      const windowSnaps = (a: any): any[] => {
        if (!hasWindow(a) || timeline.length === 0) return [];
        const [startMs, endMs] = windowBounds(a);
        return timeline.filter((s) => s.atMs >= startMs && s.atMs <= endMs);
      };
      const resolvePumpEntry = (target: string | undefined, snap: any | undefined) => {
        const snapMotors = (snap?.motors ?? motors) as Record<string, { speed?: number; duty?: number; direction?: number }>;
        const snapRelays = (snap?.relays ?? relays) as Record<string, { on?: boolean }>;
        const pumpSource = snap ? { ...snapMotors, ...pumps } : { ...pumps, ...snapMotors };
        if (target) {
          if (pumpSource[target] !== undefined) return pumpSource[target];
          if (snapRelays[target] !== undefined) return snapRelays[target];
        }
        const pumpKey = Object.keys(pumpSource).find((k) => /pump/i.test(k) || /pump/i.test(String(ctx.shadow.doc.components[k]?.partId ?? '')));
        if (pumpKey) return pumpSource[pumpKey];
        return Object.values(pumpSource)[0] ?? Object.values(snapRelays)[0] ?? null;
      };
      const entryActive = (entry: any): boolean => {
        if (!entry) return false;
        return !!(entry.on || (entry.duty ?? 0) > 0.05 || Math.abs(entry.speed ?? 0) > 0.05);
      };

      const results = args.assertions.map((a: any, idx: number) => {
        const id = a.id ?? `a${idx + 1}`;
        const winTag = hasWindow(a)
          ? a.afterMs !== undefined || a.beforeMs !== undefined
            ? ` [${a.afterMs ?? 0}..${a.beforeMs ?? durationMs}ms]`
            : ` @${a.atMs}ms`
          : '';
        const label = a.description ?? `${a.check}${a.target ? `(${a.target})` : ''}${winTag}`;
        let pass = false;
        let actual: unknown;
        switch (a.check) {
          case 'no_brownout': {
            const snaps = windowSnaps(a);
            if (snaps.length > 0) {
              const firstBo = Number(snaps[0].brownoutCount ?? 0);
              const lastBo = Number(snaps[snaps.length - 1].brownoutCount ?? 0);
              const boInWin = lastBo > firstBo || (firstBo > 0 && (a.afterMs ?? 0) === 0);
              actual = boInWin ? 'BROWNOUT' : 'OK';
              pass = !boInWin;
            } else {
              actual = brownout ? 'BROWNOUT' : 'OK';
              pass = !brownout;
            }
            break;
          }
          case 'serial_contains': {
            const needle = String(a.expected ?? a.target ?? '');
            const scoped = serialForAssertion(a);
            actual = scoped.slice(-240);
            pass = needle.length > 0 && scoped.toLowerCase().includes(needle.toLowerCase());
            break;
          }
          case 'serial_not_contains': {
            const needle = String(a.expected ?? a.target ?? '');
            const scoped = serialForAssertion(a);
            actual = scoped.slice(-240);
            pass = needle.length > 0 && !scoped.toLowerCase().includes(needle.toLowerCase());
            break;
          }
          case 'min_rail_v': {
            const threshold = Number(a.min ?? 4.3);
            const snaps = windowSnaps(a).map((s) => Number(s.railV)).filter((v) => Number.isFinite(v));
            const scopedMin = snaps.length > 0 ? Math.min(...snaps) : minRailV;
            actual = Number.isFinite(scopedMin) ? scopedMin : 'unavailable';
            pass = Number.isFinite(scopedMin) ? scopedMin >= threshold : !brownout;
            break;
          }
          case 'max_current_a': {
            const limit = Number(a.max ?? 2.5);
            const snaps = windowSnaps(a).map((s) => Number(s.currentA)).filter((v) => Number.isFinite(v));
            const scopedMax = snaps.length > 0 ? Math.max(...snaps) : maxCurrentA;
            actual = Number.isFinite(scopedMax) ? scopedMax : 'unavailable';
            pass = Number.isFinite(scopedMax) ? scopedMax <= limit : true;
            break;
          }
          case 'pin_high': {
            const snap = snapshotForAssertion(a);
            const scopedPins = (snap?.pins ?? pins) as Record<string, number>;
            const val = scopedPins[a.target ?? ''] ?? 0;
            actual = val;
            pass = val > 0.5;
            break;
          }
          case 'pin_low': {
            const snap = snapshotForAssertion(a);
            const scopedPins = (snap?.pins ?? pins) as Record<string, number>;
            const val = scopedPins[a.target ?? ''] ?? 0;
            actual = val;
            pass = val <= 0.5;
            break;
          }
          case 'pwm_range': {
            const snap = snapshotForAssertion(a);
            const scopedPins = (snap?.pins ?? pins) as Record<string, number>;
            const val = scopedPins[a.target ?? ''] ?? NaN;
            actual = val;
            pass = Number.isFinite(val) && val >= (a.min ?? 0) && val <= (a.max ?? 1);
            break;
          }
          case 'pump_on': {
            const snap = snapshotForAssertion(a);
            const entry = resolvePumpEntry(a.target, snap);
            actual = entry;
            pass = entryActive(entry);
            break;
          }
          case 'pump_off': {
            const snap = snapshotForAssertion(a);
            const entry = resolvePumpEntry(a.target, snap);
            actual = entry;
            pass = !entryActive(entry);
            break;
          }
        }
        return {
          id,
          label,
          check: a.check,
          pass,
          actual,
          expected: a.expected ?? (a.min !== undefined || a.max !== undefined ? `${a.min ?? '-inf'}..${a.max ?? 'inf'}` : undefined),
          ...(hasWindow(a) ? { window: { afterMs: a.afterMs, beforeMs: a.beforeMs, atMs: a.atMs } } : {}),
        };
      });
      const failedCount = results.filter((x: any) => !x.pass).length;
      const passedCount = results.length - failedCount;
      const allPass = failedCount === 0;
      return {
        ok: allPass,
        data: {
          name,
          durationMs,
          pass: allPass,
          passedCount,
          failedCount,
          assertions: results,
          eventsApplied,
          timeline,
          serialLines,
          serialTail: serial.slice(-500),
          brownout,
          ...(Number.isFinite(minRailV) ? { minRailV } : {}),
          ...(Number.isFinite(maxRailV) ? { maxRailV } : {}),
          ...(Number.isFinite(maxCurrentA) ? { maxCurrentA } : {}),
          finalState: {
            pins,
            leds,
            ...(rgbLeds ? { rgbLeds } : {}),
            relays,
            motors,
            buzzers,
            sensors,
            displays,
            ...(faults ? { faults } : {}),
          },
          savedTo: args.savePath,
          nextHint: allPass
            ? 'All assertions passed.'
            : 'Inspect failed assertions above, edit firmware/wiring/CAD to fix the root cause, and re-run run_sim_test_script.',
        },
        error: allPass ? undefined : `${failedCount}/${results.length} assertion(s) failed in "${name}"`,
        errorCode: allPass ? undefined : 'ERR_SIM_TEST_FAILED',
        summary: `test "${name}": ${passedCount}/${results.length} passed${allPass ? '' : ` (${failedCount} failed)`}`,
      };
    },
  },
  {
    name: 'run_external_tool',
    description:
      'Safely execute an allowlisted external engineering tool/command on the host (no arbitrary shell injection): `check_toolchains` (discover arduino-cli, python3, node, qemu, blender), `arduino_cli` (version, board list, core list, lib list, lib search, lib install), or `python_calc` (run a short Python 3 script for physics, thrust-to-weight, battery life, PID, resistor divider, kinematics, or CAD math in an isolated temp dir).',
    parameters: {
      type: 'object',
      properties: {
        tool: { type: 'string', enum: ['check_toolchains', 'arduino_cli', 'python_calc'] },
        subcommand: { type: 'string', enum: ['version', 'board_list', 'core_list', 'lib_list', 'lib_search', 'lib_install'] },
        arg: { type: 'string', description: 'Library/query argument for lib_search or lib_install.' },
        code: { type: 'string', description: 'Python 3 code snippet for tool="python_calc". Print results to stdout.' },
      },
      required: ['tool'],
      additionalProperties: false,
    },
    schema: z.object({
      tool: z.enum(['check_toolchains', 'arduino_cli', 'python_calc']),
      subcommand: z.enum(['version', 'board_list', 'core_list', 'lib_list', 'lib_search', 'lib_install']).optional(),
      arg: z.string().optional(),
      code: z.string().optional(),
    }),
    kind: 'inspect',
    mutates: false,
    handler: (ctx, args) => {
      const externalBlocked = guardExternalExecution(ctx);
      if (externalBlocked) return externalBlocked;
      if (args.tool === 'check_toolchains') {
        const bins = ['arduino-cli', 'python3', 'node', 'qemu-system-xtensa', 'blender'];
        const found: Record<string, string | null> = {};
        for (const b of bins) {
          const r = spawnSync('which', [b], { encoding: 'utf8', timeout: 3000 });
          found[b] = r.status === 0 ? r.stdout.trim() : null;
        }
        return ok({ toolchains: found }, `toolchains checked (${Object.values(found).filter(Boolean).length}/${bins.length} available)`);
      }
      if (args.tool === 'arduino_cli') {
        const sub = args.subcommand ?? 'version';
        let argv: string[];
        if (sub === 'version') argv = ['version'];
        else if (sub === 'board_list') argv = ['board', 'list'];
        else if (sub === 'core_list') argv = ['core', 'list'];
        else if (sub === 'lib_list') argv = ['lib', 'list'];
        else if (sub === 'lib_search') {
          const q = (args.arg ?? '').trim();
          if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/.test(q)) return fail('Provide a safe library search query in `arg`.', 'ERR_INVALID_ARGS');
          argv = ['lib', 'search', '--', q];
        } else {
          if (ctx.mode === 'guide') return fail('Guide mode cannot install libraries.', 'ERR_GUIDE_READONLY');
          const lib = (args.arg ?? '').trim();
          if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/.test(lib)) return fail('Provide a safe library name in `arg`.', 'ERR_INVALID_ARGS');
          argv = ['lib', 'install', '--', lib];
        }
        const r = spawnSync('arduino-cli', argv, { encoding: 'utf8', timeout: 45_000, maxBuffer: 2 * 1024 * 1024 });
        if (r.error) return fail(`arduino-cli failed: ${r.error.message}`, 'ERR_EXTERNAL_FAILED');
        const out = (r.stdout || '').trim().slice(0, 4000);
        const err = (r.stderr || '').trim().slice(0, 1000);
        if (r.status !== 0) return fail(`arduino-cli ${argv.join(' ')} exited ${r.status}: ${err || out}`, 'ERR_EXTERNAL_FAILED');
        return ok({ command: `arduino-cli ${argv.join(' ')}`, stdout: out, ...(err ? { stderr: err } : {}) }, `arduino-cli ${sub} ok`);
      }
      // python_calc — block in read-only guide mode, strip sensitive env vars, isolate temp dir, timeout 10s
      if (ctx.mode === 'guide') return fail('Guide mode cannot execute Python scripts.', 'ERR_GUIDE_READONLY');
      const code = (args.code ?? '').trim();
      if (!code) return fail('Provide Python code in `code`.', 'ERR_INVALID_ARGS');
      if (code.length > 8000) return fail('Python script too large (max 8000 chars).', 'ERR_INVALID_ARGS');
      const dir = mkdtempSync(join(tmpdir(), 'breadbox-py-'));
      try {
        const scriptPath = join(dir, 'calc.py');
        writeFileSync(scriptPath, code, 'utf8');
        const safeEnv: NodeJS.ProcessEnv = {
          PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
          LANG: process.env.LANG ?? 'C.UTF-8',
          LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
          HOME: dir,
          TMPDIR: dir,
        };
        const r = spawnSync('python3', ['-I', scriptPath], { cwd: dir, env: safeEnv, encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024 });
        if (r.error) return fail(`python3 failed: ${r.error.message}`, 'ERR_EXTERNAL_FAILED');
        const stdout = (r.stdout || '').trim().slice(0, 4000);
        const stderr = (r.stderr || '').trim().slice(0, 1000);
        if (r.status !== 0) return fail(`python3 exited ${r.status}: ${stderr || stdout}`, 'ERR_EXTERNAL_FAILED');
        return ok({ stdout, ...(stderr ? { stderr } : {}) }, `python_calc ok (${stdout.length} chars)`);
      } finally {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    },
  },
  {
    name: 'run_sim_rollout',
    description: 'Run a headless simulation rollout (default 3000 ms). Optionally inject digital inputs, mechanical stalls and sensor environment overrides; applies the staged arena environment (light, wind, water, temperature) and falls back to the fast AVR smoke test when no events are given.',
    parameters: {
      type: 'object',
      properties: {
        durationMs: { type: 'number' },
        inputs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              atMs: { type: 'number' },
              componentId: { type: 'string' },
              pinId: { type: 'string' },
              value: { type: 'number' },
            },
            required: ['atMs', 'componentId', 'pinId', 'value'],
          },
        },
        stalls: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              atMs: { type: 'number' },
              componentId: { type: 'string' },
              stalled: { type: 'boolean' },
            },
            required: ['atMs', 'componentId', 'stalled'],
          },
        },
        environment: {
          type: 'object',
          additionalProperties: { type: 'number' },
          description: 'Optional environment overrides for this rollout (componentId → normalized 0..1). Defaults to the staged simConfig.environment.',
        },
      },
      additionalProperties: false,
    },
    schema: z.object({
      durationMs: z.number().min(100).max(10000).optional(),
      inputs: z
        .array(z.object({ atMs: z.number(), componentId: z.string(), pinId: z.string(), value: z.number() }))
        .optional(),
      stalls: z.array(z.object({ atMs: z.number(), componentId: z.string(), stalled: z.boolean() })).optional(),
      environment: z.record(z.string(), z.number().min(0).max(1)).optional(),
    }),
    kind: 'sim',
    mutates: false,
    handler: async (ctx, args) => {
      const inputs = Array.isArray(args.inputs) ? args.inputs : [];
      const stalls = Array.isArray(args.stalls) ? args.stalls : [];
      const stagedEnv = (ctx.shadow.simConfig?.environment as Record<string, number> | undefined) ?? {};
      const environment = { ...stagedEnv, ...(args.environment ?? {}) };
      const hasEnv = Object.keys(environment).length > 0;
      const arenaEnvironment =
        (ctx.shadow.simConfig?.arena as any)?.environment ??
        (ctx.shadow.doc as any)?.build?.arena?.environment;
      if (inputs.length > 0 || stalls.length > 0 || hasEnv) {
        const durationMs = Math.min(5000, Math.max(10, Number(args.durationMs ?? 3000)));
        const tool = TOOL_MAP['run_simulation'];
        if (!tool) return fail('Simulation tool run_simulation is unavailable in the registry.', 'ERR_UNKNOWN_TOOL');
        const r: any = await tool.handler(
          { doc: ctx.shadow.doc, catalog: ctx.catalog } as any,
          {
            durationMs,
            ...(inputs.length ? { inputs } : {}),
            ...(stalls.length ? { stalls } : {}),
            ...(hasEnv ? { environment } : {}),
            ...(arenaEnvironment && typeof arenaEnvironment === 'object' ? { arenaEnvironment } : {}),
          },
        );
        if (!r.ok) {
          const diags = Array.isArray(r.data?.diagnostics) ? r.data.diagnostics : [];
          const detail = diags
            .slice(0, 4)
            .map((d: any) => `${d.file ?? ''}${d.line ? `:${d.line}` : ''} ${d.severity ?? 'error'}: ${d.message ?? ''}`.trim())
            .join(' | ');
          const errText = `${r.error ?? 'Simulation failed.'}${detail ? ` ${detail}` : ''}`;
          return {
            ok: false,
            data: r.data,
            error: errText,
            errorCode: 'ERR_SIM_FAILED',
            summary: errText,
          };
        }
        const serial = typeof r.data?.serial === 'string' ? r.data.serial : '';
        return {
          ok: true,
          data: r.data,
          error: undefined,
          errorCode: undefined,
          summary: `simulated ${durationMs} ms · serial ${serial.length} B`,
        };
      }
      const report = await runVerifiers(ctx.shadow, ctx.catalog, ['sim'], { simDurationMs: args.durationMs ?? 3000 });
      const r = report.results[0];
      return { ok: r?.pass ?? false, data: r?.data, error: r?.pass ? undefined : r?.summary, errorCode: r?.pass ? undefined : 'ERR_SIM_FAILED', summary: r?.summary };
    },
  },
  {
    name: 'load_onnx_policy',
    description: 'Stage loading a trained ONNX policy into the client WebGPU/WebGL sandbox (returned as a client action applied after the proposal is accepted/auto-applied). Call it once and finish.',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false },
    schema: z.object({ jobId: z.string().min(1) }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Google sign-in is required to use RL Studio policies.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'load_onnx_policy', jobId: args.jobId } }, `policy ${args.jobId} queued for sandbox load`);
    },
  },
  {
    name: 'submit_rl_job',
    description: 'Stage a detached backend VM RL Studio training job (requires verified email). The job is submitted by the client after the proposal is applied/auto-applied, so it will NOT appear in get_rl_job_status during this run — submit it once and finish.',
    parameters: { type: 'object', properties: { taskPreset: { type: 'string' }, totalTimesteps: { type: 'number' }, name: { type: 'string' }, prompt: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ taskPreset: z.string().optional(), totalTimesteps: z.number().optional(), name: z.string().optional(), prompt: z.string().optional() }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Sign in with Google to launch uninterrupted RL training on the backend VM.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'submit_rl_job', params: { taskPreset: args.taskPreset ?? 'obstacle_avoidance', totalTimesteps: args.totalTimesteps ?? 2048, name: args.name ?? 'Agent RL run', prompt: args.prompt } } }, 'RL training job staged');
    },
  },
  {
    name: 'stop_rl_job',
    description: 'Stop a running backend VM RL job and save the latest checkpoint (requires verified email).',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, additionalProperties: false },
    schema: z.object({ jobId: z.string().optional() }),
    kind: 'sim',
    mutates: false,
    handler: (ctx, args) => {
      if (!ctx.user?.verifiedEmail) return fail('Sign in with Google to manage backend VM RL jobs.', 'EMAIL_VERIFIED_REQUIRED');
      return ok({ clientAction: { type: 'stop_rl_job', jobId: args.jobId } }, 'RL job stop staged');
    },
  },
  {
    name: 'export_rl_mcu_weights',
    description: 'Export quantized int8 MCU C weights (policy_weights.h) into the VFS firmware project for a trained policy.',
    parameters: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false },
    schema: z.object({ jobId: z.string().min(1) }),
    kind: 'sim',
    mutates: true,
    handler: async (ctx, args) => {
      const blocked = guardMode(ctx, true);
      if (blocked) return blocked;
      if (!ctx.user?.verifiedEmail) return fail('Sign in with Google to export RL policy weights.', 'EMAIL_VERIFIED_REQUIRED');
      const base = (ctx.rlApiBaseUrl ?? '').replace(/\/$/, '');
      if (!base) {
        return fail('RL API base URL is not configured; cannot fetch policy_weights.h artifact.', 'ERR_RL_ARTIFACT_UNAVAILABLE');
      }
      const url = `${base}/api/rl/jobs/${encodeURIComponent(args.jobId)}/artifacts/policy_weights.h`;
      let content: string;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          return fail(
            `Could not fetch policy_weights.h for job "${args.jobId}" from RL API (${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}).`,
            'ERR_RL_ARTIFACT_UNAVAILABLE',
          );
        }
        content = await res.text();
      } catch (e: any) {
        return fail(
          `RL API unreachable at ${base} while fetching policy_weights.h for job "${args.jobId}": ${e?.message ?? String(e)}`,
          'ERR_RL_ARTIFACT_UNAVAILABLE',
        );
      }
      if (!content.trim()) {
        return fail(`RL API returned an empty policy_weights.h for job "${args.jobId}".`, 'ERR_RL_ARTIFACT_UNAVAILABLE');
      }
      const boardId = (ctx.shadow.doc.firmware as any).activeBoardId ?? 'board-1';
      const path = `firmware/${boardId}/include/policy_weights.h`;
      ctx.shadow.doc.firmware.files[path] = content;
      return ok({ path, bytes: content.length, jobId: args.jobId }, `exported policy_weights.h (${content.length} B) to ${path}`);
    },
  },
  // ── Verify & orchestration ─────────────────────────────────────────────────
  {
    name: 'run_verifiers',
    description: 'Run mandatory deterministic verifiers (mechanical, cad, erc, compile, sim) against the shadow workspace and return PASS/FAIL per gate.',
    parameters: { type: 'object', properties: { which: { type: 'array', items: { type: 'string' } }, simDurationMs: { type: 'number' } }, additionalProperties: false },
    schema: z.object({ which: z.array(z.enum(['mechanical', 'cad', 'erc', 'compile', 'sim'])).optional(), simDurationMs: z.number().optional() }),
    kind: 'verify',
    mutates: false,
    handler: async (ctx, args) => {
      const which = args.which ?? ['mechanical', 'cad', 'erc', 'compile', 'sim'];
      const report = await runVerifiers(ctx.shadow, ctx.catalog, which, { simDurationMs: args.simDurationMs });
      return {
        ok: report.pass,
        data: {
          pass: report.pass,
          results: report.results.map((r) => ({
            id: r.id,
            label: r.label,
            pass: r.pass,
            skipped: r.skipped,
            summary: r.summary,
            errors: r.errors,
            warnings: r.warnings,
            ...(r.data !== undefined ? { data: r.data } : {}),
            durationMs: r.durationMs,
          })),
        },
        error: report.pass ? undefined : report.errors[0],
        errorCode: report.pass ? undefined : 'ERR_VERIFIER_FAILED',
        summary: report.results.map((r) => `${r.id}:${r.pass ? 'PASS' : 'FAIL'}${r.skipped ? '(skipped)' : ''}`).join(' · '),
      };
    },
  },
  {
    name: 'update_plan',
    description: 'Update the live plan / checklist shown in the Agent Panel. Use status values: pending, active, done, failed, or skipped.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              status: {
                type: 'string',
                enum: ['pending', 'active', 'done', 'failed', 'skipped'],
                description: 'Step status: pending, active (in progress), done (completed), failed, or skipped.',
              },
            },
            required: ['title', 'status'],
          },
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
    schema: z.object({
      steps: z.array(
        z.object({
          id: z.string().optional(),
          title: z.string().min(1),
          status: z.preprocess((raw) => {
            if (typeof raw !== 'string') return raw;
            const norm = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
            if (norm === 'in_progress' || norm === 'running' || norm === 'working' || norm === 'current') return 'active';
            if (norm === 'completed' || norm === 'complete' || norm === 'finished' || norm === 'passed' || norm === 'ok') return 'done';
            if (norm === 'todo' || norm === 'queued' || norm === 'not_started' || norm === 'planned') return 'pending';
            if (norm === 'error' || norm === 'blocked') return 'failed';
            if (norm === 'cancelled' || norm === 'canceled' || norm === 'skip') return 'skipped';
            return norm;
          }, z.enum(['pending', 'active', 'done', 'failed', 'skipped'])),
        }),
      ),
    }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => {
      ctx.plan.length = 0;
      args.steps.forEach((s: any, i: number) => ctx.plan.push({ id: s.id ?? `step-${i + 1}`, title: s.title, status: s.status }));
      ctx.emit?.({ type: 'plan', plan: [...ctx.plan] });
      return ok({ plan: ctx.plan }, `plan updated (${ctx.plan.length} steps)`);
    },
  },
  {
    name: 'load_skill',
    description:
      'Load a specialist skill playbook and its scoped tools. Supports built-in skills (hardware-architect, cad-engineer, wiring-engineer, firmware-vibecoder, sim-debugger, rl-trainer) as well as bundled library and user-installed skills (see AVAILABLE SKILLS in the system prompt).',
    parameters: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'], additionalProperties: false },
    schema: z.object({ skill: z.string().min(1) }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => {
      const skill = loadSkill(args.skill);
      if (!skill) {
        const avail = listAllAvailableSkills().map((s) => String(s.id)).join(', ');
        return fail(`Unknown skill "${args.skill}". Available skills: ${avail}`, 'ERR_UNKNOWN_SKILL');
      }
      if (!ctx.skills.includes(args.skill)) ctx.skills.push(args.skill);
      ctx.emit?.({ type: 'skill', skills: [...ctx.skills] });
      return ok({ skills: ctx.skills, loaded: { id: skill.id, name: skill.name, tools: skill.tools } }, `loaded skill ${args.skill}`);
    },
  },
  {
    name: 'spawn_subagent',
    description: 'Delegate a scoped subtask to an isolated sub-agent with a fresh context window.',
    parameters: { type: 'object', properties: { task: { type: 'string' }, skill: { type: 'string' }, tools: { type: 'array', items: { type: 'string' } } }, required: ['task'], additionalProperties: false },
    schema: z.object({ task: z.string().min(1), skill: z.string().optional(), tools: z.array(z.string()).optional() }),
    kind: 'orchestrate',
    mutates: false,
    handler: (ctx, args) => ok({ delegated: true, task: args.task, skill: args.skill, note: 'Sub-agent tasks are executed by the SDK orchestrator with an isolated context window.' }, `sub-agent task queued: ${args.task.slice(0, 60)}`),
  },
  {
    name: 'ask_user_clarification',
    description:
      'Pause and ask the user a concise clarifying question when requirements are ambiguous or contradictory. When there is a discrete set of options, pass them in `choices` so the UI can render them as clickable buttons for the user to pick from.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The clarifying question to show the user.' },
        choices: {
          type: 'array',
          items: {
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { label: { type: 'string' }, description: { type: 'string' } },
                required: ['label'],
                additionalProperties: false,
              },
            ],
          },
          description: 'Optional short option labels (or {label, description} objects) the user can choose between (rendered as buttons).',
        },
        options: {
          type: 'array',
          items: {
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { label: { type: 'string' }, description: { type: 'string' } },
                required: ['label'],
                additionalProperties: false,
              },
            ],
          },
          description: 'Alias for `choices` (strings or {label, description} objects).',
        },
      },
      additionalProperties: false,
    },
    schema: z
      .object({
        question: z.string().min(1).optional(),
        // Accept plain strings or {label, description} objects (some models emit the latter).
        choices: z
          .array(z.union([z.string().min(1), z.object({ label: z.string().min(1), description: z.string().optional() })]))
          .optional(),
        // Tolerate models that name the list `options` instead of `choices`.
        options: z
          .array(z.union([z.string().min(1), z.object({ label: z.string().min(1), description: z.string().optional() })]))
          .optional(),
      })
      .refine(
        (v) =>
          !!(v.question && v.question.trim()) ||
          !!(v.choices && v.choices.length > 0) ||
          !!(v.options && v.options.length > 0),
        { message: 'Provide a question and/or at least one choice.' },
      ),
    kind: 'orchestrate',
    mutates: false,
    handler: (_ctx, args) => {
      const normalize = (raw: unknown): string[] =>
        (Array.isArray(raw) ? raw : [])
          .map((c: any) =>
            typeof c === 'string' ? c.trim() : [String(c?.label ?? '').trim(), String(c?.description ?? '').trim()].filter(Boolean).join(' — '),
          )
          .filter((c: string) => c.length > 0);
      const choices: string[] = [...normalize(args.choices), ...normalize(args.options)];
      const question = String(args.question ?? '').trim() || (choices.length > 0 ? 'Which option do you prefer?' : 'Clarification needed');
      return ok({ clarification: question, ...(choices.length > 0 ? { choices } : {}) }, `clarification requested: ${question}`);
    },
  },
  ...SCREENSHOT_TOOLS,
];

export const TOOL_BY_NAME: Record<string, AgentTool> = Object.fromEntries(AGENT_TOOLS.map((t) => [t.name, t]));
export const MUTATING_TOOL_NAMES = new Set(AGENT_TOOLS.filter((t) => t.mutates).map((t) => t.name));
