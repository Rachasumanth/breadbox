import type { ComponentInstance, Part, ProjectDoc, Vec3 } from '../types';

export type ExplodeMode = 'radial' | 'axial' | 'layered';
export type CutawayAxis = 'x' | 'y' | 'z';

export type SubsystemLayer =
  | 'baseplate'
  | 'standoffs'
  | 'battery'
  | 'controller'
  | 'sensors'
  | 'actuators'
  | 'lid';

export type AssemblyStage =
  | 'mechanical-base'
  | 'standoffs'
  | 'power-controller'
  | 'sensors-actuators'
  | 'wiring'
  | 'lid';

export const DEFAULT_MAX_EXPLODE_MM = 120;
export const DEFAULT_LAYER_STEP_MM = 22;
export const DEFAULT_RADIAL_SCALE_MM = 60;

export const SUBSYSTEM_LAYERS: readonly SubsystemLayer[] = [
  'baseplate',
  'standoffs',
  'battery',
  'controller',
  'sensors',
  'actuators',
  'lid',
] as const;

export const ASSEMBLY_STAGE_ORDER: readonly AssemblyStage[] = [
  'mechanical-base',
  'standoffs',
  'power-controller',
  'sensors-actuators',
  'wiring',
  'lid',
] as const;

const LAYER_RANK: Record<SubsystemLayer, number> = {
  baseplate: -2,
  standoffs: -1,
  battery: 0,
  controller: 1,
  sensors: 2,
  actuators: 3,
  lid: 4,
};

const STAGE_META: Record<
  AssemblyStage,
  { title: string; instruction: (count: number) => string; durationMs: number }
> = {
  'mechanical-base': {
    title: 'Baseplate & chassis',
    instruction: (n) =>
      `Place the ${n} structural base ${n === 1 ? 'part' : 'parts'} flat on the workbench with mounting holes aligned.`,
    durationMs: 1400,
  },
  standoffs: {
    title: 'Standoffs & spacers',
    instruction: (n) =>
      `Thread the ${n} ${n === 1 ? 'standoff' : 'standoffs'} into the baseplate bosses to establish PCB clearance.`,
    durationMs: 1200,
  },
  'power-controller': {
    title: 'Power & controller',
    instruction: (n) =>
      `Mount the ${n} power and controller ${n === 1 ? 'module' : 'modules'} onto the standoffs and seat fasteners hand-tight.`,
    durationMs: 1600,
  },
  'sensors-actuators': {
    title: 'Sensors & actuators',
    instruction: (n) =>
      `Install the ${n} sensor and actuator ${n === 1 ? 'module' : 'modules'} into their brackets and verify orientation.`,
    durationMs: 1700,
  },
  wiring: {
    title: 'Wiring harness',
    instruction: (n) =>
      `Route and terminate all ${n} ${n === 1 ? 'wire' : 'wires'}, checking polarity on power and ground rails before powering on.`,
    durationMs: 1800,
  },
  lid: {
    title: 'Enclosure lid',
    instruction: (n) =>
      `Lower the ${n} top enclosure ${n === 1 ? 'cover' : 'covers'} into place without pinching any leads and secure.`,
    durationMs: 1400,
  },
};

export interface CadPartEntry {
  id: string;
  kind: string;
  name?: string;
  position: Vec3;
  size?: Vec3;
  parentId?: string;
  layer?: SubsystemLayer;
}

export interface BoundingBox3D {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
}

export interface CutawayState {
  enabled: boolean;
  axis: CutawayAxis;
  /** Normalized position along the active axis bounds in [0, 1]. */
  position: number;
  /** When false, keeps p[axis] <= cutCoord (normal points -axis). When true, keeps p[axis] >= cutCoord (normal points +axis). */
  flipped: boolean;
}

