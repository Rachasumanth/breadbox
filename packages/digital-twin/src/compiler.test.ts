import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES, getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  ElectricalSolver,
  arenaToColliders,
  buildMjcf,
  castIrLine,
  castUltrasonic,
  compileDigitalTwin,
  defaultArena,
  defaultUltrasonicParams,
  digitalTwinManifestSchema,
  lineArena,
  manifestToUrdf,
  rampObstacle,
  raycastArena,
  recompileArena,
  steadyState,
  surfaceAt,
  type DigitalTwinManifest,
} from './index.js';

const TS = '2026-12-18T00:00:00.000Z';
const compile = (doc: ProjectDoc, opts: Parameters<typeof compileDigitalTwin>[2] = {}) =>
  compileDigitalTwin(doc, catalog, { generatedAt: TS, ...opts });

function brokenRoverDoc(): ProjectDoc {
  const doc = structuredClone(getTemplate('obstacle-rover')!);
  delete doc.nets.vin;
  for (const net of Object.values(doc.nets)) net.connections = net.connections.filter((c) => c.componentId !== 'battery');
  doc.nets['rail-5v'].connections.push({ componentId: 'driver', pinId: '12V' });
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (w.netId === 'vin' || w.from.componentId === 'battery' || w.to.componentId === 'battery') delete doc.wires[wid];
  }
  return doc;
}

function hasPythonMujoco(): boolean {
  const r = spawnSync('python3', ['-c', 'import mujoco; print(mujoco.__version__)'], { encoding: 'utf8', timeout: 20_000 });
  return r.status === 0;
}

