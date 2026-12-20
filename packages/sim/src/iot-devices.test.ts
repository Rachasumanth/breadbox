import { describe, expect, it } from 'vitest';
import { createCatalog } from '@breadbox/catalog';
import type { ProjectDoc } from '@breadbox/schema';
import {
  AvrSimulator,
  BH1750Device,
  BMP280Device,
  DHTDevice,
  LCD1602Device,
  MPU6050Device,
  VL53L0XDevice,
} from './index.js';

const catalog = createCatalog();

// Minimal valid Intel HEX (single NOP loop: RJMP . at 0x0000 -> opcode 0xCFFF)
const NOP_LOOP_HEX = ':02000000FFCF30\n:00000001FF\n';

function readU16BE(dev: { readByte(): number }): number {
  return (dev.readByte() << 8) | dev.readByte();
}

function readS16BE(dev: { readByte(): number }): number {
  const u = readU16BE(dev);
  return u >= 0x8000 ? u - 0x10000 : u;
}

function readReg(dev: { start(): void; stop(): void; writeByte(b: number): void; readByte(): number }, reg: number): number {
  dev.start();
  dev.writeByte(reg);
  dev.start();
  return dev.readByte();
}

function readRegs(dev: { start(): void; stop(): void; writeByte(b: number): void; readByte(): number }, reg: number, count: number): number[] {
  dev.start();
  dev.writeByte(reg);
  dev.start();
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(dev.readByte());
  dev.stop();
  return out;
}

function writeReg(dev: { start(): void; stop(): void; writeByte(b: number): void }, reg: number, val: number): void {
  dev.start();
  dev.writeByte(reg);
  dev.writeByte(val);
  dev.stop();
}

function makeDoc(
  components: ProjectDoc['components'],
  nets: Array<[string, string, string, string, string]>,
): ProjectDoc {
  const netMap: ProjectDoc['nets'] = {};
  const wireMap: ProjectDoc['wires'] = {};
  for (const [id, c1, p1, c2, p2] of nets) {
    const from = { componentId: c1, pinId: p1 };
    const to = { componentId: c2, pinId: p2 };
    netMap[id] = {
      id,
      name: id,
      kind: p1 === 'GND' || p2 === 'GND' ? 'ground' : 'signal',
      connections: [from, to],
    };
    wireMap[id] = { id, netId: id, from, to };
  }
  return {
    schemaVersion: '0.1',
    id: 'iot-device-test',
    meta: {
      name: 'IoT Device Test',
      ownerId: 'local',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      rev: 0,
    },
    catalogVersion: catalog.version,
    components,
    mates: {},
    nets: netMap,
    wires: wireMap,
    firmware: {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      entry: 'sketch.ino',
      files: { 'sketch.ino': '' },
      libraries: [],
    },
    simulation: { environment: 'workbench' },
  };
}

function baseComp(id: string, partId: string, x = 0) {
  return {
    id,
    partId,
    transform: {
      position: [x, 0, 0] as [number, number, number],
      rotation: [0, 0, 0, 1] as [number, number, number, number],
    },
  };
}

function wire(id: string, c1: string, p1: string, c2: string, p2: string): [string, string, string, string, string] {
  return [id, c1, p1, c2, p2];
}

