import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import { compileDigitalTwin, digitalTwinManifestSchema, quatConj, quatMul, quatRotate, type Quat } from './index.js';

const TS = '2026-12-19T00:00:00.000Z';
// True basis Rx(-90°): (x,y,z)_phys -> (x,z,-y)_three, matching fixed robotAssembly.ts.
const BASIS: Quat = [Math.SQRT1_2, -Math.SQRT1_2, 0, 0];
const BASIS_INV: Quat = quatConj(BASIS);

function physToThreeQuatXYZW(pq: Quat): [number, number, number, number] {
  const tq = quatMul(quatMul(BASIS, pq), BASIS_INV);
  return [tq[1], tq[2], tq[3], tq[0]];
}

function sameQuatUpToSign(a: readonly number[], b: readonly number[], eps = 1e-3): boolean {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return dot > 1 - eps;
}

function trafficLightTowerDoc(): ProjectDoc {
  // Three.js +90° around X: flat PCB lies vertically with local +Y pointing to +Z_three (-Y_phys).
  const rx90Three: [number, number, number, number] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  return {
    schemaVersion: '0.1',
    id: 'traffic-light-tower-test',
    meta: {
      name: 'Traffic Light Tower',
      ownerId: 'local',
      createdAt: TS,
      updatedAt: TS,
      rev: 1,
    },
    catalogVersion: catalog.version,
    components: {
      uno: {
        id: 'uno',
        partId: 'arduino-uno-r3',
        transform: { position: [30, 0, 4], rotation: [0, 0, 0, 1] },
      },
      lamp_green: {
        id: 'lamp_green',
        partId: 'rgb-led-module',
        transform: { position: [-35, 0, 120], rotation: rx90Three },
      },
      lamp_yellow: {
        id: 'lamp_yellow',
        partId: 'rgb-led-module',
        transform: { position: [-35, 0, 155], rotation: rx90Three },
      },
      lamp_red: {
        id: 'lamp_red',
        partId: 'rgb-led-module',
        transform: { position: [-35, 0, 190], rotation: rx90Three },
      },
      ldr: {
        id: 'ldr',
        partId: 'ldr-module',
        transform: { position: [-35, 0, 205], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {},
    nets: {
      vcc: {
        id: 'vcc',
        kind: 'power',
        connections: [
          { componentId: 'uno', pinId: '5V' },
          { componentId: 'ldr', pinId: 'VCC' },
        ],
      },
      gnd: {
        id: 'gnd',
        kind: 'ground',
        connections: [
          { componentId: 'uno', pinId: 'GND' },
          { componentId: 'ldr', pinId: 'GND' },
          { componentId: 'lamp_green', pinId: 'GND' },
          { componentId: 'lamp_yellow', pinId: 'GND' },
          { componentId: 'lamp_red', pinId: 'GND' },
        ],
      },
      sig_ldr: {
        id: 'sig_ldr',
        kind: 'signal',
        connections: [
          { componentId: 'uno', pinId: 'A0' },
          { componentId: 'ldr', pinId: 'AO' },
        ],
      },
    },
    wires: {},
    firmware: {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      entry: 'sketch.ino',
      files: { 'sketch.ino': 'void setup(){} void loop(){}' },
      libraries: [],
    },
    build: {
      cad: [
        {
          kind: 'enclosure',
          name: 'traffic_light_tower',
          options: { heightMm: 205 },
        },
      ],
    },
  };
}

describe('CAD tower & authored 3D transform compilation', () => {
  it('preserves vertical tower positions, rotated orientations, hasCustomCad, and placeholder plate', () => {
    const doc = trafficLightTowerDoc();
    const m = compileDigitalTwin(doc, catalog, { generatedAt: TS });
    expect(() => digitalTwinManifestSchema.parse(m)).not.toThrow();
    expect(m.robot.kind).toBe('static_bench');
    expect(m.robot.mobile).toBe(false);
    expect(m.robot.hasCustomCad).toBe(true);

    const rootBody = m.robot.bodies.find((b) => b.id === m.robot.rootBodyId)!;
    const plate = rootBody.geoms.find((g) => g.name === 'chassis_plate')!;
    expect(plate.role).toBe('chassis_placeholder');
    expect(m.mjcf).toContain('name="chassis_plate"');
    expect(m.mjcf).toContain('rgba="0 0 0 0"');

    const p = m.robot.placements;
    expect(p.uno.pos[2]).toBeLessThan(p.lamp_green.pos[2]);
    expect(p.lamp_green.pos[2]).toBeLessThan(p.lamp_yellow.pos[2]);
    expect(p.lamp_yellow.pos[2]).toBeLessThan(p.lamp_red.pos[2]);
    expect(p.lamp_red.pos[2]).toBeLessThan(p.ldr.pos[2]);

    // Exact height preservation (mm -> m + half bbox height along rotated local up)
    const unoBboxZ = catalog.get('arduino-uno-r3')!.mechanical.bbox[2] / 1000;
    const ldrBboxZ = catalog.get('ldr-module')!.mechanical.bbox[2] / 1000;
    const rgbBboxZ = catalog.get('rgb-led-module')!.mechanical.bbox[2] / 1000;
    expect(p.uno.pos[0]).toBeCloseTo(0.03, 3);
    expect(p.uno.pos[2]).toBeCloseTo(0.004 + unoBboxZ / 2, 3);
    expect(p.ldr.pos[0]).toBeCloseTo(-0.035, 3);
    expect(p.ldr.pos[2]).toBeCloseTo(0.205 + ldrBboxZ / 2, 3);

    // Rotated upright lamps: center shifts along local +Z rotated by pq (which is -Y_phys, NOT +Z_phys!)
    const rx90Three: [number, number, number, number] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    expect(sameQuatUpToSign(physToThreeQuatXYZW(p.lamp_red.quat), rx90Three)).toBe(true);
    const up = quatRotate(p.lamp_red.quat, [0, 0, rgbBboxZ / 2]);
    expect(p.lamp_red.pos[0]).toBeCloseTo(-0.035 + up[0], 3);
    expect(p.lamp_red.pos[1]).toBeCloseTo(0 + up[1], 3);
    expect(p.lamp_red.pos[2]).toBeCloseTo(0.19 + up[2], 3);
    expect(up[1]).toBeLessThan(-0.001); // local +Z rotated +90° about X_three points along +Z_three = -Y_phys

    // Sensor inherits exact authored 3D mount position on top of the tower
    const ldrSensor = m.sensors.find((s) => s.componentId === 'ldr')!;
    expect(ldrSensor.pos[2]).toBeCloseTo(p.ldr.pos[2], 3);
    expect(ldrSensor.pos[0]).toBeCloseTo(p.ldr.pos[0], 3);
  });

  it('rotates static ultrasonic site offset and quaternion to match authored 3D orientation', () => {
    const yaw90Three: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const doc: ProjectDoc = {
      schemaVersion: '0.1',
      id: 'rotated-ultra-bench',
      meta: { name: 'Rotated Ultrasonic', ownerId: 'local', createdAt: TS, updatedAt: TS, rev: 1 },
      catalogVersion: catalog.version,
      components: {
        uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
        ultra: { id: 'ultra', partId: 'hc-sr04', transform: { position: [0, 0, 150], rotation: yaw90Three } },
      },
      mates: {},
      nets: {},
      wires: {},
      firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', files: { 'sketch.ino': '' }, libraries: [] },
    };
    const m = compileDigitalTwin(doc, catalog, { generatedAt: TS });
    const ultra = m.sensors.find((s) => s.componentId === 'ultra')!;
    const pl = m.robot.placements.ultra;
    expect(pl.pos[2]).toBeGreaterThan(0.15);
    expect(sameQuatUpToSign(physToThreeQuatXYZW(pl.quat), yaw90Three)).toBe(true);
    expect(sameQuatUpToSign(physToThreeQuatXYZW(ultra.quat), yaw90Three)).toBe(true);
    // Front face (+X local) rotated +90° about +Z_phys points along +Y_phys
    expect(ultra.pos[1]).toBeGreaterThan(pl.pos[1] + 0.01);
    // Non-CAD static bench with authored 3D elevation also suppresses placeholder visual plate
    const plate = m.robot.bodies[0].geoms.find((g) => g.name === 'chassis_plate')!;
    expect(plate.role).toBe('chassis_placeholder');
    expect(m.robot.hasCustomCad).toBeUndefined();
  });

  it('leaves non-CAD mobile rovers unaffected', () => {
    const rover = compileDigitalTwin(getTemplate('obstacle-rover')!, catalog, { generatedAt: TS });
    expect(rover.robot.kind).toBe('mobile_rover');
    expect(rover.robot.mobile).toBe(true);
    expect(rover.robot.hasCustomCad).toBeUndefined();
    const plate = rover.robot.bodies[0].geoms.find((g) => g.name === 'chassis_plate')!;
    expect(plate.role).toBe('chassis');
    expect(rover.mjcf).not.toContain('rgba="0 0 0 0"');
  });
});
