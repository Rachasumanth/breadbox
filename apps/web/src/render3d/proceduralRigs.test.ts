import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  RIG_CAMERA_FRAMING,
  auditRigGrounding,
  createProceduralRig,
  createProceduralRigFromManifest,
  getRigStructuralPartIds,
  readRigType,
  readRigTypeFromDoc,
  type CreateRigOptions,
  type RigController,
  type SimRigType,
} from './proceduralRigs';

const ALL_RIGS: SimRigType[] = ['traffic-light', 'smart-dustbin', 'robot-dog', 'rl-robot-spider'];

const PREMADE_BY_RIG: Record<SimRigType, string> = {
  'traffic-light': 'light-traffic-system',
  'smart-dustbin': 'smart-dustbin',
  'robot-dog': 'robot-dog',
  'rl-robot-spider': 'rl-robot-spider',
};

const EXPECTED_IDS: Record<SimRigType, string[]> = {
  'traffic-light': ['uno', 'ldr', 'led-red', 'led-yellow', 'led-green', 'buzzer'],
  'smart-dustbin': ['uno', 'servo', 'ultrasonic', 'led-green', 'led-red'],
  'robot-dog': [
    'uno',
    'ultrasonic',
    'led-status',
    'servo_fl_hip',
    'servo_fl_knee',
    'servo_fr_hip',
    'servo_fr_knee',
    'servo_rl_hip',
    'servo_rl_knee',
    'servo_rr_hip',
    'servo_rr_knee',
  ],
  'rl-robot-spider': [
    'uno',
    'ultrasonic',
    'led-status',
    'servo_fl_hip',
    'servo_fl_knee',
    'servo_fr_hip',
    'servo_fr_knee',
    'servo_rl_hip',
    'servo_rl_knee',
    'servo_rr_hip',
    'servo_rr_knee',
  ],
};

const CAD_KINDS = new Set([
  'plate',
  'enclosure',
  'standoffs',
  'bracket-motor',
  'bracket-servo',
  'bracket-ultrasonic',
  'custom',
]);

function optionsFromTemplate(rigType: SimRigType): { doc: NonNullable<ReturnType<typeof getTemplate>>; options: CreateRigOptions } {
  const doc = getTemplate(PREMADE_BY_RIG[rigType]);
  if (!doc) throw new Error(`Missing premade template for ${rigType}`);
  const partIdByComponent: Record<string, string> = {};
  const partBboxByComponent: Record<string, [number, number, number]> = {};
  const partColorByComponent: Record<string, string> = {};
  const partShapeByComponent: Record<string, 'box' | 'cylinder'> = {};
  for (const [cid, comp] of Object.entries(doc.components)) {
    partIdByComponent[cid] = comp.partId;
    const part = catalog.get(comp.partId);
    if (!part) continue;
    const bbox = part.mechanical.bbox;
    partBboxByComponent[cid] = [bbox[0], bbox[1], bbox[2]];
    if (part.shape?.color) partColorByComponent[cid] = part.shape.color;
    if (part.shape?.kind) partShapeByComponent[cid] = part.shape.kind;
  }
  return {
    doc,
    options: {
      componentIds: Object.keys(doc.components),
      partIdByComponent,
      partBboxByComponent,
      partColorByComponent,
      partShapeByComponent,
    },
  };
}

function hasTaggedDescendant(objects: THREE.Object3D[], componentId: string): boolean {
  return objects.some((obj) => {
    let hit = false;
    obj.traverse((child) => {
      if (child.userData.componentId === componentId) hit = true;
    });
    return hit;
  });
}

function findPartGroup(rig: RigController, componentId: string): THREE.Object3D | undefined {
  const list = rig.subPartObjects.get(componentId) ?? [];
  for (const obj of list) {
    if (obj.name === `part-${componentId}`) return obj;
    let found: THREE.Object3D | undefined;
    obj.traverse((child) => {
      if (!found && child.name === `part-${componentId}`) found = child;
    });
    if (found) return found;
  }
  return undefined;
}

