import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { verifyProject } from '@breadbox/verifiers';
import { clearCompileCache, compileFirmware } from './compile.js';
import { buildEsp32QemuArgs, buildSafeQemuEnv, detectQemu, Esp32QemuRuntime, mergeEsp32FlashImage } from './qemu.js';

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

describe('compiler workspace containment and cache bounds', () => {
  it('rejects Python source paths that resolve outside the temporary workspace', async () => {
    const res = await compileFirmware({
      board: 'esp32-devkit-v1',
      boardInstanceId: 'esp32',
      language: 'python',
      entry: 'firmware/esp32/main.py',
      files: {
        'firmware/esp32/main.py': 'print("safe")\n',
        'firmware/esp32/../../outside.py': 'print("must not be written")\n',
      },
    });
    expect(res.success).toBe(false);
    expect(res.diagnostics.some((d) => d.code === 'FW_INVALID_PATH')).toBe(true);
  });

  it('rejects VFS library paths that resolve outside their temporary library directory', async () => {
    const res = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'src/main.cpp',
      vfs: true,
      files: {
        'src/main.cpp': 'void setup() {}\nvoid loop() {}\n',
        'lib/Unsafe/../../../../outside.h': '#define OUTSIDE 1\n',
      },
    });
    expect(res.success).toBe(false);
    expect(res.diagnostics.map((d) => d.code)).toEqual(['FW_INVALID_PATH']);
  });

  it('rejects prototype keys as board IDs', async () => {
    for (const board of ['toString', 'constructor', '__proto__']) {
      const res = await compileFirmware({ board, entry: 'sketch.ino', files: { 'sketch.ino': 'void setup() {}\nvoid loop() {}\n' } });
      expect(res.success).toBe(false);
      expect(res.diagnostics.map((d) => d.code)).toEqual(['FW_UNSUPPORTED_BOARD']);
    }
  });

  it('rejects VFS src/include traversal and invalid library folder names', async () => {
    const srcTraversal = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'src/main.cpp',
      vfs: true,
      files: {
        'src/main.cpp': 'void setup() {}\nvoid loop() {}\n',
        'src/../../outside.h': '#define BAD 1\n',
      },
    });
    expect(srcTraversal.success).toBe(false);
    expect(srcTraversal.diagnostics.map((d) => d.code)).toEqual(['FW_INVALID_PATH']);

    const badLib = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'src/main.cpp',
      vfs: true,
      files: {
        'src/main.cpp': 'void setup() {}\nvoid loop() {}\n',
        'lib/-flag/evil.h': '#define BAD 1\n',
      },
    });
    expect(badLib.success).toBe(false);
    expect(badLib.diagnostics.map((d) => d.code)).toEqual(['FW_INVALID_PATH']);
  });

  it('rejects non-VFS traversal paths and unsafe library names', async () => {
    const nonVfs = await compileFirmware({
      board: 'arduino-uno-r3',
      entry: 'sketch.ino',
      files: {
        'sketch.ino': 'void setup() {}\nvoid loop() {}\n',
        '..': 'invalid',
      },
    });
    expect(nonVfs.success).toBe(false);
    expect(nonVfs.diagnostics.map((d) => d.code)).toEqual(['FW_INVALID_PATH']);

    const dir = mkdtempSync(join(tmpdir(), 'breadbox-fake-cli-lib-'));
    const cli = join(dir, 'arduino-cli');
    const previousCli = process.env.BREADBOX_ARDUINO_CLI;
    writeFileSync(cli, '#!/usr/bin/env bash\nexit 1\n', 'utf8');
    chmodSync(cli, 0o755);
    process.env.BREADBOX_ARDUINO_CLI = cli;
    try {
      const badLib = await compileFirmware(
        {
          board: 'arduino-uno-r3',
          entry: 'sketch.ino',
          files: { 'sketch.ino': 'void setup() {}\nvoid loop() {}\n' },
          libraries: ['BadLib"; rm -rf / #'],
        },
        { useCache: false },
      );
      expect(badLib.diagnostics.some((d) => d.code === 'FW_INVALID_LIBRARY')).toBe(true);
    } finally {
      if (previousCli === undefined) delete process.env.BREADBOX_ARDUINO_CLI;
      else process.env.BREADBOX_ARDUINO_CLI = previousCli;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('bounds the compile cache and promotes cache hits in LRU order', async () => {
    clearCompileCache();
    const dir = mkdtempSync(join(tmpdir(), 'breadbox-fake-cli-'));
    const cli = join(dir, 'arduino-cli');
    const previousCli = process.env.BREADBOX_ARDUINO_CLI;
    writeFileSync(
      cli,
      `#!/usr/bin/env bash
set -eu
out=
last=
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--output-dir" ]]; then
    out="$2"
    shift 2
  else
    last="$1"
    shift
  fi
done
name=$(basename "$last")
printf ':00000001FF\\n' > "$out/$name.ino.hex"
echo 'Sketch uses 100 bytes (0%) of program storage space. Maximum is 32256 bytes.'
echo 'Global variables use 10 bytes (0%) of dynamic memory. Maximum is 2048 bytes.'
`,
      'utf8',
    );
    chmodSync(cli, 0o755);
    process.env.BREADBOX_ARDUINO_CLI = cli;
    const build = (marker: string) =>
      compileFirmware({
        board: 'arduino-uno-r3',
        entry: 'sketch.ino',
        files: { 'sketch.ino': `// ${marker}\nvoid setup() {}\nvoid loop() {}\n` },
      });
    try {
      expect((await build('a')).cached).toBe(false);
      expect((await build('b')).cached).toBe(false);
      expect((await build('a')).cached).toBe(true);
      for (let i = 0; i < 30; i++) expect((await build(`filler-${i}`)).cached).toBe(false);
      // The 33rd distinct result evicts b, not the recently used a.
      expect((await build('c')).cached).toBe(false);
      expect((await build('a')).cached).toBe(true);
      expect((await build('b')).cached).toBe(false);
      expect((await build('c')).cached).toBe(true);
    } finally {
      clearCompileCache();
      if (previousCli === undefined) delete process.env.BREADBOX_ARDUINO_CLI;
      else process.env.BREADBOX_ARDUINO_CLI = previousCli;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('ESP32 QEMU network isolation and safe env/args', () => {
  it('disables guest networking by default and requires explicit boolean opt-in', () => {
    const isolated = buildEsp32QemuArgs({ firmwareBin: '/tmp/esp32.bin' });
    const nic = isolated.indexOf('-nic');
    expect(isolated[nic + 1]).toBe('none');
    expect(isolated).not.toContain('user,model=open_eth');
    expect(isolated[isolated.indexOf('-serial') + 1]).toBe('mon:stdio');

    // Non-boolean truthy value must not enable networking.
    const truthyString = buildEsp32QemuArgs({ firmwareBin: '/tmp/esp32.bin', allowNetwork: 'false' as unknown as boolean });
    expect(truthyString[truthyString.indexOf('-nic') + 1]).toBe('none');

    const networked = buildEsp32QemuArgs({ firmwareBin: '/tmp/esp32.bin', allowNetwork: true });
    expect(networked[networked.indexOf('-nic') + 1]).toBe('user,model=open_eth');
  });

  it('escapes commas and rejects control/null characters in firmwareBin', () => {
    const escaped = buildEsp32QemuArgs({ firmwareBin: '/tmp/a,b/esp32.bin' });
    expect(escaped[escaped.indexOf('-drive') + 1]).toBe('file=/tmp/a,,b/esp32.bin,if=mtd,format=raw');
    expect(() => buildEsp32QemuArgs({ firmwareBin: '/tmp/bad\npath.bin' })).toThrow(/Invalid QEMU firmwareBin/);
    expect(() => buildEsp32QemuArgs({ firmwareBin: '/tmp/bad\0path.bin' })).toThrow(/Invalid QEMU firmwareBin/);
  });

  it('strips secrets from the QEMU subprocess environment', () => {
    const env = buildSafeQemuEnv({
      PATH: '/usr/bin',
      HOME: '/home/test',
      TMPDIR: '/tmp',
      FIREWORKS_API_KEY: 'secret-fw',
      ARENA_API_KEY: 'secret-arena',
      SESSION_SECRET: 'secret-session',
    });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/test', TMPDIR: '/tmp' });
    expect(env.FIREWORKS_API_KEY).toBeUndefined();
    expect(env.ARENA_API_KEY).toBeUndefined();
    expect(env.SESSION_SECRET).toBeUndefined();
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
      const booted = await rt.waitForBoot(15_000);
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
