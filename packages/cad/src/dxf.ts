// SPDX-License-Identifier: AGPL-3.0-only
/**
 * 2D ASCII DXF R12 laser-cut export pipeline & structural validator.
 *
 * All coordinates and dimensions are in millimeters (mm).
 * Entities strictly use R12-compatible primitives (LINE, CIRCLE,
 * POLYLINE/VERTEX/SEQEND) so every laser cutter CAM tool and CAD viewer
 * parses them cleanly without R14+ LWPOLYLINE compatibility issues.
 *
 * NOTE: This module intentionally avoids importing `manifoldEngine.ts`
 * so it does not trigger top-level WASM initialization.
 */
import { parseBinaryStl, type RawTriangleMesh } from './dfm.js';

export const DXF_R12_ACADVER = 'AC1009';
export const DXF_INSUNITS_MM = 4;

export const DXF_MAX_ABS_COORD_MM = 10_000;
export const DXF_MIN_DIM_MM = 0.01;
export const DXF_MAX_ENTITIES = 50_000;
export const DXF_MAX_TRIANGLES = 250_000;
export const DXF_MAX_SEGMENTS = 256;
export const DXF_MAX_LAYER_NAME_LEN = 31;

export const DXF_LAYER_NAMES = {
  outerCut: 'OUTER_CUT',
  innerCut: 'INNER_CUT',
  engrave: 'ENGRAVE',
} as const;

export interface DxfLayerSpec {
  name: string;
  /** AutoCAD Color Index (ACI 1..255). Default laser convention: 1=red, 5=blue, 3=green. */
  color: number;
  lineType?: string;
}

export const DEFAULT_DXF_LAYERS: readonly DxfLayerSpec[] = [
  { name: DXF_LAYER_NAMES.outerCut, color: 1, lineType: 'CONTINUOUS' },
  { name: DXF_LAYER_NAMES.innerCut, color: 5, lineType: 'CONTINUOUS' },
  { name: DXF_LAYER_NAMES.engrave, color: 3, lineType: 'CONTINUOUS' },
] as const;

export type DxfPoint2D = [number, number];

export interface DxfLineEntity {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer?: string;
}

export interface DxfCircleEntity {
  type: 'circle';
  cx: number;
  cy: number;
  radius: number;
  layer?: string;
}

export interface DxfPolylineEntity {
  type: 'polyline';
  points: DxfPoint2D[];
  closed?: boolean;
  layer?: string;
}

export interface DxfRoundedRectEntity {
  type: 'roundedRect';
  cx: number;
  cy: number;
  width: number;
  height: number;
  cornerRadius?: number;
  layer?: string;
  segmentsPerCorner?: number;
}

export interface DxfSlotEntity {
  type: 'slot';
  cx: number;
  cy: number;
  /** Overall center-to-center + width total length in mm (>= width). */
  length: number;
  /** Slot width (end semicircle diameter) in mm. */
  width: number;
  /** Rotation angle in degrees CCW from +X axis. Default 0 (horizontal). */
  angleDeg?: number;
  layer?: string;
  segmentsPerEnd?: number;
}

export interface DxfRegularPolygonEntity {
  type: 'polygon';
  cx: number;
  cy: number;
  /** Circumradius (center to vertex) in mm. */
  radius: number;
  /** Number of sides (>= 3). */
  sides: number;
  /** Rotation angle of first vertex in degrees CCW from +X axis. Default 0. */
  angleDeg?: number;
  layer?: string;
}

export type DxfEntity =
  | DxfLineEntity
  | DxfCircleEntity
  | DxfPolylineEntity
  | DxfRoundedRectEntity
  | DxfSlotEntity
  | DxfRegularPolygonEntity;

export interface ExportDxfOptions {
  /** Additional or override layer definitions. */
  layers?: DxfLayerSpec[];
  /** Default layer when an entity omits `layer`. Default 'OUTER_CUT'. */
  defaultLayer?: string;
  /** If true, reject any coordinate outside ±DXF_MAX_ABS_COORD_MM (always enforced). */
  maxAbsCoordMm?: number;
}

export interface DxfPanelProfile {
  /** Outer perimeter contour (exported on OUTER_CUT unless overridden). */
  outer: DxfRoundedRectEntity | DxfPolylineEntity | DxfRegularPolygonEntity | DxfCircleEntity;
  /** Inner cutout entities (exported on INNER_CUT unless overridden). */
  cutouts?: DxfEntity[];
  /** Optional engraving entities (exported on ENGRAVE unless overridden). */
  engrave?: DxfEntity[];
  layers?: DxfLayerSpec[];
}

export interface DxfMountingPlateOptions {
  widthMm: number;
  heightMm: number;
  cx?: number;
  cy?: number;
  cornerRadiusMm?: number;
  /** Corner mounting hole diameter in mm. Omit or set <= 0 to skip. */
  mountingHoleDiameterMm?: number;
  /** Distance from plate edge to corner hole center in mm. */
  mountingHoleInsetMm?: number;
  /** Additional inner cutouts (fastener holes, slots, vents, etc.). */
  cutouts?: DxfEntity[];
  /** Optional engraving entities (center marks, outline guides). */
  engrave?: DxfEntity[];
  /** Add subtle crosshair ticks at plate center on ENGRAVE layer. Default false. */
  addCenterMarks?: boolean;
}

export interface SliceMeshToDxfOptions {
  /** Cutting plane height Z in mm. Defaults to mesh Z midpoint. */
  zMm?: number;
  /** Weld/endpoint matching tolerance in mm. Default 1e-3. */
  toleranceMm?: number;
  /** Attempt to stitch segments into closed polylines and classify outer/inner loops. Default true. */
  stitchLoops?: boolean;
  /** Minimum segment length in mm to keep. Default 1e-4. */
  minSegmentLengthMm?: number;
  /** Translate sliced profile so its bounding box min corner sits at (0, 0). Default false. */
  originAtMin?: boolean;
  /** Layer name for outer contours / unclosed segments. Default 'OUTER_CUT'. */
  outerLayer?: string;
  /** Layer name for inner hole contours. Default 'INNER_CUT'. */
  innerLayer?: string;
}

export interface DxfBounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface DxfValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  version?: string;
  insunits?: number;
  sections: string[];
  layers: string[];
  entityCounts: Record<string, number>;
  hasEof: boolean;
}

export interface DxfSliceResult {
  dxf: string;
  zMm: number;
  segmentCount: number;
  loopCount: number;
  unclosedSegmentCount: number;
  bounds: DxfBounds2D;
  loops: DxfPoint2D[][];
  segments: Array<[DxfPoint2D, DxfPoint2D]>;
  validation: DxfValidationResult;
}

