import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { compileDigitalTwin } from '@breadbox/digital-twin';
import { SimEngineClient } from './SimEngineClient';

describe('SimEngineClient serial TX to simulated MCU', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  function makeClient() {
    const posted: any[] = [];
    globalThis.Worker = class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: ErrorEvent) => void) | null = null;
      postMessage = vi.fn((msg: any) => posted.push(msg));
      terminate = vi.fn();
    } as unknown as typeof Worker;
    const doc = getTemplate('light-traffic-system')!;
    const manifest = compileDigitalTwin(doc, catalog as any);
    const client = new SimEngineClient();
    client.init(manifest, doc, catalog as any);
    posted.length = 0;
    return { client, posted };
  }

  it('posts serialToMcu with a trailing newline and records TX history', () => {
    const { client, posted } = makeClient();
    const tick = vi.fn();
    client.subscribeTick(tick);

    expect(client.sendSerialToMcu('PING')).toBe(true);
    expect(posted[posted.length - 1]).toEqual({ type: 'serialToMcu', text: 'PING\n' });
    expect(client.serialTx).toHaveLength(1);
    expect(client.serialTx[0]).toMatchObject({ text: 'PING', tone: 'info' });
    expect(tick).toHaveBeenCalled();

    expect(client.sendSerialToMcu('STATUS\n')).toBe(true);
    expect(posted[posted.length - 1]).toEqual({ type: 'serialToMcu', text: 'STATUS\n' });
    expect(client.serialTx[client.serialTx.length - 1].text).toBe('STATUS');

    expect(client.sendSerialToMcu('   ')).toBe(false);
    expect(client.sendSerialToMcu('')).toBe(false);
    expect(client.serialTx).toHaveLength(2);
    client.dispose();
  });

  it('clears TX history on reset and init', () => {
    const { client } = makeClient();
    client.sendSerialToMcu('PING');
    expect(client.serialTx).toHaveLength(1);

    client.reset();
    expect(client.serialTx).toEqual([]);

    client.sendSerialToMcu('PING');
    expect(client.serialTx).toHaveLength(1);
    const doc = getTemplate('light-traffic-system')!;
    client.init(compileDigitalTwin(doc, catalog as any), doc, catalog as any);
    expect(client.serialTx).toEqual([]);
    client.dispose();
  });
});
