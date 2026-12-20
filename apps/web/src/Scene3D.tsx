import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Part, ProjectDoc, Vec3 } from './types';
import type { Collision } from './design/utils';
import { quatToEulerDeg, eulerDegToQuat } from './design/utils';
import { applySimulationAnimations, createAnimRegistry, registerAnimatedModel, type AnimRegistry, type SimSceneState, type SimSnapshot } from './modelAnim';
import {
  computeCutawayPlane,
  computeExplodedView,
  evaluateAssemblyPlayback,
  generateAssemblySteps,
  type AssemblyState,
  type CadPartEntry,
  type CutawayPlaneDescriptor,
} from './design/explodedView';
import {
  RIG_CAMERA_FRAMING,
  createProceduralRig,
  readRigTypeFromDoc,
  type RigController,
  type SimRigType,
} from './render3d/proceduralRigs';

export type RigViewMode = 'assembled' | 'electronics';
const RIG_TO_SCENE_SCALE = 100; // 1 m in shared rig = 100 Scene3D units (since SCENE_MM_SCALE = 0.1 = 10 mm)

export const SCENE_MM_SCALE = 0.1; // 1 three.js unit = 10 mm
const S = SCENE_MM_SCALE;

export function breadboxToThreeCoords(v: Vec3): Vec3 {
  return [v[0] * S, v[2] * S, -v[1] * S];
}

/** Walks parent chain to determine whether an Object3D is effectively visible. */
export function isEffectivelyVisible(
  obj: { visible: boolean; parent?: { visible: boolean; parent?: unknown } | null } | null | undefined,
): boolean {
  if (!obj) return false;
  let cur: { visible: boolean; parent?: { visible: boolean; parent?: unknown } | null } | null | undefined = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent as typeof cur;
  }
  return true;
}

/** Returns true when a world-space point lies on the clipped side of an active clipping plane. */
export function isPointClippedByPlane(
  point: THREE.Vector3,
  plane: THREE.Plane | null | undefined,
  clipEnabled: boolean,
): boolean {
  return Boolean(clipEnabled && plane && plane.distanceToPoint(point) < 0);
}

/**
 * Computes snapped visual and unexploded document positions during a drag.
 * Subtracts any active explode offset before snapping so snapped grid coords and HUD
 * always reflect the true ProjectDoc position rather than the visual exploded position.
 */
export function computeExplodedDragPosition(opts: {
  origPos: Vec3;
  delta: Vec3;
  offsetMm?: Vec3 | null;
  axis: 'x' | 'y' | 'z' | 'xz';
  snapOn: boolean;
  snapStep?: number;
}): { visualPos: Vec3; docPosMm: Vec3 } {
  const step = opts.snapStep ?? 0.5;
  const off = opts.offsetMm;
  const ox = off ? off[0] * S : 0;
  const oy = off ? off[2] * S : 0;
  const oz = off ? -off[1] * S : 0;

  let ux = opts.origPos[0] - ox;
  let uy = opts.origPos[1] - oy;
  let uz = opts.origPos[2] - oz;

  if (opts.axis === 'x') {
    ux += opts.delta[0];
    if (opts.snapOn) ux = Math.round(ux / step) * step;
  } else if (opts.axis === 'y') {
    uy += opts.delta[1];
    if (opts.snapOn) uy = Math.round(uy / step) * step;
  } else if (opts.axis === 'z') {
    uz += opts.delta[2];
    if (opts.snapOn) uz = Math.round(uz / step) * step;
  } else {
    ux += opts.delta[0];
    uz += opts.delta[2];
    if (opts.snapOn) {
      ux = Math.round(ux / step) * step;
      uz = Math.round(uz / step) * step;
    }
  }

  return {
    visualPos: [ux + ox, uy + oy, uz + oz],
    docPosMm: [ux / S, -uz / S, uy / S],
  };
}

/** Convert a Breadbox mm CutawayPlaneDescriptor to a Three.js world-space Plane. */
export function toThreeCutawayPlane(desc: CutawayPlaneDescriptor | null | undefined): THREE.Plane | null {
  if (!desc || !desc.enabled) return null;
  const [nx, ny, nz] = desc.normal;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || !Number.isFinite(desc.constant)) {
    return null;
  }
  // Mapping p_mm = (x/S, -z/S, y/S) into n_mm · p_mm + c_mm >= 0 gives
  // (n_mm.x, n_mm.z, -n_mm.y) · p_three + (c_mm * S) >= 0.
  return new THREE.Plane(new THREE.Vector3(nx, nz, -ny), desc.constant * S);
}

export interface AssemblyVisualState {
  active: boolean;
  explodeActive: boolean;
  cutawayActive: boolean;
  stepFilterActive: boolean;
  componentOffsetsMm: Record<string, Vec3>;
  componentPositionsMm: Record<string, Vec3>;
  itemVisibility: Record<string, { visible: boolean; opacity: number; active: boolean }>;
  wireVisibility: Record<string, { visible: boolean; opacity: number; active: boolean }>;
  clipPlane: CutawayPlaneDescriptor | null;
  threeClipPlane: THREE.Plane | null;
  boundsMm: { min: Vec3; max: Vec3; center: Vec3; size: Vec3 };
}

/**
 * Pure non-destructive computation of visual component offsets, step visibility,
 * and Three.js cutaway plane for Scene3D. Never mutates `doc`.
 */
export function computeAssemblyVisualOffsets(
  doc: ProjectDoc,
  catalog: Part[],
  assemblyState: AssemblyState | null | undefined,
  options?: { cadParts?: CadPartEntry[]; paddingMm?: number },
): AssemblyVisualState {
  const zeroOffsets: Record<string, Vec3> = {};
  const basePositions: Record<string, Vec3> = {};
  for (const [cid, comp] of Object.entries(doc.components ?? {})) {
    zeroOffsets[cid] = [0, 0, 0];
    const p = comp.transform?.position ?? [0, 0, 0];
    basePositions[cid] = [p[0], p[1], p[2]];
  }

  if (!assemblyState) {
    return {
      active: false,
      explodeActive: false,
      cutawayActive: false,
      stepFilterActive: false,
      componentOffsetsMm: zeroOffsets,
      componentPositionsMm: basePositions,
      itemVisibility: {},
      wireVisibility: {},
      clipPlane: null,
      threeClipPlane: null,
      boundsMm: { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0] },
    };
  }

  const rawExplode = Number.isFinite(assemblyState.explodeFactor)
    ? Math.min(1, Math.max(0, assemblyState.explodeFactor))
    : 0;
  const explodeActive = rawExplode > 1e-6;
  const cutawayActive = Boolean(assemblyState.cutaway?.enabled);
  const stepFilterActive =
    Boolean(assemblyState.playing) ||
    assemblyState.activeStepIndex > 0 ||
    (Number.isFinite(assemblyState.stepProgress) && assemblyState.stepProgress < 1);

  const active = explodeActive || cutawayActive || stepFilterActive;
  const exploded = computeExplodedView(doc, catalog, rawExplode, {
    mode: assemblyState.mode ?? 'layered',
    cadParts: options?.cadParts,
  });

  const componentOffsetsMm: Record<string, Vec3> = { ...zeroOffsets };
  const componentPositionsMm: Record<string, Vec3> = { ...basePositions };
  for (const [cid, comp] of Object.entries(doc.components ?? {})) {
    const item = exploded.items[cid];
    if (explodeActive && item) {
      componentOffsetsMm[cid] = [item.worldOffset[0], item.worldOffset[1], item.worldOffset[2]];
      const p = comp.transform?.position ?? [0, 0, 0];
      componentPositionsMm[cid] = [
        p[0] + item.worldOffset[0],
        p[1] + item.worldOffset[1],
        p[2] + item.worldOffset[2],
      ];
    }
  }

  const itemVisibility: Record<string, { visible: boolean; opacity: number; active: boolean }> = {};
  const wireVisibility: Record<string, { visible: boolean; opacity: number; active: boolean }> = {};
  if (stepFilterActive) {
    const steps = generateAssemblySteps(doc, catalog, options?.cadParts ?? []);
    if (steps.length > 0) {
      const frame = evaluateAssemblyPlayback(steps, assemblyState.activeStepIndex, assemblyState.stepProgress);
      for (const [id, st] of Object.entries(frame.itemVisibility)) {
        itemVisibility[id] = { visible: st.visible, opacity: st.opacity, active: st.active };
      }
      for (const [wid, st] of Object.entries(frame.wireVisibility)) {
        wireVisibility[wid] = { visible: st.visible, opacity: st.opacity, active: st.active };
      }
    }
  }

  const clipPlane = cutawayActive
    ? computeCutawayPlane(assemblyState.cutaway, exploded.bounds, options?.paddingMm ?? 0)
    : null;
  const threeClipPlane = toThreeCutawayPlane(clipPlane);

  return {
    active,
    explodeActive,
    cutawayActive: Boolean(threeClipPlane),
    stepFilterActive,
    componentOffsetsMm,
    componentPositionsMm,
    itemVisibility,
    wireVisibility,
    clipPlane,
    threeClipPlane,
    boundsMm: exploded.bounds,
  };
}

