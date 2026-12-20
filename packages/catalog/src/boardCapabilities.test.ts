import { describe, expect, it } from 'vitest';
import {
  catalog,
  findCompatibleBoards,
  getBoardCapabilities,
  getSimulationSupportMatrix,
  listBoardCapabilities,
  type SimulationRuntime,
} from './index.js';

const EXPECTED_RUNTIME_BY_BOARD: Record<string, SimulationRuntime> = {
  'arduino-uno-r3': 'avr8js',
  'arduino-nano-v3': 'avr8js',
  'arduino-mega-2560': 'compile-only',
  'arduino-uno-r4-wifi': 'static-only',
  'esp32-devkit-v1': 'esp32-qemu',
  'esp32-s3-devkitc-1': 'compile-only',
  'esp32-cam': 'static-only',
  'esp8266-nodemcu-v3': 'compile-only',
  'raspberry-pi-pico': 'rp2040js',
  'raspberry-pi-4-model-b': 'static-only',
  'raspberry-pi-5': 'static-only',
  'stm32-blue-pill': 'static-only',
  'stm32-black-pill': 'static-only',
  'stm32-nucleo-f103rb': 'static-only',
  'arduino-pro-mini': 'static-only',
  'arduino-leonardo': 'static-only',
  'arduino-nano-33-iot': 'static-only',
  'microbit-v2': 'static-only',
  'teensy-4-1': 'static-only',
  'wemos-d1-mini': 'static-only',
  'esp32-c3-supermini': 'static-only',
  'esp32-c6-supermini': 'static-only',
  'seeed-xiao-rp2040': 'static-only',
  'raspberry-pi-pico-w': 'static-only',
  'raspberry-pi-pico-2': 'static-only',
  'raspberry-pi-zero-2-w': 'static-only',
  'jetson-nano-devkit': 'static-only',
  'adafruit-feather-esp32': 'static-only',
  'm5stack-core2': 'static-only',
  'digispark-attiny85': 'static-only',
};

