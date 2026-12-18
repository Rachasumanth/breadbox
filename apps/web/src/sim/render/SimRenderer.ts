import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  arenaToColliders,
  obstacleQuat,
  type ArenaSpec,
  type Collider,
  type DigitalTwinManifest,
  type Vec3 as PhysVec3,
} from '@breadbox/digital-twin';
import type { SimEngineClient } from '../SimEngineClient';
import type { SimFrame } from '../protocol';
import { RobotAssembly, physToThreeQuat, toThree } from './robotAssembly';
import { GpuRaycastBatch } from './raycastCompute';
import { arenaUi, moveEntity, placeObstacle, removeEntity } from '../arena/arenaStore';

export type CameraMode = 'orbit' | 'follow' | 'top' | 'pov';

export interface SimRendererCallbacks {
  onBackend?: (backend: 'webgpu' | 'webgl2', gpuRaycast: string) => void;
}

const UP = new THREE.Vector3(0, 1, 0);
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
  });
  root.clear();
}

/**
 * Real-time 3D arena renderer: Three.js WebGPURenderer (automatic WebGL2
 * fallback), shadowed physical ground plane, arena meshes, GLB robot assembly,
 * live sensor ray visualisation, fault overlays and arena builder interactions.
 */
export class SimRenderer {
  readonly engine: SimEngineClient;
  private mount: HTMLElement;
  private cb: SimRendererCallbacks;
  private renderer: any = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(46, 1, 0.01, 60);
  private controls: OrbitControls | null = null;
  private arenaGroup = new THREE.Group();
  private robot: RobotAssembly | null = null;
  private manifest: DigitalTwinManifest;
  private arena: ArenaSpec;
  private colliders: Collider[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private raf = 0;
  private ro: ResizeObserver | null = null;
  private disposed = false;
  private backend: 'webgpu' | 'webgl2' = 'webgl2';
  private lowPower = false;
  private cameraMode: CameraMode = 'orbit';
  private lastFrameTime = performance.now();
  private gpuRaycast: GpuRaycastBatch | null = null;
  private lastGpuScan = 0;

  // overlays
  private rayLines: THREE.LineSegments;
  private rayPoints: THREE.Points;
  private gpuScanLines: THREE.LineSegments;
  private velArrow: THREE.ArrowHelper;
  private torqueArrows: THREE.ArrowHelper[] = [];
  private faultMarkers = new Map<string, THREE.Mesh>();
  private brownoutMarker: THREE.Mesh;
  private collisionRing: THREE.Mesh;
  private goalRing: THREE.Mesh;
  private selectedHelper: THREE.BoxHelper | null = null;

  // interactions
  private drag: {
    kind: 'entity' | 'poke';
    entityId?: string;
    startGround: THREE.Vector3;
    lastGround: THREE.Vector3;
    startPos?: [number, number, number];
    moved: boolean;
  } | null = null;
  private pokeArrow: THREE.ArrowHelper | null = null;
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();

  constructor(mount: HTMLElement, engine: SimEngineClient, manifest: DigitalTwinManifest, arena: ArenaSpec, cb: SimRendererCallbacks = {}) {
    this.mount = mount;
    this.engine = engine;
    this.manifest = manifest;
    this.arena = arena;
    this.cb = cb;
    this.scene.background = new THREE.Color(0xf1f1ee);
    this.scene.fog = new THREE.Fog(0xf1f1ee, 7, 16);
    this.arenaGroup.name = 'arena';
    this.scene.add(this.arenaGroup);

    // Overlay objects (created up-front; geometry updated per frame)
    const rayGeo = new THREE.BufferGeometry();
    rayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(256 * 2 * 3), 3));
    rayGeo.setDrawRange(0, 0);
    this.rayLines = new THREE.LineSegments(rayGeo, new THREE.LineBasicMaterial({ color: 0xff6b1a, transparent: true, opacity: 0.95 }));
    this.rayLines.frustumCulled = false;
    this.scene.add(this.rayLines);

    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(256 * 3), 3));
    ptGeo.setDrawRange(0, 0);
    this.rayPoints = new THREE.Points(ptGeo, new THREE.PointsMaterial({ color: 0xe02424, size: 0.018, sizeAttenuation: true }));
    this.rayPoints.frustumCulled = false;
    this.scene.add(this.rayPoints);

    const gpuGeo = new THREE.BufferGeometry();
    gpuGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(128 * 2 * 3), 3));
    gpuGeo.setDrawRange(0, 0);
    this.gpuScanLines = new THREE.LineSegments(gpuGeo, new THREE.LineBasicMaterial({ color: 0x2a9df4, transparent: true, opacity: 0.55 }));
    this.gpuScanLines.frustumCulled = false;
    this.scene.add(this.gpuScanLines);

    this.velArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.1, 0x00a86b, 0.045, 0.028);
    this.velArrow.visible = false;
    this.scene.add(this.velArrow);

    this.brownoutMarker = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.03, 0.065),
      new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.brownoutMarker.visible = false;
    this.scene.add(this.brownoutMarker);

    const ringGeo = new THREE.RingGeometry(0.085, 0.11, 36);
    this.collisionRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    this.collisionRing.rotation.x = -Math.PI / 2;
    this.collisionRing.visible = false;
    this.scene.add(this.collisionRing);

    this.goalRing = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.065, 36),
      new THREE.MeshBasicMaterial({ color: 0x00b86b, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
    );
    this.goalRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.goalRing);
  }

  async init(): Promise<void> {
    const hasGpu = typeof navigator !== 'undefined' && !!(navigator as any).gpu;
    const renderer = new (THREE as any).WebGPURenderer({ antialias: true, forceWebGL: !hasGpu });
    await renderer.init();
    if (this.disposed) {
      try {
        renderer.dispose();
      } catch {
        /* ignore */
      }
      return;
    }
    this.renderer = renderer;
    this.backend = renderer.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const w = Math.max(1, this.mount.clientWidth);
    const h = Math.max(1, this.mount.clientHeight);
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    try {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    } catch {
      /* ignore */
    }
    const canvas = renderer.domElement as HTMLCanvasElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    this.mount.appendChild(canvas);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0.55, 0.58, 0.95);
    this.camera.lookAt(0.3, 0.03, 0);

    // Lights
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc9c9c0, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(2.6, 4.2, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -2.8;
    sun.shadow.camera.right = 2.8;
    sun.shadow.camera.top = 2.8;
    sun.shadow.camera.bottom = -2.8;
    sun.shadow.camera.near = 0.2;
    sun.shadow.camera.far = 14;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);
    this.scene.add(sun.target);
    const rim = new THREE.DirectionalLight(0xffe2cc, 0.55);
    rim.position.set(-2.5, 1.8, -2.2);
    this.scene.add(rim);

    // Controls
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0.3, 0.03, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 8;

    this.buildArena();
    this.buildRobot();

    // GPU compute raycast (WebGPU only; clean fallback otherwise)
    this.gpuRaycast = new GpuRaycastBatch(renderer);
    if (this.gpuRaycast.available) this.gpuRaycast.setColliders(this.colliders);
    this.cb.onBackend?.(this.backend, this.gpuRaycast.reason);

    // Pointer interactions
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.mount);

    this.lastFrameTime = performance.now();
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    this.raf = requestAnimationFrame(loop);
  }

  setLowPower(enabled: boolean): void {
    try {
      this.renderer.setPixelRatio(enabled ? 0.75 : Math.min(window.devicePixelRatio || 1, 2));
      if (this.renderer.shadowMap) this.renderer.shadowMap.enabled = !enabled;
      this.lowPower = enabled;
    } catch {
      /* ignore renderer capability differences */
    }
  }

  getBackend(): 'webgpu' | 'webgl2' {
    return this.backend;
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (this.controls) this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit' && this.engine.latestFrame) {
      // keep current camera; if it was in POV/follow, pull back to a reasonable orbit
      const p = toThree(this.engine.latestFrame.pose.rootPos);
      this.controls!.target.copy(p);
      const dist = this.camera.position.distanceTo(p);
      if (dist < 0.35) this.camera.position.set(p.x + 0.75, p.y + 0.55, p.z + 0.75);
    }
  }

  // ── Arena meshes ───────────────────────────────────────────────────────────

  private buildArena(): void {
    disposeObject(this.arenaGroup);
    this.selectedHelper = null;
    const arena = this.arena;

    const groundMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(arena.ground.color), roughness: 0.95, metalness: 0 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.arenaGroup.add(ground);

    const grid = new THREE.GridHelper(12, 48, 0xd2d2ca, 0xe4e4de);
    (grid.material as any).transparent = true;
    (grid.material as any).opacity = 0.55;
    grid.position.y = 0.0006;
    this.arenaGroup.add(grid);

    for (const p of arena.patches) {
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(p.color ?? '#cccccc'), roughness: 0.95, metalness: 0 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], 0.0012, p.size[1]), mat);
      mesh.position.set(p.position[0], 0.0008, -p.position[1]);
      mesh.rotation.y = p.yaw ?? 0;
      mesh.receiveShadow = true;
      mesh.userData.entityId = p.id;
      mesh.userData.entityKind = 'patch';
      this.arenaGroup.add(mesh);
    }

    for (const o of arena.obstacles) {
      const color = new THREE.Color(o.color ?? '#cccccc');
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02 });
      let geo: THREE.BufferGeometry;
      if (o.kind === 'cylinder') {
        geo = new THREE.CylinderGeometry(o.size[0] / 2, o.size[0] / 2, o.size[2], 32);
      } else {
        geo = new THREE.BoxGeometry(o.size[0], o.size[2], o.size[1]);
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(toThree(o.position));
      mesh.quaternion.copy(physToThreeQuat(obstacleQuat(o)));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.entityId = o.id;
      mesh.userData.entityKind = 'obstacle';
      this.arenaGroup.add(mesh);
    }
    this.colliders = arenaToColliders(arena);
    if (this.gpuRaycast?.available) this.gpuRaycast.setColliders(this.colliders);
    this.refreshSelectionHelper();
  }

  setArena(arena: ArenaSpec): void {
    this.arena = arena;
    if (!this.renderer) return;
    this.buildArena();
  }

  // ── Robot ──────────────────────────────────────────────────────────────────

  private buildRobot(): void {
    if (this.robot) {
      this.scene.remove(this.robot.group);
      this.robot.dispose();
    }
    this.robot = new RobotAssembly(this.manifest);
    this.scene.add(this.robot.group);
    // fault markers per motor
    for (const m of this.faultMarkers.values()) {
      this.scene.remove(m);
      disposeObject(m);
    }
    this.faultMarkers.clear();
    for (const motor of this.manifest.robot.motors) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.82, depthTest: false }),
      );
      marker.visible = false;
      marker.renderOrder = 10;
      this.scene.add(marker);
      this.faultMarkers.set(motor.id, marker);
    }
    for (const a of this.torqueArrows) this.scene.remove(a);
    this.torqueArrows = this.manifest.robot.motors.map(() => {
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.1, 0xff8a1a, 0.04, 0.025);
      arrow.visible = false;
      this.scene.add(arrow);
      return arrow;
    });
  }

  updateManifest(manifest: DigitalTwinManifest): void {
    this.manifest = manifest;
    if (!this.renderer) return;
    this.buildRobot();
    this.refreshSelectionHelper();
  }

  // ── Selection helper ───────────────────────────────────────────────────────

  private refreshSelectionHelper(): void {
    if (this.selectedHelper) {
      this.scene.remove(this.selectedHelper);
      this.selectedHelper.geometry.dispose();
      (this.selectedHelper.material as THREE.Material).dispose();
      this.selectedHelper = null;
    }
    const id = arenaUi.state.selectedId;
    if (!id) return;
    const mesh = this.arenaGroup.children.find((c) => c.userData.entityId === id) as THREE.Mesh | undefined;
    if (!mesh) return;
    const helper = new THREE.BoxHelper(mesh, 0xff5500);
    this.scene.add(helper);
    this.selectedHelper = helper;
  }

  // ── Frame update ───────────────────────────────────────────────────────────

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    const frame = this.engine.latestFrame;

    if (this.controls && this.controls.enabled) this.controls.update();
    if (frame && this.robot) {
      this.robot.update(frame);
      this.updateCamera(frame, dt);
      this.updateOverlays(frame, now);
    }
    this.goalRing.position.set(this.engine.goal.x, 0.004, -this.engine.goal.y);
    if (this.selectedHelper) this.selectedHelper.update();
    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(frame: SimFrame, dt: number): void {
    const root = toThree(frame.pose.rootPos);
    if (this.cameraMode === 'orbit') return;
    if (this.cameraMode === 'pov') {
      const sensor = this.manifest.sensors.find((s) => s.type === 'ultrasonic') ?? this.manifest.sensors[0];
      const pose = sensor ? frame.pose.sites[sensor.siteName] : undefined;
      const p = pose ? toThree(pose.pos) : root.clone().add(new THREE.Vector3(0.05, 0.08, 0));
      const q = pose ? physToThreeQuat(pose.quat) : physToThreeQuat(frame.pose.rootQuat);
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize();
      this.camera.position.copy(p).addScaledVector(fwd, 0.03).add(new THREE.Vector3(0, 0.015, 0));
      this.camera.lookAt(p.clone().addScaledVector(fwd, 1.0));
      this.camera.near = 0.01;
      this.camera.updateProjectionMatrix();
      return;
    }
    if (this.cameraMode === 'top') {
      const desired = root.clone().add(new THREE.Vector3(0, 1.9, 0.001));
      this.camera.position.lerp(desired, Math.min(1, dt * 5));
      this.camera.lookAt(root.x, 0, root.z);
      return;
    }
    // follow
    const q = physToThreeQuat(frame.pose.rootQuat);
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const left = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const desired = root.clone().addScaledVector(fwd, -0.62).addScaledVector(left, 0.22).add(new THREE.Vector3(0, 0.36, 0));
    this.camera.position.lerp(desired, Math.min(1, dt * 4));
    const target = root.clone().addScaledVector(fwd, 0.12).add(new THREE.Vector3(0, 0.04, 0));
    this.camera.lookAt(target);
  }

  private updateOverlays(frame: SimFrame, now: number): void {
    // Sensor rays (exact analytic raycast results from the worker)
    const rayPos = this.rayLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const ptPos = this.rayPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    let seg = 0;
    let pts = 0;
    for (const [sid, viz] of Object.entries(frame.pose.sensorRays)) {
      const o = toThree(viz.origin);
      for (let i = 0; i < viz.ends.length && seg < 256; i++) {
        const e = toThree(viz.ends[i]);
        rayPos.setXYZ(seg * 2, o.x, o.y, o.z);
        rayPos.setXYZ(seg * 2 + 1, e.x, e.y, e.z);
        seg++;
        if (viz.distances[i] < 3.99 && pts < 256) {
          ptPos.setXYZ(pts, e.x, e.y, e.z);
          pts++;
        }
      }
      void sid;
    }
    rayPos.needsUpdate = true;
    ptPos.needsUpdate = true;
    this.rayLines.geometry.setDrawRange(0, seg * 2);
    this.rayPoints.geometry.setDrawRange(0, pts);

    // Velocity vector
    const root = toThree(frame.pose.rootPos);
    const last = frame.telemetry[frame.telemetry.length - 1];
    if (last && last.speedMps > 0.03) {
      // derive direction from body forward (physics +X rotated by root quat)
      const q = physToThreeQuat(frame.pose.rootQuat);
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      // signed forward speed via wheel rpm average
      const avgRpm = (last.wheelRpm + last.wheelRpm2) / 2;
      const dir = fwd.multiplyScalar(avgRpm >= 0 ? 1 : -1);
      this.velArrow.visible = true;
      this.velArrow.position.copy(root).add(new THREE.Vector3(0, 0.09, 0));
      this.velArrow.setDirection(dir);
      this.velArrow.setLength(Math.min(0.45, 0.05 + last.speedMps * 0.28), 0.045, 0.028);
    } else {
      this.velArrow.visible = false;
    }

    // Torque / current vectors + stall glow
    const qRoot = physToThreeQuat(frame.pose.rootQuat);
    const fwd3 = new THREE.Vector3(1, 0, 0).applyQuaternion(qRoot);
    this.manifest.robot.motors.forEach((m, i) => {
      const mo = frame.electrical.motors[m.id];
      const arrow = this.torqueArrows[i];
      const marker = this.faultMarkers.get(m.id);
      const body = frame.pose.bodies[`wheel_${m.id}`];
      if (!mo || !arrow) return;
      const pos = body ? toThree(body.pos) : root;
      const mag = Math.abs(mo.torqueNm) / Math.max(1e-6, m.electrical.stallTorqueNm);
      if (mag > 0.08) {
        arrow.visible = true;
        arrow.position.copy(pos).add(new THREE.Vector3(0, 0.055, 0));
        arrow.setDirection(fwd3.clone().multiplyScalar(mo.torqueNm >= 0 ? 1 : -1));
        arrow.setLength(0.05 + mag * 0.13, 0.035, 0.022);
      } else {
        arrow.visible = false;
      }
      if (marker) {
        const overloaded = mo.stalled || Math.abs(mo.currentA) > 0.85 * m.electrical.stallCurrentA || (mo.stalled && Math.abs(mo.duty) > 0.1);
        marker.visible = overloaded;
        if (overloaded) {
          marker.position.copy(pos).add(new THREE.Vector3(0, 0.04, 0));
          const pulse = 1 + 0.25 * Math.sin(now / 90);
          marker.scale.setScalar(pulse);
          (marker.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.abs(Math.sin(now / 110));
        }
      }
    });

    // Brownout marker over the controller board
    const board = this.manifest.electrical.board;
    const boardPl = board ? this.manifest.robot.placements[board.componentId] : undefined;
    const brownout = frame.electrical.brownout || frame.controller.resetHold;
    this.brownoutMarker.visible = brownout;
    if (brownout && boardPl) {
      const local = toThree(boardPl.pos).add(new THREE.Vector3(0, 0.035, 0));
      this.brownoutMarker.position.copy(local.applyQuaternion(qRoot).add(root));
      this.brownoutMarker.quaternion.copy(qRoot);
      const pulse = 1 + 0.18 * Math.sin(now / 70);
      this.brownoutMarker.scale.setScalar(pulse);
      (this.brownoutMarker.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.3 * Math.abs(Math.sin(now / 85));
    }

    // Collision ring
    this.collisionRing.visible = frame.faults.collision;
    if (frame.faults.collision) {
      this.collisionRing.position.copy(root).add(new THREE.Vector3(0, 0.01, 0));
      const pulse = 1 + 0.12 * Math.sin(now / 80);
      this.collisionRing.scale.setScalar(pulse);
    }

    // GPU compute scan fan (WebGPU only)
    if (this.gpuRaycast?.available && now - this.lastGpuScan > 220) {
      this.lastGpuScan = now;
      const yaw = Math.atan2(2 * (frame.pose.rootQuat[0] * frame.pose.rootQuat[3] + frame.pose.rootQuat[1] * frame.pose.rootQuat[2]), 1 - 2 * (frame.pose.rootQuat[2] ** 2 + frame.pose.rootQuat[3] ** 2));
      const origin: PhysVec3 = [frame.pose.rootPos[0], frame.pose.rootPos[1], 0.12];
      const rays = GpuRaycastBatch.fanRays(origin, yaw, 48, 2.5, Math.PI * 0.9);
      void this.gpuRaycast.run(rays).then((hits) => {
        if (!hits || this.disposed) return;
        const arr = this.gpuScanLines.geometry.getAttribute('position') as THREE.BufferAttribute;
        const o3 = toThree(origin);
        for (let i = 0; i < hits.length && i < 128; i++) {
          const r = rays[i];
          const h = hits[i];
          const end = toThree([origin[0] + r.dir[0] * h, origin[1] + r.dir[1] * h, origin[2] + r.dir[2] * h]);
          arr.setXYZ(i * 2, o3.x, o3.y, o3.z);
          arr.setXYZ(i * 2 + 1, end.x, end.y, end.z);
        }
        arr.needsUpdate = true;
        this.gpuScanLines.geometry.setDrawRange(0, hits.length * 2);
      });
    }
  }

  // ── Pointer interactions ───────────────────────────────────────────────────

  private setPointer(e: PointerEvent): void {
    const rect = (this.renderer.domElement as HTMLCanvasElement).getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  private groundPoint(): THREE.Vector3 | null {
    const p = new THREE.Vector3();
    const hit = this.raycaster.ray.intersectPlane(GROUND_PLANE, p);
    return hit ? p : null;
  }

  private pickEntity(): { id: string; kind: string; mesh: THREE.Object3D } | null {
    const hits = this.raycaster.intersectObjects(this.arenaGroup.children, false);
    for (const h of hits) {
      const id = h.object.userData.entityId as string | undefined;
      if (id) return { id, kind: String(h.object.userData.entityKind ?? 'obstacle'), mesh: h.object };
    }
    return null;
  }

  private pickRobot(): boolean {
    if (!this.robot) return false;
    const hits = this.raycaster.intersectObject(this.robot.group, true);
    return hits.length > 0;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.setPointer(e);
    const tool = arenaUi.state.tool;
    if (tool === 'select') {
      const ent = this.pickEntity();
      if (ent) {
        arenaUi.select(ent.id);
        const g = this.groundPoint();
        if (g) {
          const o = this.arena.obstacles.find((it) => it.id === ent.id);
          const p = this.arena.patches.find((it) => it.id === ent.id);
          this.drag = {
            kind: 'entity',
            entityId: ent.id,
            startGround: g.clone(),
            lastGround: g.clone(),
            startPos: o ? [...o.position] : p ? [p.position[0], p.position[1], 0] : undefined,
            moved: false,
          };
          if (this.controls) this.controls.enabled = false;
          (this.renderer.domElement as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
        }
      } else {
        arenaUi.select(null);
      }
      return;
    }
    if (tool === 'delete') {
      const ent = this.pickEntity();
      if (ent) {
        arenaUi.select(null);
        this.engine.setArena(removeEntity(this.arena, ent.id), { keepState: true });
      }
      return;
    }
    if (tool === 'poke') {
      if (this.pickRobot()) {
        const g = this.groundOrZero();
        this.drag = { kind: 'poke', startGround: g.clone(), lastGround: g.clone(), moved: false };
        if (this.controls) this.controls.enabled = false;
        (this.renderer.domElement as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
      }
      return;
    }
    // placement tools
    const g = this.groundPoint();
    if (!g) return;
    const x = Math.max(-2.5, Math.min(2.5, g.x));
    const y = Math.max(-2.5, Math.min(2.5, -g.z));
    const placed = placeObstacle(this.arena, tool, x, y);
    if (placed.selectedId) {
      this.engine.setArena(placed.arena, { keepState: true });
      arenaUi.setTool('select');
      arenaUi.select(placed.selectedId);
    }
  };

  private groundOrZero(): THREE.Vector3 {
    return this.groundPoint() ?? new THREE.Vector3(0, 0, 0);
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.drag) return;
    this.setPointer(e);
    const g = this.groundPoint();
    if (!g) return;
    this.drag.lastGround = g.clone();
    if (g.distanceTo(this.drag.startGround) > 0.006) this.drag.moved = true;
    if (this.drag.kind === 'entity' && this.drag.entityId) {
      const id = this.drag.entityId;
      const dx = g.x - this.drag.startGround.x;
      const dz = g.z - this.drag.startGround.z;
      const mesh = this.arenaGroup.children.find((c) => c.userData.entityId === id);
      if (mesh && this.drag.startPos) {
        mesh.position.x = this.drag.startPos[0] + dx;
        mesh.position.z = -this.drag.startPos[1] + dz;
        if (mesh.userData.entityKind === 'obstacle' && this.drag.startPos[2] !== undefined) {
          // keep height (y) untouched for obstacles; ramps slide on the ground plane
          mesh.position.y = this.drag.startPos[2];
        }
      }
    } else if (this.drag.kind === 'poke') {
      // show a temporary direction arrow on the ground
      const dx = g.x - this.drag.startGround.x;
      const dz = g.z - this.drag.startGround.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        if (!this.pokeArrow) {
          this.pokeArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.2, 0x2563eb, 0.04, 0.025);
          this.scene.add(this.pokeArrow);
        }
        this.pokeArrow.visible = true;
        const origin = this.drag.startGround.clone().add(new THREE.Vector3(0, 0.02, 0));
        this.pokeArrow.position.copy(origin);
        this.pokeArrow.setDirection(new THREE.Vector3(dx, 0, dz).normalize());
        this.pokeArrow.setLength(Math.max(0.06, len), 0.04, 0.025);
      }
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = null;
    try {
      (this.renderer.domElement as HTMLCanvasElement).releasePointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    if (this.controls) this.controls.enabled = this.cameraMode === 'orbit' && arenaUi.state.tool === 'select';
    if (drag.kind === 'entity' && drag.entityId && drag.moved) {
      const dx = drag.lastGround.x - drag.startGround.x;
      const dz = drag.lastGround.z - drag.startGround.z;
      const base = drag.startPos!;
      const x = Math.max(-2.5, Math.min(2.5, base[0] + dx));
      const y = Math.max(-2.5, Math.min(2.5, -base[1] + dz));
      this.engine.setArena(moveEntity(this.arena, drag.entityId, x, y), { keepState: true });
    } else if (drag.kind === 'poke' && drag.moved) {
      const dx = drag.lastGround.x - drag.startGround.x;
      const dz = drag.lastGround.z - drag.startGround.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.015) {
        const frame = this.engine.latestFrame;
        const point: [number, number, number] = frame ? [frame.pose.rootPos[0], frame.pose.rootPos[1], frame.pose.rootPos[2]] : [0, 0, 0];
        // three (dx, dz) → physics (dx, -dz)
        this.engine.poke(point, [dx / len, -dz / len, 0], Math.max(0.03, Math.min(0.45, len * 1.1)));
      }
    }
    if (this.pokeArrow) this.pokeArrow.visible = false;
  };

  private onPointerLeave = (): void => {
    if (this.pokeArrow) this.pokeArrow.visible = false;
  };

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(1, this.mount.clientWidth);
    const h = Math.max(1, this.mount.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /** Sync OrbitControls enablement with the active tool (called by SimArena on arena UI changes). */
  syncToolState(): void {
    const tool = arenaUi.state.tool;
    if (this.controls) this.controls.enabled = this.cameraMode === 'orbit' && (tool === 'select' || tool === 'poke') && !this.drag;
    this.refreshSelectionHelper();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    const canvas = this.renderer?.domElement as HTMLCanvasElement | undefined;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
    }
    this.controls?.dispose();
    this.robot?.dispose();
    disposeObject(this.arenaGroup);
    disposeObject(this.scene);
    try {
      this.renderer?.dispose?.();
    } catch {
      /* ignore */
    }
    if (canvas?.parentElement === this.mount) this.mount.removeChild(canvas);
    this.renderer = null;
  }
}
