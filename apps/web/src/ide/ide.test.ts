import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import type { Part, ProjectDoc } from '../types';
import { ensureVfs, syncPinsHeaders, setBoardToolchain, installLibraryInVfs, buildVfsTree, mainFilePath, pinsHeaderPath } from './vfs';
import { buildPinDefines, detectPinDrift, generatePinsHeader, traceCodePin } from './pinsHeader';
import { localVibecode } from './vibecode';
import { installedLibraries, recommendedLibraries } from './libraries';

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
});
