/**
 * Stepper motor driver state machine (STEP / DIR / ENABLE + microstepping).
 *
 * Uses an exact fixed-point tick grid of 256 ticks per full step so switching
 * microstepping ratios mid-motion never introduces floating-point drift.
 */
export type MicrosteppingFactor = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256;

const VALID_MICROSTEPS = new Set<number>([1, 2, 4, 8, 16, 32, 64, 128, 256]);
const TICKS_PER_FULL_STEP = 256;

export interface StepperMotorOptions {
  /** Full steps per mechanical revolution (default: 200 = 1.8°/step). */
  stepsPerRev?: number;
  /** Microstepping divisor (default: 1). */
  microstepping?: MicrosteppingFactor;
  /** Whether ENABLE pin is active-low (default: true, matches A4988/DRV8825/TMC). */
  enableActiveLow?: boolean;
  /** Invert direction polarity (default: false). */
  dirInverted?: boolean;
  /** Initial enable state (default: true). */
  initialEnabled?: boolean;
  /** Optional minimum bound in full steps. */
  minFullStep?: number;
  /** Optional maximum bound in full steps. */
  maxFullStep?: number;
  /** Optional initial position in full steps (default: 0). */
  initialFullStep?: number;
  /** Timeout (µs) after which reported RPM decays to 0 when no steps arrive (default: 1_000_000). */
  rpmTimeoutUs?: number;
  /** Optional maximum rated RPM; exceeding it increments `overSpeedEvents`. */
  maxRpm?: number;
}

export interface StepperMotorState {
  enabled: boolean;
  direction: 1 | -1;
  stepsPerRev: number;
  microstepping: MicrosteppingFactor;
  positionFullSteps: number;
  positionMicrosteps: number;
  angleDeg: number;
  normalizedAngleDeg: number;
  rpm: number;
  stepCount: number;
  ignoredStepCount: number;
  reversals: number;
  limitHit: 'min' | 'max' | null;
  overSpeedEvents: number;
}

export class StepperMotorDevice {
  readonly stepsPerRev: number;
  readonly enableActiveLow: boolean;
  readonly dirInverted: boolean;
  readonly rpmTimeoutUs: number;
  readonly maxRpm: number | null;

  private microstepping: MicrosteppingFactor;
  private enabled: boolean;
  private direction: 1 | -1 = 1;
  private prevStepPin = 0;

  private readonly minTicks: number | null;
  private readonly maxTicks: number | null;
  private readonly initialTicks: number;
  private positionTicks: number;

  private stepCount = 0;
  private ignoredStepCount = 0;
  private reversals = 0;
  private lastMotionDir: 1 | -1 | 0 = 0;
  private limitHit: 'min' | 'max' | null = null;

  private lastStepUs: number | null = null;
  private lastIntervalUs: number | null = null;
  private currentRpm = 0;
  private overSpeedEvents = 0;

  constructor(options: StepperMotorOptions = {}) {
    const stepsPerRev = options.stepsPerRev ?? 200;
    if (!Number.isInteger(stepsPerRev) || stepsPerRev < 1) {
      throw new RangeError(`stepsPerRev must be an integer >= 1, got ${stepsPerRev}`);
    }
    this.stepsPerRev = stepsPerRev;

    const micro = options.microstepping ?? 1;
    if (!VALID_MICROSTEPS.has(micro)) {
      throw new RangeError(`Invalid microstepping factor: ${micro}`);
    }
    this.microstepping = micro;
    this.enableActiveLow = options.enableActiveLow ?? true;
    this.dirInverted = options.dirInverted ?? false;
    this.enabled = options.initialEnabled ?? true;
    this.rpmTimeoutUs = options.rpmTimeoutUs !== undefined && options.rpmTimeoutUs > 0 ? options.rpmTimeoutUs : 1_000_000;
    this.maxRpm = options.maxRpm !== undefined && Number.isFinite(options.maxRpm) && options.maxRpm > 0 ? options.maxRpm : null;

    this.minTicks = options.minFullStep !== undefined && Number.isFinite(options.minFullStep)
      ? Math.round(options.minFullStep * TICKS_PER_FULL_STEP)
      : null;
    this.maxTicks = options.maxFullStep !== undefined && Number.isFinite(options.maxFullStep)
      ? Math.round(options.maxFullStep * TICKS_PER_FULL_STEP)
      : null;
    if (this.minTicks !== null && this.maxTicks !== null && this.minTicks > this.maxTicks) {
      throw new RangeError('minFullStep must be <= maxFullStep');
    }

    const init = options.initialFullStep !== undefined && Number.isFinite(options.initialFullStep)
      ? Math.round(options.initialFullStep * TICKS_PER_FULL_STEP)
      : 0;
    this.initialTicks = this.clampTicks(init).ticks;
    this.positionTicks = this.initialTicks;
  }

  private clampTicks(ticks: number): { ticks: number; limit: 'min' | 'max' | null } {
    if (this.minTicks !== null && ticks < this.minTicks) {
      return { ticks: this.minTicks, limit: 'min' };
    }
    if (this.maxTicks !== null && ticks > this.maxTicks) {
      return { ticks: this.maxTicks, limit: 'max' };
    }
    return { ticks, limit: null };
  }

  reset(): void {
    this.positionTicks = this.initialTicks;
    this.prevStepPin = 0;
    this.stepCount = 0;
    this.ignoredStepCount = 0;
    this.reversals = 0;
    this.lastMotionDir = 0;
    this.limitHit = null;
    this.lastStepUs = null;
    this.lastIntervalUs = null;
    this.currentRpm = 0;
    this.overSpeedEvents = 0;
    this.direction = this.dirInverted ? -1 : 1;
  }

