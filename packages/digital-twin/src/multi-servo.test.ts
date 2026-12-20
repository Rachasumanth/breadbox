import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import type { ProjectDoc } from '@breadbox/schema';
import { compileDigitalTwin, digitalTwinManifestSchema } from './index.js';

const TS = '2026-12-20T00:00:00.000Z';

const EXPECTED_SERVO_IDS = [
  'servo_fl_hip',
  'servo_fl_knee',
  'servo_fr_hip',
  'servo_fr_knee',
  'servo_rl_hip',
  'servo_rl_knee',
  'servo_rr_hip',
  'servo_rr_knee',
] as const;

function makeEightServoDoc(rigType: 'robot-dog' | 'rl-robot-spider', servoPartId: string): ProjectDoc {
  const components: ProjectDoc['components'] = {
    uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 10], rotation: [0, 0, 0, 1] } },
    ultrasonic: { id: 'ultrasonic', partId: 'hc-sr04', transform: { position: [60, 0, 20], rotation: [0, 0, 0, 1] } },
    battery: { id: 'battery', partId: 'battery-2s-18650', transform: { position: [-20, 0, 10], rotation: [0, 0, 0, 1] } },
  };
  const nets: ProjectDoc['nets'] = {
    'rail-5v': { id: 'rail-5v', kind: 'power', connections: [{ componentId: 'uno', pinId: '5V' }, { componentId: 'ultrasonic', pinId: 'VCC' }] },
    gnd: {
      id: 'gnd',
      kind: 'ground',
      connections: [
        { componentId: 'uno', pinId: 'GND1' },
        { componentId: 'ultrasonic', pinId: 'GND' },
        { componentId: 'battery', pinId: 'MINUS' },
      ],
    },
    vin: { id: 'vin', kind: 'power', connections: [{ componentId: 'uno', pinId: 'VIN' }, { componentId: 'battery', pinId: 'PLUS' }] },
    trig: { id: 'trig', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D10' }, { componentId: 'ultrasonic', pinId: 'TRIG' }] },
    echo: { id: 'echo', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D11' }, { componentId: 'ultrasonic', pinId: 'ECHO' }] },
  };

  EXPECTED_SERVO_IDS.forEach((sid, idx) => {
    components[sid] = { id: sid, partId: servoPartId, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } };
    nets['rail-5v'].connections.push({ componentId: sid, pinId: 'VCC' });
    nets.gnd.connections.push({ componentId: sid, pinId: 'GND' });
    nets[`sig_${sid}`] = {
      id: `sig_${sid}`,
      kind: 'signal',
      connections: [
        { componentId: 'uno', pinId: `D${idx + 2}` },
        { componentId: sid, pinId: 'SIG' },
      ],
    };
  });

  return {
    schemaVersion: '0.1',
    id: `test-${rigType}`,
    meta: { name: rigType, ownerId: 'test', createdAt: TS, updatedAt: TS, rev: 1 },
    catalogVersion: catalog.version,
    components,
    mates: {},
    nets,
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', files: { 'sketch.ino': 'void setup(){} void loop(){}' }, libraries: ['Servo'] },
    build: { rigType } as ProjectDoc['build'],
  };
}

function makeSmartDustbinDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'test-smart-dustbin',
    meta: { name: 'Smart Dustbin', ownerId: 'test', createdAt: TS, updatedAt: TS, rev: 1 },
    catalogVersion: catalog.version,
    components: {
      uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 10], rotation: [0, 0, 0, 1] } },
      sr04: { id: 'sr04', partId: 'hc-sr04', transform: { position: [55, 0, 90], rotation: [0, 0, 0, 1] } },
      lid_servo: { id: 'lid_servo', partId: 'sg90-servo', transform: { position: [-45, 0, 145], rotation: [0, 0, 0, 1] } },
    },
    mates: {},
    nets: {
      'rail-5v': {
        id: 'rail-5v',
        kind: 'power',
        connections: [
          { componentId: 'uno', pinId: '5V' },
          { componentId: 'sr04', pinId: 'VCC' },
          { componentId: 'lid_servo', pinId: 'VCC' },
        ],
      },
      gnd: {
        id: 'gnd',
        kind: 'ground',
        connections: [
          { componentId: 'uno', pinId: 'GND1' },
          { componentId: 'sr04', pinId: 'GND' },
          { componentId: 'lid_servo', pinId: 'GND' },
        ],
      },
      sig: {
        id: 'sig',
        kind: 'signal',
        connections: [
          { componentId: 'uno', pinId: 'D6' },
          { componentId: 'lid_servo', pinId: 'SIG' },
        ],
      },
      trig: {
        id: 'trig',
        kind: 'signal',
        connections: [
          { componentId: 'uno', pinId: 'D9' },
          { componentId: 'sr04', pinId: 'TRIG' },
        ],
      },
      echo: {
        id: 'echo',
        kind: 'signal',
        connections: [
          { componentId: 'uno', pinId: 'D10' },
          { componentId: 'sr04', pinId: 'ECHO' },
        ],
      },
    },
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', files: { 'sketch.ino': '' }, libraries: ['Servo'] },
    build: { rigType: 'smart-dustbin' } as ProjectDoc['build'],
  };
}

function makeTrafficLightDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'test-traffic-light',
    meta: { name: 'Traffic Light', ownerId: 'test', createdAt: TS, updatedAt: TS, rev: 1 },
    catalogVersion: catalog.version,
    components: {
      uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 5], rotation: [0, 0, 0, 1] } },
      ldr: { id: 'ldr', partId: 'ldr-module', transform: { position: [0, 0, 180], rotation: [0, 0, 0, 1] } },
      red: { id: 'red', partId: 'led-5mm', transform: { position: [20, 0, 150], rotation: [0, 0, 0, 1] } },
    },
    mates: {},
    nets: {
      'rail-5v': { id: 'rail-5v', kind: 'power', connections: [{ componentId: 'uno', pinId: '5V' }, { componentId: 'ldr', pinId: 'VCC' }] },
      gnd: { id: 'gnd', kind: 'ground', connections: [{ componentId: 'uno', pinId: 'GND1' }, { componentId: 'ldr', pinId: 'GND' }, { componentId: 'red', pinId: 'K' }] },
      ao: { id: 'ao', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'A0' }, { componentId: 'ldr', pinId: 'AO' }] },
    },
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', files: { 'sketch.ino': '' }, libraries: [] },
    build: { rigType: 'traffic-light' } as ProjectDoc['build'],
  };
}

function hasMujocoPython(): string | null {
  for (const py of [resolve(import.meta.dirname, '../../../backend/rl_engine/.venv/bin/python'), 'python3']) {
    const r = spawnSync(py, ['-c', 'import mujoco; print(mujoco.__version__)'], { encoding: 'utf8', timeout: 20_000 });
    if (r.status === 0) return py;
  }
  return null;
}

