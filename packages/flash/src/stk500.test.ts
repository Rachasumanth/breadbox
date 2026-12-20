import { describe, expect, it, vi } from 'vitest';
import { flashAvrHex, getSync, hexToPages, MockOptibootTransport, parseIntelHexToMap, readSignature } from './index.js';

function makeHex(data: Uint8Array, baseAddress = 0): string {
  const lines: string[] = [];
  for (let offset = 0; offset < data.length; offset += 16) {
    const chunk = data.slice(offset, offset + 16);
    const addr = baseAddress + offset;
    const bytes = [chunk.length, (addr >> 8) & 0xff, addr & 0xff, 0x00, ...Array.from(chunk)];
    const checksum = (-bytes.reduce((a, b) => a + b, 0)) & 0xff;
    lines.push(':' + [...bytes, checksum].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(''));
  }
  lines.push(':00000001FF');
  return lines.join('\n');
}

describe('Intel HEX parsing', () => {
  it('parses data records and builds aligned 128-byte pages', () => {
    const data = Uint8Array.from({ length: 300 }, (_, i) => (i * 7 + 3) & 0xff);
    const hex = makeHex(data);
    const map = parseIntelHexToMap(hex);
    expect(map.size).toBe(300);
    expect(map.get(0)).toBe(3);
    const pages = hexToPages(hex, 128);
    expect(pages.length).toBe(3);
    expect(pages[0].address).toBe(0);
    expect(pages[2].data[300 - 256 - 1]).toBe(data[300 - 256 - 1]);
    expect(pages[2].data[127]).toBe(0xff);
  });

  it('rejects a data record whose checksum does not match its bytes', () => {
    const hex = makeHex(Uint8Array.from([1, 2, 3, 4]));
    const lines = hex.split('\n');
    const checksum = Number.parseInt(lines[0].slice(-2), 16);
    lines[0] = lines[0].slice(0, -2) + (checksum ^ 0xff).toString(16).padStart(2, '0').toUpperCase();
    expect(() => parseIntelHexToMap(lines.join('\n'))).toThrow(/checksum mismatch/i);
  });

  it('rejects a truncated record instead of flashing undefined bytes', () => {
    const hex = makeHex(Uint8Array.from([1, 2, 3, 4]));
    const lines = hex.split('\n');
    lines[0] = lines[0].slice(0, -4) + lines[0].slice(-2);
    expect(() => parseIntelHexToMap(lines.join('\n'))).toThrow(/byte count mismatch/i);
  });
});

describe('STK500/optiboot flashing protocol', () => {
  it('syncs, reads the ATmega328P signature and flashes all pages into the mock bootloader', async () => {
    const transport = new MockOptibootTransport();
    await getSync(transport);
    expect(await readSignature(transport)).toBe('1e 95 0f');

    const data = Uint8Array.from({ length: 700 }, (_, i) => (i * 13 + 11) & 0xff);
    const hex = makeHex(data);
    const progress: number[] = [];
    const result = await flashAvrHex(transport, hex, { onProgress: (p) => progress.push(p.pagesWritten), readSignature: true });
    expect(result.pagesWritten).toBe(6);
    expect(result.bytesWritten).toBe(6 * 128);
    expect(result.signature).toBe('1e 95 0f');
    expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
    for (let i = 0; i < data.length; i++) {
      expect(transport.memory[i]).toBe(data[i]);
    }
    // Padding bytes after the image stay 0xFF
    expect(transport.memory[data.length]).toBe(0xff);
  });

  it('handles a non-zero base address (word address conversion)', async () => {
    const transport = new MockOptibootTransport();
    const data = Uint8Array.from({ length: 64 }, (_, i) => i);
    const hex = makeHex(data, 0x100);
    await flashAvrHex(transport, hex);
    expect(transport.memory[0x100]).toBe(0);
    expect(transport.memory[0x100 + 63]).toBe(63);
    expect(transport.memory[0]).toBe(0xff);
  });

  it('validates the HEX image before opening a bootloader session', async () => {
    const transport = new MockOptibootTransport();
    const write = vi.spyOn(transport, 'write');
    const lines = makeHex(Uint8Array.from([10, 20, 30])).split('\n');
    const checksum = Number.parseInt(lines[0].slice(-2), 16);
    lines[0] = lines[0].slice(0, -2) + (checksum ^ 0x01).toString(16).padStart(2, '0');

    await expect(flashAvrHex(transport, lines.join('\n'))).rejects.toThrow(/checksum mismatch/i);
    expect(write).not.toHaveBeenCalled();
  });
});