export interface CutawayPlaneDescriptor {
  enabled: boolean;
  axis: CutawayAxis;
  position: number;
  flipped: boolean;
  cutCoordMm: number;
  /** Unit normal compatible with THREE.Plane(normal, constant). */
  normal: Vec3;
  /** Signed constant compatible with THREE.Plane(normal, constant): normal · p + constant >= 0 is kept. */
  constant: number;
}

export interface ExplodedItemTransform {
  id: string;
  source: 'component' | 'cad';
  label: string;
  layer: SubsystemLayer;
  parentId?: string;
  basePosition: Vec3;
  /** Exploded offset relative to parent (equals worldOffset for root items). */
  localOffset: Vec3;
  /** Cumulative world exploded offset including parent offsets, bounded by maxDistanceMm. */
  worldOffset: Vec3;
  /** Final position: basePosition + worldOffset. */
  explodedPosition: Vec3;
  /** Euclidean magnitude of worldOffset in mm. */
  distanceMm: number;
}

export interface ExplodedViewResult {
  mode: ExplodeMode;
  rawFactor: number;
  easedFactor: number;
  maxDistanceMm: number;
  center: Vec3;
  bounds: BoundingBox3D;
  items: Record<string, ExplodedItemTransform>;
  orderedIds: string[];
}

export interface ExplodeOptions {
  mode?: ExplodeMode;
  maxDistanceMm?: number;
  cadParts?: CadPartEntry[];
  layerOverrides?: Record<string, SubsystemLayer>;
  parentOverrides?: Record<string, string>;
  layerStepMm?: number;
  radialScaleMm?: number;
}

export interface AssemblyStep {
  index: number;
  stage: AssemblyStage;
  title: string;
  instruction: string;
  itemIds: string[];
  wireIds: string[];
  visibleItemIds: string[];
  /** Suggested explode factor at this step (monotonically decreasing from 1 -> 0). */
  explodeFactor: number;
  durationMs: number;
}

export interface AssemblyItemPlaybackState {
  visible: boolean;
  active: boolean;
  opacity: number;
  settleProgress: number;
}

export interface AssemblyWirePlaybackState {
  visible: boolean;
  active: boolean;
  opacity: number;
}

export interface AssemblyPlaybackFrame {
  stepIndex: number;
  stepProgress: number;
  easedProgress: number;
  overallProgress: number;
  explodeFactor: number;
  itemVisibility: Record<string, AssemblyItemPlaybackState>;
  wireVisibility: Record<string, AssemblyWirePlaybackState>;
}

export interface AssemblyState {
  explodeFactor: number;
  mode: ExplodeMode;
  cutaway: CutawayState;
  activeStepIndex: number;
  stepProgress: number;
  playing: boolean;
  playbackSpeed: number;
}

// ── Numeric guards & vector helpers ─────────────────────────────────────────

function noNegZero(v: number): number {
  return v === 0 ? 0 : v;
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, min: number, max: number, fallback = min): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function sanitizeVec3(v: Vec3 | undefined | null, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (!v) return [fallback[0], fallback[1], fallback[2]];
  return [
    noNegZero(finiteOr(v[0], fallback[0])),
    noNegZero(finiteOr(v[1], fallback[1])),
    noNegZero(finiteOr(v[2], fallback[2])),
  ];
}

function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [noNegZero(a[0] + b[0]), noNegZero(a[1] + b[1]), noNegZero(a[2] + b[2])];
}

function vecSub(a: Vec3, b: Vec3): Vec3 {
  return [noNegZero(a[0] - b[0]), noNegZero(a[1] - b[1]), noNegZero(a[2] - b[2])];
}

function vecScale(v: Vec3, s: number): Vec3 {
  return [noNegZero(v[0] * s), noNegZero(v[1] * s), noNegZero(v[2] * s)];
}

