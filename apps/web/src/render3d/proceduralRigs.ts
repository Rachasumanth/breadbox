import * as THREE from 'three';
import {
  createCatalogPartGroup,
  getPartHeightM,
  getPartLedMaterials,
  getPartLdrMaterials,
} from './partMeshes';

/**
 * Shared procedural 3D rigs consumed identically by BOTH:
 *   - Design Mode (`Scene3D.tsx`, WebGLRenderer, scaled ×100 so 1 m = 100 units)
 *   - Simulate Mode (`robotAssembly.ts` / `SimRenderer.ts`, WebGPURenderer, 1 unit = 1 m)
 *
 * IMPORTANT: Keep this module strictly pure `'three'` (NO `'three/webgpu'` imports)
 * so WebGL and WebGPU share the exact same geometry, materials, rest poses, and camera framing.
 */

export type SimRigType = 'traffic-light' | 'robot-dog' | 'rl-robot-spider' | 'smart-dustbin';

export interface RigCameraFraming {
  /** Camera position in 1 unit = 1 m, Y-up space relative to rig base on y = 0. */
  pos: [number, number, number];
  /** Camera target in 1 unit = 1 m, Y-up space relative to rig base on y = 0. */
  target: [number, number, number];
  /** Optional dynamic follow offsets for walking rigs (Simulate Mode). */
  follow?: {
    backDist: number;
    sideDist: number;
    upDist: number;
    lookAhead: number;
    lookUp: number;
  };
}

/** Shared camera framing constants (Design Mode multiplies by 100). */
export const RIG_CAMERA_FRAMING: Record<SimRigType, RigCameraFraming> = {
  'traffic-light': {
    pos: [0.42, 0.28, 0.46],
    target: [0, 0.16, 0],
  },
  'smart-dustbin': {
    pos: [0.38, 0.29, 0.42],
    target: [0, 0.12, 0],
  },
  'rl-robot-spider': {
    pos: [0.44, 0.30, 0.46],
    target: [0.02, 0.08, 0],
    follow: {
      backDist: -0.58,
      sideDist: 0.26,
      upDist: 0.34,
      lookAhead: 0.10,
      lookUp: 0.04,
    },
  },
  'robot-dog': {
    pos: [0.48, 0.34, 0.56],
    target: [0.02, 0.10, 0],
    follow: {
      backDist: -0.68,
      sideDist: 0.34,
      upDist: 0.38,
      lookAhead: 0.10,
      lookUp: 0.04,
    },
  },
};

/** Minimal frame slice needed by rig animation updates (decoupled from worker imports). */
export interface RigSimFrame {
  status?: string;
  pose: {
    servoAngles: Record<string, number>;
    servoAnglesDeg: Record<string, number>;
    jointAngles?: Record<string, number>;
  };
  electrical?: {
    servos?: Record<string, { actualDeg?: number }>;
  };
  sensors?: Record<string, { value: number }>;
  controller?: {
    mode?: string;
  };
  mcu?: {
    leds?: Record<string, number>;
    servos?: Record<string, number>;
  };
}

export interface RigManifestLike {
  rigType?: unknown;
  meta?: { name?: string };
  robot?: {
    rigType?: unknown;
    servos?: Array<{ id: string; componentId: string; jointId?: string }>;
    placements?: Record<string, { partId?: string; bboxMm?: [number, number, number]; config?: Record<string, unknown> }>;
  };
}

export interface RigDocLike {
  name?: string;
  build?: { rigType?: string | null };
  components?: Record<string, { partId?: string }>;
}

export interface CreateRigOptions {
  /** Component IDs present in the project/manifest (used for tagging & LED classification). */
  componentIds?: string[];
  /** Optional partId lookup by componentId (used for LED classification in Design Mode). */
  partIdByComponent?: Record<string, string>;
  /** Optional catalog bbox (mm, [w, d, h]) lookup by componentId. */
  partBboxByComponent?: Record<string, [number, number, number]>;
  /** Optional catalog color lookup by componentId. */
  partColorByComponent?: Record<string, string>;
  /** Optional catalog primitive shape lookup by componentId. */
  partShapeByComponent?: Record<string, 'box' | 'cylinder'>;
  /** Ordered servo definitions from manifest (used for smart-dustbin primary servo lookup). */
  servos?: Array<{ id: string; componentId: string; jointId?: string }>;
  /** Per-component Design config (rigOffset / rigYawDeg) applied after the rig is built. */
  componentConfigByComponent?: Record<string, Record<string, unknown>>;
}