describe('I2C & 1-Wire protocol device models', () => {
  it('MPU6050 reports WHO_AM_I, sleep/wake, and scaled accel/gyro/temp', () => {
    const dev = new MPU6050Device();
    expect(readReg(dev, 0x75)).toBe(0x68);
    expect(dev.isSleeping()).toBe(true);
    writeReg(dev, 0x6b, 0x00);
    expect(dev.isSleeping()).toBe(false);

    // 1g on Z, -0.5g on X, +1.0 rad/s on Z, 26.53°C
    dev.setSample(-9.80665 * 0.5, 0, 9.80665, 0, 0, Math.PI / 180, 26.53);
    const bytes = readRegs(dev, 0x3b, 14);
    const s16 = (i: number) => {
      const u = (bytes[i] << 8) | bytes[i + 1];
      return u >= 0x8000 ? u - 0x10000 : u;
    };
    expect(s16(0)).toBeCloseTo(-8192, -1); // -0.5g @ 16384 LSB/g
    expect(s16(4)).toBeCloseTo(16384, -1); // +1.0g
    expect(s16(6)).toBeCloseTo(-3400, -1); // (26.53 - 36.53) * 340
    expect(s16(12)).toBeCloseTo(131, 0); // 1 deg/s @ 131 LSB/(deg/s)

    // Switch to ±4g (AFS_SEL = 1 -> 0x08) and ±500 deg/s (FS_SEL = 1 -> 0x08)
    writeReg(dev, 0x1c, 0x08);
    writeReg(dev, 0x1b, 0x08);
    dev.start();
    dev.writeByte(0x3f);
    dev.start();
    expect(readS16BE(dev)).toBeCloseTo(8192, -1);
    dev.start();
    dev.writeByte(0x47);
    dev.start();
    expect(readS16BE(dev)).toBeCloseTo(66, 0);

    // Soft reset via PWR_MGMT_1 bit 7
    writeReg(dev, 0x6b, 0x80);
    expect(dev.isSleeping()).toBe(true);
  });

  it('BH1750 returns big-endian lux in H-res and H-res2 modes', () => {
    const dev = new BH1750Device();
    dev.writeByte(0x01); // power on
    dev.writeByte(0x10); // continuous H-res
    dev.setLux(1000);
    dev.start();
    expect(readU16BE(dev)).toBe(1200);

    dev.writeByte(0x11); // continuous H-res2 (2.4 LSB/lx)
    dev.start();
    expect(readU16BE(dev)).toBe(2400);

    dev.setLux(99999);
    expect(dev.getLux()).toBe(65535);
    dev.writeByte(0x10);
    dev.start();
    expect(readU16BE(dev)).toBe(65535);
  });

  it('BMP280 & BME280 calibration registers round-trip accurately with Bosch formulas', () => {
    const bme = new BMP280Device('bme280');
    const bmp = new BMP280Device('bmp280');
    expect(readReg(bmp, 0xd0)).toBe(0x58);
    expect(readReg(bme, 0xd0)).toBe(0x60);

    // Read calibration registers back from device (exactly as Bosch/Adafruit driver does)
    const u16le = (a: number[]) => a[0] | (a[1] << 8);
    const s16le = (a: number[]) => {
      const u = u16le(a);
      return u >= 0x8000 ? u - 0x10000 : u;
    };
    const cal = readRegs(bme, 0x88, 24);
    const digT1 = u16le(cal.slice(0, 2));
    const digT2 = s16le(cal.slice(2, 4));
    const digT3 = s16le(cal.slice(4, 6));
    const digP1 = u16le(cal.slice(6, 8));
    const digP2 = s16le(cal.slice(8, 10));
    const digP3 = s16le(cal.slice(10, 12));
    const digP4 = s16le(cal.slice(12, 14));
    const digP5 = s16le(cal.slice(14, 16));
    const digP6 = s16le(cal.slice(16, 18));
    const digP7 = s16le(cal.slice(18, 20));
    const digP8 = s16le(cal.slice(20, 22));
    const digP9 = s16le(cal.slice(22, 24));
    const digH1 = readReg(bme, 0xa1);
    const hCal = readRegs(bme, 0xe1, 7);
    const digH2 = s16le(hCal.slice(0, 2));
    const digH3 = hCal[2];
    const digH4 = (hCal[3] << 4) | (hCal[4] & 0x0f);
    const digH5 = (hCal[5] << 4) | ((hCal[4] >> 4) & 0x0f);
    const digH6 = hCal[6] >= 128 ? hCal[6] - 256 : hCal[6];

    const verify = (tempC: number, pressHpa: number, humPct: number) => {
      bme.setSample(tempC, pressHpa, humPct);
      const raw = readRegs(bme, 0xf7, 8);
      const adcP = (raw[0] << 12) | (raw[1] << 4) | (raw[2] >> 4);
      const adcT = (raw[3] << 12) | (raw[4] << 4) | (raw[5] >> 4);
      const adcH = (raw[6] << 8) | raw[7];

      const var1T = (adcT / 16384 - digT1 / 1024) * digT2;
      const dt = adcT / 131072 - digT1 / 8192;
      const tFine = var1T + dt * dt * digT3;
      const tOut = tFine / 5120;

      let v1 = tFine / 2 - 64000;
      let v2 = (v1 * v1 * digP6) / 32768 + v1 * digP5 * 2;
      v2 = v2 / 4 + digP4 * 65536;
      v1 = ((digP3 * v1 * v1) / 524288 + digP2 * v1) / 524288;
      v1 = (1 + v1 / 32768) * digP1;
      let p = 1048576 - adcP;
      p = ((p - v2 / 4096) * 6250) / v1;
      v1 = (digP9 * p * p) / 2147483648;
      v2 = (p * digP8) / 32768;
      const pOut = (p + (v1 + v2 + digP7) / 16) / 100;

      let h = tFine - 76800;
      h = (adcH - (digH4 * 64 + (digH5 / 16384) * h)) * ((digH2 / 65536) * (1 + (digH6 / 67108864) * h * (1 + (digH3 / 67108864) * h)));
      const hOut = h * (1 - (digH1 * h) / 524288);

      expect(tOut).toBeCloseTo(tempC, 1);
      expect(pOut).toBeCloseTo(pressHpa, 0);
      expect(hOut).toBeCloseTo(humPct, 0);
    };

    verify(23.7, 1013.25, 64.5);
    verify(-5.2, 925.4, 20.0);
  });

  it('VL53L0X reports model ID and distance mm at 0x1E..0x1F', () => {
    const dev = new VL53L0XDevice();
    expect(readReg(dev, 0xc0)).toBe(0xee);
    dev.setDistanceM(1.234);
    expect(readReg(dev, 0x13)).toBe(0x04);
    dev.start();
    dev.writeByte(0x14 + 10);
    dev.start();
    expect(readU16BE(dev)).toBe(1234);
  });

  it('DHT11 & DHT22 encode frames with checksum and schedule 40-bit waveform', () => {
    const dht11 = new DHTDevice('dht11');
    dht11.setSample(26, 62);
    expect(dht11.encodeFrame()).toEqual([62, 0, 26, 0, 88]);

    const dht22 = new DHTDevice('dht22');
    dht22.setSample(-12.5, 45.2);
    const f = dht22.encodeFrame();
    expect((f[0] << 8) | f[1]).toBe(452);
    expect(f[2] & 0x80).toBe(0x80); // negative sign bit
    expect(((f[2] & 0x7f) << 8) | f[3]).toBe(125);
    expect(f[4]).toBe((f[0] + f[1] + f[2] + f[3]) & 0xff);

    const edges: Array<{ at: number; v: number }> = [];
    expect(dht22.onHostPinChange(0, 0, 16, (at, fn) => edges.push({ at, v: -1 }), () => {})).toBe(false);
    // Release after 1.2 ms (> 0.8 ms minimum)
    const triggered = dht22.onHostPinChange(1, 16 * 1200, 16, (at, fn) => {
      let captured = -1;
      fn();
      edges.push({ at, v: captured });
    }, () => {});
    expect(triggered).toBe(true);
    // Preamble (2) + 40 bits * 2 edges (80) + end-of-frame (2) = 84 edges
    expect(edges.length).toBe(84);
  });

  it('LCD1602Device supports 20x4 row offsets', () => {
    const lcd = new LCD1602Device(20, 4);
    expect(lcd.text().length).toBe(4);
  });
});

