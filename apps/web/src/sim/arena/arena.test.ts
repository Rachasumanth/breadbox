import { describe, expect, it } from 'vitest';
import {
  ARENA_LIMITS,
  ARENA_SCENARIO_VERSION,
  SCENARIO_PRESETS,
  cloneScenarioPreset,
  createEmptyScenario,
  exportArenaScenario,
  getScenarioPreset,
  importArenaScenario,
  placeObstacle,
  sampleActorPose,
  sampleAllActorPoses,
  sampleEnvironmentAt,
  validateArenaScenario,
  type DynamicActor,
  type EnvironmentKeyframe,
} from './arenaStore';

function expectVecClose(actual: readonly number[], expected: readonly number[], eps = 1e-4) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(actual[i]).toBeCloseTo(expected[i], Math.max(0, Math.round(-Math.log10(eps))));
  }
}

describe('sampleActorPose', () => {
  it('evaluates linear_patrol ping-pong with dwell pause deterministically', () => {
    const actor: DynamicActor = {
      id: 'patrol-1',
      shape: 'box',
      size: [0.2, 0.2, 0.2],
      baseYaw: 0.25,
      motion: {
        kind: 'linear_patrol',
        start: [0, 0, 0.1],
        end: [2, 0, 0.1],
        speedMps: 1,
        pauseS: 1,
        pingPong: true,
      },
    };
    // legS = 2, pause = 1, period = 6
    expectVecClose(sampleActorPose(actor, 0).position, [0, 0, 0.1]);
    expectVecClose(sampleActorPose(actor, 1).position, [1, 0, 0.1]);
    expectVecClose(sampleActorPose(actor, 1).velocity, [1, 0, 0]);
    expectVecClose(sampleActorPose(actor, 2.5).position, [2, 0, 0.1]);
    expectVecClose(sampleActorPose(actor, 2.5).velocity, [0, 0, 0]);
    expectVecClose(sampleActorPose(actor, 4).position, [1, 0, 0.1]);
    expectVecClose(sampleActorPose(actor, 4).velocity, [-1, 0, 0]);
    expectVecClose(sampleActorPose(actor, 5.5).position, [0, 0, 0.1]);
    expectVecClose(sampleActorPose(actor, 6).position, [0, 0, 0.1]);
    // Negative time wraps cleanly
    expectVecClose(sampleActorPose(actor, -2).position, [1, 0, 0.1]);
    expect(sampleActorPose(actor, 1).yaw).toBeCloseTo(0.25);
  });

  it('evaluates one-way linear_patrol and handles degenerate zero speed/distance', () => {
    const oneWay: DynamicActor = {
      id: 'oneway',
      shape: 'wall',
      size: [0.1, 0.4, 0.2],
      motion: {
        kind: 'linear_patrol',
        start: [0, -1, 0.1],
        end: [0, 1, 0.1],
        speedMps: 2,
        pauseS: 0,
        pingPong: false,
      },
    };
    // legS = 1, period = 1
    expectVecClose(sampleActorPose(oneWay, 0.25).position, [0, -0.5, 0.1]);
    expectVecClose(sampleActorPose(oneWay, 0.75).position, [0, 0.5, 0.1]);
    expectVecClose(sampleActorPose(oneWay, 1.25).position, [0, -0.5, 0.1]);

    const stopped: DynamicActor = {
      ...oneWay,
      motion: { kind: 'linear_patrol', start: [1, 2, 0.3], end: [1, 2, 0.3], speedMps: 0 },
    };
    const pose = sampleActorPose(stopped, 5);
    expectVecClose(pose.position, [1, 2, 0.3]);
    expectVecClose(pose.velocity, [0, 0, 0]);
  });

  it('evaluates pendulum vertical drop and planar oscillation with analytical velocity', () => {
    const drop: DynamicActor = {
      id: 'pend-v',
      shape: 'cylinder',
      size: [0.1, 0.1, 0.2],
      motion: {
        kind: 'pendulum',
        pivot: [1, 0, 1],
        armLengthM: 0.5,
        axis: 'y',
        maxAngleRad: Math.PI / 6,
        periodS: 4,
        verticalDrop: true,
      },
    };
    // t = 0 -> theta = 0, bottom center, max lateral velocity
    const p0 = sampleActorPose(drop, 0);
    expectVecClose(p0.position, [1, 0, 0.5]);
    const omega = (2 * Math.PI) / 4;
    expectVecClose(p0.velocity, [0, 0.5 * (Math.PI / 6) * omega, 0]);

    // t = 1 (quarter period) -> peak +Y deflection, zero velocity
    const p1 = sampleActorPose(drop, 1);
    expectVecClose(p1.position, [1, 0.5 * Math.sin(Math.PI / 6), 1 - 0.5 * Math.cos(Math.PI / 6)]);
    expectVecClose(p1.velocity, [0, 0, 0], 1e-4);

    // Periodic equality at t + period
    expectVecClose(sampleActorPose(drop, 4.3).position, sampleActorPose(drop, 0.3).position, 1e-6);

    const planar: DynamicActor = {
      ...drop,
      id: 'pend-xy',
      motion: {
        kind: 'pendulum',
        pivot: [1, 0, 1],
        armLengthM: 0.5,
        axis: 'x',
        maxAngleRad: Math.PI / 6,
        periodS: 4,
        verticalDrop: false,
      },
    };
    expectVecClose(sampleActorPose(planar, 1).position, [1 + 0.5 * Math.sin(Math.PI / 6), 0, 1]);
  });

  it('evaluates waypoint_loop closed and open paths with faceVelocity yaw', () => {
    const square: DynamicActor = {
      id: 'loop-1',
      shape: 'box',
      size: [0.15, 0.15, 0.15],
      motion: {
        kind: 'waypoint_loop',
        waypoints: [
          [0, 0, 0.1],
          [1, 0, 0.1],
          [1, 1, 0.1],
          [0, 1, 0.1],
        ],
        speedMps: 1,
        closed: true,
        faceVelocity: true,
      },
    };
    // Perimeter = 4, speed = 1 -> period = 4
    const pA = sampleActorPose(square, 0.5);
    expectVecClose(pA.position, [0.5, 0, 0.1]);
    expect(pA.yaw).toBeCloseTo(0);

    const pB = sampleActorPose(square, 1.5);
    expectVecClose(pB.position, [1, 0.5, 0.1]);
    expect(pB.yaw).toBeCloseTo(Math.PI / 2);

    const pC = sampleActorPose(square, 2.5);
    expectVecClose(pC.position, [0.5, 1, 0.1]);
    expect(Math.abs(pC.yaw)).toBeCloseTo(Math.PI);

    const pD = sampleActorPose(square, 3.5);
    expectVecClose(pD.position, [0, 0.5, 0.1]);
    expect(pD.yaw).toBeCloseTo(-Math.PI / 2);

    // Loop continuity
    expectVecClose(sampleActorPose(square, 4.5).position, pA.position);
    expectVecClose(sampleActorPose(square, -0.5).position, pD.position);

    // Open ping-pong path
    const openPath: DynamicActor = {
      ...square,
      motion: {
        kind: 'waypoint_loop',
        waypoints: [
          [0, 0, 0],
          [1, 0, 0],
          [2, 0, 0],
        ],
        speedMps: 1,
        closed: false,
      },
    };
    // 0 -> 1 -> 2 -> 1 -> 0 (total len = 4)
    expectVecClose(sampleActorPose(openPath, 2).position, [2, 0, 0]);
    expectVecClose(sampleActorPose(openPath, 3).position, [1, 0, 0]);
    expectVecClose(sampleActorPose(openPath, 4).position, [0, 0, 0]);
  });

  it('guards against non-finite times and samples multiple actors', () => {
    const actor = cloneScenarioPreset('obstacle-corridor')!;
    const pNan = sampleActorPose(actor.actors[0], Number.NaN);
    const pInf = sampleActorPose(actor.actors[0], Number.POSITIVE_INFINITY);
    expect(pNan.position.every(Number.isFinite)).toBe(true);
    expect(pInf.position.every(Number.isFinite)).toBe(true);
    expectVecClose(pNan.position, sampleActorPose(actor.actors[0], 0).position);

    const all = sampleAllActorPoses(actor.actors, 1.5);
    expect(Object.keys(all)).toEqual(actor.actors.map((a) => a.id));
  });
});

