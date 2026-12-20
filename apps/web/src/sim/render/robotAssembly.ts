import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { DigitalTwinManifest } from '@breadbox/digital-twin';
import type { SimFrame } from '../protocol';
import { createProceduralRigFromManifest, type RigController } from '../../render3d/proceduralRigs';

/** Custom CAD STL preview passed from the Design workspace / live agent preview. */
export interface CadPreviewItem {
  id?: string;
  name?: string;
  kind?: string;
  stlBase64: string;
  color?: string;
  visible?: boolean;
}

/** Basis change: physics (X forward, Y left, Z up) → Three.js (X, Y up, Z). (x,y,z) → (x, z, -y). */
export function toThree(v: readonly number[]): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

const BASIS = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const BASIS_INV = BASIS.clone().invert();
const WHITE = new THREE.Color(0xffffff);

/** Convert a physics-frame quaternion (w,x,y,z) into Three.js world space. */
export function physToThreeQuat(q: readonly [number, number, number, number]): THREE.Quaternion {
  const pq = new THREE.Quaternion(q[1], q[2], q[3], q[0]);
  return BASIS.clone().multiply(pq).multiply(BASIS_INV);
}

const gltfLoader = new GLTFLoader();
const stlLoader = new STLLoader();
const glbCache = new Map<string, Promise<THREE.Group>>();
const MAX_ACTIVE_LIGHTS = 4;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function loadGlb(url: string): Promise<THREE.Group> {
  let pending = glbCache.get(url);
  if (!pending) {
    pending = gltfLoader.loadAsync(url).then((g) => g.scene);
    pending.catch(() => glbCache.delete(url));
    glbCache.set(url, pending);
  }
  return pending;
}

function cloneModel(source: THREE.Group): THREE.Group {
  const clone = source.clone(true);
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = mats.map((m) => m.clone());
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
  });
  return clone;
}

function makePivot(group: THREE.Object3D, nodes: THREE.Object3D[]): THREE.Group | null {
  if (nodes.length === 0) return null;
  group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const n of nodes) box.expandByObject(n);
  if (box.isEmpty()) return null;
  const centerWorld = box.getCenter(new THREE.Vector3());
  const centerLocal = group.worldToLocal(centerWorld.clone());
  const pivot = new THREE.Group();
  pivot.position.copy(centerLocal);
  group.add(pivot);
  group.updateMatrixWorld(true);
  pivot.updateMatrixWorld(true);
  for (const n of nodes) pivot.attach(n);
  pivot.updateMatrixWorld(true);
  return pivot;
}

function stdMatsOf(node: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out: THREE.MeshStandardMaterial[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      const std = m as THREE.MeshStandardMaterial;
      if (std && 'emissive' in std) out.push(std);
    }
  });
  return out;
}

function disposeObjectContents(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
    const disposeMat = (m: THREE.Material) => {
      const map = (m as any).map as THREE.Texture | undefined;
      if (map && typeof map.dispose === 'function') map.dispose();
      m.dispose();
    };
    if (Array.isArray(mat)) mat.forEach(disposeMat);
    else if (mat) disposeMat(mat);
  });
  root.clear();
}

type VisualKind = 'led' | 'rgb_led' | 'ws2812b' | 'relay' | 'pump' | 'buzzer' | 'oled' | 'lcd' | 'other';

function detectVisualKind(partId: string): VisualKind {
  const id = partId.toLowerCase();
  if (id.includes('rgb-led') || id.includes('rgb_led')) return 'rgb_led';
  if (id.includes('ws2812') || id.includes('neopixel')) return 'ws2812b';
  if (id.startsWith('led-') || id.endsWith('-led') || id === 'led') return 'led';
  if (id.includes('relay') || id.includes('mosfet')) return 'relay';
  if (id.includes('pump')) return 'pump';
  if (id.includes('buzzer') || id.includes('piezo')) return 'buzzer';
  if (id.includes('ssd1306') || id.includes('oled')) return 'oled';
  if (id.includes('lcd-16x2') || id.includes('lcd-20x4') || id.includes('lcd')) return 'lcd';
  return 'other';
}

function extractRgbPins(manifest: DigitalTwinManifest, cid: string): { r: string | null; g: string | null; b: string | null } {
  const pins: { r: string | null; g: string | null; b: string | null } = { r: null, g: null, b: null };
  const pinMap = manifest.electrical?.pinMap ?? {};
  for (const [mcuPin, entry] of Object.entries(pinMap)) {
    for (const t of entry.targets ?? []) {
      if (t.componentId !== cid) continue;
      const pid = t.pinId.toLowerCase();
      if (pid === 'r' || pid === 'red') pins.r = mcuPin;
      else if (pid === 'g' || pid === 'green') pins.g = mcuPin;
      else if (pid === 'b' || pid === 'blue') pins.b = mcuPin;
    }
  }
  return pins;
}

interface WheelVisual {
  motorId: string;
  pivot: THREE.Group;
}

interface HornVisual {
  servoId: string;
  pivot: THREE.Group;
}

