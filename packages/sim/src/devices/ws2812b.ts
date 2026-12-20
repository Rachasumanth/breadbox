/**
 * WS2812B / NeoPixel addressable LED strip decoder and double-buffered framebuffer.
 *
 * Models:
 * - Configurable color byte order (GRB default, RGB, BRG, RBG, GBR, BGR, GRBW, RGBW)
 * - Staging buffer + reset-latch commit semantics (default >50 µs LOW)
 * - Bit/pulse-width timing decoder (T0H ~0.35 µs, T1H ~0.70 µs) and edge-based hook
 * - Brightness scaling (0..1) and per-channel 0..255 clamping
 * - Overflow handling ('truncate' default passes excess pixels down DOUT; 'wrap' cycles)
 */
export type WS2812BColorOrder = 'GRB' | 'RGB' | 'BRG' | 'RBG' | 'GBR' | 'BGR' | 'GRBW' | 'RGBW';

export type WS2812BOverflowMode = 'truncate' | 'wrap';

export interface RGBWPixel {
  r: number;
  g: number;
  b: number;
  w: number;
}

export interface WS2812BOptions {
  /** Number of addressable LEDs on the strip (must be >= 1). */
  count: number;
  /** Wire byte transmission order (default: 'GRB'). */
  colorOrder?: WS2812BColorOrder;
  /** Global brightness multiplier in [0, 1] (default: 1). */
  brightness?: number;
  /** Minimum LOW duration in microseconds that latches the frame (default: 50). */
  resetLatchUs?: number;
  /** Behavior when more pixels arrive than `count` (default: 'truncate'). */
  overflowMode?: WS2812BOverflowMode;
  /** High-pulse width range (µs) classified as bit '0' (default: [0.15, 0.55]). */
  t0hRangeUs?: [number, number];
  /** High-pulse width range (µs) classified as bit '1' (default: [0.55, 1.15]). */
  t1hRangeUs?: [number, number];
}

export interface WS2812BSummary {
  count: number;
  colorOrder: WS2812BColorOrder;
  channels: 3 | 4;
  brightness: number;
  frameCount: number;
  lastLatchedPixels: number;
  litPixels: number;
  framingErrors: number;
  overflowPixels: number;
  discardedBits: number;
  estimatedCurrentMa: number;
}

export interface WS2812BLatchResult {
  frameCount: number;
  latchedPixels: number;
  overflowPixels: number;
  discardedBits: number;
}

type ChannelKey = 'r' | 'g' | 'b' | 'w';

const ORDER_CHANNELS: Record<WS2812BColorOrder, readonly ChannelKey[]> = {
  GRB: ['g', 'r', 'b'],
  RGB: ['r', 'g', 'b'],
  BRG: ['b', 'r', 'g'],
  RBG: ['r', 'b', 'g'],
  GBR: ['g', 'b', 'r'],
  BGR: ['b', 'g', 'r'],
  GRBW: ['g', 'r', 'b', 'w'],
  RGBW: ['r', 'g', 'b', 'w'],
};

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function toHex2(v: number): string {
  return clampByte(v).toString(16).padStart(2, '0');
}

export class WS2812BDevice {
  readonly count: number;
  readonly colorOrder: WS2812BColorOrder;
  readonly channels: 3 | 4;
  readonly resetLatchUs: number;
  readonly overflowMode: WS2812BOverflowMode;

  private readonly channelMap: readonly ChannelKey[];
  private readonly t0hMin: number;
  private readonly t0hMax: number;
  private readonly t1hMin: number;
  private readonly t1hMax: number;

  private brightness = 1;
  /** Canonical unscaled latched framebuffer (4 bytes per pixel: R, G, B, W). */
  private readonly latched: Uint8Array;
  /** Canonical unscaled staging framebuffer for the in-flight frame. */
  private readonly staging: Uint8Array;
  /** Raw byte accumulator for the pixel currently being shifted in. */
  private readonly pixelBytes: number[];
  private bitIndex = 0;
  private byteIndex = 0;
  private currentByte = 0;
  private stagingPixelCursor = 0;
  private stagingWritten = 0;
  private stagingOverflow = 0;

  private frameCount = 0;
  private lastLatchedPixels = 0;
  private framingErrors = 0;
  private overflowPixels = 0;
  private discardedBits = 0;

  // Edge decoder state
  private lastPinLevel: number | null = null;
  private lastEdgeCycle = 0;

