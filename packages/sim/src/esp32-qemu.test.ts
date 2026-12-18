import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from './compile.js';
import { detectQemu, Esp32QemuRuntime, mergeEsp32FlashImage } from './qemu.js';

const qemu = detectQemu();

describe('ESP32 QEMU flash image merge', () => {
  it('places bootloader, partitions, boot_app0 and app at the ESP32 flash offsets', () => {
    const flash = mergeEsp32FlashImage({
      bootloader: Uint8Array.from([0xaa, 0xbb]),
      partitions: Uint8Array.from([0xcc]),
      bootApp0: Uint8Array.from([0xdd]),
      app: Uint8Array.from([0xee, 0xff]),
      flashSizeBytes: 0x20000,
    });
    expect(flash.length).toBe(0x20000);
    expect(flash[0x1000]).toBe(0xaa);
    expect(flash[0x1001]).toBe(0xbb);
    expect(flash[0x8000]).toBe(0xcc);
    expect(flash[0xe000]).toBe(0xdd);
    expect(flash[0x10000]).toBe(0xee);
    expect(flash[0x10001]).toBe(0xff);
    expect(flash[0]).toBe(0xff);
  });

  it('rejects images that do not fit in flash', () => {
    expect(() =>
      mergeEsp32FlashImage({ bootloader: new Uint8Array(10), partitions: new Uint8Array(10), app: new Uint8Array(0x20000), flashSizeBytes: 0x20000 }),
    ).toThrow(/does not fit/);
  });
});

describe.skipIf(!qemu.available)('ESP32 QEMU runtime (qemu-system-xtensa, esp32 machine)', () => {
  const doc = getTemplate('esp32-blink-button')!;

  it('ESP32 blink-button template passes ERC + power with zero diagnostics', () => {
    const r = verifyProject(doc, catalog);
    expect(r.diagnostics.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  });

  it('compiles the no-Wi-Fi ESP32 sketch and boots it under QEMU, streaming UART0 output', async () => {
    const compiled = await compileFirmware({
      board: doc.firmware.board,
      files: doc.firmware.files,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
    });
    expect(compiled.success, compiled.diagnostics.map((d) => d.message).join('\n')).toBe(true);
    expect(compiled.artifactFormat).toBe('bin');
    expect(compiled.esp32BootloaderBase64).toBeTruthy();
    expect(compiled.esp32PartitionsBase64).toBeTruthy();

    const flashImage = mergeEsp32FlashImage({
      bootloader: new Uint8Array(Buffer.from(compiled.esp32BootloaderBase64!, 'base64')),
      partitions: new Uint8Array(Buffer.from(compiled.esp32PartitionsBase64!, 'base64')),
      ...(compiled.esp32BootApp0Base64 ? { bootApp0: new Uint8Array(Buffer.from(compiled.esp32BootApp0Base64, 'base64')) } : {}),
      app: new Uint8Array(Buffer.from(compiled.binBase64!, 'base64')),
    });

    const rt = new Esp32QemuRuntime({ flashImage, qemuBin: qemu.binary });
    try {
      rt.start();
      const booted = await rt.waitForSerial(/ESP32 ready/, 15_000);
      expect(booted, `serial so far: ${rt.readSerial().slice(-500)}`).toBe(true);
      await rt.runFor(1700);
      const serial = rt.readSerial();
      expect(serial).toContain('ESP32 ready');
      // QEMU does not emulate the external pull-up on GPIO16, so the firmware may take the
      // "pressed" branch instead of "tick" — either proves the compiled loop is executing.
      expect((serial.match(/tick|pressed/g) ?? []).length).toBeGreaterThanOrEqual(2);
      expect(serial).not.toContain('Guru Meditation Error');
    } finally {
      rt.close();
    }
  }, 90_000);
});
