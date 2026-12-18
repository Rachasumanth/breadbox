import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Part, ProjectDoc, Vec3 } from './types';
import type { Collision } from './design/utils';
import { quatToEulerDeg, eulerDegToQuat } from './design/utils';
import { applySimulationAnimations, createAnimRegistry, registerAnimatedModel, type AnimRegistry, type SimSceneState, type SimSnapshot } from './modelAnim';

const S = 0.1; // 1 three.js unit = 10 mm

const SIGNAL_PALETTE = [0x4cc9f0, 0xf9c74f, 0xb388ff, 0x52b788, 0xff8fab, 0x90be6d, 0xf9844a, 0x64dfdf];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function netColor(doc: ProjectDoc, netId: string): number {
  const net = doc.nets[netId];
  if (!net) return 0x8899aa;
  if (net.kind === 'ground') return 0x59636e;
  if (net.kind === 'power') return 0xe5484d;
  return SIGNAL_PALETTE[hashString(netId) % SIGNAL_PALETTE.length];
}

const gltfLoader = new GLTFLoader();
const modelCache = new Map<string, Promise<THREE.Group>>();

/** Load a part GLB once and reuse it for every instance on the workbench. */
function loadPartModel(url: string): Promise<THREE.Group> {
  let pending = modelCache.get(url);
  if (!pending) {
    pending = new Promise<THREE.Group>((resolve, reject) => {
      gltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, (err) => reject(err));
    });
    pending.catch(() => modelCache.delete(url));
    modelCache.set(url, pending);
  }
  return pending;
}

/** Clone a cached model with per-instance geometry + materials so highlights never leak between parts. */
function clonePartModel(source: THREE.Object3D): THREE.Group {
  const clone = source.clone(true) as THREE.Group;
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone();
    const sourceMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const clonedMats = sourceMats.map((m) => {
      const cloned = m.clone();
      const std = cloned as THREE.MeshStandardMaterial;
      if (std.emissive) {
        std.userData.baseEmissive = std.emissive.getHex();
        std.userData.baseEmissiveIntensity = std.emissiveIntensity ?? 0;
      }
      return cloned;
    });
    mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
    mesh.castShadow = false;
    mesh.receiveShadow = false;
  });
  return clone;
}

function applyGhostToMaterials(mats: THREE.MeshStandardMaterial[]) {
  for (const mat of mats) {
    mat.transparent = true;
    mat.opacity = 0.6;
    mat.depthWrite = false;
    mat.emissive.setHex(0xff5500);
    mat.emissiveIntensity = 0.45;
    mat.needsUpdate = true;
  }
}

function applySelectionToMaterials(mats: THREE.MeshStandardMaterial[]) {
  for (const mat of mats) {
    // Keep self-lit parts (OLED / LCD pixels) in their own colour; highlight everything else.
    const baseEmissive = mat.userData.baseEmissive as number | undefined;
    const baseIntensity = (mat.userData.baseEmissiveIntensity as number | undefined) ?? 0;
    if ((baseEmissive ?? 0) !== 0 || baseIntensity > 0.05) continue;
    mat.emissive.setHex(0xff5500);
    mat.emissiveIntensity = 0.32;
  }
}

function refreshSelectionBox(h: SceneHandles, componentId: string) {
  h.selection.traverse((obj) => {
    const line = obj as THREE.LineSegments;
    if (line.geometry) line.geometry.dispose();
    const mat = (line as any).material as THREE.Material | undefined;
    if (mat) mat.dispose();
  });
  h.selection.clear();
  const target = h.dynamic.children.find((o) => o.userData.componentId === componentId);
  if (target) h.selection.add(new THREE.BoxHelper(target, 0xff5500));
}

function toThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x * S, z * S, -y * S);
}

function makeLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  const r = 26;
  ctx.beginPath();
  ctx.moveTo(r, 8);
  ctx.arcTo(504, 8, 504, 120, r);
  ctx.arcTo(504, 120, 8, 120, r);
  ctx.arcTo(8, 120, 8, 8, r);
  ctx.arcTo(8, 8, 504, 8, r);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(26, 26, 26, 0.22)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#1a1a1a';
  ctx.font = '600 42px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = text.length > 24 ? text.slice(0, 23) + '…' : text;
  ctx.fillText(label, 256, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(6.2, 1.55, 1);
  return sprite;
}

function makeMeasureSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 820;
  canvas.height = 108;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(26,26,26,0.92)';
  const r = 22;
  ctx.beginPath();
  ctx.moveTo(r, 8);
  ctx.arcTo(812, 8, 812, 100, r);
  ctx.arcTo(812, 100, 8, 100, r);
  ctx.arcTo(8, 100, 8, 8, r);
  ctx.arcTo(8, 8, 812, 8, r);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 29px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 410, 56);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(13.2, 1.74, 1);
  return sprite;
}

