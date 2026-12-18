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
    const nav = navigator as any;
    if (!nav.serial) {
      throw new Error('WebSerial is not available in this browser. Use Chrome/Edge on desktop, or download the HEX file and flash with avrdude/Arduino IDE.');
    }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate });
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();
    return new WebSerialTransport(port, reader, writer);
  }

  async write(data: Uint8Array): Promise<void> {
    await this.writer.write(data);
  }

  async readExactly(n: number, timeoutMs = 3000): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.buffer.length < n) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`Timed out waiting for ${n} bytes from the board (got ${this.buffer.length}).`);
      const result = await Promise.race([
        this.reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), remaining)),
      ]);
      if (result.done || !result.value) {
        if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${n} bytes from the board.`);
        continue;
      }
      const next = new Uint8Array(this.buffer.length + result.value.length);
      next.set(this.buffer, 0);
      next.set(result.value, this.buffer.length);
      this.buffer = next;
    }
    const out = this.buffer.slice(0, n);
    this.buffer = this.buffer.slice(n);
    return out;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.writer.releaseLock();
    } catch {
      /* ignore */
    }
    try {
      await this.reader.cancel();
      await this.reader.releaseLock();
    } catch {
      /* ignore */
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
  const bin = atob(base64);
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
