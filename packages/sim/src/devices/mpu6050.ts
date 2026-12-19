/**
 * MPU6050 6-axis IMU I2C device model (default address 0x68, alt 0x69).
 *
 * Implements WHO_AM_I (0x75), PWR_MGMT_1 (0x6B), GYRO_CONFIG (0x1B),
 * ACCEL_CONFIG (0x1C), and live accel/temp/gyro output registers (0x3B..0x48).
 * Auto-increments the register pointer on sequential reads/writes.
 */
const GRAVITY = 9.80665;
const RAD_TO_DEG = 180 / Math.PI;

const ACCEL_LSB_PER_G = [16384, 8192, 4096, 2048] as const;
const GYRO_LSB_PER_DPS = [131, 65.5, 32.8, 16.4] as const;

export class MPU6050Device {
  readonly regs = new Uint8Array(256);
  private regPtr = 0;
  private expectingReg = true;

  private ax = 0;
  private ay = 0;
  private az = GRAVITY;
  private gx = 0;
  private gy = 0;
  private gz = 0;
  private tempC = 25;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.regs.fill(0);
    this.regs[0x6b] = 0x40; // PWR_MGMT_1 defaults to sleep
    this.regs[0x75] = 0x68; // WHO_AM_I
    this.regs[0x1b] = 0x00; // ±250 °/s
    this.regs[0x1c] = 0x00; // ±2 g
    this.regPtr = 0;
    this.expectingReg = true;
    this.encodeMeasurements();
  }

  /** Update physical IMU sample: accel in m/s², gyro in rad/s, temp in °C. */
  setSample(ax: number, ay: number, az: number, gx: number, gy: number, gz: number, tempC?: number): void {
    this.ax = ax;
    this.ay = ay;
    this.az = az;
    this.gx = gx;
    this.gy = gy;
    this.gz = gz;
    if (tempC !== undefined && Number.isFinite(tempC)) this.tempC = tempC;
    this.encodeMeasurements();
  }

  setTemperatureC(tempC: number): void {
    if (Number.isFinite(tempC)) {
      this.tempC = tempC;
      this.encodeMeasurements();
    }
  }

  getSample(): { ax: number; ay: number; az: number; gx: number; gy: number; gz: number; tempC: number } {
    return { ax: this.ax, ay: this.ay, az: this.az, gx: this.gx, gy: this.gy, gz: this.gz, tempC: this.tempC };
  }

  isSleeping(): boolean {
    return (this.regs[0x6b] & 0x40) !== 0;
  }

  private writeInt16BE(addr: number, val: number): void {
    const clamped = Math.max(-32768, Math.min(32767, Math.round(val)));
    const u16 = clamped & 0xffff;
    this.regs[addr] = (u16 >> 8) & 0xff;
    this.regs[addr + 1] = u16 & 0xff;
  }

  private encodeMeasurements(): void {
    const accelSel = (this.regs[0x1c] >> 3) & 0x03;
    const gyroSel = (this.regs[0x1b] >> 3) & 0x03;
    const aScale = ACCEL_LSB_PER_G[accelSel] / GRAVITY;
    const gScale = GYRO_LSB_PER_DPS[gyroSel] * RAD_TO_DEG;

    this.writeInt16BE(0x3b, this.ax * aScale);
    this.writeInt16BE(0x3d, this.ay * aScale);
    this.writeInt16BE(0x3f, this.az * aScale);
    // Datasheet formula: Temp in °C = (TEMP_OUT / 340) + 36.53
    this.writeInt16BE(0x41, (this.tempC - 36.53) * 340);
    this.writeInt16BE(0x43, this.gx * gScale);
    this.writeInt16BE(0x45, this.gy * gScale);
    this.writeInt16BE(0x47, this.gz * gScale);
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
    if (addr === 0x75) return; // WHO_AM_I is read-only
    if (addr === 0x6b && (b & 0x80) !== 0) {
      this.reset();
      return;
    }
    this.regs[addr] = b;
    if (addr === 0x1b || addr === 0x1c) this.encodeMeasurements();
  }

  readByte(): number {
    const addr = this.regPtr;
    this.regPtr = (this.regPtr + 1) & 0xff;
    return this.regs[addr];
  }
}