function vecLen(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function clampVecLength(v: Vec3, maxLen: number): Vec3 {
  if (maxLen <= 0) return [0, 0, 0];
  const len = vecLen(v);
  if (len <= maxLen || len === 0) return v;
  return vecScale(v, maxLen / len);
}

/**
 * Smooth cubic ease-in-out curve mapping [0, 1] -> [0, 1].
 * Non-finite inputs return 0; out-of-range inputs are clamped.
 */
export function cubicEaseInOut(t: number): number {
  const x = clamp(t, 0, 1, 0);
  if (x === 0) return 0;
  if (x === 1) return 1;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function createDefaultAssemblyState(): AssemblyState {
  return {
    explodeFactor: 0,
    mode: 'layered',
    cutaway: {
      enabled: false,
      axis: 'x',
      position: 0.5,
      flipped: false,
    },
    activeStepIndex: 0,
    stepProgress: 1,
    playing: false,
    playbackSpeed: 1,
  };
}

// ── Subsystem classification ────────────────────────────────────────────────

export function classifyCadLayer(entry: CadPartEntry): SubsystemLayer {
  if (entry.layer) return entry.layer;
  const hay = `${entry.kind} ${entry.name ?? ''} ${entry.id}`.toLowerCase();
  if (/\b(lids?|covers?|top|caps?|shrouds?)\b/.test(hay)) return 'lid';
  if (/\b(standoffs?|spacers?|pillars?|risers?)\b/.test(hay)) return 'standoffs';
  if (/\b(battery|batteries|cells?|psu|power)\b/.test(hay)) return 'battery';
  if (/\b(controllers?|mcu|pcb-holder)\b/.test(hay)) return 'controller';
  if (/bracket-?(ultrasonic|sensors?)|sensors?/.test(hay)) return 'sensors';
  if (/bracket-?(motors?|servos?)|actuators?|motors?|servos?|pumps?|fans?/.test(hay)) return 'actuators';
  if (/\b(plates?|base|baseplates?|chassis|trays?|floor|enclosures?|mounts?)\b/.test(hay)) return 'baseplate';
  return 'baseplate';
}

export function classifyComponentLayer(
  comp: ComponentInstance,
  part?: Part,
  isFirmwareBoard = false,
): SubsystemLayer {
  const hay = [
    comp.id,
    comp.label ?? '',
    comp.partId,
    part?.id ?? '',
    part?.name ?? '',
    part?.category ?? '',
    part?.behavioral?.kind ?? '',
  ]
    .join(' ')
    .toLowerCase();

  if (/\b(lids?|covers?|enclosure[-_ ]?lids?|top[-_ ]?caps?|shrouds?)\b/.test(hay)) return 'lid';
  if (/\b(standoffs?|spacers?|pillars?|risers?)\b/.test(hay)) return 'standoffs';
  if (/\b(baseplates?|base[-_ ]?plates?|chassis|plates?|breadboards?|mounts?|brackets?)\b/.test(hay)) {
    return 'baseplate';
  }
  if (
    /\b(battery|batteries|lipo|18650|nimh|power|psu|buck|boost|regulators?|vreg|chargers?|usb[-_ ]?pd)\b/.test(
      hay,
    ) ||
    part?.category.toLowerCase() === 'power'
  ) {
    return 'battery';
  }
  if (
    isFirmwareBoard ||
    Boolean(part?.electrical?.boardRules) ||
    /\b(controllers?|mcu|boards?|arduino|uno|nano|mega|esp32|esp8266|pico|rp2040|stm32|teensy|pi[-_ ]?zero)\b/.test(
      hay,
    ) ||
    part?.category.toLowerCase() === 'mcu' ||
    part?.category.toLowerCase() === 'controller'
  ) {
    return 'controller';
  }
  if (
    /\b(actuators?|motors?|servos?|sg90|mg996|steppers?|relays?|pumps?|solenoids?|valves?|buzzers?|speakers?|leds?|rgb|neopixels?|ws2812|displays?|oled|lcd|heaters?|fans?)\b/.test(
      hay,
    ) ||
    ['actuator', 'actuators', 'motor', 'motors', 'display', 'displays', 'output'].includes(
      part?.category.toLowerCase() ?? '',
    )
  ) {
    return 'actuators';
  }
  if (
    /\b(sensors?|ultrasonic|hc[-_ ]?sr04|ldr|photo|dht|bme|bmp|imu|mpu|pir|ir|tof|vl53|moisture|soil|temp|thermistors?|buttons?|switches?|switch|pot|potentiometers?|encoders?|mics?|cameras?|gas|mq\d+)\b/.test(
      hay,
    ) ||
    ['sensor', 'sensors', 'input'].includes(part?.category.toLowerCase() ?? '')
  ) {
    return 'sensors';
  }
  return part?.electrical?.pins?.length ? 'sensors' : 'baseplate';
}

function layerToStage(layer: SubsystemLayer): AssemblyStage {
  switch (layer) {
    case 'baseplate':
      return 'mechanical-base';
    case 'standoffs':
      return 'standoffs';
    case 'battery':
    case 'controller':
      return 'power-controller';
    case 'sensors':
    case 'actuators':
      return 'sensors-actuators';
    case 'lid':
      return 'lid';
  }
}

// ── Bounds calculation ──────────────────────────────────────────────────────

interface CollectedItem {
  id: string;
  source: 'component' | 'cad';
  label: string;
  layer: SubsystemLayer;
  position: Vec3;
  halfSize: Vec3;
  parentId?: string;
}

function collectAssemblyItems(
  doc: ProjectDoc,
  catalog: Part[],
  options: Pick<ExplodeOptions, 'cadParts' | 'layerOverrides' | 'parentOverrides'> = {},
): CollectedItem[] {
  const partById = new Map(catalog.map((p) => [p.id, p]));
  const layerOverrides = options.layerOverrides ?? {};
  const parentOverrides = options.parentOverrides ?? {};

  // Extract explicit parent/child relationships from mates when present.
  const mateParents = new Map<string, string>();
  if (doc.mates && typeof doc.mates === 'object') {
    for (const mate of Object.values(doc.mates)) {
      if (
        mate &&
        typeof mate === 'object' &&
        typeof (mate as Record<string, unknown>).childId === 'string' &&
        typeof (mate as Record<string, unknown>).parentId === 'string'
      ) {
        const childId = (mate as Record<string, string>).childId;
        const parentId = (mate as Record<string, string>).parentId;
        if (childId !== parentId) mateParents.set(childId, parentId);
      }
    }
  }

  const items: CollectedItem[] = [];
  const firmwareBoard = doc.firmware?.board ?? '';

  for (const comp of Object.values(doc.components ?? {})) {
    const part = partById.get(comp.partId);
    const bbox = sanitizeVec3(part?.mechanical?.bbox, [40, 30, 12]);
    const layer =
      layerOverrides[comp.id] ??
      classifyComponentLayer(comp, part, firmwareBoard.length > 0 && comp.partId === firmwareBoard);
    const parentId = parentOverrides[comp.id] ?? mateParents.get(comp.id);
    items.push({
      id: comp.id,
      source: 'component',
      label: comp.label ?? part?.name ?? comp.partId,
      layer,
      position: sanitizeVec3(comp.transform?.position),
      halfSize: [Math.abs(bbox[0]) / 2, Math.abs(bbox[1]) / 2, Math.abs(bbox[2]) / 2],
      parentId: parentId && parentId !== comp.id ? parentId : undefined,
    });
  }

  const seenIds = new Set(items.map((i) => i.id));
  for (const cad of options.cadParts ?? []) {
    const id = seenIds.has(cad.id) ? `cad:${cad.id}` : cad.id;
    seenIds.add(id);
    const size = sanitizeVec3(cad.size, [80, 60, 4]);
    const layer = layerOverrides[cad.id] ?? layerOverrides[id] ?? classifyCadLayer(cad);
    const rawParent = parentOverrides[cad.id] ?? parentOverrides[id] ?? cad.parentId ?? mateParents.get(id);
    items.push({
      id,
      source: 'cad',
      label: cad.name ?? cad.kind ?? id,
      layer,
      position: sanitizeVec3(cad.position),
      halfSize: [Math.abs(size[0]) / 2, Math.abs(size[1]) / 2, Math.abs(size[2]) / 2],
      parentId: rawParent && rawParent !== id ? rawParent : undefined,
    });
  }

  items.sort((a, b) => a.id.localeCompare(b.id));
  return items;
}

export function computeAssemblyBounds(
  doc: ProjectDoc,
  catalog: Part[],
  cadParts: CadPartEntry[] = [],
): BoundingBox3D {
  const items = collectAssemblyItems(doc, catalog, { cadParts });
  return computeBoundsFromItems(items);
}

function computeBoundsFromItems(items: CollectedItem[]): BoundingBox3D {
  if (items.length === 0) {
    return {
      min: [0, 0, 0],
      max: [0, 0, 0],
      center: [0, 0, 0],
      size: [0, 0, 0],
    };
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const item of items) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], item.position[k] - item.halfSize[k]);
      max[k] = Math.max(max[k], item.position[k] + item.halfSize[k]);
    }
  }
  const center: Vec3 = [
    noNegZero((min[0] + max[0]) / 2),
    noNegZero((min[1] + max[1]) / 2),
    noNegZero((min[2] + max[2]) / 2),
  ];
  const size: Vec3 = [
    noNegZero(max[0] - min[0]),
    noNegZero(max[1] - min[1]),
    noNegZero(max[2] - min[2]),
  ];
  return { min, max, center, size };
}

