import type { Diagnostic, ProjectDoc, Vec3 } from '@breadbox/schema';
import { TEMPLATES, getTemplate } from '@breadbox/projects';
import { analyzeMeshDfm, type CadDfmOptions, type RawTriangleMesh } from '../packages/cad/src/dfm.js';
import { packPartsOnBed, type PackPartInput, type PackingOptions } from '../packages/cad/src/packing.js';

export interface BenchCase {
  id: string;
  base: string;
  faulty: boolean;
  fault?: string;
  /** Optional verifier suite tag. Defaults to 'verifier' (ERC + power + AABB collision). */
  suite?: 'verifier' | 'cad';
  /** Optional custom verifier runner (used for real @breadbox/cad DFM/packing checks). */
  verify?: (doc: ProjectDoc) => Diagnostic[];
  /** Diagnostic codes that MUST appear for a fault case. */
  expect?: string[];
  /** Optional extra predicate on the diagnostics for this case. */
  check?: (doc: ProjectDoc, codes: string[]) => boolean;
  build: () => ProjectDoc;
}

/**
 * Real-verifier coverage notes (W9-4):
 * - I2C missing pull-ups: not currently checked by `runErc`; bench covers
 *   `ERC_I2C_SHORT`, `ERC_I2C_PIN_MISMATCH`, `ERC_I2C_INCOMPLETE`, and `ERC_I2C_ADDRESS_COLLISION`.
 * - Floating analog inputs: not currently checked by `runErc` for unconnected ADC pins;
 *   bench covers `ERC_ANALOG_REQUIRES_ADC` (analog output wired to non-ADC pin) and `ERC_ADC2_WIFI_CONFLICT`.
 * - Print-bed seating, floating shells, overhangs, and build-volume bounds are enforced by
 *   `@breadbox/cad` (`analyzeMeshDfm` / `packPartsOnBed`) rather than `verifyProject`;
 *   CAD cases below call those real functions directly via `BenchCase.verify`.
 * - `power.ts` reads `part.electrical.typicalCurrentMa` (not `behavioral.params.typicalMa`)
 *   for non-motor/non-servo/non-pump loads, so power overload cases use catalog parts that
 *   declare `electrical.typicalCurrentMa` (e.g. `lora-sx1278-module`, `ws2812b-led-strip`,
 *   `max7219-led-matrix`, `mg996r-servo`).
 */

const base = (id: string): ProjectDoc => {
  const tpl = getTemplate(id);
  if (!tpl) {
    throw new Error(`Unknown bench base template: "${id}"`);
  }
  return structuredClone(tpl);
};

function splitPinRef(ref: string): [string, string] {
  const dot = ref.indexOf('.');
  if (dot <= 0 || dot >= ref.length - 1) {
    throw new Error(`Invalid pin reference: "${ref}" (expected "<componentId>.<pinId>")`);
  }
  return [ref.slice(0, dot), ref.slice(dot + 1)];
}

function removePinFromNet(doc: ProjectDoc, netId: string, ref: string): void {
  const net = doc.nets[netId];
  if (!net) return;
  const [componentId, pinId] = splitPinRef(ref);
  net.connections = net.connections.filter((c) => !(c.componentId === componentId && c.pinId === pinId));
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (
      w.netId === netId &&
      ((w.from.componentId === componentId && w.from.pinId === pinId) || (w.to.componentId === componentId && w.to.pinId === pinId))
    ) {
      delete doc.wires[wid];
    }
  }
  if (net.connections.length === 0) delete doc.nets[netId];
}

function setNetPins(doc: ProjectDoc, netId: string, pins: string[]): void {
  const net = doc.nets[netId];
  if (!net) return;
  // Detach any of the target pins from other nets first (a pin may live in only one net).
  for (const otherId of Object.keys(doc.nets)) {
    if (otherId === netId) continue;
    for (const p of pins) {
      const other = doc.nets[otherId];
      if (!other) break;
      const [componentId, pinId] = splitPinRef(p);
      if (other.connections.some((c) => c.componentId === componentId && c.pinId === pinId)) {
        removePinFromNet(doc, otherId, p);
      }
    }
  }
  net.connections = pins.map((p) => {
    const [componentId, pinId] = splitPinRef(p);
    return { componentId, pinId };
  });
  // rebuild wires for this net
  for (const [wid, w] of Object.entries(doc.wires)) if (w.netId === netId) delete doc.wires[wid];
  for (let i = 1; i < net.connections.length; i++) {
    doc.wires[`${netId}-w${i}`] = { id: `${netId}-w${i}`, netId, from: net.connections[0], to: net.connections[i] };
  }
}

function movePinToNet(doc: ProjectDoc, fromNetId: string, toNetId: string, ref: string): void {
  removePinFromNet(doc, fromNetId, ref);
  const net = doc.nets[toNetId];
  const [componentId, pinId] = splitPinRef(ref);
  if (net) net.connections.push({ componentId, pinId });
}

function removeComponent(doc: ProjectDoc, componentId: string): void {
  delete doc.components[componentId];
  for (const [nid, net] of Object.entries(doc.nets)) {
    net.connections = net.connections.filter((c) => c.componentId !== componentId);
    if (net.connections.length === 0) delete doc.nets[nid];
  }
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (w.from.componentId === componentId || w.to.componentId === componentId || !doc.nets[w.netId]) delete doc.wires[wid];
  }
  for (const [mid, m] of Object.entries(doc.mates)) {
    if (m.a.componentId === componentId || m.b.componentId === componentId) delete doc.mates[mid];
  }
}

function addComponent(doc: ProjectDoc, id: string, partId: string, position: Vec3, label?: string): void {
  doc.components[id] = {
    id,
    partId,
    ...(label !== undefined ? { label } : {}),
    transform: { position, rotation: [0, 0, 0, 1] },
  };
}

function replacePart(doc: ProjectDoc, componentId: string, partId: string): void {
  doc.components[componentId].partId = partId;
}

function move(doc: ProjectDoc, componentId: string, position: Vec3): void {
  doc.components[componentId].transform.position = position;
}

function addNet(doc: ProjectDoc, netId: string, kind: 'signal' | 'power' | 'ground', pins: string[]): void {
  doc.nets[netId] = {
    id: netId,
    kind,
    connections: pins.map((p) => {
      const [componentId, pinId] = splitPinRef(p);
      return { componentId, pinId };
    }),
  };
}

function addSerialStub(doc: ProjectDoc, filename = 'sketch.ino'): void {
  doc.firmware.files[filename] = 'void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println("ok"); }\n';
}

function addWifiStub(doc: ProjectDoc, filename = 'sketch.ino'): void {
  doc.firmware.files[filename] =
    '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("ssid", "pass"); }\nvoid loop() {}\n';
}

// ── Outward-wound triangle mesh helpers for real @breadbox/cad DFM cases ────
function appendBox(
  verts: Array<[number, number, number]>,
  tris: Array<[number, number, number]>,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  skipTop = false,
): void {
  const o = verts.length;
  verts.push(
    [x0, y0, z0], // 0
    [x1, y0, z0], // 1
    [x1, y1, z0], // 2
    [x0, y1, z0], // 3
    [x0, y0, z1], // 4
    [x1, y0, z1], // 5
    [x1, y1, z1], // 6
    [x0, y1, z1], // 7
  );
  // Bottom (-Z)
  tris.push([o + 0, o + 3, o + 2], [o + 0, o + 2, o + 1]);
  // Top (+Z)
  if (!skipTop) tris.push([o + 4, o + 5, o + 6], [o + 4, o + 6, o + 7]);
  // Front (-Y)
  tris.push([o + 0, o + 1, o + 5], [o + 0, o + 5, o + 4]);
  // Back (+Y)
  tris.push([o + 3, o + 7, o + 6], [o + 3, o + 6, o + 2]);
  // Left (-X)
  tris.push([o + 0, o + 4, o + 7], [o + 0, o + 7, o + 3]);
  // Right (+X)
  tris.push([o + 1, o + 2, o + 6], [o + 1, o + 6, o + 5]);
}