export interface StepCapabilityOptions {
  /** Active CAD kernel backend. Default 'manifold-3d'. */
  backend?: 'manifold-3d' | 'build123d';
  /** Whether optional Python build123d worker runtime is installed and callable. */
  build123dAvailable?: boolean;
  /** Whether the optional STEP worker endpoint/process is configured. */
  workerConfigured?: boolean;
  /** Optional base64 payload to inspect for real ISO-10303-21 DATA entities. */
  stepPayloadBase64?: string;
}

export interface StepExportCapability {
  stepAvailable: boolean;
  kernel: 'manifold-3d' | 'build123d';
  mode: 'mesh-only' | 'brep';
  supportedFormats: Array<'stl' | '3mf' | 'dxf' | 'step'>;
  reason: string;
  recommendation: string;
}

const MATCHED_STEP_UNAVAILABLE_REASON =
  'Exact STEP (B-rep) export is unavailable from the manifold-3d mesh pipeline. Use STL or 3MF instead; STEP requires a B-rep kernel such as build123d.';

// DXF forbids control characters (newlines/CR/NUL inject raw group codes) and R12 table delimiters.
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SAFE_LAYER_RE = /^[A-Za-z0-9_-]{1,31}$/;
const DISALLOWED_LAYER_CHARS_RE = /[^A-Za-z0-9_-]+/g;

/**
 * Strictly assert that a layer name contains no DXF injection characters
 * (newlines, CR, NUL, control chars, table delimiters, or excessive length).
 */
export function assertSafeDxfLayerName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('DXF layer name must be a string.');
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new Error('DXF layer name contains forbidden control characters or newlines.');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('DXF layer name must not be empty.');
  }
  if (!SAFE_LAYER_RE.test(trimmed)) {
    throw new Error(
      `DXF layer name "${trimmed}" must match [A-Za-z0-9_-]{1,${DXF_MAX_LAYER_NAME_LEN}} (no spaces or special delimiters).`,
    );
  }
  return trimmed;
}

/**
 * Sanitize an arbitrary untrusted label into a single-line DXF R12-safe layer name.
 * Strips all control chars/newlines and forbidden delimiters, collapsing to `[A-Za-z0-9_-]{1,31}`.
 * Throws if no alphanumeric characters remain.
 */
export function sanitizeDxfLayerName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('DXF layer name must be a string.');
  }
  // Remove control chars (never leave raw CR/LF/NUL/ESC), then replace unsafe punctuation/whitespace with '_'.
  const stripped = raw
    .replace(/[\x00-\x1f\x7f]+/g, '_')
    .replace(DISALLOWED_LAYER_CHARS_RE, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, DXF_MAX_LAYER_NAME_LEN)
    .replace(/_+$/g, '');
  if (!stripped || !/[A-Za-z0-9]/.test(stripped)) {
    throw new Error('DXF layer name is empty after sanitization.');
  }
  return stripped;
}

