import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  RIG_CAMERA_FRAMING,
  createProceduralRig,
  readRigType,
  readRigTypeFromDoc,
  type SimRigType,
} from './proceduralRigs';

const ALL_RIGS: SimRigType[] = ['traffic-light', 'smart-dustbin', 'robot-dog', 'rl-robot-spider'];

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
        const foundTagged = list!.some((obj) => {
          let hit = false;
          obj.traverse((child) => {
            if (child.userData.componentId === cid) hit = true;
          });
          return hit;
        });
        expect(foundTagged, `missing userData.componentId="${cid}"`).toBe(true);
      }

      rig.dispose();
    });
  }
});