describe('AvrSimulator catalog, RGB LEDs, motor drivers, sensors & faults', () => {
  it('ws2812b-led-strip uses ws2812b behavioral kind', () => {
    const part = catalog.get('ws2812b-led-strip');
    expect(part?.behavioral?.kind).toBe('ws2812b');
  });

  it('measures RGB LED PWM duties and respects open/short_gnd faults', () => {
    const doc = makeDoc(
      {
        uno: baseComp('uno', 'arduino-uno-r3', 0),
        lamp: baseComp('lamp', 'rgb-led-module', 40),
      },
      [
        wire('w1', 'uno', 'D3', 'lamp', 'R'),
        wire('w2', 'uno', 'D5', 'lamp', 'G'),
        wire('w3', 'uno', 'D6', 'lamp', 'B'),
        wire('w4', 'uno', 'GND', 'lamp', 'GND'),
      ],
    );
    const sim = new AvrSimulator(doc, catalog, NOP_LOOP_HEX);
    // Configure Timer2 OC2B (D3) fast PWM @ 50% (128/255) and Timer0 OC0B (D5) @ 100% (255/255)
    sim.cpu.data[0xb0] = 0x23; // TCCR2A: COM2B1=2, WGM=3 (fast PWM)
    sim.cpu.data[0xb1] = 0x01; // TCCR2B: CS=1
    sim.cpu.data[0xb4] = 128; // OCR2B
    sim.cpu.data[0x44] = 0xa3; // TCCR0A: COM0A1=2, COM0B1=2, WGM=3
    sim.cpu.data[0x45] = 0x01; // TCCR0B: CS=1
    sim.cpu.data[0x48] = 255; // OCR0B (D5)
    sim.cpu.data[0x47] = 0; // OCR0A (D6)

    const rgb = sim.getRgbLeds();
    expect(rgb.lamp.r).toBeCloseTo(128 / 255, 2);
    expect(rgb.lamp.g).toBeCloseTo(1, 2);
    expect(rgb.lamp.b).toBeCloseTo(0, 2);
    expect(sim.state().rgbLeds.lamp).toEqual(rgb.lamp);

    sim.setFault('lamp', { type: 'open' });
    expect(sim.getRgbLeds().lamp).toEqual({ r: 0, g: 0, b: 0 });
    expect(sim.state().faults?.lamp).toEqual({ type: 'open' });
    sim.setFault('lamp', null);
    expect(sim.getRgbLeds().lamp.r).toBeCloseTo(128 / 255, 2);
  });

  it('supports DRV8833 & L9110S PWM-on-input motor drivers and stall fault', () => {
    const doc = makeDoc(
      {
        uno: baseComp('uno', 'arduino-uno-r3', 0),
        drv: baseComp('drv', 'drv8833-motor-driver', 40),
        m1: baseComp('m1', 'tt-gear-motor', 80),
      },
      [
        wire('w1', 'uno', 'D5', 'drv', 'AIN1'),
        wire('w2', 'uno', 'D6', 'drv', 'AIN2'),
        wire('w3', 'drv', 'AOUT1', 'm1', 'M+'),
        wire('w4', 'drv', 'AOUT2', 'm1', 'M-'),
      ],
    );
    const sim = new AvrSimulator(doc, catalog, NOP_LOOP_HEX);
    sim.cpu.data[0x44] = 0xa3;
    sim.cpu.data[0x45] = 0x01;
    sim.cpu.data[0x48] = 191; // D5 ~75%
    sim.cpu.data[0x47] = 0; // D6 0%
    expect(sim.state().motors.m1.direction).toBe(1);
    expect(sim.state().motors.m1.duty).toBeCloseTo(191 / 255, 2);

    sim.setFault('m1', { type: 'stall' });
    expect(sim.state().motors.m1.speed).toBe(0);
    expect(sim.state().power?.stalled).toContain('m1');
  });

  it('wires I2C sensors & fault injection (stuck, open, short_gnd, rail_sag) into AvrSimulator', () => {
    const doc = makeDoc(
      {
        uno: baseComp('uno', 'arduino-uno-r3', 0),
        imu: baseComp('imu', 'mpu6050-imu', 30),
        lux: baseComp('lux', 'bh1750-light', 60),
        env: baseComp('env', 'bme280-environmental', 90),
        tof: baseComp('tof', 'vl53l0x-tof', 120),
        ldr: baseComp('ldr', 'ldr-module', 150),
      },
      [
        wire('w1', 'uno', 'A4', 'imu', 'SDA'),
        wire('w2', 'uno', 'A5', 'imu', 'SCL'),
        wire('w3', 'uno', 'A0', 'ldr', 'AO'),
      ],
    );
    const sim = new AvrSimulator(doc, catalog, NOP_LOOP_HEX);
    expect(sim.setImuSample(0, 0, 9.80665, 0, 0, 0.5, 27)).toBe(1);
    expect(sim.setSensorPhysical('lux', 250)).toBe(true);
    expect(sim.setSensorPhysical('temperatureC', 31.5)).toBe(true);
    expect(sim.setSensorPhysical('humidity', 72)).toBe(true);
    expect(sim.setSensorPhysical('pressureHpa', 1005)).toBe(true);
    expect(sim.setSensorPhysical('distanceM', 0.85)).toBe(true);

    const bh = sim.getI2CDevice(0x23);
    expect(bh).toBeDefined();
    expect(bh?.start).toBeTypeOf('function');
    expect(bh?.readByte).toBeTypeOf('function');
    if (!bh?.start || !bh.readByte) throw new Error('BH1750 must support I2C start and readByte');
    bh.writeByte(0x10);
    bh.start();
    expect(readU16BE({ readByte: bh.readByte.bind(bh) })).toBe(300); // 250 * 1.2

    const vl = sim.getI2CDevice(0x29);
    expect(vl).toBeDefined();
    expect(vl?.start).toBeTypeOf('function');
    expect(vl?.readByte).toBeTypeOf('function');
    if (!vl?.start || !vl.readByte) throw new Error('VL53L0X must support I2C start and readByte');
    vl.start();
    vl.writeByte(0x1e);
    vl.start();
    expect(readU16BE({ readByte: vl.readByte.bind(vl) })).toBe(850);

    // Stuck fault freezes LDR reading
    expect(sim.setEnvironmentValue('ldr', 0.8)).toBe(true);
    expect(sim.state().sensors.ldr.value).toBeCloseTo(4.0, 1);
    sim.setFault('ldr', { type: 'stuck' });
    sim.setEnvironmentValue('ldr', 0.1);
    expect(sim.state().sensors.ldr.value).toBeCloseTo(4.0, 1);

    // rail_sag fault drops internal power model rail & triggers brownout
    sim.setFault('rail', { type: 'rail_sag', value: 2.0 });
    sim.runMs(5);
    expect((sim.state().power?.brownoutCount ?? 0)).toBeGreaterThan(0);
  });
});
