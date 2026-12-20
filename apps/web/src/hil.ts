import { parseTelemetryChunk, type TelemetryEvent, type TelemetryFrame } from '@breadbox/telemetry';

export interface HilConnection {
  close(): void;
  /** Write a line to the board (newline appended). */
  send(text: string): Promise<void>;
  /** Serial port metadata reported by the browser (USB VID/PID). */
  info(): { vendorId?: number; productId?: number };
}

export interface HilConnectOptions {
  /** Baud rate (default 115200, matching Breadbox telemetry firmware). */
  baudRate?: number;
  /** Reuse an already-granted port (skips the chooser). */
  port?: any;
}

/** True when the browser exposes the WebSerial API (Chrome/Edge desktop, ChromeOS, Chrome Android). */
export function hilSupported(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as any).serial;
}

/** Ports the user has already granted to this origin (no chooser needed to reconnect). */
export async function getGrantedHilPorts(): Promise<any[]> {
  const nav = navigator as any;
  if (!nav.serial?.getPorts) return [];
  try {
    return await nav.serial.getPorts();
  } catch {
    return [];
  }
}

/**
 * Connect to a physical Breadbox board over WebSerial and stream parsed telemetry frames
 * plus raw serial log lines. Requires a Chromium-based desktop browser with WebSerial support.
 */
export async function connectHil(
  onEvent: (ev: TelemetryEvent, latest: TelemetryFrame | null) => void,
  onStatus: (status: string) => void,
  opts: HilConnectOptions = {},
): Promise<HilConnection> {
  const nav = navigator as any;
  if (!nav.serial) {
    throw new Error('WebSerial is not available in this browser. Use Chrome/Edge on desktop.');
  }
  const port = opts.port ?? (await nav.serial.requestPort());
  await port.open({ baudRate: opts.baudRate ?? 115200 });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let carry = '';
  let latest: TelemetryFrame | null = null;
  let closed = false;
  let writer: WritableStreamDefaultWriter | null = null;
  onStatus('connected');

  (async () => {
    try {
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = parseTelemetryChunk(decoder.decode(value, { stream: true }), carry, latest);
        carry = parsed.rest;
        latest = parsed.latest;
        for (const ev of parsed.events) onEvent(ev, latest);
      }
    } catch {
      /* port closed */
    }
    if (!closed) onStatus('disconnected');
  })();

  const ensureWriter = (): WritableStreamDefaultWriter => {
    if (!writer) {
      writer = port.writable.getWriter();
    }
    return writer!;
  };

  return {
    info() {
      try {
        const i = port.getInfo?.() ?? {};
        return { vendorId: i.usbVendorId, productId: i.usbProductId };
      } catch {
        return {};
      }
    },
    async send(text: string) {
      if (closed) throw new Error('Serial port is closed.');
      const w = ensureWriter();
      await w.write(encoder.encode(text.endsWith('\n') ? text : `${text}\n`));
    },
    close: () => {
      closed = true;
      try {
        writer?.releaseLock?.();
      } catch {
        /* ignore */
      }
      try {
        reader.cancel().catch(() => {});
        reader.releaseLock?.();
      } catch {
        /* ignore */
      }
      try {
        port.close().catch(() => {});
      } catch {
        /* ignore */
      }
      onStatus('disconnected');
    },
  };
}
