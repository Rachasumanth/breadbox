import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import type { Part, ProjectDoc } from '../types';
import {
  buildVfsTree,
  createVfsFile,
  deleteVfsPath,
  duplicateVfsPath,
  ensureVfs,
  installLibraryInVfs,
  isValidVfsPath,
  mainFilePath,
  normalizeVfsPath,
  pinsHeaderPath,
  removeLibraryFromVfs,
  renameVfsPath,
  sanitizeVfsSegment,
  setBoardToolchain,
  syncPinsHeaders,
} from './vfs';
import { buildPinDefines, detectPinDrift, traceCodePin } from './pinsHeader';
import { localVibecode } from './vibecode';
import { installedLibraries, recommendedLibraries } from './libraries';
import { profileFor } from './toolchains';
import { downloadBase64, WebSerialTransport } from '../serial';

const parts = catalog.all() as unknown as Part[];

function makeDoc(): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'ide-test',
    meta: { name: 'IDE Test', ownerId: 'local', createdAt: '', updatedAt: '', rev: 0 },
    catalogVersion: '0.1.0',
    components: {
      uno: { id: 'uno', partId: 'arduino-uno-r3', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      sonar: { id: 'sonar', partId: 'hc-sr04', transform: { position: [60, 0, 0], rotation: [0, 0, 0, 1] } },
      pico: { id: 'pico', partId: 'raspberry-pi-pico', transform: { position: [-60, 0, 0], rotation: [0, 0, 0, 1] } },
    },
    mates: {},
    nets: {
      'net-trig': { id: 'net-trig', kind: 'signal', connections: [{ componentId: 'sonar', pinId: 'TRIG' }, { componentId: 'uno', pinId: 'D7' }] },
      'net-echo': { id: 'net-echo', kind: 'signal', connections: [{ componentId: 'sonar', pinId: 'ECHO' }, { componentId: 'uno', pinId: 'D8' }] },
    },
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', files: { 'sketch.ino': 'void setup(){}\nvoid loop(){}\n' }, entry: 'sketch.ino', libraries: [] },
  };
}