// ── Exploded View Engine ────────────────────────────────────────────────────

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function deterministicRadialUnit(item: CollectedItem, center: Vec3, sortedIndex: number): Vec3 {
  const delta = vecSub(item.position, center);
  const len = vecLen(delta);
  if (len > 1e-4) {
    return vecScale(delta, 1 / len);
  }
  // Fallback when part lies directly on the centroid: deterministic golden-angle spread + layer bias.
  const angle = sortedIndex * GOLDEN_ANGLE;
  const zBias = Math.max(-0.85, Math.min(0.85, LAYER_RANK[item.layer] * 0.25));
  const xyMag = Math.sqrt(Math.max(0, 1 - zBias * zBias));
  return [
    noNegZero(Math.cos(angle) * xyMag),
    noNegZero(Math.sin(angle) * xyMag),
    noNegZero(zBias),
  ];
}

function deterministicXYUnit(item: CollectedItem, center: Vec3, sortedIndex: number): [number, number] {
  const dx = item.position[0] - center[0];
  const dy = item.position[1] - center[1];
  const len = Math.hypot(dx, dy);
  if (len > 1e-4) {
    return [noNegZero(dx / len), noNegZero(dy / len)];
  }
  const angle = sortedIndex * GOLDEN_ANGLE;
  return [noNegZero(Math.cos(angle)), noNegZero(Math.sin(angle))];
}

