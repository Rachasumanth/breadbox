/**
 * BMP280 (chip ID 0x58) / BME280 (chip ID 0x60) I2C device model (default 0x76, alt 0x77).
 *
 * Exposes valid Bosch datasheet calibration registers and inverse-compensated
 * raw ADC registers so standard Bosch/Adafruit compensation formulas read back
 * accurate temperature (°C), pressure (hPa), and relative humidity (%RH for BME280).
 */
const DIG_T1 = 27504;
const DIG_T2 = 26435;
const DIG_T3 = -1000;

const DIG_P1 = 36477;
const DIG_P2 = -10685;
const DIG_P3 = 3024;
const DIG_P4 = 2855;
const DIG_P5 = 140;
const DIG_P6 = -7;
const DIG_P7 = 15500;
const DIG_P8 = -14600;
const DIG_P9 = 6000;

const DIG_H1 = 75;
const DIG_H2 = 370;
const DIG_H3 = 0;
const DIG_H4 = 301;
const DIG_H5 = 50;
const DIG_H6 = 30;

function calcTFine(adcT: number): number {
  const var1 = (adcT / 16384.0 - DIG_T1 / 1024.0) * DIG_T2;
  const dt = adcT / 131072.0 - DIG_T1 / 8192.0;
  const var2 = dt * dt * DIG_T3;
  return var1 + var2;
}

function compensateTempC(adcT: number): number {
  return calcTFine(adcT) / 5120.0;
}

function compensatePressureHpa(adcP: number, tFine: number): number {
  let var1 = tFine / 2.0 - 64000.0;
  let var2 = (var1 * var1 * DIG_P6) / 32768.0;
  var2 = var2 + var1 * DIG_P5 * 2.0;
  var2 = var2 / 4.0 + DIG_P4 * 65536.0;
  var1 = ((DIG_P3 * var1 * var1) / 524288.0 + DIG_P2 * var1) / 524288.0;
  var1 = (1.0 + var1 / 32768.0) * DIG_P1;
  if (var1 === 0) return 0;
  let p = 1048576.0 - adcP;
  p = ((p - var2 / 4096.0) * 6250.0) / var1;
  var1 = (DIG_P9 * p * p) / 2147483648.0;
  var2 = (p * DIG_P8) / 32768.0;
  p = p + (var1 + var2 + DIG_P7) / 16.0;
  return p / 100.0;
}

function compensateHumidityPct(adcH: number, tFine: number): number {
  let h = tFine - 76800.0;
  h =
    (adcH - (DIG_H4 * 64.0 + (DIG_H5 / 16384.0) * h)) *
    ((DIG_H2 / 65536.0) * (1.0 + (DIG_H6 / 67108864.0) * h * (1.0 + (DIG_H3 / 67108864.0) * h)));
  h = h * (1.0 - (DIG_H1 * h) / 524288.0);
  if (h > 100.0) h = 100.0;
  if (h < 0.0) h = 0.0;
  return h;
}

function findInverse(fn: (raw: number) => number, target: number, lo: number, hi: number): number {
  // Check monotonicity direction across endpoints
  const increasing = fn(hi) >= fn(lo);
  let l = lo;
  let r = hi;
  for (let i = 0; i < 24; i++) {
    const mid = (l + r) * 0.5;
    const v = fn(mid);
    if ((v < target) === increasing) l = mid;
    else r = mid;
  }
  return Math.round((l + r) * 0.5);
}

export class BMP280Device {
  readonly variant: 'bmp280' | 'bme280';
  readonly regs = new Uint8Array(256);
  private regPtr = 0;
  private expectingReg = true;

  private tempC = 24.0;
  private pressureHpa = 1013.25;
  private humidityPct = 50.0;

  constructor(variant: 'bmp280' | 'bme280' = 'bmp280') {
    this.variant = variant;
    this.reset();
  }

  reset(): void {
    this.regs.fill(0);
    this.regs[0xd0] = this.variant === 'bme280' ? 0x60 : 0x58; // CHIP_ID
    this.regs[0xf3] = 0x00; // status: idle / ready
    this.writeCalibration();
    this.regPtr = 0;
    this.expectingReg = true;
    this.encodeMeasurements();
  }

  private writeU16LE(addr: number, val: number): void {
    const u = val & 0xffff;
    this.regs[addr] = u & 0xff;
    this.regs[addr + 1] = (u >> 8) & 0xff;
  }