describe('CODE mode VFS & pin sync', () => {
  it('migrates legacy firmware into a multi-board VFS with synced pins headers', () => {
    const doc = ensureVfs(makeDoc(), parts);
    const fw = doc.firmware as any;
    expect(fw.vfs).toBe(true);
    expect(fw.files[mainFilePath({ id: 'uno', toolchain: { entry: 'src/main.cpp' } as any })]).toContain('void setup');
    expect(fw.files[pinsHeaderPath({ id: 'uno', language: 'cpp' })]).toContain('#define PIN_HC_SR04_TRIG 7');
    expect(fw.files[pinsHeaderPath({ id: 'uno', language: 'cpp' })]).toContain('#define PIN_HC_SR04_ECHO 8');
    expect(fw.files[pinsHeaderPath({ id: 'pico', language: 'cpp' })]).toBeDefined();
    const cfg = JSON.parse(fw.files['breadbox.project.json']);
    expect(cfg.boards.length).toBe(2);
    expect(cfg.activeBoardId).toBe('uno');
    const tree = buildVfsTree(fw.files);
    expect(tree.some((n) => n.name === 'firmware')).toBe(true);
    expect(tree.some((n) => n.name === 'breadbox.project.json')).toBe(true);
  });

  it('migrates legacy root headers/sources into canonical board include/src paths', () => {
    const doc = makeDoc();
    doc.firmware.entry = 'rl_robot_spider.ino';
    doc.firmware.files = {
      'rl_robot_spider.ino': '#include "policy_weights.h"\nvoid setup() {}\nvoid loop() {}\n',
      'policy_weights.h': '#pragma once\nstatic const float W[2] = {0.1f, 0.2f};\n',
      'helper.cpp': 'int helper() { return 1; }\n',
      'firmware/uno/include/existing.h': '#pragma once\n',
    };
    const out = ensureVfs(doc, parts);
    const files = out.firmware.files;
    expect(files['firmware/uno/include/policy_weights.h']).toBe('#pragma once\nstatic const float W[2] = {0.1f, 0.2f};\n');
    expect(files['firmware/uno/src/helper.cpp']).toBe('int helper() { return 1; }\n');
    expect(files['policy_weights.h']).toBeUndefined();
    expect(files['helper.cpp']).toBeUndefined();
    // Legacy entry + canonical main are both kept for single-file compatibility.
    expect(files['rl_robot_spider.ino']).toContain('policy_weights.h');
    expect(files['firmware/uno/src/main.cpp']).toContain('policy_weights.h');
    // Already-canonical files are untouched, and re-running ensureVfs is idempotent.
    expect(files['firmware/uno/include/existing.h']).toBe('#pragma once\n');
    const again = ensureVfs(out, parts);
    expect(again.firmware.files['firmware/uno/include/policy_weights.h']).toBe('#pragma once\nstatic const float W[2] = {0.1f, 0.2f};\n');
    expect(again.firmware.files['firmware/uno/src/helper.cpp']).toBe('int helper() { return 1; }\n');
    expect(again.firmware.files?.['policy_weights.h']).toBeUndefined();
  });

  it('does not overwrite a canonical header with a differing legacy root copy', () => {
    const doc = makeDoc();
    doc.firmware.files = {
      'sketch.ino': 'void setup() {}\nvoid loop() {}\n',
      'policy_weights.h': '// legacy root copy\n',
      'firmware/uno/include/policy_weights.h': '// canonical copy\n',
    };
    const out = ensureVfs(doc, parts);
    expect(out.firmware.files['firmware/uno/include/policy_weights.h']).toBe('// canonical copy\n');
    expect(out.firmware.files['policy_weights.h']).toBe('// legacy root copy\n');
  });

  it('regenerates deterministic pins headers when wiring changes', () => {
    let doc = ensureVfs(makeDoc(), parts);
    doc.nets['net-trig'].connections = doc.nets['net-trig'].connections.map((c) => (c.componentId === 'uno' ? { ...c, pinId: 'D9' } : c));
    doc = syncPinsHeaders(doc, parts);
    const header = doc.firmware.files[pinsHeaderPath({ id: 'uno', language: 'cpp' })];
    expect(header).toContain('PIN_HC_SR04_TRIG 9');
    expect(header).not.toContain('PIN_HC_SR04_TRIG 7');
  });

  it('switches board toolchain to MicroPython and creates main.py + breadbox_pins.py', () => {
    const doc = ensureVfs(makeDoc(), parts);
    const next = setBoardToolchain(doc, parts, 'pico', 'micropython', 'python');
    const fw = next.firmware as any;
    expect(fw.files['firmware/pico/src/main.py']).toContain('from machine import Pin');
    expect(fw.files['firmware/pico/include/breadbox_pins.py']).toBeDefined();
    expect(fw.boards.pico).toEqual({ framework: 'micropython', language: 'python' });
  });

  it('detects pin drift and traces code lines back to the canonical netlist', () => {
    let doc = ensureVfs(makeDoc(), parts);
    const headerPath = pinsHeaderPath({ id: 'uno', language: 'cpp' });
    doc.firmware.files[headerPath] = doc.firmware.files[headerPath].replace('#define PIN_HC_SR04_TRIG 7', '#define PIN_HC_SR04_TRIG 10');
    const drifts = detectPinDrift(doc, parts, 'uno');
    expect(drifts.length).toBe(1);
    expect(drifts[0].defineName).toBe('PIN_HC_SR04_TRIG');
    expect(drifts[0].codePinId).toBe('D10');
    expect(drifts[0].wirePinId).toBe('D7');
    const trace = traceCodePin(doc, parts, 'uno', 'digitalWrite(PIN_HC_SR04_TRIG, HIGH);', 4, 'firmware/uno/src/main.cpp');
    expect(trace?.pinId).toBe('D7');
    expect(trace?.componentId).toBe('sonar');
    const trace2 = traceCodePin(doc, parts, 'uno', 'pinMode(7, OUTPUT);', 5, 'firmware/uno/src/main.cpp');
    expect(trace2?.pinId).toBe('D7');
  });

  it('installs libraries into breadbox.project.json + lib/ and recommends based on placed parts', () => {
    let doc = ensureVfs(makeDoc(), parts);
    doc = installLibraryInVfs(doc, 'uno', 'NewPing');
    expect(installedLibraries(doc)).toContain('NewPing');
    expect(doc.firmware.files['firmware/uno/lib/NewPing/library.json']).toContain('NewPing');
    const cfg = JSON.parse(doc.firmware.files['breadbox.project.json']);
    expect(cfg.libraries).toContain('NewPing');
    expect(recommendedLibraries(doc, parts).map((l) => l.id)).toContain('NewPing');
  });

  it('local vibecoder stages a compiling multi-file PID rover project', () => {
    const doc = ensureVfs(makeDoc(), parts);
    const result = localVibecode(doc, parts, 'uno', 'Vibecode a PID obstacle-avoiding rover');
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('firmware/uno/src/main.cpp');
    expect(paths).toContain('firmware/uno/src/motor_control.cpp');
    expect(paths).toContain('firmware/uno/src/ultrasonic.cpp');
    expect(paths).toContain('firmware/uno/src/pid.cpp');
    const main = result.files.find((f) => f.path.endsWith('main.cpp'))!.after;
    expect(main).toContain('PID obstacle-avoiding rover');
    expect(main).toContain('Serial.print("dist_cm:")');
    expect(buildPinDefines(doc, parts, 'uno').length).toBe(2);
  });

  it('validates VFS paths and blocks traversal, collisions, and malformed JSON', () => {
    for (const bad of ['', '   ', '/abs/path', '../escape', 'firmware/../secret', 'a\\b', 'dir/', 'a//b', './file', 'bad\x00name']) {
      expect(isValidVfsPath(bad)).toBe(false);
      expect(() => normalizeVfsPath(bad)).toThrow();
    }
    expect(normalizeVfsPath('firmware/uno/src/main.cpp')).toBe('firmware/uno/src/main.cpp');
    expect(sanitizeVfsSegment('..', 'fallback')).toBe('fallback');
    expect(sanitizeVfsSegment('../lib/foo', 'fallback')).toBe('_lib_foo');

    let doc = ensureVfs(makeDoc(), parts);
    expect(() => createVfsFile(doc, '../evil.cpp', 'x')).toThrow();
    expect(() => renameVfsPath(doc, 'firmware/uno/src/main.cpp', '../evil.cpp')).toThrow();
    expect(() => deleteVfsPath(doc, '../../root')).toThrow();
    expect(() => renameVfsPath(doc, 'firmware/uno', 'firmware/uno/sub')).toThrow();

    doc = createVfsFile(doc, 'firmware/dir.v1/helper', 'abc');
    doc = duplicateVfsPath(doc, 'firmware/dir.v1/helper');
    expect(doc.firmware.files['firmware/dir.v1/helper_copy']).toBe('abc');
    expect(doc.firmware.files['firmware/dir_copy.v1/helper']).toBeUndefined();

    expect(() => renameVfsPath(doc, 'firmware/dir.v1/helper', 'firmware/dir.v1/helper_copy')).toThrow(/already exists/);

    // Malformed breadbox.project.json recovers cleanly and traversal lib/board IDs are neutralized.
    doc.firmware.files['breadbox.project.json'] = '{not-valid-json';
    doc = installLibraryInVfs(doc, '../uno', '..');
    const cfg = JSON.parse(doc.firmware.files['breadbox.project.json']);
    expect(cfg.libraries).toContain('..');
    expect(Object.keys(doc.firmware.files).some((k) => k.includes('..'))).toBe(false);
    doc = removeLibraryFromVfs(doc, '../uno', '..');
    expect(JSON.parse(doc.firmware.files['breadbox.project.json']).libraries).not.toContain('..');

    // buildVfsTree ignores invalid/traversal keys.
    const tree = buildVfsTree({ '../secret': 'x', '/abs': 'y', 'valid/file.cpp': 'z' });
    expect(tree.map((n) => n.name)).toEqual(['valid']);
  });

  it('handles malformed library path encoding without throwing', () => {
    const doc = ensureVfs(makeDoc(), parts);
    doc.firmware.files['firmware/uno/lib/%E0%A4%A/library.json'] = '{}';
    expect(installedLibraries(doc)).toContain('%E0%A4%A');
  });

  it('recognizes rp2040 board IDs in profileFor fallback and targets requested board in localVibecode', () => {
    const rp = profileFor('custom-rp2040-board');
    expect(rp.family).toBe('rp2040');
    expect(rp.flashBytes).toBe(2097152);

    let doc = ensureVfs(makeDoc(), parts);
    doc = setBoardToolchain(doc, parts, 'pico', 'micropython', 'python');
    const result = localVibecode(doc, parts, 'pico', 'add pid');
    expect(result.files.some((f) => f.path === 'firmware/pico/src/main.py')).toBe(true);
    expect(result.files.some((f) => f.path.includes('..'))).toBe(false);
  });
});

