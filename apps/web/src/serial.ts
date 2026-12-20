import { flashAvrHex, type FlashProgress, type SerialTransport } from '@breadbox/flash';

/** Minimal WebSerial transport for STK500 flashing (Chrome/Edge desktop). */
export class WebSerialTransport implements SerialTransport {
  private buffer = new Uint8Array(0);
  private closed = false;

  constructor(
    private port: any,
    private reader: ReadableStreamDefaultReader<Uint8Array>,
    private writer: WritableStreamDefaultWriter<Uint8Array>,
  ) {}

  static async open(baudRate = 115200): Promise<WebSerialTransport> {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (!nav?.serial) {
      throw new Error('WebSerial is not available in this browser. Use Chrome/Edge on desktop, or download the HEX file and flash with avrdude/Arduino IDE.');
    }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate });
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      if (!port.writable || !port.readable) {
        throw new Error('Opened serial port does not expose readable and writable streams.');
      }
      writer = port.writable.getWriter();
      reader = port.readable.getReader();
      return new WebSerialTransport(port, reader!, writer!);
    } catch (err) {
      try {
        writer?.releaseLock();
      } catch {
        /* ignore */
      }
      try {
        reader?.releaseLock();
      } catch {
        /* ignore */
      }
      try {
        await port.close();
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.closed) throw new Error('Serial transport is closed.');
    await this.writer.write(data);
  }

  async readExactly(n: number, timeoutMs = 3000): Promise<Uint8Array> {
    if (this.closed) throw new Error('Serial transport is closed.');
    const deadline = Date.now() + timeoutMs;
    while (this.buffer.length < n) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`Timed out waiting for ${n} bytes from the board (got ${this.buffer.length}).`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        this.reader.read().then((r) => ({ kind: 'read' as const, r })),
        new Promise<{ kind: 'timeout' }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: 'timeout' }), remaining);
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
      if (result.kind === 'timeout') {
        throw new Error(`Timed out waiting for ${n} bytes from the board (got ${this.buffer.length}).`);
      }
      if (result.r.done) {
        throw new Error(`Serial stream closed before ${n} bytes were received (got ${this.buffer.length}).`);
      }
      const chunk = result.r.value;
      if (!chunk || chunk.length === 0) continue;
      const next = new Uint8Array(this.buffer.length + chunk.length);
      next.set(this.buffer, 0);
      next.set(chunk, this.buffer.length);
      this.buffer = next;
    }
    const out = this.buffer.slice(0, n);
    this.buffer = this.buffer.slice(n);
    return out;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.buffer = new Uint8Array(0);
    try {
      this.writer.releaseLock();
    } catch {
      /* ignore */
    }
    try {
      await this.reader.cancel();
    } catch {
      /* ignore */
    } finally {
      try {
        this.reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
    try {
      await this.port.close();
    } catch {
      /* ignore */
    }
  }
}

export async function flashHexViaWebSerial(hexText: string, onProgress?: (p: FlashProgress) => void): Promise<FlashProgress & { signature?: string }> {
  const transport = await WebSerialTransport.open(115200);
  try {
    // Wait briefly for the bootloader after the port opens (Arduino auto-resets on DTR)
    await new Promise((r) => setTimeout(r, 350));
    return await flashAvrHex(transport, hexText, { pageSize: 128, onProgress, readSignature: true });
  } finally {
    await transport.close();
  }
}

export function downloadText(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBase64(filename: string, base64: string, mime = 'application/octet-stream'): void {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error(`Cannot download "${filename}": empty base64 payload.`);
  }
  let bin: string;
  try {
    bin = atob(cleaned);
  } catch {
    throw new Error(`Cannot download "${filename}": malformed base64 payload.`);
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
