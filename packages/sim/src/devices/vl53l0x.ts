/**
 * VL53L0X Time-of-Flight laser distance sensor I2C device model (default 0x29).
 *
 * Implements model ID registers (0xC0..0xC2), interrupt/range status (0x13/0x14),
 * and 16-bit big-endian distance in millimeters at 0x1E..0x1F (0x14 + 10).
 */
export class VL53L0XDevice {
  readonly regs = new Uint8Array(256);
  private regPtr = 0;
  private expectingReg = true;
  private distanceMm = 500;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.regs.fill(0);
    this.regs[0xc0] = 0xee; // Identification model ID
    this.regs[0xc1] = 0xaa;
    this.regs[0xc2] = 0x10;
    this.regs[0x13] = 0x04; // RESULT_INTERRUPT_STATUS: new sample ready
    this.regs[0x14] = 0x5e; // RESULT_RANGE_STATUS: range valid (11 << 3 | ...)
    this.regPtr = 0;
    this.expectingReg = true;
    this.encodeDistance();
  }

  setDistanceMm(mm: number): void {
    if (!Number.isFinite(mm)) return;
    this.distanceMm = Math.max(0, Math.min(8190, Math.round(mm)));
    this.encodeDistance();
  }

  setDistanceM(meters: number): void {
    if (!Number.isFinite(meters)) return;
    this.setDistanceMm(meters * 1000);
  }

  getDistanceMm(): number {
    return this.distanceMm;
  }

  private encodeDistance(): void {
    this.regs[0x14 + 10] = (this.distanceMm >> 8) & 0xff;
    this.regs[0x14 + 11] = this.distanceMm & 0xff;
  }

  start(): void {
    this.expectingReg = true;
  }

  stop(): void {
    this.expectingReg = true;
  }

  writeByte(value: number): void {
    const b = value & 0xff;
    if (this.expectingReg) {
      this.regPtr = b;
      this.expectingReg = false;
      return;
    }
    const addr = this.regPtr;
    this.regPtr = (this.regPtr + 1) & 0xff;
    if (addr === 0xc0 || addr === 0xc1 || addr === 0xc2) return;
    this.regs[addr] = b;
  }

  readByte(): number {
    const addr = this.regPtr;
    this.regPtr = (this.regPtr + 1) & 0xff;
    return this.regs[addr];
  }
}
