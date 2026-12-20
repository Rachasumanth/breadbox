import * as THREE from 'three';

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
    placements?: Record<string, { partId?: string }>;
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
  /** Ordered servo definitions from manifest (used for smart-dustbin primary servo lookup). */
  servos?: Array<{ id: string; componentId: string; jointId?: string }>;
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

function makeUltrasonicPod(accentHex = 0x38bdf8): THREE.Group {
  const pod = new THREE.Group();
  const pcbMat = new THREE.MeshStandardMaterial({ color: 0x164e63, roughness: 0.48, metalness: 0.2 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4dbe3, roughness: 0.28, metalness: 0.8 });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    emissive: accentHex,
    emissiveIntensity: 0.75,
    roughness: 0.2,
    metalness: 0.3,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.020, 0.044), pcbMat);
  body.castShadow = true;
  pod.add(body);

  for (const z of [-0.012, 0.012]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0076, 0.0076, 0.011, 20), rimMat);
    barrel.rotation.z = -Math.PI / 2;
    barrel.position.set(0.008, 0, z);
    barrel.castShadow = true;
    pod.add(barrel);

    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0056, 0.0056, 0.002, 16), eyeMat);
    mesh.rotation.z = -Math.PI / 2;
    mesh.position.set(0.013, 0, z);
    pod.add(mesh);
  }
  return pod;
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

// ── 1. RL Robot Spider (exact spider.xml geometry!) ──────────────────────────

