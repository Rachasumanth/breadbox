// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import type { ComponentPackage } from '@breadbox/schema';
import { PARTS } from './parts.js';
import {
  GLB_JSON_CHUNK_TYPE,
  GLB_MAGIC,
  GLB_VERSION_V2,
  expectedAssetPaths,
  validateCatalogStrict,
  validateGlbHeader,
  validateGlbStatsBudget,
  validateWebpHeader,
} from './strictValidator.js';

function clonePart(id: string): ComponentPackage {
  const part = PARTS.find((p) => p.id === id);
  if (!part) throw new Error(`Missing fixture part: ${id}`);
  return structuredClone(part);
}

function makeValidGlb(jsonPayload = '{}', padBytes = 1024): Uint8Array {
  const enc = new TextEncoder();
  const rawJson = enc.encode(jsonPayload);
  // Pad JSON chunk to 4-byte boundary and meet min size budget
  const targetJsonLen = Math.ceil(Math.max(rawJson.length, padBytes) / 4) * 4;
  const totalLen = 12 + 8 + targetJsonLen;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION_V2, true);
  view.setUint32(8, totalLen, true);
  view.setUint32(12, targetJsonLen, true);
  view.setUint32(16, GLB_JSON_CHUNK_TYPE, true);
  buf.fill(0x20, 20);
  buf.set(rawJson, 20);
  return buf;
}

function makeValidWebpVp8x(width = 256, height = 256, totalBytes = 256): Uint8Array {
  const size = Math.max(30, totalBytes);
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  buf.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, size - 8, true);
  buf.set(new TextEncoder().encode('WEBP'), 8);
  buf.set(new TextEncoder().encode('VP8X'), 12);
  view.setUint32(16, 10, true);
  // 24-bit little-endian (width - 1), (height - 1)
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

function makeValidWebpVp8l(width = 64, height = 32, totalBytes = 256): Uint8Array {
  const size = Math.max(25, totalBytes);
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  buf.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, size - 8, true);
  buf.set(new TextEncoder().encode('WEBP'), 8);
  buf.set(new TextEncoder().encode('VP8L'), 12);
  view.setUint32(16, size - 20, true);
  buf[20] = 0x2f;
  const wm = width - 1;
  const hm = height - 1;
  const packed = (wm & 0x3fff) | ((hm & 0x3fff) << 14);
  view.setUint32(21, packed >>> 0, true);
  return buf;
}

function makeValidWebpVp8(width = 128, height = 96, totalBytes = 256): Uint8Array {
  const size = Math.max(30, totalBytes);
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  buf.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, size - 8, true);
  buf.set(new TextEncoder().encode('WEBP'), 8);
  buf.set(new TextEncoder().encode('VP8 '), 12);
  view.setUint32(16, size - 20, true);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  view.setUint16(26, width & 0x3fff, true);
  view.setUint16(28, height & 0x3fff, true);
  return buf;
}