describe('sampleEnvironmentAt', () => {
  it('interpolates sparse keyframes, wraps wind angles shortest-way, and step-holds waterEnabled', () => {
    const keyframes: EnvironmentKeyframe[] = [
      { atS: 10, light: 0.2, temperatureC: 10, windSpeedMps: 6, windDirDeg: 10, waterEnabled: true, waterLevelM: 0.4, rain: 0.8 },
      { atS: 0, light: 1.0, temperatureC: 30, windSpeedMps: 2, windDirDeg: 350, waterEnabled: false, waterLevelM: 0.0, rain: 0.0 },
      { atS: 5, gustiness: 0.9 }, // sparse midpoint only sets gustiness
    ];
    const originalOrder = keyframes.map((k) => k.atS);

    const mid = sampleEnvironmentAt(keyframes, 5);
    expect(mid.light).toBeCloseTo(0.6);
    expect(mid.temperatureC).toBeCloseTo(20);
    expect(mid.wind?.speedMps).toBeCloseTo(4);
    expect(mid.wind?.dirDeg).toBeCloseTo(0); // shortest path from 350° to 10°
    expect(mid.wind?.gustiness).toBeCloseTo(0.9);
    expect(mid.water?.enabled).toBe(false);
    expect(mid.water?.levelM).toBeCloseTo(0.2);
    expect(mid.water?.rain).toBeCloseTo(0.4);

    // Input array must not be mutated
    expect(keyframes.map((k) => k.atS)).toEqual(originalOrder);

    const after = sampleEnvironmentAt(keyframes, 12);
    expect(after.water?.enabled).toBe(true);
    expect(after.light).toBeCloseTo(0.2);

    // Loop mode wraps back near t=0
    const looped = sampleEnvironmentAt(keyframes, 10, undefined, 10);
    expect(looped.light).toBeCloseTo(1.0);
  });

  it('returns finite defaults when keyframes are empty and clamps extreme values', () => {
    const def = sampleEnvironmentAt([], 2);
    expect(def.light).toBeGreaterThanOrEqual(0);
    expect(def.light).toBeLessThanOrEqual(1);

    const clamped = sampleEnvironmentAt([{ atS: 0, light: 5, temperatureC: 999, rain: -2 }], 0);
    expect(clamped.light).toBe(1);
    expect(clamped.temperatureC).toBe(85);
    expect(clamped.water?.rain).toBe(0);
  });
});

