import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { compileFirmware, clearCompileCache } from './compile.js';
import { AvrSimulator } from './runtime.js';

async function boot(templateId: string) {
  const doc = structuredClone(getTemplate(templateId)!);
  const compiled = await compileFirmware({
    board: doc.firmware.board,
    files: doc.firmware.files,
    entry: doc.firmware.entry,
  });
  expect(compiled.success, compiled.diagnostics.map((d) => d.message).join('\n')).toBe(true);
  const hex = Buffer.from(compiled.hexBase64!, 'base64').toString('utf8');
  const sim = new AvrSimulator(doc, catalog, hex);
  return { doc, compiled, sim };
}

describe('AVR compile + simulation (T1)', () => {
  it('compiles and runs the line-follower: serial, PWM motor duty and sensor inputs', async () => {
    const { compiled, sim } = await boot('line-follower');
    expect(compiled.sizeBytes).toBeGreaterThan(500);
    sim.runMs(400);
    expect(sim.readSerial()).toContain('Line follower ready');
    expect(sim.state().motors['motor-left'].speed).toBe(0);

    sim.setDigitalInput('ir-left', 'OUT', 1);
    sim.setDigitalInput('ir-right', 'OUT', 1);
    sim.runMs(300);
    const st = sim.state();
    expect(st.serial).toContain('FORWARD');
    expect(st.motors['motor-left'].speed).toBeGreaterThan(0.6);
    expect(st.motors['motor-right'].speed).toBeGreaterThan(0.6);

    sim.setDigitalInput('ir-left', 'OUT', 0);
    sim.runMs(300);
    const st2 = sim.state();
    expect(st2.serial).toContain('LEFT');
    expect(st2.motors['motor-left'].speed).toBeLessThan(st2.motors['motor-right'].speed);
  }, 30_000);

  it('weather station: renders startup text to the I2C OLED framebuffer', async () => {
    const { sim } = await boot('weather-station');
    sim.runMs(1500);
    const st = sim.state();
    expect(st.serial).toContain('Weather station ready');
    const oled = st.displays['oled'];
    expect(oled?.kind).toBe('oled');
    if (oled?.kind === 'oled') {
      expect(oled.displayOn).toBe(true);
      expect(oled.litPixels).toBeGreaterThan(20);
    }
  }, 30_000);

  it('plant waterer: LCD text, analog moisture threshold and manual button', async () => {
    const { sim } = await boot('plant-waterer');
    sim.runMs(2000);
    const st = sim.state();
    expect(st.serial).toContain('Plant waterer ready');
    const lcd = st.displays['lcd'];
    expect(lcd?.kind).toBe('lcd');
    if (lcd?.kind === 'lcd') {
      expect(lcd.text[0]).toContain('Smart Plant');
      expect(lcd.text[1]).toContain('Waterer ready');
    }
    // Wet soil → AO voltage low → pump off
    sim.setAnalogInput('soil', 'AO', 1.0);
    sim.clearSerial();
    sim.runMs(800);
    expect(sim.state().serial).toContain('PUMP OFF');
    expect(sim.state().motors['pump'].speed).toBe(0);
    // Dry soil → AO voltage high → pump on
    sim.setAnalogInput('soil', 'AO', 4.0);
    sim.clearSerial();
    sim.runMs(600);
    expect(sim.state().serial).toContain('PUMP ON');
    expect(sim.state().motors['pump'].speed).toBe(1);
    // Manual button while wet → pump on
    sim.setAnalogInput('soil', 'AO', 1.0);
    sim.clearSerial();
    sim.pressButton('button', true);
    sim.runMs(600);
    expect(sim.state().serial).toContain('PUMP ON');
  }, 30_000);

  it('plant waterer: normalized environment overrides drive soil moisture with correct polarity', async () => {
    const { sim } = await boot('plant-waterer');
    sim.runMs(1200);
    // 0.9 = wet soil → AO voltage low → pump off
    sim.setEnvironmentValue('soil', 0.9);
    sim.clearSerial();
    sim.runMs(700);
    expect(sim.state().serial).toContain('PUMP OFF');
    expect(sim.state().motors['pump'].speed).toBe(0);
    // 0.1 = dry soil → AO voltage high → pump on
    sim.setEnvironmentValue('soil', 0.1);
    sim.clearSerial();
    sim.runMs(700);
    expect(sim.state().serial).toContain('PUMP ON');
    expect(sim.state().motors['pump'].speed).toBe(1);
  }, 30_000);

  it('smart dustbin: ultrasonic distance opens the servo lid', async () => {
    const { sim } = await boot('smart-dustbin');
    sim.runMs(800);
    expect(sim.state().serial).toContain('Smart dustbin ready');
    sim.setDistanceCm('ultrasonic', 10);
    sim.clearSerial();
    sim.runMs(1200);
    const st = sim.state();
    expect(st.serial).toContain('LID OPEN');
    expect(st.servos['servo']).toBeGreaterThan(80);
  }, 30_000);

  it('obstacle rover: compiles and reports ready', async () => {
    const { sim } = await boot('obstacle-rover');
    sim.runMs(500);
    expect(sim.state().serial).toContain('Rover ready');
  }, 30_000);

  it('exposes relay, sensor and activity state for working 3D models', async () => {
    const { sim } = await boot('plant-waterer');
    sim.runMs(1500);
    sim.setAnalogInput('soil', 'AO', 1.0);
    sim.pressButton('button', true);
    sim.runMs(600);
    const st = sim.state();
    expect(st.sensors['soil']?.value).toBeCloseTo(1.0, 1);
    expect(st.sensors['button']?.label).toBe('Pressed');
    expect(st.relays['relay']?.on).toBe(true);
    expect(st.activity['relay']?.powered).toBe(true);
    expect(st.motors['pump']?.speed).toBe(1);
  }, 30_000);

  it('reports ultrasonic distance in sensors state for 3D wave animation', async () => {
    const { sim } = await boot('smart-dustbin');
    sim.runMs(500);
    sim.setDistanceCm('ultrasonic', 12);
    sim.runMs(200);
    const st = sim.state();
    expect(st.sensors['ultrasonic']?.value).toBe(12);
    expect(st.sensors['ultrasonic']?.unit).toBe('cm');
  }, 30_000);

  it('resolves VFS include headers from firmware/<board>/include even when boardInstanceId is omitted', async () => {
    clearCompileCache();
    const res = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'sketch.ino',
      vfs: true,
      files: {
        'sketch.ino': '#include "firmware/uno/include/breadbox_pins.h"\nvoid setup() { pinMode(PIN_TEST, OUTPUT); }\nvoid loop() { digitalWrite(PIN_TEST, HIGH); }\n',
        'firmware/uno/include/breadbox_pins.h': '#pragma once\n#define PIN_TEST 13\n',
      },
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
  }, 30_000);

  it('compiles the RL spider template through the VFS branch with root-level policy_weights.h', async () => {
    clearCompileCache();
    const doc = structuredClone(getTemplate('rl-robot-spider')!);
    const res = await compileFirmware({
      board: doc.firmware.board,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
      files: doc.firmware.files,
      vfs: true,
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
  }, 30_000);

  it('compiles the RL spider after ensureVfs migrates main.cpp and include/policy_weights.h', async () => {
    clearCompileCache();
    const doc = structuredClone(getTemplate('rl-robot-spider')!);
    const sketch = doc.firmware.files[doc.firmware.entry];
    const weights = doc.firmware.files['policy_weights.h'];
    const res = await compileFirmware({
      board: doc.firmware.board,
      boardInstanceId: 'uno',
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
      vfs: true,
      files: {
        [doc.firmware.entry]: sketch,
        'firmware/uno/src/main.cpp': sketch,
        'firmware/uno/include/policy_weights.h': weights,
      },
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
  }, 30_000);

  it('copies root-level legacy headers, sources and included files into the sketch dir', async () => {
    clearCompileCache();
    const res = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'sketch.ino',
      vfs: true,
      files: {
        'sketch.ino':
          '#include "legacy_helper.hpp"\n#include "legacy_impl.tpp"\n#include "legacy_warn.h"\nint extraValue();\nvoid setup() { Serial.begin(9600); Serial.println(legacyValue() + extraValue()); }\nvoid loop() {}\n',
        'legacy_helper.hpp': '#pragma once\n#include "legacy_impl.tpp"\ninline int legacyValue() { return LEGACY_MAGIC; }\n',
        'legacy_impl.tpp': '#pragma once\n#define LEGACY_MAGIC 42\n',
        'legacy_warn.h': '#pragma once\nstatic int unused_legacy_helper() { return 1; }\n',
        'legacy_extra.cpp': '#include "legacy_helper.hpp"\nint extraValue() { return legacyValue() + 1; }\n',
      },
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
    // Warnings originating in root-level legacy headers survive VFS diagnostics filtering.
    expect(res.diagnostics.some((d) => d.severity === 'warning' && (d.data as any)?.file === 'legacy_warn.h')).toBe(true);
  }, 30_000);

  it('reports compile errors with structured diagnostics', async () => {
    clearCompileCache();
    const res = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'broken.ino',
      files: { 'broken.ino': 'void setup() { this_is_not_a_function(); }\nvoid loop() {}\n' },
    });
    expect(res.success).toBe(false);
    expect(res.diagnostics.some((d) => d.code === 'FW_COMPILE_ERROR' && d.severity === 'error')).toBe(true);
  }, 30_000);
});