export interface RigLightCandidate {
  posChassis: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

export interface RigController {
  rigType: SimRigType;
  root: THREE.Group;
  /** Exact height (meters) to lift `root.position.y` so bottom of feet/base sits flush on `y = 0` in rest pose. */
  restHeightM: number;
  /** Shared camera framing in 1 unit = 1 m Y-up coordinates (Design Mode multiplies by 100). */
  cameraFraming: RigCameraFraming;
  /** Sub-part meshes/groups tagged with `userData.componentId` for Edit & Play Mode picking/selection. */
  subPartObjects: Map<string, THREE.Object3D[]>;
  update(frame: RigSimFrame, dt: number, wallSec: number): void;
  getLightCandidates?(): RigLightCandidate[];
  dispose(): void;
}

export interface RigGroundingAudit {
  ok: boolean;
  floating: string[];
  empty: string[];
  componentIds: string[];
  structuralIds: string[];
  structuralMissing: string[];
}

/** Stable structural / printable part ids per rig (never merged into component groups). */
export const RIG_STRUCTURAL_PART_IDS: Record<SimRigType, string[]> = {
  'traffic-light': ['electronics-tray', 'mount-mast', 'enclosure-head'],
  'smart-dustbin': ['enclosure-body', 'enclosure-lid', 'electronics-tray', 'mount-servo'],
  'robot-dog': ['enclosure-torso', 'chassis-deck', 'mount-brackets'],
  'rl-robot-spider': ['enclosure-carapace', 'chassis-deck', 'mount-brackets'],
};

export function getRigStructuralPartIds(rigType: SimRigType): string[] {
  return [...RIG_STRUCTURAL_PART_IDS[rigType]];
}

const TRAFFIC_LIGHT_DEFAULT_COMPONENTS = [
  'uno',
  'ldr',
  'led-red',
  'res-red',
  'led-yellow',
  'res-yellow',
  'led-green',
  'res-green',
  'buzzer',
];

const SMART_DUSTBIN_DEFAULT_COMPONENTS = [
  'uno',
  'ultrasonic',
  'servo',
  'buzzer',
  'led-green',
  'res-green',
  'led-red',
  'res-red',
  'oled',
  'battery',
  'buck',
  'cap',
];

const QUADRUPED_SERVO_IDS = [
  'servo_fl_hip',
  'servo_fl_knee',
  'servo_fr_hip',
  'servo_fr_knee',
  'servo_rl_hip',
  'servo_rl_knee',
  'servo_rr_hip',
  'servo_rr_knee',
];

const ROBOT_DOG_DEFAULT_COMPONENTS = [
  'uno',
  ...QUADRUPED_SERVO_IDS,
  'ultrasonic',
  'buzzer',
  'led-status',
  'res-status',
  'battery',
  'buck',
  'cap',
];

const SPIDER_DEFAULT_COMPONENTS = [
  'uno',
  ...QUADRUPED_SERVO_IDS,
  'ultrasonic',
  'led-status',
  'res-status',
  'battery',
  'buck',
  'cap',
];

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function isValidRigType(raw: unknown): raw is SimRigType {
  return raw === 'traffic-light' || raw === 'robot-dog' || raw === 'rl-robot-spider' || raw === 'smart-dustbin';
}

function heuristicRigType(nameRaw: string, servoKeys: Iterable<string>): SimRigType | null {
  const name = nameRaw.toLowerCase();
  const keys = Array.from(servoKeys, (k) => k.toLowerCase());
  const hasQuadServos = ['fl_hip', 'fr_hip', 'rl_hip', 'rr_hip'].every((tag) =>
    keys.some((k) => k.includes(tag)),
  );
  if (hasQuadServos) {
    if (name.includes('spider')) return 'rl-robot-spider';
    if (name.includes('dog') || name.includes('quadruped')) return 'robot-dog';
  }
  if (name.includes('dustbin') || name.includes('smart bin') || name.includes('smart-bin')) return 'smart-dustbin';
  if (name.includes('traffic')) return 'traffic-light';
  return null;
}

/** Detect rigType from a `ProjectDoc` (Design Mode). */
export function readRigTypeFromDoc(doc: RigDocLike | null | undefined): SimRigType | null {
  if (!doc) return null;
  if (isValidRigType(doc.build?.rigType)) return doc.build!.rigType;
  const compIds = Object.keys(doc.components ?? {});
  return heuristicRigType(doc.name ?? '', compIds);
}

/** Detect rigType from a compiled `DigitalTwinManifest` (Simulate Mode). */
export function readRigType(manifest: RigManifestLike | null | undefined): SimRigType | null {
  if (!manifest) return null;
  const raw = manifest.rigType ?? manifest.robot?.rigType;
  if (isValidRigType(raw)) return raw;
  const servoKeys = (manifest.robot?.servos ?? []).map((s) => `${s.id} ${s.componentId}`);
  return heuristicRigType(manifest.meta?.name ?? '', servoKeys);
}

/** Tag an object subtree with `userData.componentId` and record it in `subPartObjects`. */
function tagSubPart(
  subPartObjects: Map<string, THREE.Object3D[]>,
  componentId: string,
  obj: THREE.Object3D,
  availableIds: Set<string> | null,
): void {
  if (availableIds && availableIds.size > 0 && !availableIds.has(componentId)) {
    return;
  }
  obj.traverse((child) => {
    child.userData.componentId = componentId;
  });
  let list = subPartObjects.get(componentId);
  if (!list) {
    list = [];
    subPartObjects.set(componentId, list);
  }
  list.push(obj);
}

function tagStructural(subPartObjects: Map<string, THREE.Object3D[]>, id: string, obj: THREE.Object3D): void {
  obj.name = id;
  tagSubPart(subPartObjects, id, obj, null);
}

function makeSegment(p0: THREE.Vector3, p1: THREE.Vector3, r0: number, r1: number, mat: THREE.Material): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = Math.max(0.001, dir.length());
  const geo = new THREE.CylinderGeometry(r1, r0, len, 14);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(p0).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeBox(
  size: [number, number, number],
  position: [number, number, number],
  mat: THREE.Material,
  name?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  mesh.position.set(position[0], position[1], position[2]);
  if (name) mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeCylinder(
  rTop: number,
  rBottom: number,
  height: number,
  position: [number, number, number],
  mat: THREE.Material,
  segments = 24,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, height, segments), mat);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function readServoRad(frame: RigSimFrame, id: string): number {
  const pose = frame.pose;
  if (pose.jointAngles) {
    if (typeof pose.jointAngles[id] === 'number' && Number.isFinite(pose.jointAngles[id])) return pose.jointAngles[id];
    const jKey = `j_${id}`;
    if (typeof pose.jointAngles[jKey] === 'number' && Number.isFinite(pose.jointAngles[jKey])) return pose.jointAngles[jKey];
  }
  if (typeof pose.servoAngles[id] === 'number' && Number.isFinite(pose.servoAngles[id])) {
    return pose.servoAngles[id];
  }
  if (typeof pose.servoAnglesDeg[id] === 'number' && Number.isFinite(pose.servoAnglesDeg[id])) {
    return ((pose.servoAnglesDeg[id] - 90) * Math.PI) / 180;
  }
  return 0;
}

function readPrimaryServoDeg(frame: RigSimFrame, servos: CreateRigOptions['servos']): number {
  const s0 = servos?.[0];
  if (s0) {
    const keys = [s0.id, s0.componentId, ...(s0.jointId ? [s0.jointId] : [])];
    for (const k of keys) {
      const deg = frame.pose.servoAnglesDeg?.[k];
      if (typeof deg === 'number' && Number.isFinite(deg)) return Math.max(0, Math.min(180, deg));
    }
    const eDeg = frame.electrical?.servos?.[s0.id]?.actualDeg;
    if (typeof eDeg === 'number' && Number.isFinite(eDeg)) return Math.max(0, Math.min(180, eDeg));
  }
  const mcuServos = frame.mcu?.servos;
  if (mcuServos) {
    const first = Object.values(mcuServos)[0];
    if (typeof first === 'number' && Number.isFinite(first)) return Math.max(0, Math.min(180, first));
  }
  return 0;
}

function classifyLedIds(opts: CreateRigOptions): { red: string[]; yellow: string[]; green: string[]; blue: string[] } {
  const out = { red: [] as string[], yellow: [] as string[], green: [] as string[], blue: [] as string[] };
  const entries: Array<[string, string]> = [];
  if (opts.partIdByComponent) {
    for (const [cid, pid] of Object.entries(opts.partIdByComponent)) entries.push([cid, pid]);
  } else if (opts.componentIds) {
    for (const cid of opts.componentIds) entries.push([cid, '']);
  }
  for (const [cid, partId] of entries) {
    const key = `${cid} ${partId}`.toLowerCase();
    const isLed = key.includes('led') && !key.includes('oled') && !key.includes('rgb') && !key.includes('ws2812');
    if (!isLed) continue;
    if (key.includes('yellow') || key.includes('amber')) out.yellow.push(cid);
    else if (key.includes('green')) out.green.push(cid);
    else if (key.includes('blue')) out.blue.push(cid);
    else if (key.includes('red') || partId.toLowerCase() === 'led-5mm' || partId.toLowerCase() === 'led-3mm') out.red.push(cid);
  }
  return out;
}

function readLedDuty(frame: RigSimFrame, ids: string[]): number {
  const leds = frame.mcu?.leds;
  if (!leds) return 0;
  let max = 0;
  for (const id of ids) {
    const v = clamp01(leds[id] ?? 0);
    if (v > max) max = v;
  }
  return max;
}

function computeRestHeightM(root: THREE.Group): number {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty() || !Number.isFinite(box.min.y)) return 0;
  // Lift root so lowest vertex (feet / base) rests flush on y = 0.
  return box.min.y < 0 ? -box.min.y : 0;
}

function disposeGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
  });
  root.clear();
}

function makeAvailableSet(opts: CreateRigOptions): Set<string> | null {
  if (!opts.componentIds || opts.componentIds.length === 0) return null;
  return new Set(opts.componentIds);
}

function getRigComponentIds(opts: CreateRigOptions, defaults: string[]): Set<string> {
  if (opts.componentIds && opts.componentIds.length > 0) return new Set(opts.componentIds);
  return new Set(defaults);
}

function makeComponentGroup(cid: string, opts: CreateRigOptions): THREE.Group {
  return createCatalogPartGroup(cid, {
    partId: opts.partIdByComponent?.[cid],
    bboxMm: opts.partBboxByComponent?.[cid],
    color: opts.partColorByComponent?.[cid],
    shape: opts.partShapeByComponent?.[cid],
  });
}

function createRigComponent(
  parent: THREE.Object3D,
  cid: string,
  opts: CreateRigOptions,
  subPartObjects: Map<string, THREE.Object3D[]>,
  available: Set<string> | null,
): THREE.Group | null {
  if (available && available.size > 0 && !available.has(cid)) return null;
  const group = makeComponentGroup(cid, opts);
  parent.add(group);
  tagSubPart(subPartObjects, cid, group, available);
  return group;
}

/** Place a root-level, unrotated component group so its world bottom sits at `surfaceY`. */
function placeBottom(group: THREE.Object3D, x: number, surfaceY: number, z: number): void {
  group.position.set(0, 0, 0);
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  group.position.set(x - center.x, surfaceY - box.min.y, z - center.z);
}

/** Place a root-level component group (possibly rotated) so its world bbox center is at (x, y, z). */
function placeCentered(group: THREE.Object3D, x: number, y: number, z: number): void {
  group.position.set(0, 0, 0);
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  group.position.set(x - center.x, y - center.y, z - center.z);
}

function setLedIntensity(mats: THREE.MeshStandardMaterial[], intensity: number): void {
  for (const m of mats) m.emissiveIntensity = intensity;
}

