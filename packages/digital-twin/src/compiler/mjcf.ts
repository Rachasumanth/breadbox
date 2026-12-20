import type { ArenaSpec, BodyDef, DigitalTwinManifest, GeomDef, Quat, Vec3 } from './schema.js';
import { obstacleQuat } from './arena.js';

export type RobotModel = DigitalTwinManifest['robot'];

export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
}

export function vec(v: readonly number[]): string {
  return v.map(fmt).join(' ');
}

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function hexToRgba(hex: string | undefined, alpha = 1): string {
  const h = (hex ?? '#999999').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '9').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return `${fmt(r)} ${fmt(g)} ${fmt(b)} ${fmt(alpha)}`;
}

function geomSize(g: GeomDef): string {
  if (g.type === 'box') return vec(g.size);
  if (g.type === 'capsule') return g.fromto ? vec([g.size[0]]) : vec([g.size[0], g.size[1]]);
  if (g.type === 'cylinder') return vec([g.size[0], g.size[1]]);
  return vec([g.size[0]]);
}

function geomAttrs(g: GeomDef, includeMass: boolean): string {
  const parts = [`name="${xmlEscape(g.name)}"`, `type="${g.type}"`];
  if (g.fromto) {
    parts.push(`fromto="${vec(g.fromto)}"`, `size="${geomSize(g)}"`);
  } else {
    parts.push(`pos="${vec(g.pos)}"`, `quat="${vec(g.quat)}"`, `size="${geomSize(g)}"`);
  }
  if (includeMass && g.massKg !== undefined) parts.push(`mass="${fmt(g.massKg)}"`);
  if (g.frictionVec !== undefined) parts.push(`friction="${vec(g.frictionVec)}"`);
  else if (g.friction !== undefined) parts.push(`friction="${fmt(g.friction)} 0.005 0.0001"`);
  if (g.priority !== undefined) parts.push(`priority="${g.priority}"`);
  if (g.contype !== undefined) parts.push(`contype="${g.contype}"`);
  if (g.conaffinity !== undefined) parts.push(`conaffinity="${g.conaffinity}"`);
  if (g.group !== undefined) parts.push(`group="${g.group}"`);
  if (g.rgba !== undefined) parts.push(`rgba="${xmlEscape(g.rgba)}"`);
  else if (g.role === 'chassis_placeholder') parts.push(`rgba="0 0 0 0"`);
  parts.push(`condim="3"`, `solimp="0.9 0.95 0.001"`, `solref="0.02 1"`);
  return parts.join(' ');
}

function bodyXml(b: BodyDef, childrenOf: Map<string, BodyDef[]>, jointByBody: Map<string, DigitalTwinManifest['robot']['joints'][number]>, indent: string): string {
  const lines: string[] = [];
  lines.push(`${indent}<body name="${xmlEscape(b.id)}" pos="${vec(b.pos)}" quat="${vec(b.quat)}">`);
  const j = jointByBody.get(b.id);
  const i1 = indent + '  ';
  if (j?.type === 'free') {
    lines.push(`${i1}<freejoint name="${xmlEscape(j.id)}"/>`);
  } else if (j?.type === 'hinge') {
    const range = j.range ? ` range="${fmt(j.range[0])} ${fmt(j.range[1])}"` : '';
    const arm = j.armature ? ` armature="${fmt(j.armature)}"` : '';
    lines.push(`${i1}<joint name="${xmlEscape(j.id)}" type="hinge" axis="${vec(j.axis)}"${range} damping="${fmt(j.damping)}" frictionloss="${fmt(j.frictionloss)}"${arm}/>`);
  }
  if (b.inertial) {
    lines.push(`${i1}<inertial pos="${vec(b.inertial.pos)}" mass="${fmt(b.inertial.massKg)}" diaginertia="${vec(b.inertial.diagInertia)}"/>`);
  }
  const includeMass = !b.inertial;
  for (const g of b.geoms) {
    // Robot geoms collide with the world (contype 1) but not with each other (robot self-collision off).
    lines.push(`${i1}<geom ${geomAttrs(g, includeMass)}/>`);
  }
  for (const s of b.sites) {
    lines.push(`${i1}<site name="${xmlEscape(s.name)}" pos="${vec(s.pos)}" quat="${vec(s.quat)}" size="0.005" rgba="1 0.35 0 1"/>`);
  }
  for (const child of childrenOf.get(b.id) ?? []) {
    lines.push(bodyXml(child, childrenOf, jointByBody, i1));
  }
  lines.push(`${indent}</body>`);
  return lines.join('\n');
}

/**
 * Build the canonical MuJoCo XML for a compiled robot + arena.
 * The client worker and the backend RL trainer both consume this exact model
 * (the backend uses `manifest.mjcf` verbatim; arena edits in the browser call
 * this same pure function to recompile).
 */
