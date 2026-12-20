import { describe, expect, it } from 'vitest';
import {
  LCD1602Device,
  QuadratureEncoderDevice,
  SH1106Device,
  SSD1306Device,
  SchmittTrigger,
  SensorEnvelope,
  StepperMotorDevice,
  WS2812BDevice,
  createDhtEnvelope,
  createImuEnvelope,
  createLdrEnvelope,
  createSeededRng,
  createSoilMoistureEnvelope,
  createUltrasonicEnvelope,
  validateLcdBuffer,
  validateOledFramebuffer,
} from './index.js';

function lcdWrite4Bit(dev: LCD1602Device, byte: number, rs: 0 | 1, backlight = true): void {
  const bl = backlight ? 0x08 : 0x00;
  for (const nibble of [(byte >> 4) & 0x0f, byte & 0x0f]) {
    const base = (nibble << 4) | bl | rs;
    dev.writeByte(base | 0x04); // EN high
    dev.writeByte(base); // EN falling edge latches nibble
  }
}

function lcdWriteString(dev: LCD1602Device, text: string): void {
  for (let i = 0; i < text.length; i++) lcdWrite4Bit(dev, text.charCodeAt(i), 1);
}

function oledCmd(dev: SSD1306Device | SH1106Device, ...bytes: number[]): void {
  dev.start();
  dev.writeByte(0x00);
  for (const b of bytes) dev.writeByte(b);
  dev.stop();
}

function oledData(dev: SSD1306Device | SH1106Device, ...bytes: number[]): void {
  dev.start();
  dev.writeByte(0x40);
  for (const b of bytes) dev.writeByte(b);
  dev.stop();
}