describe('shared proceduralRigs (Unity Edit/Play parity)', () => {
  it('detects rigType consistently from ProjectDoc and DigitalTwinManifest', () => {
    for (const r of ALL_RIGS) {
      expect(readRigTypeFromDoc({ build: { rigType: r } })).toBe(r);
      expect(readRigType({ rigType: r })).toBe(r);
    }
    expect(readRigTypeFromDoc({ name: 'Blank Canvas', components: {} })).toBeNull();
    expect(readRigType({ meta: { name: 'Obstacle Rover' }, robot: { servos: [{ id: 'servo', componentId: 'servo' }] } })).toBeNull();
    expect(
      readRigTypeFromDoc({
        name: 'Robot Dog',
        components: {
          servo_fl_hip: { partId: 'sg90-servo' },
          servo_fr_hip: { partId: 'sg90-servo' },
          servo_rl_hip: { partId: 'sg90-servo' },
          servo_rr_hip: { partId: 'sg90-servo' },
        },
      }),
    ).toBe('robot-dog');
  });

  for (const rigType of ALL_RIGS) {
    it(`builds ${rigType} with flush y=0 restHeightM, camera framing, and tagged componentIds`, () => {
      const ids = EXPECTED_IDS[rigType];
      const rig = createProceduralRig(rigType, { componentIds: ids });

      expect(rig.rigType).toBe(rigType);
      expect(rig.restHeightM).toBeGreaterThanOrEqual(0);
      expect(rig.cameraFraming).toEqual(RIG_CAMERA_FRAMING[rigType]);

      // Elevate by restHeightM and verify Box3 bottom sits flush on y = 0
      rig.root.position.y = rig.restHeightM;
      rig.root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rig.root);
      expect(box.isEmpty()).toBe(false);
      expect(box.min.y).toBeGreaterThanOrEqual(-0.002);
      expect(box.min.y).toBeLessThanOrEqual(0.02);

      // Every expected componentId must be present in subPartObjects AND tagged on descendant meshes
      for (const cid of ids) {
        const list = rig.subPartObjects.get(cid);
        expect(list && list.length > 0, `missing subPartObjects for ${cid}`).toBe(true);
        expect(hasTaggedDescendant(list!, cid), `missing userData.componentId="${cid}"`).toBe(true);
      }

      rig.dispose();
    });
  }

  it('keeps every premade component separate, grounded/attached, and distinct from structural parts', () => {
    for (const rigType of ALL_RIGS) {
      const { doc, options } = optionsFromTemplate(rigType);
      const rig = createProceduralRig(rigType, options);
      const componentIds = Object.keys(doc.components);
      const structuralIds = getRigStructuralPartIds(rigType);

      // 1. Every component from the premade project is present and separately tagged.
      for (const cid of componentIds) {
        const list = rig.subPartObjects.get(cid);
        expect(list && list.length > 0, `${rigType}: missing component ${cid}`).toBe(true);
        expect(hasTaggedDescendant(list!, cid), `${rigType}: ${cid} has no tagged geometry`).toBe(true);
        expect(findPartGroup(rig, cid), `${rigType}: ${cid} has no catalog part group`).toBeDefined();
      }

      // 2. Structural parts exist under their stable ids and are never merged into component groups.
      const componentObjects = new Set<THREE.Object3D>();
      for (const cid of componentIds) {
        for (const obj of rig.subPartObjects.get(cid) ?? []) componentObjects.add(obj);
      }
      const structuralObjects = new Set<THREE.Object3D>();
      for (const sid of structuralIds) {
        const list = rig.subPartObjects.get(sid);
        expect(list && list.length > 0, `${rigType}: missing structural part ${sid}`).toBe(true);
        for (const obj of list!) {
          expect(componentObjects.has(obj), `${rigType}: structural ${sid} merged into a component`).toBe(false);
          structuralObjects.add(obj);
        }
      }
      for (const cid of componentIds) {
        for (const obj of rig.subPartObjects.get(cid) ?? []) {
          expect(structuralObjects.has(obj), `${rigType}: component ${cid} merged into a structural part`).toBe(false);
        }
      }

      // 3. `uno` is its own small board, not the torso/bin/carapace/head.
      const unoGroup = findPartGroup(rig, 'uno');
      expect(unoGroup, `${rigType}: missing standalone Uno group`).toBeDefined();
      const unoSize = new THREE.Box3().setFromObject(unoGroup!).getSize(new THREE.Vector3());
      expect(unoSize.x, `${rigType}: Uno width should be board-sized`).toBeLessThan(0.12);
      expect(unoSize.y, `${rigType}: Uno height should be board-sized`).toBeLessThan(0.05);
      expect(unoSize.z, `${rigType}: Uno depth should be board-sized`).toBeLessThan(0.10);

      // 4. Nothing floats: every component touches y=0 or overlaps a structural part, with volume.
      rig.root.position.y = rig.restHeightM;
      rig.root.updateMatrixWorld(true);
      const audit = auditRigGrounding(rig);
      expect(
        audit.ok,
        `${rigType}: floating=${audit.floating.join(',')} empty=${audit.empty.join(',')} missing=${audit.structuralMissing.join(',')}`,
      ).toBe(true);
      expect(audit.floating).toEqual([]);
      expect(audit.empty).toEqual([]);
      expect(audit.structuralMissing).toEqual([]);
      expect([...audit.componentIds].sort()).toEqual([...componentIds].sort());

      rig.dispose();
    }
  });

  it('wires manifest placement bboxMm into Simulate-mode rigs', () => {
    for (const rigType of ALL_RIGS) {
      const { doc, options } = optionsFromTemplate(rigType);
      const placements: Record<string, { partId?: string; bboxMm?: [number, number, number] }> = {};
      for (const cid of Object.keys(doc.components)) {
        placements[cid] = {
          partId: options.partIdByComponent?.[cid],
          bboxMm: options.partBboxByComponent?.[cid],
        };
      }
      const rig = createProceduralRigFromManifest({
        rigType,
        robot: {
          servos: doc.components['servo'] ? [{ id: 'servo', componentId: 'servo' }] : [],
          placements,
        },
      });
      expect(rig, `${rigType}: manifest rig missing`).not.toBeNull();
      expect(rig!.rigType).toBe(rigType);
      for (const cid of Object.keys(doc.components)) {
        expect(rig!.subPartObjects.has(cid), `${rigType}: manifest missing ${cid}`).toBe(true);
      }
      const uno = findPartGroup(rig!, 'uno');
      expect(uno).toBeDefined();
      const size = new THREE.Box3().setFromObject(uno!).getSize(new THREE.Vector3());
      expect(size.x).toBeGreaterThan(0.06);
      expect(size.x).toBeLessThan(0.07);
      rig!.dispose();
    }
  });

  it('ships 3-6 distinct printable CAD plan entries for every premade project', () => {
    for (const rigType of ALL_RIGS) {
      const doc = getTemplate(PREMADE_BY_RIG[rigType]);
      expect(doc, `${rigType}: missing template`).toBeDefined();
      const plan = (doc!.build as { cad?: Array<{ kind?: string; options?: Record<string, unknown> }> } | undefined)?.cad;
      expect(Array.isArray(plan), `${rigType}: build.cad must be an array`).toBe(true);
      const entries = plan!;
      expect(entries.length, `${rigType}: CAD plan should have 3-6 entries`).toBeGreaterThanOrEqual(3);
      expect(entries.length, `${rigType}: CAD plan should have 3-6 entries`).toBeLessThanOrEqual(6);

      const kinds = entries.map((e) => e.kind);
      expect(new Set(kinds).size, `${rigType}: duplicate CAD kinds collapse in cadItemKey`).toBe(kinds.length);

      for (const entry of entries) {
        expect(CAD_KINDS.has(String(entry.kind)), `${rigType}: invalid CAD kind ${String(entry.kind)}`).toBe(true);
        expect(typeof entry.options?.name === 'string' && String(entry.options?.name).trim().length > 0).toBe(true);

        for (const key of ['thicknessMm', 'wallMm', 'marginMm', 'clearanceMm', 'holeDiameterMm', 'filletMm', 'pillarHeightMm']) {
          const value = entry.options?.[key];
          if (value !== undefined) {
            expect(typeof value === 'number' && Number.isFinite(value) && value >= 0, `${rigType}: ${entry.kind}.${key}`).toBe(true);
          }
        }
        for (const key of ['ventCount', 'slotCount']) {
          const value = entry.options?.[key];
          if (value !== undefined) {
            expect(typeof value === 'number' && Number.isFinite(value) && value >= 0, `${rigType}: ${entry.kind}.${key}`).toBe(true);
          }
        }
        if (entry.kind === 'standoffs') {
          const target = entry.options?.targetComponentId;
          expect(typeof target === 'string' && target in doc!.components, `${rigType}: standoffs target`).toBe(true);
        }
        if (entry.kind === 'custom') {
          const custom = entry.options?.custom as { primitives?: Array<{ type?: string; size?: number[]; operation?: string }> } | undefined;
          expect(Array.isArray(custom?.primitives) && custom!.primitives!.length > 0, `${rigType}: custom CAD primitives`).toBe(true);
          for (const prim of custom!.primitives!) {
            expect(['box', 'cylinder', 'sphere', 'cone', 'torus']).toContain(prim.type);
            expect(Array.isArray(prim.size) && prim.size!.length > 0 && prim.size!.every((n) => Number.isFinite(n) && n > 0)).toBe(true);
          }
        }
      }
    }
  });

  it('places added / duplicated components into the rig instead of dropping them', () => {
    const doc = getTemplate('rl-robot-spider');
    if (!doc) throw new Error('Missing premade template for rl-robot-spider');
    const options = optionsFromTemplate('rl-robot-spider').options;
    const extras = ['led-extra-1', 'hc-extra-1', 'uno-copy-1'];
    const rig = createProceduralRig('rl-robot-spider', {
      ...options,
      componentIds: [...Object.keys(doc.components), ...extras],
      partIdByComponent: {
        ...options.partIdByComponent,
        'led-extra-1': 'led-5mm',
        'hc-extra-1': 'hc-sr04',
        'uno-copy-1': 'arduino-uno-r3',
      },
      partBboxByComponent: {
        ...options.partBboxByComponent,
        'led-extra-1': [4.6, 4.6, 8],
        'hc-extra-1': [45, 20, 15],
        'uno-copy-1': [68.6, 53.4, 15],
      },
    });
    for (const cid of extras) {
      const list = rig.subPartObjects.get(cid);
      expect(list && list.length > 0, `extra component ${cid} was not placed`).toBe(true);
      expect(hasTaggedDescendant(list!, cid)).toBe(true);
    }
    // Added parts must be attached to the deck/structure (not floating in mid-air).
    rig.root.position.y = rig.restHeightM;
    rig.root.updateMatrixWorld(true);
    const audit = auditRigGrounding(rig);
    expect(audit.floating).toEqual([]);
    rig.dispose();
  });

});
