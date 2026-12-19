import type { PartLookup, ProjectDoc } from '@breadbox/schema';
import { pinKey, type Netlist } from '@breadbox/verifiers';
import type { MechanicalBuildResult } from './mechanical.js';
import { quatRotate } from './raycast.js';
import type { SensorDef } from './schema.js';

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function boardPinForComponentPin(netlist: Netlist, componentId: string, pinId: string): string | null {
  const rp = netlist.pins.get(pinKey({ componentId, pinId }));
  if (!rp?.netId) return null;
  const net = netlist.nets.find((n) => n.id === rp.netId);
  if (!net) return null;
  for (const p of net.pins) {
    if (!p.boardRules || p.pin.role === 'ground') continue;
    if (p.componentId === componentId && p.pin.id === pinId) continue;
    return p.pin.id;
  }
  return null;
}

export interface SensorBuildResult {
  sensors: SensorDef[];
  hasUltrasonic: boolean;
  hasImu: boolean;
}

export function buildSensors(
  doc: ProjectDoc,
  catalog: PartLookup,
  mechanical: MechanicalBuildResult,
  netlist: Netlist,
): SensorBuildResult {
  const sensors: SensorDef[] = [];
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const kindOf = (cid: string) => partOf(cid)?.behavioral?.kind ?? 'other';

  for (const [cid] of Object.entries(doc.components)) {
    const part = partOf(cid);
    if (!part) continue;
    const kind = kindOf(cid);
    const mount = mechanical.mounts[cid];

    if (kind === 'hc_sr04') {
      const m = mount ?? { bodyId: mechanical.rootBodyId, pos: [0, 0, 0.05] as [number, number, number], quat: [1, 0, 0, 0] as [number, number, number, number], rootPos: [0, 0, 0.05] as [number, number, number] };
      const p = part.behavioral?.params ?? {};
      const servoJoint = mechanical.servos[0]?.jointId ?? null;
      const onServo = m.bodyId === 'ultrasonic' && !!servoJoint;
      sensors.push({
        id: cid,
        componentId: cid,
        type: 'ultrasonic',
        bodyId: m.bodyId,
        siteName: `site_ultrasonic_${cid}`,
        pos: m.pos,
        quat: m.quat,
        params: {
          fovDeg: 15,
          rayCount: 9,
          minM: num(p.rangeMinCm, 2) / 100,
          maxM: num(p.rangeMaxCm, 400) / 100,
          noiseSigmaM: 0.004,
          latencyMs: 30,
          mount: onServo ? 'servo' : 'chassis',
          ...(onServo && servoJoint ? { attachJointId: servoJoint } : {}),
        },
        pins: {
          trig: boardPinForComponentPin(netlist, cid, 'TRIG'),
          echo: boardPinForComponentPin(netlist, cid, 'ECHO'),
        },
        attachJointId: onServo ? servoJoint : null,
      });
      continue;
    }

    if (kind === 'analog_sensor') {
      const params = part.behavioral?.params ?? {};
      const sensor = String(params.sensor ?? '');
      if (sensor === 'ir_line') {
        const m = mount ?? { bodyId: mechanical.rootBodyId, pos: [0, 0, 0.01] as [number, number, number], quat: [1, 0, 0, 0] as [number, number, number, number], rootPos: [0, 0, 0.01] as [number, number, number] };
        const off = quatRotate(m.quat, [0, 0, -0.004]);
        const sitePos: [number, number, number] = [m.pos[0] + off[0], m.pos[1] + off[1], m.pos[2] + off[2]];
        sensors.push({
          id: cid,
          componentId: cid,
          type: 'ir_line',
          bodyId: mechanical.rootBodyId,
          siteName: `site_ir_${cid}`,
          pos: sitePos,
          quat: m.quat,
          params: { threshold: 0.5, digitalHighOnDark: true },
          pins: { signal: boardPinForComponentPin(netlist, cid, 'OUT') },
        });
        continue;
      }
      if (sensor === 'mpu6050') {
        const m = mount ?? { bodyId: mechanical.rootBodyId, pos: [0, 0, 0.05] as [number, number, number], quat: [1, 0, 0, 0] as [number, number, number, number], rootPos: [0, 0, 0.05] as [number, number, number] };
        sensors.push({
          id: cid,
          componentId: cid,
          type: 'imu',
          bodyId: mechanical.rootBodyId,
          siteName: `site_imu_${cid}`,
          pos: m.pos,
          quat: m.quat,
          params: { gyroNoise: 0.01, accelNoise: 0.05 },
          pins: {},
        });
        continue;
      }
      // Generic environment sensor (soil moisture, LDR, gas, etc.)
      const signalPin = ['OUT', 'AO', 'DO', 'S', 'DQ'].map((p) => boardPinForComponentPin(netlist, cid, p)).find((p) => p !== null) ?? null;
      if (signalPin) {
        const m = mount ?? { bodyId: mechanical.rootBodyId, pos: [0, 0, 0.03] as [number, number, number], quat: [1, 0, 0, 0] as [number, number, number, number], rootPos: [0, 0, 0.03] as [number, number, number] };
        sensors.push({
          id: cid,
          componentId: cid,
          type: params.digital === true ? 'digital_env' : 'analog_env',
          bodyId: mechanical.rootBodyId,
          siteName: `site_env_${cid}`,
          pos: m.pos,
          quat: m.quat,
          params: { sensor, defaultNormalized: 0.5 },
          pins: { signal: signalPin },
        });
      }
    }
  }

  // Wheel encoders (virtual sensors derived from wheel joint velocities)
  for (const w of mechanical.wheels) {
    const placement = mechanical.placements[w.componentId];
    sensors.push({
      id: `encoder_${w.componentId}`,
      componentId: w.componentId,
      type: 'encoder',
      bodyId: mechanical.rootBodyId,
      siteName: `site_encoder_${w.componentId}`,
      pos: placement?.pos ?? [0, 0, 0],
      quat: [1, 0, 0, 0],
      params: { jointId: w.jointId, wheelComponentId: w.componentId, side: w.side, cpr: 20 },
      pins: {},
      attachJointId: w.jointId,
    });
  }

  return {
    sensors,
    hasUltrasonic: sensors.some((s) => s.type === 'ultrasonic'),
    hasImu: sensors.some((s) => s.type === 'imu'),
  };
}