describe('Digital Twin Compiler — canonical manifest', () => {
  it('compiles all templates to a schema-valid manifest with MJCF + URDF', () => {
    for (const doc of TEMPLATES) {
      const m = compile(doc);
      expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();
      expect(m.schemaVersion).toBe('breadbox.digital-twin/0.1');
      expect(m.mjcf).toContain('<mujoco');
      expect(m.urdf).toContain('<robot');
      expect(m.robot.totalMassKg).toBeGreaterThan(0);
      expect(m.robot.placements).toBeTruthy();
      for (const cid of Object.keys(doc.components)) {
        expect(m.robot.placements[cid], `${doc.id} placement for ${cid}`).toBeTruthy();
      }
    }
  });

  it('obstacle rover: 2 driven wheels, caster, servo pan with ultrasonic on the rotating child joint', () => {
    const m = compile(getTemplate('obstacle-rover')!);
    expect(m.robot.kind).toBe('mobile_rover');
    expect(m.robot.mobile).toBe(true);
    expect(m.robot.wheels.map((w) => w.side).sort()).toEqual(['left', 'right']);
    expect(m.robot.wheels[0].trackM).toBeCloseTo(0.155, 3);
    expect(m.robot.totalMassKg).toBeGreaterThan(0.28);
    expect(m.robot.totalMassKg).toBeLessThan(0.36);
    expect(m.robot.bodies.some((b) => b.id === 'caster')).toBe(true);

    const servo = m.robot.servos[0];
    expect(servo.componentId).toBe('servo');
    expect(servo.signalPin).toBe('D3');
    expect(servo.supplyNetId).toBe('rail-5v');

    const ultra = m.sensors.find((s) => s.type === 'ultrasonic')!;
    expect(ultra.bodyId).toBe('ultrasonic');
    expect(ultra.attachJointId).toBe(servo.jointId);
    expect(ultra.pins).toEqual({ trig: 'D10', echo: 'D12' });
    const ultraBody = m.robot.bodies.find((b) => b.id === 'ultrasonic')!;
    expect(ultraBody.parent).toBe(`servo_${servo.componentId}`);
    expect(ultraBody.sites[0].name).toBe('site_ultrasonic_ultrasonic');
    // joint sits on the servo body and is a position actuator
    const panJoint = m.robot.joints.find((j) => j.id === servo.jointId)!;
    expect(panJoint.bodyId).toBe(`servo_${servo.componentId}`);
    expect(panJoint.axis).toEqual([0, 0, 1]);
    const act = m.robot.actuators.find((a) => a.id === servo.actuatorId)!;
    expect(act.kind).toBe('position');
    expect(act.forceRange[1]).toBeCloseTo(0.176, 3);
  });

  it('obstacle rover: motor driver channels, battery pack, regulator, capacitor and electrical loads', () => {
    const m = compile(getTemplate('obstacle-rover')!);
    const el = m.electrical;
    expect(el.board?.componentId).toBe('uno');
    expect(el.board?.mainRailNetId).toBe('rail-5v');
    expect(el.board?.brownoutV).toBe(4.3);

    const left = m.robot.motors.find((x) => x.id === 'motor-left')!;
    const right = m.robot.motors.find((x) => x.id === 'motor-right')!;
    expect(left.driverId).toBe('driver');
    expect(left.channel).toBe('A');
    expect(left.pins).toEqual({ in1: 'D6', in2: 'D7', en: 'D5' });
    expect(right.channel).toBe('B');
    expect(right.pins).toEqual({ in1: 'D8', in2: 'D4', en: 'D11' });
    expect(left.supplyNetId).toBe('vin');
    expect(left.electrical.ktNmPerA).toBeCloseTo(0.0975, 5);
    expect(left.electrical.wheelRadiusM).toBeCloseTo(0.0325, 4);

    expect(el.sources).toHaveLength(1);
    const bat = el.sources[0];
    expect(bat.id).toBe('battery');
    expect(bat.vocV).toBe(8.4);
    expect(bat.rintOhm).toBe(0.15);
    expect(bat.capacityMah).toBe(2500);
    // OCV curve is a 2S pack curve (full 8.4 V, empty 6.2 V)
    expect(bat.ocvCurve[bat.ocvCurve.length - 1]).toEqual([1, 8.4]);
    expect(bat.ocvCurve[0][1]).toBeCloseTo(6.2, 2);

    expect(el.regulators).toHaveLength(1);
    const reg = el.regulators[0];
    expect(reg.kind).toBe('linear');
    expect(reg.inputSourceId).toBe('battery');
    expect(reg.outputNetId).toBe('rail-5v');
    expect(reg.outputV).toBe(5);
    expect(reg.maxCurrentA).toBe(0.5);
    expect(reg.brownoutV).toBe(4.3);
    expect(reg.capacitanceF).toBeCloseTo(470e-6, 8);

    const drv = el.drivers[0];
    expect(drv.type).toBe('l298n');
    expect(drv.dropV).toBe(2);
    expect(drv.supplyNetId).toBe('vin');

    // static loads: Uno MCU idle + HC-SR04 on the 5V rail
    expect(el.loads.find((l) => l.componentId === 'uno')?.currentA).toBeCloseTo(0.05, 6);
    expect(el.loads.find((l) => l.componentId === 'ultrasonic')?.currentA).toBeCloseTo(0.015, 6);
    expect(el.wiringFaults).toHaveLength(0);
    expect(m.capabilities).toMatchObject({ firmwareLoop: true, rl: true, mobile: true, hasServo: true, hasUltrasonic: true });
    expect(m.capabilities.sensors).toContain('ultrasonic');
  });

  it('line follower: IR line sensors on the underside with digital OUT pins wired to D2/D3', () => {
    const m = compile(getTemplate('line-follower')!);
    const irs = m.sensors.filter((s) => s.type === 'ir_line');
    expect(irs).toHaveLength(2);
    expect(irs.map((s) => s.pins.signal).sort()).toEqual(['D2', 'D3']);
    for (const s of irs) expect(s.pos[2]).toBeLessThan(0);
    expect(m.sensors.filter((s) => s.type === 'encoder')).toHaveLength(2);
    expect(m.robot.servos).toHaveLength(0);
  });

  it('static bench templates compile as non-mobile twins with implicit USB power', () => {
    const m = compile(getTemplate('weather-station')!);
    expect(m.robot.kind).toBe('static_bench');
    expect(m.robot.mobile).toBe(false);
    expect(m.robot.joints.some((j) => j.type === 'free')).toBe(false);
    expect(m.capabilities.rl).toBe(false);
    expect(m.electrical.wiringFaults.some((f) => f.code === 'IMPLICIT_USB_POWER')).toBe(true);
    expect(m.electrical.regulators[0].kind).toBe('usb');
  });

  it('ESP32 template: 3.3 V rail regulator and no in-browser firmware loop', () => {
    const weather = compile(getTemplate('esp32-weather-station')!);
    expect(weather.electrical.board?.mainRailId).toBe('3V3');
    expect(weather.electrical.regulators[0].outputV).toBe(3.3);
    expect(weather.electrical.regulators[0].brownoutV).toBe(3);
    expect(weather.electrical.board?.mainRailNetId).toBe('rail-3v3');
    const blink = compile(getTemplate('esp32-blink-button')!);
    expect(blink.capabilities.firmwareLoop).toBe(false);
    expect(blink.electrical.regulators).toHaveLength(0); // 3V3 pin is not wired in this template
  });
});