describe('WS2812BDevice', () => {
  it('decodes GRB, RGB, BGR, GRBW, and RGBW byte orders accurately', () => {
    const grb = new WS2812BDevice({ count: 2, colorOrder: 'GRB' });
    grb.writeBytes([0x11, 0x22, 0x33, 0xaa, 0xbb, 0xcc]);
    // Before latch, displayed framebuffer must remain dark
    expect(grb.getPixel(0)).toEqual({ r: 0, g: 0, b: 0, w: 0 });

    const latch = grb.latch();
    expect(latch).toEqual({ frameCount: 1, latchedPixels: 2, overflowPixels: 0, discardedBits: 0 });
    expect(grb.getPixel(0)).toEqual({ r: 0x22, g: 0x11, b: 0x33, w: 0 });
    expect(grb.getPixel(1)).toEqual({ r: 0xbb, g: 0xaa, b: 0xcc, w: 0 });
    expect(Array.from(grb.toWireBytes())).toEqual([0x11, 0x22, 0x33, 0xaa, 0xbb, 0xcc]);

    const rgb = new WS2812BDevice({ count: 1, colorOrder: 'RGB' });
    rgb.writeBytes([10, 20, 30]);
    rgb.latch();
    expect(rgb.getPixel(0)).toEqual({ r: 10, g: 20, b: 30, w: 0 });

    const bgr = new WS2812BDevice({ count: 1, colorOrder: 'BGR' });
    bgr.writeBytes([10, 20, 30]);
    bgr.latch();
    expect(bgr.getPixel(0)).toEqual({ r: 30, g: 20, b: 10, w: 0 });

    const grbw = new WS2812BDevice({ count: 1, colorOrder: 'GRBW' });
    grbw.writeBytes([10, 20, 30, 40]);
    grbw.latch();
    expect(grbw.getPixel(0)).toEqual({ r: 20, g: 10, b: 30, w: 40 });
    expect(grbw.toHexStrings()).toEqual(['#140a1e28']);

    const rgbw = new WS2812BDevice({ count: 1, colorOrder: 'RGBW' });
    rgbw.writeBytes([1, 2, 3, 4]);
    rgbw.latch();
    expect(rgbw.getPixel(0)).toEqual({ r: 1, g: 2, b: 3, w: 4 });
  });

  it('scales brightness, clamps channels, and handles reset-latch partial frames', () => {
    const strip = new WS2812BDevice({ count: 3, brightness: 0.5 });
    strip.setPixel(0, 300, -10, 100.6);
    strip.setPixel(1, 0, 200, 0);
    strip.setPixel(2, 50, 50, 50);
    expect(strip.setPixel(3, 1, 2, 3)).toBe(false);
    expect(strip.getPixel(3)).toBeNull();
    expect(strip.getPixel(0)).toEqual({ r: 255, g: 0, b: 101, w: 0 });
    expect(strip.getDisplayPixel(0)).toEqual({ r: 128, g: 0, b: 51, w: 0 });

    strip.setBrightness(2.5);
    expect(strip.getBrightness()).toBe(1);
    strip.setBrightness(-1);
    expect(strip.getBrightness()).toBe(0);
    expect(strip.toHexStrings(true)).toEqual(['#000000', '#000000', '#000000']);
    strip.setBrightness(1);

    // Partial frame: update only pixel 0 + 1 stray byte + 3 stray bits; pixels 1 & 2 stay intact
    strip.writeBytes([0x10, 0x20, 0x30, 0xff]);
    strip.pushBit(1);
    strip.pushBit(0);
    strip.pushBit(1);
    const res = strip.latch();
    expect(res.latchedPixels).toBe(1);
    expect(res.discardedBits).toBe(11);
    expect(strip.getPixel(0)).toEqual({ r: 0x20, g: 0x10, b: 0x30, w: 0 });
    expect(strip.getPixel(1)).toEqual({ r: 0, g: 200, b: 0, w: 0 });
    expect(strip.getPixel(2)).toEqual({ r: 50, g: 50, b: 50, w: 0 });
  });

  it('supports truncate and wrap overflow modes', () => {
    const trunc = new WS2812BDevice({ count: 2, colorOrder: 'RGB', overflowMode: 'truncate' });
    trunc.writeBytes([1, 2, 3, 4, 5, 6, 9, 9, 9]);
    const r1 = trunc.latch();
    expect(r1.overflowPixels).toBe(1);
    expect(trunc.getPixel(0)).toEqual({ r: 1, g: 2, b: 3, w: 0 });
    expect(trunc.getPixel(1)).toEqual({ r: 4, g: 5, b: 6, w: 0 });

    const wrap = new WS2812BDevice({ count: 2, colorOrder: 'RGB', overflowMode: 'wrap' });
    wrap.writeBytes([1, 2, 3, 4, 5, 6, 9, 8, 7]);
    const r2 = wrap.latch();
    expect(r2.overflowPixels).toBe(1);
    expect(wrap.getPixel(0)).toEqual({ r: 9, g: 8, b: 7, w: 0 });
    expect(wrap.getPixel(1)).toEqual({ r: 4, g: 5, b: 6, w: 0 });
  });

  it('decodes WS2812B pulse timings, framing errors, and edge transitions', () => {
    const strip = new WS2812BDevice({ count: 1, colorOrder: 'RGB', resetLatchUs: 50 });
    // Send 0xA5, 0x00, 0xFF MSB-first using feedPulse
    const bytes = [0xa5, 0x00, 0xff];
    for (let i = 0; i < bytes.length; i++) {
      for (let bit = 7; bit >= 0; bit--) {
        const isOne = ((bytes[i] >> bit) & 1) === 1;
        const isLast = i === bytes.length - 1 && bit === 0;
        const out = strip.feedPulse(isOne ? 0.75 : 0.35, isLast ? 60 : isOne ? 0.5 : 0.9);
        expect(out).toBe(isLast ? 'latch' : isOne ? '1' : '0');
      }
    }
    expect(strip.getPixel(0)).toEqual({ r: 0xa5, g: 0x00, b: 0xff, w: 0 });
    expect(strip.feedPulse(2.5, 0.5)).toBe('error');
    expect(strip.summary().framingErrors).toBe(1);
    expect(strip.resetPulse(20)).toBe(false);
    expect(strip.resetPulse(55)).toBe(true);

    // Edge-based decoding @ 16 MHz
    strip.reset();
    let cycle = 0;
    const cps = 16;
    const target = [0x12, 0x34, 0x56];
    for (const byte of target) {
      for (let bit = 7; bit >= 0; bit--) {
        const isOne = ((byte >> bit) & 1) === 1;
        strip.onPinChange(1, cycle, cps);
        cycle += Math.round((isOne ? 0.8 : 0.35) * cps);
        strip.onPinChange(0, cycle, cps);
        cycle += Math.round((isOne ? 0.45 : 0.9) * cps);
      }
    }
    cycle += 60 * cps; // >50 µs LOW reset
    expect(strip.onPinChange(1, cycle, cps)).toBe(true);
    expect(strip.getPixel(0)).toEqual({ r: 0x12, g: 0x34, b: 0x56, w: 0 });
    expect(Array.from(strip.toRgbBuffer())).toEqual([0x12, 0x34, 0x56]);
    expect(strip.summary().litPixels).toBe(1);

    expect(() => new WS2812BDevice(0)).toThrow(RangeError);
  });
});