function assertFiniteCoord(value: unknown, label: string, maxAbs = DXF_MAX_ABS_COORD_MM): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
  if (Math.abs(value) > maxAbs) {
    throw new Error(`${label} (${value}) exceeds ±${maxAbs} mm DXF bound.`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function assertPositiveDim(value: unknown, label: string, maxAbs = DXF_MAX_ABS_COORD_MM): number {
  const n = assertFiniteCoord(value, label, maxAbs);
  if (n < DXF_MIN_DIM_MM) {
    throw new Error(`${label} (${n}) must be at least ${DXF_MIN_DIM_MM} mm.`);
  }
  return n;
}

function assertSegments(value: number | undefined, fallback: number, label: string): number {
  const s = value ?? fallback;
  if (!Number.isInteger(s) || s < 1 || s > DXF_MAX_SEGMENTS) {
    throw new Error(`${label} must be an integer between 1 and ${DXF_MAX_SEGMENTS}.`);
  }
  return s;
}

function fmtNum(value: number, maxAbs = DXF_MAX_ABS_COORD_MM): string {
  const n = assertFiniteCoord(value, 'DXF coordinate', maxAbs);
  const rounded = Math.round(n * 1e6) / 1e6;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  // Format with fixed precision and trim trailing decimal zeros (no scientific notation for CAM tools).
  return normalized.toFixed(6).replace(/\.?0+$/, '') || '0';
}

function updateBounds(bounds: DxfBounds2D | null, x: number, y: number): DxfBounds2D {
  if (!bounds) return { minX: x, minY: y, maxX: x, maxY: y };
  return {
    minX: Math.min(bounds.minX, x),
    minY: Math.min(bounds.minY, y),
    maxX: Math.max(bounds.maxX, x),
    maxY: Math.max(bounds.maxY, y),
  };
}

/** Generate closed CCW vertices for a rectangle or rounded rectangle centered at (cx, cy). */
export function buildRoundedRectPoints(
  entity: Pick<DxfRoundedRectEntity, 'cx' | 'cy' | 'width' | 'height' | 'cornerRadius' | 'segmentsPerCorner'>,
): DxfPoint2D[] {
  const cx = assertFiniteCoord(entity.cx, 'roundedRect.cx');
  const cy = assertFiniteCoord(entity.cy, 'roundedRect.cy');
  const w = assertPositiveDim(entity.width, 'roundedRect.width');
  const h = assertPositiveDim(entity.height, 'roundedRect.height');
  const maxR = Math.min(w, h) / 2;
  const rawR = entity.cornerRadius ?? 0;
  if (typeof rawR !== 'number' || !Number.isFinite(rawR) || rawR < 0) {
    throw new Error('roundedRect.cornerRadius must be a non-negative finite number.');
  }
  const r = Math.min(rawR, maxR);
  const hw = w / 2;
  const hh = h / 2;

  if (r < DXF_MIN_DIM_MM) {
    return [
      [cx - hw, cy - hh],
      [cx + hw, cy - hh],
      [cx + hw, cy + hh],
      [cx - hw, cy + hh],
    ];
  }

  const segs = assertSegments(entity.segmentsPerCorner, 8, 'roundedRect.segmentsPerCorner');
  const corners: Array<{ x: number; y: number; startAngle: number }> = [
    { x: cx + hw - r, y: cy - hh + r, startAngle: -Math.PI / 2 },
    { x: cx + hw - r, y: cy + hh - r, startAngle: 0 },
    { x: cx - hw + r, y: cy + hh - r, startAngle: Math.PI / 2 },
    { x: cx - hw + r, y: cy - hh + r, startAngle: Math.PI },
  ];

  const pts: DxfPoint2D[] = [];
  for (const c of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = c.startAngle + (Math.PI / 2) * (i / segs);
      pts.push([c.x + Math.cos(a) * r, c.y + Math.sin(a) * r]);
    }
  }
  return pts;
}

/** Generate closed CCW vertices for a stadium / obround slot centered at (cx, cy). */
export function buildSlotPoints(
  entity: Pick<DxfSlotEntity, 'cx' | 'cy' | 'length' | 'width' | 'angleDeg' | 'segmentsPerEnd'>,
): DxfPoint2D[] {
  const cx = assertFiniteCoord(entity.cx, 'slot.cx');
  const cy = assertFiniteCoord(entity.cy, 'slot.cy');
  const width = assertPositiveDim(entity.width, 'slot.width');
  const length = assertPositiveDim(entity.length, 'slot.length');
  if (length + 1e-9 < width) {
    throw new Error(`slot.length (${length}) must be >= slot.width (${width}).`);
  }
  const angleDeg = assertFiniteCoord(entity.angleDeg ?? 0, 'slot.angleDeg', 3600);
  const segs = assertSegments(entity.segmentsPerEnd, 12, 'slot.segmentsPerEnd');

  const r = width / 2;
  const halfStraight = Math.max(0, (length - width) / 2);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotate = (lx: number, ly: number): DxfPoint2D => [
    cx + lx * cos - ly * sin,
    cy + lx * sin + ly * cos,
  ];

  const pts: DxfPoint2D[] = [];
  // Right semicircle (-pi/2 to +pi/2)
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI / 2 + Math.PI * (i / segs);
    pts.push(rotate(halfStraight + Math.cos(a) * r, Math.sin(a) * r));
  }
  // Left semicircle (+pi/2 to +3*pi/2)
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI / 2 + Math.PI * (i / segs);
    pts.push(rotate(-halfStraight + Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}

/** Generate closed CCW vertices for a regular N-gon centered at (cx, cy). */
export function buildRegularPolygonPoints(
  entity: Pick<DxfRegularPolygonEntity, 'cx' | 'cy' | 'radius' | 'sides' | 'angleDeg'>,
): DxfPoint2D[] {
  const cx = assertFiniteCoord(entity.cx, 'polygon.cx');
  const cy = assertFiniteCoord(entity.cy, 'polygon.cy');
  const radius = assertPositiveDim(entity.radius, 'polygon.radius');
  const sides = entity.sides;
  if (!Number.isInteger(sides) || sides < 3 || sides > DXF_MAX_SEGMENTS) {
    throw new Error(`polygon.sides must be an integer between 3 and ${DXF_MAX_SEGMENTS}.`);
  }
  const angleDeg = assertFiniteCoord(entity.angleDeg ?? 0, 'polygon.angleDeg', 3600);
  const startRad = (angleDeg * Math.PI) / 180;
  const pts: DxfPoint2D[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startRad + (2 * Math.PI * i) / sides;
    pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return pts;
}

function pushPair(lines: string[], code: number, value: string | number): void {
  lines.push(String(code), String(value));
}

function validateAciColor(color: number): number {
  if (!Number.isInteger(color) || color < 1 || color > 255) {
    throw new Error(`DXF layer ACI color (${color}) must be an integer between 1 and 255.`);
  }
  return color;
}

/**
 * Serialize 2D entities to a clean, standards-valid ASCII DXF R12 document.
 *
 * Uses strictly R12-compatible entities (`LINE`, `CIRCLE`, `POLYLINE`/`VERTEX`/`SEQEND`)
 * with explicit `HEADER`, `TABLES` (`LTYPE` + `LAYER`), `ENTITIES`, and `EOF`.
 */
export function exportEntitiesToDxf(entities: readonly DxfEntity[], options: ExportDxfOptions = {}): string {
  if (!Array.isArray(entities)) {
    throw new Error('DXF entities must be an array.');
  }
  if (entities.length > DXF_MAX_ENTITIES) {
    throw new Error(`DXF entity count (${entities.length}) exceeds maximum (${DXF_MAX_ENTITIES}).`);
  }

  const maxAbs = options.maxAbsCoordMm ?? DXF_MAX_ABS_COORD_MM;
  if (typeof maxAbs !== 'number' || !Number.isFinite(maxAbs) || maxAbs <= 0 || maxAbs > DXF_MAX_ABS_COORD_MM) {
    throw new Error(`maxAbsCoordMm must be in (0, ${DXF_MAX_ABS_COORD_MM}].`);
  }

  const defaultLayer = assertSafeDxfLayerName(options.defaultLayer ?? DXF_LAYER_NAMES.outerCut);

  // Build unique layer table seeded with default laser layers.
  const layerMap = new Map<string, DxfLayerSpec>();
  layerMap.set('0', { name: '0', color: 7, lineType: 'CONTINUOUS' });
  for (const spec of DEFAULT_DXF_LAYERS) {
    layerMap.set(spec.name, { ...spec, lineType: spec.lineType ?? 'CONTINUOUS' });
  }
  for (const spec of options.layers ?? []) {
    const safeName = assertSafeDxfLayerName(spec.name);
    const lineType = spec.lineType ? assertSafeDxfLayerName(spec.lineType).toUpperCase() : 'CONTINUOUS';
    layerMap.set(safeName, {
      name: safeName,
      color: validateAciColor(spec.color),
      lineType,
    });
  }

  const entityLines: string[] = [];
  let bounds: DxfBounds2D | null = null;
  let emittedCount = 0;

  const ensureLayer = (rawLayer: string | undefined): string => {
    const name = assertSafeDxfLayerName(rawLayer ?? defaultLayer);
    if (!layerMap.has(name)) {
      layerMap.set(name, { name, color: 7, lineType: 'CONTINUOUS' });
    }
    return name;
  };

  const emitPolyline = (points: readonly DxfPoint2D[], closed: boolean, layer: string): void => {
    if (points.length < (closed ? 3 : 2)) {
      throw new Error(`DXF polyline requires at least ${closed ? 3 : 2} vertices (got ${points.length}).`);
    }
    pushPair(entityLines, 0, 'POLYLINE');
    pushPair(entityLines, 8, layer);
    pushPair(entityLines, 66, 1); // vertices follow
    pushPair(entityLines, 70, closed ? 1 : 0);
    pushPair(entityLines, 10, '0');
    pushPair(entityLines, 20, '0');
    pushPair(entityLines, 30, '0');
    for (const pt of points) {
      if (!Array.isArray(pt) || pt.length !== 2) {
        throw new Error('DXF polyline vertex must be a [x, y] pair.');
      }
      const x = assertFiniteCoord(pt[0], 'vertex.x', maxAbs);
      const y = assertFiniteCoord(pt[1], 'vertex.y', maxAbs);
      bounds = updateBounds(bounds, x, y);
      pushPair(entityLines, 0, 'VERTEX');
      pushPair(entityLines, 8, layer);
      pushPair(entityLines, 10, fmtNum(x, maxAbs));
      pushPair(entityLines, 20, fmtNum(y, maxAbs));
      pushPair(entityLines, 30, '0');
    }
    pushPair(entityLines, 0, 'SEQEND');
    pushPair(entityLines, 8, layer);
    emittedCount++;
  };

  for (let i = 0; i < entities.length; i++) {
    const ent = entities[i];
    if (!ent || typeof ent !== 'object') {
      throw new Error(`DXF entity at index ${i} must be an object.`);
    }
    const layer = ensureLayer(ent.layer);
    switch (ent.type) {
      case 'line': {
        const x1 = assertFiniteCoord(ent.x1, `entities[${i}].x1`, maxAbs);
        const y1 = assertFiniteCoord(ent.y1, `entities[${i}].y1`, maxAbs);
        const x2 = assertFiniteCoord(ent.x2, `entities[${i}].x2`, maxAbs);
        const y2 = assertFiniteCoord(ent.y2, `entities[${i}].y2`, maxAbs);
        bounds = updateBounds(bounds, x1, y1);
        bounds = updateBounds(bounds, x2, y2);
        pushPair(entityLines, 0, 'LINE');
        pushPair(entityLines, 8, layer);
        pushPair(entityLines, 10, fmtNum(x1, maxAbs));
        pushPair(entityLines, 20, fmtNum(y1, maxAbs));
        pushPair(entityLines, 30, '0');
        pushPair(entityLines, 11, fmtNum(x2, maxAbs));
        pushPair(entityLines, 21, fmtNum(y2, maxAbs));
        pushPair(entityLines, 31, '0');
        emittedCount++;
        break;
      }
      case 'circle': {
        const cx = assertFiniteCoord(ent.cx, `entities[${i}].cx`, maxAbs);
        const cy = assertFiniteCoord(ent.cy, `entities[${i}].cy`, maxAbs);
        const r = assertPositiveDim(ent.radius, `entities[${i}].radius`, maxAbs);
        assertFiniteCoord(cx - r, `entities[${i}].minX`, maxAbs);
        assertFiniteCoord(cx + r, `entities[${i}].maxX`, maxAbs);
        assertFiniteCoord(cy - r, `entities[${i}].minY`, maxAbs);
        assertFiniteCoord(cy + r, `entities[${i}].maxY`, maxAbs);
        bounds = updateBounds(bounds, cx - r, cy - r);
        bounds = updateBounds(bounds, cx + r, cy + r);
        pushPair(entityLines, 0, 'CIRCLE');
        pushPair(entityLines, 8, layer);
        pushPair(entityLines, 10, fmtNum(cx, maxAbs));
        pushPair(entityLines, 20, fmtNum(cy, maxAbs));
        pushPair(entityLines, 30, '0');
        pushPair(entityLines, 40, fmtNum(r, maxAbs));
        emittedCount++;
        break;
      }
      case 'polyline': {
        emitPolyline(ent.points, ent.closed !== false, layer);
        break;
      }
      case 'roundedRect': {
        emitPolyline(buildRoundedRectPoints(ent), true, layer);
        break;
      }
      case 'slot': {
        emitPolyline(buildSlotPoints(ent), true, layer);
        break;
      }
      case 'polygon': {
        emitPolyline(buildRegularPolygonPoints(ent), true, layer);
        break;
      }
      default: {
        throw new Error(`Unsupported DXF entity type "${String((ent as { type?: unknown }).type)}".`);
      }
    }
  }

  if (emittedCount > DXF_MAX_ENTITIES) {
    throw new Error(`Emitted DXF entity count (${emittedCount}) exceeds maximum (${DXF_MAX_ENTITIES}).`);
  }

  const extMinX = bounds ? bounds.minX : 0;
  const extMinY = bounds ? bounds.minY : 0;
  const extMaxX = bounds ? bounds.maxX : 0;
  const extMaxY = bounds ? bounds.maxY : 0;

  const out: string[] = [];

  // HEADER section
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'HEADER');
  pushPair(out, 9, '$ACADVER');
  pushPair(out, 1, DXF_R12_ACADVER);
  pushPair(out, 9, '$INSUNITS');
  pushPair(out, 70, DXF_INSUNITS_MM);
  pushPair(out, 9, '$EXTMIN');
  pushPair(out, 10, fmtNum(extMinX, maxAbs));
  pushPair(out, 20, fmtNum(extMinY, maxAbs));
  pushPair(out, 30, '0');
  pushPair(out, 9, '$EXTMAX');
  pushPair(out, 10, fmtNum(extMaxX, maxAbs));
  pushPair(out, 20, fmtNum(extMaxY, maxAbs));
  pushPair(out, 30, '0');
  pushPair(out, 0, 'ENDSEC');

  // TABLES section (LTYPE + LAYER)
  const layers = Array.from(layerMap.values());
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'TABLES');

  pushPair(out, 0, 'TABLE');
  pushPair(out, 2, 'LTYPE');
  pushPair(out, 70, 1);
  pushPair(out, 0, 'LTYPE');
  pushPair(out, 2, 'CONTINUOUS');
  pushPair(out, 70, 0);
  pushPair(out, 3, 'Solid line');
  pushPair(out, 72, 65);
  pushPair(out, 73, 0);
  pushPair(out, 40, '0');
  pushPair(out, 0, 'ENDTAB');

  pushPair(out, 0, 'TABLE');
  pushPair(out, 2, 'LAYER');
  pushPair(out, 70, layers.length);
  for (const layer of layers) {
    pushPair(out, 0, 'LAYER');
    pushPair(out, 2, layer.name);
    pushPair(out, 70, 0);
    pushPair(out, 62, layer.color);
    pushPair(out, 6, layer.lineType ?? 'CONTINUOUS');
  }
  pushPair(out, 0, 'ENDTAB');
  pushPair(out, 0, 'ENDSEC');

  // ENTITIES section
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'ENTITIES');
  out.push(...entityLines);
  pushPair(out, 0, 'ENDSEC');

  // EOF marker
  pushPair(out, 0, 'EOF');

  return out.join('\n') + '\n';
}