function makeBoxMesh(w: number, d: number, h: number, zOffset = 0, skipTop = false): RawTriangleMesh {
  const verts: Array<[number, number, number]> = [];
  const tris: Array<[number, number, number]> = [];
  appendBox(verts, tris, -w / 2, -d / 2, zOffset, w / 2, d / 2, zOffset + h, skipTop);
  return { verts, tris };
}

function makeFloatingIslandMesh(): RawTriangleMesh {
  const verts: Array<[number, number, number]> = [];
  const tris: Array<[number, number, number]> = [];
  // Grounded base block on Z=0
  appendBox(verts, tris, -20, -20, 0, 20, 20, 10);
  // Disconnected second block floating at Z=25
  appendBox(verts, tris, -10, -10, 25, 10, 10, 35);
  return { verts, tris };
}

function makeOverhangShelfMesh(): RawTriangleMesh {
  const verts: Array<[number, number, number]> = [];
  const tris: Array<[number, number, number]> = [];
  // Narrow vertical column seated on Z=0
  appendBox(verts, tris, -10, -10, 0, 10, 10, 30);
  // Wide unsupported horizontal cap starting at Z=30 (large downward-facing 0° overhang face)
  appendBox(verts, tris, -40, -40, 30, 40, 40, 38);
  return { verts, tris };
}

function makeLOverhangMesh(): RawTriangleMesh {
  const verts: Array<[number, number, number]> = [];
  const tris: Array<[number, number, number]> = [];
  // Base pillar
  appendBox(verts, tris, 0, 0, 0, 12, 20, 30);
  // Long horizontal arm protruding 50 mm in +X at Z=24..30
  appendBox(verts, tris, 12, 0, 24, 62, 20, 30);
  return { verts, tris };
}

function runMeshDfmDiagnostics(mesh: RawTriangleMesh, opts?: CadDfmOptions): Diagnostic[] {
  const r = analyzeMeshDfm(mesh, opts);
  const m = r.metrics;
  const diags: Diagnostic[] = [];
  if (!m.watertight) {
    diags.push({
      code: 'DFM_NOT_WATERTIGHT',
      severity: 'error',
      title: 'Mesh is not watertight',
      message: `Boundary edges: ${m.boundaryEdges}, non-manifold edges: ${m.nonManifoldEdges}.`,
      anchors: [],
    });
  }
  if (!m.isVolume) {
    diags.push({
      code: 'DFM_NOT_VOLUME',
      severity: 'error',
      title: 'Mesh is not a positive volume',
      message: `Signed volume check failed (invertedNormals=${m.invertedNormals}).`,
      anchors: [],
    });
  }
  if (m.floatingShells > 0 && !(opts?.allowMultiPart ?? false)) {
    diags.push({
      code: 'DFM_FLOATING_SHELL',
      severity: 'error',
      title: 'Floating island shell detected',
      message: `${m.floatingShells} disconnected shell(s) are not resting on the build plate.`,
      anchors: [],
    });
  }
  if (!m.flatBase) {
    diags.push({
      code: 'DFM_NOT_ON_BED',
      severity: 'warning',
      title: 'Part is not seated on the build plate',
      message: `Lowest Z coordinate is ${m.minZ} mm.`,
      anchors: [],
    });
  }
  if (m.needsSupports) {
    diags.push({
      code: 'DFM_OVERHANG',
      severity: 'warning',
      title: 'Unsupported overhang exceeds threshold',
      message: `${m.overhangAreaPct}% surface area is overhang steeper than ${opts?.maxOverhangDeg ?? 45}°.`,
      anchors: [],
    });
  }
  if (!m.fitsBuildVolume) {
    diags.push({
      code: 'DFM_BED_TOO_BIG',
      severity: 'error',
      title: 'Part exceeds printer build volume',
      message: `Bounding box ${m.bboxMm.join('×')} mm exceeds build volume.`,
      anchors: [],
    });
  }
  const minWallLimit = opts?.minWallMm ?? 1.2;
  if (m.minWallMm < minWallLimit) {
    diags.push({
      code: 'DFM_WALL_THIN',
      severity: 'error',
      title: 'Wall thickness below printable minimum',
      message: `Minimum wall ${m.minWallMm} mm < ${minWallLimit} mm.`,
      anchors: [],
    });
  }
  return diags;
}

function runPackingDiagnostics(parts: PackPartInput[], opts?: PackingOptions): Diagnostic[] {
  const res = packPartsOnBed(parts, opts);
  return res.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    title: d.code,
    message: d.message,
    anchors: [],
  }));
}

