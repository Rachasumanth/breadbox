// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { TOOL_BY_NAME, type ToolContext } from '../src/index.js';

function makeDayNightDoc() {
  const doc = structuredClone(getTemplate('tpl-plant-waterer')!);
  doc.id = 'p-timed-day-night';
  doc.meta.name = 'Day-Night Timed Scenario';
  doc.wires = {};
  doc.components = {
    uno: {
      partId: 'arduino-uno-r3',
      label: 'Uno',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    },
    ldr1: {
      partId: 'ldr-module',
      label: 'Ambient LDR',
      transform: { position: [40, 0, 0], rotation: [0, 0, 0, 1] },
    },
    lamp: {
      partId: 'led-5mm',
      label: 'Night Lamp',
      transform: { position: [-40, 0, 0], rotation: [0, 0, 0, 1] },
    },
    btn1: {
      partId: 'push-button',
      label: 'Override Button',
      transform: { position: [0, 35, 0], rotation: [0, 0, 0, 1] },
    },
  };
  doc.nets = {
    n_5v: {
      name: '5V',
      connections: [
        { componentId: 'uno', pinId: '5V' },
        { componentId: 'ldr1', pinId: 'VCC' },
      ],
    },
    n_gnd: {
      name: 'GND',
      connections: [
        { componentId: 'uno', pinId: 'GND' },
        { componentId: 'ldr1', pinId: 'GND' },
        { componentId: 'lamp', pinId: 'K' },
        { componentId: 'btn1', pinId: 'B' },
      ],
    },
    n_ldr: {
      name: 'LDR_AO',
      connections: [
        { componentId: 'uno', pinId: 'A0' },
        { componentId: 'ldr1', pinId: 'AO' },
      ],
    },
    n_lamp: {
      name: 'LAMP_D9',
      connections: [
        { componentId: 'uno', pinId: 'D9' },
        { componentId: 'lamp', pinId: 'A' },
      ],
    },
    n_btn: {
      name: 'BTN_D2',
      connections: [
        { componentId: 'uno', pinId: 'D2' },
        { componentId: 'btn1', pinId: 'A' },
      ],
    },
  };
  doc.firmware = {
    board: 'arduino-uno-r3',
    framework: 'arduino',
    entry: 'main.ino',
    libraries: [],
    files: {
      'main.ino': `
const int LDR_PIN = A0;
const int LAMP_PIN = 9;
const int BTN_PIN = 2;

void setup() {
  Serial.begin(115200);
  pinMode(LAMP_PIN, OUTPUT);
  pinMode(BTN_PIN, INPUT_PULLUP);
}

void loop() {
  int light = analogRead(LDR_PIN);
  bool pressed = (digitalRead(BTN_PIN) == LOW);
  bool night = (light < 400);
  digitalWrite(LAMP_PIN, (night || pressed) ? HIGH : LOW);
  Serial.print("MODE=");
  Serial.print(night ? "NIGHT" : "DAY");
  Serial.print(" BTN=");
  Serial.print(pressed ? "DOWN" : "UP");
  Serial.print(" light=");
  Serial.println(light);
  delay(100);
}
`,
    },
  };
  return doc;
}

function makeCtx(doc = makeDayNightDoc()): ToolContext {
  return {
    shadow: { doc, simConfig: {}, cadSolids: [], rlJobs: [] },
    original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
    catalog,
    mode: 'autopilot',
    plan: [],
    skills: ['hardware-architect'],
    steerQueue: [],
  };
}

