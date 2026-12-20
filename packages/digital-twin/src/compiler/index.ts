import type { PartLookup, ProjectDoc } from '@breadbox/schema';
import { buildElectrical } from './electrical.js';
import { buildMechanical } from './mechanical.js';
import { buildSensors } from './sensors.js';
import { defaultArena, normalizeEnvironment } from './arena.js';
import { buildMjcf } from './mjcf.js';
import { manifestToUrdf } from './urdf.js';
import { digitalTwinManifestSchema, type ArenaSpec, type DigitalTwinManifest, type RigType } from './schema.js';

export const COMPILER_VERSION = '0.1.0';

export interface CompileOptions {
  /** Arena to embed; defaults to the standard obstacle course. */
  arena?: ArenaSpec;
  /** Starting battery state-of-charge (0..1). */
  initialSoc?: number;
  /** Deterministic timestamp for tests. */
  generatedAt?: string;
}

// AVR boards run firmware in lockstep inside the sandbox Web Worker (avr8js).
// RP2040/ESP32 boards still compile and can run RL policies in the arena.
const FIRMWARE_LOOP_BOARDS = new Set(['arduino-uno-r3', 'arduino-nano-v3']);

export function compileDigitalTwin(doc: ProjectDoc, catalog: PartLookup, opts: CompileOptions = {}): DigitalTwinManifest {
  const rawArena = opts.arena ?? defaultArena();
  const arena: ArenaSpec = { ...rawArena, environment: normalizeEnvironment(rawArena.environment) };
  const electrical = buildElectrical(doc, catalog, { initialSoc: opts.initialSoc });
  const mechanical = buildMechanical(doc, catalog, electrical);
  // Preserve per-component Design metadata (e.g. rigOffset/rigYawDeg) so Simulate
  // renders the same edited part positions as Design's Assembled view.
  for (const [cid, pl] of Object.entries(mechanical.placements)) {
    const cfg = doc.components[cid]?.config;
    if (cfg && Object.keys(cfg).length > 0) pl.config = cfg;
  }
  const sensorBuild = buildSensors(doc, catalog, mechanical, electrical.netlist);

  const robot: DigitalTwinManifest['robot'] = {
    kind: mechanical.kind,
    mobile: mechanical.mobile,
    ...(mechanical.hasCustomCad ? { hasCustomCad: true } : {}),
    rootBodyId: mechanical.rootBodyId,
    bodies: mechanical.bodies,
    joints: mechanical.joints,
    actuators: mechanical.actuators,
    motors: mechanical.motors,
    servos: mechanical.servos,
    wheels: mechanical.wheels,
    placements: mechanical.placements,
    totalMassKg: mechanical.totalMassKg,
    com: mechanical.com,
    spawnZ: mechanical.spawnZ,
  };

  const modelName = `breadbox_${(doc.meta.name || doc.id).replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;
  const mjcf = buildMjcf(robot, arena, modelName);
  const urdf = manifestToUrdf(robot, modelName);

  const boardPartId = electrical.model.board?.partId ?? null;
  const firmwareLoop = !!boardPartId && FIRMWARE_LOOP_BOARDS.has(boardPartId);
  const firmwareReason = firmwareLoop
    ? undefined
    : boardPartId
      ? `${boardPartId} has no in-browser firmware loop yet (AVR boards only); RL policies still run in the sandbox.`
      : 'No controller board in the project.';
  const rigType = (doc.build as { rigType?: RigType } | undefined)?.rigType;
  const rl =
    (mechanical.mobile && mechanical.motors.length > 0) ||
    (rigType === 'rl-robot-spider' && mechanical.servos.length > 0);
  const rlReason = rl ? undefined : 'RL tasks require a mobile robot with at least one driven wheel motor.';

  const warnings: Array<{ code: string; message: string }> = [
    ...electrical.model.wiringFaults.map((f) => ({ code: f.code, message: f.message })),
    ...mechanical.warnings,
  ];

  const manifest: DigitalTwinManifest = {
    schemaVersion: 'breadbox.digital-twin/0.1',
    meta: {
      name: doc.meta.name,
      projectId: doc.id,
      sourceRev: doc.meta.rev,
      catalogVersion: doc.catalogVersion ?? catalog.version,
      compilerVersion: COMPILER_VERSION,
      generatedAt: opts.generatedAt ?? new Date().toISOString(),
    },
    ...(rigType ? { rigType } : {}),
    servoJoints: mechanical.servoJoints,
    robot,
    sensors: sensorBuild.sensors,
    electrical: electrical.model,
    arena,
    mjcf,
    urdf,
    capabilities: {
      firmwareLoop,
      ...(firmwareReason ? { firmwareReason } : {}),
      rl,
      ...(rlReason ? { rlReason } : {}),
      mobile: mechanical.mobile,
      hasServo: mechanical.servos.length > 0,
      hasUltrasonic: sensorBuild.hasUltrasonic,
      hasImu: sensorBuild.hasImu,
      sensors: [...new Set(sensorBuild.sensors.map((s) => s.type))],
    },
    warnings,
  };

  return digitalTwinManifestSchema.parse(manifest);
}

/**
 * Recompile the embedded MJCF after an arena edit (add/move/delete obstacles,
 * friction patches, spawn changes).  The robot, electrical graph and URDF are
 * untouched — the client worker uses this to hot-swap the MuJoCo model.
 */
export function recompileArena(manifest: DigitalTwinManifest, arena: ArenaSpec): DigitalTwinManifest {
  const modelName = `breadbox_${(manifest.meta.name || manifest.meta.projectId).replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;
  const normalizedArena: ArenaSpec = { ...arena, environment: normalizeEnvironment(arena.environment) };
  return {
    ...manifest,
    arena: normalizedArena,
    mjcf: buildMjcf(manifest.robot, normalizedArena, modelName),
  };
}

export * from './schema.js';
export * from './arena.js';
export * from './raycast.js';
export * from './electrical-solver.js';
export { buildMjcf, manifestMjcf, hexToRgba, fmt, vec, xmlEscape } from './mjcf.js';
export { manifestToUrdf, quatToRpy } from './urdf.js';
export { ocvCurveFor, buildElectrical } from './electrical.js';
export { buildMechanical } from './mechanical.js';
export { buildSensors } from './sensors.js';
