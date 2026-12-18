import { buildMjcf, mulberry32, type ArenaSpec, type DigitalTwinManifest } from '@breadbox/digital-twin';

export interface RandomizationScales {
  mass: number;
  friction: number;
  torque: number;
  noise: number;
}

/**
 * Domain Randomization Preview: mass ±10%, floor/obstacle friction ±25%,
 * motor torque ±15% (mirrors the backend RL trainer's randomization ranges).
 * Returns a modified manifest whose embedded MJCF is recompiled accordingly.
 */
export function randomizeTwin(
  base: DigitalTwinManifest,
  arena: ArenaSpec,
  seed: number,
): { manifest: DigitalTwinManifest; scales: RandomizationScales } {
  const rng = mulberry32(seed >>> 0 || 1);
  const scales: RandomizationScales = {
    mass: 1 + (rng() * 0.2 - 0.1),
    friction: 1 + (rng() * 0.5 - 0.25),
    torque: 1 + (rng() * 0.3 - 0.15),
    noise: 1 + rng() * 0.5,
  };
  const robot = structuredClone(base.robot);
  for (const b of robot.bodies) {
    b.massKg *= scales.mass;
    if (b.inertial) {
      b.inertial.massKg *= scales.mass;
      b.inertial.diagInertia = [b.inertial.diagInertia[0] * scales.mass, b.inertial.diagInertia[1] * scales.mass, b.inertial.diagInertia[2] * scales.mass];
    }
    for (const g of b.geoms) if (g.massKg !== undefined) g.massKg *= scales.mass;
  }
  for (const a of robot.actuators) {
    a.ctrlRange = [a.ctrlRange[0] * scales.torque, a.ctrlRange[1] * scales.torque];
    a.forceRange = [a.forceRange[0] * scales.torque, a.forceRange[1] * scales.torque];
  }
  for (const m of robot.motors) {
    m.electrical.ktNmPerA *= scales.torque;
    m.electrical.stallTorqueNm *= scales.torque;
  }
  const randArena: ArenaSpec = structuredClone(arena);
  randArena.ground.friction = Math.max(0.15, randArena.ground.friction * scales.friction);
  for (const p of randArena.patches) p.friction = Math.max(0.1, p.friction * scales.friction);
  for (const o of randArena.obstacles) if (o.friction !== undefined) o.friction = Math.max(0.1, o.friction * scales.friction);
  const modelName = `breadbox_${(base.meta.name || base.meta.projectId).replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;
  const manifest: DigitalTwinManifest = {
    ...base,
    robot,
    arena: randArena,
    mjcf: buildMjcf(robot, randArena, modelName),
  };
  return { manifest, scales };
}
