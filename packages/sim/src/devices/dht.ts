/**
 * DHT11 / DHT22 single-wire temperature & humidity sensor protocol model.
 *
 * Detects the MCU start pull-low pulse (>10 ms for DHT11, >0.8 ms for DHT22)
 * followed by release, then schedules the 80 µs LOW + 80 µs HIGH preamble and
 * 40 data bits (50 µs LOW + 26 µs HIGH for '0', 70 µs HIGH for '1').
 */
export class DHTDevice {
  readonly variant: 'dht11' | 'dht22';
  private tempC = 24.0;
  private humidityPct = 50.0;
  private lowStartCycle: number | null = null;
  private busyUntilCycle = 0;

  constructor(variant: 'dht11' | 'dht22' = 'dht11') {
    this.variant = variant;
  }

  setSample(tempC: number, humidityPct: number): void {
    if (Number.isFinite(tempC)) {
      this.tempC = this.variant === 'dht11' ? Math.max(0, Math.min(50, tempC)) : Math.max(-40, Math.min(80, tempC));
    }
    if (Number.isFinite(humidityPct)) {
      this.humidityPct = this.variant === 'dht11' ? Math.max(20, Math.min(90, humidityPct)) : Math.max(0, Math.min(100, humidityPct));
    }
  }

  setTemperatureC(tempC: number): void {
    this.setSample(tempC, this.humidityPct);
  }

  setHumidity(humidityPct: number): void {
    this.setSample(this.tempC, humidityPct);
  }

  getSample(): { tempC: number; humidityPct: number } {
    return { tempC: this.tempC, humidityPct: this.humidityPct };
  }

  /** Encode current temperature & humidity into the 5-byte DHT wire frame. */
  encodeFrame(): [number, number, number, number, number] {
    let b0: number;
    let b1: number;
    let b2: number;
    let b3: number;
    if (this.variant === 'dht11') {
      b0 = Math.round(this.humidityPct) & 0xff;
      b1 = 0;
      b2 = Math.round(this.tempC) & 0xff;
      b3 = 0;
    } else {
      const rh10 = Math.max(0, Math.min(1000, Math.round(this.humidityPct * 10)));
      b0 = (rh10 >> 8) & 0xff;
      b1 = rh10 & 0xff;
      const neg = this.tempC < 0;
      const t10 = Math.max(0, Math.min(32767, Math.round(Math.abs(this.tempC) * 10)));
      const tWord = neg ? t10 | 0x8000 : t10;
      b2 = (tWord >> 8) & 0xff;
      b3 = tWord & 0xff;
    }
    const b4 = (b0 + b1 + b2 + b3) & 0xff;
    return [b0, b1, b2, b3, b4];
  }

  /**
   * Handle a host pin transition on the DATA line.
   * Returns true if a 40-bit sensor response waveform was scheduled.
   */
  onHostPinChange(
    level: number,
    cycle: number,
    cyclesPerUs: number,
    schedule: (atCycle: number, fn: () => void) => void,
    drivePin: (v: number) => void,
  ): boolean {
    if (cycle < this.busyUntilCycle) return false;
    if (level === 0) {
      this.lowStartCycle = cycle;
      return false;
    }
    if (this.lowStartCycle === null) return false;
    const heldUs = (cycle - this.lowStartCycle) / cyclesPerUs;
    this.lowStartCycle = null;
    const minStartUs = this.variant === 'dht11' ? 10_000 : 800;
    if (heldUs < minStartUs) return false;

    const us = (n: number) => Math.round(n * cyclesPerUs);
    let t = cycle + us(30); // host release pull-up settle (20-40 µs)
    // Sensor ACK preamble: 80 µs LOW, 80 µs HIGH
    schedule(t, () => drivePin(0));
    t += us(80);
    schedule(t, () => drivePin(1));
    t += us(80);

    const bytes = this.encodeFrame();
    for (let bi = 0; bi < 5; bi++) {
      const byte = bytes[bi];
      for (let bit = 7; bit >= 0; bit--) {
        const isOne = ((byte >> bit) & 1) === 1;
        schedule(t, () => drivePin(0));
        t += us(50);
        schedule(t, () => drivePin(1));
        t += us(isOne ? 70 : 26);
      }
    }
    // End-of-transmission 50 µs LOW then release HIGH
    schedule(t, () => drivePin(0));
    t += us(50);
    schedule(t, () => drivePin(1));
    this.busyUntilCycle = t;
    return true;
  }
}