function boundsOfObjects(objects: THREE.Object3D[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const obj of objects) {
    obj.updateWorldMatrix(true, true);
    box.expandByObject(obj);
  }
  return box;
}

/**
 * Audit the rig in its current world transform. Callers should elevate the root by
 * `rig.restHeightM` first to check the Design/rest pose.
 *
 * Every non-structural component must either touch y = 0 or overlap a structural part
 * (tray, deck, bin wall, mast, carapace, bracket) and have non-zero 3D bounds.
 */
export function auditRigGrounding(rig: RigController, opts: { toleranceM?: number } = {}): RigGroundingAudit {
  rig.root.updateMatrixWorld(true);
  const tol = opts.toleranceM ?? 0.002;
  const structuralIds = getRigStructuralPartIds(rig.rigType).filter((id) => rig.subPartObjects.has(id));
  const structuralBoxes = structuralIds.map((id) => boundsOfObjects(rig.subPartObjects.get(id)!));
  const componentIds = Array.from(rig.subPartObjects.keys()).filter((id) => !structuralIds.includes(id));
  const floating: string[] = [];
  const empty: string[] = [];
  for (const cid of componentIds) {
    const box = boundsOfObjects(rig.subPartObjects.get(cid)!);
    if (box.isEmpty()) {
      empty.push(cid);
      continue;
    }
    const size = box.getSize(new THREE.Vector3());
    if (size.x <= 1e-9 || size.y <= 1e-9 || size.z <= 1e-9) {
      empty.push(cid);
      continue;
    }
    const grounded = Math.abs(box.min.y) <= tol;
    const attached = structuralBoxes.some((sb) => sb.clone().expandByScalar(tol).intersectsBox(box));
    if (!grounded && !attached) floating.push(cid);
  }
  const structuralMissing = getRigStructuralPartIds(rig.rigType).filter((id) => !rig.subPartObjects.has(id));
  return {
    ok: floating.length === 0 && empty.length === 0 && structuralMissing.length === 0,
    floating,
    empty,
    componentIds,
    structuralIds,
    structuralMissing,
  };
}

// ── 1. RL Robot Spider ───────────────────────────────────────────────────────


interface ExtraPlacementArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  surfaceY: number;
  tierStep?: number;
}

/**
 * Place components that a rig does not model explicitly on its electronics deck/tray.
 * This keeps added and duplicated IoT parts visible in both Design (Assembled) and
 * Simulate Mode instead of silently disappearing behind the procedural rig.
 */
function placeExtraRigComponents(
  root: THREE.Group,
  opts: CreateRigOptions,
  subPartObjects: Map<string, THREE.Object3D[]>,
  available: Set<string> | null,
  handled: Set<string>,
  area: ExtraPlacementArea,
): void {
  const extras = [...(opts.componentIds ?? [])].filter((cid) => !handled.has(cid));
  if (extras.length === 0) return;
  root.updateMatrixWorld(true);

  // Collect footprints of electronics already sitting on this surface. Parts at
  // other heights (leg servos, wall-mounted displays) must not block deck slots.
  const surfaceOccupied: Array<{ x: number; z: number; w: number; d: number }> = [];
  root.traverse((obj) => {
    if (!obj.name.startsWith('part-')) return;
    const cid = typeof obj.userData?.componentId === 'string' ? (obj.userData.componentId as string) : '';
    if (!cid || extras.includes(cid)) return;
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return;
    if (Math.abs(box.min.y - area.surfaceY) > 0.014) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    surfaceOccupied.push({ x: center.x, z: center.z, w: size.x, d: size.z });
  });

  const items = extras
    .map((cid) => {
      const probe = makeComponentGroup(cid, opts);
      const size = new THREE.Box3().setFromObject(probe).getSize(new THREE.Vector3());
      return { cid, w: Math.max(0.006, size.x), d: Math.max(0.006, size.z) };
    })
    .sort((a, b) => b.w * b.d - a.w * a.d || a.cid.localeCompare(b.cid));

  const gap = 0.004;
  const tierStep = area.tierStep ?? 0.020;
  const riserMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.45 });
  const tiers: Array<Array<{ x: number; z: number; w: number; d: number }>> = [surfaceOccupied];

  for (const item of items) {
    let placed = false;
    for (let tier = 0; tier < 8 && !placed; tier++) {
      if (!tiers[tier]) tiers[tier] = [];
      const occ = tiers[tier];
      let cursorX = area.minX;
      let cursorZ = area.minZ;
      let rowDepth = 0;
      let attempts = 0;
      while (cursorZ + item.d <= area.maxZ && attempts < 400 && !placed) {
        attempts += 1;
        if (cursorX + item.w > area.maxX) {
          cursorX = area.minX;
          cursorZ += rowDepth + gap;
          rowDepth = 0;
          continue;
        }
        const cx = cursorX + item.w / 2;
        const cz = cursorZ + item.d / 2;
        const overlaps = occ.some(
          (o) => Math.abs(o.x - cx) < (o.w + item.w) / 2 + gap * 0.5 && Math.abs(o.z - cz) < (o.d + item.d) / 2 + gap * 0.5,
        );
        if (!overlaps) {
          const g = createRigComponent(root, item.cid, opts, subPartObjects, available);
          if (g) placeBottom(g, cx, area.surfaceY + tier * tierStep, cz);
          if (tier > 0) {
            // Support overflow parts on a structural riser so nothing floats above the deck.
            const riserH = tier * tierStep;
            const riser = makeBox(
              [Math.max(0.010, item.w * 0.7), riserH, Math.max(0.010, item.d * 0.7)],
              [cx, area.surfaceY + riserH / 2, cz],
              riserMat,
              `extra-riser-${item.cid}`,
            );
            riser.castShadow = true;
            riser.receiveShadow = true;
            root.add(riser);
            tagStructural(subPartObjects, 'chassis-deck', riser);
          }
          occ.push({ x: cx, z: cz, w: item.w, d: item.d });
          placed = true;
          break;
        }
        cursorX += 0.006;
      }
    }
  }
}

