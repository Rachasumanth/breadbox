import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { AvrMcuBridge, isSupportedAvrBoard, unsupportedBoardMessage } from './engine/mcuBridge';
import { SimEngineClient } from './SimEngineClient';

describe('sim board honesty and disposal', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
  });

  it('only allows supported AVR boards in AvrMcuBridge', () => {
    expect(isSupportedAvrBoard('arduino-uno-r3')).toBe(true);
    expect(isSupportedAvrBoard('arduino-nano-v3')).toBe(true);
    for (const unsupported of ['esp32-devkit-v1', 'arduino-mega-2560', 'raspberry-pi-pico', 'stm32f103', '', undefined]) {
      expect(isSupportedAvrBoard(unsupported)).toBe(false);
    }
    const doc = getTemplate('line-follower')!;
    for (const board of ['esp32-devkit-v1', 'arduino-mega-2560', '']) {
      expect(() => new AvrMcuBridge(doc, catalog, ':00000001FF\n', board)).toThrow(unsupportedBoardMessage(board));
    }
  });

  it('transitions loading state to error on worker error and cleans up on dispose', () => {
    let createdWorker: {
      onmessage: ((ev: MessageEvent) => void) | null;
      onerror: ((ev: ErrorEvent) => void) | null;
      onmessageerror: ((ev: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    } | null = null;

    globalThis.Worker = class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        createdWorker = this;
      }
    } as unknown as typeof Worker;

    const client = new SimEngineClient();
    const stateListener = vi.fn();
    client.subscribeState(stateListener);

    client.setFirmware({ board: 'esp32-devkit-v1', entry: 'main.ino', error: unsupportedBoardMessage('esp32-devkit-v1') });
    expect(createdWorker).not.toBeNull();
    expect(client.state.firmware.error).toContain('esp32-devkit-v1');
    expect(client.state.firmware.running).toBe(false);

    // Simulate worker error while loading
    (client as any).setState({ status: 'loading', error: null });
    createdWorker!.onmessage?.({ data: { type: 'error', message: 'WASM init failed' } } as MessageEvent);
    expect(client.state.status).toBe('error');
    expect(client.state.error).toBe('WASM init failed');

    // Dispose detaches handlers, terminates worker, and clears listeners
    const callsBeforeDispose = stateListener.mock.calls.length;
    client.dispose();
    expect(createdWorker!.terminate).toHaveBeenCalledTimes(1);
    expect(createdWorker!.onmessage).toBeNull();
    expect(createdWorker!.onerror).toBeNull();
    expect(createdWorker!.onmessageerror).toBeNull();
    (client as any).handleMessage({ type: 'error', message: 'late message' });
    expect(client.state.error).toBe('WASM init failed');
    expect(stateListener.mock.calls.length).toBe(callsBeforeDispose);
    expect(() => client.reset()).toThrow('Simulation engine disposed');
  });
});
