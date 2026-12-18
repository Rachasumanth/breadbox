import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from './compile.js';
import { Rp2040Simulator } from './rp2040-runtime.js';

describe('RP2040 in-browser emulation (rp2040js + arduino-pico)', () => {
  const doc = getTemplate('pico-blink-button')!;

  it('catalog has the Raspberry Pi Pico with RP2040 board rules', () => {
    const part = catalog.get('raspberry-pi-pico');
    expect(part).toBeTruthy();
    const rules = part!.electrical.boardRules!;
    expect(rules.mcu).toBe('RP2040');
    expect(rules.logicVoltage).toBe(3.3);
    expect(rules.i2c).toEqual({ sda: 'GP4', scl: 'GP5' });
    expect(rules.uart).toEqual({ tx: 'GP0', rx: 'GP1' });
    expect(rules.analogPins).toEqual(['GP26', 'GP27', 'GP28']);
  });

  it('Pico template passes ERC + power checks with zero diagnostics', () => {
    const r = verifyProject(doc, catalog);
    expect(r.diagnostics.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    const idle = r.power!.results.find((x) => x.scenario === 'idle')!;
    expect(idle.rail5V!.railId).toBe('3V3');
    expect(idle.rail5V!.currentMa).toBeLessThan(50);
  });

  it('compiles the Pico sketch with arduino-pico and produces a flash .bin image', async () => {
    const res = await compileFirmware({
      board: doc.firmware.board,
      files: doc.firmware.files,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
    expect(res.artifactFormat).toBe('bin');
    expect(res.binBase64).toBeTruthy();
    expect(Buffer.from(res.binBase64!, 'base64').length).toBeGreaterThan(20_000);
    expect(res.hexBase64).toBeUndefined();
  }, 60_000);

  it('boots the compiled firmware on rp2040js: LED blinks, button press prints and turns on buzzer', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const compiled = await compileFirmware({ board: doc.firmware.board, files: doc.firmware.files, entry: doc.firmware.entry });
      expect(compiled.success).toBe(true);
      const bin = new Uint8Array(Buffer.from(compiled.binBase64!, 'base64'));
      const sim = new Rp2040Simulator(doc, catalog, bin);

      // Blink loop: HIGH 250 ms → LOW 250 ms (with ~100 ms USB startup offset)
      sim.runMs(150);
      expect(sim.state().leds.led).toBeGreaterThan(0.9);
      sim.runMs(200);
      expect(sim.state().leds.led).toBeLessThan(0.1);
      expect(sim.state().buzzers.buzzer.on).toBe(false);

      // Press the active-low button on GP14: firmware prints over USB CDC, LED + buzzer turn on
      expect(sim.pressButton('button', true)).toBe(true);
      sim.runMs(350);
      const pressed = sim.state();
      expect(pressed.serial).toContain('pressed');
      expect(pressed.leds.led).toBeGreaterThan(0.9);
      expect(pressed.buzzers.buzzer.on).toBe(true);

      // Release: buzzer turns off again
      sim.pressButton('button', false);
      sim.runMs(600);
      expect(sim.state().buzzers.buzzer.on).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  }, 60_000);

  it('supports digital input injection through the generic component-pin API', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const compiled = await compileFirmware({ board: doc.firmware.board, files: doc.firmware.files, entry: doc.firmware.entry });
      const sim = new Rp2040Simulator(doc, catalog, new Uint8Array(Buffer.from(compiled.binBase64!, 'base64')));
      sim.runMs(200);
      expect(sim.setDigitalInput('button', 'A', 0)).toBe(true); // active-low press
      sim.runMs(400);
      expect(sim.state().serial).toContain('pressed');
      expect(sim.state().buzzers.buzzer.on).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  }, 60_000);
});