describe('Broken rover wiring — real electrical faults', () => {
  it('detects motor power on the 5V logic rail and builds an implicit USB regulator', () => {
    const m = compile(brokenRoverDoc());
    const fault = m.electrical.wiringFaults.find((f) => f.code === 'MOTOR_POWER_ON_LOGIC_RAIL');
    expect(fault).toBeTruthy();
    expect(fault!.severity).toBe('error');
    const reg = m.electrical.regulators[0];
    expect(reg.kind).toBe('usb');
    expect(reg.outputNetId).toBe('rail-5v');
    expect(m.robot.motors.every((x) => x.supplyNetId === 'rail-5v')).toBe(true);
  });

  it('browns out the 5V rail under motor load (< 4.3 V), while the healthy rover stays stable', () => {
    const healthy = compile(getTemplate('obstacle-rover')!);
    const broken = compile(brokenRoverDoc());
    const cmd = {
      motors: { 'motor-left': { duty: 0.667 }, 'motor-right': { duty: 0.667 } },
      wheels: { 'motor-left': 0, 'motor-right': 0 },
      servos: { servo: { targetDeg: 90, actualDeg: 90 } },
    };
    const h = steadyState(healthy, cmd, { seconds: 0.25 });
    const b = steadyState(broken, cmd, { seconds: 0.25 });
    expect(h.brownout).toBe(false);
    expect(h.rails['rail-5v'].voltageV).toBeGreaterThan(4.8);
    expect(h.motors['motor-left'].torqueNm).toBeGreaterThan(0.02);
    expect(b.brownout).toBe(true);
    expect(b.rails['rail-5v'].voltageV).toBeLessThan(4.3);
    expect(b.rails['rail-5v'].currentA).toBeGreaterThan(0.5);
    expect(b.rails['rail-5v'].brownoutV).toBe(4.3);
  });
});