function createSpiderRig(opts: CreateRigOptions): RigController {
  const root = new THREE.Group();
  root.name = 'rig-rl-robot-spider';
  const subPartObjects = new Map<string, THREE.Object3D[]>();
  const available = makeAvailableSet(opts);
  const componentSet = getRigComponentIds(opts, SPIDER_DEFAULT_COMPONENTS);
  const should = (cid: string) => componentSet.has(cid);
  const handled = new Set<string>();

  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.42, metalness: 0.55 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.55, metalness: 0.35 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.36, metalness: 0.25 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.78 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.9, metalness: 0.05 });
  const bracketMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.6 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.45 });

  // Structural: spider carapace.
  const carapaceGroup = new THREE.Group();
  carapaceGroup.name = 'enclosure-carapace';
  const lowerHull = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.024, 8), darkMat);
  lowerHull.scale.set(1.06, 1, 0.92);
  lowerHull.rotation.y = Math.PI / 8;
  lowerHull.position.y = -0.008;
  lowerHull.castShadow = true;
  lowerHull.receiveShadow = true;
  carapaceGroup.add(lowerHull);
  const upperShell = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.060, 0.018, 8), carbonMat);
  upperShell.scale.set(1.08, 1, 0.94);
  upperShell.rotation.y = Math.PI / 8;
  upperShell.position.y = 0.012;
  upperShell.castShadow = true;
  upperShell.receiveShadow = true;
  carapaceGroup.add(upperShell);
  const trimRing = new THREE.Mesh(new THREE.TorusGeometry(0.033, 0.0032, 12, 32), orangeMat);
  trimRing.rotation.x = Math.PI / 2;
  trimRing.position.y = 0.022;
  carapaceGroup.add(trimRing);
  const coreDome = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.020, 0.006, 16), darkMat);
  coreDome.position.y = 0.022;
  carapaceGroup.add(coreDome);
  root.add(carapaceGroup);
  tagStructural(subPartObjects, 'enclosure-carapace', carapaceGroup);

  // Structural: electronics deck on top of the carapace.
  const deckGroup = new THREE.Group();
  deckGroup.name = 'chassis-deck';
  deckGroup.add(makeBox([0.13, 0.008, 0.115], [0, 0.029, 0], deckMat, 'spider-chassis-deck'));
  root.add(deckGroup);
  tagStructural(subPartObjects, 'chassis-deck', deckGroup);

  const legDefs: Array<{ tag: string; physPos: [number, number, number]; azDeg: number }> = [
    { tag: 'fl', physPos: [0.050, 0.046, 0], azDeg: 45 },
    { tag: 'fr', physPos: [0.050, -0.046, 0], azDeg: -45 },
    { tag: 'rl', physPos: [-0.050, 0.046, 0], azDeg: 135 },
    { tag: 'rr', physPos: [-0.050, -0.046, 0], azDeg: -135 },
  ];

  // Structural: hip brackets attached to the carapace.
  const bracketGroup = new THREE.Group();
  bracketGroup.name = 'mount-brackets';
  for (const def of legDefs) {
    const mx = def.physPos[0];
    const mz = -def.physPos[1];
    bracketGroup.add(makeBox([0.030, 0.018, 0.024], [mx, 0, mz], bracketMat, `spider-hip-bracket-${def.tag}`));
  }
  root.add(bracketGroup);
  tagStructural(subPartObjects, 'mount-brackets', bracketGroup);

  // Components on the deck.
  const deckTop = 0.033;
  if (should('uno')) {
    const g = createRigComponent(root, 'uno', opts, subPartObjects, available);
    if (g) placeBottom(g, 0, deckTop, -0.030);
    handled.add('uno');
  }
  if (should('battery')) {
    const g = createRigComponent(root, 'battery', opts, subPartObjects, available);
    if (g) placeBottom(g, 0, deckTop, 0.032);
    handled.add('battery');
  }
  if (should('cap')) {
    const g = createRigComponent(root, 'cap', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.055, deckTop, -0.045);
    handled.add('cap');
  }
  if (should('res-status')) {
    const g = createRigComponent(root, 'res-status', opts, subPartObjects, available);
    if (g) placeBottom(g, 0.055, deckTop, -0.045);
    handled.add('res-status');
  }
  const statusMats: THREE.MeshStandardMaterial[] = [];
  if (should('led-status')) {
    const g = createRigComponent(root, 'led-status', opts, subPartObjects, available);
    if (g) {
      placeBottom(g, 0.055, deckTop, 0.045);
      statusMats.push(...getPartLedMaterials(g));
    }
    handled.add('led-status');
  }
  if (should('buck')) {
    const g = createRigComponent(root, 'buck', opts, subPartObjects, available);
    if (g) {
      g.rotation.z = Math.PI / 2;
      placeCentered(g, -0.052, -0.003, 0);
    }
    handled.add('buck');
  }
  if (should('ultrasonic')) {
    const g = createRigComponent(root, 'ultrasonic', opts, subPartObjects, available);
    if (g) placeCentered(g, 0.058, 0.006, 0);
    handled.add('ultrasonic');
  }

  // 8 servo components + articulated spider legs.
  const legs: Array<{ hipId: string; kneeId: string; coxaPivot: THREE.Group; kneePivot: THREE.Group }> = [];
  for (const def of legDefs) {
    const hipId = `servo_${def.tag}_hip`;
    const kneeId = `servo_${def.tag}_knee`;
    const azRad = (def.azDeg * Math.PI) / 180;
    const mount = new THREE.Group();
    mount.position.set(def.physPos[0], def.physPos[2], -def.physPos[1]);
    mount.rotation.y = azRad;
    root.add(mount);

    if (should(hipId)) {
      const hipBody = createRigComponent(mount, hipId, opts, subPartObjects, available);
      if (hipBody) {
        const h = getPartHeightM(hipBody);
        hipBody.position.set(0, -h / 2, 0);
      }
      handled.add(hipId);
    }

    const coxaPivot = new THREE.Group();
    coxaPivot.name = `spider-coxa-pivot-${def.tag}`;
    mount.add(coxaPivot);

    const shoulder = makeCylinder(0.013, 0.013, 0.022, [0, 0, 0], orangeMat, 16);
    coxaPivot.add(shoulder);
    coxaPivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.032, 0, 0), 0.0085, 0.0085, steelMat));
    tagSubPart(subPartObjects, hipId, coxaPivot, available);

    // Structural knee bracket rides with the coxa pivot.
    const kneeBracket = makeBox([0.020, 0.018, 0.018], [0.032, 0, 0], bracketMat, `spider-knee-bracket-${def.tag}`);
    coxaPivot.add(kneeBracket);
    tagSubPart(subPartObjects, 'mount-brackets', kneeBracket, null);

    const kneePivot = new THREE.Group();
    kneePivot.name = `spider-knee-pivot-${def.tag}`;
    kneePivot.position.set(0.032, 0, 0);
    coxaPivot.add(kneePivot);

    if (should(kneeId)) {
      const kneeBody = makeComponentGroup(kneeId, opts);
      const h = getPartHeightM(kneeBody);
      kneeBody.position.set(0, -h / 2, 0);
      kneePivot.add(kneeBody);
      handled.add(kneeId);
    }
    const kneeHub = makeCylinder(0.010, 0.010, 0.020, [0, 0, 0], orangeMat, 16);
    kneeHub.rotation.x = Math.PI / 2;
    kneePivot.add(kneeHub);
    const pKnee = new THREE.Vector3(0.045, 0.024, 0);
    kneePivot.add(makeSegment(new THREE.Vector3(0, 0, 0), pKnee, 0.008, 0.007, carbonMat));
    const elbowCap = new THREE.Mesh(new THREE.SphereGeometry(0.009, 14, 10), steelMat);
    elbowCap.position.copy(pKnee);
    elbowCap.castShadow = true;
    kneePivot.add(elbowCap);
    const pFoot = new THREE.Vector3(0.080, -0.072, 0);
    kneePivot.add(makeSegment(pKnee, pFoot, 0.0068, 0.0048, carbonMat));
    const pMid = pKnee.clone().lerp(pFoot, 0.6);
    const pLow = pKnee.clone().lerp(pFoot, 0.78);
    kneePivot.add(makeSegment(pMid, pLow, 0.0062, 0.0056, orangeMat));
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.011, 16, 12), rubberMat);
    foot.position.copy(pFoot);
    foot.castShadow = true;
    foot.receiveShadow = true;
    kneePivot.add(foot);
    tagSubPart(subPartObjects, kneeId, kneePivot, available);

    legs.push({ hipId, kneeId, coxaPivot, kneePivot });
  }

  // Added / duplicated parts ride on the electronics deck so edits in Design show
  // up in both the Assembled preview and Simulate Mode.
  placeExtraRigComponents(root, opts, subPartObjects, available, handled, {
    minX: -0.060,
    maxX: 0.060,
    minZ: -0.052,
    maxZ: 0.052,
    surfaceY: deckTop,
  });

  let ringColor = new THREE.Color(0x10b981);
  let activeIntensity = 1.5;
  const lightPos = new THREE.Vector3(0.055, 0.045, 0.045);
  const restHeightM = computeRestHeightM(root);

  return {
    rigType: 'rl-robot-spider',
    root,
    restHeightM,
    cameraFraming: RIG_CAMERA_FRAMING['rl-robot-spider'],
    subPartObjects,
    update(frame, _dt, wallSec) {
      for (const leg of legs) {
        leg.coxaPivot.rotation.y = readServoRad(frame, leg.hipId);
        leg.kneePivot.rotation.z = readServoRad(frame, leg.kneeId);
      }
      const mode = frame.controller?.mode;
      const pulse = 0.85 + 0.25 * Math.sin(wallSec * (mode === 'policy' ? 5.2 : 2.6));
      if (mode === 'policy') {
        ringColor.setHex(0x10b981);
        activeIntensity = 2.0 * pulse;
      } else if (mode === 'firmware') {
        ringColor.setHex(0xf59e0b);
        activeIntensity = 1.6 * pulse;
      } else if (mode === 'manual') {
        ringColor.setHex(0x8b5cf6);
        activeIntensity = 1.6 * pulse;
      } else {
        ringColor.setHex(0x64748b);
        activeIntensity = 0.4;
      }
      for (const m of statusMats) {
        m.color.copy(ringColor);
        m.emissive.copy(ringColor);
        m.emissiveIntensity = activeIntensity;
      }
    },
    getLightCandidates() {
      return [{ posChassis: lightPos, color: ringColor.clone(), intensity: activeIntensity * 0.06, distance: 0.22 }];
    },
    dispose: () => disposeGroup(root),
  };
}