  /** Set the ENABLE pin logic level (active-low by default). */
  setEnablePin(level: number | boolean): void {
    const high = Boolean(level);
    this.enabled = this.enableActiveLow ? !high : high;
    if (!this.enabled) {
      this.currentRpm = 0;
      this.lastIntervalUs = null;
      this.lastStepUs = null;
    }
  }

  /** Set motor enabled state directly (logical, independent of pin polarity). */
  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.currentRpm = 0;
      this.lastIntervalUs = null;
      this.lastStepUs = null;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Set DIR pin logic level (high = +1 unless dirInverted). */
  setDirectionPin(level: number | boolean): void {
    const high = Boolean(level);
    const nextDir: 1 | -1 = (high !== this.dirInverted) ? 1 : -1;
    this.direction = nextDir;
  }

  /** Set logical step direction (+1 CW / forward, -1 CCW / reverse). */
  setDirection(dir: 1 | -1): void {
    this.direction = dir >= 0 ? 1 : -1;
  }

  getDirection(): 1 | -1 {
    return this.direction;
  }

  getMicrostepping(): MicrosteppingFactor {
    return this.microstepping;
  }

  setMicrostepping(factor: MicrosteppingFactor): void {
    if (!VALID_MICROSTEPS.has(factor)) {
      throw new RangeError(`Invalid microstepping factor: ${factor}`);
    }
    this.microstepping = factor;
  }

  /** Drive the STEP pin; rising edge (0 -> 1) executes one microstep. */
  stepPin(level: number | boolean, timestampUs?: number): boolean {
    const next = level ? 1 : 0;
    const rising = this.prevStepPin === 0 && next === 1;
    this.prevStepPin = next;
    if (!rising) return false;
    return this.advanceOneMicrostep(timestampUs);
  }

  /** Pulse `count` microsteps in the current direction (or return false if disabled/blocked). */
  step(count = 1, timestampUs?: number): number {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`step count must be an integer >= 0, got ${count}`);
    }
    let moved = 0;
    for (let i = 0; i < count; i++) {
      const ts = i === count - 1 ? timestampUs : undefined;
      if (this.advanceOneMicrostep(ts)) moved++;
    }
    return moved;
  }

  private advanceOneMicrostep(timestampUs?: number): boolean {
    if (!this.enabled) {
      this.ignoredStepCount++;
      return false;
    }
    if (this.lastMotionDir !== 0 && this.lastMotionDir !== this.direction) {
      this.reversals++;
      // Reset inter-step RPM state on direction reversal
      this.lastIntervalUs = null;
      this.lastStepUs = null;
      this.currentRpm = 0;
    }
    this.lastMotionDir = this.direction;

    const deltaTicks = this.direction * (TICKS_PER_FULL_STEP / this.microstepping);
    const { ticks, limit } = this.clampTicks(this.positionTicks + deltaTicks);
    this.limitHit = limit;
    if (ticks === this.positionTicks) {
      this.currentRpm = 0;
      return false;
    }
    this.positionTicks = ticks;
    this.stepCount++;

    if (timestampUs !== undefined && Number.isFinite(timestampUs)) {
      if (this.lastStepUs !== null && timestampUs > this.lastStepUs) {
        const dtUs = timestampUs - this.lastStepUs;
        this.lastIntervalUs = dtUs;
        const magRpm = 60_000_000 / (dtUs * this.stepsPerRev * this.microstepping);
        this.currentRpm = this.direction * magRpm;
        if (this.maxRpm !== null && magRpm > this.maxRpm) {
          this.overSpeedEvents++;
        }
      }
      this.lastStepUs = timestampUs;
    }
    return true;
  }

  getPositionFullSteps(): number {
    return this.positionTicks / TICKS_PER_FULL_STEP;
  }

  getPositionMicrosteps(): number {
    return (this.positionTicks * this.microstepping) / TICKS_PER_FULL_STEP;
  }

  getAngleDeg(): number {
    return (this.positionTicks / TICKS_PER_FULL_STEP) * (360 / this.stepsPerRev);
  }

  getNormalizedAngleDeg(): number {
    const raw = this.getAngleDeg() % 360;
    return raw < 0 ? raw + 360 : raw;
  }

  getRpm(nowUs?: number): number {
    if (!this.enabled) return 0;
    if (nowUs !== undefined && this.lastStepUs !== null && Number.isFinite(nowUs)) {
      const elapsed = nowUs - this.lastStepUs;
      const timeout = this.lastIntervalUs !== null
        ? Math.max(this.rpmTimeoutUs, this.lastIntervalUs * 4)
        : this.rpmTimeoutUs;
      if (elapsed > timeout) return 0;
    }
    return this.currentRpm;
  }

  state(nowUs?: number): StepperMotorState {
    return {
      enabled: this.enabled,
      direction: this.direction,
      stepsPerRev: this.stepsPerRev,
      microstepping: this.microstepping,
      positionFullSteps: this.getPositionFullSteps(),
      positionMicrosteps: this.getPositionMicrosteps(),
      angleDeg: this.getAngleDeg(),
      normalizedAngleDeg: this.getNormalizedAngleDeg(),
      rpm: this.getRpm(nowUs),
      stepCount: this.stepCount,
      ignoredStepCount: this.ignoredStepCount,
      reversals: this.reversals,
      limitHit: this.limitHit,
      overSpeedEvents: this.overSpeedEvents,
    };
  }
}
