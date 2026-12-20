import type { BodyDef, DigitalTwinManifest, GeomDef, Quat, Vec3 } from './schema.js';
import { fmt, vec, xmlEscape } from './mjcf.js';

export type RobotModel = DigitalTwinManifest['robot'];

/** Quaternion (w,x,y,z) → URDF roll-pitch-yaw (radians, fixed-axis XYZ). */
export function quatToRpy(q: Quat): Vec3 {
  const [w, x, y, z] = q;
  const sinr = 2 * (w * x + y * z);
  const cosr = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinr, cosr);
  const sinp = 2 * (w * y - z * x);
  const pitch = Math.abs(sinp) >= 1 ? (Math.sign(sinp) * Math.PI) / 2 : Math.asin(sinp);
  const siny = 2 * (w * z + x * y);
  const cosy = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(siny, cosy);
  return [roll, pitch, yaw];
}

function geomInertia(g: GeomDef): { mass: number; com: Vec3; diag: Vec3 } {
  const m = g.massKg ?? 0.01;
  if (g.type === 'sphere') {
    const r = g.size[0];
    const i = (2 / 5) * m * r * r;
    return { mass: m, com: g.pos, diag: [i, i, i] };
  }
  if (g.type === 'cylinder' || g.type === 'capsule') {
    const r = g.size[0];
    let h = g.size[1] * 2;
    if (g.fromto) {
      const dx = g.fromto[3] - g.fromto[0];
      const dy = g.fromto[4] - g.fromto[1];
      const dz = g.fromto[5] - g.fromto[2];
      h = Math.hypot(dx, dy, dz);
    }
    const ixx = (m / 12) * (3 * r * r + h * h);
    const izz = 0.5 * m * r * r;
    const com: Vec3 = g.fromto
      ? [(g.fromto[0] + g.fromto[3]) / 2, (g.fromto[1] + g.fromto[4]) / 2, (g.fromto[2] + g.fromto[5]) / 2]
      : g.pos;
    return { mass: m, com, diag: [ixx, ixx, izz] };
  }
  const [hx, hy, hz] = g.size;
  return {
    mass: m,
    com: g.pos,
    diag: [(m / 12) * ((2 * hy) ** 2 + (2 * hz) ** 2), (m / 12) * ((2 * hx) ** 2 + (2 * hz) ** 2), (m / 12) * ((2 * hx) ** 2 + (2 * hy) ** 2)],
  };
}

function geomXml(g: GeomDef, tag: 'collision' | 'visual', indent: string): string {
  let shape: string;
  let pos: Vec3 = g.pos;
  let rpy: Vec3 = quatToRpy(g.quat);
  if (g.type === 'box') {
    shape = `<box size="${fmt(g.size[0] * 2)} ${fmt(g.size[1] * 2)} ${fmt(g.size[2] * 2)}"/>`;
  } else if (g.type === 'cylinder' || g.type === 'capsule') {
    if (g.fromto) {
      const dx = g.fromto[3] - g.fromto[0];
      const dy = g.fromto[4] - g.fromto[1];
      const dz = g.fromto[5] - g.fromto[2];
      const len = Math.max(Math.hypot(dx, dy, dz), 1e-4);
      pos = [(g.fromto[0] + g.fromto[3]) / 2, (g.fromto[1] + g.fromto[4]) / 2, (g.fromto[2] + g.fromto[5]) / 2];
      // Orient local +Z along (dx, dy, dz)
      const ux = dx / len;
      const uy = dy / len;
      const uz = dz / len;
      const pitch = Math.acos(Math.max(-1, Math.min(1, uz)));
      const yaw = Math.atan2(uy, ux);
      rpy = [0, pitch, yaw];
      shape = `<cylinder radius="${fmt(g.size[0])}" length="${fmt(len)}"/>`;
    } else {
      shape = `<cylinder radius="${fmt(g.size[0])}" length="${fmt(g.size[1] * 2)}"/>`;
    }
  } else {
    shape = `<sphere radius="${fmt(g.size[0])}"/>`;
  }
  return [
    `${indent}<${tag} name="${xmlEscape(g.name)}">`,
    `${indent}  <origin xyz="${vec(pos)}" rpy="${vec(rpy)}"/>`,
    `${indent}  <geometry>${shape}</geometry>`,
    `${indent}</${tag}>`,
  ].join('\n');
}

