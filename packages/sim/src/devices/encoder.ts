/**
 * Quadrature incremental rotary encoder (A/B Gray code + optional SW push button).
 *
 * CW Gray-code sequence:  00 -> 10 -> 11 -> 01 -> 00  (0 -> 2 -> 3 -> 1 -> 0)
 * CCW Gray-code sequence: 00 -> 01 -> 11 -> 10 -> 00  (0 -> 1 -> 3 -> 2 -> 0)
 * Simultaneous A+B transitions (e.g. 00 <-> 11) are tracked as invalid transitions.
 */
const QUAD_TRANSITIONS: readonly number[] = [
  // prev=00 (0)
  0, -1, 1, 0,
  // prev=01 (1)
  1, 0, 0, -1,
  // prev=10 (2)
  -1, 0, 0, 1,
  // prev=11 (3)
  0, 1, -1, 0,
];

const GRAY_SEQUENCE = [0, 2, 3, 1] as const;

export interface QuadratureEncoderOptions {
  /** Mechanical detents per full 360° revolution (default: 20). */
  detentsPerRev?: number;
  /** Quadrature edges per mechanical detent (1, 2, or 4; default: 4). */
  edgesPerDetent?: 1 | 2 | 4;
  /** Invert CW/CCW polarity (default: false). */
  invertDirection?: boolean;
  /** Optional minimum detent bound. */
  minDetent?: number;
  /** Optional maximum detent bound. */
  maxDetent?: number;
  /** Wrap position between minDetent and maxDetent instead of clamping (default: false). */
  wrap?: boolean;
  /** Initial detent position (default: 0). */
  initialDetent?: number;
  /** Push button polarity (default: true = active-low). */
  buttonActiveLow?: boolean;
  /** Timeout (µs) after which reported RPM decays to 0 (default: 1_000_000). */
  rpmTimeoutUs?: number;
}

export interface QuadratureEncoderState {
  a: 0 | 1;
  b: 0 | 1;
  sw: 0 | 1;
  pressed: boolean;
  edgeCount: number;
  detent: number;
  angleDeg: number;
  normalizedAngleDeg: number;
  direction: -1 | 0 | 1;
  rpm: number;
  reversals: number;
  invalidTransitions: number;
  limitHit: 'min' | 'max' | null;
}

export class QuadratureEncoderDevice {
  readonly detentsPerRev: number;
  readonly edgesPerDetent: 1 | 2 | 4;
  readonly invertDirection: boolean;
  readonly wrap: boolean;
  readonly buttonActiveLow: boolean;
  readonly rpmTimeoutUs: number;

  private readonly minEdge: number | null;
  private readonly maxEdge: number | null;
  private readonly initialEdge: number;

  private grayIndex = 0;
  private pinState = 0; // (a << 1) | b
  private edgeCount: number;
  private direction: -1 | 0 | 1 = 0;
  private reversals = 0;
  private invalidTransitions = 0;
  private limitHit: 'min' | 'max' | null = null;
  private pressed = false;

  private lastEdgeUs: number | null = null;
  private lastIntervalUs: number | null = null;
  private currentRpm = 0;

