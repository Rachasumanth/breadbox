/**
 * Parse an Intel HEX file into a flat 32 KiB flash image (ATmega328P).
 */
export function parseIntelHex(hex: string, sizeBytes = 32768): Uint8Array {
  const out = new Uint8Array(sizeBytes);
  let extendedAddress = 0;
  for (const rawLine of hex.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith(':')) continue;
    const bytes = new Uint8Array((line.length - 1) / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(line.slice(1 + i * 2, 3 + i * 2), 16);
    }
    if (bytes.length < 5) continue;
    const byteCount = bytes[0];
    const address = (bytes[1] << 8) | bytes[2];
    const type = bytes[3];
    const data = bytes.subarray(4, 4 + byteCount);
    switch (type) {
      case 0x00: {
        const base = extendedAddress + address;
        for (let i = 0; i < data.length; i++) {
          if (base + i < out.length) out[base + i] = data[i];
        }
        break;
      }
      case 0x01:
        return out;
      case 0x02: {
        extendedAddress = ((data[0] << 8) | data[1]) << 4;
        break;
      }
      case 0x04: {
        extendedAddress = ((data[0] << 8) | data[1]) << 16;
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** Convert a 32 KiB byte image into the 16-bit word view avr8js expects. */
export function hexToProgram(hex: string): Uint16Array {
  const bytes = parseIntelHex(hex);
  const words = new Uint16Array(bytes.length / 2);
  for (let i = 0; i < words.length; i++) {
    words[i] = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
  }
  return words;
}
