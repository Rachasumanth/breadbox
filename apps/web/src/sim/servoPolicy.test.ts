import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildObservation,
  getPolicyObsTerms,
  mapServoJointActions,
  normalizePolicySpec,
} from './engine/policyRuntime';
import { readRigType } from './render/proceduralRigs';
import { SimEngineClient } from './SimEngineClient';

const SPIDER_JOINTS = [
  'servo_fl_hip',
  'servo_fl_knee',
  'servo_fr_hip',
  'servo_fr_knee',
  'servo_rl_hip',
  'servo_rl_knee',
  'servo_rr_hip',
  'servo_rr_knee',
];

const SPIDER_RANGE_DEG = [30, 35, 30, 35, 30, 35, 30, 35];

function makeSpiderRawSpec() {
  const obsLayout = [
    ...SPIDER_JOINTS.map((j, idx) => ({
      name: `joint_pos_${j}`,
      scale: idx % 2 === 0 ? 1.909859 : 1.637022,
      clip: 2.0,
    })),
    ...SPIDER_JOINTS.map((j) => ({ name: `joint_vel_${j}`, scale: 0.2, clip: 5.0 })),
    { name: 'base_roll', scale: 1.0, clip: 3.14 },
    { name: 'base_pitch', scale: 1.0, clip: 3.14 },
    { name: 'base_height', scale: 10.0, clip: 3.0 },
    { name: 'base_vx_local', scale: 2.0, clip: 5.0 },
    { name: 'base_vy_local', scale: 2.0, clip: 5.0 },
    { name: 'base_wx', scale: 0.5, clip: 5.0 },
    { name: 'base_wy', scale: 0.5, clip: 5.0 },
    { name: 'base_wz', scale: 0.5, clip: 5.0 },
    { name: 'phase_sin', scale: 1.0, clip: 1.0 },
    { name: 'phase_cos', scale: 1.0, clip: 1.0 },
  ];
  return {
    schemaVersion: '1.0',
    id: 'rl-robot-spider',
    name: 'PPO Robot Spider',
    task: 'spider_locomotion',
    obsDim: 26,
    actionDim: 8,
    gaitHz: 1.5,
    obsLayout,
    action: {
      type: 'servo_joints',
      jointNames: SPIDER_JOINTS,
      neutralDeg: 90,
      rangeDeg: SPIDER_RANGE_DEG,
      controlHz: 20,
    },
    metrics: { meanDistanceM: 0.45 },
  };
}