// ── 2. Robot Dog (Quadruped) ─────────────────────────────────────────────────

function createRobotDogRig(opts: CreateRigOptions): RigController {
  const root = new THREE.Group();
  root.name = 'rig-robot-dog';
  const subPartObjects = new Map<string, THREE.Object3D[]>();
  const available = makeAvailableSet(opts);
  const componentSet = getRigComponentIds(opts, ROBOT_DOG_DEFAULT_COMPONENTS);
  const should = (cid: string) => componentSet.has(cid);
  const handled = new Set<string>();

  const bodyWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.34, metalness: 0.12 });
  const darkSlate = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5, metalness: 0.35 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35, metalness: 0.22 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.78 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.04 });
  const bracketMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.6 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.45 });

  // Structural: torso, head, neck, ears, tail.
  const torsoGroup = new THREE.Group();
  torsoGroup.name = 'enclosure-torso';
  torsoGroup.add(
    makeBox([0.175, 0.036, 0.088], [0, -0.008, 0], darkSlate, 'dog-belly'),
    makeBox([0.188, 0.028, 0.098], [0, 0.017, 0], bodyWhite, 'dog-shell'),
  );
  for (const side of [-1, 1]) {
    torsoGroup.add(makeBox([0.155, 0.008, 0.004], [0, 0.016, side * 0.050], orangeMat, `dog-stripe-${side}`));
  }
  const head = new THREE.Group();
  head.position.set(0.102, 0.028, 0);
  head.rotation.z = -0.14;
  const neck = makeCylinder(0.016, 0.020, 0.032, [-0.012, -0.012, 0], darkSlate, 16);
  neck.rotation.z = 0.35;
  head.add(neck);
  head.add(makeBox([0.044, 0.038, 0.062], [0, 0, 0], bodyWhite, 'dog-cranium'));
  head.add(makeBox([0.010, 0.028, 0.054], [0.020, 0, 0], darkSlate, 'dog-visor'));
  for (const side of [-1, 1]) {
    const ear = makeBox([0.012, 0.024, 0.014], [-0.006, 0.025, side * 0.022], orangeMat, `dog-ear-${side}`);
    ear.rotation.x = side * 0.22;
    ear.rotation.z = -0.15;
    head.add(ear);
  }
  torsoGroup.add(head);
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.092, 0.018, 0);
  tailPivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.042, 0.036, 0), 0.006, 0.003, orangeMat));
  torsoGroup.add(tailPivot);
  root.add(torsoGroup);
  tagStructural(subPartObjects, 'enclosure-torso', torsoGroup);

  // Structural: electronics deck on top of the torso.
  const deckGroup = new THREE.Group();
  deckGroup.name = 'chassis-deck';
  deckGroup.add(makeBox([0.16, 0.008, 0.10], [0, 0.035, 0], deckMat, 'dog-chassis-deck'));
  root.add(deckGroup);
  tagStructural(subPartObjects, 'chassis-deck', deckGroup);

  const legDefs: Array<{ tag: string; pos: [number, number, number] }> = [
    { tag: 'fl', pos: [0.068, -0.01, -0.055] },
    { tag: 'fr', pos: [0.068, -0.01, 0.055] },
    { tag: 'rl', pos: [-0.068, -0.01, -0.055] },
    { tag: 'rr', pos: [-0.068, -0.01, 0.055] },
  ];

  // Structural: hip brackets attached to the torso sides.
  const bracketGroup = new THREE.Group();
  bracketGroup.name = 'mount-brackets';
  for (const def of legDefs) {
    bracketGroup.add(makeBox([0.032, 0.022, 0.024], def.pos, bracketMat, `dog-hip-bracket-${def.tag}`));
  }
  root.add(bracketGroup);
  tagStructural(subPartObjects, 'mount-brackets', bracketGroup);

  // Components on the chassis deck.
  const deckTop = 0.039;
  if (should('uno')) {
    const g = createRigComponent(root, 'uno', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.035, deckTop, -0.020);
    handled.add('uno');
  }
  if (should('battery')) {
    const g = createRigComponent(root, 'battery', opts, subPartObjects, available);
    if (g) placeBottom(g, 0.040, deckTop, -0.015);
    handled.add('battery');
  }
  if (should('buck')) {
    const g = createRigComponent(root, 'buck', opts, subPartObjects, available);
    if (g) placeBottom(g, 0.0, deckTop, 0.030);
    handled.add('buck');
  }
  if (should('cap')) {
    const g = createRigComponent(root, 'cap', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.070, deckTop, 0.035);
    handled.add('cap');
  }
  if (should('res-status')) {
    const g = createRigComponent(root, 'res-status', opts, subPartObjects, available);
    if (g) placeBottom(g, 0.025, deckTop, 0.012);
    handled.add('res-status');
  }
  if (should('buzzer')) {
    const g = createRigComponent(root, 'buzzer', opts, subPartObjects, available);
    if (g) placeBottom(g, 0.065, deckTop, 0.035);
    handled.add('buzzer');
  }
  const statusMats: THREE.MeshStandardMaterial[] = [];
  if (should('led-status')) {
    const g = createRigComponent(root, 'led-status', opts, subPartObjects, available);
    if (g) {
      placeBottom(g, 0.065, deckTop, -0.045);
      statusMats.push(...getPartLedMaterials(g));
    }
    handled.add('led-status');
  }

  // Component: ultrasonic eyes mounted at the front of the head.
  if (should('ultrasonic')) {
    const g = createRigComponent(root, 'ultrasonic', opts, subPartObjects, available);
    if (g) {
      // Head is at (0.102, 0.028) rotated -0.14 rad; pod sits 22 mm ahead of the head origin.
      const hx = 0.102 + 0.022 * Math.cos(0.14);
      const hy = 0.028 - 0.022 * Math.sin(0.14);
      placeCentered(g, hx, hy, 0);
    }
    handled.add('ultrasonic');
  }

  // 8 servo components + articulated legs. Leg lengths match the MuJoCo twin (spawnZ ~0.126 m).
  const thighLen = 0.052;
  const shinLen = 0.052;
  const footRadius = 0.010;
  const legs: Array<{ hipId: string; kneeId: string; hipPivot: THREE.Group; kneePivot: THREE.Group }> = [];
  for (const def of legDefs) {
    const hipId = `servo_${def.tag}_hip`;
    const kneeId = `servo_${def.tag}_knee`;
    const [mx, my, mz] = def.pos;

    // Fixed servo body attached to the hip bracket.
    if (should(hipId)) {
      const hipBody = createRigComponent(root, hipId, opts, subPartObjects, available);
      if (hipBody) {
        const h = getPartHeightM(hipBody);
        hipBody.position.set(mx, my - h / 2, mz);
      }
      handled.add(hipId);
    }

    const hipPivot = new THREE.Group();
    hipPivot.name = `dog-hip-pivot-${def.tag}`;
    hipPivot.position.set(mx, my, mz);
    const hipHub = makeCylinder(0.012, 0.012, 0.022, [0, 0, 0], orangeMat, 16);
    hipHub.rotation.x = Math.PI / 2;
    hipPivot.add(hipHub);
    hipPivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.006, -thighLen, 0), 0.011, 0.008, bodyWhite));
    hipPivot.add(makeBox([0.016, thighLen * 0.45, 0.014], [-0.003, -thighLen * 0.42, 0], darkSlate, `dog-thigh-accent-${def.tag}`));
    root.add(hipPivot);
    tagSubPart(subPartObjects, hipId, hipPivot, available);

    // Structural knee bracket rides with the hip pivot.
    const kneeBracket = makeBox([0.024, 0.018, 0.020], [-0.006, -thighLen, 0], bracketMat, `dog-knee-bracket-${def.tag}`);
    hipPivot.add(kneeBracket);
    tagSubPart(subPartObjects, 'mount-brackets', kneeBracket, null);

    const kneePivot = new THREE.Group();
    kneePivot.name = `dog-knee-pivot-${def.tag}`;
    kneePivot.position.set(-0.006, -thighLen, 0);
    hipPivot.add(kneePivot);

    if (should(kneeId)) {
      const kneeBody = makeComponentGroup(kneeId, opts);
      const h = getPartHeightM(kneeBody);
      kneeBody.position.set(0, -h / 2, 0);
      kneePivot.add(kneeBody);
      handled.add(kneeId);
    }
    const kneeJoint = makeCylinder(0.009, 0.009, 0.018, [0, 0, 0], metalMat, 16);
    kneeJoint.rotation.x = Math.PI / 2;
    kneePivot.add(kneeJoint);
    kneePivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.006, -shinLen, 0), 0.008, 0.006, darkSlate));
    const paw = new THREE.Mesh(new THREE.SphereGeometry(footRadius, 16, 12), rubberMat);
    paw.position.set(0.006, -shinLen, 0);
    paw.scale.set(1.25, 0.9, 1.0);
    paw.castShadow = true;
    paw.receiveShadow = true;
    kneePivot.add(paw);
    tagSubPart(subPartObjects, kneeId, kneePivot, available);

    legs.push({ hipId, kneeId, hipPivot, kneePivot });
  }

  placeExtraRigComponents(root, opts, subPartObjects, available, handled, {
    minX: -0.074,
    maxX: 0.074,
    minZ: -0.044,
    maxZ: 0.044,
    surfaceY: deckTop,
  });

  const ledIds = classifyLedIds(opts);
  const restHeightM = computeRestHeightM(root);

  return {
    rigType: 'robot-dog',
    root,
    restHeightM,
    cameraFraming: RIG_CAMERA_FRAMING['robot-dog'],
    subPartObjects,
    update(frame, _dt, wallSec) {
      for (const leg of legs) {
        leg.hipPivot.rotation.z = readServoRad(frame, leg.hipId);
        leg.kneePivot.rotation.z = readServoRad(frame, leg.kneeId);
      }
      const wagSpeed = frame.status === 'running' ? 6.5 : 1.0;
      const wagAmp = frame.status === 'running' ? 0.35 : 0.08;
      tailPivot.rotation.y = Math.sin(wallSec * wagSpeed) * wagAmp;

      const blueDuty = ledIds.blue.length ? readLedDuty(frame, ledIds.blue) : 0.4;
      setLedIntensity(statusMats, 0.25 + blueDuty * 2.4);
    },
    dispose: () => disposeGroup(root),
  };
}