export type ViewName = 'top' | 'front' | 'right' | 'back' | 'left' | 'iso';

export interface CadPreview {
  id: string;
  kind: string;
  stlBase64: string;
  visible?: boolean;
}

function makePinLabelSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  const r = 14;
  ctx.beginPath();
  ctx.moveTo(r, 4);
  ctx.arcTo(156, 4, 156, 52, r);
  ctx.arcTo(156, 52, 4, 52, r);
  ctx.arcTo(4, 52, 4, 4, r);
  ctx.arcTo(4, 4, 156, 4, r);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#1a1a1a';
  ctx.font = '700 30px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 8), 80, 30);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 0.52, 1);
  return sprite;
}

interface Props {
  doc: ProjectDoc;
  catalog: Part[];
  selectedId: string | null;
  onSelect: (id: string | null, additive?: boolean) => void;
  pendingPin: { componentId: string; pinId: string } | null;
  onPinClick?: (ref: { componentId: string; pinId: string }) => void;
  ghost?: boolean;
  previewStlBase64?: string | null;
  /** Live simulator state; when provided the models animate as working digital twins. */
  simState?: SimSceneState | null;
  simInputs?: Record<string, number>;
  simRunning?: boolean;
  readOnly?: boolean;
  activeTool?: 'select' | 'move' | 'rotate' | 'wire' | 'measure';
  snapOn?: boolean;
  layers?: { xray: boolean; pinLabels: boolean; sensorCones: boolean };
  cadPreviews?: CadPreview[];
  collisions?: Collision[];
  viewCommand?: { view: ViewName; nonce: number } | null;
  frameRequest?: number;
  onTransform?: (id: string, patch: { position?: Vec3; rotation?: [number, number, number, number] }) => void;
  onRequestFrame?: () => void;
  remoteEditors?: Array<{ id: string; name: string; color: string; selection?: string | null }>;
}

interface SceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  dynamic: THREE.Group;
  selection: THREE.Group;
  cadGroup: THREE.Group;
  gizmoGroup: THREE.Group;
  remoteGroup: THREE.Group;
  materials: Map<string, THREE.MeshStandardMaterial[]>;
  pinDots: Map<string, THREE.Mesh>;
  compGroups: Map<string, THREE.Group>;
  anim: AnimRegistry;
  camAnim: { fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number; duration: number } | null;
}