  private writeS16LE(addr: number, val: number): void {
    this.writeU16LE(addr, val & 0xffff);
  }

  private writeCalibration(): void {
    this.writeU16LE(0x88, DIG_T1);
    this.writeS16LE(0x8a, DIG_T2);
    this.writeS16LE(0x8c, DIG_T3);

    this.writeU16LE(0x8e, DIG_P1);
    this.writeS16LE(0x90, DIG_P2);
    this.writeS16LE(0x92, DIG_P3);
    this.writeS16LE(0x94, DIG_P4);
    this.writeS16LE(0x96, DIG_P5);
    this.writeS16LE(0x98, DIG_P6);
    this.writeS16LE(0x9a, DIG_P7);
    this.writeS16LE(0x9c, DIG_P8);
    this.writeS16LE(0x9e, DIG_P9);

    if (this.variant === 'bme280') {
      this.regs[0xa1] = DIG_H1 & 0xff;
      this.writeS16LE(0xe1, DIG_H2);
      this.regs[0xe3] = DIG_H3 & 0xff;
      this.regs[0xe4] = (DIG_H4 >> 4) & 0xff;
      this.regs[0xe5] = (DIG_H4 & 0x0f) | ((DIG_H5 & 0x0f) << 4);
      this.regs[0xe6] = (DIG_H5 >> 4) & 0xff;
      this.regs[0xe7] = DIG_H6 & 0xff;
    }
  }

  setSample(tempC: number, pressureHpa: number, humidityPct?: number): void {
    if (Number.isFinite(tempC)) this.tempC = Math.max(-40, Math.min(85, tempC));
    if (Number.isFinite(pressureHpa)) this.pressureHpa = Math.max(300, Math.min(1100, pressureHpa));
    if (humidityPct !== undefined && Number.isFinite(humidityPct)) {
      this.humidityPct = Math.max(0, Math.min(100, humidityPct));
    }
    this.encodeMeasurements();
  }

  setTemperatureC(tempC: number): void {
    this.setSample(tempC, this.pressureHpa, this.humidityPct);
  }

  setPressureHpa(pressureHpa: number): void {
    this.setSample(this.tempC, pressureHpa, this.humidityPct);
  }

  setHumidity(humidityPct: number): void {
    this.setSample(this.tempC, this.pressureHpa, humidityPct);
  }

  getSample(): { tempC: number; pressureHpa: number; humidityPct: number } {
    return { tempC: this.tempC, pressureHpa: this.pressureHpa, humidityPct: this.humidityPct };
  }

  private encodeMeasurements(): void {
    const adcT = findInverse(compensateTempC, this.tempC, 0, 0xfffff);
    const tFine = calcTFine(adcT);
    const adcP = findInverse((raw) => compensatePressureHpa(raw, tFine), this.pressureHpa, 0, 0xfffff);

    // 20-bit pressure: 0xF7 (msb), 0xF8 (lsb), 0xF9 (xlsb in top nibble)
    this.regs[0xf7] = (adcP >> 12) & 0xff;
    this.regs[0xf8] = (adcP >> 4) & 0xff;
    this.regs[0xf9] = (adcP << 4) & 0xf0;

    // 20-bit temp: 0xFA (msb), 0xFB (lsb), 0xFC (xlsb in top nibble)
    this.regs[0xfa] = (adcT >> 12) & 0xff;
    this.regs[0xfb] = (adcT >> 4) & 0xff;
    this.regs[0xfc] = (adcT << 4) & 0xf0;

    if (this.variant === 'bme280') {
      const adcH = findInverse((raw) => compensateHumidityPct(raw, tFine), this.humidityPct, 0, 0xffff);
      this.regs[0xfd] = (adcH >> 8) & 0xff;
      this.regs[0xfe] = adcH & 0xff;
    }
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
    if (addr === 0xe0 && b === 0xb6) {
      this.reset();
      return;
    }
    // Only writable control registers mutate state
    if (addr === 0xf2 || addr === 0xf4 || addr === 0xf5) {
      this.regs[addr] = b;
    }
  }

  readByte(): number {
    const addr = this.regPtr;
    this.regPtr = (this.regPtr + 1) & 0xff;
    return this.regs[addr];
  }
}