/**
 * Export a 2D laser-cut panel profile with outer perimeter (`OUTER_CUT`),
 * inner cutouts (`INNER_CUT`), and optional engraving (`ENGRAVE`).
 */
export function exportPanelProfileToDxf(profile: DxfPanelProfile): string {
  const entities: DxfEntity[] = [];
  entities.push({ ...profile.outer, layer: profile.outer.layer ?? DXF_LAYER_NAMES.outerCut });
  for (const cut of profile.cutouts ?? []) {
    entities.push({ ...cut, layer: cut.layer ?? DXF_LAYER_NAMES.innerCut });
  }
  for (const mark of profile.engrave ?? []) {
    entities.push({ ...mark, layer: mark.layer ?? DXF_LAYER_NAMES.engrave });
  }
  return exportEntitiesToDxf(entities, { layers: profile.layers });
}

/**
 * Convenience builder for a rectangular/rounded-corner mounting plate DXF
 * with optional corner mounting holes, custom cutouts, and center engraving marks.
 */
export function exportMountingPlateToDxf(options: DxfMountingPlateOptions): string {
  const width = assertPositiveDim(options.widthMm, 'plate.widthMm');
  const height = assertPositiveDim(options.heightMm, 'plate.heightMm');
  const cx = assertFiniteCoord(options.cx ?? width / 2, 'plate.cx');
  const cy = assertFiniteCoord(options.cy ?? height / 2, 'plate.cy');
  const cornerRadius = options.cornerRadiusMm ?? 0;

  const cutouts: DxfEntity[] = [...(options.cutouts ?? [])];
  const holeDia = options.mountingHoleDiameterMm ?? 0;
  if (holeDia > 0) {
    assertPositiveDim(holeDia, 'plate.mountingHoleDiameterMm');
    const r = holeDia / 2;
    const inset = options.mountingHoleInsetMm ?? Math.max(r * 2, cornerRadius > 0 ? cornerRadius : r * 2);
    assertPositiveDim(inset, 'plate.mountingHoleInsetMm');
    if (inset * 2 >= width || inset * 2 >= height) {
      throw new Error(
        `mountingHoleInsetMm (${inset}) is too large for ${width}x${height} mm plate.`,
      );
    }
    const dx = width / 2 - inset;
    const dy = height / 2 - inset;
    cutouts.push(
      { type: 'circle', cx: cx - dx, cy: cy - dy, radius: r, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'circle', cx: cx + dx, cy: cy - dy, radius: r, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'circle', cx: cx + dx, cy: cy + dy, radius: r, layer: DXF_LAYER_NAMES.innerCut },
      { type: 'circle', cx: cx - dx, cy: cy + dy, radius: r, layer: DXF_LAYER_NAMES.innerCut },
    );
  }

  const engrave: DxfEntity[] = [...(options.engrave ?? [])];
  if (options.addCenterMarks) {
    const arm = Math.min(width, height, 20) * 0.15;
    if (arm >= DXF_MIN_DIM_MM) {
      engrave.push(
        { type: 'line', x1: cx - arm, y1: cy, x2: cx + arm, y2: cy, layer: DXF_LAYER_NAMES.engrave },
        { type: 'line', x1: cx, y1: cy - arm, x2: cx, y2: cy + arm, layer: DXF_LAYER_NAMES.engrave },
      );
    }
  }

  return exportPanelProfileToDxf({
    outer: {
      type: 'roundedRect',
      cx,
      cy,
      width,
      height,
      cornerRadius,
      layer: DXF_LAYER_NAMES.outerCut,
    },
    cutouts,
    engrave,
  });
}

