/**
 * BH1750 digital ambient light sensor I2C device model (default 0x23, alt 0x5C).
 *
 * Supports power-down/on/reset, continuous & one-time H-res / H-res2 / L-res
 * measurement modes, and returns 16-bit big-endian lux * 1.2 (or 2.4 in H-res2).
 */
export class BH1750Device {
  private powered = false;
  private mode: number | null = null;
  private lux = 400;
  private readIdx = 0;

  setLux(lux: number): void {
    if (!Number.isFinite(lux)) return;
    this.lux = Math.max(0, Math.min(65535, lux));
  }

  getLux(): number {
    return this.lux;
  }

  getMode(): number | null {
    return this.mode;
  }

  isPowered(): boolean {
    return this.powered;
  }

  start(): void {
    this.readIdx = 0;
  }

  stop(): void {
    this.readIdx = 0;
  }

  writeByte(value: number): void {
    const cmd = value & 0xff;
    if (cmd === 0x00) {
      this.powered = false;
      return;
    }
    if (cmd === 0x01) {
      this.powered = true;
      return;
    }
    if (cmd === 0x07) {
      this.mode = null;
      this.readIdx = 0;
      return;
    }
    // Measurement modes: continuous (0x10/0x11/0x13) and one-time (0x20/0x21/0x23)
    if (cmd === 0x10 || cmd === 0x11 || cmd === 0x13 || cmd === 0x20 || cmd === 0x21 || cmd === 0x23) {
      this.powered = true;
      this.mode = cmd;
      this.readIdx = 0;
    }
  }

  readByte(): number {
    const isHRes2 = this.mode === 0x11 || this.mode === 0x21;
    const raw = Math.max(0, Math.min(65535, Math.round(this.lux * (isHRes2 ? 2.4 : 1.2))));
    const byte = this.readIdx === 0 ? (raw >> 8) & 0xff : raw & 0xff;
    this.readIdx = (this.readIdx + 1) & 1;
    return byte;
  }
}