describe('validateCatalogStrict', () => {
  it('passes the live curated catalog with zero errors and warnings and produces JSON-serializable output', () => {
    const report = validateCatalogStrict(PARTS, { requireIdMatchesModel: true });
    expect(report.ok).toBe(true);
    expect(report.summary.errorCount).toBe(0);
    expect(report.summary.warningCount).toBe(0);
    expect(report.summary.totalParts).toBe(400);
    expect(report.summary.validParts).toBe(400);
    expect(report.summary.boards).toBe(30);
    expect(report.summary.totalPins).toBeGreaterThan(300);

    const roundTripped = JSON.parse(JSON.stringify(report));
    expect(roundTripped).toEqual(report);
  });

  it('rejects duplicate part IDs and malformed part IDs', () => {
    const a = clonePart('led-5mm');
    const b = clonePart('led-5mm');
    const badId = clonePart('push-button');
    badId.id = 'BAD_ID!';

    const report = validateCatalogStrict([a, b, badId]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.code === 'DUPLICATE_PART_ID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'PART_ID_FORMAT')).toBe(true);
  });

  it('rejects negative, zero, NaN, and Infinity mechanical/electrical values', () => {
    const badBbox = clonePart('led-5mm');
    badBbox.mechanical.bbox = [5, -1, 5];

    const nanBbox = clonePart('push-button');
    nanBbox.mechanical.bbox = [Number.NaN, 6, 6];

    const infMass = clonePart('resistor-220');
    infMass.mechanical.massGrams = Number.POSITIVE_INFINITY;

    const negMass = clonePart('dht11');
    negMass.mechanical.massGrams = -2;

    const nanVoltage = clonePart('dht22');
    nanVoltage.electrical.pins[0].voltageDomain = Number.NaN;

    const negCurrent = clonePart('hc-sr04');
    negCurrent.electrical.typicalCurrentMa = -10;

    const report = validateCatalogStrict([badBbox, nanBbox, infMass, negMass, nanVoltage, negCurrent]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.partId === 'led-5mm' && d.code === 'BBOX_NON_POSITIVE')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'push-button' && d.code === 'BBOX_NON_FINITE')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'resistor-220' && d.code === 'MASS_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'dht11' && d.code === 'MASS_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'dht22' && d.code === 'PIN_VOLTAGE_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'hc-sr04' && d.code === 'TYPICAL_CURRENT_INVALID')).toBe(true);
  });

  it('rejects duplicate pin IDs, alias collisions, and electrical role/voltage violations', () => {
    const dupPin = clonePart('led-5mm');
    dupPin.electrical.pins.push({ ...dupPin.electrical.pins[0] });

    const aliasCollision = clonePart('hc-sr04');
    aliasCollision.electrical.pins[0].aliases = [aliasCollision.electrical.pins[1].id.toLowerCase()];

    const badGnd = clonePart('dht11');
    const gnd = badGnd.electrical.pins.find((p) => p.role === 'ground')!;
    gnd.voltageDomain = 5;

    const badPwr = clonePart('dht22');
    const vcc = badPwr.electrical.pins.find((p) => p.role === 'power')!;
    vcc.voltageDomain = 0;
    vcc.direction = 'in';

    const report = validateCatalogStrict([dupPin, aliasCollision, badGnd, badPwr]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.partId === 'led-5mm' && d.code === 'DUPLICATE_PIN_ID')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'hc-sr04' && d.code === 'PIN_ALIAS_COLLISION')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'dht11' && d.code === 'GROUND_NONZERO_VOLTAGE')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'dht22' && d.code === 'POWER_PIN_ZERO_VOLTAGE')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'dht22' && d.code === 'POWER_PIN_DIRECTION')).toBe(true);
  });

  it('rejects power-source polarity conflicts and invalid voltage/current bounds', () => {
    const swapped = clonePart('battery-9v-pp3');
    swapped.electrical.pins[0].id = 'MINUS';
    swapped.electrical.pins[1].id = 'PLUS';
    swapped.behavioral!.params.nominalV = 12; // > vocV (9V)
    swapped.behavioral!.params.rintOhm = -0.5;
    swapped.behavioral!.params.maxDischargeA = 0;

    const noNeg = clonePart('usb-power-5v');
    noNeg.electrical.pins = noNeg.electrical.pins.filter((p) => p.role !== 'ground');

    const report = validateCatalogStrict([swapped, noNeg]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.filter((d) => d.code === 'POWER_SOURCE_POLARITY_CONFLICT').length).toBeGreaterThanOrEqual(2);
    expect(report.diagnostics.some((d) => d.code === 'POWER_SOURCE_VOLTAGE_COHERENCE')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'POWER_SOURCE_RINT_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'POWER_SOURCE_CURRENT_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'POWER_SOURCE_MISSING_NEGATIVE')).toBe(true);
  });

  it('rejects incoherent motor and driver parameters', () => {
    const badServo = clonePart('sg90-servo');
    badServo.behavioral!.params.minPulseUs = 2500;
    badServo.behavioral!.params.maxPulseUs = 500;
    badServo.behavioral!.params.noLoadCurrentA = 1.5;

    const badMotor = clonePart('tt-gear-motor');
    badMotor.behavioral!.params.resistanceOhm = 100; // V/R = 0.06A vs stall 0.8A

    const badDriver = clonePart('l298n-module');
    badDriver.behavioral!.params.maxCurrentA = -1;
    badDriver.electrical.pins = badDriver.electrical.pins.filter((p) => p.role !== 'motor_out');

    const badStepper = clonePart('nema17-stepper');
    badStepper.behavioral!.params.stepAngleDeg = 180;
    delete badStepper.behavioral!.params.phaseCurrentA;

    const report = validateCatalogStrict([badServo, badMotor, badDriver, badStepper]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.code === 'SERVO_PULSE_RANGE_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'MOTOR_CURRENT_COHERENCE')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'MOTOR_OHM_LAW_MISMATCH' && d.severity === 'warning')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'DRIVER_CURRENT_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'DRIVER_MISSING_MOTOR_OUT')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'STEPPER_ANGLE_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'MOTOR_CURRENT_INVALID')).toBe(true);
  });

  it('rejects I2C/UART/SPI bus pin-count anomalies while allowing dual I2C+SPI breakouts', () => {
    const badI2c = clonePart('ssd1306-oled-i2c');
    badI2c.electrical.pins = badI2c.electrical.pins.filter((p) => p.role !== 'i2c_scl');

    const badUart = clonePart('hc-05-bluetooth');
    badUart.electrical.pins = badUart.electrical.pins.filter((p) => p.role !== 'uart_rx');

    const badSpi = clonePart('rc522-rfid');
    badSpi.electrical.pins = badSpi.electrical.pins.filter((p) => p.role !== 'spi' || p.id === 'SCK');

    const dualI2cSpi = clonePart('bme280-environmental');

    const report = validateCatalogStrict([badI2c, badUart, badSpi, dualI2cSpi]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.partId === 'ssd1306-oled-i2c' && d.code === 'I2C_PIN_PAIR_MISMATCH')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'hc-05-bluetooth' && d.code === 'UART_PIN_PAIR_MISMATCH')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'rc522-rfid' && d.code === 'SPI_PIN_COUNT_LOW')).toBe(true);
    expect(report.diagnostics.some((d) => d.partId === 'bme280-environmental')).toBe(false);
  });

  it('rejects incoherent boardRules and invalid model paths', () => {
    const badBoard = clonePart('arduino-uno-r3');
    badBoard.electrical.boardRules!.brownoutV = 6;
    badBoard.electrical.boardRules!.pinCurrentAbsoluteMa = 10;
    badBoard.electrical.boardRules!.i2c.sda = 'NO_SUCH_PIN';
    badBoard.electrical.boardRules!.rails[0].minV = 10;
    badBoard.electrical.boardRules!.rails[0].maxV = 5;

    const badModel = clonePart('led-5mm');
    badModel.mechanical.model = '../evil/led-5mm.glb';

    const mismatchedModel = clonePart('push-button');
    mismatchedModel.mechanical.model = 'models/other-part.glb';

    const report = validateCatalogStrict([badBoard, badModel, mismatchedModel]);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.code === 'BOARD_VOLTAGE_COHERENCE')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'BOARD_CURRENT_COHERENCE')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'BOARD_BUS_PIN_MISSING')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'BOARD_RAIL_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'MODEL_PATH_INVALID')).toBe(true);
    expect(report.diagnostics.some((d) => d.code === 'MODEL_PATH_ID_MISMATCH' && d.severity === 'warning')).toBe(true);
  });

  it('computes expected public asset paths consistently', () => {
    expect(expectedAssetPaths('arduino-uno-r3')).toEqual({
      model: 'models/arduino-uno-r3.glb',
      thumbnail: 'parts/arduino-uno-r3.webp',
      footprintTop: 'parts/top/arduino-uno-r3.webp',
      footprintBottom: 'parts/bottom/arduino-uno-r3.webp',
    });
  });
});