describe('board capability profiles', () => {
  it('covers every board in the catalog with no orphans', () => {
    const catalogBoardIds = catalog.boards().map((b) => b.id).sort();
    const profileBoardIds = listBoardCapabilities().map((p) => p.boardId).sort();
    expect(profileBoardIds).toEqual(catalogBoardIds);
    expect(profileBoardIds).toEqual(Object.keys(EXPECTED_RUNTIME_BY_BOARD).sort());

    for (const id of catalogBoardIds) {
      expect(getBoardCapabilities(id)?.boardId).toBe(id);
    }
    expect(getBoardCapabilities('led-5mm')).toBeUndefined();
    expect(getBoardCapabilities('does-not-exist')).toBeUndefined();
  });

  it('enforces finite bounds, unique pin lists, and catalog parity for every MCU', () => {
    for (const board of catalog.boards()) {
      const rules = board.electrical.boardRules!;
      const profile = getBoardCapabilities(board.id);
      expect(profile, `missing profile for ${board.id}`).toBeDefined();
      const p = profile!;

      expect(p.mcu).toBe(rules.mcu);
      expect(p.logicVoltageV).toBe(rules.logicVoltage);
      expect(Number.isFinite(p.logicVoltageV) && p.logicVoltageV > 0).toBe(true);

      expect(Number.isFinite(p.maxPinCurrentMa) && p.maxPinCurrentMa > 0).toBe(true);
      expect(Number.isFinite(p.absoluteMaxPinCurrentMa) && p.absoluteMaxPinCurrentMa >= p.maxPinCurrentMa).toBe(true);
      expect(Number.isFinite(p.totalGpioCurrentMa) && p.totalGpioCurrentMa >= p.maxPinCurrentMa).toBe(true);

      expect(Number.isInteger(p.adcBits) && p.adcBits >= 0 && p.adcBits <= 24).toBe(true);
      if (p.adcPins.length === 0) {
        expect(p.adcBits).toBe(0);
      } else {
        expect(p.adcBits).toBeGreaterThan(0);
      }

      expect(Number.isFinite(p.flashBytes) && p.flashBytes >= 0).toBe(true);
      expect(Number.isFinite(p.ramBytes) && p.ramBytes > 0).toBe(true);

      for (const list of [p.pwmPins, p.adcPins, p.dacPins, p.inputOnlyPins, p.strappingPins, p.adc2Pins, p.flashPins]) {
        expect(new Set(list).size).toBe(list.length);
      }

      expect(p.i2c.length).toBeGreaterThan(0);
      expect(p.spi.length).toBeGreaterThan(0);
      expect(p.uart.length).toBeGreaterThan(0);
      expect(p.frameworks.length).toBeGreaterThan(0);
      expect(p.simulationNotes.trim().length).toBeGreaterThan(10);
      expect(p.caveats.length).toBeGreaterThan(0);
      expect(new Set(p.caveats.map((c) => c.id)).size).toBe(p.caveats.length);
    }
  });

  it('reports accurate simulation runtime honesty across all boards', () => {
    const matrix = getSimulationSupportMatrix();
    expect(matrix.length).toBe(catalog.boards().length);

    for (const row of matrix) {
      expect(row.simulationRuntime).toBe(EXPECTED_RUNTIME_BY_BOARD[row.boardId]);
      const profile = getBoardCapabilities(row.boardId)!;

      if (row.simulationRuntime === 'static-only') {
        expect(row.compiles).toBe(false);
        expect(row.emulates).toBe(false);
        expect(row.compileTarget).toBeUndefined();
        expect(profile.compileTarget).toBeUndefined();
      } else if (row.simulationRuntime === 'compile-only') {
        expect(row.compiles).toBe(true);
        expect(row.emulates).toBe(false);
        expect(row.compileTarget).toBeTruthy();
      } else {
        expect(row.compiles).toBe(true);
        expect(row.emulates).toBe(true);
        expect(row.compileTarget).toBeTruthy();
      }
    }
  });

  it('captures key hardware caveats accurately', () => {
    const esp32 = getBoardCapabilities('esp32-devkit-v1')!;
    expect(esp32.inputOnlyPins).toEqual(['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39']);
    expect(esp32.adc2Pins.length).toBeGreaterThan(0);
    expect(esp32.strappingPins).toContain('GPIO12');
    expect(esp32.flashPins).toEqual(['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11']);
    expect(esp32.caveats.some((c) => c.category === 'adc-conflict' && /Wi-Fi/i.test(c.message))).toBe(true);
    expect(esp32.caveats.some((c) => c.category === 'pin-direction' && c.pins?.includes('GPIO34'))).toBe(true);
    expect(esp32.caveats.some((c) => c.category === 'strapping' && c.pins?.includes('GPIO12'))).toBe(true);

    const nano = getBoardCapabilities('arduino-nano-v3')!;
    expect(nano.inputOnlyPins).toEqual(['A6', 'A7']);

    const esp8266 = getBoardCapabilities('esp8266-nodemcu-v3')!;
    expect(esp8266.strappingPins).toEqual(['GPIO0', 'GPIO2', 'GPIO15']);
    expect(esp8266.adcPins).toEqual(['A0']);

    const rpi5 = getBoardCapabilities('raspberry-pi-5')!;
    expect(rpi5.adcPins).toEqual([]);
    expect(rpi5.adcBits).toBe(0);
    expect(rpi5.flashBytes).toBe(0);

    const r4 = getBoardCapabilities('arduino-uno-r4-wifi')!;
    expect(r4.maxPinCurrentMa).toBe(8);
    expect(r4.dacPins).toContain('A0');
    expect(r4.can).toBe(true);
  });

  it('filters boards cleanly via findCompatibleBoards and returns defensive list copies', () => {
    const list = listBoardCapabilities();
    const originalLen = list.length;
    list.pop();
    expect(listBoardCapabilities().length).toBe(originalLen);

    expect(findCompatibleBoards().length).toBe(originalLen);

    expect(findCompatibleBoards({ requireEmulation: true }).map((b) => b.boardId).sort()).toEqual([
      'arduino-nano-v3',
      'arduino-uno-r3',
      'esp32-devkit-v1',
      'raspberry-pi-pico',
    ]);

    expect(
      findCompatibleBoards({ logicVoltageV: 3.3, wifi: true, minAdcPins: 1, framework: 'esp-idf' }).map((b) => b.boardId).sort(),
    ).toEqual(['esp32-cam', 'esp32-devkit-v1', 'esp32-s3-devkitc-1']);

    expect(findCompatibleBoards({ minDacPins: 2 }).map((b) => b.boardId)).toEqual(['esp32-devkit-v1']);
    expect(findCompatibleBoards({ minUartBuses: 4 }).map((b) => b.boardId)).toEqual(['arduino-mega-2560']);
    expect(findCompatibleBoards({ framework: 'circuitpython', requireEmulation: true }).map((b) => b.boardId)).toEqual([
      'raspberry-pi-pico',
    ]);
    expect(findCompatibleBoards({ logicVoltageV: 5, wifi: true, can: true }).map((b) => b.boardId)).toEqual([
      'arduino-uno-r4-wifi',
    ]);
    expect(findCompatibleBoards({ logicVoltageV: 1.8 })).toEqual([]);
  });
});