describe('Electrical solver — coupled electromechanical behaviour', () => {
  const rover = compile(getTemplate('obstacle-rover')!);
  const baseCmd = {
    motors: { 'motor-left': { duty: 0.667 }, 'motor-right': { duty: 0.667 } },
    wheels: { 'motor-left': 15, 'motor-right': 15 },
    servos: { servo: { targetDeg: 90, actualDeg: 90 } },
  };

  it('healthy rover: battery sag from Rint, stable 5V rail, running motor current and torque', () => {
    const o = steadyState(rover, baseCmd, { seconds: 0.5, initialSoc: 0.85 });
    // OCV(0.85) ≈ 8.06 V; I ≈ 0.84 A × 0.15 Ω → ~0.13 V sag
    expect(o.batteryV).toBeGreaterThan(7.85);
    expect(o.batteryV).toBeLessThan(8.06);
    expect(o.batteryCurrentA).toBeGreaterThan(0.6);
    expect(o.batteryCurrentA).toBeLessThan(1.0);
    expect(o.rails['rail-5v'].voltageV).toBeGreaterThan(4.8);
    expect(o.rails['rail-5v'].brownout).toBe(false);
    const m = o.motors['motor-left'];
    // V_applied = 0.667 × (Vbat − 2 V) ≈ 4.0 V; back-EMF = 0.0975 × 15 = 1.46 V → I ≈ 0.33 A
    expect(m.emfV).toBeCloseTo(1.4625, 3);
    expect(m.currentA).toBeGreaterThan(0.25);
    expect(m.currentA).toBeLessThan(0.45);
    expect(m.torqueNm).toBeCloseTo(0.0975 * m.currentA, 6);
    expect(m.stalled).toBe(false);
  });

  it('stall (wheel blocked, ω = 0) draws a real current spike and higher torque; battery sags further', () => {
    const running = steadyState(rover, baseCmd, { seconds: 0.3 });
    const stalled = steadyState(rover, { ...baseCmd, wheels: { 'motor-left': 0, 'motor-right': 0 } }, { seconds: 0.3 });
    expect(stalled.motors['motor-left'].currentA).toBeGreaterThan(running.motors['motor-left'].currentA * 1.4);
    expect(stalled.batteryCurrentA).toBeGreaterThan(running.batteryCurrentA * 1.3);
    expect(stalled.batteryV).toBeLessThan(running.batteryV);
    expect(stalled.motors['motor-left'].stalled).toBe(true);
    expect(stalled.brownout).toBe(false); // 2S pack + L298N on VIN survives a stall
  });

  it('back-EMF: at the same duty, a faster-spinning wheel draws less current', () => {
    const slow = steadyState(rover, { ...baseCmd, wheels: { 'motor-left': 5, 'motor-right': 5 } }, { seconds: 0.2 });
    const fast = steadyState(rover, { ...baseCmd, wheels: { 'motor-left': 35, 'motor-right': 35 } }, { seconds: 0.2 });
    expect(fast.motors['motor-left'].currentA).toBeLessThan(slow.motors['motor-left'].currentA);
    expect(fast.batteryCurrentA).toBeLessThan(slow.batteryCurrentA);
  });

  it('battery genuinely drains over time; lower SoC lowers OCV and terminal voltage', () => {
    const solver = new ElectricalSolver(rover, { initialSoc: 0.85 });
    const cmd = { ...baseCmd, wheels: { 'motor-left': 20, 'motor-right': 20 } };
    let out = solver.step(1 / 240, cmd);
    const soc0 = out.soc;
    for (let i = 0; i < 240; i++) out = solver.step(1 / 240, cmd);
    expect(out.soc).toBeLessThan(soc0);
    expect(soc0 - out.soc).toBeGreaterThan(1e-6);
    const low = steadyState(rover, cmd, { seconds: 0.2, initialSoc: 0.1 });
    const high = steadyState(rover, cmd, { seconds: 0.2, initialSoc: 0.95 });
    expect(low.batteryV).toBeLessThan(high.batteryV - 0.5);
  });

  it('a 9V PP3 pack sags far more under stall than the 2S 18650 pack', () => {
    const weakDoc = structuredClone(getTemplate('line-follower')!);
    weakDoc.components.battery.partId = 'battery-9v-pp3';
    const weak = compile(weakDoc);
    const cmd = {
      motors: { 'motor-left': { duty: 1 }, 'motor-right': { duty: 1 } },
      wheels: { 'motor-left': 0, 'motor-right': 0 },
    };
    const pp3 = steadyState(weak, cmd, { seconds: 0.3 });
    const li = steadyState(compile(getTemplate('line-follower')!), cmd, { seconds: 0.3 });
    expect(pp3.batteryV).toBeLessThan(li.batteryV - 1.2);
    expect(pp3.batteryCurrentA).toBeGreaterThan(1.2);
  });

  it('a mechanically stalled servo browning out the 5V rail is real (foldback regulator)', () => {
    const cmd = { ...baseCmd, wheels: { 'motor-left': 20, 'motor-right': 20 }, servos: { servo: { targetDeg: 135, actualDeg: 90, stalled: true } } };
    const stalled = steadyState(rover, cmd, { seconds: 0.3 });
    expect(stalled.rails['rail-5v'].voltageV).toBeLessThan(4.3);
    expect(stalled.brownout).toBe(true);
    const moving = steadyState(rover, { ...cmd, servos: { servo: { targetDeg: 110, actualDeg: 90 } } }, { seconds: 0.3 });
    expect(moving.brownout).toBe(false);
  });

  it('relay-switched pump draws from its own 5V source (plant waterer)', () => {
    const plant = compile(getTemplate('plant-waterer')!);
    const off = steadyState(plant, { relays: { relay: false }, pumps: { pump: false } }, { seconds: 0.2 });
    const on = steadyState(plant, { relays: { relay: true }, pumps: { pump: true } }, { seconds: 0.2 });
    expect(on.pumps.pump.currentA).toBeGreaterThan(0);
    expect(off.pumps.pump.currentA).toBe(0);
    const srcOff = off.sources['pump-psu'].currentA;
    const srcOn = on.sources['pump-psu'].currentA;
    expect(srcOn).toBeGreaterThan(srcOff + 0.2);
    // relay coil draws on the Uno 5V rail
    expect(on.rails['rail-5v'].currentA).toBeGreaterThan(off.rails['rail-5v'].currentA + 0.05);
  });
});

