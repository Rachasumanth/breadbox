/**
 * Generate shared parity fixtures consumed by both the TypeScript tests and the
 * Python RL engine tests (`backend/rl_engine/tests/test_parity.py`).
 *
 *   npx tsx packages/digital-twin/scripts/gen-parity.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  ElectricalSolver,
  castIrLine,
  castUltrasonic,
  compileDigitalTwin,
  defaultArena,
  defaultUltrasonicParams,
  lineArena,
  raycastArena,
  surfaceAt,
  type ArenaSpec,
  type DigitalTwinManifest,
  type SolverInputs,
} from '../src/index.js';

const OUT = resolve(import.meta.dirname, '../fixtures/parity');
const TS = '2026-12-18T00:00:00.000Z';

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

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

function runCase(manifest: DigitalTwinManifest, initialSoc: number, steps: number, dt: number, inputs: SolverInputs) {
  const solver = new ElectricalSolver(manifest, { initialSoc });
  let out = solver.step(0, inputs);
  for (let i = 0; i < steps; i++) out = solver.step(dt, inputs);
  return {
    batteryV: r4(out.batteryV),
    batteryCurrentA: r4(out.batteryCurrentA),
    soc: r4(out.soc),
    totalCurrentA: r4(out.totalCurrentA),
    brownout: out.brownout,
    rails: Object.fromEntries(
      Object.entries(out.rails).map(([k, v]) => [k, { voltageV: r4(v.voltageV), currentA: r4(v.currentA), brownout: v.brownout }]),
    ),
    motors: Object.fromEntries(
      Object.entries(out.motors).map(([k, v]) => [
        k,
        { currentA: r4(v.currentA), torqueNm: r4(v.torqueNm), emfV: r4(v.emfV), appliedV: r4(v.appliedV), stalled: v.stalled },
      ]),
    ),
    servos: Object.fromEntries(Object.entries(out.servos).map(([k, v]) => [k, { currentA: r4(v.currentA) }])),
    pumps: Object.fromEntries(Object.entries(out.pumps).map(([k, v]) => [k, { currentA: r4(v.currentA), on: v.on }])),
  };
}

const rover = compileDigitalTwin(getTemplate('obstacle-rover')!, catalog, { generatedAt: TS });
const broken = compileDigitalTwin(brokenRoverDoc(), catalog, { generatedAt: TS });
const lineFollower = compileDigitalTwin(getTemplate('line-follower')!, catalog, { generatedAt: TS });
const plant = compileDigitalTwin(getTemplate('plant-waterer')!, catalog, { generatedAt: TS });

mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, 'rover-manifest.json'), JSON.stringify(rover, null, 1) + '\n');
writeFileSync(resolve(OUT, 'broken-rover-manifest.json'), JSON.stringify(broken, null, 1) + '\n');
writeFileSync(resolve(OUT, 'line-follower-manifest.json'), JSON.stringify(lineFollower, null, 1) + '\n');
writeFileSync(resolve(OUT, 'plant-waterer-manifest.json'), JSON.stringify(plant, null, 1) + '\n');

const DT = 1 / 240;
const drive = (duty: number, wheel: number) => ({
  motors: { 'motor-left': { duty }, 'motor-right': { duty } },
  wheels: { 'motor-left': wheel, 'motor-right': wheel },
  servos: { servo: { targetDeg: 90, actualDeg: 90 } },
});
const cases = [
  { name: 'rover-running', manifest: 'rover-manifest.json', initialSoc: 0.85, dt: DT, steps: 120, inputs: drive(0.667, 15) },
  { name: 'rover-stall', manifest: 'rover-manifest.json', initialSoc: 0.85, dt: DT, steps: 120, inputs: drive(0.667, 0) },
  { name: 'rover-full-throttle-stall', manifest: 'rover-manifest.json', initialSoc: 0.85, dt: DT, steps: 120, inputs: drive(1, 0) },
  {
    name: 'rover-servo-stall',
    manifest: 'rover-manifest.json',
    initialSoc: 0.85,
    dt: DT,
    steps: 120,
    inputs: { ...drive(0.667, 20), servos: { servo: { targetDeg: 135, actualDeg: 90, stalled: true } } },
  },
  { name: 'rover-low-soc', manifest: 'rover-manifest.json', initialSoc: 0.1, dt: DT, steps: 120, inputs: drive(0.667, 15) },
  { name: 'broken-running', manifest: 'broken-rover-manifest.json', initialSoc: 0.85, dt: DT, steps: 60, inputs: drive(0.667, 0) },
  {
    name: 'line-follower-running',
    manifest: 'line-follower-manifest.json',
    initialSoc: 0.85,
    dt: DT,
    steps: 120,
    inputs: { motors: { 'motor-left': { duty: 0.8 }, 'motor-right': { duty: 0.8 } }, wheels: { 'motor-left': 20, 'motor-right': 20 } },
  },
  {
    name: 'plant-pump-on',
    manifest: 'plant-waterer-manifest.json',
    initialSoc: 0.85,
    dt: DT,
    steps: 120,
    inputs: { relays: { relay: true }, pumps: { pump: true } },
  },
].map((c) => {
  const m = c.manifest === 'rover-manifest.json' ? rover : c.manifest === 'broken-rover-manifest.json' ? broken : c.manifest === 'line-follower-manifest.json' ? lineFollower : plant;
  return { ...c, expect: runCase(m, c.initialSoc, c.steps, c.dt, c.inputs as SolverInputs) };
});
writeFileSync(resolve(OUT, 'electrical-cases.json'), JSON.stringify({ dt: DT, cases }, null, 1) + '\n');

// Raycast fixtures
const arena = defaultArena();
const emptyArena: ArenaSpec = { ...arena, obstacles: [] };
const line = lineArena();
const ultraParams = { ...defaultUltrasonicParams(), noiseSigmaM: 0, rayCount: 9 };
const singleRay = { ...defaultUltrasonicParams(), noiseSigmaM: 0, rayCount: 1 };
const rays = [
  { name: 'ray-wall-ahead', origin: [0.2, 0, 0.15], dir: [1, 0, 0], maxDist: 5 },
  { name: 'ray-cylinder', origin: [0.38, 0, 0.12], dir: [0, -1, 0], maxDist: 5 },
  { name: 'ray-ramp-down', origin: [arena.obstacles.find((o) => o.id === 'ramp')!.position[0], -0.45, 1], dir: [0, 0, -1], maxDist: 5 },
  { name: 'ray-ground', origin: [0.2, 0.1, 0.5], dir: [0, 0, -1], maxDist: 5 },
  { name: 'ray-miss-horizon', origin: [0.2, 0.2, 0.15], dir: [1, 0, 0], maxDist: 5 },
].map((c) => {
  const h = raycastArena(arena, c.origin as [number, number, number], c.dir as [number, number, number], c.maxDist);
  return { ...c, expect: { hit: h.hit, distance: r4(h.distance), colliderId: h.colliderId, surface: h.surface, point: h.point.map(r4) } };
});
const ultrasonic = [
  { name: 'ultra-wall-9rays', origin: [0.2, 0, 0.15], quat: [1, 0, 0, 0], params: ultraParams, arena: 'default' },
  { name: 'ultra-straight-1ray', origin: [0.38, 0, 0.12], quat: [1, 0, 0, 0], params: singleRay, arena: 'default' },
  { name: 'ultra-pan-left', origin: [0.38, 0, 0.12], quat: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], params: singleRay, arena: 'default' },
  { name: 'ultra-pan-right', origin: [0.38, 0, 0.12], quat: [Math.SQRT1_2, 0, 0, -Math.SQRT1_2], params: singleRay, arena: 'default' },
  { name: 'ultra-empty', origin: [0, 0, 0.09], quat: [1, 0, 0, 0], params: ultraParams, arena: 'empty' },
].map((c) => {
  const a = c.arena === 'empty' ? emptyArena : arena;
  const r = castUltrasonic(a, c.origin as [number, number, number], c.quat as [number, number, number, number], c.params as any);
  return { ...c, expect: { distanceM: r4(r.distanceM), rawM: r4(r.rawM), hit: r.hit, colliderId: r.colliderId } };
});
const ir = [
  { name: 'ir-on-line', origin: [0.6, 0.0, 0.02] },
  { name: 'ir-off-line', origin: [0.6, 0.2, 0.02] },
].map((c) => ({ ...c, expect: castIrLine(line, c.origin as [number, number, number]) }));
const surfaces = [
  { name: 'carpet', x: 0.35, y: -0.45 },
  { name: 'gravel', x: 1.0, y: 0.5 },
  { name: 'tile', x: 0.0, y: 0.9 },
].map((c) => {
  const s = surfaceAt(arena, c.x, c.y);
  return { ...c, expect: { patchId: s.patchId, friction: r4(s.friction), reflectance: r4(s.reflectance) } };
});
writeFileSync(resolve(OUT, 'raycast-cases.json'), JSON.stringify({ arena, emptyArena, lineArena: line, rays, ultrasonic, ir, surfaces }, null, 1) + '\n');
console.log(`wrote parity fixtures to ${OUT}`);