// ── 3. Smart Dustbin (hinged lid driven live by servos[0]!) ──────────────────

function createSmartDustbinRig(opts: CreateRigOptions): RigController {
  const root = new THREE.Group();
  root.name = 'rig-smart-dustbin';
  const subPartObjects = new Map<string, THREE.Object3D[]>();
  const available = makeAvailableSet(opts);
  const componentSet = getRigComponentIds(opts, SMART_DUSTBIN_DEFAULT_COMPONENTS);
  const should = (cid: string) => componentSet.has(cid);
  const handled = new Set<string>();

  const binWhite = new THREE.MeshStandardMaterial({ color: 0xe8ecf0, roughness: 0.38, metalness: 0.1 });
  const trimDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.52, metalness: 0.25 });
  const innerDark = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9, metalness: 0.02 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.78 });
  const trayMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.35 });

  const binW = 0.145;
  const binD = 0.135;
  const binH = 0.185;
  const wallT = 0.010;
  const baseY = 0.008;

  // Structural: enclosure body (base, walls, floor, rim collars, front bezel).
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'enclosure-body';
  bodyGroup.add(makeBox([binW + 0.014, 0.016, binD + 0.014], [0, baseY, 0], trimDark, 'dustbin-base'));
  bodyGroup.add(makeBox([wallT, binH, binD], [binW / 2 - wallT / 2, baseY + binH / 2 + 0.008, 0], binWhite, 'dustbin-front-wall'));
  bodyGroup.add(makeBox([wallT, binH, binD], [-binW / 2 + wallT / 2, baseY + binH / 2 + 0.008, 0], binWhite, 'dustbin-back-wall'));
  for (const side of [-1, 1]) {
    bodyGroup.add(makeBox([binW - wallT * 2, binH, wallT], [0, baseY + binH / 2 + 0.008, side * (binD / 2 - wallT / 2)], binWhite, `dustbin-side-wall-${side}`));
  }
  bodyGroup.add(makeBox([binW - wallT * 2, 0.012, binD - wallT * 2], [0, baseY + 0.016, 0], innerDark, 'dustbin-floor'));
  const rimY = baseY + binH + 0.011;
  bodyGroup.add(makeBox([0.016, 0.014, binD + 0.010], [binW / 2 - 0.005, rimY, 0], trimDark, 'dustbin-collar-front'));
  bodyGroup.add(makeBox([0.016, 0.014, binD + 0.010], [-binW / 2 + 0.005, rimY, 0], trimDark, 'dustbin-collar-back'));
  for (const side of [-1, 1]) {
    bodyGroup.add(makeBox([binW + 0.010, 0.014, 0.016], [0, rimY, side * (binD / 2 - 0.005)], trimDark, `dustbin-collar-side-${side}`));
  }
  bodyGroup.add(makeBox([0.014, 0.048, 0.088], [binW / 2 + 0.005, baseY + binH * 0.72, 0], trimDark, 'dustbin-bezel'));
  root.add(bodyGroup);
  tagStructural(subPartObjects, 'enclosure-body', bodyGroup);

  // Structural: side electronics tray attached to the left bin wall.
  const trayGroup = new THREE.Group();
  trayGroup.name = 'electronics-tray';
  trayGroup.add(makeBox([0.095, 0.012, 0.150], [-0.108, 0.085, 0], trayMat, 'dustbin-electronics-tray'));
  root.add(trayGroup);
  tagStructural(subPartObjects, 'electronics-tray', trayGroup);

  // Structural: servo mount bracket linking the left rim to the SG90 body.
  const servoBracketGroup = new THREE.Group();
  servoBracketGroup.name = 'mount-servo';
  servoBracketGroup.add(makeBox([0.030, 0.016, 0.020], [-0.080, rimY + 0.008, 0.050], trimDark, 'dustbin-servo-bracket'));
  root.add(servoBracketGroup);
  tagStructural(subPartObjects, 'mount-servo', servoBracketGroup);

  // Structural: hinged lid (separate from the servo component).
  const hingePivot = new THREE.Group();
  hingePivot.name = 'enclosure-lid';
  hingePivot.position.set(-binW / 2, rimY + 0.009, 0);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, binD * 0.72, 16), metalMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.castShadow = true;
  hingePivot.add(barrel);
  hingePivot.add(makeBox([binW + 0.012, 0.014, binD + 0.012], [binW / 2, 0.007, 0], binWhite, 'dustbin-lid'));
  hingePivot.add(makeBox([binW - 0.022, 0.006, binD - 0.026], [binW / 2, 0.015, 0], trimDark, 'dustbin-lid-trim'));
  hingePivot.add(makeBox([0.014, 0.006, 0.044], [binW + 0.006, 0.010, 0], metalMat, 'dustbin-handle'));
  root.add(hingePivot);
  tagStructural(subPartObjects, 'enclosure-lid', hingePivot);

  // Components on the tray.
  if (should('uno')) {
    const g = createRigComponent(root, 'uno', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.108, 0.091, -0.040);
    handled.add('uno');
  }
  if (should('battery')) {
    const g = createRigComponent(root, 'battery', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.108, 0.091, 0.045);
    handled.add('battery');
  }
  if (should('cap')) {
    const g = createRigComponent(root, 'cap', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.145, 0.091, 0.005);
    handled.add('cap');
  }
  if (should('buzzer')) {
    const g = createRigComponent(root, 'buzzer', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.075, 0.091, 0.005);
    handled.add('buzzer');
  }
  const resistorDefs: Array<[string, number, number]> = [
    ['res-green', -0.125, -0.003],
    ['res-red', -0.125, 0.012],
  ];
  for (const [cid, x, z] of resistorDefs) {
    if (!should(cid)) continue;
    const g = createRigComponent(root, cid, opts, subPartObjects, available);
    if (g) placeBottom(g, x, 0.091, z);
    handled.add(cid);
  }

  // Components mounted on the left wall: buck converter and OLED status display.
  if (should('buck')) {
    const g = createRigComponent(root, 'buck', opts, subPartObjects, available);
    if (g) {
      g.rotation.z = Math.PI / 2;
      placeCentered(g, -0.073, 0.120, -0.030);
    }
    handled.add('buck');
  }
  if (should('oled')) {
    const g = createRigComponent(root, 'oled', opts, subPartObjects, available);
    if (g) {
      g.rotation.z = Math.PI / 2;
      placeCentered(g, -0.073, 0.120, 0.030);
    }
    handled.add('oled');
  }

  // Components on the front bezel: ultrasonic sensor and status LEDs.
  if (should('ultrasonic')) {
    const g = createRigComponent(root, 'ultrasonic', opts, subPartObjects, available);
    if (g) placeCentered(g, binW / 2 + 0.006, baseY + binH * 0.72, 0);
    handled.add('ultrasonic');
  }
  const ledVisuals = new Map<string, THREE.MeshStandardMaterial[]>();
  for (const [cid, z] of [['led-green', -0.032], ['led-red', 0.032]] as const) {
    if (!should(cid)) continue;
    const g = createRigComponent(root, cid, opts, subPartObjects, available);
    if (!g) continue;
    g.rotation.z = -Math.PI / 2;
    placeCentered(g, binW / 2 + 0.009, baseY + binH * 0.72, z);
    ledVisuals.set(cid, getPartLedMaterials(g));
    handled.add(cid);
  }

  // Servo body sits on the bracket behind the hinge, separate from the lid.
  if (should('servo')) {
    const servoBody = createRigComponent(root, 'servo', opts, subPartObjects, available);
    if (servoBody) placeBottom(servoBody, -0.0905, rimY, 0.050);
    handled.add('servo');
    // Servo horn is part of the servo component, but follows the lid hinge.
    const hornGroup = new THREE.Group();
    hornGroup.name = 'servo-horn';
    const hornCyl = makeCylinder(0.005, 0.005, 0.010, [0, 0, 0.050], metalMat, 14);
    hornCyl.rotation.x = Math.PI / 2;
    hornGroup.add(hornCyl);
    hornGroup.add(makeBox([0.016, 0.005, 0.010], [0.008, 0, 0.050], metalMat, 'servo-horn-arm'));
    hingePivot.add(hornGroup);
    tagSubPart(subPartObjects, 'servo', hornGroup, available);
  }

  placeExtraRigComponents(root, opts, subPartObjects, available, handled, {
    minX: -0.152,
    maxX: -0.062,
    minZ: -0.070,
    maxZ: 0.070,
    surfaceY: 0.091,
  });

  const ledIds = classifyLedIds(opts);
  const applyLed = (cid: string, duty: number) => {
    const mats = ledVisuals.get(cid);
    if (!mats) return;
    setLedIntensity(mats, duty > 0.02 ? 0.8 + duty * 2.4 : 0.06);
  };

  let smoothedDeg = 0;
  const restHeightM = computeRestHeightM(root);

  return {
    rigType: 'smart-dustbin',
    root,
    restHeightM,
    cameraFraming: RIG_CAMERA_FRAMING['smart-dustbin'],
    subPartObjects,
    update(frame, dt) {
      const targetDeg = readPrimaryServoDeg(frame, opts.servos);
      const alpha = dt > 0 ? Math.min(1, dt * 16) : 1;
      smoothedDeg += (targetDeg - smoothedDeg) * alpha;
      const openAngleRad = (Math.max(0, Math.min(115, smoothedDeg)) * Math.PI) / 180;
      hingePivot.rotation.z = openAngleRad;

      const gDuty = readLedDuty(frame, ledIds.green.length ? ledIds.green : ['led-green']);
      const rDuty = readLedDuty(frame, ledIds.red.length ? ledIds.red : ['led-red']);
      applyLed('led-green', gDuty);
      applyLed('led-red', rDuty);
    },
    dispose: () => disposeGroup(root),
  };
}