/**
 * Computes deterministic exploded-view transforms for all Breadbox components and CAD parts.
 *
 * Guarantees:
 * - Zero explode (`explodeFactor === 0`) returns exact `[0, 0, 0]` offsets (identity).
 * - Smooth cubic ease-in-out interpolation over clamped `[0, 1]`.
 * - Every item's world offset magnitude is clamped to `maxDistanceMm`.
 * - Preserves parent/child hierarchy (`worldOffset === parent.worldOffset + localOffset`)
 *   with safe cycle breaking.
 * - Strict monotonicity in `explodeFactor` for every item with a non-zero offset direction.
 */
export function computeExplodedView(
  doc: ProjectDoc,
  catalog: Part[],
  explodeFactor: number,
  options: ExplodeOptions = {},
): ExplodedViewResult {
  const mode: ExplodeMode = options.mode ?? 'layered';
  const rawFactor = clamp(explodeFactor, 0, 1, 0);
  const easedFactor = cubicEaseInOut(rawFactor);
  const maxDistanceMm = Math.max(0, finiteOr(options.maxDistanceMm ?? DEFAULT_MAX_EXPLODE_MM, DEFAULT_MAX_EXPLODE_MM));
  const layerStepMm = Math.max(0, finiteOr(options.layerStepMm ?? DEFAULT_LAYER_STEP_MM, DEFAULT_LAYER_STEP_MM));
  const radialScaleMm = Math.max(0, finiteOr(options.radialScaleMm ?? DEFAULT_RADIAL_SCALE_MM, DEFAULT_RADIAL_SCALE_MM));

  const collected = collectAssemblyItems(doc, catalog, options);
  const bounds = computeBoundsFromItems(collected);
  const center = bounds.center;
  const byId = new Map(collected.map((i) => [i.id, i]));

  // Group items by layer for clean within-layer deterministic separation in axial mode.
  const layerGroups = new Map<SubsystemLayer, string[]>();
  for (const item of collected) {
    const group = layerGroups.get(item.layer);
    if (group) group.push(item.id);
    else layerGroups.set(item.layer, [item.id]);
  }
  const layerSubIndex = new Map<string, { idx: number; count: number }>();
  for (const ids of layerGroups.values()) {
    ids.forEach((id, idx) => layerSubIndex.set(id, { idx, count: ids.length }));
  }

  // Compute full (t = 1) local offsets before hierarchy composition & clamping.
  const fullLocalBase = new Map<string, Vec3>();
  collected.forEach((item, sortedIndex) => {
    const hasValidParent = Boolean(item.parentId && byId.has(item.parentId));
    const rank = LAYER_RANK[item.layer];
    const sub = layerSubIndex.get(item.id) ?? { idx: 0, count: 1 };
    const withinCentered = sub.count > 1 ? sub.idx - (sub.count - 1) / 2 : 0;

    let offset: Vec3;
    if (mode === 'axial') {
      const z = rank * layerStepMm + withinCentered * (layerStepMm * 0.25);
      offset = [0, 0, noNegZero(z)];
    } else if (mode === 'radial') {
      const dir = deterministicRadialUnit(item, center, sortedIndex);
      const layerBoost = 1 + Math.max(0, Math.abs(rank)) * 0.12;
      offset = vecScale(dir, radialScaleMm * layerBoost);
    } else {
      // 'layered': axial strata on Z + gentle XY radial fan-out within each stratum.
      const [ux, uy] = deterministicXYUnit(item, center, sortedIndex);
      const fan = sub.count > 1 || hasValidParent ? radialScaleMm * 0.45 : radialScaleMm * 0.2;
      const z = rank * layerStepMm;
      offset = [noNegZero(ux * fan), noNegZero(uy * fan), noNegZero(z)];
    }

    // Children inherit parent offset and add a moderated relative separation so sub-assemblies stay cohesive.
    if (hasValidParent) {
      offset = vecScale(offset, 0.5);
    }
    fullLocalBase.set(item.id, offset);
  });

  // Resolve cumulative world offsets at t = 1 with cycle-safe memoization.
  const fullWorldOffsets = new Map<string, Vec3>();
  const resolvedParent = new Map<string, string | undefined>();
  const visiting = new Set<string>();

  const resolveFullWorld = (id: string): Vec3 => {
    const cached = fullWorldOffsets.get(id);
    if (cached) return cached;

    const item = byId.get(id)!;
    const local = fullLocalBase.get(id) ?? [0, 0, 0];
    const rawParent = item.parentId && byId.has(item.parentId) ? item.parentId : undefined;

    let parentWorld: Vec3 = [0, 0, 0];
    if (rawParent && !visiting.has(rawParent)) {
      visiting.add(id);
      parentWorld = resolveFullWorld(rawParent);
      visiting.delete(id);
      resolvedParent.set(id, rawParent);
    } else {
      resolvedParent.set(id, undefined);
    }

    const combined = vecAdd(parentWorld, local);
    const clamped = clampVecLength(combined, maxDistanceMm);
    fullWorldOffsets.set(id, clamped);
    return clamped;
  };

  for (const item of collected) {
    resolveFullWorld(item.id);
  }

  // Scale clamped t=1 offsets by easedFactor so zero-explode is exact identity,
  // monotonicity holds everywhere, maxDistanceMm is always respected, and
  // worldOffset === parent.worldOffset + localOffset holds identically.
  const items: Record<string, ExplodedItemTransform> = {};
  const orderedIds: string[] = [];

  for (const item of collected) {
    const parentId = resolvedParent.get(item.id);
    const fullWorld = fullWorldOffsets.get(item.id) ?? [0, 0, 0];
    const fullParentWorld = parentId ? (fullWorldOffsets.get(parentId) ?? [0, 0, 0]) : ([0, 0, 0] as Vec3);
    const worldOffset = easedFactor === 0 ? ([0, 0, 0] as Vec3) : vecScale(fullWorld, easedFactor);
    const localOffset =
      easedFactor === 0 ? ([0, 0, 0] as Vec3) : vecScale(vecSub(fullWorld, fullParentWorld), easedFactor);
    const explodedPosition = vecAdd(item.position, worldOffset);

    items[item.id] = {
      id: item.id,
      source: item.source,
      label: item.label,
      layer: item.layer,
      ...(parentId ? { parentId } : {}),
      basePosition: item.position,
      localOffset,
      worldOffset,
      explodedPosition,
      distanceMm: noNegZero(vecLen(worldOffset)),
    };
    orderedIds.push(item.id);
  }

  return {
    mode,
    rawFactor,
    easedFactor,
    maxDistanceMm,
    center,
    bounds,
    items,
    orderedIds,
  };
}