describe('asset header validation helpers', () => {
  it('validates GLB v2 headers and rejects corrupted or over-budget buffers', () => {
    const valid = makeValidGlb('{"asset":{"version":"2.0"}}');
    const okRes = validateGlbHeader(valid);
    expect(okRes.ok).toBe(true);
    expect(okRes.version).toBe(2);
    expect(okRes.errors).toEqual([]);
    expect(okRes.warnings).toEqual([]);

    expect(validateGlbHeader(new Uint8Array(0)).ok).toBe(false);
    expect(validateGlbHeader(new Uint8Array(8)).ok).toBe(false);

    const badMagic = valid.slice();
    badMagic[0] = 0x00;
    expect(validateGlbHeader(badMagic).errors.some((e) => /magic/i.test(e))).toBe(true);

    const badVer = valid.slice();
    new DataView(badVer.buffer).setUint32(4, 1, true);
    expect(validateGlbHeader(badVer).errors.some((e) => /version/i.test(e))).toBe(true);

    const badLen = valid.slice();
    new DataView(badLen.buffer).setUint32(8, badLen.byteLength + 4, true);
    expect(validateGlbHeader(badLen).errors.some((e) => /length mismatch/i.test(e))).toBe(true);

    const badChunk = valid.slice();
    new DataView(badChunk.buffer).setUint32(16, 0x004e4942, true);
    expect(validateGlbHeader(badChunk).errors.some((e) => /chunk 0/i.test(e))).toBe(true);

    const overBudget = validateGlbHeader(valid, { maxGlbBytes: 512 });
    expect(overBudget.ok).toBe(false);
    expect(overBudget.errors.some((e) => /budget/i.test(e))).toBe(true);

    const tiny = makeValidGlb('{}', 64);
    const tinyRes = validateGlbHeader(tiny);
    expect(tinyRes.ok).toBe(true);
    expect(tinyRes.warnings.some((w) => /small/i.test(w))).toBe(true);
  });

  it('validates WebP VP8X/VP8L/VP8 headers and rejects invalid containers', () => {
    const vp8x = validateWebpHeader(makeValidWebpVp8x(320, 240));
    expect(vp8x.ok).toBe(true);
    expect(vp8x.width).toBe(320);
    expect(vp8x.height).toBe(240);

    const vp8l = validateWebpHeader(makeValidWebpVp8l(64, 32));
    expect(vp8l.ok).toBe(true);
    expect(vp8l.width).toBe(64);
    expect(vp8l.height).toBe(32);

    const vp8 = validateWebpHeader(makeValidWebpVp8(128, 96));
    expect(vp8.ok).toBe(true);
    expect(vp8.width).toBe(128);
    expect(vp8.height).toBe(96);

    expect(validateWebpHeader(new Uint8Array(0)).ok).toBe(false);
    expect(validateWebpHeader(new Uint8Array(6)).ok).toBe(false);

    const badRiff = makeValidWebpVp8x();
    badRiff[0] = 0x58;
    expect(validateWebpHeader(badRiff).errors.some((e) => /RIFF/.test(e))).toBe(true);

    const badWebp = makeValidWebpVp8x();
    badWebp[8] = 0x58;
    expect(validateWebpHeader(badWebp).errors.some((e) => /WEBP/.test(e))).toBe(true);

    const badSize = makeValidWebpVp8x();
    new DataView(badSize.buffer).setUint32(4, 100, true);
    expect(validateWebpHeader(badSize).errors.some((e) => /size mismatch/i.test(e))).toBe(true);

    const overWarn = validateWebpHeader(makeValidWebpVp8x(64, 64, 512), { maxThumbnailBytes: 256 });
    expect(overWarn.ok).toBe(true);
    expect(overWarn.warnings.some((w) => /budget/i.test(w))).toBe(true);
  });

  it('validates stats.json budgets for triangles, bytes, and bbox tolerance', () => {
    expect(validateGlbStatsBudget({ triangles: 12000, glbBytes: 120_000, bboxWithinTolerance: true }).errors).toEqual([]);
    const fail = validateGlbStatsBudget({
      triangles: 99_000,
      glbBytes: 2_000_000,
      bboxWithinTolerance: false,
      sizeMm: [10, 20, 30],
      expectedBboxMm: [10, 10, 10],
    });
    expect(fail.errors.length).toBe(3);
  });
});