describe('WebSerialTransport & download error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reports an actionable error when WebSerial is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    await expect(WebSerialTransport.open(115200)).rejects.toThrow(/WebSerial is not available/i);
  });

  it('releases writer lock and closes port if acquiring reader fails during open()', async () => {
    const releaseWriter = vi.fn();
    const closePort = vi.fn(async () => {});
    const fakePort = {
      open: vi.fn(async () => {}),
      close: closePort,
      writable: { getWriter: () => ({ releaseLock: releaseWriter }) },
      readable: {
        getReader: () => {
          throw new Error('reader busy');
        },
      },
    };
    vi.stubGlobal('navigator', { serial: { requestPort: vi.fn(async () => fakePort) } });
    await expect(WebSerialTransport.open(115200)).rejects.toThrow('reader busy');
    expect(releaseWriter).toHaveBeenCalledTimes(1);
    expect(closePort).toHaveBeenCalledTimes(1);
  });

  it('fails immediately on EOF and always releases locks on close()', async () => {
    const reader = {
      read: vi.fn(async () => ({ done: true, value: undefined })),
      cancel: vi.fn(async () => {
        throw new Error('cancel failed');
      }),
      releaseLock: vi.fn(),
    } as unknown as ReadableStreamDefaultReader<Uint8Array>;
    const writer = {
      write: vi.fn(async () => {}),
      releaseLock: vi.fn(),
    } as unknown as WritableStreamDefaultWriter<Uint8Array>;
    const port = { close: vi.fn(async () => {}) };

    const transport = new WebSerialTransport(port, reader, writer);
    await expect(transport.readExactly(4, 2000)).rejects.toThrow(/stream closed/i);
    await transport.close();
    expect(writer.releaseLock).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
    expect(port.close).toHaveBeenCalledTimes(1);
    await expect(transport.write(new Uint8Array([1]))).rejects.toThrow(/closed/i);
    await expect(transport.readExactly(1, 100)).rejects.toThrow(/closed/i);
  });

  it('rejects malformed or empty base64 payloads in downloadBase64', () => {
    expect(() => downloadBase64('fw.hex', '   ')).toThrow(/empty base64/i);
    expect(() => downloadBase64('fw.hex', '!!!not-base64!!!')).toThrow(/malformed base64/i);
  });
});