// ── Cutaway Plane Descriptor ────────────────────────────────────────────────

/**
 * Builds a world-space cutaway clipping plane descriptor compatible with Three.js `Plane(normal, constant)`.
 *
 * Half-space convention:
 * - `flipped === false`: keeps `p[axis] <= cutCoordMm` (`normal[axis] = -1`, `constant = +cutCoordMm`).
 * - `flipped === true`: keeps `p[axis] >= cutCoordMm` (`normal[axis] = +1`, `constant = -cutCoordMm`).
 */
export function computeCutawayPlane(
  state: CutawayState,
  bounds: BoundingBox3D,
  paddingMm = 0,
): CutawayPlaneDescriptor {
  const axis: CutawayAxis = state.axis === 'y' || state.axis === 'z' ? state.axis : 'x';
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const position = clamp(state.position, 0, 1, 0.5);
  const flipped = Boolean(state.flipped);
  const pad = Math.max(0, finiteOr(paddingMm, 0));

  const rawMin = finiteOr(bounds.min[axisIdx], 0);
  const rawMax = finiteOr(bounds.max[axisIdx], 0);
  const lo = Math.min(rawMin, rawMax) - pad;
  const hi = Math.max(rawMin, rawMax) + pad;
  const cutCoordMm = noNegZero(lo + (hi - lo) * position);

  const sign = flipped ? 1 : -1;
  const normal: Vec3 = [
    axisIdx === 0 ? sign : 0,
    axisIdx === 1 ? sign : 0,
    axisIdx === 2 ? sign : 0,
  ];
  const constant = noNegZero(-sign * cutCoordMm);

  return {
    enabled: Boolean(state.enabled),
    axis,
    position,
    flipped,
    cutCoordMm,
    normal,
    constant,
  };
}