export function Scene3D({
  doc,
  catalog,
  selectedId,
  onSelect,
  pendingPin,
  onPinClick,
  ghost,
  previewStlBase64,
  simState,
  simInputs,
  simRunning,
  readOnly,
  activeTool = 'select',
  snapOn = true,
  layers,
  cadPreviews,
  collisions,
  viewCommand,
  frameRequest,
  onTransform,
  onRequestFrame,
  remoteEditors,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPinClickRef = useRef(onPinClick);
  onPinClickRef.current = onPinClick;
  const pendingPinRef = useRef(pendingPin);
  pendingPinRef.current = pendingPin;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const snapOnRef = useRef(snapOn);
  snapOnRef.current = snapOn;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const onTransformRef = useRef(onTransform);
  onTransformRef.current = onTransform;
  const docRef = useRef(doc);
  docRef.current = doc;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const [hud, setHud] = useState<string | null>(null);
  const [measureInfo, setMeasureInfo] = useState<string | null>(null);
  const [sceneStats, setSceneStats] = useState({ wires: 0, components: 0, glb: 0 });
  const hudTimer = useRef<number | null>(null);
  const showHud = (text: string, persist = false) => {
    setHud(text);
    if (hudTimer.current) window.clearTimeout(hudTimer.current);
    if (!persist) hudTimer.current = window.setTimeout(() => setHud(null), 900);
  };
  const simRef = useRef<SimSnapshot>({ state: null, inputs: {}, running: false });
  simRef.current = { state: simState ?? null, inputs: simInputs ?? {}, running: !!simRunning };

  // ── Init once ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const mount = mountRef.current!;
    const scene = new THREE.Scene();
    // Transparent canvas so the Tactile Hardware dot-grid shows through the 3D viewport.
    scene.background = null;
    scene.fog = null;

    const camera = new THREE.PerspectiveCamera(42, mount.clientWidth / Math.max(1, mount.clientHeight), 0.1, 400);
    camera.position.set(0, 34, 36);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.shadowMap.enabled = false;
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 8;
    controls.maxDistance = 90;

    // Workbench plane + 10 mm major / 1 mm minor grid
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshStandardMaterial({ color: 0x0e1720, roughness: 0.95, metalness: 0.0 }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.02;
    plane.visible = false;
    scene.add(plane);

    const minorGrid = new THREE.GridHelper(44, 440, 0xdedeD8, 0xdedeD8);
    (minorGrid.material as THREE.Material).transparent = true;
    (minorGrid.material as THREE.Material).opacity = 0.16;
    scene.add(minorGrid);
    const grid = new THREE.GridHelper(44, 44, 0xc9c9c1, 0xdadad3);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    scene.add(grid);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xbdbdb4, 1.25));
    const dir = new THREE.DirectionalLight(0xffffff, 1.65);
    dir.position.set(14, 30, 12);
    scene.add(dir);
    const rim = new THREE.DirectionalLight(0xffe2cc, 0.35);
    rim.position.set(-18, 12, -16);
    scene.add(rim);

    const dynamic = new THREE.Group();
    const selection = new THREE.Group();
    const cadGroup = new THREE.Group();
    const gizmoGroup = new THREE.Group();
    const measureGroup = new THREE.Group();
    const remoteGroup = new THREE.Group();
    scene.add(dynamic);
    scene.add(selection);
    scene.add(cadGroup);
    scene.add(gizmoGroup);
    scene.add(measureGroup);
    scene.add(remoteGroup);

    const handles: SceneHandles = {
      scene,
      camera,
      renderer,
      controls,
      dynamic,
      selection,
      cadGroup,
      gizmoGroup,
      remoteGroup,
      materials: new Map(),
      pinDots: new Map(),
      compGroups: new Map(),
      anim: createAnimRegistry(),
      camAnim: null,
    };
    handlesRef.current = handles;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const updatePointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    };
    let downX = 0;
    let downY = 0;
    const dragRef = { current: null as null | { id: string; mode: 'move' | 'rotate'; startX: number; startWorld: THREE.Vector3; origPos: THREE.Vector3; origEuler: { rx: number; ry: number; rz: number }; moved: boolean } };
    const measurePts: THREE.Vector3[] = [];

    const findComponentGroup = (obj: THREE.Object3D | null): THREE.Object3D | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData?.isComponentGroup) return cur;
        cur = cur.parent;
      }
      return null;
    };

    const clearMeasure = () => {
      measurePts.length = 0;
      setMeasureInfo(null);
      measureGroup.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = (m as any).material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
      measureGroup.clear();
    };

    const addMeasurePoint = (pt: THREE.Vector3) => {
      measurePts.push(pt.clone());
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
      dot.position.copy(pt);
      measureGroup.add(dot);
      if (measurePts.length === 2) {
        const a = measurePts[0];
        const b = measurePts[1];
        const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b]);
        measureGroup.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xff5500 })));
        const dx = Math.abs(b.x - a.x) / S;
        const dy = Math.abs(b.z - a.z) / S;
        const dz = Math.abs(b.y - a.y) / S;
        const dist = Math.hypot(dx, dy, dz);
        const mid = a.clone().add(b).multiplyScalar(0.5);
        setMeasureInfo(`${dist.toFixed(1)} mm · ΔX ${dx.toFixed(1)} · ΔY ${dy.toFixed(1)} · ΔZ ${dz.toFixed(1)}`);
        const sprite = makeMeasureSprite(`${dist.toFixed(1)} mm  ·  ΔX ${dx.toFixed(1)}  ΔY ${dy.toFixed(1)}  ΔZ ${dz.toFixed(1)}`);
        sprite.position.copy(mid);
        sprite.position.y += 0.9;
        measureGroup.add(sprite);
      }
      if (measurePts.length > 2) {
        // Start a fresh measurement.
        const keep = measurePts[measurePts.length - 1];
        clearMeasure();
        measurePts.push(keep);
        const dot2 = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
        dot2.position.copy(keep);
        measureGroup.add(dot2);
      }
    };

    const pickSurfacePoint = (): THREE.Vector3 | null => {
      const hits = raycaster.intersectObjects([...dynamic.children, ...cadGroup.children], true).filter((h) => h.object.visible && !(h.object as any).isSprite && !h.object.userData?.isPinDot);
      if (hits.length > 0) return hits[0].point.clone();
      const planeObj = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pt = new THREE.Vector3();
      return raycaster.ray.intersectPlane(planeObj, pt) ? pt : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
      updatePointer(e);
      const tool = activeToolRef.current;
      if (readOnlyRef.current || ghost) return;
      if (tool !== 'select' && tool !== 'move' && tool !== 'rotate') return;
      const hits = raycaster
        .intersectObjects(dynamic.children, true)
        .filter((h) => h.object.visible && !(h.object as any).isSprite && !h.object.userData?.isPinDot && !h.object.userData?.wireId);
      for (const hit of hits) {
        const group = findComponentGroup(hit.object);
        if (!group) continue;
        const id = group.userData.componentId as string;
        const comp = docRef.current.components[id];
        if (!comp || comp.locked) break;
        const planeY = group.position.y;
        const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
        const startWorld = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(ground, startWorld)) startWorld.copy(group.position);
        dragRef.current = {
          id,
          mode: tool === 'rotate' ? 'rotate' : 'move',
          startX: e.clientX,
          startWorld,
          origPos: group.position.clone(),
          origEuler: quatToEulerDeg([group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w]),
          moved: false,
        };
        controls.enabled = false;
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const group = handles.compGroups.get(d.id);
      if (!group) return;
      updatePointer(e);
      if (d.mode === 'move') {
        const planeY = d.origPos.y;
        const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
        const pt = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(ground, pt)) return;
        let nx = d.origPos.x + (pt.x - d.startWorld.x);
        let nz = d.origPos.z + (pt.z - d.startWorld.z);
        if (snapOnRef.current) {
          nx = Math.round(nx / 0.5) * 0.5;
          nz = Math.round(nz / 0.5) * 0.5;
        }
        group.position.x = nx;
        group.position.z = nz;
        // Snap down onto the build plate or the top surface of a CAD chassis.
        let surfaceY = 0;
        if (snapOnRef.current && cadGroup.children.length > 0) {
          const surfHits = raycaster.intersectObjects(cadGroup.children, true).filter((h) => h.object.visible);
          if (surfHits.length > 0) surfaceY = Math.max(0, surfHits[0].point.y);
        }
        group.position.y = surfaceY;
        if (Math.abs(nx - d.origPos.x) > 0.01 || Math.abs(nz - d.origPos.z) > 0.01) d.moved = true;
        showHud(`X: ${(nx / S).toFixed(1)} mm | Y: ${(surfaceY / S).toFixed(1)} mm | Z: ${(-nz / S).toFixed(1)} mm`, true);
      } else {
        const dx = e.clientX - d.startX;
        let ry = d.origEuler.ry + dx * 0.6;
        if (snapOnRef.current) ry = Math.round(ry / 15) * 15;
        const q = eulerDegToQuat(d.origEuler.rx, ry, d.origEuler.rz);
        group.quaternion.set(q[0], q[1], q[2], q[3]);
        if (Math.abs(dx) > 2) d.moved = true;
        showHud(`${Math.round(((ry % 360) + 360) % 360)}°`, true);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (d) {
        dragRef.current = null;
        controls.enabled = true;
        const group = handles.compGroups.get(d.id);
        if (d.moved && group && onTransformRef.current) {
          const q = group.quaternion;
          onTransformRef.current(d.id, {
            position: [group.position.x / S, -group.position.z / S, group.position.y / S],
            rotation: [q.x, q.y, q.z, q.w],
          });
        }
        setHud(null);
        return;
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      updatePointer(e);
      if (activeToolRef.current === 'measure' && !readOnlyRef.current) {
        const pt = pickSurfacePoint();
        if (pt) addMeasurePoint(pt);
        return;
      }
      // Pin dots take priority while wiring (3D wire tool in DESIGN or pending pin).
      const pinHits = raycaster.intersectObjects([...handles.pinDots.values()], false).filter((h) => h.object.visible);
      if (pinHits.length > 0 && (pendingPinRef.current || activeToolRef.current === 'wire')) {
        const o = pinHits[0].object;
        if (o.userData.pinId && o.userData.componentId) {
          onPinClickRef.current?.({ componentId: o.userData.componentId as string, pinId: o.userData.pinId as string });
          return;
        }
      }
      const hits = raycaster
        .intersectObjects(dynamic.children, true)
        .filter((h) => h.object.visible && !(h.object as any).isSprite && !h.object.userData?.wireId);
      for (const hit of hits) {
        const group = findComponentGroup(hit.object);
        if (group?.userData.componentId) {
          onSelectRef.current(group.userData.componentId as string, e.shiftKey);
          return;
        }
      }
      onSelectRef.current(null, false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearMeasure();
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    const resize = () => {
      const w = mount.clientWidth;
      const h = Math.max(1, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    let raf = 0;
    const loop = () => {
      const now = performance.now();
      const anim = handles.camAnim;
      if (anim) {
        const t = Math.min(1, (now - anim.start) / anim.duration);
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        camera.position.lerpVectors(anim.fromPos, anim.toPos, ease);
        controls.target.lerpVectors(anim.fromTarget, anim.toTarget, ease);
        camera.lookAt(controls.target);
        if (t >= 1) {
          handles.camAnim = null;
          controls.enabled = true;
          controls.update();
        }
      } else {
        controls.update();
      }
      applySimulationAnimations(handles.anim, simRef.current, now);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      handlesRef.current = null;
    };
  }, []);

  const collisionsKey = (collisions ?? []).map((c) => `${c.a}:${c.b}`).join('|');

  // ── Rebuild scene when the project changes ────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    // Clear previous dynamic content
    const disposeGroup = (g: THREE.Group) => {
      g.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      g.clear();
    };
    disposeGroup(h.dynamic);
    disposeGroup(h.selection);
    h.materials.clear();
    h.pinDots.clear();
    h.compGroups.clear();
    h.anim.clear();

    const partMap = new Map(catalog.map((p) => [p.id, p]));
    let renderedWires = 0;
    let renderedGlb = 0;
    const collisionIds = new Set<string>();
    for (const c of collisions ?? []) {
      collisionIds.add(c.a);
      collisionIds.add(c.b);
    }

    // Components
    for (const [cid, comp] of Object.entries(doc.components)) {
      const part = partMap.get(comp.partId);
      if (!part) continue;
      const size = part.shape?.size ?? part.mechanical.bbox;
      const w = Math.max(0.6, size[0] * S);
      const d = Math.max(0.6, size[1] * S);
      const ht = Math.max(0.4, size[2] * S);
      const group = new THREE.Group();
      group.position.copy(toThree(comp.transform.position[0], comp.transform.position[1], comp.transform.position[2]));
      group.quaternion.set(comp.transform.rotation[0], comp.transform.rotation[1], comp.transform.rotation[2], comp.transform.rotation[3]);
      group.userData.componentId = cid;
      group.userData.isComponentGroup = true;
      h.compGroups.set(cid, group);

      let geometry: THREE.BufferGeometry;
      if (part.shape?.kind === 'cylinder') {
        geometry = new THREE.CylinderGeometry(Math.max(w, d) / 2, Math.max(w, d) / 2, ht, 28);
      } else {
        geometry = new THREE.BoxGeometry(w, ht, d);
      }
      const baseColor = new THREE.Color(part.shape?.color ?? '#7d8fa3');
      const material = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.5,
        metalness: 0.25,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });
      if (ghost) {
        material.transparent = true;
        material.opacity = 0.6;
        material.emissive.setHex(0xff5500);
        material.emissiveIntensity = 0.45;
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.y = ht / 2;
      mesh.userData.componentId = cid;
      group.add(mesh);
      h.materials.set(cid, [material]);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({ color: 0x8a8a84, transparent: true, opacity: 0.32 }),
      );
      edges.position.y = ht / 2;
      edges.userData.componentId = cid;
      group.add(edges);

      const label = makeLabelSprite(comp.label ?? part.name);
      label.position.set(0, ht + 1.25, 0);
      group.add(label);

      // Sensor detection cones / beams
      if (layers?.sensorCones && (part.behavioral?.kind === 'hc_sr04' || part.id.includes('ir-line-sensor') || part.id.includes('ir-obstacle-sensor'))) {
        const isSonic = part.behavioral?.kind === 'hc_sr04';
        const len = isSonic ? 14 : 4.2;
        const rad = isSonic ? 4.6 : 1.6;
        const coneGeo = new THREE.ConeGeometry(rad, len, 28, 1, true);
        const coneMat = new THREE.MeshBasicMaterial({ color: 0xff7a00, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.rotation.x = Math.PI / 2;
        cone.position.set(0, ht * 0.55, -len / 2);
        cone.userData.sensorCone = true;
        group.add(cone);
        const ring = new THREE.Mesh(new THREE.RingGeometry(rad * 0.92, rad, 32), new THREE.MeshBasicMaterial({ color: 0xff5500, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
        ring.position.set(0, ht * 0.55, -len);
        group.add(ring);
      }

      // Collision highlight
      if (collisionIds.has(cid)) {
        const colBox = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.24, ht + 0.24, d + 0.24)),
          new THREE.LineBasicMaterial({ color: 0xe02424, transparent: true, opacity: 0.9 }),
        );
        colBox.position.y = ht / 2;
        colBox.userData.collisionHighlight = true;
        group.add(colBox);
      }

      // Crisp 3D pin labels (selected component, active wiring, or small modules)
      const showPinLabels = !!layers?.pinLabels && (selectedId === cid || pendingPin?.componentId === cid || activeTool === 'wire' || part.electrical.pins.length <= 6);
      if (showPinLabels) {
        const anchorsForPart = part.electrical.pins;
        const compact = anchorsForPart.length > 14;
        for (const pin of anchorsForPart) {
          const local = new THREE.Vector3(pin.position[0] * S, (pin.position[2] + 1) * S + 0.32, -pin.position[1] * S);
          const col = pin.role === 'power' ? '#e02424' : pin.role === 'ground' ? '#1f2937' : '#2563eb';
          const tag = makePinLabelSprite(pin.id, col);
          tag.position.copy(local);
          if (compact) tag.scale.set(1.15, 0.4, 1);
          tag.userData.pinLabel = true;
          group.add(tag);
        }
      }

      h.dynamic.add(group);

      // Swap the primitive placeholder for the detailed GLB when the catalog provides one.
      const modelPath = part.mechanical.model;
      if (modelPath) {
        const modelUrl = modelPath.startsWith('/') ? modelPath : `/${modelPath}`;
        loadPartModel(modelUrl)
          .then((source) => {
            // The scene may have been rebuilt while the GLB was loading.
            if (!h.dynamic.children.includes(group)) return;
            const model = clonePartModel(source);
            const modelMats: THREE.MeshStandardMaterial[] = [];
            model.traverse((obj) => {
              const m = obj as THREE.Mesh;
              if (m.isMesh) {
                m.userData.componentId = cid;
                const list = Array.isArray(m.material) ? m.material : [m.material];
                for (const mat of list) {
                  if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                    modelMats.push(mat as THREE.MeshStandardMaterial);
                  }
                }
              } else if ((obj as THREE.Line).isLine || (obj as THREE.Points).isPoints) {
                obj.userData.componentId = cid;
              }
            });
            if (modelMats.length === 0) return;
            if (ghost) applyGhostToMaterials(modelMats);
            else if (selectedId === cid) applySelectionToMaterials(modelMats);
            mesh.visible = false;
            edges.visible = false;
            group.add(model);
            renderedGlb++;
            h.materials.set(cid, modelMats);
            registerAnimatedModel(h.anim, cid, group, model, part, !!ghost);
            if (selectedId === cid) refreshSelectionBox(h, cid);
          })
          .catch(() => {
            /* Keep the dimension-accurate primitive as a graceful fallback. */
          });
      }
    }

    // Wires (tubes between pin positions)
    const pinWorld = (componentId: string, pinId: string): THREE.Vector3 | null => {
      const comp = doc.components[componentId];
      if (!comp) return null;
      const part = partMap.get(comp.partId);
      const pin = part?.electrical.pins.find((p) => p.id === pinId);
      if (!pin) return null;
      const pos = pin.position;
      const local = new THREE.Vector3(pos[0] * S, (pos[2] + 1) * S, -pos[1] * S);
      const q = new THREE.Quaternion(comp.transform.rotation[0], comp.transform.rotation[1], comp.transform.rotation[2], comp.transform.rotation[3]);
      local.applyQuaternion(q);
      return local.add(toThree(comp.transform.position[0], comp.transform.position[1], comp.transform.position[2]));
    };

    for (const wire of Object.values(doc.wires)) {
      const p1 = pinWorld(wire.from.componentId, wire.from.pinId);
      const p2 = pinWorld(wire.to.componentId, wire.to.pinId);
      if (!p1 || !p2) continue;
      const colorHex = wire.color ? parseInt(wire.color.replace('#', ''), 16) : netColor(doc, wire.netId);
      const col = ghost ? 0xff8a4d : Number.isFinite(colorHex) ? colorHex : netColor(doc, wire.netId);
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      mid.y += 0.9 + p1.distanceTo(p2) * 0.12;
      // Lift the endpoints slightly off the PCB along an outward arc for a natural jumper look.
      const ctrlA = p1.clone().add(new THREE.Vector3(0, 0.35, 0));
      const ctrlB = p2.clone().add(new THREE.Vector3(0, 0.35, 0));
      const curve = new THREE.CatmullRomCurve3([p1, ctrlA, mid, ctrlB, p2], false, 'centripetal', 0.5);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.055, 6, false),
        new THREE.MeshBasicMaterial({ color: col, transparent: ghost, opacity: ghost ? 0.85 : 1 }),
      );
      tube.userData.componentId = wire.from.componentId;
      tube.userData.wireId = wire.id;
      renderedWires++;
      h.dynamic.add(tube);
      // Connector boots at both pin sockets.
      for (const p of [p1, p2]) {
        const boot = new THREE.Mesh(
          new THREE.CylinderGeometry(0.09, 0.09, 0.22, 8),
          new THREE.MeshBasicMaterial({ color: col, transparent: ghost, opacity: ghost ? 0.85 : 1 }),
        );
        boot.position.copy(p);
        boot.userData.componentId = wire.from.componentId;
        h.dynamic.add(boot);
      }
    }

    // Pin markers for all components (clickable small spheres)
    for (const [cid, comp] of Object.entries(doc.components)) {
      const part = partMap.get(comp.partId);
      if (!part) continue;
      for (const pin of part.electrical.pins) {
        const pos = pinWorld(cid, pin.id);
        if (!pos) continue;
        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(0.22, 10, 10),
          new THREE.MeshBasicMaterial({ color: pin.role === 'power' ? 0xe02424 : pin.role === 'ground' ? 0x4b4b46 : 0x2563eb }),
        );
        dot.position.copy(pos);
        dot.userData.componentId = cid;
        dot.userData.pinId = pin.id;
        dot.userData.isPinDot = true;
        dot.visible = !!pendingPin || activeTool === 'wire'; // selected component pins are enabled below
        h.pinDots.set(`${cid}.${pin.id}`, dot);
        h.dynamic.add(dot);
      }
    }

    // Highlight selected component
    if (selectedId) {
      const mats = h.materials.get(selectedId);
      if (mats) applySelectionToMaterials(mats);
      const comp = doc.components[selectedId];
      if (comp) refreshSelectionBox(h, selectedId);
      // Show this component's pin dots
      const part = partMap.get(comp?.partId ?? '');
      for (const pin of part?.electrical.pins ?? []) {
        const dot = h.pinDots.get(`${selectedId}.${pin.id}`);
        if (dot) dot.visible = true;
      }
    }
    if (pendingPin) {
      const dot = h.pinDots.get(`${pendingPin.componentId}.${pendingPin.pinId}`);
      if (dot) {
        dot.visible = true;
        dot.scale.setScalar(1.9);
        (dot.material as THREE.MeshBasicMaterial).color.setHex(0xff5500);
      }
    }
    setSceneStats({ wires: renderedWires, components: Object.keys(doc.components).length, glb: renderedGlb });
  }, [doc, catalog, selectedId, pendingPin, ghost, activeTool, layers?.pinLabels, layers?.sensorCones, collisionsKey]);

  // ── Transform gizmos (Move arrows / Rotate rings) ─────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    const dispose = (g: THREE.Group) => {
      g.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as any).material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
      g.clear();
    };
    dispose(h.gizmoGroup);
    if (!selectedId || ghost) return;
    const group = h.compGroups.get(selectedId);
    if (!group) return;
    const bbox = new THREE.Box3().setFromObject(group);
    const size = bbox.getSize(new THREE.Vector3());
    const center = bbox.getCenter(new THREE.Vector3());
    const origin = group.position.clone();
    const span = Math.max(size.x, size.z, 2.5);
    if (activeTool === 'move') {
      const len = span * 0.85 + 1.8;
      const ax = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), origin, len, 0xe02424, 0.6, 0.36);
      const ay = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), origin, Math.max(3.2, size.y * 0.9 + 1.6), 0x00b86b, 0.6, 0.36);
      const az = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), origin, len, 0x2563eb, 0.6, 0.36);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
      knob.position.copy(origin);
      h.gizmoGroup.add(ax, ay, az, knob);
    } else if (activeTool === 'rotate') {
      const r = span * 0.72 + 1.1;
      const mkRing = (axis: 'x' | 'y' | 'z', color: number) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 8, 56), new THREE.MeshBasicMaterial({ color }));
        if (axis === 'x') ring.rotation.y = Math.PI / 2;
        else if (axis === 'y') ring.rotation.x = Math.PI / 2;
        ring.position.copy(center);
        h.gizmoGroup.add(ring);
      };
      mkRing('x', 0xe02424);
      mkRing('y', 0x00b86b);
      mkRing('z', 0x2563eb);
      // 15° / 45° / 90° tick marks around the elevation ring
      const pts: number[] = [];
      for (let deg = 0; deg < 360; deg += 15) {
        const major = deg % 90 === 0;
        const mid = deg % 45 === 0;
        const a = (deg * Math.PI) / 180;
        const r1 = r;
        const r2 = r + (major ? 0.55 : mid ? 0.36 : 0.22);
        pts.push(center.x + Math.cos(a) * r1, center.y + Math.sin(a) * r1, center.z);
        pts.push(center.x + Math.cos(a) * r2, center.y + Math.sin(a) * r2, center.z);
      }
      const tickGeo = new THREE.BufferGeometry();
      tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      h.gizmoGroup.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: 0x5c5c57 })));
    }
  }, [doc, catalog, selectedId, activeTool, ghost]);

  // ── Remote collaborator selection highlights ("Editing: Priya") ───────────
  const remoteKey = (remoteEditors ?? []).map((p) => `${p.id}:${p.selection ?? ''}`).join('|');
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    h.remoteGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as any).material as THREE.Material | undefined;
      if (mat) mat.dispose();
    });
    h.remoteGroup.clear();
    for (const peer of remoteEditors ?? []) {
      if (!peer.selection) continue;
      const group = h.compGroups.get(peer.selection);
      if (!group) continue;
      const box = new THREE.Box3().setFromObject(group);
      if (box.isEmpty()) continue;
      const helper = new THREE.Box3Helper(box, new THREE.Color(peer.color || '#2563eb'));
      (helper.material as any).transparent = true;
      (helper.material as any).opacity = 0.75;
      h.remoteGroup.add(helper);
      const tag = makeLabelSprite(`Editing: ${peer.name}`);
      const center = box.getCenter(new THREE.Vector3());
      tag.position.set(center.x, box.max.y + 1.3, center.z);
      tag.scale.set(4.4, 1.1, 1);
      h.remoteGroup.add(tag);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteKey, doc]);

  // ── Camera view commands (ViewCube) ────────────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || !viewCommand) return;
    const target = h.compGroups.get(selectedId ?? '')?.position.clone() ?? h.controls.target.clone();
    const offsets: Record<ViewName, [number, number, number]> = {
      top: [0, 54, 0.01],
      front: [0, 18, 50],
      back: [0, 18, -50],
      right: [50, 18, 0],
      left: [-50, 18, 0],
      iso: [36, 36, 40],
    };
    const off = offsets[viewCommand.view] ?? offsets.iso;
    const toPos = target.clone().add(new THREE.Vector3(off[0], off[1], off[2]));
    h.camAnim = {
      fromPos: h.camera.position.clone(),
      toPos,
      fromTarget: h.controls.target.clone(),
      toTarget: target,
      start: performance.now(),
      duration: 420,
    };
    h.controls.enabled = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCommand?.nonce]);

  // ── Frame selected object (F) ──────────────────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || !frameRequest) return;
    const group = h.compGroups.get(selectedId ?? '');
    const targetObj = group ?? (h.dynamic.children.length > 0 ? h.dynamic : null);
    if (!targetObj) return;
    const box = new THREE.Box3().setFromObject(targetObj);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dir = h.camera.position.clone().sub(h.controls.target).normalize();
    const dist = Math.max(10, Math.min(110, size.length() * (group ? 1.8 : 2.15)));
    h.camAnim = {
      fromPos: h.camera.position.clone(),
      toPos: center.clone().add(dir.multiplyScalar(dist)),
      fromTarget: h.controls.target.clone(),
      toTarget: center,
      start: performance.now(),
      duration: 380,
    };
    h.controls.enabled = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameRequest]);

  const cadPreviewsKey = (cadPreviews ?? []).map((c) => `${c.id}:${c.kind}:${c.visible === false ? 0 : 1}:${c.stlBase64.length}`).join('|');

  // ── Printable CAD previews (multi-part, X-Ray aware) ───────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    const dispose = (g: THREE.Group) => {
      g.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as any).material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
      g.clear();
    };
    dispose(h.cadGroup);
    const xray = !!layers?.xray;
    for (const item of cadPreviews ?? []) {
      if (item.visible === false) continue;
      try {
        const bin = atob(item.stlBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const geometry = new STLLoader().parse(bytes.buffer);
        geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
          color: xray ? 0x9fb8d8 : 0xff8a4d,
          transparent: true,
          opacity: xray ? 0.25 : 0.82,
          roughness: 0.45,
          metalness: 0.08,
          side: THREE.DoubleSide,
          depthWrite: !xray,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;
        mesh.scale.setScalar(S);
        mesh.userData.cadKind = item.kind;
        mesh.userData.isCadPreview = true;
        h.cadGroup.add(mesh);
        if (xray) {
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geometry, 24),
            new THREE.LineBasicMaterial({ color: 0x2f5f8a, transparent: true, opacity: 0.55 }),
          );
          edges.rotation.x = -Math.PI / 2;
          edges.scale.setScalar(S);
          h.cadGroup.add(edges);
        }
      } catch {
        /* ignore malformed STL previews */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadPreviewsKey, layers?.xray]);

  // ── CAD STL preview overlay ───────────────────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    h.cadGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as any).material as THREE.Material | undefined;
      if (mat) mat.dispose();
    });
    h.cadGroup.clear();
    if (!previewStlBase64) return;
    try {
      const bin = atob(previewStlBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const geometry = new STLLoader().parse(bytes.buffer);
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: 0xff8a4d,
        transparent: true,
        opacity: 0.38,
        roughness: 0.4,
        metalness: 0.1,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.setScalar(S);
      mesh.userData.isCadPreview = true;
      h.cadGroup.add(mesh);
    } catch {
      /* ignore malformed STL previews */
    }
  }, [previewStlBase64]);

  return (
    <div
      className="scene"
      ref={mountRef}
      onDoubleClick={() => onRequestFrame?.()}
      data-scene-components={sceneStats.components}
      data-scene-wires={sceneStats.wires}
      data-scene-glb={sceneStats.glb}
    >
      {hud && <div className="scene-hud mono">{hud}</div>}
      {measureInfo && <div className="scene-hud measure-hud mono" data-testid="measure-readout">{measureInfo}</div>}
    </div>
  );
}