function createSpiderRig(opts: CreateRigOptions): RigController {
  const root = new THREE.Group();
  root.name = 'rig-rl-robot-spider';
  const subPartObjects = new Map<string, THREE.Object3D[]>();
  const available = makeAvailableSet(opts);

  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.42, metalness: 0.55 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.55, metalness: 0.35 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.36, metalness: 0.25 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.78 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.9, metalness: 0.05 });

  // Carapace group -> 'uno'
  const carapaceGroup = new THREE.Group();
  carapaceGroup.name = 'spider-carapace';
  root.add(carapaceGroup);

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

  tagSubPart(subPartObjects, 'uno', carapaceGroup, available);

  // Glowing controller status LED ring -> 'led-status'
  const statusRingMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 1.5,
    roughness: 0.25,
    toneMapped: false,
  });
  const statusRing = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.003, 12, 32), statusRingMat);
  statusRing.rotation.x = Math.PI / 2;
  statusRing.position.y = 0.0235;
  root.add(statusRing);
  tagSubPart(subPartObjects, 'led-status', statusRing, available);

  // Front ultrasonic sensor pod -> 'ultrasonic'
  const pod = makeUltrasonicPod(0x06b6d4);
  pod.position.set(0.060, 0.006, 0);
  root.add(pod);
  tagSubPart(subPartObjects, 'ultrasonic', pod, available);

  const legs: Array<{ hipId: string; kneeId: string; coxaPivot: THREE.Group; kneePivot: THREE.Group; azRad: number }> = [];
  const legDefs: Array<{ tag: string; physPos: [number, number, number]; azDeg: number }> = [
    { tag: 'fl', physPos: [0.050, 0.046, 0], azDeg: 45 },
    { tag: 'fr', physPos: [0.050, -0.046, 0], azDeg: -45 },
    { tag: 'rl', physPos: [-0.050, 0.046, 0], azDeg: 135 },
    { tag: 'rr', physPos: [-0.050, -0.046, 0], azDeg: -135 },
  ];

  for (const def of legDefs) {
    const hipId = `servo_${def.tag}_hip`;
    const kneeId = `servo_${def.tag}_knee`;
    const azRad = (def.azDeg * Math.PI) / 180;
    const mount = new THREE.Group();
    mount.position.set(def.physPos[0], def.physPos[2], -def.physPos[1]);
    mount.rotation.y = azRad;
    root.add(mount);

    const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.022, 16), orangeMat);
    shoulder.castShadow = true;
    mount.add(shoulder);

    const coxaPivot = new THREE.Group();
    mount.add(coxaPivot);

    const coxaServo = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.017, 0.015), carbonMat);
    coxaServo.position.set(0.013, 0, 0);
    coxaServo.castShadow = true;
    coxaPivot.add(coxaServo);

    const coxaArm = makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.032, 0, 0), 0.0085, 0.0085, steelMat);
    coxaPivot.add(coxaArm);

    tagSubPart(subPartObjects, hipId, shoulder, available);
    tagSubPart(subPartObjects, hipId, coxaServo, available);
    tagSubPart(subPartObjects, hipId, coxaArm, available);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0.032, 0, 0);
    coxaPivot.add(kneePivot);

    const kneeHub = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.020, 16), orangeMat);
    kneeHub.rotation.x = Math.PI / 2;
    kneeHub.castShadow = true;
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

    legs.push({ hipId, kneeId, coxaPivot, kneePivot, azRad });
  }

  let ringColor = new THREE.Color(0x10b981);
  let activeIntensity = 1.5;
  const lightPos = new THREE.Vector3(0, 0.04, 0);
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
      statusRingMat.color.copy(ringColor);
      statusRingMat.emissive.copy(ringColor);
      statusRingMat.emissiveIntensity = activeIntensity;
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

  const bodyWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.34, metalness: 0.12 });
  const darkSlate = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5, metalness: 0.35 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35, metalness: 0.22 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.78 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.04 });

  // Torso group -> 'uno'
  const torsoGroup = new THREE.Group();
  torsoGroup.name = 'dog-torso';
  root.add(torsoGroup);

  const belly = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.036, 0.088), darkSlate);
  belly.position.y = -0.008;
  belly.castShadow = true;
  belly.receiveShadow = true;
  torsoGroup.add(belly);

  const shell = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.028, 0.098), bodyWhite);
  shell.position.y = 0.017;
  shell.castShadow = true;
  shell.receiveShadow = true;
  torsoGroup.add(shell);

  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.008, 0.004), orangeMat);
    stripe.position.set(0, 0.016, side * 0.050);
    torsoGroup.add(stripe);
  }

  // Head assembly
  const head = new THREE.Group();
  head.position.set(0.102, 0.028, 0);
  head.rotation.z = -0.14;
  torsoGroup.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.020, 0.032, 16), darkSlate);
  neck.position.set(-0.012, -0.012, 0);
  neck.rotation.z = 0.35;
  head.add(neck);

  const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.038, 0.062), bodyWhite);
  cranium.castShadow = true;
  head.add(cranium);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.028, 0.054), darkSlate);
  visor.position.set(0.020, 0, 0);
  head.add(visor);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.024, 0.014), orangeMat);
    ear.position.set(-0.006, 0.025, side * 0.022);
    ear.rotation.x = side * 0.22;
    ear.rotation.z = -0.15;
    ear.castShadow = true;
    head.add(ear);
  }

  // Rear tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.092, 0.018, 0);
  torsoGroup.add(tailPivot);
  tailPivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.042, 0.036, 0), 0.006, 0.003, orangeMat));

  tagSubPart(subPartObjects, 'uno', torsoGroup, available);

  // Ultrasonic sensor glowing eyes -> 'ultrasonic'
  const pod = makeUltrasonicPod(0x38bdf8);
  pod.position.set(0.022, 0, 0);
  head.add(pod);
  tagSubPart(subPartObjects, 'ultrasonic', pod, available);

  // Top blue status LED -> 'led-status'
  const ledIds = classifyLedIds(opts);
  const statusMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.45,
    roughness: 0.2,
    toneMapped: false,
  });
  const statusStrip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.004, 0.014), statusMat);
  statusStrip.position.set(-0.045, 0.032, 0);
  root.add(statusStrip);
  tagSubPart(subPartObjects, 'led-status', statusStrip, available);

  const legs: Array<{ hipId: string; kneeId: string; hipPivot: THREE.Group; kneePivot: THREE.Group }> = [];
  const legDefs: Array<{ tag: string; pos: [number, number, number] }> = [
    { tag: 'fl', pos: [0.068, -0.006, -0.058] },
    { tag: 'fr', pos: [0.068, -0.006, 0.058] },
    { tag: 'rl', pos: [-0.068, -0.006, -0.058] },
    { tag: 'rr', pos: [-0.068, -0.006, 0.058] },
  ];

  const thighLen = 0.068;
  const shinLen = 0.068;

  for (const def of legDefs) {
    const hipId = `servo_${def.tag}_hip`;
    const kneeId = `servo_${def.tag}_knee`;
    const mount = new THREE.Group();
    mount.position.set(def.pos[0], def.pos[1], def.pos[2]);
    root.add(mount);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.022, 18), orangeMat);
    hub.rotation.x = Math.PI / 2;
    hub.castShadow = true;
    mount.add(hub);

    const hipPivot = new THREE.Group();
    mount.add(hipPivot);

    const thigh = makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.008, -thighLen, 0), 0.012, 0.009, bodyWhite);
    hipPivot.add(thigh);
    const thighAccent = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.032, 0.014), darkSlate);
    thighAccent.position.set(-0.004, -thighLen * 0.45, 0);
    hipPivot.add(thighAccent);

    tagSubPart(subPartObjects, hipId, hub, available);
    tagSubPart(subPartObjects, hipId, thigh, available);
    tagSubPart(subPartObjects, hipId, thighAccent, available);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(-0.008, -thighLen, 0);
    hipPivot.add(kneePivot);

    const kneeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.018, 16), metalMat);
    kneeJoint.rotation.x = Math.PI / 2;
    kneeJoint.castShadow = true;
    kneePivot.add(kneeJoint);

    kneePivot.add(makeSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.008, -shinLen, 0), 0.0085, 0.0065, darkSlate));

    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), rubberMat);
    paw.position.set(0.008, -shinLen, 0);
    paw.scale.set(1.25, 0.9, 1.0);
    paw.castShadow = true;
    paw.receiveShadow = true;
    kneePivot.add(paw);

    tagSubPart(subPartObjects, kneeId, kneePivot, available);

    legs.push({ hipId, kneeId, hipPivot, kneePivot });
  }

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
      statusMat.emissiveIntensity = 0.25 + blueDuty * 2.4;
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

  const binWhite = new THREE.MeshStandardMaterial({ color: 0xe8ecf0, roughness: 0.38, metalness: 0.1 });
  const trimDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.52, metalness: 0.25 });
  const innerDark = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9, metalness: 0.02 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.78 });

  const binW = 0.145;
  const binD = 0.135;
  const binH = 0.185;
  const wallT = 0.010;
  const baseY = 0.008;

  // Enclosure body -> 'uno'
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'dustbin-body';
  root.add(bodyGroup);

  const base = new THREE.Mesh(new THREE.BoxGeometry(binW + 0.014, 0.016, binD + 0.014), trimDark);
  base.position.y = baseY;
  base.castShadow = true;
  base.receiveShadow = true;
  bodyGroup.add(base);

  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, binH, binD), binWhite);
  frontWall.position.set(binW / 2 - wallT / 2, baseY + binH / 2 + 0.008, 0);
  frontWall.castShadow = true;
  frontWall.receiveShadow = true;
  bodyGroup.add(frontWall);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, binH, binD), binWhite);
  backWall.position.set(-binW / 2 + wallT / 2, baseY + binH / 2 + 0.008, 0);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  bodyGroup.add(backWall);

  for (const side of [-1, 1]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(binW - wallT * 2, binH, wallT), binWhite);
    sideWall.position.set(0, baseY + binH / 2 + 0.008, side * (binD / 2 - wallT / 2));
    sideWall.castShadow = true;
    sideWall.receiveShadow = true;
    bodyGroup.add(sideWall);
  }

  const floor = new THREE.Mesh(new THREE.BoxGeometry(binW - wallT * 2, 0.012, binD - wallT * 2), innerDark);
  floor.position.set(0, baseY + 0.016, 0);
  bodyGroup.add(floor);

  const rimY = baseY + binH + 0.011;
  const collarFront = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.014, binD + 0.010), trimDark);
  collarFront.position.set(binW / 2 - 0.005, rimY, 0);
  bodyGroup.add(collarFront);
  const collarBack = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.014, binD + 0.010), trimDark);
  collarBack.position.set(-binW / 2 + 0.005, rimY, 0);
  bodyGroup.add(collarBack);
  for (const side of [-1, 1]) {
    const collarSide = new THREE.Mesh(new THREE.BoxGeometry(binW + 0.010, 0.014, 0.016), trimDark);
    collarSide.position.set(0, rimY, side * (binD / 2 - 0.005));
    bodyGroup.add(collarSide);
  }

  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.048, 0.088), trimDark);
  bezel.position.set(binW / 2 + 0.005, baseY + binH * 0.72, 0);
  bezel.castShadow = true;
  bodyGroup.add(bezel);

  tagSubPart(subPartObjects, 'uno', bodyGroup, available);

  // HC-SR04 pod -> 'ultrasonic'
  const pod = makeUltrasonicPod(0x22d3ee);
  pod.position.set(binW / 2 + 0.014, baseY + binH * 0.72, 0);
  root.add(pod);
  tagSubPart(subPartObjects, 'ultrasonic', pod, available);

  // Green & Red status LED indicators -> 'led-green', 'led-red' (rest pose: dim ready red)
  const ledIds = classifyLedIds(opts);
  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 0.06,
    roughness: 0.25,
    toneMapped: false,
  });
  const redMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.45,
    roughness: 0.25,
    toneMapped: false,
  });
  const greenDot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 14, 10), greenMat);
  greenDot.position.set(binW / 2 + 0.011, baseY + binH * 0.56, -0.018);
  root.add(greenDot);
  tagSubPart(subPartObjects, 'led-green', greenDot, available);

  const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 14, 10), redMat);
  redDot.position.set(binW / 2 + 0.011, baseY + binH * 0.56, 0.018);
  root.add(redDot);
  tagSubPart(subPartObjects, 'led-red', redDot, available);

  // Hinged lid pivoted along rear edge -> 'servo'
  const hingePivot = new THREE.Group();
  hingePivot.name = 'smart-dustbin-lid-hinge';
  hingePivot.position.set(-binW / 2, rimY + 0.009, 0);
  root.add(hingePivot);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, binD * 0.72, 16), metalMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.castShadow = true;
  hingePivot.add(barrel);

  const lid = new THREE.Mesh(new THREE.BoxGeometry(binW + 0.012, 0.014, binD + 0.012), binWhite);
  lid.position.set(binW / 2, 0.007, 0);
  lid.castShadow = true;
  lid.receiveShadow = true;
  hingePivot.add(lid);

  const lidTopTrim = new THREE.Mesh(new THREE.BoxGeometry(binW - 0.022, 0.006, binD - 0.026), trimDark);
  lidTopTrim.position.set(binW / 2, 0.015, 0);
  hingePivot.add(lidTopTrim);

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.006, 0.044), metalMat);
  handle.position.set(binW + 0.006, 0.010, 0);
  hingePivot.add(handle);

  tagSubPart(subPartObjects, 'servo', hingePivot, available);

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

      const gDuty = readLedDuty(frame, ledIds.green);
      const rDuty = readLedDuty(frame, ledIds.red);
      greenMat.emissiveIntensity = gDuty > 0.02 ? 0.8 + gDuty * 2.4 : 0.06;
      redMat.emissiveIntensity = rDuty > 0.02 ? 0.8 + rDuty * 2.4 : 0.06;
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

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.72 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.55, metalness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.6 });

  // Mast/base/housing group -> 'uno'
  const mastGroup = new THREE.Group();
  mastGroup.name = 'traffic-mast';
  root.add(mastGroup);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.022, 32), housingMat);
  base.position.y = 0.011;
  base.castShadow = true;
  base.receiveShadow = true;
  mastGroup.add(base);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.018, 24), accentMat);
  collar.position.y = 0.028;
  mastGroup.add(collar);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.145, 24), poleMat);
  pole.position.y = 0.100;
  pole.castShadow = true;
  mastGroup.add(pole);

  const headY = 0.228;
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.172, 0.076), housingMat);
  housing.position.y = headY;
  housing.castShadow = true;
  housing.receiveShadow = true;
  mastGroup.add(housing);

  const capTop = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.010, 0.068), accentMat);
  capTop.position.y = headY + 0.088;
  mastGroup.add(capTop);

  tagSubPart(subPartObjects, 'uno', mastGroup, available);

  // Subtle buzzer grille pod on side of base -> 'buzzer'
  const buzzerPod = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.010, 16), accentMat);
  buzzerPod.position.set(0.048, 0.024, 0.038);
  buzzerPod.castShadow = true;
  root.add(buzzerPod);
  tagSubPart(subPartObjects, 'buzzer', buzzerPod, available);

  // Skyward LDR light sensor dome pod on top of housing -> 'ldr'
  const ldrGroup = new THREE.Group();
  ldrGroup.name = 'traffic-ldr';
  root.add(ldrGroup);
  const ldrPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.014, 16), accentMat);
  ldrPedestal.position.set(0, headY + 0.098, 0);
  ldrGroup.add(ldrPedestal);
  const ldrDomeMat = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x0284c7,
    emissiveIntensity: 0.35,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: 0.85,
  });
  const ldrDome = new THREE.Mesh(new THREE.SphereGeometry(0.010, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), ldrDomeMat);
  ldrDome.position.set(0, headY + 0.104, 0);
  ldrGroup.add(ldrDome);
  tagSubPart(subPartObjects, 'ldr', ldrGroup, available);

  // 3 lenses (Red top, Yellow middle, Green bottom) facing +X -> 'led-red', 'led-yellow', 'led-green'
  const makeLens = (yOffset: number, hexColor: number, offHex: number, restEmissive: number, compId: string) => {
    const lensGroup = new THREE.Group();
    lensGroup.name = `traffic-lens-${compId}`;
    root.add(lensGroup);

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
    lensGroup.add(lens);

    // Visored hood arching over the top half of each lens (rotation.z = -PI/2 maps -X_local -> +Y_world)
    const hood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.028, 20, 1, true, Math.PI * 1.15, Math.PI * 0.7),
      new THREE.MeshStandardMaterial({
        color: 0x181c24,
        roughness: 0.55,
        metalness: 0.25,
        side: THREE.DoubleSide,
      }),
    );
    hood.rotation.z = -Math.PI / 2;
    hood.position.set(0.042, headY + yOffset + 0.002, 0);
    lensGroup.add(hood);

    // Tight additive glow halo so it never washes out the visor or housing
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

    tagSubPart(subPartObjects, compId, lensGroup, available);

    return {
      mat: lensMat,
      halo,
      haloMat,
      color: new THREE.Color(hexColor),
      offColor: new THREE.Color(offHex),
      pos: new THREE.Vector3(0.068, headY + yOffset, 0),
      duty: 0,
    };
  };

  // Standby subtle glow in Edit/rest pose so all 3 traffic colors read immediately.
  const redLens = makeLens(0.052, 0xff2a2a, 0x3b1111, 0.22, 'led-red');
  const yellowLens = makeLens(0, 0xffbf1a, 0x3d2e08, 0.22, 'led-yellow');
  const greenLens = makeLens(-0.052, 0x16e06a, 0x0b361e, 0.65, 'led-green');

  const ledIds = classifyLedIds(opts);

  const applyLens = (lens: typeof redLens, duty: number) => {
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

  const restHeightM = computeRestHeightM(root);

  return {
    rigType: 'traffic-light',
    root,
    restHeightM,
    cameraFraming: RIG_CAMERA_FRAMING['traffic-light'],
    subPartObjects,
    update(frame) {
      const rDuty = readLedDuty(frame, ledIds.red);
      const yDuty = readLedDuty(frame, ledIds.yellow);
      const gDuty = readLedDuty(frame, ledIds.green);
      applyLens(redLens, rDuty);
      applyLens(yellowLens, yDuty);
      applyLens(greenLens, gDuty);

      const lightSensor = Object.entries(frame.sensors ?? {}).find(([k]) => /ldr|light|photo/i.test(k));
      const lightLevel = lightSensor ? clamp01(lightSensor[1].value) : 0.7;
      ldrDomeMat.emissiveIntensity = 0.08 + lightLevel * 0.65;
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

/** Create the shared procedural articulated rig for a `SimRigType`. */
export function createProceduralRig(rigType: SimRigType, opts: CreateRigOptions = {}): RigController {
  switch (rigType) {
    case 'rl-robot-spider':
      return createSpiderRig(opts);
    case 'robot-dog':
      return createRobotDogRig(opts);
    case 'smart-dustbin':
      return createSmartDustbinRig(opts);
    case 'traffic-light':
      return createTrafficLightRig(opts);
  }
}

/** Convenience wrapper for Simulate Mode given a compiled `DigitalTwinManifest`. */
export function createProceduralRigFromManifest(manifest: RigManifestLike): RigController | null {
  const rigType = readRigType(manifest);
  if (!rigType) return null;
  const placements = manifest.robot?.placements ?? {};
  const componentIds = Object.keys(placements);
  const partIdByComponent: Record<string, string> = {};
  for (const [cid, pl] of Object.entries(placements)) {
    if (pl.partId) partIdByComponent[cid] = pl.partId;
  }
  return createProceduralRig(rigType, {
    componentIds,
    partIdByComponent,
    servos: manifest.robot?.servos,
  });
}
