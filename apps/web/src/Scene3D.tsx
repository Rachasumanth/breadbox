import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Part, ProjectDoc } from './types';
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

interface Props {
  doc: ProjectDoc;
  catalog: Part[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  pendingPin: { componentId: string; pinId: string } | null;
  onPinClick?: (ref: { componentId: string; pinId: string }) => void;
  ghost?: boolean;
  previewStlBase64?: string | null;
  /** Live simulator state; when provided the models animate as working digital twins. */
  simState?: SimSceneState | null;
  simInputs?: Record<string, number>;
  simRunning?: boolean;
}

interface SceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  dynamic: THREE.Group;
  selection: THREE.Group;
  cadGroup: THREE.Group;
  materials: Map<string, THREE.MeshStandardMaterial[]>;
  pinDots: Map<string, THREE.Mesh>;
  anim: AnimRegistry;
}

export function Scene3D({ doc, catalog, selectedId, onSelect, pendingPin, onPinClick, ghost, previewStlBase64, simState, simInputs, simRunning }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPinClickRef = useRef(onPinClick);
  onPinClickRef.current = onPinClick;
  const pendingPinRef = useRef(pendingPin);
  pendingPinRef.current = pendingPin;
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

    // Workbench plane + grid
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshStandardMaterial({ color: 0x0e1720, roughness: 0.95, metalness: 0.0 }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.02;
    plane.visible = false;
    scene.add(plane);

    const grid = new THREE.GridHelper(44, 44, 0xd6d6cf, 0xe6e6e0);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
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
    scene.add(dynamic);
    scene.add(selection);
    scene.add(cadGroup);

    const handles: SceneHandles = {
      scene,
      camera,
      renderer,
      controls,
      dynamic,
      selection,
      cadGroup,
      materials: new Map(),
      pinDots: new Map(),
      anim: createAnimRegistry(),
    };
    handlesRef.current = handles;

    // Click-to-select
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(dynamic.children, true).filter((h) => h.object.visible);
      for (const hit of hits) {
        const o = hit.object;
        if (o.userData.pinId && o.userData.componentId && (pendingPinRef.current || o.parent?.userData.componentId)) {
          if (o.userData.isPinDot) {
            onPinClickRef.current?.({ componentId: o.userData.componentId as string, pinId: o.userData.pinId as string });
            return;
          }
        }
      }
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj && !obj.userData.componentId) obj = obj.parent;
        if (obj?.userData.componentId) {
          onSelectRef.current(obj.userData.componentId as string);
          return;
        }
      }
      onSelectRef.current(null);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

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
      controls.update();
      applySimulationAnimations(handles.anim, simRef.current, performance.now());
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      handlesRef.current = null;
    };
  }, []);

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
    h.anim.clear();

    const partMap = new Map(catalog.map((p) => [p.id, p]));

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
      group.userData.componentId = cid;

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
      return toThree(comp.transform.position[0] + pos[0], comp.transform.position[1] + pos[1], comp.transform.position[2] + pos[2] + 1);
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
          new THREE.SphereGeometry(0.16, 10, 10),
          new THREE.MeshBasicMaterial({ color: pin.role === 'power' ? 0xe02424 : pin.role === 'ground' ? 0x4b4b46 : 0x2563eb }),
        );
        dot.position.copy(pos);
        dot.userData.componentId = cid;
        dot.userData.pinId = pin.id;
        dot.userData.isPinDot = true;
        dot.visible = !!pendingPin; // show all pins while wiring; otherwise only the selected component's pins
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
  }, [doc, catalog, selectedId, pendingPin, ghost]);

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

  return <div className="scene" ref={mountRef} />;
}
