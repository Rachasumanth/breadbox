/**
 * Realistic, deterministic sensor signal envelopes.
 *
 * Applies:
 * - First-order low-pass response lag (`tauMs`) with anti-windup clamping
 * - Bounded linear drift (`driftPerSec`, optional `maxDrift`)
 * - Bounded Gaussian noise from a deterministic Mulberry32 seed (`noiseStdDev`, `noiseBoundSigma`)
 * - Hard saturation clamping (`min`, `max`)
 * - Output deadband / hysteresis (`hysteresis`) and quantization (`resolution`)
 * - Schmitt-trigger threshold helper for digital comparator outputs (LDR DO, soil DO, etc.)
 *
 * Includes factory presets for ultrasonic (HC-SR04), LDR, soil moisture, DHT11/DHT22, and 6-axis IMU.
 */
export interface SensorEnvelopeConfig {
  /** Hard lower saturation limit. */
  min: number;
  /** Hard upper saturation limit. */
  max: number;
  /** Gaussian noise standard deviation in sensor units (default: 0). */
  noiseStdDev?: number;
  /** Noise truncation bound in standard deviations (default: 3). */
  noiseBoundSigma?: number;
  /** Linear drift rate in sensor units per second (default: 0). */
  driftPerSec?: number;
  /** Optional cap on absolute accumulated drift. */
  maxDrift?: number;
  /** First-order low-pass time constant in milliseconds (default: 0 = instantaneous). */
  tauMs?: number;
  /** Deadband hysteresis width: reported value holds until change >= hysteresis (default: 0). */
  hysteresis?: number;
  /** Optional quantization step (e.g. 0.1 for DHT22, 1 for DHT11). */
  resolution?: number;
  /** Deterministic uint32 PRNG seed (default: 0x5eed1234). */
  seed?: number;
}

export interface SeededRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Standard normal sample N(0, 1) via Box-Muller transform. */
  nextGaussian(): number;
  /** Gaussian sample bounded to [-maxAbs, +maxAbs]. */
  nextBoundedGaussian(stdDev: number, boundSigma?: number): number;
  /** Reset PRNG back to initial seed. */
  reset(): void;
}

/** Create a deterministic Mulberry32 PRNG with Box-Muller Gaussian sampling. */
export function createSeededRng(seed = 0x5eed1234): SeededRng {
  const initial = seed >>> 0;
  let state = initial;
  let spare: number | null = null;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextGaussian = (): number => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    let v = 0;
    while (u <= Number.EPSILON) u = next();
    v = next();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    const angle = 2.0 * Math.PI * v;
    spare = mag * Math.sin(angle);
    return mag * Math.cos(angle);
  };

  const nextBoundedGaussian = (stdDev: number, boundSigma = 3): number => {
    if (!Number.isFinite(stdDev) || stdDev <= 0) return 0;
    const sigma = Number.isFinite(boundSigma) && boundSigma > 0 ? boundSigma : 3;
    const limit = stdDev * sigma;
    const raw = nextGaussian() * stdDev;
    return Math.max(-limit, Math.min(limit, raw));
  };

  const reset = (): void => {
    state = initial;
    spare = null;
  };

  return { next, nextGaussian, nextBoundedGaussian, reset };
}

/** Schmitt-trigger binary comparator with configurable low/high hysteresis thresholds. */
export class SchmittTrigger {
  private state: boolean;
  readonly lowThreshold: number;
  readonly highThreshold: number;

  constructor(lowThreshold: number, highThreshold: number, initialState = false) {
    if (!Number.isFinite(lowThreshold) || !Number.isFinite(highThreshold) || lowThreshold > highThreshold) {
      throw new RangeError(`SchmittTrigger requires lowThreshold <= highThreshold (got ${lowThreshold}, ${highThreshold})`);
    }
    this.lowThreshold = lowThreshold;
    this.highThreshold = highThreshold;
    this.state = initialState;
  }

  update(value: number): boolean {
    if (!Number.isFinite(value)) return this.state;
    if (!this.state && value >= this.highThreshold) this.state = true;
    else if (this.state && value <= this.lowThreshold) this.state = false;
    return this.state;
  }

  getState(): boolean {
    return this.state;
  }

  reset(initialState = false): void {
    this.state = initialState;
  }
}