  constructor(options: WS2812BOptions | number) {
    const opts: WS2812BOptions = typeof options === 'number' ? { count: options } : options;
    if (!Number.isInteger(opts.count) || opts.count < 1) {
      throw new RangeError(`WS2812B count must be an integer >= 1, got ${opts.count}`);
    }
    this.count = opts.count;
    this.colorOrder = opts.colorOrder ?? 'GRB';
    this.channelMap = ORDER_CHANNELS[this.colorOrder];
    this.channels = this.channelMap.length as 3 | 4;
    this.overflowMode = opts.overflowMode ?? 'truncate';
    this.resetLatchUs = opts.resetLatchUs !== undefined && Number.isFinite(opts.resetLatchUs) && opts.resetLatchUs > 0
      ? opts.resetLatchUs
      : 50;
    const [t0Min, t0Max] = opts.t0hRangeUs ?? [0.15, 0.55];
    const [t1Min, t1Max] = opts.t1hRangeUs ?? [0.55, 1.15];
    this.t0hMin = t0Min;
    this.t0hMax = t0Max;
    this.t1hMin = t1Min;
    this.t1hMax = t1Max;
    this.brightness = opts.brightness !== undefined ? clampUnit(opts.brightness) : 1;

    this.latched = new Uint8Array(this.count * 4);
    this.staging = new Uint8Array(this.count * 4);
    this.pixelBytes = new Array(this.channels).fill(0);
  }

  getBrightness(): number {
    return this.brightness;
  }

  setBrightness(brightness: number): void {
    if (!Number.isFinite(brightness)) return;
    this.brightness = clampUnit(brightness);
  }

  /** Reset staging, latched framebuffer, and all protocol counters. */
  reset(): void {
    this.latched.fill(0);
    this.staging.fill(0);
    this.pixelBytes.fill(0);
    this.bitIndex = 0;
    this.byteIndex = 0;
    this.currentByte = 0;
    this.stagingPixelCursor = 0;
    this.stagingWritten = 0;
    this.stagingOverflow = 0;
    this.frameCount = 0;
    this.lastLatchedPixels = 0;
    this.framingErrors = 0;
    this.overflowPixels = 0;
    this.discardedBits = 0;
    this.lastPinLevel = null;
    this.lastEdgeCycle = 0;
  }

  /** Clear pixels in latched (and staging) framebuffers without resetting frame count. */
  clear(includeLatched = true): void {
    this.staging.fill(0);
    this.resetDecoderCursor();
    if (includeLatched) {
      this.latched.fill(0);
    }
  }

  private resetDecoderCursor(): void {
    this.pixelBytes.fill(0);
    this.bitIndex = 0;
    this.byteIndex = 0;
    this.currentByte = 0;
    this.stagingPixelCursor = 0;
    this.stagingWritten = 0;
    this.stagingOverflow = 0;
  }

  private commitStagingPixel(): void {
    let r = 0;
    let g = 0;
    let b = 0;
    let w = 0;
    for (let i = 0; i < this.channels; i++) {
      const key = this.channelMap[i];
      const val = this.pixelBytes[i] & 0xff;
      if (key === 'r') r = val;
      else if (key === 'g') g = val;
      else if (key === 'b') b = val;
      else w = val;
    }

    if (this.stagingPixelCursor < this.count) {
      const off = this.stagingPixelCursor * 4;
      this.staging[off] = r;
      this.staging[off + 1] = g;
      this.staging[off + 2] = b;
      this.staging[off + 3] = w;
      this.stagingPixelCursor++;
      this.stagingWritten++;
    } else if (this.overflowMode === 'wrap') {
      const idx = this.stagingPixelCursor % this.count;
      const off = idx * 4;
      this.staging[off] = r;
      this.staging[off + 1] = g;
      this.staging[off + 2] = b;
      this.staging[off + 3] = w;
      this.stagingPixelCursor++;
      this.stagingOverflow++;
    } else {
      // 'truncate': real WS2812B forwards excess pixel data down DOUT without altering strip LEDs.
      this.stagingOverflow++;
    }
    this.byteIndex = 0;
    this.pixelBytes.fill(0);
  }

  /** Shift in a single MSB-first bit into the staging buffer. */
  pushBit(bit: 0 | 1 | boolean): void {
    const b = bit ? 1 : 0;
    this.currentByte = ((this.currentByte << 1) | b) & 0xff;
    this.bitIndex++;
    if (this.bitIndex === 8) {
      const byte = this.currentByte;
      this.currentByte = 0;
      this.bitIndex = 0;
      this.writeByte(byte);
    }
  }

  /** Write a single wire-ordered byte into the staging buffer. */
  writeByte(value: number): void {
    const byte = value & 0xff;
    this.pixelBytes[this.byteIndex] = byte;
    this.byteIndex++;
    if (this.byteIndex === this.channels) {
      this.commitStagingPixel();
    }
  }

