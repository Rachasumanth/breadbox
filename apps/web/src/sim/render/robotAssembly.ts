import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DigitalTwinManifest, Vec3 as PhysVec3 } from '@breadbox/digital-twin';
import type { SimFrame } from '../protocol';

/** Basis change: physics (X forward, Y left, Z up) → Three.js (X, Y up, Z). (x,y,z) → (x, z, -y). */
export function toThree(v: readonly number[]): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

const BASIS = new THREE.Quaternion(Math.SQRT1_2, -Math.SQRT1_2, 0, 0);
const BASIS_INV = BASIS.clone().invert();

/** Convert a physics-frame quaternion (w,x,y,z) into Three.js world space. */
export function physToThreeQuat(q: readonly [number, number, number, number]): THREE.Quaternion {
  const pq = new THREE.Quaternion(q[1], q[2], q[3], q[0]);
  return BASIS.clone().multiply(pq).multiply(BASIS_INV);
}

const gltfLoader = new GLTFLoader();
const glbCache = new Map<string, Promise<THREE.Group>>();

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

interface WheelVisual {
  motorId: string;
  pivot: THREE.Group;
}

interface HornVisual {
  servoId: string;
  pivot: THREE.Group;
}

/**
 * Builds the visual robot from the compiled manifest placements + catalog GLBs
 * and animates it from live physics frames (root pose, wheel spin, servo pan).
 */
export class RobotAssembly {
  readonly group = new THREE.Group();
  private chassis = new THREE.Group();
  private panGroup: THREE.Group | null = null;
  private panServoId: string | null = null;
  private wheels: WheelVisual[] = [];
  private horns: HornVisual[] = [];
  private disposed = false;
  private manifest: DigitalTwinManifest;

  constructor(manifest: DigitalTwinManifest) {
    this.manifest = manifest;
    this.group.name = 'robot-assembly';
    this.chassis.name = 'robot-chassis';
    this.group.add(this.chassis);
    this.build();
  }

  private build(): void {
    const robot = this.manifest.robot;
    const placements = robot.placements;
    const servoIds = new Set(robot.servos.map((s) => s.id));
    const panServo = robot.servos[0] ?? null;

    // Visual chassis plate (MuJoCo collision geoms are invisible): thin acrylic deck.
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
      this.chassis.add(plate);
    }

    for (const [cid, pl] of Object.entries(placements)) {
      const isWheel = robot.wheels.some((w) => w.componentId === cid);
      const isServo = servoIds.has(cid);
      const isUltrasonic = this.manifest.sensors.some((s) => s.componentId === cid && s.type === 'ultrasonic');
      const onServo = isUltrasonic && panServo && pl.bodyId === 'ultrasonic';

      // Create the visual container at its rest placement (root-local).
      const holder = new THREE.Group();
      holder.name = `part-${cid}`;
      holder.position.copy(toThree(pl.pos));
      holder.quaternion.copy(physToThreeQuat(pl.quat));

      const addFallback = () => {
        const size = toThree([pl.bboxMm[0] / 1000, pl.bboxMm[1] / 1000, pl.bboxMm[2] / 1000]);
        // bbox is (x,y,z) mm → three extents (x, z, y): width, height, depth
        const geo = new THREE.BoxGeometry(Math.max(0.005, size.x), Math.max(0.005, size.y), Math.max(0.005, size.z));
        const mat = new THREE.MeshStandardMaterial({ color: 0x7d8fa3, roughness: 0.6, metalness: 0.2 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        holder.add(mesh);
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
          })
          .catch(() => {
            if (!this.disposed && holder.children.length === 0) addFallback();
          });
      } else {
        addFallback();
      }
    }
  }

  /** Update the visual robot from a physics frame. */
  update(frame: SimFrame): void {
    const pose = frame.pose;
    this.chassis.position.copy(toThree(pose.rootPos));
    this.chassis.quaternion.copy(physToThreeQuat(pose.rootQuat));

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
  }

  /** World position of the root body (for camera follow). */
  rootWorldPosition(frame: SimFrame): THREE.Vector3 {
    return toThree(frame.pose.rootPos);
  }

  dispose(): void {
    this.disposed = true;
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    this.group.clear();
  }
}