export class SensorEnvelope {
  readonly min: number;
  readonly max: number;
  readonly noiseStdDev: number;
  readonly noiseBoundSigma: number;
  readonly driftPerSec: number;
  readonly maxDrift: number | null;
  readonly tauMs: number;
  readonly hysteresis: number;
  readonly resolution: number | null;

  private readonly rng: SeededRng;
  private readonly initialValue: number | undefined;
  private filtered = 0;
  private reported = 0;
  private initialized = false;
  private drift = 0;
  private timeMs = 0;
  private sampleCount = 0;
  private saturated = false;

  constructor(config: SensorEnvelopeConfig, initialValue?: number) {
    if (!Number.isFinite(config.min) || !Number.isFinite(config.max) || config.min > config.max) {
      throw new RangeError(`SensorEnvelope requires finite min <= max (got ${config.min}, ${config.max})`);
    }
    this.min = config.min;
    this.max = config.max;
    this.noiseStdDev = config.noiseStdDev !== undefined && config.noiseStdDev > 0 ? config.noiseStdDev : 0;
    this.noiseBoundSigma = config.noiseBoundSigma !== undefined && config.noiseBoundSigma > 0 ? config.noiseBoundSigma : 3;
    this.driftPerSec = config.driftPerSec !== undefined && Number.isFinite(config.driftPerSec) ? config.driftPerSec : 0;
    this.maxDrift = config.maxDrift !== undefined && Number.isFinite(config.maxDrift) && config.maxDrift >= 0
      ? config.maxDrift
      : null;
    this.tauMs = config.tauMs !== undefined && config.tauMs > 0 ? config.tauMs : 0;
    this.hysteresis = config.hysteresis !== undefined && config.hysteresis > 0 ? config.hysteresis : 0;
    this.resolution = config.resolution !== undefined && config.resolution > 0 ? config.resolution : null;
    this.rng = createSeededRng(config.seed ?? 0x5eed1234);
    this.initialValue = initialValue;

    if (initialValue !== undefined && Number.isFinite(initialValue)) {
      const clamped = this.clamp(initialValue);
      this.filtered = clamped;
      this.reported = this.quantize(clamped);
      this.initialized = true;
    }
  }

  private clamp(v: number): number {
    return Math.max(this.min, Math.min(this.max, v));
  }

  private quantize(v: number): number {
    if (this.resolution === null) return v;
    const rounded = Math.round(v / this.resolution) * this.resolution;
    // Eliminate binary floating-point artifacts like 23.400000000000002
    return this.clamp(Number(rounded.toPrecision(12)));
  }

  /** Advance the envelope by `dtMs` toward `target` and return the measured value. */
  sample(target: number, dtMs = 0): number {
    if (!Number.isFinite(target)) return this.reported;
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    this.timeMs += dt;
    this.sampleCount++;

    const clampedTarget = this.clamp(target);
    if (!this.initialized) {
      this.filtered = clampedTarget;
      this.initialized = true;
    } else if (this.tauMs > 0 && dt > 0) {
      const alpha = 1 - Math.exp(-dt / this.tauMs);
      this.filtered = this.clamp(this.filtered + (clampedTarget - this.filtered) * alpha);
    } else {
      this.filtered = clampedTarget;
    }

    if (this.driftPerSec !== 0 && dt > 0) {
      this.drift += this.driftPerSec * (dt / 1000);
      if (this.maxDrift !== null) {
        this.drift = Math.max(-this.maxDrift, Math.min(this.maxDrift, this.drift));
      }
    }

    const noise = this.rng.nextBoundedGaussian(this.noiseStdDev, this.noiseBoundSigma);
    const raw = this.filtered + this.drift + noise;
    const clamped = this.clamp(raw);
    this.saturated = target < this.min || target > this.max || raw < this.min || raw > this.max;

    const candidate = this.quantize(clamped);
    const atBoundary = clamped === this.min || clamped === this.max;
    if (this.sampleCount === 1 && this.initialValue === undefined) {
      this.reported = candidate;
    } else if (this.hysteresis <= 0 || atBoundary || Math.abs(candidate - this.reported) >= this.hysteresis) {
      this.reported = candidate;
    }
    return this.reported;
  }

  getValue(): number {
    return this.reported;
  }

  getFilteredValue(): number {
    return this.filtered;
  }