describe('SSD1306Device, SH1106Device & LCD1602Device', () => {
  it('supports SSD1306 horizontal/vertical/page modes, clamping, validation, and ASCII rendering', () => {
    const oled = new SSD1306Device();
    oledCmd(oled, 0xaf, 0x20, 0x00); // display ON, horizontal mode
    // Inverted col range [5, 3] should clamp to [3, 5]
    oledCmd(oled, 0x21, 5, 3, 0x22, 0, 1);
    oledData(oled, 0x01, 0x02, 0x04, 0x08); // wraps from page 0 col 5 -> page 1 col 3
    expect(oled.getPixel(3, 0)).toBe(true);
    expect(oled.getPixel(4, 1)).toBe(true);
    expect(oled.getPixel(5, 2)).toBe(true);
    expect(oled.getPixel(3, 11)).toBe(true); // page 1 bit 3 -> y = 11

    // Vertical addressing mode
    oledCmd(oled, 0x20, 0x01, 0x21, 10, 11, 0x22, 0, 1);
    oledData(oled, 0xff, 0x01, 0x80); // (col 10, page 0), (col 10, page 1), (col 11, page 0)
    expect(oled.getPixel(10, 7)).toBe(true);
    expect(oled.getPixel(10, 8)).toBe(true);
    expect(oled.getPixel(11, 7)).toBe(true);

    // Inverted and entire-display-on modes
    oledCmd(oled, 0xa7);
    expect(oled.inverted).toBe(true);
    expect(oled.toBitmap({ applyDisplayModes: true })[0][0]).toBe(true);
    oledCmd(oled, 0xa6, 0xa5);
    expect(oled.entireDisplayOn).toBe(true);
    expect(oled.toBitmap({ applyDisplayModes: true })[63][127]).toBe(true);
    oledCmd(oled, 0xa4);

    const ascii = oled.toAscii({ trimEmptyRows: true });
    expect(ascii.split('\n').length).toBeGreaterThan(0);
    expect(ascii).toContain('#');
    expect(oled.validate().valid).toBe(true);
    expect(oled.summary().displayOn).toBe(true);
    expect(oled.summary().litPixels).toBe(14);

    oled.reset();
    expect(oled.summary().litPixels).toBe(0);
    expect(oled.displayOn).toBe(false);

    expect(validateOledFramebuffer(new Uint8Array(10), 128, 64).valid).toBe(false);
    expect(validateOledFramebuffer(new Uint8Array(10), 128, 63).valid).toBe(false);
  });

  it('supports SH1106 132x64 RAM offset, RMW, validation, and viewport mirroring', () => {
    const sh = new SH1106Device(2);
    oledCmd(sh, 0xaf, 0xb0, 0x00, 0x10); // display ON, page 0, RAM col 0
    oledData(sh, 0xff, 0xff, 0x05, 0x0a); // cols 0..1 hidden, cols 2..3 -> viewport x=0,1
    expect(sh.getPixel(0, 0)).toBe(true);
    expect(sh.getPixel(0, 2)).toBe(true);
    expect(sh.getPixel(1, 1)).toBe(true);
    expect(sh.getPixel(1, 3)).toBe(true);
    expect(sh.summary().litPixels).toBe(4);

    // Read-modify-write restores column pointer
    oledCmd(sh, 0x02, 0x10); // RAM col 2
    oledCmd(sh, 0xe0);
    sh.start();
    sh.writeByte(0x40);
    expect(sh.readByte()).toBe(0x05);
    sh.writeByte(0x0f);
    sh.stop();
    oledCmd(sh, 0xee);
    sh.start();
    sh.writeByte(0x40);
    expect(sh.readByte()).toBe(0x0f);
    sh.stop();

    // Wrap around RAM column 132
    oledCmd(sh, 0x03, 0x18); // 0x83 = 131
    oledData(sh, 0xaa, 0x55); // col 131 then wraps to col 0
    expect(sh.ram[131]).toBe(0xaa);
    expect(sh.ram[0]).toBe(0x55);

    expect(sh.validate().valid).toBe(true);
    expect(sh.setPixel(127, 63, true)).toBe(true);
    expect(sh.getPixel(127, 63)).toBe(true);
    expect(sh.setPixel(128, 0, true)).toBe(false);
    expect(sh.toAscii({ trimEmptyRows: true })).toContain('#');
    expect(() => new SH1106Device(5)).toThrow(RangeError);

    sh.reset();
    expect(sh.summary().litPixels).toBe(0);
  });

  it('tracks HD44780 DDRAM, CGRAM, display control, cursor, validation, and frame formatting', () => {
    const lcd = new LCD1602Device(16, 2);
    lcdWrite4Bit(lcd, 0x0f, 0); // display ON, cursor ON, blink ON
    lcdWriteString(lcd, 'Hello');
    lcdWrite4Bit(lcd, 0xc0 | 2, 0); // row 1 col 2
    lcdWriteString(lcd, 'World');
    expect(lcd.text()).toEqual(['Hello', '  World']);
    expect(lcd.rawText()[0].length).toBe(16);
    expect(lcd.getCursor()).toMatchObject({ row: 1, col: 7, displayOn: true, cursorOn: true, blinkOn: true, inCgram: false });

    // Custom CGRAM char 0 must not overwrite DDRAM
    lcdWrite4Bit(lcd, 0x40, 0);
    for (const rowBits of [0x00, 0x0a, 0x1f, 0x1f, 0x0e, 0x04, 0x00, 0x00]) {
      lcdWrite4Bit(lcd, rowBits, 1);
    }
    expect(lcd.getCgramChar(0)).toEqual([0x00, 0x0a, 0x1f, 0x1f, 0x0e, 0x04, 0x00, 0x00]);
    expect(lcd.text()).toEqual(['Hello', '  World']);

    // Entry mode decrement writes right-to-left
    lcdWrite4Bit(lcd, 0x04, 0);
    lcdWrite4Bit(lcd, 0x80 | 10, 0);
    lcdWriteString(lcd, 'AB');
    expect(lcd.rawText()[0].slice(9, 11)).toBe('BA');

    // Frame formatting & validation
    const frame = lcd.formatFrame();
    expect(frame.split('\n')).toHaveLength(4);
    expect(frame).toContain('|  World         |');
    const v = lcd.validate();
    expect(v.valid).toBe(true);
    expect(v.nonSpaceChars).toBe(12);
    expect(lcd.snapshot().lines).toEqual(lcd.text());

    // Clear and reset
    lcdWrite4Bit(lcd, 0x01, 0);
    expect(lcd.text()).toEqual(['', '']);
    lcd.reset();
    expect(lcd.getCgramChar(0)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(lcd.getCursor()).toMatchObject({ row: 0, col: 0, cursorOn: false, blinkOn: false });

    expect(validateLcdBuffer(new Uint8Array(40), 16, 2).valid).toBe(false);
    expect(validateLcdBuffer(new Uint8Array(80), 0, 2).valid).toBe(false);
    expect(validateLcdBuffer(new Uint8Array(80), 16, 2, 90).valid).toBe(false);
  });
});

describe('StepperMotorDevice', () => {
  it('tracks step/dir/enable, microstepping switches without drift, RPM, and reversals', () => {
    const motor = new StepperMotorDevice({ stepsPerRev: 200, microstepping: 16, enableActiveLow: true, maxRpm: 120 });
    motor.setDirectionPin(1);
    motor.setEnablePin(0); // enabled (active low)

    // 16 microsteps @ 16x microstepping = 1 full step = 1.8 deg
    let t = 0;
    const dtUs = 500; // 2000 microsteps/s -> 37.5 RPM @ 3200 microsteps/rev
    for (let i = 0; i < 16; i++) {
      expect(motor.stepPin(1, t)).toBe(true);
      expect(motor.stepPin(1, t + 10)).toBe(false); // no double-count while high
      motor.stepPin(0, t + 20);
      t += dtUs;
    }
    expect(motor.getPositionFullSteps()).toBe(1);
    expect(motor.getAngleDeg()).toBeCloseTo(1.8, 6);
    expect(motor.getRpm()).toBeCloseTo(37.5, 2);

    // Switch to full-step mode mid-motion: exact position preserved
    motor.setMicrostepping(1);
    expect(motor.getPositionFullSteps()).toBe(1);
    expect(motor.getPositionMicrosteps()).toBe(1);

    // Disable ignores steps
    motor.setEnablePin(1);
    expect(motor.stepPin(1, t)).toBe(false);
    motor.stepPin(0, t + 10);
    expect(motor.state().ignoredStepCount).toBe(1);
    expect(motor.getRpm()).toBe(0);

    // Re-enable and reverse direction
    motor.setEnablePin(0);
    motor.setDirectionPin(0);
    expect(motor.step(1, t + 1000)).toBe(1);
    expect(motor.getPositionFullSteps()).toBe(0);
    expect(motor.state().reversals).toBe(1);

    // Overspeed detection & timeout decay
    motor.step(1, t + 2000); // 1 full step in 1000 us -> 300 RPM > maxRpm 120
    expect(motor.state().overSpeedEvents).toBe(1);
    expect(motor.getRpm(t + 10_000_000)).toBe(0);

    // Normalized angle wraps negative angles to [0, 360)
    expect(motor.getNormalizedAngleDeg()).toBeGreaterThanOrEqual(0);
    expect(motor.getNormalizedAngleDeg()).toBeLessThan(360);
  });

  it('clamps to min/max full-step bounds and resets cleanly', () => {
    const motor = new StepperMotorDevice({ stepsPerRev: 200, minFullStep: -2, maxFullStep: 3 });
    expect(motor.step(10)).toBe(3);
    expect(motor.state().limitHit).toBe('max');
    expect(motor.getPositionFullSteps()).toBe(3);

    motor.setDirection(-1);
    expect(motor.step(10)).toBe(5);
    expect(motor.state().limitHit).toBe('min');
    expect(motor.getPositionFullSteps()).toBe(-2);

    motor.reset();
    expect(motor.getPositionFullSteps()).toBe(0);
    expect(motor.state().limitHit).toBeNull();
    expect(motor.state().stepCount).toBe(0);

    expect(() => new StepperMotorDevice({ minFullStep: 5, maxFullStep: 2 })).toThrow(RangeError);
  });
});

describe('QuadratureEncoderDevice', () => {
  it('decodes Gray code sequences, detects invalid transitions, reversals, and RPM', () => {
    const enc = new QuadratureEncoderDevice({ detentsPerRev: 20, edgesPerDetent: 4 });
    // CW sequence: 00 -> 10 -> 11 -> 01 -> 00 (4 edges = 1 detent)
    expect(enc.update(1, 0, 0)).toBe(1);
    expect(enc.update(1, 1, 1000)).toBe(1);
    expect(enc.update(0, 1, 2000)).toBe(1);
    expect(enc.update(0, 0, 3000)).toBe(1);
    expect(enc.getDetentCount()).toBe(1);
    expect(enc.getEdgeCount()).toBe(4);
    expect(enc.getAngleDeg()).toBeCloseTo(18, 6);
    // 80 edges/rev, 1000 µs/edge -> 750 RPM
    expect(enc.getRpm()).toBeCloseTo(750, 1);

    // Invalid jump 00 -> 11
    expect(enc.update(1, 1, 4000)).toBe(0);
    expect(enc.getInvalidTransitions()).toBe(1);

    // Reverse back from 11 -> 10
    expect(enc.update(1, 0, 5000)).toBe(-1);
    expect(enc.getReversals()).toBe(1);
    expect(enc.getRpm(10_000_000)).toBe(0);

    // Push button polarity (active-low default)
    expect(enc.getPins().sw).toBe(1);
    enc.setButton(true);
    expect(enc.getPins().sw).toBe(0);
  });

  it('enforces detent bounds in clamp and wrap modes and supports invertDirection', () => {
    const clamped = new QuadratureEncoderDevice({ minDetent: 0, maxDetent: 5, edgesPerDetent: 4 });
    clamped.rotateDetents(10);
    expect(clamped.getDetentCount()).toBe(5);
    expect(clamped.state().limitHit).toBe('max');
    clamped.rotateDetents(-10);
    expect(clamped.getDetentCount()).toBe(0);
    expect(clamped.state().limitHit).toBe('min');

    const wrapped = new QuadratureEncoderDevice({ minDetent: 0, maxDetent: 3, wrap: true, edgesPerDetent: 1 });
    wrapped.rotateDetents(5);
    expect(wrapped.getDetentCount()).toBe(1);
    wrapped.rotateDetents(-2);
    expect(wrapped.getDetentCount()).toBe(3);

    const inv = new QuadratureEncoderDevice({ invertDirection: true, edgesPerDetent: 1 });
    inv.rotateDetents(3);
    expect(inv.getDetentCount()).toBe(3);
    inv.reset();
    expect(inv.getDetentCount()).toBe(0);
    // Raw 00 -> 10 normally +1, inverted -> -1
    expect(inv.update(1, 0)).toBe(-1);
  });
});

describe('SensorEnvelope & presets', () => {
  it('is strictly deterministic for a fixed seed and bounds Gaussian noise', () => {
    const r1 = createSeededRng(42);
    const r2 = createSeededRng(42);
    for (let i = 0; i < 100; i++) {
      expect(r1.next()).toBe(r2.next());
    }
    r1.reset();
    expect(r1.next()).toBeGreaterThanOrEqual(0);

    const cfg = { min: 0, max: 100, noiseStdDev: 2, noiseBoundSigma: 2.5, seed: 12345 };
    const e1 = new SensorEnvelope(cfg, 50);
    const e2 = new SensorEnvelope(cfg, 50);
    for (let i = 0; i < 2000; i++) {
      const v1 = e1.sample(50, 10);
      const v2 = e2.sample(50, 10);
      expect(v1).toBe(v2);
      expect(v1).toBeGreaterThanOrEqual(45);
      expect(v1).toBeLessThanOrEqual(55);
    }
    e1.reset();
    e2.reset();
    expect(e1.sample(50, 10)).toBe(e2.sample(50, 10));
  });

  it('models response lag, drift cap, saturation, hysteresis, quantization, and non-finite guards', () => {
    const env = new SensorEnvelope(
      { min: 0, max: 10, tauMs: 100, driftPerSec: 1, maxDrift: 2, hysteresis: 0.5, resolution: 0.1 },
      0,
    );
    // Step response after 1 time constant (~63.2%) plus drift (0.1)
    const s1 = env.sample(10, 100);
    expect(s1).toBeGreaterThan(6);
    expect(s1).toBeLessThan(7);

    // Non-finite input leaves state untouched
    expect(env.sample(Number.NaN, 100)).toBe(s1);

    // Hysteresis suppresses small changes
    const hyst = new SensorEnvelope({ min: 0, max: 10, hysteresis: 1 }, 5);
    expect(hyst.sample(5.4, 0)).toBe(5);
    expect(hyst.sample(5.9, 0)).toBe(5);
    expect(hyst.sample(6.0, 0)).toBe(6);

    // Drift caps at maxDrift and output saturates at max
    for (let i = 0; i < 50; i++) env.sample(10, 200);
    expect(env.getDrift()).toBe(2);
    expect(env.getValue()).toBe(10);
    expect(env.isSaturated()).toBe(true);

    // Schmitt trigger threshold hysteresis
    const trig = new SchmittTrigger(30, 70);
    expect(trig.update(50)).toBe(false);
    expect(trig.update(69.9)).toBe(false);
    expect(trig.update(70)).toBe(true);
    expect(trig.update(30.1)).toBe(true);
    expect(trig.update(30)).toBe(false);
  });

  it('provides realistic preset factories for ultrasonic, LDR, soil, DHT11/22, and IMU', () => {
    const sonic = createUltrasonicEnvelope();
    expect(sonic.sample(1, 0)).toBeGreaterThanOrEqual(2);
    expect(sonic.sample(900, 1000)).toBeLessThanOrEqual(400);

    const ldrV = createLdrEnvelope();
    expect(ldrV.sample(10, 1000)).toBeLessThanOrEqual(5);
    const ldrLux = createLdrEnvelope({}, 'lux');
    expect(ldrLux.sample(-50, 0)).toBe(0);

    const soil = createSoilMoistureEnvelope();
    const s0 = soil.sample(10, 0);
    const s1 = soil.sample(90, 50); // slow diffusion lag -> shouldn't jump instantly
    expect(s1).toBeGreaterThan(s0);
    expect(s1).toBeLessThan(35);

    const dht11 = createDhtEnvelope('dht11');
    const r11 = dht11.sample(60, 10, 0); // out-of-range clamped to 50°C / 20%
    expect(r11.tempC).toBeLessThanOrEqual(50);
    expect(r11.humidityPct).toBeGreaterThanOrEqual(20);
    expect(Number.isInteger(r11.tempC)).toBe(true);

    const dht22 = createDhtEnvelope('dht22');
    const r22 = dht22.sample(-50, 120, 0);
    expect(r22.tempC).toBeGreaterThanOrEqual(-40);
    expect(r22.humidityPct).toBeLessThanOrEqual(100);

    const imu = createImuEnvelope({ accelRangeG: 4, gyroRangeDps: 500 });
    const sample = imu.sample({ ax: 100, ay: -100, az: 9.80665, gx: 50, gy: -50, gz: 0, tempC: 30 }, 100);
    expect(sample.ax).toBeLessThanOrEqual(4 * 9.80665);
    expect(sample.ay).toBeGreaterThanOrEqual(-4 * 9.80665);
    expect(sample.gx).toBeLessThanOrEqual((500 * Math.PI) / 180);
    expect(sample.gy).toBeGreaterThanOrEqual((-500 * Math.PI) / 180);
    imu.reset();
    expect(imu.gx.getDrift()).toBe(0);
  });
});
