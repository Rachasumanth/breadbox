import {
  ElectricalSolver,
  arenaToColliders,
  castUltrasonic,
  defaultUltrasonicParams,
  gaussian,
  quatFromYaw,
  quatMul,
  type DigitalTwinManifest,
  type SolverInputs,
  type SolverTwin,
} from '@breadbox/digital-twin';

/**
 * Fast, deterministic browser-safe Monte Carlo survival sweep.
 *
 * Sweeps battery state-of-charge (SoC), cell internal resistance aging, floor
 * friction, motor torque tolerance, vehicle mass, and ultrasonic sensor noise
 * across N seeded trials using the shared @breadbox/digital-twin electrical
 * solver and analytic raycaster.
 */

export type SensitivityParam =
  | 'soc'
  | 'rintScale'
  | 'frictionScale'
  | 'torqueScale'
  | 'massScale'
  | 'noiseM';

export interface MonteCarloOptions {
  /** Number of trials to execute (default 100, clamped to 10..500). */
  trials?: number;
  /** Deterministic PRNG seed (default 1337). */
  seed?: number;
  /** Battery starting state-of-charge range [lo, hi] (default [0.2, 1.0]). */
  socRange?: [number, number];
  /** Battery/regulator internal resistance aging multiplier (default [1.0, 1.8]). */
  rintScaleRange?: [number, number];
  /** Floor friction multiplier (default [0.75, 1.25]). */
  frictionScaleRange?: [number, number];
  /** Motor torque/Kt tolerance multiplier (default [0.85, 1.15]). */
  torqueScaleRange?: [number, number];
  /** Robot mass tolerance multiplier (default [0.9, 1.1]). */
  massScaleRange?: [number, number];
  /** Ultrasonic ranging noise std dev in meters (default 0.02). */
  noiseStdM?: number;
  /** Simulated scenario duration in seconds (default 4.0). */
  scenarioDurationS?: number;
}

export interface SensitivityItem {
  param: SensitivityParam;
  label: string;
  /** Signed Pearson correlation with failure (0=survived, 1=failed). */
  correlation: number;
  /** Normalized importance share (0..1) based on |correlation|. */
  impact: number;
  direction: 'lower_hurts' | 'higher_hurts' | 'neutral';
}

export interface VoltageBin {
  loV: number;
  hiV: number;
  count: number;
  brownoutCount: number;
}

export interface SampleFailure {
  trial: number;
  reason: 'brownout' | 'collision' | 'brownout+collision';
  soc: number;
  rintScale: number;
  frictionScale: number;
  torqueScale: number;
  massScale: number;
  noiseM: number;
  minRailV: number;
  peakCurrentA: number;
  minClearanceM: number;
  overcurrent: boolean;
}

export interface SurvivalCertificate {
  seed: number;
  trials: number;
  survivalCount: number;
  brownoutCount: number;
  collisionCount: number;
  overcurrentCount: number;
  survivalPct: number;
  worstRailV: number;
  peakCurrentA: number;
  brownoutV: number;
  /** Highest starting SoC (0..1) that produced a brownout, or null if none. */
  brownoutSocThreshold: number | null;
  sensitivities: SensitivityItem[];
  recommendation: string;
  histogram: VoltageBin[];
  sampleFailures: SampleFailure[];
  /** True when the manifest has no battery/solar source (USB-only or unmodeled supply). */
  usbOnly?: boolean;
  /** True when no voltage source or USB regulator is modeled at all (avoids false 0% brownout). */
  noSourceModeled?: boolean;
  projectName: string;
  generatedAt: string;
  durationMs: number;
  options: Required<MonteCarloOptions>;
}

const PARAM_LABELS: Record<SensitivityParam, string> = {
  soc: 'Battery SoC',
  rintScale: 'R_int Aging',
  frictionScale: 'Floor Friction',
  torqueScale: 'Motor Torque',
  massScale: 'Robot Mass',
  noiseM: 'Sensor Noise',
};

const DEFAULT_OPTIONS: Required<MonteCarloOptions> = {
  trials: 100,
  seed: 1337,
  socRange: [0.2, 1.0],
  rintScaleRange: [1.0, 1.8],
  frictionScaleRange: [0.75, 1.25],
  torqueScaleRange: [0.85, 1.15],
  massScaleRange: [0.9, 1.1],
  noiseStdM: 0.02,
  scenarioDurationS: 4.0,
};