  constructor(options: QuadratureEncoderOptions = {}) {
    const detentsPerRev = options.detentsPerRev ?? 20;
    if (!Number.isInteger(detentsPerRev) || detentsPerRev < 1) {
      throw new RangeError(`detentsPerRev must be an integer >= 1, got ${detentsPerRev}`);
    }
    this.detentsPerRev = detentsPerRev;

    const edgesPerDetent = options.edgesPerDetent ?? 4;
    if (edgesPerDetent !== 1 && edgesPerDetent !== 2 && edgesPerDetent !== 4) {
      throw new RangeError(`edgesPerDetent must be 1, 2, or 4, got ${edgesPerDetent}`);
    }
    this.edgesPerDetent = edgesPerDetent;
    this.invertDirection = options.invertDirection ?? false;
    this.wrap = options.wrap ?? false;
    this.buttonActiveLow = options.buttonActiveLow ?? true;
    this.rpmTimeoutUs = options.rpmTimeoutUs !== undefined && options.rpmTimeoutUs > 0 ? options.rpmTimeoutUs : 1_000_000;

    this.minEdge = options.minDetent !== undefined && Number.isFinite(options.minDetent)
      ? Math.round(options.minDetent) * this.edgesPerDetent
      : null;
    this.maxEdge = options.maxDetent !== undefined && Number.isFinite(options.maxDetent)
      ? Math.round(options.maxDetent) * this.edgesPerDetent
      : null;
    if (this.minEdge !== null && this.maxEdge !== null && this.minEdge > this.maxEdge) {
      throw new RangeError('minDetent must be <= maxDetent');
    }

    const init = (options.initialDetent !== undefined && Number.isFinite(options.initialDetent)
      ? Math.round(options.initialDetent)
      : 0) * this.edgesPerDetent;
    this.initialEdge = this.applyBounds(init).edge;
    this.edgeCount = this.initialEdge;
  }

  private applyBounds(nextEdge: number): { edge: number; limit: 'min' | 'max' | null } {
    if (this.wrap && this.minEdge !== null && this.maxEdge !== null) {
      const span = this.maxEdge - this.minEdge + 1;
      const wrapped = ((((nextEdge - this.minEdge) % span) + span) % span) + this.minEdge;
      return { edge: wrapped, limit: null };
    }
    if (this.minEdge !== null && nextEdge < this.minEdge) {
      return { edge: this.minEdge, limit: 'min' };
    }
    if (this.maxEdge !== null && nextEdge > this.maxEdge) {
      return { edge: this.maxEdge, limit: 'max' };
    }
    return { edge: nextEdge, limit: null };
  }

  reset(): void {
    this.grayIndex = 0;
    this.pinState = 0;
    this.edgeCount = this.initialEdge;
    this.direction = 0;
    this.reversals = 0;
    this.invalidTransitions = 0;
    this.limitHit = null;
    this.pressed = false;
    this.lastEdgeUs = null;
    this.lastIntervalUs = null;
    this.currentRpm = 0;
  }

  /**
   * Feed raw A and B pin logic levels into the quadrature decoder.
   * Returns the decoded edge delta (-1, 0, or +1).
   */
  update(a: number | boolean, b: number | boolean, timestampUs?: number): -1 | 0 | 1 {
    const nextState = ((a ? 1 : 0) << 1) | (b ? 1 : 0);
    if (nextState === this.pinState) return 0;

    const rawDelta = QUAD_TRANSITIONS[this.pinState * 4 + nextState];
    this.pinState = nextState;
    const gIdx = GRAY_SEQUENCE.indexOf(nextState as 0 | 2 | 3 | 1);
    if (gIdx >= 0) this.grayIndex = gIdx;

    if (rawDelta === 0) {
      this.invalidTransitions++;
      return 0;
    }

    const delta = (this.invertDirection ? -rawDelta : rawDelta) as -1 | 1;
    if (this.direction !== 0 && this.direction !== delta) {
      this.reversals++;
      this.lastIntervalUs = null;
      this.lastEdgeUs = null;
      this.currentRpm = 0;
    }
    this.direction = delta;

    const { edge, limit } = this.applyBounds(this.edgeCount + delta);
    this.limitHit = limit;
    const moved = edge !== this.edgeCount;
    this.edgeCount = edge;

    if (moved && timestampUs !== undefined && Number.isFinite(timestampUs)) {
      if (this.lastEdgeUs !== null && timestampUs > this.lastEdgeUs) {
        const dtUs = timestampUs - this.lastEdgeUs;
        this.lastIntervalUs = dtUs;
        const edgesPerRev = this.detentsPerRev * this.edgesPerDetent;
        this.currentRpm = (delta * 60_000_000) / (dtUs * edgesPerRev);
      }
      this.lastEdgeUs = timestampUs;
    } else if (!moved) {
      this.currentRpm = 0;
    }

    return moved ? delta : 0;
  }