interface ScreenOverlay {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  mode: 'oled' | 'lcd';
  cols: number;
  rows: number;
  lastKey: string;
}

interface ComponentVisual {
  cid: string;
  partId: string;
  holder: THREE.Group;
  bboxM: THREE.Vector3;
  kind: VisualKind;
  lightAnchorLocal: THREE.Vector3;
  // Single LED
  ledMats: Array<{ mat: THREE.MeshStandardMaterial; baseColor: THREE.Color }>;
  ledHalo: THREE.Mesh | null;
  // RGB LED / WS2812B
  rgbMats: {
    r: THREE.MeshStandardMaterial[];
    g: THREE.MeshStandardMaterial[];
    b: THREE.MeshStandardMaterial[];
    dome: THREE.MeshStandardMaterial[];
    strip: THREE.MeshStandardMaterial[];
  };
  rgbDisc: THREE.Mesh | null;
  rgbHalo: THREE.Mesh | null;
  rgbPins: { r: string | null; g: string | null; b: string | null };
  // Relay / Pump
  relayMats: THREE.MeshStandardMaterial[];
  relayHalo: THREE.Mesh | null;
  activityRing: THREE.Mesh | null;
  pumpSpinPivot: THREE.Group | null;
  pumpSpinAngle: number;
  // Buzzer
  buzzerVibrates: Array<{ node: THREE.Object3D; basePos: THREE.Vector3 }>;
  buzzerRings: THREE.Mesh[];
  // Display
  screen: ScreenOverlay | null;
}

interface LightCandidate {
  posChassis: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

/**
 * Builds the visual robot from the compiled manifest placements, catalog GLBs,
 * and optional custom CAD STLs, and animates it strictly from live simulation frames
 * (root pose, wheel spin, servo pan, LEDs, RGB PWM, relays, pumps, buzzers, OLED/LCD).
 */
export class RobotAssembly {
  readonly group = new THREE.Group();
  private chassis = new THREE.Group();
  private cadGroup = new THREE.Group();
  private chassisPlateMeshes: THREE.Mesh[] = [];
  private panGroup: THREE.Group | null = null;
  private panServoId: string | null = null;
  private wheels: WheelVisual[] = [];
  private horns: HornVisual[] = [];
  private partHolders = new Map<string, THREE.Group>();
  private visuals: ComponentVisual[] = [];
  private lightPool: THREE.PointLight[] = [];
  private rig: RigController | null = null;
  private disposed = false;
  private manifest: DigitalTwinManifest;
  private cadPreviews: CadPreviewItem[] = [];
  private lastSimTime = 0;
  private tmpV = new THREE.Vector3();
  private tmpColor = new THREE.Color();
  private tmpMatrix = new THREE.Matrix4();

  constructor(manifest: DigitalTwinManifest, cadPreviews: CadPreviewItem[] = []) {
    this.manifest = manifest;
    this.cadPreviews = cadPreviews;
    this.group.name = 'robot-assembly';
    this.chassis.name = 'robot-chassis';
    this.cadGroup.name = 'robot-cad';
    this.group.add(this.chassis);
    this.chassis.add(this.cadGroup);

    // Pre-allocate a bounded pool of PointLights attached to chassis so shroud bays
    // get real colored illumination without exceeding shader limits.
    for (let i = 0; i < MAX_ACTIVE_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 0.22, 2);
      light.castShadow = false;
      light.visible = false;
      this.chassis.add(light);
      this.lightPool.push(light);
    }

    this.build();
    this.rebuildCad();
  }

  private hasVisibleCad(): boolean {
    return this.cadPreviews.some((c) => c.visible !== false && !!c.stlBase64);
  }

  private shouldSuppressChassisPlate(): boolean {
    return this.hasVisibleCad() || !!(this.manifest.robot as any)?.hasCustomCad || !!this.rig;
  }

  private updateChassisPlateVisibility(): void {
    const show = !this.shouldSuppressChassisPlate();
    for (const plate of this.chassisPlateMeshes) {
      plate.visible = show;
    }
  }

  /** Hot-swap custom CAD STL previews without reloading component GLBs. */
  setCadPreviews(cadPreviews: CadPreviewItem[]): void {
    this.cadPreviews = cadPreviews;
    if (this.disposed) return;
    this.rebuildCad();
    this.updateChassisPlateVisibility();
  }