// ── Step-by-step Animated Assembly Sequence ─────────────────────────────────

/**
 * Generates an ordered assembly sequence:
 * mechanical-base -> standoffs -> power/controller -> sensors/actuators -> wiring -> lid.
 *
 * Empty stages are omitted. An empty project returns `[]`.
 */
export function generateAssemblySteps(
  doc: ProjectDoc,
  catalog: Part[],
  cadParts: CadPartEntry[] = [],
  layerOverrides: Record<string, SubsystemLayer> = {},
): AssemblyStep[] {
  const items = collectAssemblyItems(doc, catalog, { cadParts, layerOverrides });
  const stageItems = new Map<AssemblyStage, string[]>();
  for (const stage of ASSEMBLY_STAGE_ORDER) {
    stageItems.set(stage, []);
  }
  for (const item of items) {
    stageItems.get(layerToStage(item.layer))!.push(item.id);
  }
  const wireIds = Object.keys(doc.wires ?? {}).sort((a, b) => a.localeCompare(b));

  const rawStages: Array<{ stage: AssemblyStage; itemIds: string[]; wireIds: string[] }> = [];
  for (const stage of ASSEMBLY_STAGE_ORDER) {
    if (stage === 'wiring') {
      if (wireIds.length > 0) {
        rawStages.push({ stage, itemIds: [], wireIds });
      }
      continue;
    }
    const ids = stageItems.get(stage) ?? [];
    if (ids.length > 0) {
      rawStages.push({ stage, itemIds: ids, wireIds: [] });
    }
  }

  const cumulative: string[] = [];
  const total = rawStages.length;

  return rawStages.map((entry, index) => {
    cumulative.push(...entry.itemIds);
    const meta = STAGE_META[entry.stage];
    const count = entry.stage === 'wiring' ? entry.wireIds.length : entry.itemIds.length;
    const explodeFactor = total <= 1 ? 0 : noNegZero(1 - index / (total - 1));
    return {
      index,
      stage: entry.stage,
      title: meta.title,
      instruction: meta.instruction(count),
      itemIds: [...entry.itemIds],
      wireIds: [...entry.wireIds],
      visibleItemIds: [...cumulative],
      explodeFactor,
      durationMs: meta.durationMs,
    };
  });
}