describe('Multi-servo and specialized rig compilation', () => {
  it('robot-dog: compiles 8 servos into 8 hinge joints, 8 position actuators, and servoJoints metadata', () => {
    const doc = makeEightServoDoc('robot-dog', 'sg90-servo');
    const m = compileDigitalTwin(doc, catalog, { generatedAt: TS });
    expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();

    expect(m.rigType).toBe('robot-dog');
    expect(m.robot.mobile).toBe(true);
    expect(m.capabilities.hasServo).toBe(true);
    expect(m.capabilities.hasUltrasonic).toBe(true);
    expect(m.robot.servos).toHaveLength(8);
    expect(m.servoJoints).toHaveLength(8);

    const hingeJoints = m.robot.joints.filter((j) => j.type === 'hinge');
    expect(hingeJoints).toHaveLength(8);
    expect(hingeJoints.map((j) => j.id)).toEqual([...EXPECTED_SERVO_IDS]);
    for (const j of hingeJoints) {
      expect(j.axis).toEqual([0, 1, 0]);
    }

    const posActs = m.robot.actuators.filter((a) => a.kind === 'position');
    expect(posActs).toHaveLength(8);
    expect(m.servoJoints!.map((sj) => sj.componentId)).toEqual([...EXPECTED_SERVO_IDS]);
    expect(m.servoJoints!.map((sj) => sj.pin)).toEqual(['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9']);
    for (const cid of Object.keys(doc.components)) {
      expect(m.robot.placements[cid]).toBeTruthy();
    }
    const ultra = m.sensors.find((s) => s.type === 'ultrasonic')!;
    expect(ultra.bodyId).toBe('chassis');
    expect(ultra.attachJointId).toBeNull();
  });

  it('rl-robot-spider: matches backend/rl_engine/spider/spider.xml joints, ranges, masses, and enables RL', () => {
    const doc = makeEightServoDoc('rl-robot-spider', 'mg90s-micro-servo');
    const m = compileDigitalTwin(doc, catalog, { generatedAt: TS });
    expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();

    expect(m.rigType).toBe('rl-robot-spider');
    expect(m.robot.mobile).toBe(true);
    expect(m.capabilities.rl).toBe(true);
    expect(m.capabilities.rlReason).toBeUndefined();
    expect(m.capabilities.hasServo).toBe(true);
    expect(m.robot.totalMassKg).toBeCloseTo(0.437, 4);
    expect(m.robot.spawnZ).toBeCloseTo(0.086, 4);

    expect(m.servoJoints).toHaveLength(8);
    expect(m.servoJoints!.map((s) => s.jointName)).toEqual([...EXPECTED_SERVO_IDS]);
    expect(m.servoJoints!.map((s) => s.actuatorName)).toEqual(EXPECTED_SERVO_IDS.map((id) => `act_${id}`));
    expect(m.servoJoints!.map((s) => s.pin)).toEqual(['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9']);
    expect(m.servoJoints!.map((s) => [s.minDeg, s.maxDeg])).toEqual([
      [60, 120],
      [55, 125],
      [60, 120],
      [55, 125],
      [60, 120],
      [55, 125],
      [60, 120],
      [55, 125],
    ]);

    expect(m.mjcf).toContain('kp="2.8"');
    expect(m.mjcf).toContain('forcerange="-0.75 0.75"');
    expect(m.mjcf).toContain('friction="1.6 0.02 0.005"');
    expect(m.mjcf).toContain('type="capsule"');
    expect(m.mjcf).not.toContain(' kv="0.6"');

    const py = hasMujocoPython();
    if (py) {
      const spiderXmlPath = resolve(import.meta.dirname, '../../../backend/rl_engine/spider/spider.xml');
      const refXml = readFileSync(spiderXmlPath, 'utf8');
      const script = `
import json, sys, mujoco, numpy as np
data = json.loads(sys.stdin.read())
m_gen = mujoco.MjModel.from_xml_string(data["gen"])
m_ref = mujoco.MjModel.from_xml_string(data["ref"])
def summary(m):
    jnames = [mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, i) for i in range(m.njnt)]
    anames = [mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_ACTUATOR, i) for i in range(m.nu)]
    return {
        "nq": int(m.nq), "nv": int(m.nv), "nu": int(m.nu),
        "mass": round(float(np.sum(m.body_mass)), 5),
        "jnames": jnames, "anames": anames,
        "ranges": [[round(float(x), 4) for x in r] for r in m.jnt_range[1:]],
        "axes": [[round(float(x), 4) for x in a] for a in m.jnt_axis[1:]],
    }
# Step 240 steps (1s) at neutral ctrl=0 to verify stability
d = mujoco.MjData(m_gen)
mujoco.mj_resetData(m_gen, d)
for _ in range(240):
    mujoco.mj_step(m_gen, d)
print(json.dumps({"gen": summary(m_gen), "ref": summary(m_ref), "z_after_1s": float(d.qpos[2]), "finite": bool(np.all(np.isfinite(d.qpos)))}))
`;
      const res = spawnSync(py, ['-c', script], { input: JSON.stringify({ gen: m.mjcf, ref: refXml }), encoding: 'utf8', timeout: 30_000 });
      expect(res.status, res.stderr).toBe(0);
      const out = JSON.parse(res.stdout);
      expect(out.gen).toEqual(out.ref);
      expect(out.finite).toBe(true);
      expect(out.z_after_1s).toBeGreaterThan(0.05);
      expect(out.z_after_1s).toBeLessThan(0.11);
    }
  });

  it('robot-dog MJCF stands upright cleanly in MuJoCo without collapsing or NaNs', () => {
    const py = hasMujocoPython();
    if (!py) return;
    const m = compileDigitalTwin(makeEightServoDoc('robot-dog', 'sg90-servo'), catalog, { generatedAt: TS });
    const script = `
import json, sys, mujoco, numpy as np
m = mujoco.MjModel.from_xml_string(sys.stdin.read())
d = mujoco.MjData(m)
mujoco.mj_resetData(m, d)
for _ in range(240):
    mujoco.mj_step(m, d)
print(json.dumps({"nq": int(m.nq), "nu": int(m.nu), "z": float(d.qpos[2]), "finite": bool(np.all(np.isfinite(d.qpos)))}))
`;
    const res = spawnSync(py, ['-c', script], { input: m.mjcf, encoding: 'utf8', timeout: 30_000 });
    expect(res.status, res.stderr).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.nq).toBe(15); // freejoint (7) + 8 hinge joints
    expect(out.nu).toBe(8);
    expect(out.finite).toBe(true);
    expect(out.z).toBeGreaterThan(0.08);
    expect(out.z).toBeLessThan(0.15);
  });

  it('smart-dustbin: compiles 1 hinged-lid servo and keeps HC-SR04 fixed on chassis', () => {
    const m = compileDigitalTwin(makeSmartDustbinDoc(), catalog, { generatedAt: TS });
    expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();
    expect(m.rigType).toBe('smart-dustbin');
    expect(m.robot.mobile).toBe(false);
    expect(m.robot.servos).toHaveLength(1);
    expect(m.servoJoints).toHaveLength(1);
    expect(m.servoJoints![0].pin).toBe('D6');
    const lidJoint = m.robot.joints.find((j) => j.id === m.robot.servos[0].jointId)!;
    expect(lidJoint.axis).toEqual([0, 1, 0]);
    const ultra = m.sensors.find((s) => s.type === 'ultrasonic')!;
    expect(ultra.bodyId).toBe('chassis');
    expect(ultra.attachJointId).toBeNull();
    // Ensure the floor never blocks the hinged lid servo from swinging freely across [-pi/2, +pi/2]
    const py = hasMujocoPython();
    if (py) {
      const script = `
import json, sys, mujoco, numpy as np
m = mujoco.MjModel.from_xml_string(sys.stdin.read())
d = mujoco.MjData(m)
mujoco.mj_resetData(m, d)
d.ctrl[0] = -np.pi / 2
for _ in range(180):
    mujoco.mj_step(m, d)
q_closed = float(d.qpos[0])
d.ctrl[0] = 0.0
for _ in range(180):
    mujoco.mj_step(m, d)
q_open = float(d.qpos[0])
d.ctrl[0] = np.pi / 2
for _ in range(180):
    mujoco.mj_step(m, d)
q_max = float(d.qpos[0])
print(json.dumps({"q_closed": q_closed, "q_open": q_open, "q_max": q_max}))
`;
      const res = spawnSync(py, ['-c', script], { input: m.mjcf, encoding: 'utf8', timeout: 30_000 });
      expect(res.status, res.stderr).toBe(0);
      const out = JSON.parse(res.stdout);
      expect(out.q_closed).toBeCloseTo(-Math.PI / 2, 1);
      expect(out.q_open).toBeCloseTo(0, 1);
      expect(out.q_max).toBeCloseTo(Math.PI / 2, 1);
    }
  });

  it('traffic-light: compiles static bench with zero servos and empty servoJoints', () => {
    const m = compileDigitalTwin(makeTrafficLightDoc(), catalog, { generatedAt: TS });
    expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();
    expect(m.rigType).toBe('traffic-light');
    expect(m.robot.mobile).toBe(false);
    expect(m.robot.servos).toHaveLength(0);
    expect(m.servoJoints).toEqual([]);
  });

  it('generic multi-servo project (no rigType) compiles ALL servos instead of dropping after servos[0]', () => {
    const doc: ProjectDoc = {
      schemaVersion: '0.1',
      id: 'generic-4-servo',
      meta: { name: '4 Servo Arm', ownerId: 'test', createdAt: TS, updatedAt: TS, rev: 1 },
      catalogVersion: catalog.version,
      components: {
        uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 5], rotation: [0, 0, 0, 1] } },
        s0: { id: 's0', partId: 'sg90-servo', transform: { position: [0, 0, 20], rotation: [0, 0, 0, 1] } },
        s1: { id: 's1', partId: 'sg90-servo', transform: { position: [30, 0, 20], rotation: [0, 0, 0, 1] } },
        s2: { id: 's2', partId: 'sg90-servo', transform: { position: [60, 0, 20], rotation: [0, 0, 0, 1] } },
        s3: { id: 's3', partId: 'sg90-servo', transform: { position: [90, 0, 20], rotation: [0, 0, 0, 1] } },
      },
      mates: {},
      nets: {
        sig0: { id: 'sig0', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D2' }, { componentId: 's0', pinId: 'SIG' }] },
        sig1: { id: 'sig1', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D3' }, { componentId: 's1', pinId: 'SIG' }] },
        sig2: { id: 'sig2', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D4' }, { componentId: 's2', pinId: 'SIG' }] },
        sig3: { id: 'sig3', kind: 'signal', connections: [{ componentId: 'uno', pinId: 'D5' }, { componentId: 's3', pinId: 'SIG' }] },
      },
      wires: {},
      firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', files: { 'sketch.ino': '' }, libraries: ['Servo'] },
    };
    const m = compileDigitalTwin(doc, catalog, { generatedAt: TS });
    expect(m.robot.servos).toHaveLength(4);
    expect(m.servoJoints).toHaveLength(4);
    expect(m.robot.joints.filter((j) => j.type === 'hinge')).toHaveLength(4);
    expect(m.robot.actuators.filter((a) => a.kind === 'position')).toHaveLength(4);
  });
});