  private rebuildCad(): void {
    disposeObjectContents(this.cadGroup);
    if (this.rig) {
      // The procedural rig already models the chassis / carapace / deck. Rendering
      // printable CAD STLs on top duplicates geometry and makes Simulate diverge
      // from Design's Assembled view.
      this.cadGroup.visible = false;
      return;
    }
    this.cadGroup.visible = true;
    for (const item of this.cadPreviews) {
      if (item.visible === false || !item.stlBase64) continue;
      try {
        const bin = atob(item.stlBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const geometry = stlLoader.parse(bytes.buffer);
        geometry.computeVertexNormals();
        const color = item.color ? new THREE.Color(item.color) : new THREE.Color(0xff8a4d);
        const material = new THREE.MeshStandardMaterial({
          color,
          transparent: true,
          opacity: 0.92,
          roughness: 0.48,
          metalness: 0.06,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geometry, material);
        // CAD STLs are authored in mm, Z-up; convert to Three.js meters, Y-up.
        mesh.rotation.x = -Math.PI / 2;
        mesh.scale.setScalar(0.001);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.isCadPreview = true;
        mesh.name = item.name ? `cad-${item.name}` : `cad-${item.id ?? 'part'}`;
        this.cadGroup.add(mesh);

        // Subtle crisp feature outline so vertical towers / shroud bays read clearly.
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry, 28),
          new THREE.LineBasicMaterial({ color: 0x7a3410, transparent: true, opacity: 0.16 }),
        );
        edges.rotation.x = -Math.PI / 2;
        edges.scale.setScalar(0.001);
        edges.userData.isCadPreview = true;
        this.cadGroup.add(edges);
      } catch {
        /* ignore malformed STL previews */
      }
    }
  }

  private build(): void {
    const robot = this.manifest.robot;
    const placements = robot.placements;
    const servoIds = new Set(robot.servos.map((s) => s.id));
    const panServo = robot.servos[0] ?? null;
    const suppressPlate = this.shouldSuppressChassisPlate();

    // Mount dedicated articulated 3D rig shared identically with Design Mode.
    this.rig = createProceduralRigFromManifest(this.manifest);
    if (this.rig) {
      // Align the shared rig's rest pose with the physics root: the physics
      // chassis sits at `spawnZ` above the ground, while the rig is authored
      // with its lowest foot/base at `-restHeightM` in its own frame.
      const spawnZ = this.manifest.robot.spawnZ ?? 0;
      if (this.rig.restHeightM > 0) {
        this.rig.root.position.y = this.rig.restHeightM - spawnZ;
      }
      this.chassis.add(this.rig.root as unknown as THREE.Object3D);
      this.updateChassisPlateVisibility();
      // Keep componentId holders for compatibility with getComponentIds()
      for (const cid of Object.keys(placements)) {
        const holder = new THREE.Group();
        holder.name = `part-${cid}`;
        holder.userData.componentId = cid;
        this.partHolders.set(cid, holder);
        this.chassis.add(holder);
      }
      return;
    }

    // Visual chassis plate (MuJoCo collision geoms are invisible): thin acrylic deck.
    // Suppressed when custom CAD previews exist or manifest marks hasCustomCad.
    const rootBody = robot.bodies.find((b) => b.id === robot.rootBodyId);
    for (const g of rootBody?.geoms ?? []) {
      if (g.role !== 'chassis' || g.type !== 'box') continue;
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(g.size[0] * 2, g.size[2] * 2, g.size[1] * 2),
        new THREE.MeshStandardMaterial({ color: 0xd7dde2, roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.92 }),
      );
      plate.position.copy(toThree(g.pos));
      plate.castShadow = true;
      plate.receiveShadow = true;
      plate.visible = !suppressPlate;
      this.chassisPlateMeshes.push(plate);
      this.chassis.add(plate);
    }