describe('Raycast sensors against real 3D arena geometry', () => {
  it('ultrasonic cone measures the actual wall distance (front face at x = 0.92 m)', () => {
    const arena = defaultArena();
    const p = { ...defaultUltrasonicParams(), noiseSigmaM: 0, rayCount: 9 };
    const origin: [number, number, number] = [0.2, 0, 0.15];
    const r = castUltrasonic(arena, origin, [1, 0, 0, 0], p);
    expect(r.hit).toBe(true);
    expect(r.colliderId).toBe('wall-ahead');
    expect(r.distanceM).toBeCloseTo(0.72, 2);
    // moving closer reduces the reading
    const closer = castUltrasonic(arena, [0.6, 0, 0.15], [1, 0, 0, 0], p);
    expect(closer.distanceM).toBeCloseTo(0.32, 2);
  });

  it('ultrasonic ignores the floor and reports max range when nothing is in the cone', () => {
    const arena = defaultArena();
    arena.obstacles = [];
    const p = { ...defaultUltrasonicParams(), noiseSigmaM: 0 };
    const r = castUltrasonic(arena, [0, 0, 0.09], [1, 0, 0, 0], p);
    expect(r.hit).toBe(false);
    expect(r.distanceM).toBe(p.maxM);
  });

  it('rotating the sensor (servo pan) changes what the cone sees', () => {
    const arena = defaultArena();
    const p = { ...defaultUltrasonicParams(), noiseSigmaM: 0, rayCount: 1 };
    const origin: [number, number, number] = [0.38, 0, 0.12];
    const straight = castUltrasonic(arena, origin, [1, 0, 0, 0], p);
    expect(straight.colliderId).toBe('wall-ahead');
    expect(straight.distanceM).toBeCloseTo(0.54, 2);
    // yaw +90° (left, +Y): the cylinder at (0.38, -0.4) is on the right; +Y is open
    const leftQuat: [number, number, number, number] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    const left = castUltrasonic(arena, origin, leftQuat, p);
    expect(left.hit).toBe(false);
    // yaw -90° (right, -Y): hits the cylinder at y=-0.4 (radius 0.07 → edge y=-0.33)
    const rightQuat: [number, number, number, number] = [Math.SQRT1_2, 0, 0, -Math.SQRT1_2];
    const right = castUltrasonic(arena, origin, rightQuat, p);
    expect(right.hit).toBe(true);
    expect(right.colliderId).toBe('cylinder-left');
    expect(right.distanceM).toBeCloseTo(0.33, 2);
  });

  it('ramps are tilted OBBs that rays hit at the correct sloped height', () => {
    const arena = defaultArena();
    const ramp = arena.obstacles.find((o) => o.id === 'ramp')!;
    expect(ramp.kind).toBe('ramp');
    // ray straight down onto the middle of the ramp surface
    const top = ramp.position;
    const hit = raycastArena(arena, [top[0], top[1], 1], [0, 0, -1], 5, { includeGround: false });
    expect(hit.hit).toBe(true);
    expect(hit.colliderId).toBe('ramp');
    // ramp rises toward +X: a point near the high end is higher than near the low end
    const lowAnchor = rampObstacle('r', 2, 0, 0.5, 0.36, 0.3);
    const highHit = raycastArena({ ...arena, obstacles: [ramp] }, [top[0] + 0.15, top[1], 1], [0, 0, -1], 5, { includeGround: false });
    const lowHit = raycastArena({ ...arena, obstacles: [ramp] }, [top[0] - 0.15, top[1], 1], [0, 0, -1], 5, { includeGround: false });
    expect(highHit.point[2]).toBeGreaterThan(lowHit.point[2] + 0.05);
    expect(lowAnchor.tilt).toBeCloseTo(0.3, 5);
  });

  it('IR line sensors read ground patches: dark line → HIGH, tile → LOW', () => {
    const arena = lineArena();
    const params = { threshold: 0.5, digitalHighOnDark: true };
    const onLine = castIrLine(arena, [0.6, 0.0, 0.02], params);
    expect(onLine.patchId).toBe('line-center');
    expect(onLine.digital).toBe(1);
    const offLine = castIrLine(arena, [0.6, 0.2, 0.02], params);
    expect(offLine.digital).toBe(0);
    // carpet patch reflectance/friction lookup
    const surf = surfaceAt(arena, 0.35, -0.45);
    expect(surf.patchId).toBe('patch-carpet');
    expect(surf.friction).toBeCloseTo(0.95, 3);
    const gravel = surfaceAt(arena, 1.0, 0.5);
    expect(gravel.patchId).toBe('patch-gravel');
    expect(gravel.friction).toBeCloseTo(0.45, 3);
  });

  it('collider list mirrors arena obstacles (boxes, cylinders, ramps)', () => {
    const cols = arenaToColliders(defaultArena());
    expect(cols.map((c) => c.kind).sort()).toEqual(['box', 'box', 'box', 'box', 'cylinder']);
  });
});