  /** Step through valid Gray-code states by `deltaEdges` edges (positive = CW, negative = CCW). */
  rotateEdges(deltaEdges: number, timestampUs?: number): number {
    if (!Number.isInteger(deltaEdges)) {
      throw new RangeError(`deltaEdges must be an integer, got ${deltaEdges}`);
    }
    if (deltaEdges === 0) return 0;
    const stepSign = deltaEdges > 0 ? 1 : -1;
    const grayStep = this.invertDirection ? -stepSign : stepSign;
    const count = Math.abs(deltaEdges);
    let moved = 0;
    for (let i = 0; i < count; i++) {
      this.grayIndex = (this.grayIndex + grayStep + 4) & 3;
      const nextState = GRAY_SEQUENCE[this.grayIndex];
      const a = (nextState >> 1) & 1;
      const b = nextState & 1;
      const d = this.update(a, b, i === count - 1 ? timestampUs : undefined);
      if (d !== 0) moved += d;
    }
    return moved;
  }

  /** Rotate by a whole number of mechanical detents. */
  rotateDetents(deltaDetents: number, timestampUs?: number): number {
    if (!Number.isInteger(deltaDetents)) {
      throw new RangeError(`deltaDetents must be an integer, got ${deltaDetents}`);
    }
    return this.rotateEdges(deltaDetents * this.edgesPerDetent, timestampUs);
  }

  setButton(pressed: boolean): void {
    this.pressed = Boolean(pressed);
  }

  getPins(): { a: 0 | 1; b: 0 | 1; sw: 0 | 1 } {
    const a = ((this.pinState >> 1) & 1) as 0 | 1;
    const b = (this.pinState & 1) as 0 | 1;
    const sw = (this.buttonActiveLow ? (this.pressed ? 0 : 1) : (this.pressed ? 1 : 0)) as 0 | 1;
    return { a, b, sw };
  }

  getEdgeCount(): number {
    return this.edgeCount;
  }

  getDetentCount(): number {
    return Math.trunc(this.edgeCount / this.edgesPerDetent);
  }

  getAngleDeg(): number {
    return (this.edgeCount / (this.detentsPerRev * this.edgesPerDetent)) * 360;
  }

  getNormalizedAngleDeg(): number {
    const raw = this.getAngleDeg() % 360;
    return raw < 0 ? raw + 360 : raw;
  }

  getDirection(): -1 | 0 | 1 {
    return this.direction;
  }

  getRpm(nowUs?: number): number {
    if (nowUs !== undefined && this.lastEdgeUs !== null && Number.isFinite(nowUs)) {
      const elapsed = nowUs - this.lastEdgeUs;
      const timeout = this.lastIntervalUs !== null
        ? Math.max(this.rpmTimeoutUs, this.lastIntervalUs * 4)
        : this.rpmTimeoutUs;
      if (elapsed > timeout) return 0;
    }
    return this.currentRpm;
  }

  getInvalidTransitions(): number {
    return this.invalidTransitions;
  }

  getReversals(): number {
    return this.reversals;
  }

  state(nowUs?: number): QuadratureEncoderState {
    const pins = this.getPins();
    return {
      ...pins,
      pressed: this.pressed,
      edgeCount: this.edgeCount,
      detent: this.getDetentCount(),
      angleDeg: this.getAngleDeg(),
      normalizedAngleDeg: this.getNormalizedAngleDeg(),
      direction: this.direction,
      rpm: this.getRpm(nowUs),
      reversals: this.reversals,
      invalidTransitions: this.invalidTransitions,
      limitHit: this.limitHit,
    };
  }
}