    for (const [cid, pl] of Object.entries(placements)) {
      const isWheel = robot.wheels.some((w) => w.componentId === cid);
      const isServo = servoIds.has(cid);
      const isUltrasonic = this.manifest.sensors.some((s) => s.componentId === cid && s.type === 'ultrasonic');
      const onServo = isUltrasonic && panServo && pl.bodyId === 'ultrasonic';
      const kind = detectVisualKind(pl.partId);
      const size = toThree([pl.bboxMm[0] / 1000, pl.bboxMm[1] / 1000, pl.bboxMm[2] / 1000]);
      const bboxM = new THREE.Vector3(Math.max(0.005, size.x), Math.max(0.005, size.y), Math.max(0.005, size.z));

      // Create the visual container at its rest placement (root-local).
      const holder = new THREE.Group();
      holder.name = `part-${cid}`;
      holder.userData.componentId = cid;
      holder.position.copy(toThree(pl.pos));
      holder.quaternion.copy(physToThreeQuat(pl.quat));
      this.partHolders.set(cid, holder);

      const visual: ComponentVisual = {
        cid,
        partId: pl.partId,
        holder,
        bboxM,
        kind,
        lightAnchorLocal: new THREE.Vector3(0, bboxM.y * 0.45, 0),
        ledMats: [],
        ledHalo: null,
        rgbMats: { r: [], g: [], b: [], dome: [], strip: [] },
        rgbDisc: null,
        rgbHalo: null,
        rgbPins: kind === 'rgb_led' ? extractRgbPins(this.manifest, cid) : { r: null, g: null, b: null },
        relayMats: [],
        relayHalo: null,
        activityRing: null,
        pumpSpinPivot: null,
        pumpSpinAngle: 0,
        buzzerVibrates: [],
        buzzerRings: [],
        screen: null,
      };
      this.visuals.push(visual);

      // Attach lightweight effect helpers up front so visuals work with or without GLBs.
      this.attachEffectOverlays(visual);

      const addFallback = () => {
        const geo = new THREE.BoxGeometry(bboxM.x, bboxM.y, bboxM.z);
        const mat = new THREE.MeshStandardMaterial({ color: 0x7d8fa3, roughness: 0.6, metalness: 0.2 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.componentId = cid;
        holder.add(mesh);
        if (kind === 'led') visual.ledMats.push({ mat, baseColor: new THREE.Color(0x22c55e) });
        if (kind === 'rgb_led') visual.rgbMats.dome.push(mat);
      };

      if (onServo && panServo) {
        // Ultrasonic rides on the servo pan group (rotates about vertical axis).
        if (!this.panGroup) {
          const servoPl = placements[panServo.componentId];
          this.panGroup = new THREE.Group();
          this.panGroup.name = 'servo-pan';
          const base = servoPl ? toThree(servoPl.pos) : new THREE.Vector3();
          const offset = toThree(pl.pos); // local z offset in physics → y in three
          this.panGroup.position.set(base.x, base.y + offset.y, base.z);
          this.chassis.add(this.panGroup);
          this.panServoId = panServo.componentId;
        }
        holder.position.set(0, 0, 0);
        this.panGroup.add(holder);
      } else {
        this.chassis.add(holder);
      }

      if (pl.model) {
        const url = pl.model.startsWith('/') ? pl.model : `/${pl.model}`;
        loadGlb(url)
          .then((source) => {
            if (this.disposed) return;
            const model = cloneModel(source);
            // Workbench GLBs are authored in 1 unit = 10 mm with the origin at the bottom centre
            // (Scene3D uses S = 0.1). The physics arena is in meters and placements are component
            // centres, so scale by 0.01 and shift down by half the bbox height.
            model.scale.setScalar(0.01);
            model.position.y = -(pl.bboxMm[2] / 2000);
            model.traverse((o) => {
              o.userData.componentId = cid;
            });
            holder.add(model);
            holder.updateMatrixWorld(true);
            if (isWheel) {
              const nodes: THREE.Object3D[] = [];
              model.traverse((o) => {
                if (/^TT_(Tyre_Rubber_Black|Wheel_White_Plastic)$/.test(o.name) || /^ANIM_Spin/i.test(o.name)) nodes.push(o);
              });
              const pivot = makePivot(model, nodes);
              if (pivot) this.wheels.push({ motorId: cid, pivot });
            }
            if (isServo) {
              const nodes: THREE.Object3D[] = [];
              model.traverse((o) => {
                if (/^(Servo_Horn|Horn_Hub_Collar|Horn_Screw_)/.test(o.name) || /^ANIM_Horn/i.test(o.name)) nodes.push(o);
              });
              const pivot = makePivot(model, nodes);
              if (pivot) this.horns.push({ servoId: cid, pivot });
            }
            this.bindModelNodes(visual, model);
          })
          .catch(() => {
            if (!this.disposed && !holder.children.some((c) => !c.userData.isSimOverlay)) addFallback();
          });
      } else {
        addFallback();
      }
    }
  }

  private attachEffectOverlays(v: ComponentVisual): void {
    const { cid, holder, bboxM, kind } = v;
    const tagOverlay = (o: THREE.Object3D) => {
      o.userData.isSimOverlay = true;
      o.userData.componentId = cid;
      o.renderOrder = 6;
    };

    if (kind === 'led') {
      const r = Math.max(0.008, Math.min(0.022, Math.max(bboxM.x, bboxM.z) * 1.6));
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(r, 16, 12),
        new THREE.MeshBasicMaterial({
          color: 0x22c55e,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          toneMapped: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      halo.position.copy(v.lightAnchorLocal);
      halo.visible = false;
      tagOverlay(halo);
      holder.add(halo);
      v.ledHalo = halo;
    } else if (kind === 'rgb_led') {
      const lensR = Math.max(0.0055, Math.min(0.012, Math.min(bboxM.x, bboxM.z) * 0.42));
      const disc = new THREE.Mesh(
        new THREE.SphereGeometry(lensR, 18, 12),
        new THREE.MeshStandardMaterial({
          color: 0x22262e,
          emissive: 0x000000,
          emissiveIntensity: 0,
          roughness: 0.25,
          metalness: 0.05,
          toneMapped: false,
        }),
      );
      disc.position.copy(v.lightAnchorLocal);
      tagOverlay(disc);
      holder.add(disc);
      v.rgbDisc = disc;

      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(lensR * 2.5, 18, 12),
        new THREE.MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          toneMapped: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      halo.position.copy(v.lightAnchorLocal);
      halo.visible = false;
      tagOverlay(halo);
      holder.add(halo);
      v.rgbHalo = halo;
    } else if (kind === 'relay' || kind === 'pump') {
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.006, 12, 8),
        new THREE.MeshBasicMaterial({
          color: kind === 'pump' ? 0x38bdf8 : 0x22c55e,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      halo.position.set(0, bboxM.y * 0.52, 0);
      halo.visible = false;
      tagOverlay(halo);
      holder.add(halo);
      v.relayHalo = halo;

      const ringR = Math.max(0.012, Math.max(bboxM.x, bboxM.z) * 0.52);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(ringR * 0.85, ringR, 28),
        new THREE.MeshBasicMaterial({
          color: kind === 'pump' ? 0x0ea5e9 : 0x22c55e,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, bboxM.y * 0.55, 0);
      ring.visible = false;
      tagOverlay(ring);
      holder.add(ring);
      v.activityRing = ring;
    } else if (kind === 'buzzer') {
      const baseR = Math.max(0.007, Math.max(bboxM.x, bboxM.z) * 0.65);
      for (let i = 0; i < 2; i++) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(baseR * 0.82, baseR, 28),
          new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(0, bboxM.y * 0.55 + 0.004, 0);
        ring.visible = false;
        tagOverlay(ring);
        holder.add(ring);
        v.buzzerRings.push(ring);
      }
    }
  }

  private bindModelNodes(v: ComponentVisual, model: THREE.Group): void {
    const { kind, holder, cid } = v;
    const screenNodes: THREE.Object3D[] = [];
    const pumpSpinNodes: THREE.Object3D[] = [];

    model.traverse((obj) => {
      const n = obj.name || '';
      if (kind === 'led') {
        if (/^ANIM_LED/i.test(n)) {
          for (const mat of stdMatsOf(obj)) {
            v.ledMats.push({ mat, baseColor: mat.color.clone() });
          }
        }
      } else if (kind === 'rgb_led') {
        if (n === 'ANIM_LED_R') v.rgbMats.r.push(...stdMatsOf(obj));
        else if (n === 'ANIM_LED_G') v.rgbMats.g.push(...stdMatsOf(obj));
        else if (n === 'ANIM_LED_B') v.rgbMats.b.push(...stdMatsOf(obj));
        else if (/^RGB_(Dome|Lens_Body)/i.test(n)) {
          v.rgbMats.dome.push(...stdMatsOf(obj));
          // Re-center the glowing lens disc and halo right onto the actual dome mesh.
          if (n === 'RGB_Dome') {
            holder.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(obj);
            if (!box.isEmpty()) {
              const centerLocal = holder.worldToLocal(box.getCenter(new THREE.Vector3()));
              v.lightAnchorLocal.copy(centerLocal);
              v.rgbDisc?.position.copy(centerLocal);
              v.rgbHalo?.position.copy(centerLocal);
            }
          }
        }
      } else if (kind === 'ws2812b') {
        if (/^ANIM_LED_RGB_/i.test(n)) v.rgbMats.strip.push(...stdMatsOf(obj));
      } else if (kind === 'relay') {
        if (/^LED_(Green|Red)_mesh/i.test(n) || /^ANIM_LED/i.test(n)) {
          v.relayMats.push(...stdMatsOf(obj));
        }
      } else if (kind === 'pump') {
        if (/^ANIM_Spin/i.test(n)) pumpSpinNodes.push(obj);
      } else if (kind === 'buzzer') {
        if (/^ANIM_Vibrate/i.test(n)) {
          v.buzzerVibrates.push({ node: obj, basePos: obj.position.clone() });
        }
      } else if (kind === 'oled') {
        if (/^(OLED_Pixels_|ANIM_Screen)/i.test(n)) screenNodes.push(obj);
      } else if (kind === 'lcd') {
        if (/^(LCD_Pixels|LCD_Window|ANIM_Screen)/i.test(n)) screenNodes.push(obj);
      }
    });

    if (kind === 'pump' && pumpSpinNodes.length > 0) {
      v.pumpSpinPivot = makePivot(model, pumpSpinNodes);
    }

    if ((kind === 'oled' || kind === 'lcd') && screenNodes.length > 0) {
      holder.updateMatrixWorld(true);
      const boxWorld = new THREE.Box3();
      for (const n of screenNodes) boxWorld.expandByObject(n);
      if (!boxWorld.isEmpty()) {
        // Compute tight bounding box in holder local space (handles rotated vertical displays too).
        const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
        const boxLocal = new THREE.Box3();
        for (const n of screenNodes) {
          n.traverse((sub) => {
            const m = sub as THREE.Mesh;
            if (!m.isMesh || !m.geometry) return;
            m.geometry.computeBoundingBox();
            if (!m.geometry.boundingBox) return;
            const localMat = this.tmpMatrix.multiplyMatrices(inv, m.matrixWorld);
            const b = m.geometry.boundingBox.clone().applyMatrix4(localMat);
            boxLocal.union(b);
          });
        }
        if (!boxLocal.isEmpty()) {
          const centerLocal = boxLocal.getCenter(new THREE.Vector3());
          const sizeLocal = boxLocal.getSize(new THREE.Vector3());
          const is20x4 = v.partId.includes('20x4');
          const cols = kind === 'oled' ? 128 : is20x4 ? 20 : 16;
          const rows = kind === 'oled' ? 64 : is20x4 ? 4 : 2;
          const canvas = document.createElement('canvas');
          if (kind === 'oled') {
            canvas.width = 128;
            canvas.height = 64;
          } else {
            canvas.width = 512;
            canvas.height = is20x4 ? 256 : 160;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            const mat = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
            const plane = new THREE.Mesh(
              new THREE.PlaneGeometry(Math.max(0.004, sizeLocal.x * 1.02), Math.max(0.003, sizeLocal.z * 1.02)),
              mat,
            );
            plane.rotation.x = -Math.PI / 2;
            plane.position.set(centerLocal.x, boxLocal.max.y + 0.0005, centerLocal.z);
            plane.renderOrder = 5;
            plane.userData.componentId = cid;
            plane.userData.isSimOverlay = true;
            holder.add(plane);
            for (const n of screenNodes) n.visible = false;
            v.screen = { canvas, ctx, texture, mode: kind, cols, rows, lastKey: '' };
            this.drawScreen(v, null);
          }
        }
      }
    }
  }

  private drawScreen(v: ComponentVisual, disp: any): void {
    const scr = v.screen;
    if (!scr) return;
    const key =
      scr.mode === 'oled'
        ? `oled|${disp?.displayOn ? 1 : 0}|${disp?.litPixels ?? 0}|${typeof disp?.framebufferBase64 === 'string' ? disp.framebufferBase64.slice(0, 24) + disp.framebufferBase64.length : ''}`
        : `lcd|${Array.isArray(disp?.text) ? disp.text.join('\n') : ''}`;
    if (key === scr.lastKey) return;
    scr.lastKey = key;

    const { ctx, canvas } = scr;
    const W = canvas.width;
    const H = canvas.height;

    if (scr.mode === 'oled') {
      ctx.fillStyle = '#05080f';
      ctx.fillRect(0, 0, W, H);
      if (disp?.kind === 'oled' && typeof disp.framebufferBase64 === 'string') {
        try {
          const bin = atob(disp.framebufferBase64);
          ctx.fillStyle = disp.displayOn === false ? 'rgba(232,251,255,0.22)' : '#e8fbff';
          for (let page = 0; page < 8; page++) {
            for (let x = 0; x < 128; x++) {
              const byte = bin.charCodeAt(page * 128 + x) || 0;
              if (!byte) continue;
              for (let bit = 0; bit < 8; bit++) {
                if (byte & (1 << bit)) ctx.fillRect(x, page * 8 + bit, 1, 1);
              }
            }
          }
        } catch {
          /* ignore invalid framebuffer */
        }
      } else {
        // Subtle standby border only — no fake live telemetry.
        ctx.strokeStyle = 'rgba(56,189,248,0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
      }
    } else {
      ctx.fillStyle = '#0b2f8f';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
      for (let x = 0; x < W; x += 4) ctx.fillRect(x, 0, 1, H);
      const lines: string[] = disp?.kind === 'lcd' && Array.isArray(disp.text) ? disp.text : [];
      const fontPx = Math.floor((H / scr.rows) * 0.62);
      ctx.font = `bold ${fontPx}px "JetBrains Mono", monospace`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#eaf4ff';
      for (let r = 0; r < scr.rows; r++) {
        const line = (lines[r] ?? '').padEnd(scr.cols, ' ').slice(0, scr.cols);
        ctx.fillText(line, 10, (H / scr.rows) * (r + 0.5) + 1);
      }
    }
    scr.texture.needsUpdate = true;
  }

  /** Update the visual robot from a physics + MCU frame. */
  update(frame: SimFrame): void {
    const pose = frame.pose;
    const simTime = frame.simTime ?? 0;
    const dt = Math.max(0, Math.min(0.1, simTime - this.lastSimTime));
    this.lastSimTime = simTime;
    const wallSec = performance.now() / 1000;

    this.chassis.position.copy(toThree(pose.rootPos));
    this.chassis.quaternion.copy(physToThreeQuat(pose.rootQuat));

    if (this.rig) {
      this.rig.update(frame, dt, wallSec);
      const rigLights = this.rig.getLightCandidates?.() ?? [];
      rigLights.sort((a, b) => b.intensity - a.intensity);
      for (let i = 0; i < this.lightPool.length; i++) {
        const light = this.lightPool[i];
        const cand = rigLights[i];
        if (cand) {
          light.visible = true;
          light.position.copy(cand.posChassis);
          light.color.copy(cand.color);
          light.intensity = cand.intensity;
          light.distance = cand.distance;
        } else {
          light.visible = false;
          light.intensity = 0;
        }
      }
      return;
    }

    for (const w of this.wheels) {
      const angle = pose.wheelAngles[w.motorId] ?? 0;
      // physics +Y axle maps to Three -Z; positive joint rotation about +Y_phys = negative about +Z_three
      w.pivot.rotation.z = -angle;
    }
    if (this.panGroup && this.panServoId) {
      const ang = pose.servoAngles[this.panServoId] ?? 0;
      this.panGroup.rotation.y = ang;
    }
    for (const h of this.horns) {
      const ang = pose.servoAngles[h.servoId] ?? 0;
      h.pivot.rotation.y = ang;
    }

    const mcu = frame.mcu as (NonNullable<SimFrame['mcu']> & { rgbLeds?: Record<string, { r: number; g: number; b: number }> }) | undefined;
    const lightCandidates: LightCandidate[] = [];

    for (const v of this.visuals) {
      if (v.kind === 'led') {
        const duty = clamp01(mcu?.leds?.[v.cid] ?? 0);
        for (const item of v.ledMats) {
          item.mat.emissive.copy(item.baseColor);
          item.mat.emissiveIntensity = duty > 0.01 ? 0.35 + duty * 2.8 : 0;
        }
        if (v.ledHalo) {
          const mat = v.ledHalo.material as THREE.MeshBasicMaterial;
          if (duty > 0.01) {
            v.ledHalo.visible = true;
            const col = v.ledMats[0]?.baseColor ?? this.tmpColor.setHex(0x22c55e);
            mat.color.copy(col);
            mat.opacity = Math.min(0.65, duty * 0.55);
            v.ledHalo.scale.setScalar(0.75 + duty * 0.55);
            this.pushLightCandidate(lightCandidates, v, col, duty * 0.14, 0.18);
          } else {
            v.ledHalo.visible = false;
            mat.opacity = 0;
          }
        }
      } else if (v.kind === 'rgb_led') {
        const rawRgb = mcu?.rgbLeds?.[v.cid];
        let r = 0;
        let g = 0;
        let b = 0;
        if (rawRgb) {
          r = clamp01(rawRgb.r);
          g = clamp01(rawRgb.g);
          b = clamp01(rawRgb.b);
        } else if (mcu?.pins) {
          if (v.rgbPins.r) r = clamp01(mcu.pins[v.rgbPins.r] ?? 0);
          if (v.rgbPins.g) g = clamp01(mcu.pins[v.rgbPins.g] ?? 0);
          if (v.rgbPins.b) b = clamp01(mcu.pins[v.rgbPins.b] ?? 0);
        }
        const brightness = Math.max(r, g, b);
        const mixed = this.tmpColor.setRGB(r, g, b);

        for (const m of v.rgbMats.r) {
          m.emissive.setRGB(r, 0, 0);
          m.emissiveIntensity = r > 0.01 ? 0.6 + r * 2.8 : 0;
        }
        for (const m of v.rgbMats.g) {
          m.emissive.setRGB(0, g, 0);
          m.emissiveIntensity = g > 0.01 ? 0.6 + g * 2.8 : 0;
        }
        for (const m of v.rgbMats.b) {
          m.emissive.setRGB(0, 0, b);
          m.emissiveIntensity = b > 0.01 ? 0.6 + b * 2.8 : 0;
        }
        for (const m of v.rgbMats.dome) {
          if (brightness > 0.01) {
            m.emissive.copy(mixed);
            m.emissiveIntensity = 0.55 + brightness * 2.8;
            m.color.copy(mixed).lerp(WHITE, 0.25);
          } else {
            m.emissive.setHex(0x000000);
            m.emissiveIntensity = 0;
            m.color.setHex(0x3a3f4a);
          }
        }
        if (v.rgbDisc) {
          const dMat = v.rgbDisc.material as THREE.MeshStandardMaterial;
          if (brightness > 0.01) {
            dMat.color.copy(mixed).lerp(WHITE, 0.35);
            dMat.emissive.copy(mixed);
            dMat.emissiveIntensity = 1.2 + brightness * 2.6;
          } else {
            dMat.color.setHex(0x22262e);
            dMat.emissive.setHex(0x000000);
            dMat.emissiveIntensity = 0;
          }
        }
        if (v.rgbHalo) {
          const hMat = v.rgbHalo.material as THREE.MeshBasicMaterial;
          if (brightness > 0.01) {
            v.rgbHalo.visible = true;
            hMat.color.copy(mixed);
            hMat.opacity = Math.min(0.72, 0.2 + brightness * 0.48);
            v.rgbHalo.scale.setScalar(0.8 + brightness * 0.55);
            this.pushLightCandidate(lightCandidates, v, mixed, brightness * 0.28, 0.24);
          } else {
            v.rgbHalo.visible = false;
            hMat.opacity = 0;
          }
        }
      } else if (v.kind === 'ws2812b') {
        const rawRgb = mcu?.rgbLeds?.[v.cid];
        const duty = clamp01(mcu?.leds?.[v.cid] ?? 0);
        const r = rawRgb ? clamp01(rawRgb.r) : duty;
        const g = rawRgb ? clamp01(rawRgb.g) : duty;
        const b = rawRgb ? clamp01(rawRgb.b) : duty;
        const brightness = Math.max(r, g, b);
        for (const m of v.rgbMats.strip) {
          m.emissive.setRGB(r, g, b);
          m.emissiveIntensity = brightness > 0.01 ? 0.5 + brightness * 2.5 : 0;
        }
      } else if (v.kind === 'relay' || v.kind === 'pump') {
        const relayOn = !!mcu?.relays?.[v.cid]?.on;
        const pumpOn = !!frame.electrical.pumps?.[v.cid]?.on;
        const active = v.kind === 'pump' ? pumpOn || relayOn : relayOn;
        for (const m of v.relayMats) {
          m.emissive.setHex(active ? 0x22c55e : 0xef4444);
          m.emissiveIntensity = active ? 2.4 : 0.08;
        }
        if (v.relayHalo) {
          v.relayHalo.visible = active;
          if (active) {
            const hMat = v.relayHalo.material as THREE.MeshBasicMaterial;
            hMat.opacity = 0.38 + 0.25 * Math.sin(wallSec * 8);
          }
        }
        if (v.activityRing) {
          v.activityRing.visible = active;
          if (active) {
            const pulse = (wallSec * 1.4) % 1;
            v.activityRing.scale.setScalar(0.85 + pulse * 0.9);
            (v.activityRing.material as THREE.MeshBasicMaterial).opacity = (1 - pulse) * 0.7;
          }
        }
        if (v.kind === 'pump' && v.pumpSpinPivot && active) {
          v.pumpSpinAngle += dt * 14;
          v.pumpSpinPivot.rotation.x = v.pumpSpinAngle;
        }
      } else if (v.kind === 'buzzer') {
        const buzzing = !!mcu?.buzzers?.[v.cid]?.on;
        v.buzzerVibrates.forEach((vb, idx) => {
          if (buzzing) {
            vb.node.position.copy(vb.basePos);
            vb.node.position.x += Math.sin(wallSec * 90 + idx) * 0.015;
            vb.node.position.z += Math.cos(wallSec * 78 + idx) * 0.01;
          } else {
            vb.node.position.copy(vb.basePos);
          }
        });
        v.buzzerRings.forEach((ring, idx) => {
          ring.visible = buzzing;
          if (buzzing) {
            const phase = (wallSec * 2.2 + idx * 0.5) % 1;
            ring.scale.setScalar(0.6 + phase * 2.2);
            ring.position.y = v.bboxM.y * 0.55 + 0.004 + phase * 0.025;
            (ring.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.75;
          }
        });
      } else if (v.kind === 'oled' || v.kind === 'lcd') {
        if (v.screen) {
          const disp = mcu?.displays?.[v.cid] ?? null;
          this.drawScreen(v, disp);
        }
      }
    }

    // Assign bounded PointLight pool to the brightest active lamps.
    lightCandidates.sort((a, b) => b.intensity - a.intensity);
    for (let i = 0; i < this.lightPool.length; i++) {
      const light = this.lightPool[i];
      const cand = lightCandidates[i];
      if (cand) {
        light.visible = true;
        light.position.copy(cand.posChassis);
        light.color.copy(cand.color);
        light.intensity = cand.intensity;
        light.distance = cand.distance;
      } else {
        light.visible = false;
        light.intensity = 0;
      }
    }
  }

  private pushLightCandidate(list: LightCandidate[], v: ComponentVisual, color: THREE.Color, intensity: number, distance: number): void {
    // Transform light anchor from holder-local into chassis-local space.
    this.tmpV.copy(v.lightAnchorLocal).applyQuaternion(v.holder.quaternion).add(v.holder.position);
    if (v.holder.parent && v.holder.parent !== this.chassis) {
      this.tmpV.applyQuaternion(v.holder.parent.quaternion).add(v.holder.parent.position);
    }
    list.push({ posChassis: this.tmpV.clone(), color: color.clone(), intensity, distance });
  }

  /** Component holder groups (or tagged rig sub-parts when a unified procedural rig is mounted). */
  getPickableObjects(): THREE.Object3D[] {
    if (this.rig) {
      const tagged: THREE.Object3D[] = [];
      for (const list of this.rig.subPartObjects.values()) {
        for (const obj of list) tagged.push(obj as unknown as THREE.Object3D);
      }
      return tagged;
    }
    return Array.from(this.partHolders.values());
  }

  /** Root holder group for a placed component id (used for selection highlight). */
  getComponentObject(componentId: string): THREE.Object3D | null {
    if (this.rig) {
      const list = this.rig.subPartObjects.get(componentId);
      if (list && list.length > 0) return list[0] as unknown as THREE.Object3D;
    }
    return this.partHolders.get(componentId) ?? null;
  }

  /** All placed component ids in this assembly. */
  getComponentIds(): string[] {
    return Array.from(this.partHolders.keys());
  }

  /** World position of the root body (for camera follow). */
  rootWorldPosition(frame: SimFrame): THREE.Vector3 {
    return toThree(frame.pose.rootPos);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rig) {
      this.rig.dispose();
      this.rig = null;
    }
    for (const v of this.visuals) {
      if (v.screen) {
        v.screen.texture.dispose();
        v.screen = null;
      }
    }
    this.visuals = [];
    this.partHolders.clear();
    this.chassisPlateMeshes = [];
    this.lightPool = [];
    disposeObjectContents(this.group);
  }
}