function pointKey(pt: DxfPoint2D, invTol: number): string {
  const qx = Math.round(pt[0] * invTol);
  const qy = Math.round(pt[1] * invTol);
  return `${qx},${qy}`;
}

function signedPolygonArea(pts: readonly DxfPoint2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function pointInPolygon(pt: DxfPoint2D, poly: readonly DxfPoint2D[]): boolean {
  let inside = false;
  const [px, py] = pt;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersects = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-18) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function intersectTriWithZPlane(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  z: number,
): [DxfPoint2D, DxfPoint2D] | null {
  const da = a[2] - z;
  const db = b[2] - z;
  const dc = c[2] - z;

  const hits: DxfPoint2D[] = [];
  const edges: Array<[readonly number[], readonly number[], number, number]> = [
    [a, b, da, db],
    [b, c, db, dc],
    [c, a, dc, da],
  ];

  const eps = 1e-9;
  // Skip triangles completely coplanar with the cut plane to avoid emitting interior face diagonals.
  if (Math.abs(da) <= eps && Math.abs(db) <= eps && Math.abs(dc) <= eps) {
    return null;
  }

  for (const [p0, p1, d0, d1] of edges) {
    if (Math.abs(d0) <= eps && Math.abs(d1) <= eps) {
      return [
        [p0[0], p0[1]],
        [p1[0], p1[1]],
      ];
    }
    if (Math.abs(d0) <= eps) {
      hits.push([p0[0], p0[1]]);
    } else if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
      const t = d0 / (d0 - d1);
      hits.push([p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])]);
    }
  }

  // Deduplicate close intersection points (e.g., plane passing right through a vertex).
  const unique: DxfPoint2D[] = [];
  for (const h of hits) {
    if (!unique.some((u) => Math.hypot(u[0] - h[0], u[1] - h[1]) <= 1e-7)) {
      unique.push(h);
    }
  }
  if (unique.length < 2) return null;
  return [unique[0], unique[1]];
}