export const BENCH_CASES: BenchCase[] = [
  // ── Clean controls (must not be flagged with errors/warnings) ──
  ...TEMPLATES.map((t) => ({
    id: `control-${t.id.replace(/^tpl-/, '')}`,
    base: t.id,
    faulty: false,
    build: () => structuredClone(t),
  })),
  {
    id: 'control-weather-no-buzzer',
    base: 'weather-station',
    faulty: false,
    build: () => {
      const d = base('weather-station');
      removeComponent(d, 'buzzer');
      return d;
    },
  },
  {
    id: 'control-plant-no-button',
    base: 'plant-waterer',
    faulty: false,
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'button');
      return d;
    },
  },
  {
    id: 'control-dustbin-no-oled',
    base: 'smart-dustbin',
    faulty: false,
    build: () => {
      const d = base('smart-dustbin');
      removeComponent(d, 'oled');
      return d;
    },
  },
  {
    id: 'control-linefollower-no-caster',
    base: 'line-follower',
    faulty: false,
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'caster');
      return d;
    },
  },

  // ── ERC faults ──
  {
    id: 'erc-missing-ground-ir',
    base: 'line-follower',
    faulty: true,
    fault: 'IR sensor ground removed',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'gnd', 'ir-left.GND');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-buzzer',
    base: 'weather-station',
    faulty: true,
    fault: 'buzzer ground removed',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'gnd', 'buzzer.MINUS');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-battery',
    base: 'line-follower',
    faulty: true,
    fault: 'battery negative disconnected from ground',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'gnd', 'battery.MINUS');
      return d;
    },
  },
  {
    id: 'erc-gpio-motor-direct',
    base: 'line-follower',
    faulty: true,
    fault: 'motor wired directly to D2',
    expect: ['ERC_GPIO_OVERLOAD'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'm-left-a', ['uno.D2', 'motor-left.M+']);
      return d;
    },
  },
  {
    id: 'erc-gpio-sensor-power',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED VCC wired to a GPIO',
    expect: ['ERC_GPIO_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      movePinToNet(d, 'rail-5v', 'dht-data', 'oled.VCC');
      return d;
    },
  },
  {
    id: 'erc-pwm-l298n-ena',
    base: 'line-follower',
    faulty: true,
    fault: 'L298N ENA on non-PWM D4',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'ena', ['uno.D4', 'driver.ENA']);
      return d;
    },
  },
  {
    id: 'erc-pwm-servo',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'L298N ENB motor enable on non-PWM D12 (replaced servo pin check — AVR Servo.h uses Timer1 on any digital pin)',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('obstacle-rover');
      setNetPins(d, 'enb', ['uno.D12', 'driver.ENB']);
      setNetPins(d, 'echo', ['uno.D11', 'ultrasonic.ECHO']);
      return d;
    },
  },
  {
    id: 'erc-i2c-sda-wrong-pin',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SDA wired to D7',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-sda', ['oled.SDA', 'uno.D7']);
      return d;
    },
  },
  {
    id: 'erc-i2c-scl-wrong-pin',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SCL wired to D8',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-scl', ['oled.SCL', 'uno.D8']);
      return d;
    },
  },
  {
    id: 'erc-i2c-short',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SCL and SDA shorted',
    expect: ['ERC_I2C_SHORT'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-scl', ['oled.SCL', 'oled.SDA', 'uno.A4']);
      return d;
    },
  },
  {
    id: 'erc-i2c-address-collision',
    base: 'weather-station',
    faulty: true,
    fault: 'two OLEDs at 0x3C',
    expect: ['ERC_I2C_ADDRESS_COLLISION'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'oled2', 'ssd1306-oled-i2c', [70, 0, 0], 'OLED 2');
      d.nets['i2c-sda'].connections.push({ componentId: 'oled2', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'oled2', pinId: 'SCL' });
      d.nets['rail-5v'].connections.push({ componentId: 'oled2', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'oled2', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-analog-on-digital',
    base: 'plant-waterer',
    faulty: true,
    fault: 'soil AO wired to D4',
    expect: ['ERC_ANALOG_REQUIRES_ADC'],
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'soil-ao', ['soil.AO', 'uno.D4']);
      return d;
    },
  },
  {
    id: 'erc-unconnected-power',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED VCC left floating',
    expect: ['ERC_UNCONNECTED_POWER'],
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'rail-5v', 'oled.VCC');
      return d;
    },
  },
  {
    id: 'erc-led-no-resistor',
    base: 'weather-station',
    faulty: true,
    fault: 'LED wired directly to D12',
    expect: ['ERC_LED_NO_RESISTOR'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'led2', 'led-5mm', [70, 30, 0], 'Extra LED');
      addNet(d, 'led2-sig', 'signal', ['uno.D12', 'led2.A']);
      d.nets['gnd'].connections.push({ componentId: 'led2', pinId: 'K' });
      return d;
    },
  },
  {
    id: 'erc-output-conflict',
    base: 'line-follower',
    faulty: true,
    fault: 'two IR outputs tied to D2',
    expect: ['ERC_OUTPUT_CONFLICT'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'ir-right-out', ['ir-left.OUT', 'ir-right.OUT', 'uno.D2']);
      delete d.nets['ir-left-out'];
      for (const [wid, w] of Object.entries(d.wires)) if (w.netId === 'ir-left-out') delete d.wires[wid];
      return d;
    },
  },
  {
    id: 'erc-board-pin-short',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'D4 tied to D10/TRIG',
    expect: ['ERC_BOARD_PIN_SHORT'],
    build: () => {
      const d = base('obstacle-rover');
      movePinToNet(d, 'in4', 'trig', 'uno.D4');
      return d;
    },
  },
  {
    id: 'erc-uart-conflict',
    base: 'weather-station',
    faulty: true,
    fault: 'buzzer on D1 while Serial is used',
    expect: ['ERC_UART_CONFLICT'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'uno.D1']);
      return d;
    },
  },
  {
    id: 'erc-multiple-sources',
    base: 'line-follower',
    faulty: true,
    fault: '9V battery added in parallel with 2S pack',
    expect: ['ERC_MULTIPLE_POWER_SOURCES'],
    build: () => {
      const d = base('line-follower');
      addComponent(d, 'battery2', 'battery-9v-pp3', [0, -160, 0], '9V battery');
      d.nets['vin'].connections.push({ componentId: 'battery2', pinId: 'PLUS' });
      d.nets['gnd'].connections.push({ componentId: 'battery2', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'erc-no-motor-driver',
    base: 'line-follower',
    faulty: true,
    fault: 'L298N removed',
    expect: ['ERC_NO_MOTOR_DRIVER'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'driver');
      return d;
    },
  },
  {
    id: 'erc-no-pump-driver',
    base: 'plant-waterer',
    faulty: true,
    fault: 'relay removed',
    expect: ['ERC_NO_PUMP_DRIVER'],
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'relay');
      return d;
    },
  },
  {
    id: 'erc-voltage-mismatch-5v-on-3v3',
    base: 'line-follower',
    faulty: true,
    fault: 'IR sensor powered from 3V3',
    expect: ['ERC_VOLTAGE_MISMATCH'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'rail-5v', 'ir-left.VCC');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'ir-left.VCC']);
      return d;
    },
  },
  {
    id: 'erc-vin-range-4aa',
    base: 'line-follower',
    faulty: true,
    fault: '4xAA pack on VIN',
    expect: ['ERC_VIN_RANGE'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'battery-4xaa');
      return d;
    },
  },
  {
    id: 'erc-unknown-part',
    base: 'weather-station',
    faulty: true,
    fault: 'unknown part id',
    expect: ['ERC_UNKNOWN_PART'],
    build: () => {
      const d = base('weather-station');
      d.components.dht.partId = 'dht99';
      return d;
    },
  },
  {
    id: 'erc-pin-in-two-nets',
    base: 'weather-station',
    faulty: true,
    fault: 'DHT DATA in two nets',
    expect: ['ERC_PIN_IN_MULTIPLE_NETS'],
    build: () => {
      const d = base('weather-station');
      d.nets['gnd'].connections.push({ componentId: 'dht', pinId: 'DATA' });
      return d;
    },
  },
  {
    id: 'erc-wire-not-in-net',
    base: 'weather-station',
    faulty: true,
    fault: 'wire endpoint not in its net',
    expect: ['ERC_WIRE_NOT_IN_NET'],
    build: () => {
      const d = base('weather-station');
      d.wires['bogus'] = {
        id: 'bogus',
        netId: 'dht-data',
        from: { componentId: 'dht', pinId: 'DATA' },
        to: { componentId: 'uno', pinId: 'D3' },
      };
      return d;
    },
  },

  // ── Power faults (T2) ──
  {
    id: 'pwr-9v-pp3-rover',
    base: 'line-follower',
    faulty: true,
    fault: '9V PP3 instead of 2S 18650',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG'],
    check: (doc, codes) => codes.includes('PWR_BATTERY_DISCHARGE_RATE') && codes.includes('PWR_VIN_SAG'),
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'battery-9v-pp3');
      return d;
    },
  },
  {
    id: 'pwr-9v-pp3-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: '9V PP3 on obstacle rover',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG'],
    build: () => {
      const d = base('obstacle-rover');
      replacePart(d, 'battery', 'battery-9v-pp3');
      return d;
    },
  },
  {
    id: 'pwr-cap-recommended',
    base: 'line-follower',
    faulty: true,
    fault: 'bulk capacitor removed',
    expect: ['PWR_CAP_RECOMMENDED'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'cap');
      return d;
    },
  },
  {
    id: 'pwr-motors-on-usb-rail',
    base: 'line-follower',
    faulty: true,
    fault: 'motor driver VM fed from the board 5V rail',
    expect: ['PWR_REGULATOR_OVERLOAD', 'PWR_MOTOR_STALL_SAG'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'battery');
      setNetPins(d, 'vin', ['driver.12V', 'uno.5V', 'ir-left.VCC', 'ir-right.VCC', 'cap.PLUS']);
      return d;
    },
  },
  {
    id: 'pwr-pump-on-usb-rail',
    base: 'plant-waterer',
    faulty: true,
    fault: 'pump supplied from the board 5V rail',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'pump-psu');
      setNetPins(d, 'pump-power', ['relay.COM', 'uno.5V', 'soil.VCC', 'relay.VCC', 'lcd.VCC']);
      return d;
    },
  },
  {
    id: 'pwr-9v-pp3-weather',
    base: 'weather-station',
    faulty: false,
    fault: '9V PP3 on a low-current weather station is acceptable (control)',
    build: () => {
      const d = base('weather-station');
      // Weather station is USB powered; adding a 9V battery on VIN would be out of range? 9V is in 7-12V,
      // and current is tiny, so this should stay clean.
      addComponent(d, 'battery', 'battery-9v-pp3', [0, -110, 0], '9V battery');
      addNet(d, 'vin', 'power', ['battery.PLUS', 'uno.VIN']);
      d.nets['gnd'].connections.push({ componentId: 'battery', pinId: 'MINUS' });
      return d;
    },
  },


  // ── ESP32 faults ──
  {
    id: 'erc-esp32-strapping-gpio12',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer wired to strapping pin GPIO12',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO12']);
      return d;
    },
  },
  {
    id: 'erc-esp32-input-only',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer driven by input-only GPIO34',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO34']);
      return d;
    },
  },
  {
    id: 'erc-esp32-flash-pin',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'button wired to flash pin GPIO6',
    expect: ['ERC_FLASH_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [70, 20, 0], 'Button');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO6']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      return d;
    },
  },
  {
    id: 'erc-esp32-adc2-wifi-conflict',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'soil analog output on ADC2 pin GPIO4 with Wi-Fi firmware',
    expect: ['ERC_ADC2_WIFI_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'soil', 'soil-moisture-sensor', [-80, -80, 0], 'Soil');
      addNet(d, 'soil-ao', 'signal', ['soil.AO', 'esp32.GPIO4']);
      d.nets['rail-3v3'].connections.push({ componentId: 'soil', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'soil', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-5v-on-3v3-pin',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'HC-SR04 ECHO (5V) wired to 3.3V-only GPIO17',
    expect: ['ERC_5V_ON_3V3_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'sonar', 'hc-sr04', [-75, -80, 0], 'HC-SR04');
      addComponent(d, 'psu', 'usb-power-5v', [-75, -120, 0], '5V supply');
      addNet(d, 'sonar-vcc', 'power', ['sonar.VCC', 'psu.PLUS']);
      addNet(d, 'sonar-trig', 'signal', ['sonar.TRIG', 'esp32.GPIO18']);
      addNet(d, 'sonar-echo', 'signal', ['sonar.ECHO', 'esp32.GPIO17']);
      d.nets['gnd'].connections.push({ componentId: 'sonar', pinId: 'GND' }, { componentId: 'psu', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'pwr-esp32-3v3-overload',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'servo + Wi-Fi burst exceed the 3.3V regulator budget',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'servo', 'sg90-servo', [70, 15, 0], 'Servo');
      addNet(d, 'servo-sig', 'signal', ['servo.SIG', 'esp32.GPIO26']);
      d.nets['rail-3v3'].connections.push({ componentId: 'servo', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'servo', pinId: 'GND' });
      return d;
    },
  },

  // ── Mechanical faults ──
  {
    id: 'mech-collision-motor-driver',
    base: 'line-follower',
    faulty: true,
    fault: 'right motor placed over the driver',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('line-follower');
      move(d, 'motor-right', [40, 80, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-oled-uno',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED placed on top of the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('weather-station');
      move(d, 'oled', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-ultrasonic-uno',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'HC-SR04 placed on top of the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('obstacle-rover');
      move(d, 'ultrasonic', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-oled-servo',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'OLED placed over the servo',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('smart-dustbin');
      move(d, 'oled', [55, -40, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-lcd-uno',
    base: 'plant-waterer',
    faulty: true,
    fault: 'LCD placed over the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('plant-waterer');
      move(d, 'lcd', [0, 0, 0]);
      return d;
    },
  },

  // ── W9-4 Expanded Clean Controls (must produce 0 errors & 0 warnings) ──
  {
    id: 'control-esp32-i2c-bme280-and-oled',
    base: 'esp32-weather-station',
    faulty: false,
    fault: '3.3V BME280 shares ESP32 I2C bus cleanly with OLED (control)',
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'bme', 'bme280-environmental', [0, 45, 0], 'BME280');
      d.nets['rail-3v3'].connections.push({ componentId: 'bme', pinId: 'VCC' });
      d.nets['i2c-sda'].connections.push({ componentId: 'bme', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'bme', pinId: 'SCL' });
      d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'control-esp32-gpio34-input-button',
    base: 'esp32-weather-station',
    faulty: false,
    fault: 'push button read on input-only GPIO34 is valid (control)',
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [75, 25, 0], 'Button');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO34']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      return d;
    },
  },
  {
    id: 'control-esp32-led-with-resistor-gpio27',
    base: 'esp32-blink-button',
    faulty: false,
    fault: 'LED with series 220Ω resistor on GPIO27 (control)',
    build: () => {
      const d = base('esp32-blink-button');
      setNetPins(d, 'led-sig', ['esp32.GPIO27', 'resistor.1']);
      return d;
    },
  },
  {
    id: 'control-uno-i2c-two-distinct-addresses',
    base: 'weather-station',
    faulty: false,
    fault: 'OLED (0x3C) and LCD 16x2 (0x27) share I2C cleanly (control)',
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'lcd', 'lcd-16x2-i2c', [120, -40, 0], 'LCD');
      d.nets['i2c-sda'].connections.push({ componentId: 'lcd', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'lcd', pinId: 'SCL' });
      d.nets['rail-5v'].connections.push({ componentId: 'lcd', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'lcd', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'control-uno-led-cathode-resistor',
    base: 'weather-station',
    faulty: false,
    fault: 'LED current-limiting resistor placed on cathode side (control)',
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'gnd', 'led.K');
      setNetPins(d, 'led-sig', ['uno.D13', 'led.A']);
      setNetPins(d, 'led-a', ['led.K', 'resistor.1']);
      d.nets['gnd'].connections.push({ componentId: 'resistor', pinId: '2' });
      return d;
    },
  },
  {
    id: 'control-uno-pwm-servo-d9',
    base: 'smart-dustbin',
    faulty: false,
    fault: 'servo moved to valid hardware PWM pin D9 (control)',
    build: () => {
      const d = base('smart-dustbin');
      setNetPins(d, 'trig', ['uno.D7', 'ultrasonic.TRIG']);
      setNetPins(d, 'servo-sig', ['uno.D9', 'servo.SIG']);
      return d;
    },
  },
  {
    id: 'control-plant-button-d3',
    base: 'plant-waterer',
    faulty: false,
    fault: 'manual button moved to D3 (control)',
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'button-sig', ['button.A', 'uno.D3']);
      return d;
    },
  },
  {
    id: 'control-pico-i2c-bme280',
    base: 'pico-blink-button',
    faulty: false,
    fault: '3.3V BME280 wired to Pico hardware I2C GP4/GP5 (control)',
    build: () => {
      const d = base('pico-blink-button');
      addComponent(d, 'bme', 'bme280-environmental', [0, -50, 0], 'BME280');
      addNet(d, 'rail-3v3', 'power', ['pico.3V3', 'bme.VCC']);
      addNet(d, 'i2c-sda', 'signal', ['pico.GP4', 'bme.SDA']);
      addNet(d, 'i2c-scl', 'signal', ['pico.GP5', 'bme.SCL']);
      d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'control-uno-i2c-bme280-on-3v3',
    base: 'weather-station',
    faulty: false,
    fault: '3.3V BME280 (1 mA) powered cleanly from Uno 3V3 rail (control)',
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'bme', 'bme280-environmental', [0, 50, 0], 'BME280');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'bme.VCC']);
      d.nets['i2c-sda'].connections.push({ componentId: 'bme', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'bme', pinId: 'SCL' });
      d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'control-uno-z-stacked-clearance',
    base: 'weather-station',
    faulty: false,
    fault: 'OLED stacked cleanly at Z=25 mm above Uno with no AABB overlap (control)',
    build: () => {
      const d = base('weather-station');
      move(d, 'oled', [0, 0, 25]);
      return d;
    },
  },
  {
    id: 'control-linefollower-no-ir-right',
    base: 'line-follower',
    faulty: false,
    fault: 'line-follower with only left IR sensor (control)',
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'ir-right');
      return d;
    },
  },
  {
    id: 'control-esp32-weather-no-buzzer',
    base: 'esp32-weather-station',
    faulty: false,
    fault: 'ESP32 weather station without buzzer (control)',
    build: () => {
      const d = base('esp32-weather-station');
      removeComponent(d, 'buzzer');
      return d;
    },
  },
  {
    id: 'control-cad-printable-box',
    base: 'weather-station',
    faulty: false,
    suite: 'cad',
    fault: 'watertight 60×40×15 mm box seated at Z=0 passes DFM (control)',
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(60, 40, 15, 0)),
    build: () => base('weather-station'),
  },
  {
    id: 'control-cad-pack-fits-single-plate',
    base: 'weather-station',
    faulty: false,
    suite: 'cad',
    fault: 'three small parts pack onto one standard-220 plate (control)',
    verify: () =>
      runPackingDiagnostics(
        [
          { id: 'base', sizeMm: [80, 60, 12] },
          { id: 'lid', sizeMm: [80, 60, 6] },
          { id: 'bracket', sizeMm: [40, 30, 20] },
        ],
        { preset: 'standard-220' },
      ),
    build: () => base('weather-station'),
  },

  // ── W9-4 Rail shorts & power-ground shorts ──
  {
    id: 'erc-power-gnd-short-uno-5v',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno 5V rail shorted directly to GND',
    expect: ['ERC_POWER_GROUND_SHORT'],
    build: () => {
      const d = base('weather-station');
      movePinToNet(d, 'rail-5v', 'gnd', 'uno.5V');
      return d;
    },
  },
  {
    id: 'erc-power-gnd-short-uno-3v3',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno 3V3 pin shorted directly to GND',
    expect: ['ERC_POWER_GROUND_SHORT'],
    build: () => {
      const d = base('weather-station');
      d.nets['gnd'].connections.push({ componentId: 'uno', pinId: '3V3' });
      return d;
    },
  },
  {
    id: 'erc-power-gnd-short-esp32-3v3',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 3V3 rail shorted directly to GND',
    expect: ['ERC_POWER_GROUND_SHORT'],
    build: () => {
      const d = base('esp32-weather-station');
      movePinToNet(d, 'rail-3v3', 'gnd', 'esp32.3V3');
      return d;
    },
  },
  {
    id: 'erc-power-gnd-short-pico-3v3',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'Raspberry Pi Pico 3V3 pin shorted to GND',
    expect: ['ERC_POWER_GROUND_SHORT'],
    build: () => {
      const d = base('pico-blink-button');
      d.nets['gnd'].connections.push({ componentId: 'pico', pinId: '3V3' });
      return d;
    },
  },
  {
    id: 'erc-rail-short-uno-5v-3v3',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno 5V and 3V3 rails shorted together',
    expect: ['ERC_RAIL_SHORT'],
    build: () => {
      const d = base('weather-station');
      d.nets['rail-5v'].connections.push({ componentId: 'uno', pinId: '3V3' });
      return d;
    },
  },
  {
    id: 'erc-rail-short-uno-vin-5v',
    base: 'line-follower',
    faulty: true,
    fault: 'Uno VIN and 5V rails shorted together',
    expect: ['ERC_RAIL_SHORT'],
    build: () => {
      const d = base('line-follower');
      movePinToNet(d, 'rail-5v', 'vin', 'uno.5V');
      return d;
    },
  },
  {
    id: 'erc-rail-short-esp32-vin-3v3',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 VIN and 3V3 rails shorted together',
    expect: ['ERC_RAIL_SHORT'],
    build: () => {
      const d = base('esp32-weather-station');
      d.nets['rail-3v3'].connections.push({ componentId: 'esp32', pinId: 'VIN' });
      return d;
    },
  },

  // ── W9-4 ESP32 input-only, strapping, flash, ADC2+Wi-Fi ──
  {
    id: 'erc-esp32-input-only-gpio35-relay',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'relay IN driven by input-only GPIO35',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'relay', 'relay-module-5v', [75, 20, 0], 'Relay');
      addNet(d, 'relay-in', 'signal', ['relay.IN', 'esp32.GPIO35']);
      d.nets['gnd'].connections.push({ componentId: 'relay', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-esp32-input-only-gpio36-buzzer',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer driven by input-only GPIO36',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO36']);
      return d;
    },
  },
  {
    id: 'erc-esp32-input-only-gpio39-servo',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'servo SIG driven by input-only GPIO39',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'servo', 'sg90-servo', [75, 25, 0], 'Servo');
      addNet(d, 'servo-sig', 'signal', ['servo.SIG', 'esp32.GPIO39']);
      d.nets['gnd'].connections.push({ componentId: 'servo', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-esp32-input-only-gpio34-firmware-output',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'firmware configures input-only GPIO34 as OUTPUT',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [75, 25, 0], 'Button');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO34']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      d.firmware.files['bad_dir.ino'] = 'void setup() { pinMode(34, OUTPUT); digitalWrite(34, HIGH); }\nvoid loop() {}\n';
      return d;
    },
  },
  {
    id: 'erc-esp32-strapping-gpio0',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'push button wired to boot strapping pin GPIO0',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [75, 25, 0], 'BootBtn');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO0']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      return d;
    },
  },
  {
    id: 'erc-esp32-strapping-gpio2',
    base: 'esp32-blink-button',
    faulty: true,
    fault: 'status LED resistor wired to strapping pin GPIO2',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-blink-button');
      setNetPins(d, 'led-sig', ['esp32.GPIO2', 'resistor.1']);
      return d;
    },
  },
  {
    id: 'erc-esp32-strapping-gpio15',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer wired to boot strapping pin GPIO15',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO15']);
      return d;
    },
  },
  {
    id: 'erc-esp32-strapping-gpio5',
    base: 'esp32-blink-button',
    faulty: true,
    fault: 'button wired to boot strapping pin GPIO5',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-blink-button');
      setNetPins(d, 'button-sig', ['esp32.GPIO5', 'button.A']);
      return d;
    },
  },
  {
    id: 'erc-esp32-flash-gpio7',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'push button wired to SPI flash pin GPIO7',
    expect: ['ERC_FLASH_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [75, 25, 0], 'Btn');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO7']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      return d;
    },
  },
  {
    id: 'erc-esp32-flash-gpio11',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer wired to SPI flash pin GPIO11',
    expect: ['ERC_FLASH_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO11']);
      return d;
    },
  },
  {
    id: 'erc-esp32-adc2-gpio2-wifi',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'LDR analog output on ADC2 GPIO2 with Wi-Fi active',
    expect: ['ERC_ADC2_WIFI_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'ldr', 'ldr-module', [-80, -80, 0], 'LDR');
      addNet(d, 'ldr-ao', 'signal', ['ldr.AO', 'esp32.GPIO2']);
      d.nets['rail-3v3'].connections.push({ componentId: 'ldr', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'ldr', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-esp32-adc2-gpio14-wifi',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'soil moisture AO on ADC2 GPIO14 with Wi-Fi active',
    expect: ['ERC_ADC2_WIFI_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'soil', 'soil-moisture-sensor', [-80, -80, 0], 'Soil');
      addNet(d, 'soil-ao', 'signal', ['soil.AO', 'esp32.GPIO14']);
      d.nets['rail-3v3'].connections.push({ componentId: 'soil', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'soil', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-esp32-adc2-gpio25-wifi',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'LDR analog output on ADC2 GPIO25 while WiFi.begin() is present',
    expect: ['ERC_ADC2_WIFI_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      removeComponent(d, 'buzzer');
      delete d.nets['buzzer-sig'];
      addComponent(d, 'ldr', 'ldr-module', [-80, -80, 0], 'LDR');
      addNet(d, 'ldr-ao', 'signal', ['ldr.AO', 'esp32.GPIO25']);
      d.nets['rail-3v3'].connections.push({ componentId: 'ldr', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'ldr', pinId: 'GND' });
      addWifiStub(d);
      return d;
    },
  },

  // ── W9-4 I2C incomplete, wrong pins, short, address collisions ──
  {
    id: 'erc-i2c-incomplete-oled-no-scl',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SCL disconnected (I2C incomplete)',
    expect: ['ERC_I2C_INCOMPLETE'],
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'i2c-scl', 'oled.SCL');
      return d;
    },
  },
  {
    id: 'erc-i2c-incomplete-lcd-no-sda',
    base: 'plant-waterer',
    faulty: true,
    fault: 'LCD SDA disconnected (I2C incomplete)',
    expect: ['ERC_I2C_INCOMPLETE'],
    build: () => {
      const d = base('plant-waterer');
      removePinFromNet(d, 'i2c-sda', 'lcd.SDA');
      return d;
    },
  },
  {
    id: 'erc-i2c-address-collision-two-lcds',
    base: 'plant-waterer',
    faulty: true,
    fault: 'two 16x2 I2C LCDs sharing address 0x27',
    expect: ['ERC_I2C_ADDRESS_COLLISION'],
    build: () => {
      const d = base('plant-waterer');
      addComponent(d, 'lcd2', 'lcd-16x2-i2c', [100, -95, 0], 'LCD 2');
      d.nets['i2c-sda'].connections.push({ componentId: 'lcd2', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'lcd2', pinId: 'SCL' });
      d.nets['rail-5v'].connections.push({ componentId: 'lcd2', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'lcd2', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-i2c-address-collision-lcd16-lcd20',
    base: 'plant-waterer',
    faulty: true,
    fault: '16x2 LCD and 20x4 LCD collide on I2C address 0x27',
    expect: ['ERC_I2C_ADDRESS_COLLISION'],
    build: () => {
      const d = base('plant-waterer');
      addComponent(d, 'lcd20', 'lcd-20x4-i2c', [110, -95, 0], 'LCD 20x4');
      d.nets['i2c-sda'].connections.push({ componentId: 'lcd20', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'lcd20', pinId: 'SCL' });
      d.nets['rail-5v'].connections.push({ componentId: 'lcd20', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'lcd20', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-i2c-esp32-wrong-sda',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 OLED SDA wired to GPIO19 instead of GPIO21',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'i2c-sda', ['oled.SDA', 'esp32.GPIO19']);
      return d;
    },
  },
  {
    id: 'erc-i2c-pico-wrong-scl',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'Pico BME280 SCL wired to GP7 instead of GP5',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('pico-blink-button');
      addComponent(d, 'bme', 'bme280-environmental', [0, -50, 0], 'BME280');
      addNet(d, 'rail-3v3', 'power', ['pico.3V3', 'bme.VCC']);
      addNet(d, 'i2c-sda', 'signal', ['pico.GP4', 'bme.SDA']);
      addNet(d, 'i2c-scl', 'signal', ['pico.GP7', 'bme.SCL']);
      d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-i2c-short-plant-lcd',
    base: 'plant-waterer',
    faulty: true,
    fault: 'LCD SDA and SCL shorted together',
    expect: ['ERC_I2C_SHORT'],
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'i2c-sda', ['lcd.SDA', 'lcd.SCL', 'uno.A4']);
      return d;
    },
  },

  // ── W9-4 UART conflicts ──
  {
    id: 'erc-uart-rx-conflict-d0',
    base: 'plant-waterer',
    faulty: true,
    fault: 'button wired to D0 (RX) while Serial is active',
    expect: ['ERC_UART_CONFLICT'],
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'button-sig', ['button.A', 'uno.D0']);
      addSerialStub(d);
      return d;
    },
  },
  {
    id: 'erc-uart-esp32-tx0-conflict',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 buzzer wired to TX0 while Serial is active',
    expect: ['ERC_UART_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.TX0']);
      addSerialStub(d);
      return d;
    },
  },
  {
    id: 'erc-uart-pico-gp0-conflict',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'Pico buzzer wired to GP0 (UART TX) while Serial is active',
    expect: ['ERC_UART_CONFLICT'],
    build: () => {
      const d = base('pico-blink-button');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'pico.GP0']);
      addSerialStub(d);
      return d;
    },
  },

  // ── W9-4 LED resistor, analog, PWM, voltage mismatch, duplicate pin, misc ERC ──
  {
    id: 'erc-led-no-resistor-pico',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'Pico status LED wired directly to GP15 without resistor',
    expect: ['ERC_LED_NO_RESISTOR'],
    build: () => {
      const d = base('pico-blink-button');
      removeComponent(d, 'resistor');
      delete d.nets['led-a'];
      setNetPins(d, 'led-sig', ['pico.GP15', 'led.A']);
      return d;
    },
  },
  {
    id: 'erc-led-no-resistor-esp32',
    base: 'esp32-blink-button',
    faulty: true,
    fault: 'ESP32 status LED wired directly to GPIO18 without resistor',
    expect: ['ERC_LED_NO_RESISTOR'],
    build: () => {
      const d = base('esp32-blink-button');
      removeComponent(d, 'resistor');
      delete d.nets['led-a'];
      setNetPins(d, 'led-sig', ['esp32.GPIO18', 'led.A']);
      return d;
    },
  },
  {
    id: 'erc-analog-ldr-on-d6',
    base: 'weather-station',
    faulty: true,
    fault: 'LDR analog output wired to digital-only Uno D6',
    expect: ['ERC_ANALOG_REQUIRES_ADC'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'ldr', 'ldr-module', [-80, 40, 0], 'LDR');
      addNet(d, 'ldr-ao', 'signal', ['ldr.AO', 'uno.D6']);
      d.nets['rail-5v'].connections.push({ componentId: 'ldr', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'ldr', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-analog-pico-soil-on-gp10',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'soil analog output wired to non-ADC Pico GP10',
    expect: ['ERC_ANALOG_REQUIRES_ADC'],
    build: () => {
      const d = base('pico-blink-button');
      addComponent(d, 'soil', 'soil-moisture-sensor', [-80, 40, 0], 'Soil');
      addNet(d, 'soil-ao', 'signal', ['soil.AO', 'pico.GP10']);
      d.nets['gnd'].connections.push({ componentId: 'soil', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-voltage-mismatch-lcd-on-3v3',
    base: 'plant-waterer',
    faulty: true,
    fault: '5V LCD powered from Uno 3.3V rail',
    expect: ['ERC_VOLTAGE_MISMATCH'],
    build: () => {
      const d = base('plant-waterer');
      removePinFromNet(d, 'rail-5v', 'lcd.VCC');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'lcd.VCC']);
      return d;
    },
  },
  {
    id: 'erc-voltage-mismatch-hcsr04-on-3v3',
    base: 'esp32-weather-station',
    faulty: true,
    fault: '5V HC-SR04 powered from ESP32 3.3V rail',
    expect: ['ERC_VOLTAGE_MISMATCH'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'sonar', 'hc-sr04', [-80, -85, 0], 'HC-SR04');
      d.nets['rail-3v3'].connections.push({ componentId: 'sonar', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'sonar', pinId: 'GND' });
      addNet(d, 'sonar-trig', 'signal', ['sonar.TRIG', 'esp32.GPIO18']);
      return d;
    },
  },
  {
    id: 'erc-voltage-mismatch-5v-relay-on-9v',
    base: 'plant-waterer',
    faulty: true,
    fault: '5V relay coil powered directly from 9V battery',
    expect: ['ERC_VOLTAGE_MISMATCH'],
    build: () => {
      const d = base('plant-waterer');
      addComponent(d, 'bat9', 'battery-9v-pp3', [95, 50, 0], '9V Battery');
      removePinFromNet(d, 'rail-5v', 'relay.VCC');
      addNet(d, 'bat9-net', 'power', ['bat9.PLUS', 'relay.VCC']);
      d.nets['gnd'].connections.push({ componentId: 'bat9', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'erc-5v-on-3v3-ir-esp32',
    base: 'esp32-weather-station',
    faulty: true,
    fault: '5V IR sensor OUT driving 3.3V ESP32 GPIO17',
    expect: ['ERC_5V_ON_3V3_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'ir', 'ir-line-sensor', [-80, 40, 0], 'IR');
      addComponent(d, 'psu', 'usb-power-5v', [-80, 80, 0], '5V Supply');
      addNet(d, 'ir-vcc', 'power', ['ir.VCC', 'psu.PLUS']);
      addNet(d, 'ir-out', 'signal', ['ir.OUT', 'esp32.GPIO17']);
      d.nets['gnd'].connections.push({ componentId: 'ir', pinId: 'GND' }, { componentId: 'psu', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'erc-pwm-tb6612-pwma',
    base: 'line-follower',
    faulty: true,
    fault: 'TB6612 PWMA wired to non-PWM Uno D4',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'driver', 'tb6612fng-module');
      setNetPins(d, 'vin', ['battery.PLUS', 'driver.VM', 'uno.VIN']);
      setNetPins(d, 'rail-5v', ['uno.5V', 'ir-left.VCC', 'ir-right.VCC', 'cap.PLUS', 'driver.VCC']);
      setNetPins(d, 'ena', ['uno.D4', 'driver.PWMA']);
      setNetPins(d, 'in1', ['uno.D6', 'driver.AIN1']);
      setNetPins(d, 'in2', ['uno.D7', 'driver.AIN2']);
      setNetPins(d, 'enb', ['uno.D9', 'driver.PWMB']);
      setNetPins(d, 'in3', ['uno.D8', 'driver.BIN1']);
      setNetPins(d, 'in4', ['uno.D10', 'driver.BIN2']);
      setNetPins(d, 'm-left-a', ['driver.AO1', 'motor-left.M+']);
      setNetPins(d, 'm-left-b', ['driver.AO2', 'motor-left.M-']);
      setNetPins(d, 'm-right-a', ['driver.BO1', 'motor-right.M+']);
      setNetPins(d, 'm-right-b', ['driver.BO2', 'motor-right.M-']);
      return d;
    },
  },
  {
    id: 'erc-pwm-dustbin-servo',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'L298N motor driver ENA wired to non-PWM D4 on Uno',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('smart-dustbin');
      addComponent(d, 'driver', 'l298n-module', [-55, -20, 0], 'L298N');
      addNet(d, 'drv-ena', 'signal', ['uno.D4', 'driver.ENA']);
      return d;
    },
  },
  {
    id: 'erc-pin-in-two-nets-oled-sda',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SDA duplicated into both i2c-sda and gnd nets',
    expect: ['ERC_PIN_IN_MULTIPLE_NETS'],
    build: () => {
      const d = base('weather-station');
      d.nets['gnd'].connections.push({ componentId: 'oled', pinId: 'SDA' });
      return d;
    },
  },
  {
    id: 'erc-duplicate-board-pin-short-esp32',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 GPIO16 and GPIO25 shorted on one net',
    expect: ['ERC_BOARD_PIN_SHORT'],
    build: () => {
      const d = base('esp32-weather-station');
      movePinToNet(d, 'buzzer-sig', 'dht-data', 'esp32.GPIO25');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-lcd',
    base: 'plant-waterer',
    faulty: true,
    fault: 'LCD ground removed from common GND',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('plant-waterer');
      removePinFromNet(d, 'gnd', 'lcd.GND');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-ultrasonic',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'HC-SR04 ground removed from common GND',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('smart-dustbin');
      removePinFromNet(d, 'gnd', 'ultrasonic.GND');
      return d;
    },
  },
  {
    id: 'erc-gpio-pump-direct',
    base: 'plant-waterer',
    faulty: true,
    fault: 'water pump wired directly to Uno D7',
    expect: ['ERC_GPIO_OVERLOAD'],
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'pump-switched', ['uno.D7', 'pump.PLUS']);
      return d;
    },
  },
  {
    id: 'erc-output-conflict-dht-ir',
    base: 'line-follower',
    faulty: true,
    fault: 'two IR outputs tied directly together on one net',
    expect: ['ERC_OUTPUT_CONFLICT'],
    build: () => {
      const d = base('line-follower');
      movePinToNet(d, 'ir-left-out', 'ir-right-out', 'ir-left.OUT');
      return d;
    },
  },
  {
    id: 'erc-multiple-sources-two-usb-psus',
    base: 'plant-waterer',
    faulty: true,
    fault: 'two USB 5V power supplies tied in parallel',
    expect: ['ERC_MULTIPLE_POWER_SOURCES'],
    build: () => {
      const d = base('plant-waterer');
      addComponent(d, 'pump-psu2', 'usb-power-5v', [-110, 15, 0], 'PSU 2');
      d.nets['pump-power'].connections.push({ componentId: 'pump-psu2', pinId: 'PLUS' });
      d.nets['gnd'].connections.push({ componentId: 'pump-psu2', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'erc-vin-range-lipo-1s-uno',
    base: 'line-follower',
    faulty: true,
    fault: '1S LiPo (4.2 V) on Uno VIN below 7 V minimum',
    expect: ['ERC_VIN_RANGE'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'lipo-battery-3v7');
      return d;
    },
  },
  {
    id: 'erc-unconnected-power-soil',
    base: 'plant-waterer',
    faulty: true,
    fault: 'soil moisture sensor VCC left unconnected',
    expect: ['ERC_UNCONNECTED_POWER'],
    build: () => {
      const d = base('plant-waterer');
      removePinFromNet(d, 'rail-5v', 'soil.VCC');
      return d;
    },
  },
  {
    id: 'erc-wire-not-in-net-buzzer',
    base: 'weather-station',
    faulty: true,
    fault: 'wire endpoint references pin outside its net',
    expect: ['ERC_WIRE_NOT_IN_NET'],
    build: () => {
      const d = base('weather-station');
      d.wires['bogus-buzzer'] = {
        id: 'bogus-buzzer',
        netId: 'buzzer-sig',
        from: { componentId: 'buzzer', pinId: 'PLUS' },
        to: { componentId: 'uno', pinId: 'D10' },
      };
      return d;
    },
  },
  {
    id: 'erc-unknown-part-actuator',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'unknown actuator part id',
    expect: ['ERC_UNKNOWN_PART'],
    build: () => {
      const d = base('smart-dustbin');
      d.components.servo.partId = 'sg99-hyper-servo';
      return d;
    },
  },
  {
    id: 'erc-no-motor-driver-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'obstacle rover L298N driver removed',
    expect: ['ERC_NO_MOTOR_DRIVER'],
    build: () => {
      const d = base('obstacle-rover');
      removeComponent(d, 'driver');
      return d;
    },
  },

  // ── W9-4 Expanded Power faults (brownout, discharge, 5V & 3.3V overload, motor sag) ──
  {
    id: 'pwr-brownout-lipo-1s-rover',
    base: 'line-follower',
    faulty: true,
    fault: '1S LiPo (4.2 V) feeding Uno VIN drops rail below regulator regulation',
    expect: ['PWR_VIN_SAG', 'PWR_REGULATOR_DROPOUT', 'PWR_MOTOR_STALL_SAG'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'lipo-battery-3v7');
      return d;
    },
  },
  {
    id: 'pwr-brownout-risk-9v-two-motors-mg996r',
    base: 'obstacle-rover',
    faulty: true,
    fault: '9V PP3 supplying VIN with motors + MG996R servo collapses 5V rail below brownout threshold',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG', 'PWR_BROWNOUT_RISK'],
    build: () => {
      const d = base('obstacle-rover');
      replacePart(d, 'battery', 'battery-9v-pp3');
      replacePart(d, 'servo', 'mg996r-servo');
      return d;
    },
  },
  {
    id: 'pwr-brownout-4xaa-rover-stall',
    base: 'line-follower',
    faulty: true,
    fault: '4xAA pack (6 V) sags under motor stall below VIN minimum',
    expect: ['PWR_VIN_SAG', 'PWR_MOTOR_STALL_SAG'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'battery-4xaa');
      return d;
    },
  },
  {
    id: 'pwr-battery-discharge-9v-mg996r-dustbin',
    base: 'smart-dustbin',
    faulty: true,
    fault: '9V PP3 on VIN overloaded by MG996R 2.5 A servo stall on Uno 5V rail',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('smart-dustbin');
      replacePart(d, 'servo', 'mg996r-servo');
      replacePart(d, 'battery', 'battery-9v-pp3');
      delete d.components['buck'];
      delete d.components['cap'];
      delete d.nets['servo-5v'];
      setNetPins(d, 'vin', ['battery.PLUS', 'uno.VIN']);
      d.nets['rail-5v'].connections.push({ componentId: 'servo', pinId: 'VCC' });
      d.nets['gnd'].connections = d.nets['gnd'].connections.filter(
        (c) => c.componentId !== 'buck' && c.componentId !== 'cap',
      );
      return d;
    },
  },
  {
    id: 'pwr-3v3-uno-overload-lora',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno 3.3V FTDI rail (~50 mA limit) overloaded by SX1278 LoRa module (120 mA)',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'lora', 'lora-sx1278-module', [-80, 45, 0], 'LoRa');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'lora.3V3']);
      d.nets['gnd'].connections.push({ componentId: 'lora', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'pwr-3v3-uno-overload-esp01',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno 3.3V FTDI rail (~50 mA limit) overloaded by ESP-01 Wi-Fi module (80 mA)',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'wifi', 'esp-01-wifi', [-80, 45, 0], 'ESP-01');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'wifi.VCC']);
      d.nets['gnd'].connections.push({ componentId: 'wifi', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'pwr-3v3-esp32-overload-mg996r',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'ESP32 3.3V regulator overloaded by MG996R servo + Wi-Fi burst',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'servo', 'mg996r-servo', [80, 20, 0], 'MG996R');
      addNet(d, 'servo-sig', 'signal', ['servo.SIG', 'esp32.GPIO26']);
      d.nets['rail-3v3'].connections.push({ componentId: 'servo', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'servo', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'pwr-3v3-pico-overload-ws2812b',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'Pico 3.3V rail (300 mA max) overloaded by 8-pixel WS2812B strip (480 mA)',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('pico-blink-button');
      addComponent(d, 'strip', 'ws2812b-led-strip', [0, 50, 0], 'LED Strip');
      addNet(d, 'rail-3v3', 'power', ['pico.3V3', 'strip.5V']);
      addNet(d, 'strip-din', 'signal', ['pico.GP12', 'strip.DIN']);
      d.nets['gnd'].connections.push({ componentId: 'strip', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'pwr-5v-usb-overload-ws2812b-weather',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno USB 5V rail (500 mA) overloaded by WS2812B strip + OLED + buzzer',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'strip', 'ws2812b-led-strip', [0, 55, 0], 'LED Strip');
      d.nets['rail-5v'].connections.push({ componentId: 'strip', pinId: '5V' });
      addNet(d, 'strip-din', 'signal', ['uno.D9', 'strip.DIN']);
      d.nets['gnd'].connections.push({ componentId: 'strip', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'pwr-5v-usb-overload-mg996r-dustbin',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'Uno USB 5V rail overloaded by MG996R servo stall current',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('smart-dustbin');
      replacePart(d, 'servo', 'mg996r-servo');
      delete d.components['battery'];
      delete d.components['buck'];
      delete d.components['cap'];
      delete d.nets['vin'];
      delete d.nets['servo-5v'];
      d.nets['rail-5v'].connections.push({ componentId: 'servo', pinId: 'VCC' });
      d.nets['gnd'].connections = d.nets['gnd'].connections.filter(
        (c) => c.componentId !== 'battery' && c.componentId !== 'buck' && c.componentId !== 'cap',
      );
      return d;
    },
  },
  {
    id: 'pwr-5v-usb-overload-four-max7219',
    base: 'weather-station',
    faulty: true,
    fault: 'Uno USB 5V rail overloaded by four MAX7219 LED matrices (480 mA + MCU + OLED)',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      for (let i = 1; i <= 4; i++) {
        addComponent(d, `mat${i}`, 'max7219-led-matrix', [-90 + i * 55, 55, 0], `Matrix ${i}`);
        d.nets['rail-5v'].connections.push({ componentId: `mat${i}`, pinId: 'VCC' });
        d.nets['gnd'].connections.push({ componentId: `mat${i}`, pinId: 'GND' });
      }
      return d;
    },
  },
  {
    id: 'pwr-5v-vin-overload-servo-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'VIN-fed Uno 5V regulator overloaded by MG996R servo',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('obstacle-rover');
      replacePart(d, 'servo', 'mg996r-servo');
      return d;
    },
  },
  {
    id: 'pwr-cap-recommended-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'obstacle rover bulk capacitor removed',
    expect: ['PWR_CAP_RECOMMENDED'],
    build: () => {
      const d = base('obstacle-rover');
      removeComponent(d, 'cap');
      return d;
    },
  },
  {
    id: 'pwr-motor-stall-sag-usb-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'obstacle rover motor driver fed from USB 5V rail sags motors under stall',
    expect: ['PWR_REGULATOR_OVERLOAD', 'PWR_MOTOR_STALL_SAG'],
    build: () => {
      const d = base('obstacle-rover');
      removeComponent(d, 'battery');
      setNetPins(d, 'vin', ['driver.12V', 'uno.5V', 'ultrasonic.VCC', 'servo.VCC', 'cap.PLUS']);
      return d;
    },
  },

  // ── W9-4 Expanded Mechanical AABB Collisions (`verifyProject`) ──
  {
    id: 'mech-collision-ir-sensors',
    base: 'line-follower',
    faulty: true,
    fault: 'left IR sensor overlaps right IR sensor',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('line-follower');
      move(d, 'ir-left', [30, -60, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-motors',
    base: 'line-follower',
    faulty: true,
    fault: 'left TT motor overlaps right TT motor',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('line-follower');
      move(d, 'motor-left', [55, 125, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-battery-uno',
    base: 'line-follower',
    faulty: true,
    fault: '2S 18650 battery pack overlaps Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('line-follower');
      move(d, 'battery', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-dht-buzzer',
    base: 'weather-station',
    faulty: true,
    fault: 'DHT22 overlaps piezo buzzer',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('weather-station');
      move(d, 'dht', [0, -70, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-pump-relay',
    base: 'plant-waterer',
    faulty: true,
    fault: 'water pump overlaps relay module',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('plant-waterer');
      move(d, 'pump', [50, -45, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-esp32-dht',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'DHT22 overlaps ESP32 DevKit',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('esp32-weather-station');
      move(d, 'dht', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-pico-button',
    base: 'pico-blink-button',
    faulty: true,
    fault: 'push button overlaps Raspberry Pi Pico',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('pico-blink-button');
      move(d, 'button', [0, 0, 0]);
      return d;
    },
  },

  // ── W9-4 Real `@breadbox/cad` DFM & Packing Faults ──
  {
    id: 'mech-cad-floating-part',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'disconnected upper block floating at Z=25 mm above base plate',
    expect: ['DFM_FLOATING_SHELL'],
    verify: () => runMeshDfmDiagnostics(makeFloatingIslandMesh()),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-not-on-bed',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'single watertight enclosure floating 12 mm above Z=0 build plate',
    expect: ['DFM_NOT_ON_BED'],
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(60, 40, 15, 12)),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-overhang-shelf',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'unsupported horizontal T-shelf cap creates severe >45° overhang',
    expect: ['DFM_OVERHANG'],
    verify: () => runMeshDfmDiagnostics(makeOverhangShelfMesh()),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-overhang-l-bracket',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'unsupported 50 mm horizontal cantilever arm triggers overhang warning',
    expect: ['DFM_OVERHANG'],
    verify: () => runMeshDfmDiagnostics(makeLOverhangMesh()),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-bed-out-of-bounds-xy',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: '260×200×10 mm plate exceeds 220×220×250 mm print bed XY footprint',
    expect: ['DFM_BED_TOO_BIG'],
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(260, 200, 10, 0)),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-bed-out-of-bounds-z',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: '40×40×280 mm tower exceeds 250 mm print bed Z height',
    expect: ['DFM_BED_TOO_BIG'],
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(40, 40, 280, 0)),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-non-watertight',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'open-top box mesh missing top face is not watertight',
    expect: ['DFM_NOT_WATERTIGHT'],
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(50, 50, 20, 0, true)),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-thin-wall',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: 'ultra-thin 0.5 mm plate falls below 1.2 mm printable wall threshold',
    expect: ['DFM_WALL_THIN'],
    verify: () => runMeshDfmDiagnostics(makeBoxMesh(50, 50, 0.5, 0)),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-pack-out-of-bed',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: '250×250×20 mm part exceeds standard-220 print bed footprint',
    expect: ['PACK_OUT_OF_BED'],
    verify: () => runPackingDiagnostics([{ id: 'oversized-chassis', sizeMm: [250, 250, 20] }], { preset: 'standard-220' }),
    build: () => base('weather-station'),
  },
  {
    id: 'mech-cad-pack-height-exceeded',
    base: 'weather-station',
    faulty: true,
    suite: 'cad',
    fault: '50×50×300 mm mast exceeds standard-220 bed Z limit',
    expect: ['PACK_HEIGHT_EXCEEDED'],
    verify: () => runPackingDiagnostics([{ id: 'tall-mast', sizeMm: [50, 50, 300] }], { preset: 'standard-220' }),
    build: () => base('weather-station'),
  },
];