function applyClippingToMaterial(mat: THREE.Material, plane: THREE.Plane | null, enabled: boolean) {
  const m = mat as THREE.Material & {
    clippingPlanes: THREE.Plane[] | null;
    side: THREE.Side;
    needsUpdate: boolean;
  };
  if (enabled && plane) {
    if (m.userData.origSide === undefined) m.userData.origSide = m.side;
    const hadPlanes = Array.isArray(m.clippingPlanes) && m.clippingPlanes.length > 0;
    if (!hadPlanes) {
      m.clippingPlanes = [plane];
      m.side = THREE.DoubleSide;
      m.needsUpdate = true;
    } else if (m.clippingPlanes![0] !== plane) {
      m.clippingPlanes = [plane];
    }
  } else {
    const hadPlanes = Array.isArray(m.clippingPlanes) && m.clippingPlanes.length > 0;
    if (hadPlanes) {
      m.clippingPlanes = [];
      if (m.userData.origSide !== undefined) {
        m.side = m.userData.origSide as THREE.Side;
        delete m.userData.origSide;
      }
      m.needsUpdate = true;
    }
  }
}

function applyClippingToObjectTree(root: THREE.Object3D, plane: THREE.Plane | null, enabled: boolean) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(obj as THREE.Line).isLine) return;
    const matOrList = mesh.material;
    if (!matOrList) return;
    const mats = Array.isArray(matOrList) ? matOrList : [matOrList];
    for (const mat of mats) {
      if (mat) applyClippingToMaterial(mat, plane, enabled);
    }
  });
}

function buildCutawayHelper(
  desc: CutawayPlaneDescriptor,
  boundsMm: { min: Vec3; max: Vec3; center: Vec3; size: Vec3 },
): THREE.Group {
  const group = new THREE.Group();
  const padMm = 18;
  const sx = Math.max(40, boundsMm.size[0] + padMm * 2) * S;
  const sy = Math.max(40, boundsMm.size[1] + padMm * 2) * S;
  const sz = Math.max(30, boundsMm.size[2] + padMm * 2) * S;
  const center = toThree(boundsMm.center[0], boundsMm.center[1], boundsMm.center[2]);

  let w = sx;
  let h = sz;
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      color: 0xff5500,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
    new THREE.LineBasicMaterial({ color: 0xff5500, transparent: true, opacity: 0.65, depthWrite: false }),
  );
  if (desc.axis === 'x') {
    w = sy;
    h = sz;
    quad.rotation.y = Math.PI / 2;
    outline.rotation.y = Math.PI / 2;
    group.position.set(desc.cutCoordMm * S, center.y, center.z);
  } else if (desc.axis === 'y') {
    w = sx;
    h = sz;
    group.position.set(center.x, center.y, -desc.cutCoordMm * S);
  } else {
    w = sx;
    h = sy;
    quad.rotation.x = -Math.PI / 2;
    outline.rotation.x = -Math.PI / 2;
    group.position.set(center.x, desc.cutCoordMm * S, center.z);
  }
  quad.scale.set(w, h, 1);
  outline.scale.set(w, h, 1);
  group.add(quad, outline);
  return group;
}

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

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
  'lightMap',
  'displacementMap',
  'envMap',
  'specularMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
] as const;

/** Recursively dispose geometries, materials, and owned (or all) textures under an Object3D. */
function disposeObject3D(root: THREE.Object3D, opts?: { disposeAllTextures?: boolean }) {
  const disposeAllTextures = !!opts?.disposeAllTextures;
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTex = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const anyObj = obj as THREE.Mesh & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    const geo = anyObj.geometry;
    if (geo && !disposedGeos.has(geo)) {
      disposedGeos.add(geo);
      geo.dispose();
    }
    const matOrList = anyObj.material;
    if (!matOrList) return;
    const mats = Array.isArray(matOrList) ? matOrList : [matOrList];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      const rec = mat as unknown as Record<string, unknown>;
      for (const slot of TEXTURE_SLOTS) {
        const tex = rec[slot];
        if (tex && tex instanceof THREE.Texture && !disposedTex.has(tex)) {
          if (disposeAllTextures || tex.userData?.ownedByScene === true) {
            disposedTex.add(tex);
            tex.dispose();
            if (disposeAllTextures) {
              const data = (tex.source as { data?: { close?: () => void } } | undefined)?.data;
              if (data && typeof data.close === 'function') {
                try {
                  data.close();
                } catch {
                  /* ignore already-closed ImageBitmap */
                }
              }
            }
          }
        }
      }
      mat.dispose();
    }
  });
}

function disposeAnimRegistry(anim: AnimRegistry) {
  for (const entry of anim.values()) {
    if (entry.screen?.texture) {
      entry.screen.texture.dispose();
    }
  }
  anim.clear();
}

const gltfLoader = new GLTFLoader();
const modelCache = new Map<string, Promise<THREE.Group>>();
let activeSceneMounts = 0;
let modelCacheGeneration = 0;

function releaseModelCache() {
  activeSceneMounts = Math.max(0, activeSceneMounts - 1);
  if (activeSceneMounts > 0) return;
  modelCacheGeneration += 1;
  const entries = [...modelCache.values()];
  modelCache.clear();
  for (const pending of entries) {
    pending
      .then((group) => {
        disposeObject3D(group, { disposeAllTextures: true });
      })
      .catch(() => {
        /* failed loads are not retained */
      });
  }
}

/** Load a part GLB once and reuse it for every instance on the workbench. */
function loadPartModel(url: string): Promise<THREE.Group> {
  let pending = modelCache.get(url);
  if (!pending) {
    const gen = modelCacheGeneration;
    pending = new Promise<THREE.Group>((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => {
          if (gen !== modelCacheGeneration) {
            disposeObject3D(gltf.scene, { disposeAllTextures: true });
            reject(new Error('Scene unmounted before GLB finished loading'));
            return;
          }
          resolve(gltf.scene);
        },
        undefined,
        (err) => reject(err),
      );
    });
    pending.catch(() => {
      if (modelCache.get(url) === pending) modelCache.delete(url);
    });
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
  disposeObject3D(h.selection);
  h.selection.clear();
  if (h.activeRig) {
    const parts = h.activeRig.subPartObjects.get(componentId);
    if (parts && parts.length > 0) {
      const box = new THREE.Box3();
      for (const o of parts) box.expandByObject(o);
      if (!box.isEmpty()) {
        h.selection.add(new THREE.Box3Helper(box, 0xff5500));
        return;
      }
    }
    const whole = new THREE.Box3().setFromObject(h.rigGroup);
    if (!whole.isEmpty()) h.selection.add(new THREE.Box3Helper(whole, 0xff5500));
    return;
  }
  const target = h.dynamic.children.find((o) => o.userData.componentId === componentId);
  if (target) h.selection.add(new THREE.BoxHelper(target, 0xff5500));
}

function findRigPartGroup(rig: RigController | null, componentId: string, hit?: THREE.Object3D | null): THREE.Object3D | null {
  if (!rig) return null;
  const list = rig.subPartObjects.get(componentId) ?? [];
  for (const obj of list) {
    if (obj.name === `part-${componentId}`) return obj;
    let found: THREE.Object3D | null = null;
    obj.traverse((child) => {
      if (!found && child.name === `part-${componentId}`) found = child;
    });
    if (found) return found;
  }
  if (hit) {
    let cur: THREE.Object3D | null = hit;
    while (cur) {
      if (cur.name === `part-${componentId}` && cur.userData?.componentId === componentId) return cur;
      cur = cur.parent;
    }
  }
  return list.find((o) => o.userData?.componentId === componentId) ?? null;
}

function toThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x * S, z * S, -y * S);
}

function makeLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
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
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.ownedByScene = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(6.2, 1.55, 1);
  return sprite;
}

function makeMeasureSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 820;
  canvas.height = 108;
  const ctx = canvas.getContext('2d');
  if (ctx) {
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
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.ownedByScene = true;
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
  const ctx = canvas.getContext('2d');
  if (ctx) {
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
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.ownedByScene = true;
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
  onTransform?: (id: string, patch: { position?: Vec3; rotation?: [number, number, number, number]; config?: Record<string, unknown> }) => void;
  onRequestFrame?: () => void;
  remoteEditors?: Array<{ id: string; name: string; color: string; selection?: string | null }>;
  /** Optional non-destructive assembly state (exploded view, cutaway plane, step playback). */
  assemblyState?: AssemblyState | null;
  /** Design view mode for premade rig projects ('assembled' matches Simulate; 'electronics' shows flat parts & wires). */
  rigViewMode?: RigViewMode;
}

interface SceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  dynamic: THREE.Group;
  rigGroup: THREE.Group;
  rigFloor: THREE.Mesh;
  rigShadowFloor: THREE.Mesh;
  minorGrid: THREE.GridHelper;
  grid: THREE.GridHelper;
  wiresGroup: THREE.Group;
  selection: THREE.Group;
  cadGroup: THREE.Group;
  cutawayGroup: THREE.Group;
  gizmoGroup: THREE.Group;
  remoteGroup: THREE.Group;
  materials: Map<string, THREE.MeshStandardMaterial[]>;
  pinDots: Map<string, THREE.Mesh>;
  compGroups: Map<string, THREE.Group>;
  anim: AnimRegistry;
  activeClipPlane: THREE.Plane;
  clipEnabled: boolean;
  componentOffsetsMm: Record<string, Vec3>;
  activeRig: RigController | null;
  activeRigType: SimRigType | null;
  activeRigDocId: string | null;
  rigCompSig: string | null;
  rigFramedKey: string | null;
  camAnim: { fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number; duration: number } | null;
}

