/**
 * AVR flashing over an abstract serial transport (STK500/optiboot subset used by Arduino Uno/Nano).
 * The transport is implemented for WebSerial in the browser and mocked in tests.
 */

export interface SerialTransport {
  write(data: Uint8Array): Promise<void>;
  readExactly(n: number, timeoutMs?: number): Promise<Uint8Array>;
}

export interface FlashProgress {
  pagesWritten: number;
  pagesTotal: number;
  bytesWritten: number;
}

export interface FlashOptions {
  pageSize?: number;
  timeoutMs?: number;
  onProgress?: (p: FlashProgress) => void;
  /** Read back the device signature (ATmega328P = 1e 95 0f). */
  readSignature?: boolean;
}

const STK_OK = 0x10;
const STK_INSYNC = 0x14;
const CRC_EOP = 0x20;

function bytes(...parts: Array<number | number[] | Uint8Array>): Uint8Array {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === 'number') out.push(p & 0xff);
    else out.push(...Array.from(p, (b) => b & 0xff));
  }
  return Uint8Array.from(out);
}

/** Parse Intel HEX into a byte-addressed image, rejecting malformed records and bad checksums. */
export function parseIntelHexToMap(hexText: string): Map<number, number> {
  const mem = new Map<number, number>();
  let ext = 0;
  const lines = hexText.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex].trim();
    if (!line || !line.startsWith(':')) continue;
    const lineNumber = lineIndex + 1;
    if (line.length < 11 || line.length % 2 === 0 || !/^:[0-9a-f]+$/i.test(line)) {
      throw new Error(`Invalid Intel HEX record on line ${lineNumber}`);
    }
    const bytesArr: number[] = [];
    for (let i = 1; i + 1 < line.length; i += 2) bytesArr.push(Number.parseInt(line.slice(i, i + 2), 16));
    const count = bytesArr[0];
    if (bytesArr.length !== count + 5) {
      throw new Error(`Intel HEX byte count mismatch on line ${lineNumber}`);
    }
    if ((bytesArr.reduce((sum, b) => sum + b, 0) & 0xff) !== 0) {
      throw new Error(`Intel HEX checksum mismatch on line ${lineNumber}`);
    }
    const addr = (bytesArr[1] << 8) | bytesArr[2];
    const type = bytesArr[3];
    if (type === 0x00) {
      for (let i = 0; i < count; i++) mem.set(ext + addr + i, bytesArr[4 + i]);
    } else if (type === 0x01) {
      if (count !== 0) throw new Error(`Invalid Intel HEX EOF record on line ${lineNumber}`);
      break;
    } else if (type === 0x02 || type === 0x04) {
      if (count !== 2) throw new Error(`Invalid Intel HEX extended-address record on line ${lineNumber}`);
      const segment = (bytesArr[4] << 8) | bytesArr[5];
      ext = type === 0x02 ? segment << 4 : segment << 16;
    }
  }
  return mem;
}

/** Build flash pages (aligned to pageSize, padded with 0xFF) from a HEX image. */
export function hexToPages(hexText: string, pageSize = 128): Array<{ address: number; data: Uint8Array }> {
  const mem = parseIntelHexToMap(hexText);
  if (mem.size === 0) throw new Error('HEX file contains no data records');
  let min = Infinity;
  let max = -Infinity;
  for (const addr of mem.keys()) {
    if (addr < min) min = addr;
    if (addr > max) max = addr;
  }
  const start = Math.floor(min / pageSize) * pageSize;
  const end = Math.ceil((max + 1) / pageSize) * pageSize;
  const pages: Array<{ address: number; data: Uint8Array }> = [];
  for (let addr = start; addr < end; addr += pageSize) {
    const data = new Uint8Array(pageSize).fill(0xff);
    for (let i = 0; i < pageSize; i++) {
      const b = mem.get(addr + i);
      if (b !== undefined) data[i] = b;
    }
    pages.push({ address: addr, data });
  }
  return pages;
}

async function expectSyncOk(transport: SerialTransport, timeoutMs: number): Promise<void> {
  const resp = await transport.readExactly(2, timeoutMs);
  if (resp[0] !== STK_INSYNC || resp[1] !== STK_OK) {
    throw new Error(`Unexpected programmer response: ${Array.from(resp, (b) => b.toString(16).padStart(2, '0')).join(' ')}`);
  }
}

export async function getSync(transport: SerialTransport, timeoutMs = 2000): Promise<void> {
  await transport.write(bytes(0x30, CRC_EOP));
  await expectSyncOk(transport, timeoutMs);
}