const GRAVITY = 9.81;
const MIN_TRIALS = 10;
const MAX_TRIALS = 500;
const MAX_SAMPLE_FAILURES = 5;
const HISTOGRAM_BINS = 10;

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function clampRange(
  range: [number, number] | undefined,
  fallback: [number, number],
  loLimit: number,
  hiLimit: number,
): [number, number] {
  const rawA = range?.[0] ?? fallback[0];
  const rawB = range?.[1] ?? fallback[1];
  const a = clamp(rawA, loLimit, hiLimit);
  const b = clamp(rawB, loLimit, hiLimit);
  return a <= b ? [a, b] : [b, a];
}

export function normalizeMonteCarloOptions(options: MonteCarloOptions = {}): Required<MonteCarloOptions> {
  return {
    trials: Math.round(clamp(options.trials ?? DEFAULT_OPTIONS.trials, MIN_TRIALS, MAX_TRIALS)),
    seed: (Math.floor(Number.isFinite(options.seed) ? (options.seed as number) : DEFAULT_OPTIONS.seed) >>> 0),
    socRange: clampRange(options.socRange, DEFAULT_OPTIONS.socRange, 0.0, 1.0),
    rintScaleRange: clampRange(options.rintScaleRange, DEFAULT_OPTIONS.rintScaleRange, 0.5, 5.0),
    frictionScaleRange: clampRange(options.frictionScaleRange, DEFAULT_OPTIONS.frictionScaleRange, 0.1, 3.0),
    torqueScaleRange: clampRange(options.torqueScaleRange, DEFAULT_OPTIONS.torqueScaleRange, 0.2, 2.5),
    massScaleRange: clampRange(options.massScaleRange, DEFAULT_OPTIONS.massScaleRange, 0.5, 3.0),
    noiseStdM: clamp(options.noiseStdM ?? DEFAULT_OPTIONS.noiseStdM, 0.0, 0.5),
    scenarioDurationS: clamp(options.scenarioDurationS ?? DEFAULT_OPTIONS.scenarioDurationS, 0.5, 30.0),
  };
}