describe('SCENARIO_PRESETS', () => {
  it('contains 5 valid, unique curated presets with finite actor poses', () => {
    expect(SCENARIO_PRESETS.length).toBeGreaterThanOrEqual(5);
    const ids = new Set<string>();
    for (const preset of SCENARIO_PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);

      const res = validateArenaScenario(preset);
      expect(res.ok, `preset ${preset.id} failed validation: ${JSON.stringify(res)}`).toBe(true);
      if (res.ok) {
        expect(res.warnings).toEqual([]);
      }

      for (const actor of preset.actors) {
        for (const t of [0, preset.durationS * 0.25, preset.durationS * 0.5, preset.durationS]) {
          const pose = sampleActorPose(actor, t);
          expect(pose.position.every(Number.isFinite)).toBe(true);
          expect(pose.velocity.every(Number.isFinite)).toBe(true);
          expect(Number.isFinite(pose.yaw)).toBe(true);
        }
      }
    }

    const p1 = getScenarioPreset('obstacle-corridor');
    const c1 = cloneScenarioPreset('obstacle-corridor');
    expect(p1).toBeDefined();
    expect(c1).toBeDefined();
    c1!.name = 'Mutated';
    expect(p1!.name).not.toBe('Mutated');
  });
});

describe('arena JSON import/export validation', () => {
  it('round-trips valid scenarios cleanly', () => {
    const preset = cloneScenarioPreset('wet-dry-irrigation-cycle')!;
    const json = exportArenaScenario(preset);
    const imported = importArenaScenario(json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.id).toBe(preset.id);
    expect(imported.value.actors.length).toBe(preset.actors.length);
    expect(imported.value.keyframes.length).toBe(preset.keyframes.length);
    expect(imported.warnings).toEqual([]);
  });

  it('rejects malformed JSON, empty input, oversized payloads, and forbidden keys', () => {
    expect(importArenaScenario('').ok).toBe(false);
    expect(importArenaScenario('{bad json').ok).toBe(false);
    expect(importArenaScenario('x'.repeat(ARENA_LIMITS.maxJsonBytes + 1)).ok).toBe(false);
    const protoRaw = '{"version":"1.0","__proto__":{"polluted":true}}';
    const protoRes = importArenaScenario(protoRaw);
    expect(protoRes.ok).toBe(false);
  });

  it('rejects out-of-bounds numbers, bad versions, duplicate IDs, and excessive actor/obstacle counts', () => {
    const base = createEmptyScenario('Test Bounds');
    expect(validateArenaScenario({ ...base, version: '9.9' }).ok).toBe(false);
    expect(validateArenaScenario({ ...base, durationS: 9999 }).ok).toBe(false);
    expect(validateArenaScenario({ ...base, durationS: Number.NaN }).ok).toBe(false);

    // Out-of-bounds obstacle coordinates
    const badCoord = createEmptyScenario('Bad Coord');
    badCoord.arena.obstacles = [
      { id: 'o1', kind: 'box', position: [1000, 0, 0.1], size: [0.2, 0.2, 0.2], yaw: 0, tilt: 0 },
    ];
    expect(validateArenaScenario(badCoord).ok).toBe(false);

    // Duplicate obstacle IDs
    const dupObs = createEmptyScenario('Dup Obs');
    dupObs.arena.obstacles = [
      { id: 'dup', kind: 'box', position: [0, 0, 0.1], size: [0.2, 0.2, 0.2], yaw: 0, tilt: 0 },
      { id: 'dup', kind: 'box', position: [1, 0, 0.1], size: [0.2, 0.2, 0.2], yaw: 0, tilt: 0 },
    ];
    expect(validateArenaScenario(dupObs).ok).toBe(false);

    // Exceeds maxObstacles
    const tooManyObs = createEmptyScenario('Too Many Obs');
    tooManyObs.arena.obstacles = Array.from({ length: ARENA_LIMITS.maxObstacles + 1 }, (_, i) => ({
      id: `o-${i}`,
      kind: 'box' as const,
      position: [0, 0, 0.1] as [number, number, number],
      size: [0.1, 0.1, 0.1] as [number, number, number],
      yaw: 0,
      tilt: 0,
    }));
    expect(validateArenaScenario(tooManyObs).ok).toBe(false);

    // Exceeds maxActors
    const tooManyActors = createEmptyScenario('Too Many Actors');
    tooManyActors.actors = Array.from({ length: ARENA_LIMITS.maxActors + 1 }, (_, i) => ({
      id: `a-${i}`,
      shape: 'box' as const,
      size: [0.1, 0.1, 0.1] as [number, number, number],
      motion: { kind: 'linear_patrol' as const, start: [0, 0, 0.1] as [number, number, number], end: [1, 0, 0.1] as [number, number, number], speedMps: 0.5 },
    }));
    expect(validateArenaScenario(tooManyActors).ok).toBe(false);

    // Invalid waypoint loop (< 2 points and > maxWaypointsPerActor)
    const badWp = createEmptyScenario('Bad WP');
    badWp.actors = [
      {
        id: 'wp1',
        shape: 'cylinder',
        size: [0.1, 0.1, 0.1],
        motion: { kind: 'waypoint_loop', waypoints: [[0, 0, 0.1]], speedMps: 0.5 },
      },
    ];
    expect(validateArenaScenario(badWp).ok).toBe(false);

    const tooManyWp = createEmptyScenario('Too Many WP');
    tooManyWp.actors = [
      {
        id: 'wp2',
        shape: 'cylinder',
        size: [0.1, 0.1, 0.1],
        motion: {
          kind: 'waypoint_loop',
          waypoints: Array.from({ length: ARENA_LIMITS.maxWaypointsPerActor + 1 }, (_, i) => [i * 0.1, 0, 0.1] as [number, number, number]),
          speedMps: 0.5,
        },
      },
    ];
    expect(validateArenaScenario(tooManyWp).ok).toBe(false);

    // Export throws on invalid doc
    expect(() => exportArenaScenario(tooManyActors)).toThrow(/invalid arena scenario/i);
  });

  it('warns when a keyframe exceeds scenario durationS without rejecting valid input', () => {
    const doc = createEmptyScenario('Warning Case');
    doc.version = ARENA_SCENARIO_VERSION;
    doc.durationS = 5;
    doc.keyframes = [{ atS: 8, light: 0.5 }];
    const res = validateArenaScenario(doc);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.warnings.length).toBe(1);
    }
  });

  it('caps interactive obstacle and patch placement in arenaStore.placeObstacle', () => {
    let arena = createEmptyScenario('Cap Test').arena;
    arena = { ...arena, obstacles: [], patches: [] };
    for (let i = 0; i < ARENA_LIMITS.maxObstacles; i++) {
      arena = placeObstacle(arena, 'box', i * 0.05, 0).arena;
    }
    expect(arena.obstacles.length).toBe(ARENA_LIMITS.maxObstacles);
    const blocked = placeObstacle(arena, 'box', 1, 1);
    expect(blocked.selectedId).toBeNull();
    expect(blocked.arena.obstacles.length).toBe(ARENA_LIMITS.maxObstacles);

    for (let i = 0; i < ARENA_LIMITS.maxPatches; i++) {
      arena = placeObstacle(arena, 'carpet', i * 0.05, 0).arena;
    }
    expect(arena.patches.length).toBe(ARENA_LIMITS.maxPatches);
    const blockedPatch = placeObstacle(arena, 'line', 1, 1);
    expect(blockedPatch.selectedId).toBeNull();
    expect(blockedPatch.arena.patches.length).toBe(ARENA_LIMITS.maxPatches);
  });
});