export function buildMjcf(robot: RobotModel, arena: ArenaSpec, modelName = 'breadbox_robot'): string {
  const lines: string[] = [];
  lines.push(`<mujoco model="${xmlEscape(modelName)}">`);
  lines.push('  <compiler angle="radian" autolimits="true"/>');
  lines.push(
    `  <option timestep="0.0041666667" gravity="${vec(arena.gravity)}" integrator="implicitfast" iterations="20" solver="Newton" cone="pyramidal"/>`,
  );
  lines.push('  <default>');
  lines.push('    <geom contype="2" conaffinity="1" condim="3" solimp="0.9 0.95 0.001" solref="0.02 1"/>');
  lines.push('    <joint damping="0.0005" frictionloss="0.002"/>');
  lines.push('  </default>');
  lines.push('  <worldbody>');
  // Ground plane
  lines.push(
    `    <geom name="floor" type="plane" size="8 8 0.1" priority="1" friction="${fmt(arena.ground.friction)} 0.005 0.0001" rgba="${hexToRgba(arena.ground.color)}" contype="1" conaffinity="3"/>`,
  );
  // Ground patches (thin boxes on top of the floor, higher friction priority)
  for (const p of arena.patches) {
    const q: Quat = [Math.cos((p.yaw ?? 0) / 2), 0, 0, Math.sin((p.yaw ?? 0) / 2)];
    lines.push(
      `    <geom name="patch_${xmlEscape(p.id)}" type="box" pos="${fmt(p.position[0])} ${fmt(p.position[1])} 0.0002" quat="${vec(q)}" size="${fmt(p.size[0] / 2)} ${fmt(p.size[1] / 2)} 0.0002" priority="2" friction="${fmt(p.friction)} 0.005 0.0001" rgba="${hexToRgba(p.color)}" contype="1" conaffinity="3"/>`,
    );
  }
  // Obstacles
  for (const o of arena.obstacles) {
    const q = obstacleQuat(o);
    const friction = o.friction ?? arena.ground.friction;
    const rgba = hexToRgba(o.color ?? '#CCCCCC');
    if (o.kind === 'cylinder') {
      const r = Math.max(o.size[0], o.size[1]) / 2;
      const hh = o.size[2] / 2;
      lines.push(
        `    <geom name="obs_${xmlEscape(o.id)}" type="cylinder" pos="${vec(o.position)}" quat="${vec(q)}" size="${fmt(r)} ${fmt(hh)}" priority="1" friction="${fmt(friction)} 0.005 0.0001" rgba="${rgba}" contype="1" conaffinity="3"/>`,
      );
    } else {
      lines.push(
        `    <geom name="obs_${xmlEscape(o.id)}" type="box" pos="${vec(o.position)}" quat="${vec(q)}" size="${fmt(o.size[0] / 2)} ${fmt(o.size[1] / 2)} ${fmt(o.size[2] / 2)}" priority="1" friction="${fmt(friction)} 0.005 0.0001" rgba="${rgba}" contype="1" conaffinity="3"/>`,
      );
    }
  }
  // Robot tree
  const childrenOf = new Map<string, BodyDef[]>();
  const byId = new Map<string, BodyDef>();
  for (const b of robot.bodies) byId.set(b.id, b);
  for (const b of robot.bodies) {
    if (b.parent === null) continue;
    const list = childrenOf.get(b.parent) ?? [];
    list.push(b);
    childrenOf.set(b.parent, list);
  }
  const jointByBody = new Map<string, DigitalTwinManifest['robot']['joints'][number]>();
  for (const j of robot.joints) jointByBody.set(j.bodyId, j);
  const root = byId.get(robot.rootBodyId) ?? robot.bodies.find((b) => b.parent === null);
  if (root) {
    lines.push(bodyXml(root, childrenOf, jointByBody, '    '));
  }
  lines.push('  </worldbody>');
  // Actuators
  lines.push('  <actuator>');
  for (const a of robot.actuators) {
    if (a.kind === 'motor') {
      lines.push(
        `    <motor name="${xmlEscape(a.id)}" joint="${xmlEscape(a.jointId)}" gear="${fmt(a.gear)}" ctrllimited="true" ctrlrange="${vec(a.ctrlRange)}" forcerange="${vec(a.forceRange)}"/>`,
      );
    } else {
      const kvAttr = a.kv === 0 ? '' : ` kv="${fmt(a.kv ?? 0.6)}"`;
      lines.push(
        `    <position name="${xmlEscape(a.id)}" joint="${xmlEscape(a.jointId)}" gear="${fmt(a.gear)}" kp="${fmt(a.kp ?? 20)}"${kvAttr} ctrllimited="true" ctrlrange="${vec(a.ctrlRange)}" forcerange="${vec(a.forceRange)}"/>`,
      );
    }
  }
  lines.push('  </actuator>');
  lines.push('</mujoco>');
  return lines.join('\n') + '\n';
}

/** Convenience for callers holding a full manifest. */
export function manifestMjcf(manifest: Pick<DigitalTwinManifest, 'robot' | 'arena' | 'meta'>): string {
  return buildMjcf(manifest.robot, manifest.arena, `breadbox_${manifest.meta.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`);
}