/** Deterministic 32-bit seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleUniform(rng: () => number, [lo, hi]: [number, number]): number {
  if (hi <= lo) return lo;
  return lo + rng() * (hi - lo);
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den < 1e-12) return 0;
  return clamp(num / den, -1, 1);
}

function buildPerturbedTwin(
  manifest: DigitalTwinManifest,
  rintScale: number,
  torqueScale: number,
): SolverTwin {
  return {
    robot: {
      ...manifest.robot,
      motors: manifest.robot.motors.map((m) => ({
        ...m,
        electrical: {
          ...m.electrical,
          ktNmPerA: m.electrical.ktNmPerA * torqueScale,
          stallTorqueNm: m.electrical.stallTorqueNm * torqueScale,
        },
      })),
    },
    electrical: {
      ...manifest.electrical,
      sources: manifest.electrical.sources.map((s) => ({
        ...s,
        // Apply aging factor even if rintOhm is 0 on ideal sources? Preserve USB ideal stiffness.
        rintOhm: s.capacityMah > 0 ? s.rintOhm * rintScale : s.rintOhm,
      })),
      regulators: manifest.electrical.regulators.map((r) => ({
        ...r,
        rintOhm: r.rintOhm * (1 + (rintScale - 1) * 0.25),
      })),
    },
  };
}

function findPrimaryBrownoutV(manifest: DigitalTwinManifest): number {
  const boardMainNet = manifest.electrical.board?.mainRailNetId;
  if (boardMainNet) {
    const reg = manifest.electrical.regulators.find((r) => r.outputNetId === boardMainNet);
    if (reg) return reg.brownoutV;
  }
  if (manifest.electrical.regulators.length > 0) {
    return manifest.electrical.regulators[0].brownoutV;
  }
  return manifest.electrical.brownoutThresholdV;
}

function hasActuatorOnLogicRail(manifest: DigitalTwinManifest): boolean {
  const logicNet = manifest.electrical.board?.mainRailNetId;
  if (!logicNet) return false;
  if (manifest.robot.motors.some((m) => m.supplyNetId === logicNet)) return true;
  if (manifest.electrical.drivers.some((d) => d.supplyNetId === logicNet)) return true;
  if (manifest.electrical.pumps.some((p) => p.supplyNetId === logicNet)) return true;
  return false;
}

function resolveTestWallDistanceM(manifest: DigitalTwinManifest): number {
  const DEFAULT_WALL_M = 1.1;
  if (!manifest.robot.mobile) return DEFAULT_WALL_M;
  const colliders = arenaToColliders(manifest.arena);
  const spawn = manifest.arena.spawn;
  const spawnQ = quatFromYaw(spawn.yaw);
  const ultra = manifest.sensors.find((s) => s.type === 'ultrasonic');
  const origin: [number, number, number] = ultra
    ? [spawn.x + ultra.pos[0], spawn.y + ultra.pos[1], Math.max(0.08, manifest.robot.spawnZ + ultra.pos[2])]
    : [spawn.x, spawn.y, Math.max(0.1, manifest.robot.spawnZ + 0.05)];
  const quat = ultra ? quatMul(spawnQ, ultra.quat) : spawnQ;
  const reading = castUltrasonic(
    manifest.arena,
    origin,
    quat,
    { ...defaultUltrasonicParams(), maxM: 3.0, noiseSigmaM: 0 },
    undefined,
    colliders,
  );
  if (reading.hit && reading.rawM > 0.25 && reading.rawM <= 2.4) {
    return reading.rawM;
  }
  return DEFAULT_WALL_M;
}

function buildHistogram(railMins: number[], brownedFlags: boolean[], brownoutV: number): VoltageBin[] {
  if (railMins.length === 0) return [];
  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of railMins) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const loBound = Math.max(0, Math.floor((Math.min(minV, brownoutV) - 0.25) * 4) / 4);
  const hiBound = Math.max(loBound + 1.0, Math.ceil((Math.max(maxV, brownoutV + 0.6) + 0.15) * 4) / 4);
  const step = (hiBound - loBound) / HISTOGRAM_BINS;
  const bins: VoltageBin[] = Array.from({ length: HISTOGRAM_BINS }, (_, i) => ({
    loV: Number((loBound + i * step).toFixed(3)),
    hiV: Number((loBound + (i + 1) * step).toFixed(3)),
    count: 0,
    brownoutCount: 0,
  }));
  for (let i = 0; i < railMins.length; i++) {
    const idx = Math.min(HISTOGRAM_BINS - 1, Math.max(0, Math.floor((railMins[i] - loBound) / step)));
    bins[idx].count += 1;
    if (brownedFlags[i]) bins[idx].brownoutCount += 1;
  }
  return bins;
}

function buildRecommendation(
  manifest: DigitalTwinManifest,
  survivalPct: number,
  brownoutCount: number,
  collisionCount: number,
  overcurrentCount: number,
  brownoutSocThreshold: number | null,
  worstRailV: number,
  brownoutV: number,
  noSourceModeled: boolean,
): string {
  if (noSourceModeled) {
    return (
      'No battery or USB power source is modeled in this schematic (likely a USB-powered bench board). ' +
      'Add a battery pack or USB 5V power source to evaluate rail sag and brownout margins.'
    );
  }
  if (brownoutCount > 0 && hasActuatorOnLogicRail(manifest)) {
    return (
      'Move motor/pump power off the regulated logic rail onto the raw battery or a dedicated switching buck rail, ' +
      'and add a 470–1000 µF bulk capacitor at the logic rail to stop brownout resets.'
    );
  }
  if (brownoutCount >= collisionCount && brownoutCount > 0) {
    const socPct = brownoutSocThreshold !== null ? `${Math.round(brownoutSocThreshold * 100)}%` : 'low';
    const parts = [
      `Rail sagged to ${worstRailV.toFixed(2)}V (< ${brownoutV.toFixed(2)}V brownout) up to ~${socPct} SoC.`,
      'Use a higher-discharge battery or fresh low-R_int cells, add bulk decoupling capacitance (≥470 µF),',
      overcurrentCount > 0 ? 'and add current limiting or soft-start PWM ramping to avoid stall spikes.' : 'or power logic via a separate buck regulator.',
    ];
    return parts.join(' ');
  }
  if (collisionCount > 0) {
    return (
      'Obstacle-stop collisions dominated: increase the ultrasonic stop threshold (e.g. +10–15 cm margin), ' +
      'add median filtering over 3–5 range pings, and reduce cruise PWM duty on low-friction floors.'
    );
  }
  if (overcurrentCount > 0) {
    return (
      'Design avoided resets and collisions, but hit stall overcurrent. ' +
      'Consider a higher-current motor driver or PWM current ramping during startup.'
    );
  }
  const marginV = worstRailV - brownoutV;
  return (
    `Passed ${survivalPct.toFixed(1)}% of swept trials with ${marginV.toFixed(2)}V worst-case rail margin above ` +
    `${brownoutV.toFixed(2)}V brownout. Ready for hardware bench build.`
  );
}

/**
 * Run a deterministic Monte Carlo electrical + kinematic survival sweep.
 */
