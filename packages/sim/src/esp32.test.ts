import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from './compile.js';
import { buildEsp32QemuArgs, detectQemu, Esp32QemuRuntime, Esp32QemuUnavailableError } from './qemu.js';

describe('ESP32 support (M2)', () => {
  const doc = getTemplate('esp32-weather-station')!;

  it('catalog contains the ESP32 DevKit V1 with board rules', () => {
    const part = catalog.get('esp32-devkit-v1');
    expect(part).toBeTruthy();
    const rules = part!.electrical.boardRules!;
    expect(rules.logicVoltage).toBe(3.3);
    expect(rules.brownoutV).toBe(2.43);
    expect(rules.strappingPins).toContain('GPIO12');
    expect(rules.inputOnlyPins).toContain('GPIO34');
    expect(rules.flashPins).toContain('GPIO6');
    expect(rules.adc2Pins).toContain('GPIO4');
  });

  it('ESP32 weather station template passes ERC + power with zero diagnostics', () => {
    const r = verifyProject(doc, catalog);
    expect(r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    const burst = r.power!.results.find((x) => x.scenario === 'wifi_burst')!;
    expect(burst.rail5V!.railId).toBe('3V3');
    expect(burst.rail5V!.currentMa).toBe(422); // 400 mA Wi-Fi burst + DHT22 + OLED
    expect(burst.rail5V!.voltageV).toBeGreaterThan(3.0);
  });

  it('compiles the ESP32 sketch with the esp32 Arduino core and produces a .bin image', async () => {
    const res = await compileFirmware({
      board: doc.firmware.board,
      files: doc.firmware.files,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
    });
    expect(res.success, res.diagnostics.map((d) => d.message).join('\n')).toBe(true);
    expect(res.artifactFormat).toBe('bin');
    expect(res.binBase64).toBeTruthy();
    expect(Buffer.from(res.binBase64!, 'base64').length).toBeGreaterThan(100_000);
    expect(res.hexBase64).toBeUndefined();
  }, 60_000);

  it('builds QEMU arguments and reports QEMU unavailability cleanly when not installed', () => {
    const args = buildEsp32QemuArgs({ firmwareBin: '/tmp/esp32.bin' });
    expect(args).toContain('-machine');
    expect(args).toContain('esp32');
    expect(args.join(' ')).toContain('/tmp/esp32.bin');
    const status = detectQemu('definitely-not-a-real-qemu-binary');
    expect(status.available).toBe(false);
    // A missing QEMU binary produces a typed, actionable error
    expect(() => new Esp32QemuRuntime({ firmwareBin: '/tmp/x.bin', qemuBin: 'definitely-not-a-real-qemu-binary' })).toThrow(Esp32QemuUnavailableError);
    // With a real QEMU binary installed the runtime can be constructed (the full boot test lives in esp32-qemu.test.ts)
    if (detectQemu().available) {
      expect(() => new Esp32QemuRuntime({ firmwareBin: '/tmp/x.bin' })).not.toThrow();
    }
  });
});