// ── 4. Traffic Light (Red / Yellow / Green glowing signal mast!) ─────────────

function createTrafficLightRig(opts: CreateRigOptions): RigController {
  const root = new THREE.Group();
  root.name = 'rig-traffic-light';
  const subPartObjects = new Map<string, THREE.Object3D[]>();
  const available = makeAvailableSet(opts);
  const componentSet = getRigComponentIds(opts, TRAFFIC_LIGHT_DEFAULT_COMPONENTS);
  const should = (cid: string) => componentSet.has(cid);
  const handled = new Set<string>();

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.72 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.55, metalness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.6 });
  const trayMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.35 });

  // Structural: electronics tray on the ground, overlapping the mast base.
  const trayGroup = new THREE.Group();
  trayGroup.name = 'electronics-tray';
  trayGroup.add(makeBox([0.14, 0.012, 0.105], [-0.082, 0.006, 0.015], trayMat, 'electronics-tray-plate'));
  root.add(trayGroup);
  tagStructural(subPartObjects, 'electronics-tray', trayGroup);

  // Structural: mast + base + collar.
  const mastGroup = new THREE.Group();
  mastGroup.name = 'mount-mast';
  mastGroup.add(
    makeCylinder(0.068, 0.078, 0.022, [0, 0.011, 0], housingMat, 32),
    makeCylinder(0.024, 0.032, 0.018, [0, 0.028, 0], accentMat, 24),
    makeCylinder(0.012, 0.015, 0.145, [0, 0.100, 0], poleMat, 24),
  );
  root.add(mastGroup);
  tagStructural(subPartObjects, 'mount-mast', mastGroup);

  // Structural: light head housing, cap, and lens housings.
  const headY = 0.228;
  const headGroup = new THREE.Group();
  headGroup.name = 'enclosure-head';
  headGroup.add(
    makeBox([0.062, 0.172, 0.076], [0, headY, 0], housingMat, 'traffic-housing'),
    makeBox([0.056, 0.010, 0.068], [0, headY + 0.088, 0], accentMat, 'traffic-cap'),
  );

  type LensVisual = {
    compId: string;
    mat: THREE.MeshStandardMaterial;
    halo: THREE.Mesh;
    haloMat: THREE.MeshBasicMaterial;
    color: THREE.Color;
    offColor: THREE.Color;
    pos: THREE.Vector3;
    duty: number;
  };
  const makeLens = (compId: string, yOffset: number, hexColor: number, offHex: number, restEmissive: number): LensVisual => {
    const lensGroup = new THREE.Group();
    lensGroup.name = `traffic-lens-${compId}`;
    const lensMat = new THREE.MeshStandardMaterial({
      color: offHex,
      emissive: hexColor,
      emissiveIntensity: restEmissive,
      roughness: 0.18,
      metalness: 0.05,
      toneMapped: false,
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.022, 22, 16), lensMat);
    lens.scale.set(0.42, 1, 1);
    lens.position.set(0.030, headY + yOffset, 0);
    lens.castShadow = true;
    lensGroup.add(lens);

    const hood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.028, 20, 1, true, Math.PI * 1.15, Math.PI * 0.7),
      new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide }),
    );
    hood.rotation.z = -Math.PI / 2;
    hood.position.set(0.042, headY + yOffset + 0.002, 0);
    lensGroup.add(hood);

    const haloMat = new THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.032, 18, 12), haloMat);
    halo.position.set(0.034, headY + yOffset, 0);
    halo.visible = false;
    lensGroup.add(halo);

    headGroup.add(lensGroup);
    return {
      compId,
      mat: lensMat,
      halo,
      haloMat,
      color: new THREE.Color(hexColor),
      offColor: new THREE.Color(offHex),
      pos: new THREE.Vector3(0.068, headY + yOffset, 0),
      duty: 0,
    };
  };

  const redLens = makeLens('led-red', 0.052, 0xff2a2a, 0x3b1111, 0.22);
  const yellowLens = makeLens('led-yellow', 0, 0xffbf1a, 0x3d2e08, 0.22);
  const greenLens = makeLens('led-green', -0.052, 0x16e06a, 0x0b361e, 0.65);

  root.add(headGroup);
  tagStructural(subPartObjects, 'enclosure-head', headGroup);

  // Components on the head: LEDs (separate from lens housings) and LDR.
  const ledVisuals = new Map<string, THREE.MeshStandardMaterial[]>();
  const ledOffsets: Array<[string, number]> = [
    ['led-red', 0.052],
    ['led-yellow', 0],
    ['led-green', -0.052],
  ];
  for (const [cid, yOffset] of ledOffsets) {
    if (!should(cid)) continue;
    const g = createRigComponent(root, cid, opts, subPartObjects, available);
    if (!g) continue;
    g.rotation.z = -Math.PI / 2;
    placeCentered(g, 0.034, headY + yOffset, 0);
    ledVisuals.set(cid, getPartLedMaterials(g));
    handled.add(cid);
  }

  const ldrMaterials: THREE.MeshStandardMaterial[] = [];
  if (should('ldr')) {
    const ldr = createRigComponent(root, 'ldr', opts, subPartObjects, available);
    if (ldr) {
      placeBottom(ldr, 0, headY + 0.093, 0);
      ldrMaterials.push(...getPartLdrMaterials(ldr));
    }
    handled.add('ldr');
  }

  // Components on the electronics tray: Uno, three 220Ω resistors, buzzer.
  if (should('uno')) {
    const uno = createRigComponent(root, 'uno', opts, subPartObjects, available);
    if (uno) placeBottom(uno, -0.095, 0.012, 0.005);
    handled.add('uno');
  }
  const resistorDefs: Array<[string, number, number]> = [
    ['res-red', -0.135, 0.045],
    ['res-yellow', -0.115, 0.045],
    ['res-green', -0.095, 0.045],
  ];
  for (const [cid, x, z] of resistorDefs) {
    if (!should(cid)) continue;
    const g = createRigComponent(root, cid, opts, subPartObjects, available);
    if (g) placeBottom(g, x, 0.012, z);
    handled.add(cid);
  }
  if (should('buzzer')) {
    const g = createRigComponent(root, 'buzzer', opts, subPartObjects, available);
    if (g) placeBottom(g, -0.045, 0.012, 0.050);
    handled.add('buzzer');
  }

  placeExtraRigComponents(root, opts, subPartObjects, available, handled, {
    minX: -0.150,
    maxX: -0.014,
    minZ: -0.035,
    maxZ: 0.068,
    surfaceY: 0.012,
  });

  const ledIds = classifyLedIds(opts);
  const applyLens = (lens: LensVisual, duty: number) => {
    lens.duty = duty;
    if (duty > 0.02) {
      lens.mat.color.copy(lens.color);
      lens.mat.emissiveIntensity = 1.6 + duty * 2.8;
      lens.halo.visible = true;
      lens.haloMat.opacity = Math.min(0.32, 0.12 + duty * 0.20);
      lens.halo.scale.setScalar(0.82 + duty * 0.22);
    } else {
      lens.mat.color.copy(lens.offColor);
      lens.mat.emissiveIntensity = 0.03;
      lens.halo.visible = false;
      lens.haloMat.opacity = 0;
    }
  };
  const applyLed = (cid: string, duty: number) => {
    const mats = ledVisuals.get(cid);
    if (!mats) return;
    setLedIntensity(mats, duty > 0.02 ? 0.8 + duty * 2.4 : 0.08);
  };

  const restHeightM = computeRestHeightM(root);

  return {
    rigType: 'traffic-light',
    root,
    restHeightM,
    cameraFraming: RIG_CAMERA_FRAMING['traffic-light'],
    subPartObjects,
    update(frame) {
      const rDuty = readLedDuty(frame, ledIds.red.length ? ledIds.red : ['led-red']);
      const yDuty = readLedDuty(frame, ledIds.yellow.length ? ledIds.yellow : ['led-yellow']);
      const gDuty = readLedDuty(frame, ledIds.green.length ? ledIds.green : ['led-green']);
      applyLens(redLens, rDuty);
      applyLens(yellowLens, yDuty);
      applyLens(greenLens, gDuty);
      applyLed('led-red', rDuty);
      applyLed('led-yellow', yDuty);
      applyLed('led-green', gDuty);

      const lightSensor = Object.entries(frame.sensors ?? {}).find(([k]) => /ldr|light|photo/i.test(k));
      const lightLevel = lightSensor ? clamp01(lightSensor[1].value) : 0.7;
      for (const m of ldrMaterials) m.emissiveIntensity = 0.08 + lightLevel * 0.65;
    },
    getLightCandidates() {
      const out: RigLightCandidate[] = [];
      for (const l of [redLens, yellowLens, greenLens]) {
        if (l.duty > 0.02) {
          out.push({ posChassis: l.pos, color: l.color, intensity: 0.28 * l.duty, distance: 0.42 });
        }
      }
      return out;
    },
    dispose: () => disposeGroup(root),
  };
}