export function runMonteCarloSurvival(
  manifest: DigitalTwinManifest,
  options: MonteCarloOptions = {},
): SurvivalCertificate {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const opts = normalizeMonteCarloOptions(options);
  const rng = mulberry32(opts.seed);

  const brownoutV = findPrimaryBrownoutV(manifest);
  const logicNetId = manifest.electrical.board?.mainRailNetId ?? null;
  const hasUsbRegulator = manifest.electrical.regulators.some((r) => r.kind === 'usb');
  const noSourceModeled = manifest.electrical.sources.length === 0 && !hasUsbRegulator;
  const usbOnly =
    manifest.electrical.sources.length === 0 ||
    manifest.electrical.sources.every((s) => s.kind === 'usb' || s.capacityMah === 0);
  const motors = manifest.robot.motors;
  const servos = manifest.robot.servos;
  const pumps = manifest.electrical.pumps;
  const relays = manifest.electrical.relays;
  const isMobile = manifest.robot.mobile && motors.length > 0;
  const hasUltrasonic = manifest.sensors.some((s) => s.type === 'ultrasonic');

  const baseMassKg = Math.max(0.15, manifest.robot.totalMassKg || 0.8);
  const baseFriction = Math.max(0.2, manifest.arena.ground.friction || 0.8);
  const wallDistM = resolveTestWallDistanceM(manifest);
  const avgWheelRadiusM =
    motors.length > 0
      ? motors.reduce((acc, m) => acc + Math.max(0.01, m.electrical.wheelRadiusM), 0) / motors.length
      : 0.033;
  const maxDriverA = manifest.electrical.drivers.reduce((m, d) => Math.max(m, d.maxCurrentA), 1.5);
  const maxRegA = manifest.electrical.regulators.reduce((m, r) => Math.max(m, r.maxCurrentA), 0.8);

  const dt = 0.05; // 20 Hz outer step for fast browser-side Monte Carlo
  const substepS = 0.01;
  const steps = Math.max(10, Math.round(opts.scenarioDurationS / dt));
  const stopTriggerM = 0.35;
  const collisionClearanceM = 0.03;

  const paramSamples: Record<SensitivityParam, number[]> = {
    soc: [],
    rintScale: [],
    frictionScale: [],
    torqueScale: [],
    massScale: [],
    noiseM: [],
  };
  const failedFlags: number[] = [];
  const railMins: number[] = [];
  const brownedFlags: boolean[] = [];

  let survivalCount = 0;
  let brownoutCount = 0;
  let collisionCount = 0;
  let overcurrentCount = 0;
  let worstRailV = Infinity;
  let peakCurrentA = 0;
  let brownoutSocThreshold: number | null = null;
  const sampleFailures: SampleFailure[] = [];

  for (let i = 0; i < opts.trials; i++) {
    const soc = sampleUniform(rng, opts.socRange);
    const rintScale = sampleUniform(rng, opts.rintScaleRange);
    const frictionScale = sampleUniform(rng, opts.frictionScaleRange);
    const torqueScale = sampleUniform(rng, opts.torqueScaleRange);
    const massScale = sampleUniform(rng, opts.massScaleRange);
    const noiseM = opts.noiseStdM > 0 ? Math.abs(gaussian(rng)) * opts.noiseStdM : 0;

    const twin = buildPerturbedTwin(manifest, rintScale, torqueScale);
    const solver = new ElectricalSolver(twin, { initialSoc: soc, substepS });
    const massKg = baseMassKg * massScale;
    const muEff = baseFriction * frictionScale;

    let posM = 0;
    let velMps = 0;
    let braking = false;
    let minClearanceM = wallDistM;
    let trialMinRailV = Infinity;
    let trialPeakCurrentA = 0;
    let trialBrownout = false;
    let trialCollision = false;
    let trialOvercurrent = false;

    for (let s = 0; s < steps; s++) {
      const t = s * dt;
      const inputs: SolverInputs = {};

      if (isMobile) {
        const trueDistM = wallDistM - posM;
        const measuredDistM = hasUltrasonic
          ? Math.max(0.02, trueDistM + gaussian(rng) * opts.noiseStdM)
          : trueDistM;
        if (!braking && hasUltrasonic && measuredDistM <= stopTriggerM) {
          braking = true;
        }
        const stallPhase = !hasUltrasonic && t >= opts.scenarioDurationS * 0.6 && t < opts.scenarioDurationS * 0.78;
        const duty = braking ? 0 : t < 0.35 ? 0.9 : stallPhase ? 0.9 : 0.65;
        const omega = stallPhase ? 0 : velMps / avgWheelRadiusM;

        const motorCmds: NonNullable<SolverInputs['motors']> = {};
        const wheelSpeeds: NonNullable<SolverInputs['wheels']> = {};
        for (const m of motors) {
          motorCmds[m.id] = { duty, brake: braking };
          wheelSpeeds[m.id] = omega;
        }
        inputs.motors = motorCmds;
        inputs.wheels = wheelSpeeds;
      }

      if (servos.length > 0) {
        const servoCmds: NonNullable<SolverInputs['servos']> = {};
        const target = 45 + ((Math.sin(t * 2.5) + 1) / 2) * 90;
        // Nominal panning/scan servo sweep (not mechanically blocked).
        for (const sv of servos) {
          servoCmds[sv.id] = {
            targetDeg: target,
            actualDeg: target - 3,
            stalled: false,
          };
        }
        inputs.servos = servoCmds;
      }

      if (relays.length > 0) {
        const relayCmds: NonNullable<SolverInputs['relays']> = {};
        const on = t >= 0.4 && t <= opts.scenarioDurationS * 0.65;
        for (const r of relays) relayCmds[r.id] = on;
        inputs.relays = relayCmds;
      }

      if (pumps.length > 0) {
        const pumpCmds: NonNullable<SolverInputs['pumps']> = {};
        const on = t >= 0.4 && t <= opts.scenarioDurationS * 0.65;
        for (const p of pumps) pumpCmds[p.id] = on;
        inputs.pumps = pumpCmds;
      }

      const out = solver.step(dt, inputs);

      // Update kinematic state for mobile rovers
      if (isMobile) {
        let totalTorqueNm = 0;
        for (const m of motors) {
          totalTorqueNm += Math.abs(out.motors[m.id]?.torqueNm ?? 0);
        }
        const maxTractionN = muEff * massKg * GRAVITY;
        if (braking) {
          const decel = Math.min(maxTractionN / massKg, 2.4 * Math.max(0.35, frictionScale));
          velMps = Math.max(0, velMps - decel * dt);
        } else {
          const rawDriveN = totalTorqueNm / avgWheelRadiusM;
          const driveN = Math.min(rawDriveN, maxTractionN);
          const rollingDragN = muEff * massKg * GRAVITY * 0.08 + velMps * 1.1;
          const netForceN = driveN - rollingDragN;
          velMps = Math.max(0, Math.min(0.85, velMps + (netForceN / massKg) * dt));
        }
        posM += velMps * dt;
        const clearanceM = wallDistM - posM;
        if (clearanceM < minClearanceM) minClearanceM = clearanceM;
        if (hasUltrasonic && clearanceM <= collisionClearanceM) {
          trialCollision = true;
          velMps = 0;
          braking = true;
        }
      }

      // Inspect rail voltage
      const logicRail = logicNetId ? out.rails[logicNetId] : undefined;
      let stepRailV = logicRail ? logicRail.voltageV : Infinity;
      if (!logicRail) {
        for (const r of Object.values(out.rails)) {
          if (r.voltageV < stepRailV) stepRailV = r.voltageV;
        }
      }
      if (!Number.isFinite(stepRailV)) {
        stepRailV = out.batteryV;
      }
      if (stepRailV < trialMinRailV) trialMinRailV = stepRailV;
      if (
        !noSourceModeled &&
        (out.brownout || (logicRail ? logicRail.voltageV < logicRail.brownoutV : stepRailV < brownoutV))
      ) {
        trialBrownout = true;
      }

      // Compute peak current without double-counting when sourceCurrents are populated.
      // Fall back to regulator rail loads (then actuator currents) when source.plusNetId === null
      // or the manifest has zero modeled sources (e.g. USB-only boards).
      let stepCurrentA = out.totalCurrentA;
      if (stepCurrentA <= 1e-6) {
        let railSum = 0;
        for (const r of Object.values(out.rails)) railSum += Math.max(0, r.currentA);
        if (railSum > 1e-6) {
          stepCurrentA = railSum;
        } else {
          let loadSum = 0;
          for (const m of Object.values(out.motors)) loadSum += Math.abs(m.currentA);
          for (const sv of Object.values(out.servos)) loadSum += Math.max(0, sv.currentA);
          for (const p of Object.values(out.pumps)) loadSum += Math.max(0, p.currentA);
          stepCurrentA = loadSum;
        }
      }
      if (stepCurrentA > trialPeakCurrentA) trialPeakCurrentA = stepCurrentA;
      if (
        (logicRail && logicRail.currentA > maxRegA * 1.25) ||
        Object.values(out.motors).some((m) => m.stalled && Math.abs(m.currentA) > maxDriverA * 1.15)
      ) {
        trialOvercurrent = true;
      }
    }

    if (!Number.isFinite(trialMinRailV)) trialMinRailV = 0;
    const survived = !trialBrownout && !trialCollision;
    if (survived) survivalCount += 1;
    if (trialBrownout) {
      brownoutCount += 1;
      if (brownoutSocThreshold === null || soc > brownoutSocThreshold) {
        brownoutSocThreshold = soc;
      }
    }
    if (trialCollision) collisionCount += 1;
    if (trialOvercurrent) overcurrentCount += 1;

    if (trialMinRailV < worstRailV) worstRailV = trialMinRailV;
    if (trialPeakCurrentA > peakCurrentA) peakCurrentA = trialPeakCurrentA;

    paramSamples.soc.push(soc);
    paramSamples.rintScale.push(rintScale);
    paramSamples.frictionScale.push(frictionScale);
    paramSamples.torqueScale.push(torqueScale);
    paramSamples.massScale.push(massScale);
    paramSamples.noiseM.push(noiseM);
    failedFlags.push(survived ? 0 : 1);
    railMins.push(trialMinRailV);
    brownedFlags.push(trialBrownout);

    if (!survived && sampleFailures.length < MAX_SAMPLE_FAILURES) {
      sampleFailures.push({
        trial: i + 1,
        reason: trialBrownout && trialCollision ? 'brownout+collision' : trialBrownout ? 'brownout' : 'collision',
        soc: Number(soc.toFixed(3)),
        rintScale: Number(rintScale.toFixed(3)),
        frictionScale: Number(frictionScale.toFixed(3)),
        torqueScale: Number(torqueScale.toFixed(3)),
        massScale: Number(massScale.toFixed(3)),
        noiseM: Number(noiseM.toFixed(4)),
        minRailV: Number(trialMinRailV.toFixed(3)),
        peakCurrentA: Number(trialPeakCurrentA.toFixed(3)),
        minClearanceM: Number(minClearanceM.toFixed(3)),
        overcurrent: trialOvercurrent,
      });
    }
  }

  if (!Number.isFinite(worstRailV)) worstRailV = 0;

  // Compute sorted sensitivity correlations (failure = 1, survival = 0)
  const rawCorrs = (Object.keys(paramSamples) as SensitivityParam[]).map((param) => ({
    param,
    correlation: pearsonCorrelation(paramSamples[param], failedFlags),
  }));
  // When every trial has the same binary outcome (all pass / all fail), correlate with rail sag instead
  const allSameOutcome = survivalCount === 0 || survivalCount === opts.trials;
  const targetSeries = allSameOutcome ? railMins.map((v) => -v) : failedFlags;
  const finalCorrs = rawCorrs.map(({ param }) => {
    const corr = allSameOutcome ? pearsonCorrelation(paramSamples[param], targetSeries) : pearsonCorrelation(paramSamples[param], failedFlags);
    return { param, correlation: Number(corr.toFixed(4)) };
  });
  const totalAbs = finalCorrs.reduce((acc, c) => acc + Math.abs(c.correlation), 0);
  const sensitivities: SensitivityItem[] = finalCorrs
    .map(({ param, correlation }) => ({
      param,
      label: PARAM_LABELS[param],
      correlation,
      impact: totalAbs > 1e-6 ? Number((Math.abs(correlation) / totalAbs).toFixed(4)) : 0,
      direction:
        Math.abs(correlation) < 0.08
          ? ('neutral' as const)
          : correlation > 0
            ? ('higher_hurts' as const)
            : ('lower_hurts' as const),
    }))
    .sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));

  const survivalPct = Number(((survivalCount / opts.trials) * 100).toFixed(1));
  const histogram = buildHistogram(railMins, brownedFlags, brownoutV);
  const recommendation = buildRecommendation(
    manifest,
    survivalPct,
    brownoutCount,
    collisionCount,
    overcurrentCount,
    brownoutSocThreshold,
    worstRailV,
    brownoutV,
    noSourceModeled,
  );
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    seed: opts.seed,
    trials: opts.trials,
    survivalCount,
    brownoutCount,
    collisionCount,
    overcurrentCount,
    survivalPct,
    worstRailV: Number(worstRailV.toFixed(3)),
    peakCurrentA: Number(peakCurrentA.toFixed(3)),
    brownoutV: Number(brownoutV.toFixed(3)),
    brownoutSocThreshold: brownoutSocThreshold === null ? null : Number(brownoutSocThreshold.toFixed(3)),
    sensitivities,
    recommendation,
    histogram,
    sampleFailures,
    usbOnly,
    noSourceModeled,
    projectName: manifest.meta.name || manifest.meta.projectId,
    generatedAt: new Date().toISOString(),
    durationMs: Math.max(0, Math.round(t1 - t0)),
    options: opts,
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Generate a self-contained SVG survival certificate badge with mini rail histogram. */
export function buildSurvivalCertificateSvg(cert: SurvivalCertificate): string {
  const isUnmodeled = !!cert.noSourceModeled;
  const accent = isUnmodeled ? '#1659a4' : cert.survivalPct >= 90 ? '#0f8a5f' : cert.survivalPct >= 60 ? '#d97706' : '#c0392b';
  const softBg = isUnmodeled ? '#eef6ff' : cert.survivalPct >= 90 ? '#ecfdf5' : cert.survivalPct >= 60 ? '#fffbeb' : '#fef2f2';
  const statusLabel = isUnmodeled ? 'USB / NO SRC' : cert.survivalPct >= 90 ? 'CERTIFIED' : cert.survivalPct >= 60 ? 'MARGINAL' : 'AT RISK';
  const title = escapeXml(cert.projectName || 'Breadbox Device');
  const socNote = cert.brownoutSocThreshold !== null ? `${Math.round(cert.brownoutSocThreshold * 100)}%` : 'None';

  // Mini histogram bars
  const histX = 24;
  const histY = 128;
  const histW = 372;
  const histH = 54;
  const bins = cert.histogram;
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const barW = bins.length > 0 ? Math.max(8, histW / bins.length - 4) : 10;
  const barsSvg = bins
    .map((b, i) => {
      const h = Math.round((b.count / maxCount) * (histH - 12));
      const x = histX + i * (histW / Math.max(1, bins.length)) + 2;
      const y = histY + histH - 12 - h;
      const failH = b.count > 0 ? Math.round((b.brownoutCount / maxCount) * (histH - 12)) : 0;
      const failY = histY + histH - 12 - failH;
      return [
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, h)}" rx="2" fill="#0f8a5f" opacity="0.72" />`,
        failH > 0
          ? `<rect x="${x.toFixed(1)}" y="${failY.toFixed(1)}" width="${barW.toFixed(1)}" height="${failH}" rx="2" fill="#c0392b" />`
          : '',
      ].join('');
    })
    .join('');

  const minLabel = bins.length > 0 ? `${bins[0].loV.toFixed(1)}V` : '0.0V';
  const maxLabel = bins.length > 0 ? `${bins[bins.length - 1].hiV.toFixed(1)}V` : '5.5V';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="220" viewBox="0 0 420 220" role="img" aria-label="Breadbox Survival Certificate">`,
    `<rect x="1" y="1" width="418" height="218" rx="14" fill="#ffffff" stroke="#deded6" stroke-width="2" />`,
    `<rect x="1" y="1" width="418" height="58" rx="14" fill="${softBg}" />`,
    `<rect x="1" y="45" width="418" height="14" fill="${softBg}" />`,
    `<line x1="1" y1="59" x2="419" y2="59" stroke="#e4e4dc" stroke-width="1" />`,
    `<text x="24" y="27" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" font-weight="700" fill="#555550" letter-spacing="0.06em">BREADBOX SURVIVAL CERTIFICATE</text>`,
    `<text x="24" y="46" font-family="ui-sans-serif, system-ui, sans-serif" font-size="15" font-weight="700" fill="#1a1a1a">${title}</text>`,
    `<rect x="308" y="16" width="88" height="28" rx="14" fill="${accent}" />`,
    `<text x="352" y="34" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" font-weight="800" fill="#ffffff">${statusLabel}</text>`,
    `<text x="24" y="96" font-family="ui-monospace, SFMono-Regular, monospace" font-size="30" font-weight="800" fill="${accent}">${cert.survivalPct.toFixed(1)}%</text>`,
    `<text x="24" y="114" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10.5" fill="#666660">${cert.survivalCount}/${cert.trials} survived · seed ${cert.seed}</text>`,
    `<text x="172" y="84" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#666660">WORST RAIL</text>`,
    `<text x="172" y="100" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700" fill="#1a1a1a">${cert.worstRailV.toFixed(2)} V</text>`,
    `<text x="256" y="84" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#666660">PEAK CURRENT</text>`,
    `<text x="256" y="100" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700" fill="#1a1a1a">${cert.peakCurrentA.toFixed(2)} A</text>`,
    `<text x="348" y="84" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#666660">BO SoC MAX</text>`,
    `<text x="348" y="100" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700" fill="#1a1a1a">${socNote}</text>`,
    `<line x1="${histX}" y1="${histY + histH - 12}" x2="${histX + histW}" y2="${histY + histH - 12}" stroke="#d5d5cd" stroke-width="1" />`,
    barsSvg,
    `<text x="${histX}" y="${histY + histH}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="9.5" fill="#6b6b64">${minLabel}</text>`,
    `<text x="${histX + histW / 2}" y="${histY + histH}" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="9.5" fill="#6b6b64">Min Rail Voltage Distribution (brownout: ${cert.brownoutCount}, collision: ${cert.collisionCount})</text>`,
    `<text x="${histX + histW}" y="${histY + histH}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, monospace" font-size="9.5" fill="#6b6b64">${maxLabel}</text>`,
    `<text x="24" y="204" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#6b6b64">Sweep time: ${cert.durationMs} ms · Brownout limit: ${cert.brownoutV.toFixed(2)} V</text>`,
    `</svg>`,
  ].join('\n');
}

export function formatSurvivalCertificateJson(cert: SurvivalCertificate): string {
  return JSON.stringify(cert, null, 2);
}

function triggerBrowserDownload(content: string, mime: string, filename: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeSlug(name: string): string {
  return (name || 'breadbox').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'breadbox';
}

export function downloadSurvivalCertificateJson(cert: SurvivalCertificate, filename?: string): void {
  triggerBrowserDownload(
    formatSurvivalCertificateJson(cert),
    'application/json;charset=utf-8',
    filename ?? `${safeSlug(cert.projectName)}-survival-certificate.json`,
  );
}

export function downloadSurvivalCertificateSvg(cert: SurvivalCertificate, filename?: string): void {
  triggerBrowserDownload(
    buildSurvivalCertificateSvg(cert),
    'image/svg+xml;charset=utf-8',
    filename ?? `${safeSlug(cert.projectName)}-survival-certificate.svg`,
  );
}