export async function readSignature(transport: SerialTransport, timeoutMs = 2000): Promise<string> {
  await transport.write(bytes(0x75, CRC_EOP));
  const resp = await transport.readExactly(5, timeoutMs);
  if (resp[0] !== STK_INSYNC || resp[4] !== STK_OK) throw new Error('Bad READ_SIGN response');
  return Array.from(resp.slice(1, 4), (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export async function flashAvrHex(
  transport: SerialTransport,
  hexText: string,
  opts: FlashOptions = {},
): Promise<FlashProgress & { signature?: string }> {
  const pageSize = opts.pageSize ?? 128;
  const timeoutMs = opts.timeoutMs ?? 3000;
  const pages = hexToPages(hexText, pageSize);

  await getSync(transport, timeoutMs);
  let signature: string | undefined;
  if (opts.readSignature) {
    signature = await readSignature(transport, timeoutMs);
  }
  // Enter programming mode (optiboot accepts 0x50 + EOP)
  await transport.write(bytes(0x50, CRC_EOP));
  await expectSyncOk(transport, timeoutMs);

  let bytesWritten = 0;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    // LOAD_ADDRESS uses a 16-bit word address (little-endian)
    const wordAddr = page.address >> 1;
    await transport.write(bytes(0x55, wordAddr & 0xff, (wordAddr >> 8) & 0xff, CRC_EOP));
    await expectSyncOk(transport, timeoutMs);

    // PROG_PAGE: 0x64, length hi, length lo, 'F', data..., EOP
    const frame = new Uint8Array(5 + page.data.length + 1);
    frame[0] = 0x64;
    frame[1] = (page.data.length >> 8) & 0xff;
    frame[2] = page.data.length & 0xff;
    frame[3] = 0x46; // 'F' flash
    frame.set(page.data, 4);
    frame[frame.length - 1] = CRC_EOP;
    await transport.write(frame);
    await expectSyncOk(transport, timeoutMs);

    bytesWritten += page.data.length;
    opts.onProgress?.({ pagesWritten: i + 1, pagesTotal: pages.length, bytesWritten });
  }

  // Leave programming mode → bootloader resets into the sketch
  await transport.write(bytes(0x51, CRC_EOP));
  await expectSyncOk(transport, timeoutMs);

  return { pagesWritten: pages.length, pagesTotal: pages.length, bytesWritten, ...(signature ? { signature } : {}) };
}

/**
 * In-memory optiboot simulator implementing the same command framing as the real bootloader.
 * Used for protocol tests and for the web UI's "demo flash" mode.
 */
export class MockOptibootTransport implements SerialTransport {
  readonly memory = new Uint8Array(32768).fill(0xff);
  readonly signature = [0x1e, 0x95, 0x0f];
  private out: number[] = [];
  private in = 0;
  private address = 0; // word address
  private frame: number[] = [];

  async write(data: Uint8Array): Promise<void> {
    for (const b of data) {
      this.frame.push(b);
      if (this.frame[0] === 0x64) {
        // PROG_PAGE: need 4 header bytes + length + EOP
        if (this.frame.length >= 4) {
          const len = (this.frame[1] << 8) | this.frame[2];
          if (this.frame.length === 4 + len + 1) this.handleFrame(this.frame.splice(0));
        }
      } else if (b === CRC_EOP && this.frame.length > 1) {
        this.handleFrame(this.frame.splice(0));
      } else if (b === CRC_EOP) {
        this.frame = [];
      }
    }
  }

  async readExactly(n: number, timeoutMs = 1000): Promise<Uint8Array> {
    if (this.out.length < n) throw new Error(`MockOptiboot: timeout waiting for ${n} response bytes (have ${this.out.length})`);
    return Uint8Array.from(this.out.splice(0, n));
  }

  private handleFrame(frame: number[]): void {
    const cmd = frame[0];
    if (cmd === 0x64) {
      const len = (frame[1] << 8) | frame[2];
      const data = frame.slice(4, 4 + len);
      const byteAddr = this.address * 2;
      for (let i = 0; i < data.length; i++) {
        if (byteAddr + i < this.memory.length) this.memory[byteAddr + i] = data[i];
      }
      this.address = (byteAddr + data.length) >> 1;
      this.out.push(STK_INSYNC_SAFE(), STK_OK);
      return;
    }
    switch (cmd) {
      case 0x30: // GET_SYNC
      case 0x50: // ENTER_PROGMODE
      case 0x51: // LEAVE_PROGMODE
        this.out.push(STK_INSYNC, STK_OK);
        break;
      case 0x55: {
        // LOAD_ADDRESS
        this.address = frame[1] | (frame[2] << 8);
        this.out.push(STK_INSYNC, STK_OK);
        break;
      }
      case 0x75:
        this.out.push(STK_INSYNC, ...this.signature, STK_OK);
        break;
      default:
        this.out.push(STK_INSYNC, STK_OK);
    }
  }
}

function STK_INSYNC_SAFE(): number {
  return STK_INSYNC;
}
