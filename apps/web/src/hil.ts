import { parseTelemetryChunk, type TelemetryEvent, type TelemetryFrame } from '@breadbox/telemetry';

export interface HilConnection {
  close(): void;
}

/**
 * Connect to a physical Breadbox board over WebSerial and stream parsed telemetry frames.
 * Requires a Chromium-based desktop browser with WebSerial support.
 */
export async function connectHil(
  onEvent: (ev: TelemetryEvent, latest: TelemetryFrame | null) => void,
  onStatus: (status: string) => void,
): Promise<HilConnection> {
  const nav = navigator as any;
  if (!nav.serial) {
    throw new Error('WebSerial is not available in this browser. Use Chrome/Edge on desktop.');
  }
  const port = await nav.serial.requestPort();
  await port.open({ baudRate: 115200 });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let carry = '';
  let latest: TelemetryFrame | null = null;
  let closed = false;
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

  return {
    close: () => {
      closed = true;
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