  /** Write a stream of wire-ordered bytes into the staging buffer. */
  writeBytes(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) {
      this.writeByte(bytes[i]);
    }
  }

  /**
   * Decode a single WS2812B pulse pair (high duration followed by low duration in µs).
   * Returns `'0'`, `'1'`, `'latch'`, or `'error'`.
   */
  feedPulse(highUs: number, lowUs: number): '0' | '1' | 'latch' | 'error' {
    let result: '0' | '1' | 'error' = 'error';
    if (Number.isFinite(highUs) && highUs >= this.t0hMin && highUs < this.t0hMax) {
      this.pushBit(0);
      result = '0';
    } else if (Number.isFinite(highUs) && highUs >= this.t1hMin && highUs <= this.t1hMax) {
      this.pushBit(1);
      result = '1';
    } else {
      this.framingErrors++;
    }
    if (Number.isFinite(lowUs) && lowUs >= this.resetLatchUs) {
      this.latch();
      return 'latch';
    }
    return result;
  }

  /** Apply a LOW reset duration; latches the frame if `lowUs >= resetLatchUs`. */
  resetPulse(lowUs: number): boolean {
    if (!Number.isFinite(lowUs) || lowUs < this.resetLatchUs) return false;
    this.latch();
    return true;
  }

  /**
   * Edge-based pin transition handler for cycle-accurate simulators.
   * Returns true if this edge triggered a frame latch.
   */
  onPinChange(level: number, cycle: number, cyclesPerUs: number): boolean {
    const lvl = level ? 1 : 0;
    if (this.lastPinLevel === null) {
      this.lastPinLevel = lvl;
      this.lastEdgeCycle = cycle;
      return false;
    }
    if (lvl === this.lastPinLevel) return false;
    const elapsedUs = cyclesPerUs > 0 ? (cycle - this.lastEdgeCycle) / cyclesPerUs : 0;
    this.lastEdgeCycle = cycle;
    const prev = this.lastPinLevel;
    this.lastPinLevel = lvl;

    if (prev === 1 && lvl === 0) {
      // Falling edge ends HIGH pulse: decode bit
      if (elapsedUs >= this.t0hMin && elapsedUs < this.t0hMax) {
        this.pushBit(0);
      } else if (elapsedUs >= this.t1hMin && elapsedUs <= this.t1hMax) {
        this.pushBit(1);
      } else {
        this.framingErrors++;
      }
      return false;
    }
    // Rising edge ends LOW pulse: check reset-latch threshold
    if (elapsedUs >= this.resetLatchUs) {
      this.latch();
      return true;
    }
    return false;
  }

  /**
   * Latch complete pixels from the staging buffer into the displayed framebuffer.
   * Any trailing partial pixel (< channels * 8 bits) is discarded, matching hardware.
   */
  latch(): WS2812BLatchResult {
    const trailingBits = this.byteIndex * 8 + this.bitIndex;
    this.discardedBits += trailingBits;
    this.overflowPixels += this.stagingOverflow;

    const toCopy = this.overflowMode === 'wrap'
      ? Math.min(this.count, this.stagingPixelCursor)
      : Math.min(this.count, this.stagingWritten);

    if (toCopy > 0) {
      this.latched.set(this.staging.subarray(0, toCopy * 4), 0);
    }

    this.frameCount++;
    this.lastLatchedPixels = toCopy;
    const result: WS2812BLatchResult = {
      frameCount: this.frameCount,
      latchedPixels: toCopy,
      overflowPixels: this.stagingOverflow,
      discardedBits: trailingBits,
    };
    this.resetDecoderCursor();
    return result;
  }

  /** Set a pixel directly in the latched (or staging) framebuffer with 0..255 clamping. */
  setPixel(index: number, r: number, g: number, b: number, w = 0, target: 'latched' | 'staging' = 'latched'): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) return false;
    const buf = target === 'latched' ? this.latched : this.staging;
    const off = index * 4;
    buf[off] = clampByte(r);
    buf[off + 1] = clampByte(g);
    buf[off + 2] = clampByte(b);
    buf[off + 3] = this.channels === 4 ? clampByte(w) : 0;
    return true;
  }

  /** Fill all pixels with a clamped color. */
  fill(r: number, g: number, b: number, w = 0, target: 'latched' | 'staging' = 'latched'): void {
    const cr = clampByte(r);
    const cg = clampByte(g);
    const cb = clampByte(b);
    const cw = this.channels === 4 ? clampByte(w) : 0;
    const buf = target === 'latched' ? this.latched : this.staging;
    for (let i = 0; i < this.count; i++) {
      const off = i * 4;
      buf[off] = cr;
      buf[off + 1] = cg;
      buf[off + 2] = cb;
      buf[off + 3] = cw;
    }
  }

  /** Return raw (unscaled) latched pixel color. */
  getPixel(index: number): RGBWPixel | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) return null;
    const off = index * 4;
    return {
      r: this.latched[off],
      g: this.latched[off + 1],
      b: this.latched[off + 2],
      w: this.latched[off + 3],
    };
  }

  /** Return brightness-scaled displayed pixel color, clamped to 0..255. */
  getDisplayPixel(index: number): RGBWPixel | null {
    const raw = this.getPixel(index);
    if (!raw) return null;
    return {
      r: clampByte(raw.r * this.brightness),
      g: clampByte(raw.g * this.brightness),
      b: clampByte(raw.b * this.brightness),
      w: clampByte(raw.w * this.brightness),
    };
  }

  /** Return all raw latched pixels. */
  getPixels(): RGBWPixel[] {
    const out: RGBWPixel[] = [];
    for (let i = 0; i < this.count; i++) {
      const off = i * 4;
      out.push({
        r: this.latched[off],
        g: this.latched[off + 1],
        b: this.latched[off + 2],
        w: this.latched[off + 3],
      });
    }
    return out;
  }

  /** Return all brightness-scaled displayed pixels. */
  getDisplayPixels(): RGBWPixel[] {
    return this.getPixels().map((p) => ({
      r: clampByte(p.r * this.brightness),
      g: clampByte(p.g * this.brightness),
      b: clampByte(p.b * this.brightness),
      w: clampByte(p.w * this.brightness),
    }));
  }

  /** Export displayed RGB framebuffer (3 bytes per pixel: R, G, B). */
  toRgbBuffer(scaled = true): Uint8Array {
    const out = new Uint8Array(this.count * 3);
    const scale = scaled ? this.brightness : 1;
    for (let i = 0; i < this.count; i++) {
      const src = i * 4;
      const dst = i * 3;
      out[dst] = clampByte(this.latched[src] * scale);
      out[dst + 1] = clampByte(this.latched[src + 1] * scale);
      out[dst + 2] = clampByte(this.latched[src + 2] * scale);
    }
    return out;
  }

  /** Encode current latched pixels back into wire byte order. */
  toWireBytes(scaled = false): Uint8Array {
    const out = new Uint8Array(this.count * this.channels);
    const scale = scaled ? this.brightness : 1;
    for (let i = 0; i < this.count; i++) {
      const p: RGBWPixel = {
        r: clampByte(this.latched[i * 4] * scale),
        g: clampByte(this.latched[i * 4 + 1] * scale),
        b: clampByte(this.latched[i * 4 + 2] * scale),
        w: clampByte(this.latched[i * 4 + 3] * scale),
      };
      for (let c = 0; c < this.channels; c++) {
        out[i * this.channels + c] = p[this.channelMap[c]];
      }
    }
    return out;
  }

  /** Hex string representation (`#rrggbb` or `#rrggbbww` for RGBW/GRBW strips). */
  toHexStrings(scaled = true): string[] {
    const pixels = scaled ? this.getDisplayPixels() : this.getPixels();
    return pixels.map((p) =>
      this.channels === 4
        ? `#${toHex2(p.r)}${toHex2(p.g)}${toHex2(p.b)}${toHex2(p.w)}`
        : `#${toHex2(p.r)}${toHex2(p.g)}${toHex2(p.b)}`,
    );
  }

  /** Compact diagnostic summary including rough current draw (20 mA per full-scale channel). */
  summary(): WS2812BSummary {
    let lit = 0;
    let channelSum = 0;
    for (let i = 0; i < this.count; i++) {
      const off = i * 4;
      const r = clampByte(this.latched[off] * this.brightness);
      const g = clampByte(this.latched[off + 1] * this.brightness);
      const b = clampByte(this.latched[off + 2] * this.brightness);
      const w = clampByte(this.latched[off + 3] * this.brightness);
      if (r > 0 || g > 0 || b > 0 || w > 0) lit++;
      channelSum += r + g + b + w;
    }
    return {
      count: this.count,
      colorOrder: this.colorOrder,
      channels: this.channels,
      brightness: this.brightness,
      frameCount: this.frameCount,
      lastLatchedPixels: this.lastLatchedPixels,
      litPixels: lit,
      framingErrors: this.framingErrors,
      overflowPixels: this.overflowPixels,
      discardedBits: this.discardedBits,
      estimatedCurrentMa: Math.round(((channelSum / 255) * 20 + this.count * 0.6) * 10) / 10,
    };
  }
}