/**
 * URDF export of the compiled robot (kinematic + inertial + collision/visual).
 * Interchange format for external tools; MJCF remains the simulation model.
 */
export function manifestToUrdf(robot: RobotModel, robotName = 'breadbox_robot'): string {
  const lines: string[] = [];
  lines.push('<?xml version="1.0"?>');
  lines.push(`<robot name="${xmlEscape(robotName)}">`);

  const byId = new Map<string, BodyDef>();
  for (const b of robot.bodies) byId.set(b.id, b);

  // Links
  for (const b of robot.bodies) {
    lines.push(`  <link name="${xmlEscape(b.id)}">`);
    let inertial: { mass: number; com: Vec3; diag: Vec3 };
    if (b.inertial) {
      inertial = { mass: b.inertial.massKg, com: b.inertial.pos, diag: b.inertial.diagInertia };
    } else {
      // composite from geoms
      let m = 0;
      const com: Vec3 = [0, 0, 0];
      const parts = b.geoms.map((g) => geomInertia(g));
      for (const p of parts) {
        m += p.mass;
        com[0] += p.mass * p.com[0];
        com[1] += p.mass * p.com[1];
        com[2] += p.mass * p.com[2];
      }
      if (m > 0) {
        com[0] /= m;
        com[1] /= m;
        com[2] /= m;
      } else {
        m = 0.001;
      }
      const diag: Vec3 = [0, 0, 0];
      for (const p of parts) {
        const dx = p.com[0] - com[0];
        const dy = p.com[1] - com[1];
        const dz = p.com[2] - com[2];
        diag[0] += p.diag[0] + p.mass * (dy * dy + dz * dz);
        diag[1] += p.diag[1] + p.mass * (dx * dx + dz * dz);
        diag[2] += p.diag[2] + p.mass * (dx * dx + dy * dy);
      }
      inertial = { mass: m, com, diag };
    }
    lines.push('    <inertial>');
    lines.push(`      <origin xyz="${vec(inertial.com)}" rpy="0 0 0"/>`);
    lines.push(`      <mass value="${fmt(inertial.mass)}"/>`);
    lines.push(`      <inertia ixx="${fmt(Math.max(inertial.diag[0], 1e-6))}" ixy="0" ixz="0" iyy="${fmt(Math.max(inertial.diag[1], 1e-6))}" iyz="0" izz="${fmt(Math.max(inertial.diag[2], 1e-6))}"/>`);
    lines.push('    </inertial>');
    for (const g of b.geoms) lines.push(geomXml(g, 'visual', '    '));
    for (const g of b.geoms) lines.push(geomXml(g, 'collision', '    '));
    lines.push('  </link>');
  }

  // Joints
  const jointByBody = new Map<string, RobotModel['joints'][number]>();
  for (const j of robot.joints) jointByBody.set(j.bodyId, j);
  let jIdx = 0;
  for (const b of robot.bodies) {
    if (b.parent === null) continue;
    const parent = byId.get(b.parent);
    if (!parent) continue;
    const j = jointByBody.get(b.id);
    const rpy = quatToRpy(b.quat);
    const name = j && j.type === 'hinge' ? j.id : `${b.id}_fixed`;
    let type = 'fixed';
    let limit = '';
    let axis = '';
    if (j && j.type === 'hinge') {
      if (j.range) {
        type = 'revolute';
        limit = `\n      <limit lower="${fmt(j.range[0])}" upper="${fmt(j.range[1])}" effort="${fmt(50)}" velocity="${fmt(100)}"/>`;
      } else {
        type = 'continuous';
      }
      axis = `\n      <axis xyz="${vec(j.axis)}"/>`.replace('xyz', 'xyz');
    }
    lines.push(`  <joint name="${xmlEscape(name)}" type="${type}">`);
    lines.push(`      <parent link="${xmlEscape(b.parent)}"/>`);
    lines.push(`      <child link="${xmlEscape(b.id)}"/>`);
    lines.push(`      <origin xyz="${vec(b.pos)}" rpy="${vec(rpy)}"/>`);
    if (axis) lines.push(axis.trimEnd());
    if (limit) lines.push(limit.trimEnd());
    lines.push('  </joint>');
    jIdx++;
  }
  if (jIdx === 0) {
    // no joints: still valid URDF (single link)
  }
  lines.push('</robot>');
  return lines.join('\n') + '\n';
}