/**
 * Evaluates smooth per-item/wire visibility and explode factor for animated playback.
 */
export function evaluateAssemblyPlayback(
  steps: AssemblyStep[],
  stepIndex: number,
  stepProgress: number,
): AssemblyPlaybackFrame {
  if (steps.length === 0) {
    return {
      stepIndex: 0,
      stepProgress: 0,
      easedProgress: 0,
      overallProgress: 0,
      explodeFactor: 0,
      itemVisibility: {},
      wireVisibility: {},
    };
  }

  const clampedIndex = Math.round(clamp(stepIndex, 0, steps.length - 1, 0));
  const clampedProgress = clamp(stepProgress, 0, 1, 1);
  const easedProgress = cubicEaseInOut(clampedProgress);
  const overallProgress = clamp((clampedIndex + clampedProgress) / steps.length, 0, 1, 0);

  const prevExplode = clampedIndex > 0 ? steps[clampedIndex - 1].explodeFactor : 1;
  const targetExplode = steps[clampedIndex].explodeFactor;
  const explodeFactor = noNegZero(prevExplode + (targetExplode - prevExplode) * easedProgress);

  const itemVisibility: Record<string, AssemblyItemPlaybackState> = {};
  const wireVisibility: Record<string, AssemblyWirePlaybackState> = {};

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const isPast = i < clampedIndex;
    const isCurrent = i === clampedIndex;
    for (const id of step.itemIds) {
      itemVisibility[id] = {
        visible: isPast || (isCurrent && clampedProgress > 0),
        active: isCurrent,
        opacity: isPast ? 1 : isCurrent ? easedProgress : 0,
        settleProgress: isPast ? 1 : isCurrent ? easedProgress : 0,
      };
    }
    for (const wid of step.wireIds) {
      wireVisibility[wid] = {
        visible: isPast || (isCurrent && clampedProgress > 0),
        active: isCurrent,
        opacity: isPast ? 1 : isCurrent ? easedProgress : 0,
      };
    }
  }

  return {
    stepIndex: clampedIndex,
    stepProgress: clampedProgress,
    easedProgress,
    overallProgress,
    explodeFactor,
    itemVisibility,
    wireVisibility,
  };
}