function rebuildSceneWires(
  h: SceneHandles,
  doc: ProjectDoc,
  partMap: Map<string, Part>,
  ghost: boolean | undefined,
  offsetsMm: Record<string, Vec3> | null,
  wireVisibility: Record<string, { visible: boolean; opacity: number; active: boolean }> | null,
): number {
  disposeObject3D(h.wiresGroup);
  h.wiresGroup.clear();

  const pinWorldOffset = (componentId: string, pinId: string): THREE.Vector3 | null => {
    const comp = doc.components[componentId];
    if (!comp) return null;
    const part = partMap.get(comp.partId);
    const pin = part?.electrical.pins.find((p) => p.id === pinId);
    if (!pin) return null;
    const pos = pin.position;
    const local = new THREE.Vector3(pos[0] * S, (pos[2] + 1) * S, -pos[1] * S);
    const q = new THREE.Quaternion(comp.transform.rotation[0], comp.transform.rotation[1], comp.transform.rotation[2], comp.transform.rotation[3]);
    local.applyQuaternion(q);
    const out = local.add(toThree(comp.transform.position[0], comp.transform.position[1], comp.transform.position[2]));
    const off = offsetsMm?.[componentId];
    if (off) {
      out.x += off[0] * S;
      out.y += off[2] * S;
      out.z -= off[1] * S;
    }
    return out;
  };

  let renderedWires = 0;
  for (const wire of Object.values(doc.wires)) {
    const wVis = wireVisibility?.[wire.id];
    if (wVis && !wVis.visible) continue;
    const p1 = pinWorldOffset(wire.from.componentId, wire.from.pinId);
    const p2 = pinWorldOffset(wire.to.componentId, wire.to.pinId);
    if (!p1 || !p2) continue;
    const colorHex = wire.color ? parseInt(wire.color.replace('#', ''), 16) : netColor(doc, wire.netId);
    const col = ghost ? 0xff8a4d : Number.isFinite(colorHex) ? colorHex : netColor(doc, wire.netId);
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    mid.y += 0.9 + p1.distanceTo(p2) * 0.12;
    const ctrlA = p1.clone().add(new THREE.Vector3(0, 0.35, 0));
    const ctrlB = p2.clone().add(new THREE.Vector3(0, 0.35, 0));
    const curve = new THREE.CatmullRomCurve3([p1, ctrlA, mid, ctrlB, p2], false, 'centripetal', 0.5);
    const baseOpacity = ghost ? 0.85 : 1;
    const opacity = wVis ? baseOpacity * wVis.opacity : baseOpacity;
    const transparent = Boolean(ghost) || opacity < 0.999;
    const tubeMat = new THREE.MeshBasicMaterial({ color: col, transparent, opacity });
    if (h.clipEnabled) applyClippingToMaterial(tubeMat, h.activeClipPlane, true);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.055, 6, false), tubeMat);
    tube.userData.componentId = wire.from.componentId;
    tube.userData.wireId = wire.id;
    renderedWires++;
    h.wiresGroup.add(tube);
    for (const p of [p1, p2]) {
      const bootMat = new THREE.MeshBasicMaterial({ color: col, transparent, opacity });
      if (h.clipEnabled) applyClippingToMaterial(bootMat, h.activeClipPlane, true);
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.22, 8), bootMat);
      boot.position.copy(p);
      boot.userData.componentId = wire.from.componentId;
      boot.userData.wireId = wire.id;
      h.wiresGroup.add(boot);
    }
  }
  return renderedWires;
}

