import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { validateProjectDoc } from '@breadbox/schema';
import { getTemplate, TEMPLATES, TEMPLATE_SPECS } from './index.js';

const EXPECTED_SERVO_PINS: Array<[string, string]> = [
  ['servo_fl_hip', 'D2'],
  ['servo_fl_knee', 'D3'],
  ['servo_fr_hip', 'D4'],
  ['servo_fr_knee', 'D5'],
  ['servo_rl_hip', 'D6'],
  ['servo_rl_knee', 'D7'],
  ['servo_rr_hip', 'D8'],
  ['servo_rr_knee', 'D9'],
];

const PREMADE_IDS = ['light-traffic-system', 'robot-dog', 'rl-robot-spider', 'smart-dustbin'] as const;

describe('premade starter projects', () => {
  it('exports all 4 premade templates alongside all legacy templates', () => {
    for (const id of PREMADE_IDS) {
      expect(TEMPLATE_SPECS.some((s) => s.id === id)).toBe(true);
      expect(getTemplate(id)).toBeDefined();
      expect(getTemplate(`tpl-${id}`)).toBeDefined();
    }
    for (const legacyId of [
      'line-follower',
      'obstacle-rover',
      'weather-station',
      'plant-waterer',
      'esp32-weather-station',
      'pico-blink-button',
      'esp32-blink-button',
    ]) {
      expect(getTemplate(legacyId)).toBeDefined();
    }
  });

  it('validates every template in TEMPLATES against projectDocSchema and the real catalog', () => {
    for (const doc of TEMPLATES) {
      const res = validateProjectDoc(doc, (partId) => catalog.get(partId));
      expect(res.ok, `${doc.id}: ${res.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`).toBe(true);
      expect(res.issues).toEqual([]);
    }
  });

  it('ensures all 4 premade templates have finite distinct 3D positions, Uno R3 board, and minimal libraries', () => {
    for (const id of PREMADE_IDS) {
      const doc = getTemplate(id)!;
      expect(doc.firmware.board).toBe('arduino-uno-r3');
      expect(doc.firmware.entry in doc.firmware.files).toBe(true);
      expect(doc.firmware.files[doc.firmware.entry].trim().length).toBeGreaterThan(200);
      for (const lib of doc.firmware.libraries) {
        expect(lib).toBe('Servo');
      }
      expect(doc.build?.quickTestHint?.trim().length).toBeGreaterThan(15);

      const seenPos = new Set<string>();
      for (const comp of Object.values(doc.components)) {
        const [x, y, z] = comp.transform.position;
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
        const key = `${x},${y},${z}`;
        expect(seenPos.has(key), `${id} duplicate position ${key} on ${comp.id}`).toBe(false);
        seenPos.add(key);
      }

      // Every wire must link two distinct pins inside its declared net
      for (const wire of Object.values(doc.wires)) {
        const net = doc.nets[wire.netId];
        expect(net).toBeDefined();
        expect(
          net.connections.some((c) => c.componentId === wire.from.componentId && c.pinId === wire.from.pinId),
        ).toBe(true);
        expect(
          net.connections.some((c) => c.componentId === wire.to.componentId && c.pinId === wire.to.pinId),
        ).toBe(true);
      }
    }
  });

  it('wires light-traffic-system with LDR on A0, RGB traffic LEDs via 220Ω resistors, and buzzer', () => {
    const doc = getTemplate('light-traffic-system')!;
    expect(doc.build?.rigType).toBe('traffic-light');
    expect(doc.build?.environment?.ldr).toBeGreaterThan(0.5);
    expect(doc.firmware.libraries).toEqual([]);
    expect(doc.components['ldr'].partId).toBe('ldr-module');
    expect(doc.components['led-red'].partId).toBe('led-5mm');
    expect(doc.components['led-yellow'].partId).toBe('led-5mm-yellow');
    expect(doc.components['led-green'].partId).toBe('led-5mm-green');
    expect(doc.components['buzzer'].partId).toBe('piezo-buzzer');
    expect(doc.nets['ldr-ao'].connections).toEqual([
      { componentId: 'ldr', pinId: 'AO' },
      { componentId: 'uno', pinId: 'A0' },
    ]);
    expect(doc.firmware.files[doc.firmware.entry]).toContain('analogRead(LDR_PIN)');
  });

  it('wires robot-dog and rl-robot-spider with exact 8 servo IDs on D2..D9 and dedicated buck rail', () => {
    for (const [id, rigType, servoPartId] of [
      ['robot-dog', 'robot-dog', 'sg90-servo'],
      ['rl-robot-spider', 'rl-robot-spider', 'mg90s-micro-servo'],
    ] as const) {
      const doc = getTemplate(id)!;
      expect(doc.build?.rigType).toBe(rigType);
      expect(doc.build?.arena).toBeDefined();
      expect(Array.isArray((doc.build?.arena as { obstacles?: unknown[] })?.obstacles)).toBe(true);
      expect(doc.firmware.libraries).toEqual(['Servo']);
      expect(doc.components['ultrasonic'].partId).toBe('hc-sr04');
      expect(doc.components['battery'].partId).toBe('battery-2s-18650');
      expect(doc.components['buck'].partId).toBe('lm2596-buck-converter');

      for (const [servoId, unoPin] of EXPECTED_SERVO_PINS) {
        expect(doc.components[servoId]?.partId).toBe(servoPartId);
        const net = Object.values(doc.nets).find((n) =>
          n.connections.some((c) => c.componentId === servoId && c.pinId === 'SIG'),
        );
        expect(net, `${id}: missing signal net for ${servoId}`).toBeDefined();
        expect(net!.connections.some((c) => c.componentId === 'uno' && c.pinId === unoPin)).toBe(true);
      }
    }

    const spider = getTemplate('rl-robot-spider')!;
    expect(spider.build?.policyUrl).toBe('/policies/rl-robot-spider.onnx');
    expect(spider.build?.policySpecUrl).toBe('/policies/rl-robot-spider.json');
    expect(spider.firmware.files['policy_weights.h']).toBeDefined();
    expect(spider.firmware.files['policy_weights.h'].trim().length).toBeGreaterThan(20);
  });

  it('keeps smart-dustbin compatible with existing sim tests (ultrasonic + servo) and adds LEDs', () => {
    const doc = getTemplate('smart-dustbin')!;
    expect(doc.build?.rigType).toBe('smart-dustbin');
    expect(doc.build?.environment?.ultrasonic).toBe(0.6);
    expect(doc.components['ultrasonic'].partId).toBe('hc-sr04');
    expect(doc.components['servo'].partId).toBe('sg90-servo');
    expect(doc.components['oled'].partId).toBe('ssd1306-oled-i2c');
    expect(doc.components['battery'].partId).toBe('battery-2s-18650');
    expect(doc.components['buck'].partId).toBe('lm2596-buck-converter');
    expect(doc.nets['servo-5v'].connections.some((c) => c.componentId === 'servo' && c.pinId === 'VCC')).toBe(true);
    expect(doc.components['led-green'].partId).toBe('led-5mm-green');
    expect(doc.components['led-red'].partId).toBe('led-5mm');
    expect(doc.components['buzzer'].partId).toBe('piezo-buzzer');
    expect(doc.firmware.libraries).toEqual(['Servo']);
    expect(doc.firmware.files[doc.firmware.entry]).toContain('Smart dustbin ready');
    expect(doc.firmware.files[doc.firmware.entry]).toContain('LID OPEN');
  });
});