function stitchSegmentsIntoLoops(
  segments: ReadonlyArray<[DxfPoint2D, DxfPoint2D]>,
  tol: number,
): { loops: DxfPoint2D[][]; unclosed: Array<[DxfPoint2D, DxfPoint2D]> } {
  const invTol = 1 / Math.max(1e-6, tol);
  const adj = new Map<string, number[]>();
  const used = new Uint8Array(segments.length);

  const addAdj = (k: string, segIdx: number) => {
    const list = adj.get(k);
    if (list) list.push(segIdx);
    else adj.set(k, [segIdx]);
  };

  const keys: Array<[string, string]> = segments.map(([p0, p1], idx) => {
    const k0 = pointKey(p0, invTol);
    const k1 = pointKey(p1, invTol);
    addAdj(k0, idx);
    addAdj(k1, idx);
    return [k0, k1];
  });

  const loops: DxfPoint2D[][] = [];

  for (let startIdx = 0; startIdx < segments.length; startIdx++) {
    if (used[startIdx]) continue;
    // Try tracing a closed loop starting from startIdx.
    const chain: DxfPoint2D[] = [segments[startIdx][0]];
    const startKey = keys[startIdx][0];
    let currKey = keys[startIdx][1];
    const currPts: number[] = [startIdx];
    used[startIdx] = 1;
    chain.push(segments[startIdx][1]);

    let closed = false;
    while (currKey !== startKey) {
      const neighbors = adj.get(currKey) ?? [];
      let nextSeg = -1;
      for (const nIdx of neighbors) {
        if (!used[nIdx]) {
          nextSeg = nIdx;
          break;
        }
      }
      if (nextSeg === -1) break;
      used[nextSeg] = 1;
      currPts.push(nextSeg);
      const [k0, k1] = keys[nextSeg];
      if (k0 === currKey) {
        chain.push(segments[nextSeg][1]);
        currKey = k1;
      } else {
        chain.push(segments[nextSeg][0]);
        currKey = k0;
      }
      if (currKey === startKey) {
        closed = true;
        break;
      }
    }

    if (closed && chain.length >= 4) {
      // Remove duplicate closing point because DXF closed polyline closes implicitly.
      chain.pop();
      loops.push(chain);
    } else {
      // Roll back so unclosed segments are emitted individually.
      for (const idx of currPts) used[idx] = 0;
    }
  }

  const unclosed: Array<[DxfPoint2D, DxfPoint2D]> = [];
  for (let i = 0; i < segments.length; i++) {
    if (!used[i]) unclosed.push(segments[i]);
  }
  return { loops, unclosed };
}

/**
 * Project a horizontal Z-plane cross-section of a RawTriangleMesh or binary STL
 * into a clean, standards-valid ASCII DXF R12 document.
 *
 * When `stitchLoops` is enabled (default), connected edges are assembled into
 * closed `POLYLINE` contours and classified by nesting depth: outer contours on
 * `OUTER_CUT`, interior holes on `INNER_CUT`.
 */
export function sliceMeshToDxf(
  input: RawTriangleMesh | Buffer | Uint8Array | string,
  options: SliceMeshToDxfOptions = {},
): DxfSliceResult {
  const mesh: RawTriangleMesh =
    input && typeof input === 'object' && 'verts' in input && 'tris' in input
      ? (input as RawTriangleMesh)
      : parseBinaryStl(input as Buffer | Uint8Array | string);

  if (!Array.isArray(mesh.verts) || !Array.isArray(mesh.tris) || mesh.tris.length === 0) {
    throw new Error('Cannot slice an empty triangle mesh.');
  }
  if (mesh.tris.length > DXF_MAX_TRIANGLES) {
    throw new Error(`Mesh triangle count (${mesh.tris.length}) exceeds maximum (${DXF_MAX_TRIANGLES}).`);
  }

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of mesh.verts) {
    if (!Array.isArray(v) || v.length < 3) {
      throw new Error('Invalid mesh vertex (expected [x, y, z]).');
    }
    assertFiniteCoord(v[0], 'mesh.vertex.x');
    assertFiniteCoord(v[1], 'mesh.vertex.y');
    const vz = assertFiniteCoord(v[2], 'mesh.vertex.z');
    if (vz < minZ) minZ = vz;
    if (vz > maxZ) maxZ = vz;
  }

  const zMm =
    options.zMm !== undefined
      ? assertFiniteCoord(options.zMm, 'slice.zMm')
      : (minZ + maxZ) / 2;
  const tol = options.toleranceMm ?? 1e-3;
  if (typeof tol !== 'number' || !Number.isFinite(tol) || tol <= 0) {
    throw new Error('slice.toleranceMm must be a positive finite number.');
  }
  const minSegLen = options.minSegmentLengthMm ?? 1e-4;
  if (typeof minSegLen !== 'number' || !Number.isFinite(minSegLen) || minSegLen < 0) {
    throw new Error('slice.minSegmentLengthMm must be a non-negative finite number.');
  }

  const outerLayer = assertSafeDxfLayerName(options.outerLayer ?? DXF_LAYER_NAMES.outerCut);
  const innerLayer = assertSafeDxfLayerName(options.innerLayer ?? DXF_LAYER_NAMES.innerCut);

  const rawSegments: Array<[DxfPoint2D, DxfPoint2D]> = [];
  const seenSegs = new Set<string>();
  const invTol = 1 / Math.max(1e-6, tol);

  for (const tri of mesh.tris) {
    const a = mesh.verts[tri[0]];
    const b = mesh.verts[tri[1]];
    const c = mesh.verts[tri[2]];
    if (!a || !b || !c) {
      throw new Error('Mesh triangle references out-of-bounds vertex index.');
    }
    const seg = intersectTriWithZPlane(a, b, c, zMm);
    if (!seg) continue;
    const len = Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]);
    if (len <= minSegLen) continue;

    // Deduplicate undirected segments arising from coplanar/shared edges.
    const k0 = pointKey(seg[0], invTol);
    const k1 = pointKey(seg[1], invTol);
    const edgeKey = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
    if (seenSegs.has(edgeKey)) continue;
    seenSegs.add(edgeKey);
    rawSegments.push(seg);
  }

  if (rawSegments.length === 0) {
    throw new Error(`No mesh geometry intersects plane Z = ${zMm} mm (mesh Z span: [${minZ}, ${maxZ}] mm).`);
  }

  let bounds: DxfBounds2D | null = null;
  for (const [p0, p1] of rawSegments) {
    bounds = updateBounds(bounds, p0[0], p0[1]);
    bounds = updateBounds(bounds, p1[0], p1[1]);
  }
  const shiftX = options.originAtMin && bounds ? -bounds.minX : 0;
  const shiftY = options.originAtMin && bounds ? -bounds.minY : 0;

  const segments: Array<[DxfPoint2D, DxfPoint2D]> =
    shiftX !== 0 || shiftY !== 0
      ? rawSegments.map(([p0, p1]) => [
          [p0[0] + shiftX, p0[1] + shiftY],
          [p1[0] + shiftX, p1[1] + shiftY],
        ])
      : rawSegments;

  const finalBounds: DxfBounds2D = {
    minX: (bounds as DxfBounds2D).minX + shiftX,
    minY: (bounds as DxfBounds2D).minY + shiftY,
    maxX: (bounds as DxfBounds2D).maxX + shiftX,
    maxY: (bounds as DxfBounds2D).maxY + shiftY,
  };

  const entities: DxfEntity[] = [];
  let loops: DxfPoint2D[][] = [];
  let unclosed: Array<[DxfPoint2D, DxfPoint2D]> = segments;

  if (options.stitchLoops !== false) {
    const stitched = stitchSegmentsIntoLoops(segments, tol);
    loops = stitched.loops;
    unclosed = stitched.unclosed;

    // Classify outer vs inner contour by point-in-polygon nesting parity.
    const areas = loops.map((poly) => Math.abs(signedPolygonArea(poly)));
    for (let i = 0; i < loops.length; i++) {
      let depth = 0;
      const sample = loops[i][0];
      for (let j = 0; j < loops.length; j++) {
        if (i === j || areas[j] <= areas[i]) continue;
        if (pointInPolygon(sample, loops[j])) depth++;
      }
      entities.push({
        type: 'polyline',
        points: loops[i],
        closed: true,
        layer: depth % 2 === 1 ? innerLayer : outerLayer,
      });
    }
  }

  for (const [p0, p1] of unclosed) {
    entities.push({
      type: 'line',
      x1: p0[0],
      y1: p0[1],
      x2: p1[0],
      y2: p1[1],
      layer: outerLayer,
    });
  }

  const dxf = exportEntitiesToDxf(entities);
  const validation = validateDxf(dxf);

  return {
    dxf,
    zMm,
    segmentCount: segments.length,
    loopCount: loops.length,
    unclosedSegmentCount: unclosed.length,
    bounds: finalBounds,
    loops,
    segments,
    validation,
  };
}