  getDrift(): number {
    return this.drift;
  }

  getTimeMs(): number {
    return this.timeMs;
  }

  getSampleCount(): number {
    return this.sampleCount;
  }

  isSaturated(): boolean {
    return this.saturated;
  }

  reset(initialValue?: number): void {
    this.rng.reset();
    this.drift = 0;
    this.timeMs = 0;
    this.sampleCount = 0;
    this.saturated = false;
    const init = initialValue ?? this.initialValue;
    if (init !== undefined && Number.isFinite(init)) {
      const clamped = this.clamp(init);
      this.filtered = clamped;
      this.reported = this.quantize(clamped);
      this.initialized = true;
    } else {
      this.filtered = 0;
      this.reported = 0;
      this.initialized = false;
    }
  }
}

export interface DhtSignalEnvelope {
  temp: SensorEnvelope;
  humidity: SensorEnvelope;
  sample(targetTempC: number, targetHumidityPct: number, dtMs?: number): { tempC: number; humidityPct: number };
  reset(): void;
}

export interface ImuSample {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
  tempC?: number;
}

export interface ImuEnvelopeOptions {
  accelRangeG?: 2 | 4 | 8 | 16;
  gyroRangeDps?: 250 | 500 | 1000 | 2000;
  accelNoiseStdDev?: number;
  gyroNoiseStdDev?: number;
  gyroDriftPerSec?: number;
  gyroMaxDrift?: number;
  tauMs?: number;
  seed?: number;
}

export interface ImuSignalEnvelope {
  ax: SensorEnvelope;
  ay: SensorEnvelope;
  az: SensorEnvelope;
  gx: SensorEnvelope;
  gy: SensorEnvelope;
  gz: SensorEnvelope;
  temp: SensorEnvelope;
  sample(raw: ImuSample, dtMs?: number): Required<ImuSample>;
  reset(): void;
}

const GRAVITY = 9.80665;

/** HC-SR04 ultrasonic rangefinder envelope (2..400 cm). */
export function createUltrasonicEnvelope(overrides: Partial<SensorEnvelopeConfig> = {}): SensorEnvelope {
  return new SensorEnvelope({
    min: 2,
    max: 400,
    noiseStdDev: 0.3,
    noiseBoundSigma: 3,
    driftPerSec: 0,
    tauMs: 30,
    hysteresis: 0.2,
    resolution: 0.1,
    seed: 0x1001,
    ...overrides,
  });
}

/** LDR photoresistor envelope (default 0..5 V analog output; slow CdS response lag). */
export function createLdrEnvelope(
  overrides: Partial<SensorEnvelopeConfig> = {},
  mode: 'volts' | 'lux' = 'volts',
): SensorEnvelope {
  const base: SensorEnvelopeConfig = mode === 'lux'
    ? {
        min: 0,
        max: 100_000,
        noiseStdDev: 2.5,
        noiseBoundSigma: 3,
        driftPerSec: 0,
        tauMs: 80,
        hysteresis: 1,
        resolution: 0.1,
        seed: 0x2001,
      }
    : {
        min: 0,
        max: 5,
        noiseStdDev: 0.02,
        noiseBoundSigma: 3,
        driftPerSec: 0,
        tauMs: 80,
        hysteresis: 0.01,
        resolution: 0.005,
        seed: 0x2001,
      };
  return new SensorEnvelope({ ...base, ...overrides });
}

/** Capacitive soil moisture envelope (0..100 %, slow diffusion lag + slight drift). */
export function createSoilMoistureEnvelope(overrides: Partial<SensorEnvelopeConfig> = {}): SensorEnvelope {
  return new SensorEnvelope({
    min: 0,
    max: 100,
    noiseStdDev: 0.5,
    noiseBoundSigma: 3,
    driftPerSec: 0.01,
    maxDrift: 2.0,
    tauMs: 500,
    hysteresis: 0.5,
    resolution: 0.1,
    seed: 0x3001,
    ...overrides,
  });
}