describe('Timed mid-run simulation scenarios', () => {
  it('executes a single-run day -> night -> day transition at t=0, t=1000ms, t=2000ms', async () => {
    const ctx = makeCtx();
    const res = await TOOL_BY_NAME.run_sim_test_script.handler(ctx, {
      name: 'Day-Night-Day single run',
      durationMs: 2800,
      savePath: 'tests/day_night_cycle.json',
      events: [
        { atMs: 0, type: 'env', key: 'light', value: 0.9 },
        { atMs: 1000, type: 'env', key: 'light', value: 0.1 },
        { atMs: 2000, type: 'env', key: 'light', value: 0.9 },
      ],
      assertions: [
        { id: 'pwr', check: 'no_brownout', description: 'No brownout across full cycle' },
        { id: 'day1_serial', check: 'serial_contains', expected: 'MODE=DAY', afterMs: 200, beforeMs: 950 },
        { id: 'day1_no_night', check: 'serial_not_contains', expected: 'MODE=NIGHT', afterMs: 200, beforeMs: 950 },
        { id: 'day1_pin', check: 'pin_low', target: 'D9', afterMs: 200, beforeMs: 950 },
        { id: 'night_serial', check: 'serial_contains', expected: 'MODE=NIGHT', afterMs: 1200, beforeMs: 1950 },
        { id: 'night_no_day', check: 'serial_not_contains', expected: 'MODE=DAY', afterMs: 1200, beforeMs: 1950 },
        { id: 'night_pin', check: 'pin_high', target: 'D9', afterMs: 1200, beforeMs: 1950 },
        { id: 'day2_serial', check: 'serial_contains', expected: 'MODE=DAY', afterMs: 2200, beforeMs: 2800 },
        { id: 'day2_no_night', check: 'serial_not_contains', expected: 'MODE=NIGHT', afterMs: 2200, beforeMs: 2800 },
        { id: 'day2_pin', check: 'pin_low', target: 'D9', afterMs: 2200, beforeMs: 2800 },
      ],
    });

    const data = res.data as any;
    expect(res.ok, JSON.stringify(data?.assertions ?? res.error, null, 2)).toBe(true);
    expect(data.passedCount).toBe(10);
    expect(data.failedCount).toBe(0);

    // Events fired at exact requested timestamps and matched the LDR sensor
    expect(data.eventsApplied).toHaveLength(3);
    expect(data.eventsApplied.map((e: any) => e.atMs)).toEqual([0, 1000, 2000]);
    expect(data.eventsApplied.map((e: any) => e.value)).toEqual([0.9, 0.1, 0.9]);
    for (const ev of data.eventsApplied) {
      expect(ev.kind).toBe('env');
      expect(ev.key).toBe('light');
      expect(ev.applied).toBe(true);
      expect(ev.componentIds).toContain('ldr1');
    }

    // Serial timestamps prove day -> night -> day happened sequentially in one run
    const lines = data.serialLines as Array<{ atMs: number; text: string }>;
    expect(lines.some((l) => l.atMs >= 200 && l.atMs <= 950 && l.text.includes('MODE=DAY'))).toBe(true);
    expect(lines.some((l) => l.atMs >= 1200 && l.atMs <= 1950 && l.text.includes('MODE=NIGHT'))).toBe(true);
    expect(lines.some((l) => l.atMs >= 2200 && l.atMs <= 2800 && l.text.includes('MODE=DAY'))).toBe(true);

    // Timeline shows D9 transitioning 0 -> 1 -> 0 across the run (uninitialized pins default to 0 in avr8js)
    const timeline = data.timeline as Array<{ atMs: number; pins: Record<string, number> }>;
    const d9AtDay1 = timeline.filter((s) => s.atMs >= 300 && s.atMs <= 950).at(-1)?.pins.D9 ?? 0;
    const d9AtNight = timeline.filter((s) => s.atMs >= 1300 && s.atMs <= 1950).at(-1)?.pins.D9 ?? 0;
    const d9AtDay2 = timeline.filter((s) => s.atMs >= 2300 && s.atMs <= 2800).at(-1)?.pins.D9 ?? 0;
    expect(d9AtDay1).toBe(0);
    expect(d9AtNight).toBe(1);
    expect(d9AtDay2).toBe(0);

    // Final state & saved VFS script
    expect(data.finalState.pins.D9).toBe(0);
    expect(ctx.shadow.doc.firmware.files['tests/day_night_cycle.json']).toBeTruthy();
  }, 25_000);

  it('fails phase-windowed assertion honestly when expected mode is in the wrong phase', async () => {
    const ctx = makeCtx();
    const res = await TOOL_BY_NAME.run_sim_test_script.handler(ctx, {
      name: 'Wrong phase expectation',
      durationMs: 2200,
      events: [
        { atMs: 0, type: 'env', key: 'light', value: 0.9 },
        { atMs: 1000, type: 'env', key: 'light', value: 0.1 },
      ],
      assertions: [
        { id: 'bad_day_check', check: 'serial_contains', expected: 'MODE=NIGHT', afterMs: 150, beforeMs: 900 },
        { id: 'good_night_check', check: 'serial_contains', expected: 'MODE=NIGHT', afterMs: 1200, beforeMs: 2200 },
      ],
    });
    expect(res.ok).toBe(false);
    const data = res.data as any;
    expect(data.passedCount).toBe(1);
    expect(data.failedCount).toBe(1);
    expect(data.assertions[0].pass).toBe(false);
    expect(data.assertions[1].pass).toBe(true);
  }, 25_000);

  it('forwards timed button press/release events mid-run', async () => {
    const ctx = makeCtx();
    const res = await TOOL_BY_NAME.run_sim_test_script.handler(ctx, {
      name: 'Button override mid-run',
      durationMs: 1800,
      events: [
        { atMs: 0, type: 'env', componentId: 'ldr1', value: 0.9 },
        { atMs: 600, type: 'button', componentId: 'btn1', pressed: true },
        { atMs: 1200, type: 'button', componentId: 'btn1', pressed: false },
      ],
      assertions: [
        { check: 'serial_contains', expected: 'BTN=UP', afterMs: 150, beforeMs: 550 },
        { check: 'pin_low', target: 'D9', afterMs: 150, beforeMs: 550 },
        { check: 'serial_contains', expected: 'BTN=DOWN', afterMs: 750, beforeMs: 1150 },
        { check: 'pin_high', target: 'D9', afterMs: 750, beforeMs: 1150 },
        { check: 'serial_contains', expected: 'BTN=UP', afterMs: 1350, beforeMs: 1800 },
        { check: 'pin_low', target: 'D9', afterMs: 1350, beforeMs: 1800 },
      ],
    });
    const data = res.data as any;
    expect(res.ok, JSON.stringify(data?.assertions ?? res.error, null, 2)).toBe(true);
    expect(data.eventsApplied.map((e: any) => `${e.kind}@${e.atMs}`)).toEqual(['env@0', 'button@600', 'button@1200']);
  }, 25_000);
});