/**
 * Validate structural integrity of an ASCII DXF R12 document:
 * balanced SECTION/ENDSEC, TABLE/ENDTAB, POLYLINE/VERTEX/SEQEND,
 * valid integer group codes, finite numeric values, safe layer names,
 * required R12 headers (`$ACADVER`, `$INSUNITS`), and clean `EOF`.
 */
export function validateDxf(text: string): DxfValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sections: string[] = [];
  const entityCounts: Record<string, number> = {};
  const declaredLayers = new Set<string>(['0']);
  const usedLayers = new Set<string>();

  if (typeof text !== 'string' || text.length === 0) {
    return {
      valid: false,
      errors: ['DXF content is empty.'],
      warnings,
      sections,
      layers: [],
      entityCounts,
      hasEof: false,
    };
  }

  // Reject binary/control characters other than CR, LF.
  if (/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
    errors.push('DXF contains forbidden control characters.');
  }

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length % 2 !== 0) {
    errors.push(`DXF must contain an even number of lines (group code/value pairs); got ${lines.length}.`);
  }

  let version: string | undefined;
  let insunits: number | undefined;
  let currentSection: string | null = null;
  let currentTable: string | null = null;
  let lastHeaderVar: string | null = null;
  let inLayerEntry = false;
  let inPolyline = false;
  let polylineVertexCount = 0;
  let hasEof = false;
  let sawPostEofContent = false;

  const isNumericCode = (code: number): boolean =>
    (code >= 10 && code <= 59) || (code >= 140 && code <= 147);

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const rawCode = lines[i].trim();
    const rawVal = lines[i + 1];
    const val = rawVal.trim();

    if (!/^-?\d+$/.test(rawCode)) {
      errors.push(`Invalid DXF group code "${rawCode}" at line ${i + 1}.`);
      continue;
    }
    const code = Number(rawCode);
    if (code < 0 || code > 1071) {
      errors.push(`DXF group code ${code} out of range at line ${i + 1}.`);
    }

    if (hasEof) {
      sawPostEofContent = true;
      continue;
    }

    if (code === 0 && val === 'EOF') {
      hasEof = true;
      if (currentSection !== null) {
        errors.push(`Unclosed SECTION "${currentSection}" before EOF.`);
      }
      continue;
    }

    if (code === 0 && val === 'SECTION') {
      if (currentSection !== null) {
        errors.push(`Nested SECTION inside "${currentSection}" at line ${i + 1}.`);
      }
      currentSection = '__PENDING__';
      lastHeaderVar = null;
      continue;
    }

    if (currentSection === '__PENDING__') {
      if (code === 2) {
        currentSection = val;
        sections.push(val);
      } else {
        errors.push(`Expected group code 2 section name after SECTION at line ${i + 1}.`);
        currentSection = 'UNKNOWN';
      }
      continue;
    }

    if (code === 0 && val === 'ENDSEC') {
      if (currentSection === null) {
        errors.push(`Unexpected ENDSEC outside any SECTION at line ${i + 1}.`);
      } else {
        if (currentTable !== null) {
          errors.push(`Unclosed TABLE "${currentTable}" in section "${currentSection}".`);
          currentTable = null;
        }
        if (inPolyline) {
          errors.push(`Unclosed POLYLINE before ENDSEC at line ${i + 1}.`);
          inPolyline = false;
        }
        currentSection = null;
        inLayerEntry = false;
        lastHeaderVar = null;
      }
      continue;
    }

    if (currentSection === null) {
      errors.push(`Unexpected group (${code}, "${val}") outside SECTION at line ${i + 1}.`);
      continue;
    }

    if (currentSection === 'HEADER') {
      if (code === 9) {
        lastHeaderVar = val;
      } else if (lastHeaderVar === '$ACADVER' && code === 1) {
        version = val;
      } else if (lastHeaderVar === '$INSUNITS' && code === 70) {
        const parsed = Number(val);
        if (Number.isInteger(parsed)) insunits = parsed;
        else errors.push(`Invalid $INSUNITS integer "${val}".`);
      } else if (isNumericCode(code)) {
        const n = Number(val);
        if (!Number.isFinite(n)) {
          errors.push(`Non-finite numeric value "${val}" for group code ${code} at line ${i + 2}.`);
        }
      }
    } else if (currentSection === 'TABLES') {
      if (code === 0 && val === 'TABLE') {
        if (currentTable !== null) {
          errors.push(`Nested TABLE inside "${currentTable}" at line ${i + 1}.`);
        }
        currentTable = '__PENDING__';
      } else if (currentTable === '__PENDING__' && code === 2) {
        currentTable = val;
      } else if (code === 0 && val === 'ENDTAB') {
        if (currentTable === null) {
          errors.push(`Unexpected ENDTAB outside TABLE at line ${i + 1}.`);
        }
        currentTable = null;
        inLayerEntry = false;
      } else if (currentTable === 'LAYER') {
        if (code === 0 && val === 'LAYER') {
          inLayerEntry = true;
        } else if (inLayerEntry && code === 2) {
          if (!SAFE_LAYER_RE.test(val)) {
            errors.push(`Unsafe or invalid layer name "${val}" in LAYER table.`);
          } else {
            declaredLayers.add(val);
          }
        }
      }
    } else if (currentSection === 'ENTITIES') {
      if (code === 0) {
        entityCounts[val] = (entityCounts[val] ?? 0) + 1;
        if (val === 'POLYLINE') {
          if (inPolyline) errors.push(`Nested POLYLINE at line ${i + 1}.`);
          inPolyline = true;
          polylineVertexCount = 0;
        } else if (val === 'VERTEX') {
          if (!inPolyline) errors.push(`Orphan VERTEX outside POLYLINE at line ${i + 1}.`);
          else polylineVertexCount++;
        } else if (val === 'SEQEND') {
          if (!inPolyline) errors.push(`Orphan SEQEND outside POLYLINE at line ${i + 1}.`);
          else {
            if (polylineVertexCount < 2) {
              errors.push(`POLYLINE closed with only ${polylineVertexCount} vertex/vertices.`);
            }
            inPolyline = false;
          }
        } else if (inPolyline) {
          errors.push(`Unexpected entity "${val}" inside open POLYLINE at line ${i + 1}.`);
        }
      } else if (code === 8) {
        if (!SAFE_LAYER_RE.test(val)) {
          errors.push(`Unsafe or invalid entity layer reference "${val}" at line ${i + 2}.`);
        } else {
          usedLayers.add(val);
        }
      } else if (isNumericCode(code)) {
        const n = Number(val);
        if (!Number.isFinite(n)) {
          errors.push(`Non-finite numeric value "${val}" for group code ${code} at line ${i + 2}.`);
        }
      }
    }
  }

  if (sawPostEofContent) {
    errors.push('Unexpected content found after EOF marker.');
  }
  if (!hasEof) {
    errors.push('Missing terminating EOF marker.');
  }
  if (currentSection !== null) {
    errors.push(`Unclosed SECTION "${currentSection}".`);
  }
  if (inPolyline) {
    errors.push('Unclosed POLYLINE (missing SEQEND).');
  }
  for (const required of ['HEADER', 'TABLES', 'ENTITIES']) {
    if (!sections.includes(required)) {
      errors.push(`Missing required DXF section "${required}".`);
    }
  }
  if (version !== DXF_R12_ACADVER) {
    warnings.push(`Expected $ACADVER "${DXF_R12_ACADVER}" (R12), got "${version ?? 'missing'}".`);
  }
  if (insunits !== DXF_INSUNITS_MM) {
    warnings.push(`Expected $INSUNITS ${DXF_INSUNITS_MM} (mm), got "${insunits ?? 'missing'}".`);
  }
  for (const used of usedLayers) {
    if (!declaredLayers.has(used)) {
      warnings.push(`Layer "${used}" is used in ENTITIES without an explicit LAYER table entry.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    ...(version !== undefined ? { version } : {}),
    ...(insunits !== undefined ? { insunits } : {}),
    sections,
    layers: Array.from(declaredLayers),
    entityCounts,
    hasEof,
  };
}

function looksLikeRealStepPayload(stepBase64: string | undefined): boolean {
  if (typeof stepBase64 !== 'string' || !stepBase64.trim()) return false;
  let text = '';
  try {
    text = typeof Buffer !== 'undefined'
      ? Buffer.from(stepBase64, 'base64').toString('utf8')
      : atob(stepBase64);
  } catch {
    return false;
  }
  return (
    text.includes('ISO-10303-21;') &&
    /\bDATA\s*;/.test(text) &&
    /^#\d+\s*=/m.test(text) &&
    text.includes('END-ISO-10303-21;')
  );
}

/**
 * Honestly report B-rep STEP export capability for the current CAD runtime.
 * Default `manifold-3d` is a mesh-only boolean kernel (STL/3MF/DXF);
 * exact B-rep STEP requires an optional `build123d` worker.
 */
export function describeStepExportCapability(
  options: StepCapabilityOptions = {},
): StepExportCapability {
  const backend = options.backend ?? 'manifold-3d';
  const build123dReady = backend === 'build123d' && options.build123dAvailable === true;

  if (options.stepPayloadBase64 !== undefined) {
    if (looksLikeRealStepPayload(options.stepPayloadBase64)) {
      return {
        stepAvailable: true,
        kernel: 'build123d',
        mode: 'brep',
        supportedFormats: ['stl', '3mf', 'dxf', 'step'],
        reason: 'Verified ISO-10303-21 STEP B-rep payload contains geometry DATA entities.',
        recommendation: 'Use STEP for CAD import/CNC CAM, STL/3MF for 3D printing, and DXF for 2D laser cutting.',
      };
    }
    return {
      stepAvailable: false,
      kernel: backend,
      mode: backend === 'build123d' ? 'brep' : 'mesh-only',
      supportedFormats: ['stl', '3mf', 'dxf'],
      reason:
        'Provided STEP payload is empty or lacks valid ISO-10303-21 DATA entities. Refusing to claim STEP export.',
      recommendation: 'Export STL/3MF for 3D printing or DXF R12 for 2D laser cutting.',
    };
  }

  if (build123dReady && options.workerConfigured !== false) {
    return {
      stepAvailable: true,
      kernel: 'build123d',
      mode: 'brep',
      supportedFormats: ['stl', '3mf', 'dxf', 'step'],
      reason: 'Optional Python build123d B-rep worker is available and configured for exact STEP export.',
      recommendation: 'Verify generated STEP payloads contain ISO-10303-21 DATA entities before download.',
    };
  }

  if (backend === 'build123d') {
    return {
      stepAvailable: false,
      kernel: 'build123d',
      mode: 'brep',
      supportedFormats: ['stl', '3mf', 'dxf'],
      reason:
        options.build123dAvailable === false
          ? 'build123d backend selected, but the optional Python build123d worker is not installed or unavailable.'
          : 'build123d backend selected, but the optional STEP worker is not configured.',
      recommendation: 'Install/configure the optional build123d worker, or use STL/3MF/DXF from manifold-3d.',
    };
  }

  return {
    stepAvailable: false,
    kernel: 'manifold-3d',
    mode: 'mesh-only',
    supportedFormats: ['stl', '3mf', 'dxf'],
    reason: MATCHED_STEP_UNAVAILABLE_REASON,
    recommendation:
      'Use STL or 3MF for 3D printing and DXF R12 for 2D laser cutting; enable the optional build123d worker only when exact B-rep STEP is required.',
  };
}