/** DHT11 / DHT22 temperature & humidity paired envelopes. */
export function createDhtEnvelope(
  variant: 'dht11' | 'dht22' = 'dht22',
  overrides: { temp?: Partial<SensorEnvelopeConfig>; humidity?: Partial<SensorEnvelopeConfig>; seed?: number } = {},
): DhtSignalEnvelope {
  const seed = overrides.seed ?? 0x4001;
  const temp = variant === 'dht11'
    ? new SensorEnvelope({
        min: 0,
        max: 50,
        noiseStdDev: 0.5,
        noiseBoundSigma: 3,
        tauMs: 2000,
        hysteresis: 0.5,
        resolution: 1,
        seed,
        ...overrides.temp,
      })
    : new SensorEnvelope({
        min: -40,
        max: 80,
        noiseStdDev: 0.15,
        noiseBoundSigma: 3,
        tauMs: 1500,
        hysteresis: 0.1,
        resolution: 0.1,
        seed,
        ...overrides.temp,
      });
  const humidity = variant === 'dht11'
    ? new SensorEnvelope({
        min: 20,
        max: 90,
        noiseStdDev: 1.5,
        noiseBoundSigma: 3,
        tauMs: 2000,
        hysteresis: 1,
        resolution: 1,
        seed: seed + 1,
        ...overrides.humidity,
      })
    : new SensorEnvelope({
        min: 0,
        max: 100,
        noiseStdDev: 0.6,
        noiseBoundSigma: 3,
        tauMs: 1500,
        hysteresis: 0.2,
        resolution: 0.1,
        seed: seed + 1,
        ...overrides.humidity,
      });

  return {
    temp,
    humidity,
    sample(targetTempC: number, targetHumidityPct: number, dtMs = 0) {
      return {
        tempC: temp.sample(targetTempC, dtMs),
        humidityPct: humidity.sample(targetHumidityPct, dtMs),
      };
    },
    reset() {
      temp.reset();
      humidity.reset();
    },
  };
}

/** 6-axis IMU (accel m/s², gyro rad/s, die temp °C) signal envelope bundle. */
export function createImuEnvelope(options: ImuEnvelopeOptions = {}): ImuSignalEnvelope {
  const aMax = (options.accelRangeG ?? 2) * GRAVITY;
  const gMax = ((options.gyroRangeDps ?? 250) * Math.PI) / 180;
  const seed = options.seed ?? 0x5001;
  const tauMs = options.tauMs ?? 10;
  const aNoise = options.accelNoiseStdDev ?? 0.04; // m/s²
  const gNoise = options.gyroNoiseStdDev ?? 0.002; // rad/s
  const gDrift = options.gyroDriftPerSec ?? 0.0002; // rad/s per s
  const gMaxDrift = options.gyroMaxDrift ?? 0.05;

  const makeAccel = (offset: number) =>
    new SensorEnvelope({
      min: -aMax,
      max: aMax,
      noiseStdDev: aNoise,
      noiseBoundSigma: 3,
      tauMs,
      seed: seed + offset,
    });
  const makeGyro = (offset: number) =>
    new SensorEnvelope({
      min: -gMax,
      max: gMax,
      noiseStdDev: gNoise,
      noiseBoundSigma: 3,
      driftPerSec: gDrift,
      maxDrift: gMaxDrift,
      tauMs,
      seed: seed + offset,
    });

  const ax = makeAccel(0);
  const ay = makeAccel(1);
  const az = makeAccel(2);
  const gx = makeGyro(3);
  const gy = makeGyro(4);
  const gz = makeGyro(5);
  const temp = new SensorEnvelope({
    min: -40,
    max: 85,
    noiseStdDev: 0.1,
    noiseBoundSigma: 3,
    tauMs: 1000,
    resolution: 0.05,
    seed: seed + 6,
  });

  return {
    ax,
    ay,
    az,
    gx,
    gy,
    gz,
    temp,
    sample(raw: ImuSample, dtMs = 0): Required<ImuSample> {
      return {
        ax: ax.sample(raw.ax, dtMs),
        ay: ay.sample(raw.ay, dtMs),
        az: az.sample(raw.az, dtMs),
        gx: gx.sample(raw.gx, dtMs),
        gy: gy.sample(raw.gy, dtMs),
        gz: gz.sample(raw.gz, dtMs),
        tempC: temp.sample(raw.tempC ?? 25, dtMs),
      };
    },
    reset() {
      ax.reset();
      ay.reset();
      az.reset();
      gx.reset();
      gy.reset();
      gz.reset();
      temp.reset();
    },
  };
}