describe('MJCF / URDF export and arena recompilation', () => {
  const mujoco = hasPythonMujoco();

  it('MJCF compiles in MuJoCo and its total mass matches the manifest', () => {
    if (!mujoco) return; // Python MuJoCo not installed in this environment
    const script = `
import json, sys, mujoco, numpy as np
out = {}
for name, xml, mass in json.loads(sys.stdin.read()):
    m = mujoco.MjModel.from_xml_string(xml)
    out[name] = {"mass": float(np.sum(m.body_mass)), "nq": int(m.nq), "nu": int(m.nu), "expected": mass}
print(json.dumps(out))
`;
    const payload = TEMPLATES_PAYLOAD();
    const res = spawnSync('python3', ['-c', script], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 60_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as Record<string, { mass: number; nq: number; nu: number; expected: number }>;
    for (const [name, v] of Object.entries(parsed)) {
      expect(Math.abs(v.mass - v.expected), `${name} mass ${v.mass} vs ${v.expected}`).toBeLessThan(2e-3);
    }
    // rover has freejoint + 2 wheel hinges + servo hinge = 10 qpos, 3 actuators
    expect(parsed['obstacle-rover'].nq).toBe(10);
    expect(parsed['obstacle-rover'].nu).toBe(3);
    expect(parsed['weather-station'].nq).toBe(0);
  });

  it('URDF is well-formed XML with links/joints for every body', () => {
    const m = compile(getTemplate('obstacle-rover')!);
    const script = `
import sys, xml.etree.ElementTree as ET, json
root = ET.fromstring(sys.stdin.read())
print(json.dumps({"name": root.tag, "links": len(root.findall('link')), "joints": len(root.findall('joint')), "types": sorted(set(j.get('type') for j in root.findall('joint')))}))
`;
    const res = spawnSync('python3', ['-c', script], { input: m.urdf, encoding: 'utf8', timeout: 30_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed).toMatchObject({ name: 'robot', links: m.robot.bodies.length, joints: m.robot.bodies.length - 1 });
    expect(parsed.types).toContain('continuous');
    expect(parsed.types).toContain('fixed');
    expect(parsed.types).toContain('revolute');
    expect(manifestToUrdf(m.robot)).toContain('wheel_motor-left_joint');
  });

  it('recompileArena hot-swaps obstacle geometry in MJCF without touching the robot/URDF', () => {
    const m = compile(getTemplate('obstacle-rover')!);
    const arena = structuredClone(m.arena);
    arena.obstacles.push({ id: 'extra-box', kind: 'box', position: [0.5, 0, 0.1], size: [0.1, 0.1, 0.2], yaw: 0, tilt: 0, friction: 0.6, color: '#ff0000' });
    const next = recompileArena(m, arena);
    expect(next.mjcf).toContain('obs_extra-box');
    expect(next.mjcf).not.toEqual(m.mjcf);
    expect(next.urdf).toBe(m.urdf);
    expect(next.robot).toEqual(m.robot);
    // buildMjcf is the same pure function used by the compiler
    expect(buildMjcf(m.robot, arena, 'x')).toContain('obs_extra-box');
    if (mujoco) {
      const res = spawnSync('python3', ['-c', 'import sys, mujoco; mujoco.MjModel.from_xml_string(sys.stdin.read()); print("ok")'], { input: next.mjcf, encoding: 'utf8', timeout: 30_000 });
      expect(res.status, res.stderr).toBe(0);
    }
  });
});

describe('Parity fixtures (shared with backend/rl_engine/tests/test_parity.py)', () => {
  it('checked-in fixtures match the current compiler output (regenerate with npm run twin:parity)', () => {
    const dir = resolve(import.meta.dirname, '../fixtures/parity');
    const pairs: Array<[string, ProjectDoc]> = [
      ['rover-manifest.json', getTemplate('obstacle-rover')!],
      ['broken-rover-manifest.json', brokenRoverDoc()],
      ['line-follower-manifest.json', getTemplate('line-follower')!],
      ['plant-waterer-manifest.json', getTemplate('plant-waterer')!],
    ];
    for (const [file, doc] of pairs) {
      const fx = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as DigitalTwinManifest;
      const live = compile(doc);
      expect(fx.meta).toEqual(live.meta);
      expect(fx.mjcf).toBe(live.mjcf);
      expect(fx.urdf).toBe(live.urdf);
      expect(fx.robot).toEqual(live.robot);
      expect(fx.sensors).toEqual(live.sensors);
      expect(fx.electrical).toEqual(live.electrical);
    }
  });
});

function TEMPLATES_PAYLOAD(): Array<[string, string, number]> {
  return TEMPLATES.map((doc) => {
    const m = compile(doc);
    return [doc.id.replace(/^tpl-/, ''), m.mjcf, m.robot.totalMassKg];
  });
}

// keep the manifest type import used for consumers
export type { DigitalTwinManifest };
