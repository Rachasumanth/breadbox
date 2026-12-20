// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog as fullCatalog } from '@breadbox/catalog';
import {
  autoWireComponent,
  classifyPinMatch,
  findNetOfPin,
  pickSmartWireColor,
  suggestConnectionsForPin,
} from './wiring';
import type { Part, ProjectDoc } from './types';

const catalog = fullCatalog.all() as unknown as Part[];

function makeDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'test-wiring',
    meta: {
      name: 'Wiring Assist Test',
      ownerId: 'test-user',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
      rev: 1,
    },
    catalogVersion: '0.1.0',
    components: {
      'uno-1': {
        id: 'uno-1',
        partId: 'arduino-uno-r3',
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
      'oled-1': {
        id: 'oled-1',
        partId: 'ssd1306-oled-i2c',
        transform: { position: [60, 0, 0], rotation: [0, 0, 0, 1] },
      },
      'oled-2': {
        id: 'oled-2',
        partId: 'ssd1306-oled-i2c',
        transform: { position: [120, 0, 0], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {},
    nets: {},
    wires: {},
    firmware: {
      board: 'arduino-uno-r3',
      framework: 'arduino',
      entry: 'sketch.ino',
      files: { 'sketch.ino': 'void setup(){} void loop(){}' },
      libraries: [],
    },
    simulation: {},
  };
}

describe('Smart Wiring Assist', () => {
  it('picks standard wire colors by pin role/bus', () => {
    const doc = makeDoc();
    expect(pickSmartWireColor(doc, catalog, { componentId: 'oled-1', pinId: 'GND' }, { componentId: 'uno-1', pinId: 'GND1' })).toBe('#1A1A1A');
    expect(pickSmartWireColor(doc, catalog, { componentId: 'oled-1', pinId: 'VCC' }, { componentId: 'uno-1', pinId: '5V' })).toBe('#E02424');
    expect(pickSmartWireColor(doc, catalog, { componentId: 'oled-1', pinId: 'SDA' }, { componentId: 'uno-1', pinId: 'A4' })).toBe('#7C3AED');
  });

  it('flags power-to-ground shorts and recommends matching pins', () => {
    const doc = makeDoc();
    expect(classifyPinMatch(doc, catalog, { componentId: 'oled-1', pinId: 'VCC' }, { componentId: 'uno-1', pinId: 'GND1' })).toBe('warning-short');
    expect(classifyPinMatch(doc, catalog, { componentId: 'oled-1', pinId: 'GND' }, { componentId: 'uno-1', pinId: 'GND1' })).toBe('recommended');
    const gndSugg = suggestConnectionsForPin(doc, catalog, { componentId: 'oled-1', pinId: 'GND' }, 3);
    expect(gndSugg.length).toBeGreaterThan(0);
    expect(gndSugg[0].target.componentId).toBe('uno-1');
    expect(gndSugg[0].target.pinId).toMatch(/GND/i);
  });

  it('shares GND, power, and I2C bus rails when auto-wiring two modules', () => {
    const d0 = makeDoc();
    const r1 = autoWireComponent(d0, catalog, 'oled-1');
    expect(r1.count).toBeGreaterThanOrEqual(4);
    const r2 = autoWireComponent(r1.doc, catalog, 'oled-2');
    expect(r2.count).toBeGreaterThanOrEqual(4);

    // Both OLEDs share the same GND net on the board.
    expect(findNetOfPin(r2.doc, { componentId: 'oled-1', pinId: 'GND' })).toBeTruthy();
    expect(findNetOfPin(r2.doc, { componentId: 'oled-2', pinId: 'GND' })).toBe(
      findNetOfPin(r2.doc, { componentId: 'oled-1', pinId: 'GND' }),
    );
    // All added wires have smart colors assigned.
    const wires = Object.values(r2.doc.wires);
    expect(wires.some((w) => w.color === '#1A1A1A')).toBe(true);
    expect(wires.some((w) => w.color === '#E02424')).toBe(true);
  });
});