function makeFakeWorkerEnv() {
  let createdWorker: {
    onmessage: ((ev: MessageEvent) => void) | null;
    onerror: ((ev: ErrorEvent) => void) | null;
    onmessageerror: ((ev: ErrorEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  } | null = null;

  globalThis.Worker = class FakeWorker {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;
    onmessageerror: ((ev: ErrorEvent) => void) | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      createdWorker = this;
    }
  } as unknown as typeof Worker;

  return () => createdWorker!;
}

describe('normalizePolicySpec and observation building', () => {
  it('normalizes legacy differential_drive specs without losing fields', () => {
    const legacy = {
      name: 'Rover PPO',
      obs: [
        { name: 'ultrasonic', scale: 1, clip: 1 },
        { name: 'speed', scale: 2 },
      ],
      action: { type: 'differential_drive', scale: 0.85, defaultServoDeg: 90 },
      controlHz: 25,
    };
    const spec = normalizePolicySpec(legacy);
    expect(spec.name).toBe('Rover PPO');
    expect(spec.action.type).toBe('differential_drive');
    expect(spec.action.scale).toBe(0.85);
    expect(spec.controlHz).toBe(25);
    expect(spec.obsDim).toBe(2);
    expect(spec.actionDim).toBe(2);
    expect(getPolicyObsTerms(spec)).toHaveLength(2);
  });

  it('normalizes spider servo_joints obsLayout spec and builds exact 26-dim obs', () => {
    const spec = normalizePolicySpec(makeSpiderRawSpec());
    expect(spec.action.type).toBe('servo_joints');
    expect(spec.controlHz).toBe(20);
    expect(spec.obsDim).toBe(26);
    expect(spec.actionDim).toBe(8);
    expect(spec.action.jointNames).toEqual(SPIDER_JOINTS);

    const features: Record<string, number> = {
      joint_pos_servo_fl_hip: 0.25,
      joint_pos_servo_fl_knee: -0.3,
      joint_vel_servo_fl_hip: 10,
      joint_vel_servo_rr_knee: Number.NaN, // must guard to 0
      base_roll: 0.05,
      base_pitch: -0.02,
      base_height: 0.082,
      base_vx_local: 0.12,
      base_vy_local: -0.04,
      base_wx: 0.2,
      base_wy: -0.4,
      base_wz: 12.0, // clips to 5.0
      phase_sin: 0.866,
      phase_cos: 0.5,
    };

    const obs = buildObservation(spec, (name) => features[name] ?? 0);
    expect(obs).toBeInstanceOf(Float32Array);
    expect(obs.length).toBe(26);
    expect(obs[0]).toBeCloseTo(0.25 * 1.909859, 5);
    expect(obs[1]).toBeCloseTo(-0.3 * 1.637022, 5);
    expect(obs[8]).toBeCloseTo(2.0, 5);
    expect(obs[15]).toBe(0);
    expect(obs[16]).toBeCloseTo(0.05, 5);
    expect(obs[17]).toBeCloseTo(-0.02, 5);
    expect(obs[18]).toBeCloseTo(0.82, 5);
    expect(obs[19]).toBeCloseTo(0.24, 5);
    expect(obs[20]).toBeCloseTo(-0.08, 5);
    expect(obs[21]).toBeCloseTo(0.1, 5);
    expect(obs[22]).toBeCloseTo(-0.2, 5);
    expect(obs[23]).toBeCloseTo(5.0, 5);
    expect(obs[24]).toBeCloseTo(0.866, 5);
    expect(obs[25]).toBeCloseTo(0.5, 5);
  });

  it('maps normalized 8-dim spider actions to exact degree/radian targets', () => {
    const spec = normalizePolicySpec(makeSpiderRawSpec());
    const raw = new Float32Array([1, -1, 0.5, -0.5, 2.5, -3.0, Number.NaN, 0]);
    const targets = mapServoJointActions(spec, raw);
    expect(targets).toHaveLength(8);

    expect(targets[0].jointName).toBe('servo_fl_hip');
    expect(targets[0].targetDeg).toBeCloseTo(120, 5);
    expect(targets[0].targetRad).toBeCloseTo((30 * Math.PI) / 180, 5);

    expect(targets[1].jointName).toBe('servo_fl_knee');
    expect(targets[1].targetDeg).toBeCloseTo(55, 5);
    expect(targets[1].targetRad).toBeCloseTo((-35 * Math.PI) / 180, 5);

    expect(targets[2].targetDeg).toBeCloseTo(105, 5);
    expect(targets[3].targetDeg).toBeCloseTo(72.5, 5);

    // Out-of-range actions clamp to [-1, 1] -> [60, 120] / [55, 125]
    expect(targets[4].targetDeg).toBeCloseTo(120, 5);
    expect(targets[5].targetDeg).toBeCloseTo(55, 5);

    // NaN / zero return neutral 90° / 0 rad
    expect(targets[6].targetDeg).toBeCloseTo(90, 5);
    expect(targets[6].targetRad).toBeCloseTo(0, 5);
    expect(targets[7].targetDeg).toBeCloseTo(90, 5);
  });
});

describe('SimEngineClient bundled policy URL loading', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  it('posts loadPolicyFromUrl, records bundled metadata, and updates mode on policyLoaded', () => {
    const getWorker = makeFakeWorkerEnv();
    const client = new SimEngineClient();

    client.loadPolicyFromUrl('/policies/rl-robot-spider.onnx', '/policies/rl-robot-spider.json');
    const worker = getWorker();
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'loadPolicyFromUrl',
        policyUrl: '/policies/rl-robot-spider.onnx',
        policySpecUrl: '/policies/rl-robot-spider.json',
        autoActivate: true,
      },
      [],
    );
    expect(client.state.policy.source).toBe('bundled');
    expect(client.state.policy.policyUrl).toBe('/policies/rl-robot-spider.onnx');

    worker.onmessage?.({
      data: {
        type: 'policyLoaded',
        name: 'PPO Robot Spider',
        inputDim: 26,
        outputDim: 8,
        provider: 'wasm',
        actionType: 'servo_joints',
        source: 'bundled',
        autoActivate: true,
      },
    } as MessageEvent);

    expect(client.state.policy.loaded).toBe(true);
    expect(client.state.policy.name).toBe('PPO Robot Spider');
    expect(client.state.policy.actionType).toBe('servo_joints');
    expect(client.state.policy.source).toBe('bundled');
    expect(client.state.controllerMode).toBe('policy');

    client.dispose();
  });
});

describe('procedural rig detection', () => {
  const baseManifest = (name: string, servos: string[], rigType?: string): any => ({
    meta: { name },
    ...(rigType ? { rigType } : {}),
    robot: {
      servos: servos.map((id) => ({ id, componentId: id, jointId: id, actuatorId: `act_${id}` })),
    },
  });

  it('detects explicit rigType and falls back cleanly for legacy manifests', () => {
    expect(readRigType(baseManifest('Custom', [], 'traffic-light'))).toBe('traffic-light');
    expect(readRigType(baseManifest('Custom', [], 'smart-dustbin'))).toBe('smart-dustbin');
    expect(readRigType(baseManifest('Custom', [], 'robot-dog'))).toBe('robot-dog');
    expect(readRigType(baseManifest('Custom', [], 'rl-robot-spider'))).toBe('rl-robot-spider');

    expect(readRigType(baseManifest('RL Robot Spider', SPIDER_JOINTS))).toBe('rl-robot-spider');
    expect(readRigType(baseManifest('Robot Dog Quadruped', SPIDER_JOINTS))).toBe('robot-dog');
    expect(readRigType(baseManifest('Smart Dustbin', ['servo']))).toBe('smart-dustbin');
    expect(readRigType(baseManifest('Light Traffic System', []))).toBe('traffic-light');
    expect(readRigType(baseManifest('Obstacle Rover', ['servo']))).toBeNull();
  });
});