function applyAssemblyToHandles(
  h: SceneHandles,
  doc: ProjectDoc,
  catalog: Part[],
  assemblyState: AssemblyState | null | undefined,
  selectedId: string | null,
  ghost: boolean | undefined,
  lastWireKeyRef: { current: string },
) {
  const visual = computeAssemblyVisualOffsets(doc, catalog, assemblyState);
  h.componentOffsetsMm = visual.explodeActive ? visual.componentOffsetsMm : {};

  // 1. Apply non-destructive visual offsets + step visibility to component groups
  for (const [cid, group] of h.compGroups.entries()) {
    const base = (group.userData.basePosition as THREE.Vector3 | undefined) ?? (() => {
      const comp = doc.components[cid];
      return comp ? toThree(comp.transform.position[0], comp.transform.position[1], comp.transform.position[2]) : group.position.clone();
    })();
    const off = visual.explodeActive ? visual.componentOffsetsMm[cid] : undefined;
    if (off) {
      group.position.set(base.x + off[0] * S, base.y + off[2] * S, base.z - off[1] * S);
    } else {
      group.position.copy(base);
    }

    const vis = visual.stepFilterActive ? visual.itemVisibility[cid] : undefined;
    group.visible = vis ? vis.visible : true;
  }

  // 2. Keep clickable pin dots aligned with exploded component groups and restore base visibility
  for (const dot of h.pinDots.values()) {
    const base = dot.userData.basePosition as THREE.Vector3 | undefined;
    if (base) {
      const cid = dot.userData.componentId as string | undefined;
      const off = visual.explodeActive && cid ? visual.componentOffsetsMm[cid] : undefined;
      if (off) {
        dot.position.set(base.x + off[0] * S, base.y + off[2] * S, base.z - off[1] * S);
      } else {
        dot.position.copy(base);
      }
    }
    const cid = dot.userData.componentId as string | undefined;
    const baseVisible = (dot.userData.baseVisible as boolean | undefined) ?? false;
    if (visual.stepFilterActive && cid) {
      const compVis = visual.itemVisibility[cid];
      dot.visible = (compVis ? compVis.visible : true) && baseVisible;
    } else {
      dot.visible = baseVisible;
    }
  }

  // 3. Apply or cleanly remove Three.js local clipping plane
  const enableClip = visual.cutawayActive && visual.threeClipPlane !== null;
  if (enableClip && visual.threeClipPlane) {
    h.activeClipPlane.copy(visual.threeClipPlane);
    h.clipEnabled = true;
    h.renderer.localClippingEnabled = true;
    applyClippingToObjectTree(h.dynamic, h.activeClipPlane, true);
    applyClippingToObjectTree(h.wiresGroup, h.activeClipPlane, true);
    applyClippingToObjectTree(h.cadGroup, h.activeClipPlane, true);
    disposeObject3D(h.cutawayGroup);
    h.cutawayGroup.clear();
    if (visual.clipPlane) {
      h.cutawayGroup.add(buildCutawayHelper(visual.clipPlane, visual.boundsMm));
    }
  } else {
    h.clipEnabled = false;
    h.renderer.localClippingEnabled = false;
    applyClippingToObjectTree(h.dynamic, null, false);
    applyClippingToObjectTree(h.wiresGroup, null, false);
    applyClippingToObjectTree(h.cadGroup, null, false);
    if (h.cutawayGroup.children.length > 0) {
      disposeObject3D(h.cutawayGroup);
      h.cutawayGroup.clear();
    }
  }

  // 3b. Hide pin-label sprites on the clipped side of the cutaway plane (and restore when off)
  for (const group of h.compGroups.values()) {
    if (enableClip && h.clipEnabled) {
      group.updateMatrixWorld(true);
    }
    group.traverse((obj) => {
      if (!obj.userData?.pinLabel) return;
      if (enableClip && h.clipEnabled) {
        const worldPos = new THREE.Vector3();
        obj.getWorldPosition(worldPos);
        obj.visible = !isPointClippedByPlane(worldPos, h.activeClipPlane, true);
      } else {
        obj.visible = true;
      }
    });
  }

  // 4. Rebuild wires only when explode offsets or step wire visibility changed
  const wireKey = visual.explodeActive || visual.stepFilterActive
    ? `${doc.meta?.rev ?? 0}|${ghost ? 1 : 0}|${Object.keys(doc.wires).length}|${Object.entries(visual.componentOffsetsMm)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}:${v[0].toFixed(2)},${v[1].toFixed(2)},${v[2].toFixed(2)}`)
        .join(';')}|${Object.entries(visual.wireVisibility)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}:${v.visible ? 1 : 0}:${v.opacity.toFixed(2)}`)
        .join(';')}`
    : `${doc.meta?.rev ?? 0}|${ghost ? 1 : 0}|${Object.keys(doc.wires).length}|rest`;

  if (wireKey !== lastWireKeyRef.current) {
    const partMap = new Map(catalog.map((p) => [p.id, p]));
    rebuildSceneWires(
      h,
      doc,
      partMap,
      ghost,
      visual.explodeActive ? visual.componentOffsetsMm : null,
      visual.stepFilterActive ? visual.wireVisibility : null,
    );
    lastWireKeyRef.current = wireKey;
  }

  // 5. Refresh selection box & active gizmo position so they track exploded offset
  if (selectedId) {
    const target = h.compGroups.get(selectedId);
    if (target && target.visible) {
      refreshSelectionBox(h, selectedId);
      const gizmoBase = h.gizmoGroup.userData.baseGroupPos as THREE.Vector3 | undefined;
      if (h.gizmoGroup.children.length > 0 && gizmoBase) {
        h.gizmoGroup.position.copy(target.position).sub(gizmoBase);
      }
    } else {
      disposeObject3D(h.selection);
      h.selection.clear();
    }
  }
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
  assemblyState = null,
  rigViewMode = 'assembled',
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const assemblyStateRef = useRef<AssemblyState | null>(assemblyState ?? null);
  assemblyStateRef.current = assemblyState ?? null;
  const catalogRef = useRef<Part[]>(catalog);
  catalogRef.current = catalog;
  const lastWireKeyRef = useRef<string>('');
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
  const ghostRef = useRef(ghost);
  ghostRef.current = ghost;
  const [hud, setHud] = useState<string | null>(null);
  const [measureInfo, setMeasureInfo] = useState<string | null>(null);
  const [sceneStats, setSceneStats] = useState({ wires: 0, components: 0, glb: 0 });
  const [contextLost, setContextLost] = useState(false);
  const [contextRestoreNonce, setContextRestoreNonce] = useState(0);
  const [webglError, setWebglError] = useState<string | null>(null);
  const hudTimer = useRef<number | null>(null);
  const showHud = (text: string, persist = false) => {
    setHud(text);
    if (hudTimer.current) window.clearTimeout(hudTimer.current);
    if (!persist) hudTimer.current = window.setTimeout(() => setHud(null), 900);
  };
  useEffect(() => {
    return () => {
      if (hudTimer.current) {
        window.clearTimeout(hudTimer.current);
        hudTimer.current = null;
      }
    };
  }, []);
  const simRef = useRef<SimSnapshot>({ state: null, inputs: {}, running: false });
  simRef.current = { state: simState ?? null, inputs: simInputs ?? {}, running: !!simRunning };

  // ── Init once ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    activeSceneMounts += 1;
    let disposed = false;
    let isContextLost = false;

    let renderer: THREE.WebGLRenderer;
    try {
      // preserveDrawingBuffer keeps the framebuffer readable so agent screenshot
      // capture (canvas.toDataURL / drawImage) never reads a cleared buffer.
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      setWebglError(null);
    } catch (e) {
      setWebglError((e as Error).message || 'WebGL is unavailable in this browser.');
      releaseModelCache();
      return;
    }

    const scene = new THREE.Scene();
    // Transparent canvas so the Tactile Hardware dot-grid shows through the 3D viewport.
    scene.background = null;
    scene.fog = null;

    const camera = new THREE.PerspectiveCamera(42, Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight), 0.1, 400);
    camera.position.set(0, 34, 36);
    camera.lookAt(0, 0, 0);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(Math.max(1, mount.clientWidth), Math.max(1, mount.clientHeight));
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
    dir.position.set(22, 42, 20);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 140;
    dir.shadow.camera.left = -40;
    dir.shadow.camera.right = 40;
    dir.shadow.camera.top = 40;
    dir.shadow.camera.bottom = -40;
    dir.shadow.bias = -0.0005;
    scene.add(dir);
    const rim = new THREE.DirectionalLight(0xffe2cc, 0.35);
    rim.position.set(-18, 12, -16);
    scene.add(rim);

    const dynamic = new THREE.Group();
    const rigGroup = new THREE.Group();
    rigGroup.visible = false;
    const wiresGroup = new THREE.Group();
    const selection = new THREE.Group();
    const cadGroup = new THREE.Group();
    const cutawayGroup = new THREE.Group();
    const gizmoGroup = new THREE.Group();
    const measureGroup = new THREE.Group();
    const remoteGroup = new THREE.Group();
    scene.add(dynamic);
    scene.add(rigGroup);
    scene.add(wiresGroup);
    scene.add(selection);
    scene.add(cadGroup);
    scene.add(cutawayGroup);
    scene.add(gizmoGroup);
    scene.add(measureGroup);
    scene.add(remoteGroup);

    // Subtle grounded studio floor shown ONLY for unified assembled rigs so
    // Design Mode feels like Unity Edit Mode matching Simulate Mode's floor.
    const rigFloor = new THREE.Mesh(
      new THREE.CircleGeometry(180, 64),
      new THREE.MeshStandardMaterial({ color: 0xecece6, roughness: 0.94, metalness: 0.0, transparent: true, opacity: 0.85 }),
    );
    rigFloor.rotation.x = -Math.PI / 2;
    rigFloor.position.y = -0.06;
    rigFloor.receiveShadow = true;
    rigFloor.visible = false;
    scene.add(rigFloor);

    const rigShadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.ShadowMaterial({ opacity: 0.16 }),
    );
    rigShadowFloor.rotation.x = -Math.PI / 2;
    rigShadowFloor.position.y = -0.02;
    rigShadowFloor.receiveShadow = true;
    rigShadowFloor.visible = false;
    scene.add(rigShadowFloor);

    const handles: SceneHandles = {
      scene,
      camera,
      renderer,
      controls,
      dynamic,
      rigGroup,
      rigFloor,
      rigShadowFloor,
      minorGrid,
      grid,
      wiresGroup,
      selection,
      cadGroup,
      cutawayGroup,
      gizmoGroup,
      remoteGroup,
      materials: new Map(),
      pinDots: new Map(),
      compGroups: new Map(),
      anim: createAnimRegistry(),
      activeClipPlane: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
      clipEnabled: false,
      componentOffsetsMm: {},
      activeRig: null,
      activeRigType: null,
      activeRigDocId: null,
      rigCompSig: null,
      rigFramedKey: null,
      camAnim: null,
    };
    handlesRef.current = handles;
    (window as any).__designRenderer = {
      captureCanvas: (angle?: 'current' | 'iso' | 'top' | 'front' | 'side') => {
        const prevPos = camera.position.clone();
        const prevTarget = controls.target.clone();
        const box = new THREE.Box3();
        if (handles.activeRig && rigGroup.visible) box.expandByObject(rigGroup);
        else {
          if (dynamic.children.length > 0) box.expandByObject(dynamic);
          if (cadGroup.children.length > 0) box.expandByObject(cadGroup);
        }
        const center = box.isEmpty() ? new THREE.Vector3(0, 0.05, 0) : box.getCenter(new THREE.Vector3());
        const size = box.isEmpty() ? new THREE.Vector3(0.4, 0.2, 0.4) : box.getSize(new THREE.Vector3());
        const dist = Math.max(0.45, size.length() * 1.35);
        if (angle && angle !== 'current') {
          if (angle === 'top') camera.position.set(center.x, center.y + dist * 1.15, center.z + 0.001);
          else if (angle === 'front') camera.position.set(center.x, center.y + dist * 0.2, center.z + dist);
          else if (angle === 'side') camera.position.set(center.x + dist, center.y + dist * 0.2, center.z);
          else camera.position.set(center.x + dist * 0.72, center.y + dist * 0.62, center.z + dist * 0.72);
          controls.target.copy(center);
          camera.lookAt(center);
        }
        try {
          if (!disposed && !isContextLost) renderer.render(scene, camera);
        } catch {
          /* ignore */
        } finally {
          if (angle && angle !== 'current') {
            camera.position.copy(prevPos);
            controls.target.copy(prevTarget);
            camera.lookAt(prevTarget);
          }
        }
        return renderer.domElement;
      },
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const updatePointer = (e: PointerEvent): boolean => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return true;
    };
    let downX = 0;
    let downY = 0;
    const dragRef = {
      current: null as null | {
        id: string;
        mode: 'move' | 'rotate';
        axis: 'x' | 'y' | 'z' | 'xz';
        startX: number;
        startY: number;
        startWorld: THREE.Vector3;
        dragPlane: THREE.Plane;
        origPos: THREE.Vector3;
        origEuler: { rx: number; ry: number; rz: number };
        origGizmoPos: THREE.Vector3;
        moved: boolean;
        rigPart?: THREE.Object3D | null;
        origRigPartPos?: THREE.Vector3;
        origRigPartQuat?: THREE.Quaternion;
      },
    };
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
      disposeObject3D(measureGroup);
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
      const targets = handles.activeRig && rigGroup.visible ? [rigGroup] : [...dynamic.children, ...cadGroup.children];
      const hits = raycaster
        .intersectObjects(targets, true)
        .filter((h) => isEffectivelyVisible(h.object) && !(h.object as any).isSprite && !h.object.userData?.isPinDot);
      if (hits.length > 0) return hits[0].point.clone();
      const planeObj = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pt = new THREE.Vector3();
      return raycaster.ray.intersectPlane(planeObj, pt) ? pt : null;
    };

    const makeAxisDragPlane = (axis: 'x' | 'y' | 'z' | 'xz', origin: THREE.Vector3): THREE.Plane => {
      if (axis === 'xz') return new THREE.Plane(new THREE.Vector3(0, 1, 0), -origin.y);
      const axisVec = axis === 'x' ? new THREE.Vector3(1, 0, 0) : axis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);
      // Plane containing axisVec and facing as close to the camera as possible.
      let normal = camDir.clone().sub(axisVec.clone().multiplyScalar(camDir.dot(axisVec)));
      if (normal.lengthSq() < 1e-4) normal = new THREE.Vector3(0, 0, 1);
      normal.normalize();
      return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
      if (!updatePointer(e)) return;
      const tool = activeToolRef.current;
      if (readOnlyRef.current || ghostRef.current) return;
      if (tool !== 'select' && tool !== 'move' && tool !== 'rotate') return;

      // 1. Check active Move/Rotate gizmo handles first so axis dragging always wins.
      const selId = selectedIdRef.current;
      if ((tool === 'move' || tool === 'rotate') && selId && handles.gizmoGroup.children.length > 0) {
        const gHits = raycaster.intersectObjects(handles.gizmoGroup.children, true).filter((h) => h.object.userData?.gizmoAxis);
        if (gHits.length > 0) {
          if (handles.activeRig && rigGroup.visible) {
            const rigPart = findRigPartGroup(handles.activeRig, selId);
            if (!rigPart) return;
            const axis = gHits[0].object.userData.gizmoAxis as 'x' | 'y' | 'z' | 'xz';
            const partWorld = rigPart.getWorldPosition(new THREE.Vector3());
            const dragPlane = makeAxisDragPlane(axis, partWorld);
            const startWorld = new THREE.Vector3();
            if (!raycaster.ray.intersectPlane(dragPlane, startWorld)) startWorld.copy(partWorld);
            dragRef.current = {
              id: selId,
              mode: tool === 'rotate' ? 'rotate' : 'move',
              axis,
              startX: e.clientX,
              startY: e.clientY,
              startWorld,
              dragPlane,
              origPos: rigGroup.position.clone(),
              origEuler: quatToEulerDeg([rigGroup.quaternion.x, rigGroup.quaternion.y, rigGroup.quaternion.z, rigGroup.quaternion.w]),
              origGizmoPos: handles.gizmoGroup.position.clone(),
              moved: false,
              rigPart,
              origRigPartPos: rigPart.position.clone(),
              origRigPartQuat: rigPart.quaternion.clone(),
            };
            controls.enabled = false;
            e.stopImmediatePropagation();
            e.preventDefault();
            return;
          }
          const group = handles.compGroups.get(selId);
          const comp = docRef.current.components[selId];
          if (group && comp && !comp.locked) {
            const axis = gHits[0].object.userData.gizmoAxis as 'x' | 'y' | 'z' | 'xz';
            const dragPlane = makeAxisDragPlane(axis, group.position);
            const startWorld = new THREE.Vector3();
            if (!raycaster.ray.intersectPlane(dragPlane, startWorld)) startWorld.copy(group.position);
            dragRef.current = {
              id: selId,
              mode: tool === 'rotate' ? 'rotate' : 'move',
              axis,
              startX: e.clientX,
              startY: e.clientY,
              startWorld,
              dragPlane,
              origPos: group.position.clone(),
              origEuler: quatToEulerDeg([group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w]),
              origGizmoPos: handles.gizmoGroup.position.clone(),
              moved: false,
            };
            controls.enabled = false;
            e.stopImmediatePropagation();
            e.preventDefault();
            return;
          }
        }
      }

      // 2. Otherwise hit-test placed components (or unified rig sub-parts).
      if (handles.activeRig && rigGroup.visible) {
        const rHits = raycaster
          .intersectObjects([rigGroup], true)
          .filter((h) => isEffectivelyVisible(h.object) && !(h.object as any).isSprite);
        for (const hit of rHits) {
          let cur: THREE.Object3D | null = hit.object;
          let cid: string | undefined;
          while (cur && cur !== rigGroup) {
            if (typeof cur.userData?.componentId === 'string') {
              cid = cur.userData.componentId;
              break;
            }
            cur = cur.parent;
          }
          if (!cid || !docRef.current.components[cid]) continue;
          const rigPart = findRigPartGroup(handles.activeRig, cid, hit.object);
          if (!rigPart) continue;
          const partWorld = rigPart.getWorldPosition(new THREE.Vector3());
          const dragPlane = makeAxisDragPlane('xz', partWorld);
          const startWorld = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(dragPlane, startWorld)) startWorld.copy(partWorld);
          dragRef.current = {
            id: cid,
            mode: tool === 'rotate' ? 'rotate' : 'move',
            axis: tool === 'rotate' ? 'y' : 'xz',
            startX: e.clientX,
            startY: e.clientY,
            startWorld,
            dragPlane,
            origPos: rigGroup.position.clone(),
            origEuler: quatToEulerDeg([rigGroup.quaternion.x, rigGroup.quaternion.y, rigGroup.quaternion.z, rigGroup.quaternion.w]),
            origGizmoPos: handles.gizmoGroup.position.clone(),
            moved: false,
            rigPart,
            origRigPartPos: rigPart.position.clone(),
            origRigPartQuat: rigPart.quaternion.clone(),
          };
          controls.enabled = false;
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
      } else {
        const hits = raycaster
          .intersectObjects(dynamic.children, true)
          .filter((h) => isEffectivelyVisible(h.object) && !(h.object as any).isSprite && !h.object.userData?.isPinDot && !h.object.userData?.wireId);
        for (const hit of hits) {
          const group = findComponentGroup(hit.object);
          if (!group) continue;
          const id = group.userData.componentId as string;
          const comp = docRef.current.components[id];
          if (!comp) continue;
          const dragPlane = makeAxisDragPlane('xz', group.position);
          const startWorld = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(dragPlane, startWorld)) startWorld.copy(group.position);
          dragRef.current = {
            id,
            mode: tool === 'rotate' ? 'rotate' : 'move',
            axis: tool === 'rotate' ? 'y' : 'xz',
            startX: e.clientX,
            startY: e.clientY,
            startWorld,
            dragPlane,
            origPos: group.position.clone(),
            origEuler: quatToEulerDeg([group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w]),
            origGizmoPos: handles.gizmoGroup.position.clone(),
            moved: false,
          };
          controls.enabled = false;
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (handles.activeRig && rigGroup.visible) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3 && !d.moved) return;
        if (!updatePointer(e)) return;
        const rigPart = d.rigPart;
        if (!rigPart || !d.origRigPartPos || !d.origRigPartQuat) return;
        if (d.mode === 'move') {
          const pt = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(d.dragPlane, pt)) return;
          const deltaWorld = pt.clone().sub(d.startWorld);
          const parent = rigPart.parent ?? rigGroup;
          const invQuat = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          const parentScale = parent.getWorldScale(new THREE.Vector3());
          const localDelta = deltaWorld.applyQuaternion(invQuat);
          localDelta.set(localDelta.x / parentScale.x, localDelta.y / parentScale.y, localDelta.z / parentScale.z);
          if (snapOnRef.current) {
            localDelta.set(
              Math.round(localDelta.x / 0.005) * 0.005,
              Math.round(localDelta.y / 0.005) * 0.005,
              Math.round(localDelta.z / 0.005) * 0.005,
            );
          }
          rigPart.position.copy(d.origRigPartPos).add(localDelta);
          handles.gizmoGroup.position.copy(d.origGizmoPos).add(deltaWorld);
          refreshSelectionBox(handles, d.id);
          d.moved = true;
          const dxMm = localDelta.x * 1000;
          const dyMm = -localDelta.z * 1000;
          const dzMm = localDelta.y * 1000;
          showHud(`[${d.id}] ΔX: ${dxMm.toFixed(1)} mm · ΔY: ${dyMm.toFixed(1)} mm · ΔZ: ${dzMm.toFixed(1)} mm`, true);
        } else {
          const dx = e.clientX - d.startX;
          const dy = e.clientY - d.startY;
          let deltaDeg = (d.axis === 'y' ? dx : dx - dy) * 0.65;
          if (snapOnRef.current) deltaDeg = Math.round(deltaDeg / 15) * 15;
          const axisVec = d.axis === 'x' ? new THREE.Vector3(1, 0, 0) : d.axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
          const q = new THREE.Quaternion().setFromAxisAngle(axisVec, THREE.MathUtils.degToRad(deltaDeg));
          rigPart.quaternion.copy(d.origRigPartQuat).premultiply(q);
          refreshSelectionBox(handles, d.id);
          d.moved = true;
          showHud(`[${d.id} Rot ${d.axis.toUpperCase()}] ${Math.round(deltaDeg)}°`, true);
        }
        return;
      }
      const comp = docRef.current.components[d.id];
      if (!comp || comp.locked) return;
      const group = handles.compGroups.get(d.id);
      if (!group) return;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3 && !d.moved) return;
      if (!updatePointer(e)) return;
      if (d.mode === 'move') {
        const pt = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(d.dragPlane, pt)) return;
        const { visualPos, docPosMm } = computeExplodedDragPosition({
          origPos: [d.origPos.x, d.origPos.y, d.origPos.z],
          delta: [pt.x - d.startWorld.x, pt.y - d.startWorld.y, pt.z - d.startWorld.z],
          offsetMm: handles.componentOffsetsMm[d.id],
          axis: d.axis,
          snapOn: snapOnRef.current,
        });
        const [nx, ny, nz] = visualPos;
        group.position.set(nx, ny, nz);
        handles.gizmoGroup.position.set(
          d.origGizmoPos.x + (nx - d.origPos.x),
          d.origGizmoPos.y + (ny - d.origPos.y),
          d.origGizmoPos.z + (nz - d.origPos.z),
        );
        refreshSelectionBox(handles, d.id);
        d.moved = true;
        const axisLabel = d.axis === 'xz' ? 'XZ' : d.axis === 'y' ? 'Z-Height' : d.axis === 'x' ? 'X' : 'Y';
        showHud(`[${axisLabel}] X: ${docPosMm[0].toFixed(1)} mm · Y: ${docPosMm[1].toFixed(1)} mm · Z: ${docPosMm[2].toFixed(1)} mm`, true);
      } else {
        const dx = e.clientX - d.startX;
        const dy = e.clientY - d.startY;
        const deltaDeg = (d.axis === 'y' ? dx : dx - dy) * 0.65;
        let rx = d.origEuler.rx;
        let ry = d.origEuler.ry;
        let rz = d.origEuler.rz;
        if (d.axis === 'x') rx = d.origEuler.rx + deltaDeg;
        else if (d.axis === 'z') rz = d.origEuler.rz + deltaDeg;
        else ry = d.origEuler.ry + deltaDeg;
        if (snapOnRef.current) {
          if (d.axis === 'x') rx = Math.round(rx / 15) * 15;
          else if (d.axis === 'z') rz = Math.round(rz / 15) * 15;
          else ry = Math.round(ry / 15) * 15;
        }
        const q = eulerDegToQuat(rx, ry, rz);
        group.quaternion.set(q[0], q[1], q[2], q[3]);
        refreshSelectionBox(handles, d.id);
        d.moved = true;
        const activeDeg = d.axis === 'x' ? rx : d.axis === 'z' ? rz : ry;
        const normDeg = Math.round(((activeDeg % 360) + 360) % 360);
        showHud(`[Rot ${d.axis.toUpperCase()}] ${normDeg}°`, true);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (d) {
        dragRef.current = null;
        controls.enabled = true;
        if (handles.activeRig && rigGroup.visible) {
          if (d.moved && d.rigPart && d.origRigPartPos && d.origRigPartQuat && onTransformRef.current) {
            const part = d.rigPart;
            const deltaLocal = part.position.clone().sub(d.origRigPartPos);
            const comp = docRef.current.components[d.id];
            if (comp) {
              const cfg = { ...(comp.config ?? {}) } as Record<string, unknown>;
              const prevOffset = Array.isArray(cfg.rigOffset) ? (cfg.rigOffset as number[]) : [0, 0, 0];
              cfg.rigOffset = [
                (Number(prevOffset[0]) || 0) + deltaLocal.x,
                (Number(prevOffset[1]) || 0) + deltaLocal.y,
                (Number(prevOffset[2]) || 0) + deltaLocal.z,
              ];
              const qDelta = part.quaternion.clone().multiply(d.origRigPartQuat.clone().invert());
              const yawDeg = Math.round(THREE.MathUtils.radToDeg(new THREE.Euler().setFromQuaternion(qDelta, 'YXZ').y) * 10) / 10;
              if (Math.abs(yawDeg) > 0.01) {
                cfg.rigYawDeg = (Number(cfg.rigYawDeg) || 0) + yawDeg;
              }
              const e = quatToEulerDeg(comp.transform.rotation);
              const nextRotation = Math.abs(yawDeg) > 0.01 ? eulerDegToQuat(e.rx, e.ry, e.rz + yawDeg) : comp.transform.rotation;
              onTransformRef.current(d.id, {
                position: [
                  Math.round((comp.transform.position[0] + deltaLocal.x * 1000) * 10) / 10,
                  Math.round((comp.transform.position[1] - deltaLocal.z * 1000) * 10) / 10,
                  Math.round((comp.transform.position[2] + deltaLocal.y * 1000) * 10) / 10,
                ],
                rotation: nextRotation,
                config: cfg,
              });
            }
          } else if (!d.moved) {
            onSelectRef.current(d.id, e.shiftKey);
          }
          setHud(null);
          return;
        }
        const group = handles.compGroups.get(d.id);
        if (d.moved && group && onTransformRef.current) {
          const q = group.quaternion;
          const off = handles.componentOffsetsMm[d.id];
          const ux = group.position.x - (off ? off[0] * S : 0);
          const uy = group.position.y - (off ? off[2] * S : 0);
          const uz = group.position.z + (off ? off[1] * S : 0);
          onTransformRef.current(d.id, {
            position: [ux / S, -uz / S, uy / S],
            rotation: [q.x, q.y, q.z, q.w],
          });
        } else {
          // Click without dragging: select the clicked component!
          onSelectRef.current(d.id, e.shiftKey);
        }
        setHud(null);
        return;
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      if (!updatePointer(e)) return;
      if (activeToolRef.current === 'measure' && !readOnlyRef.current) {
        const pt = pickSurfacePoint();
        if (pt) addMeasurePoint(pt);
        return;
      }
      // Pin dots take priority while wiring (3D wire tool in DESIGN or pending pin).
      const pinHits = raycaster.intersectObjects([...handles.pinDots.values()], false).filter((h) => isEffectivelyVisible(h.object));
      if (pinHits.length > 0 && (pendingPinRef.current || activeToolRef.current === 'wire')) {
        const o = pinHits[0].object;
        if (o.userData.pinId && o.userData.componentId) {
          onPinClickRef.current?.({ componentId: o.userData.componentId as string, pinId: o.userData.pinId as string });
          return;
        }
      }
      if (handles.activeRig && rigGroup.visible) {
        const rHits = raycaster
          .intersectObjects([rigGroup], true)
          .filter((h) => isEffectivelyVisible(h.object) && !(h.object as any).isSprite);
        for (const hit of rHits) {
          let cur: THREE.Object3D | null = hit.object;
          while (cur && cur !== rigGroup) {
            if (typeof cur.userData?.componentId === 'string') {
              onSelectRef.current(cur.userData.componentId, e.shiftKey);
              return;
            }
            cur = cur.parent;
          }
        }
        onSelectRef.current(null, false);
        return;
      }
      const hits = raycaster
        .intersectObjects(dynamic.children, true)
        .filter((h) => isEffectivelyVisible(h.object) && !(h.object as any).isSprite && !h.object.userData?.wireId);
      for (const hit of hits) {
        const group = findComponentGroup(hit.object);
        if (group?.userData.componentId) {
          onSelectRef.current(group.userData.componentId as string, e.shiftKey);
          return;
        }
      }
      onSelectRef.current(null, false);
    };

    const onPointerCancel = () => {
      if (dragRef.current) {
        dragRef.current = null;
        controls.enabled = true;
        setHud(null);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearMeasure();
    };

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    let raf = 0;
    const loop = () => {
      if (disposed || isContextLost) {
        raf = 0;
        return;
      }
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
      try {
        renderer.render(scene, camera);
      } catch {
        // Guard against transient render errors if the GPU context drops mid-frame.
      }
      raf = requestAnimationFrame(loop);
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      onPointerCancel();
      setContextLost(true);
    };

    const onContextRestored = () => {
      isContextLost = false;
      setContextLost(false);
      if (disposed) return;
      resize();
      setContextRestoreNonce((n) => n + 1);
      if (!raf) loop();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerCancel);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);
    window.addEventListener('keydown', onKeyDown);

    loop();

    return () => {
      disposed = true;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
      window.removeEventListener('keydown', onKeyDown);
      if (handles.activeRig) {
        handles.activeRig.dispose();
        handles.activeRig = null;
        handles.activeRigType = null;
        handles.activeRigDocId = null;
      }
      disposeAnimRegistry(handles.anim);
      disposeObject3D(scene);
      handles.materials.clear();
      handles.pinDots.clear();
      handles.compGroups.clear();
      handles.componentOffsetsMm = {};
      handles.clipEnabled = false;
      renderer.localClippingEnabled = false;
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      handlesRef.current = null;
      delete (window as any).__designRenderer;
      releaseModelCache();
    };
  }, []);

  const collisionsKey = (collisions ?? []).map((c) => `${c.a}:${c.b}`).join('|');

  // ── Rebuild scene when the project changes ────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    let cancelled = false;
    // Clear previous dynamic content and per-instance textures
    disposeAnimRegistry(h.anim);
    disposeObject3D(h.dynamic);
    h.dynamic.clear();
    disposeObject3D(h.selection);
    h.selection.clear();
    h.materials.clear();
    h.pinDots.clear();
    h.compGroups.clear();

    const rigType = readRigTypeFromDoc(doc);
    const showAssembledRig = rigType !== null && rigViewMode !== 'electronics';
    h.dynamic.visible = !showAssembledRig;
    h.wiresGroup.visible = !showAssembledRig;
    h.cadGroup.visible = !showAssembledRig;
    h.rigGroup.visible = showAssembledRig;
    h.rigFloor.visible = showAssembledRig;
    h.rigShadowFloor.visible = showAssembledRig;
    h.renderer.shadowMap.enabled = showAssembledRig;
    if (showAssembledRig) {
      h.scene.background = new THREE.Color(0xf1f1ee);
      h.scene.fog = new THREE.Fog(0xf1f1ee, 160, 420);
      h.controls.minDistance = 20;
      h.controls.maxDistance = 260;
      h.minorGrid.visible = false;
      h.grid.scale.setScalar(2.4);
      h.grid.position.y = -0.01;
      (h.grid.material as THREE.Material).opacity = 0.35;
    } else {
      h.scene.background = null;
      h.scene.fog = null;
      h.controls.minDistance = 8;
      h.controls.maxDistance = 90;
      h.minorGrid.visible = true;
      h.grid.scale.setScalar(1);
      h.grid.position.y = 0;
      (h.grid.material as THREE.Material).opacity = 0.55;
    }

    if (showAssembledRig && rigType) {
      const rigCompSig = Object.entries(doc.components ?? {})
        .map(([cid, comp]) => `${cid}:${comp.partId}`)
        .sort()
        .join('|');
      const needsRebuild = h.activeRigType !== rigType || h.activeRigDocId !== doc.id || h.rigCompSig !== rigCompSig || !h.activeRig;
      if (needsRebuild) {
        if (h.activeRig) {
          h.activeRig.dispose();
          h.activeRig = null;
        }
        h.rigGroup.clear();
        const partIdByComponent: Record<string, string> = {};
        const partBboxByComponent: Record<string, [number, number, number]> = {};
        const partColorByComponent: Record<string, string> = {};
        const partShapeByComponent: Record<string, 'box' | 'cylinder'> = {};
        const partById = new Map(catalog.map((p) => [p.id, p]));
        for (const [cid, comp] of Object.entries(doc.components ?? {})) {
          partIdByComponent[cid] = comp.partId;
          const part = partById.get(comp.partId);
          if (!part) continue;
          const bbox = part.mechanical.bbox;
          if (Array.isArray(bbox) && bbox.length === 3 && bbox.every((n) => Number.isFinite(n) && n > 0)) {
            partBboxByComponent[cid] = [bbox[0], bbox[1], bbox[2]];
          }
          if (part.shape?.color) partColorByComponent[cid] = part.shape.color;
          if (part.shape?.kind) partShapeByComponent[cid] = part.shape.kind;
        }
        const componentConfigByComponent: Record<string, Record<string, unknown>> = {};
        for (const [cid, comp] of Object.entries(doc.components ?? {})) {
          if (comp.config && Object.keys(comp.config).length > 0) componentConfigByComponent[cid] = comp.config;
        }
        const rig = createProceduralRig(rigType, {
          componentIds: Object.keys(doc.components ?? {}),
          partIdByComponent,
          partBboxByComponent,
          partColorByComponent,
          partShapeByComponent,
          ...(Object.keys(componentConfigByComponent).length > 0 ? { componentConfigByComponent } : {}),
        });
        rig.root.position.set(0, rig.restHeightM, 0);
        rig.root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });
        h.rigGroup.position.set(0, 0, 0);
        h.rigGroup.quaternion.identity();
        h.rigGroup.scale.setScalar(RIG_TO_SCENE_SCALE);
        h.rigGroup.add(rig.root);
        h.activeRig = rig;
        h.activeRigType = rigType;
        h.activeRigDocId = doc.id;
        h.rigCompSig = rigCompSig;
      }
      // Match initial camera framing identically to Simulate Mode (×100 scale) once per project/rig entry.
      const frameKey = `${doc.id}:${rigType}`;
      if (h.rigFramedKey !== frameKey) {
        const framing = RIG_CAMERA_FRAMING[rigType];
        h.camera.position.set(
          framing.pos[0] * RIG_TO_SCENE_SCALE,
          framing.pos[1] * RIG_TO_SCENE_SCALE,
          framing.pos[2] * RIG_TO_SCENE_SCALE,
        );
        h.controls.target.set(
          framing.target[0] * RIG_TO_SCENE_SCALE,
          framing.target[1] * RIG_TO_SCENE_SCALE,
          framing.target[2] * RIG_TO_SCENE_SCALE,
        );
        h.camera.lookAt(h.controls.target);
        h.controls.update();
        h.camAnim = null;
        h.rigFramedKey = frameKey;
      }
      if (selectedId) refreshSelectionBox(h, selectedId);
      setSceneStats({ wires: Object.keys(doc.wires).length, components: Object.keys(doc.components).length, glb: 1 });
      return;
    } else if (h.activeRig) {
      h.activeRig.dispose();
      h.activeRig = null;
      h.activeRigType = null;
      h.activeRigDocId = null;
      h.rigCompSig = null;
      h.rigGroup.clear();
      if (rigType === null) h.rigFramedKey = null;
    }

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
      group.userData.basePosition = group.position.clone();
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
        const denseBoard = anchorsForPart.length > 20;
        const compact = anchorsForPart.length > 14;
        // On dense boards (>20 pins), only expand full labels when selected or actively wiring a pin on that board.
        if (!denseBoard || selectedId === cid || pendingPin?.componentId === cid) {
          const placed = [...anchorsForPart].sort((a, b) => a.position[1] - b.position[1] || a.position[0] - b.position[0]);
          const seenSideIdx = new Map<string, number>();
          for (const pin of placed) {
            const sideKey = denseBoard ? (pin.position[0] >= 0 ? 'r' : 'l') : 'a';
            const sideIdx = seenSideIdx.get(sideKey) ?? 0;
            seenSideIdx.set(sideKey, sideIdx + 1);
            const staggerY = denseBoard ? (sideIdx % 3) * 0.24 : 0;
            const staggerX = denseBoard ? (pin.position[0] >= 0 ? 0.35 : -0.35) : 0;
            const local = new THREE.Vector3(
              pin.position[0] * S + staggerX,
              (pin.position[2] + 1) * S + 0.32 + staggerY,
              -pin.position[1] * S,
            );
            const col = pin.role === 'power' ? '#e02424' : pin.role === 'ground' ? '#1f2937' : '#2563eb';
            const tag = makePinLabelSprite(pin.id, col);
            tag.position.copy(local);
            if (denseBoard) tag.scale.set(0.72, 0.25, 1);
            else if (compact) tag.scale.set(1.15, 0.4, 1);
            tag.userData.pinLabel = true;
            group.add(tag);
          }
        }
      }

      h.dynamic.add(group);

      // Swap the primitive placeholder for the detailed GLB when the catalog provides one.
      const modelPath = part.mechanical.model;
      if (modelPath) {
        const modelUrl = modelPath.startsWith('/') ? modelPath : `/${modelPath}`;
        loadPartModel(modelUrl)
          .then((source) => {
            // The scene may have been rebuilt or unmounted while the GLB was loading.
            if (cancelled || handlesRef.current !== h || !h.dynamic.children.includes(group)) return;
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
            if (modelMats.length === 0) {
              disposeObject3D(model);
              return;
            }
            if (ghost) applyGhostToMaterials(modelMats);
            else if (selectedId === cid) applySelectionToMaterials(modelMats);
            if (h.clipEnabled) {
              for (const mat of modelMats) applyClippingToMaterial(mat, h.activeClipPlane, true);
            }
            mesh.visible = false;
            edges.visible = false;
            group.add(model);
            renderedGlb++;
            h.materials.set(cid, modelMats);
            registerAnimatedModel(h.anim, cid, group, model, part, !!ghost);
            if (h.clipEnabled) {
              applyClippingToObjectTree(group, h.activeClipPlane, true);
            }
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

    renderedWires = rebuildSceneWires(h, doc, partMap, ghost, null, null);
    lastWireKeyRef.current = `${doc.meta?.rev ?? 0}|${ghost ? 1 : 0}|${Object.keys(doc.wires).length}|rest`;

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
        dot.userData.basePosition = pos.clone();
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
    for (const dot of h.pinDots.values()) {
      dot.userData.baseVisible = dot.visible;
    }
    setSceneStats({ wires: renderedWires, components: Object.keys(doc.components).length, glb: renderedGlb });
    // Re-apply active non-destructive assembly state (exploded offsets, cutaway plane, step visibility)
    if (assemblyStateRef.current) {
      applyAssemblyToHandles(h, doc, catalog, assemblyStateRef.current, selectedId, ghost, lastWireKeyRef);
    }
    return () => {
      cancelled = true;
    };
  }, [doc, catalog, selectedId, pendingPin, ghost, activeTool, layers?.pinLabels, layers?.sensorCones, collisionsKey, contextRestoreNonce, rigViewMode]);

  // ── Non-destructive Exploded View, Cutaway Plane & Assembly Playback ──────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    if (h.activeRig && h.rigGroup.visible) return;
    applyAssemblyToHandles(h, doc, catalog, assemblyState, selectedId, ghost, lastWireKeyRef);
  }, [assemblyState, doc, catalog, selectedId, ghost, contextRestoreNonce, rigViewMode]);

  // ── Transform gizmos (Move arrows / Rotate rings) ─────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    disposeObject3D(h.gizmoGroup);
    h.gizmoGroup.clear();
    h.gizmoGroup.position.set(0, 0, 0);
    h.renderer.domElement.style.cursor =
      activeTool === 'move' ? 'move' : activeTool === 'rotate' ? 'grab' : activeTool === 'wire' || activeTool === 'measure' ? 'crosshair' : 'default';
    if (!selectedId || ghost) return;
    const isRigMode = Boolean(h.activeRig && h.rigGroup.visible);
    const group = isRigMode ? h.rigGroup : h.compGroups.get(selectedId);
    if (!group) return;
    h.gizmoGroup.userData.baseGroupPos = group.position.clone();
    const bbox = new THREE.Box3();
    if (isRigMode) {
      const sub = h.activeRig!.subPartObjects.get(selectedId);
      if (sub && sub.length > 0) for (const o of sub) bbox.expandByObject(o);
      if (bbox.isEmpty()) bbox.setFromObject(h.rigGroup);
    } else {
      bbox.setFromObject(group);
    }
    const size = bbox.getSize(new THREE.Vector3());
    const center = bbox.getCenter(new THREE.Vector3());
    const origin = group.position.clone();
    const span = Math.max(size.x, size.z, 2.5);
    const hitMat = () => new THREE.MeshBasicMaterial({ visible: false, depthTest: false });
    if (activeTool === 'move') {
      const lenXZ = span * 0.85 + 2.0;
      const lenY = Math.max(3.4, size.y * 0.9 + 1.8);
      const knobClearance = 0.55;
      const mkAxis = (axis: 'x' | 'y' | 'z', dir: THREE.Vector3, len: number, color: number) => {
        const arrow = new THREE.ArrowHelper(dir, origin, len, color, 0.72, 0.42);
        arrow.traverse((o) => {
          const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
          if (mat) mat.depthTest = false;
          o.renderOrder = 999;
          o.userData.gizmoAxis = axis;
        });
        const hitLen = Math.max(0.6, len - knobClearance);
        const hitCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, hitLen, 8), hitMat());
        hitCyl.position.copy(origin).addScaledVector(dir, knobClearance + hitLen * 0.5);
        if (axis === 'x') hitCyl.rotation.z = -Math.PI / 2;
        else if (axis === 'z') hitCyl.rotation.x = Math.PI / 2;
        hitCyl.userData.gizmoAxis = axis;
        h.gizmoGroup.add(arrow, hitCyl);
      };
      mkAxis('x', new THREE.Vector3(1, 0, 0), lenXZ, 0xe02424);
      mkAxis('y', new THREE.Vector3(0, 1, 0), lenY, 0x00b86b);
      mkAxis('z', new THREE.Vector3(0, 0, 1), lenXZ, 0x2563eb);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 14), new THREE.MeshBasicMaterial({ color: 0xff5500, depthTest: false }));
      knob.position.copy(origin);
      knob.renderOrder = 1000;
      knob.userData.gizmoAxis = 'xz';
      const knobHit = new THREE.Mesh(new THREE.SphereGeometry(knobClearance, 12, 12), hitMat());
      knobHit.position.copy(origin);
      knobHit.userData.gizmoAxis = 'xz';
      h.gizmoGroup.add(knob, knobHit);
    } else if (activeTool === 'rotate') {
      const r = span * 0.72 + 1.2;
      const mkRing = (axis: 'x' | 'y' | 'z', color: number) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.055, 8, 64), new THREE.MeshBasicMaterial({ color, depthTest: false }));
        const hitRing = new THREE.Mesh(new THREE.TorusGeometry(r, 0.34, 8, 48), hitMat());
        if (axis === 'x') {
          ring.rotation.y = Math.PI / 2;
          hitRing.rotation.y = Math.PI / 2;
        } else if (axis === 'y') {
          ring.rotation.x = Math.PI / 2;
          hitRing.rotation.x = Math.PI / 2;
        }
        ring.position.copy(center);
        hitRing.position.copy(center);
        ring.renderOrder = 999;
        ring.userData.gizmoAxis = axis;
        hitRing.userData.gizmoAxis = axis;
        h.gizmoGroup.add(ring, hitRing);
      };
      mkRing('x', 0xe02424);
      mkRing('y', 0x00b86b);
      mkRing('z', 0x2563eb);
      // 15° / 45° / 90° tick marks around the yaw ring
      const pts: number[] = [];
      for (let deg = 0; deg < 360; deg += 15) {
        const major = deg % 90 === 0;
        const mid = deg % 45 === 0;
        const a = (deg * Math.PI) / 180;
        const r1 = r;
        const r2 = r + (major ? 0.55 : mid ? 0.36 : 0.22);
        pts.push(center.x + Math.cos(a) * r1, center.y, center.z + Math.sin(a) * r1);
        pts.push(center.x + Math.cos(a) * r2, center.y, center.z + Math.sin(a) * r2);
      }
      const tickGeo = new THREE.BufferGeometry();
      tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      h.gizmoGroup.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: 0x5c5c57, depthTest: false })));
    }
  }, [doc, catalog, selectedId, activeTool, ghost, contextRestoreNonce, rigViewMode]);

  // ── Remote collaborator selection highlights ("Editing: Priya") ───────────
  const remoteKey = (remoteEditors ?? []).map((p) => `${p.id}:${p.selection ?? ''}`).join('|');
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    disposeObject3D(h.remoteGroup);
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
  }, [remoteKey, doc, contextRestoreNonce]);

  // ── Camera view commands (ViewCube) ────────────────────────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || !viewCommand) return;
    const isRigMode = Boolean(h.activeRig && h.rigGroup.visible);
    const rigFraming = isRigMode && h.activeRigType ? RIG_CAMERA_FRAMING[h.activeRigType] : null;
    const target = isRigMode && rigFraming
      ? new THREE.Vector3(rigFraming.target[0] * RIG_TO_SCENE_SCALE, rigFraming.target[1] * RIG_TO_SCENE_SCALE, rigFraming.target[2] * RIG_TO_SCENE_SCALE)
      : h.compGroups.get(selectedId ?? '')?.position.clone() ?? h.controls.target.clone();
    const baseDist = isRigMode ? 52 : 50;
    const offsets: Record<ViewName, [number, number, number]> = {
      top: [0, baseDist * 1.08, 0.01],
      front: [0, baseDist * 0.36, baseDist],
      back: [0, baseDist * 0.36, -baseDist],
      right: [baseDist, baseDist * 0.36, 0],
      left: [-baseDist, baseDist * 0.36, 0],
      iso: rigFraming
        ? [
            (rigFraming.pos[0] - rigFraming.target[0]) * RIG_TO_SCENE_SCALE,
            (rigFraming.pos[1] - rigFraming.target[1]) * RIG_TO_SCENE_SCALE,
            (rigFraming.pos[2] - rigFraming.target[2]) * RIG_TO_SCENE_SCALE,
          ]
        : [36, 36, 40],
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
    const isRigMode = Boolean(h.activeRig && h.rigGroup.visible);
    const group = isRigMode ? null : h.compGroups.get(selectedId ?? '');
    const targetObj = isRigMode ? h.rigGroup : group ?? (h.dynamic.children.length > 0 ? h.dynamic : null);
    if (!targetObj) return;
    const box = new THREE.Box3().setFromObject(targetObj);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dir = h.camera.position.clone().sub(h.controls.target).normalize();
    const dist = Math.max(isRigMode ? 24 : 10, Math.min(180, size.length() * (group ? 1.8 : 2.15)));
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

  const cadPreviewsKey = (cadPreviews ?? [])
    .map((c) => {
      const s = c.stlBase64;
      const len = s.length;
      let h = 0x811c9dc5;
      const mix = (start: number, end: number, step = 1) => {
        for (let i = start; i < end; i += step) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 0x01000193);
        }
      };
      if (len <= 8192) {
        mix(0, len);
      } else {
        mix(0, 2048);
        const mid = (len >> 1) - 1024;
        mix(mid, mid + 2048);
        mix(len - 2048, len);
        mix(0, len, Math.max(1, Math.floor(len / 512)));
      }
      return `${c.id}:${c.kind}:${c.visible === false ? 0 : 1}:${len}:${(h >>> 0).toString(36)}`;
    })
    .join('|');

  // ── Printable CAD previews (multi-part, X-Ray aware) ───────────────────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    const old: THREE.Object3D[] = [];
    for (const child of h.cadGroup.children) {
      if (!child.userData.isSinglePreview) old.push(child);
    }
    for (const obj of old) {
      h.cadGroup.remove(obj);
      disposeObject3D(obj);
    }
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
    if (h.clipEnabled) applyClippingToObjectTree(h.cadGroup, h.activeClipPlane, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadPreviewsKey, layers?.xray, contextRestoreNonce]);

  // ── CAD STL preview overlay (isolated from multi-part cadPreviews) ────────
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    const old: THREE.Object3D[] = [];
    for (const child of h.cadGroup.children) {
      if (child.userData.isSinglePreview) old.push(child);
    }
    for (const obj of old) {
      h.cadGroup.remove(obj);
      disposeObject3D(obj);
    }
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
      mesh.userData.isSinglePreview = true;
      if (h.clipEnabled) applyClippingToMaterial(material, h.activeClipPlane, true);
      h.cadGroup.add(mesh);
    } catch {
      /* ignore malformed STL previews */
    }
  }, [previewStlBase64, contextRestoreNonce]);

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
      {(webglError || contextLost) && (
        <div
          className="scene-hud"
          role="alert"
          style={{
            top: '50%',
            bottom: 'auto',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'auto',
            maxWidth: 'min(90%, 360px)',
            whiteSpace: 'normal',
            lineHeight: 1.4,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '14px 16px',
          }}
        >
          <b>{webglError ? '3D Viewport Unavailable' : '3D Context Lost'}</b>
          <span>
            {webglError
              ? webglError
              : 'WebGL rendering context was interrupted. Attempting to restore automatically…'}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            style={{ alignSelf: 'center' }}
            onClick={() => window.location.reload()}
          >
            Reload Viewport
          </button>
        </div>
      )}
    </div>
  );
}