function findRigPartForConfig(rig: RigController, componentId: string): THREE.Object3D | null {
  const list = rig.subPartObjects.get(componentId) ?? [];
  for (const obj of list) {
    if (obj.name === `part-${componentId}`) return obj;
    let found: THREE.Object3D | null = null;
    obj.traverse((child) => {
      if (!found && child.name === `part-${componentId}`) found = child;
    });
    if (found) return found;
  }
  return null;
}

/** Apply persisted Design edits (rigOffset in rig-local meters, rigYawDeg) to rig parts. */
function applyRigComponentConfigs(rig: RigController, configs?: Record<string, Record<string, unknown>>): void {
  if (!configs) return;
  for (const [cid, cfg] of Object.entries(configs)) {
    if (!cfg) continue;
    const part = findRigPartForConfig(rig, cid);
    if (!part) continue;
    const rawOffset = cfg.rigOffset;
    if (Array.isArray(rawOffset) && rawOffset.length === 3 && rawOffset.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      part.position.x += rawOffset[0] as number;
      part.position.y += rawOffset[1] as number;
      part.position.z += rawOffset[2] as number;
    }
    const rawYaw = cfg.rigYawDeg;
    if (typeof rawYaw === 'number' && Number.isFinite(rawYaw)) {
      part.rotateY(THREE.MathUtils.degToRad(rawYaw));
    }
  }
}

/** Create the shared procedural articulated rig for a `SimRigType`. */
export function createProceduralRig(rigType: SimRigType, opts: CreateRigOptions = {}): RigController {
  const rig =
    rigType === 'rl-robot-spider'
      ? createSpiderRig(opts)
      : rigType === 'robot-dog'
        ? createRobotDogRig(opts)
        : rigType === 'smart-dustbin'
          ? createSmartDustbinRig(opts)
          : createTrafficLightRig(opts);
  applyRigComponentConfigs(rig, opts.componentConfigByComponent);
  return rig;
}

/** Convenience wrapper for Simulate Mode given a compiled `DigitalTwinManifest`. */
export function createProceduralRigFromManifest(manifest: RigManifestLike): RigController | null {
  const rigType = readRigType(manifest);
  if (!rigType) return null;
  const placements = manifest.robot?.placements ?? {};
  const componentIds = Object.keys(placements);
  const partIdByComponent: Record<string, string> = {};
  const partBboxByComponent: Record<string, [number, number, number]> = {};
  for (const [cid, pl] of Object.entries(placements)) {
    if (pl.partId) partIdByComponent[cid] = pl.partId;
    if (pl.bboxMm && pl.bboxMm.length === 3) {
      partBboxByComponent[cid] = [pl.bboxMm[0], pl.bboxMm[1], pl.bboxMm[2]];
    }
  }
  const componentConfigByComponent: Record<string, Record<string, unknown>> = {};
  for (const [cid, pl] of Object.entries(placements)) {
    if (pl.config && typeof pl.config === 'object') componentConfigByComponent[cid] = pl.config;
  }
  return createProceduralRig(rigType, {
    componentIds,
    partIdByComponent,
    partBboxByComponent,
    servos: manifest.robot?.servos,
    ...(Object.keys(componentConfigByComponent).length > 0 ? { componentConfigByComponent } : {}),
  });
}
