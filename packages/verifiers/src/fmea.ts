import type {
  ComponentInstance,
  ComponentPackage,
  Diagnostic,
  PartLookup,
  ProjectDoc,
} from '@breadbox/schema';
import { runErc } from './erc.js';
import { simulatePowerBudget, type PowerScenario } from './power.js';
import { buildNetlist, isGroundedThroughBoard, pinKey } from './netlist.js';

export type FmeaCategory = 'power' | 'grounding' | 'short' | 'signal' | 'component';

export type FaultId =
  | 'open_ground'
  | 'power_ground_short'
  | 'floating_sensor_net'
  | 'missing_led_resistor'
  | 'reversed_overvoltage_supply'
  | 'regulator_overload'
  | 'brownout_battery_sag';

export interface FmeaRow {
  faultId: FaultId;
  title: string;
  category: FmeaCategory;
  description: string;
  /** True when the fault scenario could be constructed against the target ProjectDoc. */
  applicable: boolean;
  /** True when the fault injection actually ran through ERC/power verifiers. */
  injected: boolean;
  /** Severity (1-10, 10 = most severe). */
  severity: number;
  /** Occurrence likelihood (1-10, 10 = most frequent). */
  occurrence: number;
  /** Detection score (1-10, AIAG convention: 1 = certain automated detection, 10 = undetectable). */
  detection: number;
  /** Risk Priority Number = severity * occurrence * detection (1-1000). */
  rpn: number;
  /** True when at least one newly triggered expected verifier diagnostic caught the fault. */
  detected: boolean;
  /** Diagnostic codes expected to flag this fault. */
  expectedCodes: string[];
  /** Newly triggered diagnostic codes relative to the un-faulted baseline. */
  triggeredCodes: string[];
  /** Newly triggered diagnostics with full detail. */
  newDiagnostics: Array<{ code: string; severity: Diagnostic['severity']; title: string; message: string }>;
  /** Recommended engineering mitigation. */
  mitigation: string;
  /** Optional note explaining why a fault was skipped or partially applied. */
  note?: string;
}

export interface FmeaSummary {
  projectId: string;
  projectName: string;
  totalScenarios: number;
  applicableScenarios: number;
  detectedScenarios: number;
  undetectedScenarios: number;
  /** Percentage of applicable scenarios detected by automated verifiers (0-100). */
  detectionCoveragePct: number;
  maxRpn: number;
  meanRpn: number;
  baselineErrorCount: number;
  baselineWarningCount: number;
  rows: FmeaRow[];
}

export interface FmeaReport extends FmeaSummary {
  generatedAt: string;
  baselineDiagnostics: Array<{ code: string; severity: Diagnostic['severity']; title: string }>;
}

export interface FmeaOptions {
  /** Subset of fault IDs to execute. Defaults to all 7 standard faults. */
  faultIds?: FaultId[];
  /** Scenarios passed to simulatePowerBudget. */
  scenarios?: PowerScenario[];
  /** Override ISO timestamp for deterministic reports. */
  generatedAt?: string;
}

interface FaultInjectionResult {
  applicable: boolean;
  doc?: ProjectDoc;
  catalog?: PartLookup;
  note?: string;
}

interface FaultDefinition {
  faultId: FaultId;
  title: string;
  category: FmeaCategory;
  description: string;
  severity: number;
  occurrence: number;
  /** Detection score when caught by an error-level verifier diagnostic. */
  detectedErrorScore: number;
  /** Detection score when caught only by warning/info-level verifier diagnostic. */
  detectedWarningScore: number;
  /** Detection score when missed by automated verifiers. */
  undetectedScore: number;
  expectedCodes: string[];
  mitigation: string;
  inject: (doc: ProjectDoc, catalog: PartLookup) => FaultInjectionResult;
}

const DEFAULT_SCENARIOS: PowerScenario[] = ['motor_stall', 'motor_start', 'wifi_burst', 'idle'];

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 10;
  return Math.max(1, Math.min(10, Math.round(value)));
}

function withPartOverride(base: PartLookup, overrides: Record<string, ComponentPackage>): PartLookup {
  return {
    version: base.version,
    get(id: string): ComponentPackage | undefined {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      return base.get(id);
    },
    all(): ComponentPackage[] {
      const existing = base.all();
      const existingIds = new Set(existing.map((p) => p.id));
      const extras = Object.values(overrides).filter((p) => !existingIds.has(p.id));
      return [...existing.map((p) => overrides[p.id] ?? p), ...extras];
    },
  };
}

function removePinFromAllNets(doc: ProjectDoc, componentId: string, pinId: string): void {
  for (const [netId, net] of Object.entries(doc.nets)) {
    const filtered = net.connections.filter(
      (c) => !(c.componentId === componentId && c.pinId === pinId),
    );
    if (filtered.length !== net.connections.length) {
      if (filtered.length === 0) {
        delete doc.nets[netId];
      } else {
        net.connections = filtered;
      }
    }
  }
  for (const [wireId, wire] of Object.entries(doc.wires)) {
    if (
      (wire.from.componentId === componentId && wire.from.pinId === pinId) ||
      (wire.to.componentId === componentId && wire.to.pinId === pinId) ||
      !doc.nets[wire.netId]
    ) {
      delete doc.wires[wireId];
    }
  }
}

function removeComponentCleanly(doc: ProjectDoc, componentId: string): void {
  delete doc.components[componentId];
  for (const [netId, net] of Object.entries(doc.nets)) {
    const filtered = net.connections.filter((c) => c.componentId !== componentId);
    if (filtered.length === 0) {
      delete doc.nets[netId];
    } else {
      net.connections = filtered;
    }
  }
  for (const [wireId, wire] of Object.entries(doc.wires)) {
    if (
      wire.from.componentId === componentId ||
      wire.to.componentId === componentId ||
      !doc.nets[wire.netId]
    ) {
      delete doc.wires[wireId];
    }
  }
  for (const [mateId, mate] of Object.entries(doc.mates)) {
    if (mate.a.componentId === componentId || mate.b.componentId === componentId) {
      delete doc.mates[mateId];
    }
  }
}

function uniqueId(existing: Record<string, unknown>, base: string): string {
  if (!Object.prototype.hasOwnProperty.call(existing, base)) return base;
  let i = 1;
  while (Object.prototype.hasOwnProperty.call(existing, `${base}-${i}`)) i++;
  return `${base}-${i}`;
}

function makeSyntheticPart(
  id: string,
  name: string,
  category: ComponentPackage['category'],
  pins: ComponentPackage['electrical']['pins'],
  typicalCurrentMa: number,
  behavioral?: ComponentPackage['behavioral'],
): ComponentPackage {
  return {
    schemaVersion: '0.1',
    id,
    name,
    category,
    shape: { kind: 'box', size: [10, 10, 10], color: '#888888' },
    mechanical: {
      model: `models/${id}.glb`,
      bbox: [10, 10, 10],
      massGrams: 5,
      frames: [],
    },
    electrical: {
      pins,
      typicalCurrentMa,
    },
    behavioral,
    sourcing: { offers: [] },
  };
}

function addSyntheticComponent(
  doc: ProjectDoc,
  id: string,
  partId: string,
  label: string,
  position: [number, number, number] = [250, 250, 0],
): ComponentInstance {
  const inst: ComponentInstance = {
    id,
    partId,
    label,
    transform: { position, rotation: [0, 0, 0, 1] },
  };
  doc.components[id] = inst;
  return inst;
}

function ensureBoardGroundNet(doc: ProjectDoc, catalog: PartLookup): string | undefined {
  const netlist = buildNetlist(doc, catalog);
  const board = netlist.board;
  if (!board) return undefined;
  const gndNet = netlist.nets.find((n) =>
    n.pins.some((p) => p.boardRules !== undefined && p.pin.role === 'ground'),
  );
  if (gndNet) return gndNet.id;
  const gndPin = board.part.electrical.pins.find((p) => p.role === 'ground');
  if (!gndPin) return undefined;
  const netId = uniqueId(doc.nets, 'fmea-gnd');
  doc.nets[netId] = {
    id: netId,
    kind: 'ground',
    connections: [{ componentId: board.componentId, pinId: gndPin.id }],
  };
  return netId;
}

function ensureBoardMainRailNet(
  doc: ProjectDoc,
  catalog: PartLookup,
): { netId: string; railId: '5V' | '3V3'; railMaxMa: number } | undefined {
  const netlist = buildNetlist(doc, catalog);
  const board = netlist.board;
  if (!board) return undefined;
  const rules = board.rules;
  const preferredRail: '5V' | '3V3' =
    !rules.rails.some((r) => r.id === '5V') && rules.rails.some((r) => r.id === '3V3')
      ? '3V3'
      : '5V';
  const railSpec = rules.rails.find((r) => r.id === preferredRail);
  const railMaxMa = railSpec?.maxMa ?? (preferredRail === '3V3' ? 600 : 500);
  const railPin = board.part.electrical.pins.find(
    (p) => p.role === 'power' && p.rail === preferredRail,
  );
  if (!railPin) return undefined;
  const rp = netlist.pins.get(pinKey({ componentId: board.componentId, pinId: railPin.id }));
  if (rp?.netId) return { netId: rp.netId, railId: preferredRail, railMaxMa };
  const netId = uniqueId(doc.nets, `fmea-rail-${preferredRail.toLowerCase()}`);
  doc.nets[netId] = {
    id: netId,
    kind: 'power',
    connections: [{ componentId: board.componentId, pinId: railPin.id }],
  };
  return { netId, railId: preferredRail, railMaxMa };
}

function findUnusedGpioPin(doc: ProjectDoc, catalog: PartLookup): { componentId: string; pinId: string } | undefined {
  const netlist = buildNetlist(doc, catalog);
  const board = netlist.board;
  if (!board) return undefined;
  const rules = board.rules;
  const reserved = new Set<string>([
    rules.uart.rx,
    rules.uart.tx,
    ...(rules.strappingPins ?? []),
    ...(rules.flashPins ?? []),
    ...(rules.inputOnlyPins ?? []),
  ]);
  const candidates = board.part.electrical.pins.filter(
    (p) => ['gpio', 'pwm', 'adc'].includes(p.role) && !reserved.has(p.id),
  );
  for (const pin of candidates) {
    const rp = netlist.pins.get(pinKey({ componentId: board.componentId, pinId: pin.id }));
    if (rp && !rp.netId) return { componentId: board.componentId, pinId: pin.id };
  }
  return undefined;
}

const FAULT_DEFINITIONS: FaultDefinition[] = [
  {
    faultId: 'open_ground',
    title: 'Open ground connection',
    category: 'grounding',
    description: 'Disconnects a peripheral component ground pin from the board GND reference net.',
    severity: 8,
    occurrence: 6,
    detectedErrorScore: 2,
    detectedWarningScore: 3,
    undetectedScore: 9,
    expectedCodes: ['ERC_MISSING_GROUND'],
    mitigation: 'Verify star/common ground continuity with a multimeter before powering up; use keyed connectors.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      if (!netlist.board) return { applicable: false, note: 'Project has no controller board.' };

      const candidates = Object.entries(doc.components).filter(([cid, comp]) => {
        const part = catalog.get(comp.partId);
        if (!part || part.electrical.boardRules) return false;
        const gndPins = part.electrical.pins.filter((p) => p.role === 'ground');
        if (gndPins.length === 0) return false;
        const otherConnected = part.electrical.pins.some((p) => {
          if (p.role === 'ground') return false;
          return !!netlist.pins.get(pinKey({ componentId: cid, pinId: p.id }))?.netId;
        });
        if (!otherConnected) return false;
        return gndPins.some((gp) => {
          const rp = netlist.pins.get(pinKey({ componentId: cid, pinId: gp.id }));
          return !!rp?.netId && isGroundedThroughBoard(netlist, rp.netId);
        });
      });

      if (candidates.length === 0) {
        return { applicable: false, note: 'No grounded peripheral component with active signal/power pins found.' };
      }

      const [targetId, targetComp] = candidates[0];
      const part = catalog.get(targetComp.partId)!;
      for (const gp of part.electrical.pins.filter((p) => p.role === 'ground')) {
        removePinFromAllNets(doc, targetId, gp.id);
      }
      return { applicable: true, doc, catalog, note: `Disconnected GND on component "${targetId}".` };
    },
  },
  {
    faultId: 'power_ground_short',
    title: 'Power-to-ground short circuit',
    category: 'short',
    description: 'Shorts the board primary power rail (5V or 3V3) directly to the board GND net.',
    severity: 10,
    occurrence: 3,
    detectedErrorScore: 1,
    detectedWarningScore: 3,
    undetectedScore: 10,
    expectedCodes: ['ERC_POWER_GROUND_SHORT'],
    mitigation: 'Perform a resistance check between VCC and GND prior to energizing; include a resettable polyfuse.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      const board = netlist.board;
      if (!board) return { applicable: false, note: 'Project has no controller board.' };
      const gndNetId = ensureBoardGroundNet(doc, catalog);
      const railPin =
        board.part.electrical.pins.find((p) => p.role === 'power' && p.rail === '5V') ??
        board.part.electrical.pins.find((p) => p.role === 'power' && p.rail === '3V3') ??
        board.part.electrical.pins.find((p) => p.role === 'power' && !!p.rail);
      if (!gndNetId || !railPin) {
        return { applicable: false, note: 'Board lacks a ground net or named power rail pin.' };
      }

      removePinFromAllNets(doc, board.componentId, railPin.id);
      if (!doc.nets[gndNetId]) {
        const gndPin = board.part.electrical.pins.find((p) => p.role === 'ground');
        if (!gndPin) return { applicable: false, note: 'Board ground pin unavailable.' };
        doc.nets[gndNetId] = {
          id: gndNetId,
          kind: 'ground',
          connections: [{ componentId: board.componentId, pinId: gndPin.id }],
        };
      }
      doc.nets[gndNetId].connections.push({ componentId: board.componentId, pinId: railPin.id });
      return {
        applicable: true,
        doc,
        catalog,
        note: `Shorted ${board.componentId}.${railPin.id} onto net "${gndNetId}".`,
      };
    },
  },
  {
    faultId: 'floating_sensor_net',
    title: 'Floating sensor / signal net',
    category: 'signal',
    description: 'Disconnects a sensor signal line (preferring analog/I2C before digital) from its MCU pin.',
    severity: 5,
    occurrence: 7,
    detectedErrorScore: 3,
    detectedWarningScore: 4,
    undetectedScore: 8,
    expectedCodes: ['ERC_ANALOG_REQUIRES_ADC', 'ERC_I2C_INCOMPLETE', 'ERC_UNCONNECTED_POWER'],
    mitigation: 'Add pull-up/pull-down resistors on digital inputs, verify continuity, and run automated ERC checks.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      const board = netlist.board;
      if (!board) return { applicable: false, note: 'Project has no controller board.' };

      // 1. Prefer analog_out sensor wired to an ADC pin (triggers ERC_ANALOG_REQUIRES_ADC).
      for (const net of netlist.nets) {
        const analogPin = net.pins.find((p) => !p.boardRules && p.pin.role === 'analog_out');
        const mcuPins = net.pins.filter((p) => p.boardRules);
        if (analogPin && mcuPins.length > 0) {
          for (const mp of mcuPins) removePinFromAllNets(doc, mp.componentId, mp.pin.id);
          return {
            applicable: true,
            doc,
            catalog,
            note: `Floated analog net "${net.id}" from ${analogPin.componentId}.${analogPin.pin.id}.`,
          };
        }
      }

      // 2. Next prefer I2C sensor with both SDA and SCL wired (triggers ERC_I2C_INCOMPLETE).
      for (const [cid, comp] of Object.entries(doc.components)) {
        const part = catalog.get(comp.partId);
        if (!part || part.electrical.boardRules) continue;
        const sda = part.electrical.pins.find((p) => p.role === 'i2c_sda');
        const scl = part.electrical.pins.find((p) => p.role === 'i2c_scl');
        if (!sda || !scl) continue;
        const sdaRp = netlist.pins.get(pinKey({ componentId: cid, pinId: sda.id }));
        const sclRp = netlist.pins.get(pinKey({ componentId: cid, pinId: scl.id }));
        if (sdaRp?.netId && sclRp?.netId) {
          removePinFromAllNets(doc, cid, scl.id);
          return {
            applicable: true,
            doc,
            catalog,
            note: `Disconnected I2C SCL on sensor "${cid}".`,
          };
        }
      }

      // 3. Fallback: disconnect MCU pin on any digital sensor output net.
      for (const net of netlist.nets) {
        const sensorOut = net.pins.find(
          (p) => !p.boardRules && p.part.category === 'sensor' && p.pin.direction === 'out',
        );
        const mcuPins = net.pins.filter((p) => p.boardRules);
        if (sensorOut && mcuPins.length > 0) {
          for (const mp of mcuPins) removePinFromAllNets(doc, mp.componentId, mp.pin.id);
          return {
            applicable: true,
            doc,
            catalog,
            note: `Floated digital sensor net "${net.id}" from ${sensorOut.componentId}.${sensorOut.pin.id}.`,
          };
        }
      }

      return { applicable: false, note: 'No connected sensor signal net found.' };
    },
  },
  {
    faultId: 'missing_led_resistor',
    title: 'Missing LED current-limiting resistor',
    category: 'component',
    description: 'Removes an LED series resistor (or injects an unprotected LED directly on an unused GPIO).',
    severity: 6,
    occurrence: 7,
    detectedErrorScore: 2,
    detectedWarningScore: 3,
    undetectedScore: 8,
    expectedCodes: ['ERC_LED_NO_RESISTOR'],
    mitigation: 'Always place a 220–1000 Ω resistor in series with discrete LEDs driven from MCU GPIOs.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      const board = netlist.board;
      if (!board) return { applicable: false, note: 'Project has no controller board.' };

      // If project already has an LED with a series resistor, bypass/remove the resistor.
      const existingLed = Object.entries(doc.components).find(
        ([, c]) => catalog.get(c.partId)?.behavioral?.kind === 'led',
      );
      if (existingLed) {
        const [ledId] = existingLed;
        const anodeRp = netlist.pins.get(pinKey({ componentId: ledId, pinId: 'A' }));
        const cathodeRp = netlist.pins.get(pinKey({ componentId: ledId, pinId: 'K' }));
        const anodeNet = anodeRp?.netId ? netlist.nets.find((n) => n.id === anodeRp.netId) : undefined;
        const cathodeNet = cathodeRp?.netId ? netlist.nets.find((n) => n.id === cathodeRp.netId) : undefined;

        const anodeRes = anodeNet?.pins.find((p) => p.part.behavioral?.kind === 'resistor');
        const cathodeRes = cathodeNet?.pins.find((p) => p.part.behavioral?.kind === 'resistor');

        if (anodeRes) {
          const otherPinId = anodeRes.pin.id === '1' ? '2' : '1';
          const otherNet = netlist.pins.get(pinKey({ componentId: anodeRes.componentId, pinId: otherPinId }))?.netId;
          removePinFromAllNets(doc, ledId, 'A');
          removeComponentCleanly(doc, anodeRes.componentId);
          if (otherNet && doc.nets[otherNet]) {
            doc.nets[otherNet].connections.push({ componentId: ledId, pinId: 'A' });
          } else {
            const gpio = findUnusedGpioPin(doc, catalog);
            if (!gpio) return { applicable: false, note: 'Could not rewire LED anode directly to a GPIO.' };
            const nid = uniqueId(doc.nets, 'fmea-led-direct');
            doc.nets[nid] = {
              id: nid,
              kind: 'signal',
              connections: [gpio, { componentId: ledId, pinId: 'A' }],
            };
          }
          return {
            applicable: true,
            doc,
            catalog,
            note: `Bypassed anode resistor "${anodeRes.componentId}" on LED "${ledId}".`,
          };
        }

        if (cathodeRes) {
          const gndNetId = ensureBoardGroundNet(doc, catalog);
          removePinFromAllNets(doc, ledId, 'K');
          removeComponentCleanly(doc, cathodeRes.componentId);
          if (gndNetId && doc.nets[gndNetId]) {
            doc.nets[gndNetId].connections.push({ componentId: ledId, pinId: 'K' });
          }
          return {
            applicable: true,
            doc,
            catalog,
            note: `Bypassed cathode resistor "${cathodeRes.componentId}" on LED "${ledId}".`,
          };
        }
      }

      // Otherwise inject a synthetic unprotected LED directly onto an unused GPIO and GND.
      const gpio = findUnusedGpioPin(doc, catalog);
      const gndNetId = ensureBoardGroundNet(doc, catalog);
      if (!gpio || !gndNetId) {
        return { applicable: false, note: 'No unused GPIO pin or ground net available to inject fault LED.' };
      }
      const ledPartId = catalog.get('led-5mm') ? 'led-5mm' : 'fmea-fault-led';
      const activeCatalog =
        ledPartId === 'led-5mm'
          ? catalog
          : withPartOverride(catalog, {
              'fmea-fault-led': makeSyntheticPart(
                'fmea-fault-led',
                'Fault LED 5mm',
                'display',
                [
                  { id: 'A', position: [-2, 0, 0], normal: [0, 0, 1], role: 'other', direction: 'in', voltageDomain: 5, maxCurrentMa: 20 },
                  { id: 'K', position: [2, 0, 0], normal: [0, 0, 1], role: 'other', direction: 'in', voltageDomain: 5, maxCurrentMa: 20 },
                ],
                15,
                { kind: 'led', params: { forwardV: 2.0, currentMa: 15 } },
              ),
            });

      const ledId = uniqueId(doc.components, 'fmea-led');
      addSyntheticComponent(doc, ledId, ledPartId, 'Fault-Injected LED', [260, 260, 0]);
      const sigNetId = uniqueId(doc.nets, 'fmea-led-sig');
      doc.nets[sigNetId] = {
        id: sigNetId,
        kind: 'signal',
        connections: [gpio, { componentId: ledId, pinId: 'A' }],
      };
      doc.nets[gndNetId].connections.push({ componentId: ledId, pinId: 'K' });
      return {
        applicable: true,
        doc,
        catalog: activeCatalog,
        note: `Injected unprotected LED "${ledId}" directly on ${gpio.componentId}.${gpio.pinId}.`,
      };
    },
  },
  {
    faultId: 'reversed_overvoltage_supply',
    title: 'Reversed / overvoltage supply',
    category: 'power',
    description: 'Applies an out-of-range overvoltage supply (18 V) to the board VIN input rail (analogous to wrong adapter / miswired supply).',
    severity: 9,
    occurrence: 3,
    detectedErrorScore: 2,
    detectedWarningScore: 3,
    undetectedScore: 9,
    expectedCodes: ['ERC_VIN_RANGE', 'PWR_VIN_RANGE', 'ERC_VOLTAGE_MISMATCH'],
    mitigation: 'Add reverse-polarity MOSFET/Schottky protection, TVS diode clamping, and keyed power connectors.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      const board = netlist.board;
      if (!board) return { applicable: false, note: 'Project has no controller board.' };
      const vinPin = board.part.electrical.pins.find((p) => p.role === 'power' && p.rail === 'VIN');
      const vinRail = board.rules.rails.find((r) => r.id === 'VIN');
      if (!vinPin || !vinRail) {
        return { applicable: false, note: 'Board has no VIN regulator input pin to inject overvoltage.' };
      }

      const overV = Math.max(18, (vinRail.maxV ?? 12) + 6);
      const faultPartId = 'fmea-overvoltage-supply';
      const faultPart = makeSyntheticPart(
        faultPartId,
        `Overvoltage Supply (${overV}V)`,
        'power',
        [
          { id: 'PLUS', position: [-5, 0, 0], normal: [0, 0, 1], role: 'power', direction: 'power', voltageDomain: overV, rail: 'VIN' },
          { id: 'MINUS', position: [5, 0, 0], normal: [0, 0, 1], role: 'ground', direction: 'power', voltageDomain: 0 },
        ],
        0,
        {
          kind: 'power_source',
          params: { chemistry: 'fault', vocV: overV, rintOhm: 0.2, maxDischargeA: 2.0, nominalV: overV },
        },
      );
      const faultCatalog = withPartOverride(catalog, { [faultPartId]: faultPart });

      const vinRp = netlist.pins.get(pinKey({ componentId: board.componentId, pinId: vinPin.id }));
      const vinNet = vinRp?.netId ? netlist.nets.find((n) => n.id === vinRp.netId) : undefined;
      const existingSrc = vinNet?.pins.find(
        (p) => p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power',
      );
      if (existingSrc) {
        doc.components[existingSrc.componentId].partId = faultPartId;
        return {
          applicable: true,
          doc,
          catalog: faultCatalog,
          note: `Replaced VIN power source "${existingSrc.componentId}" with ${overV} V overvoltage supply.`,
        };
      }

      const gndNetId = ensureBoardGroundNet(doc, catalog);
      if (!gndNetId) return { applicable: false, note: 'Board ground net unavailable.' };
      const srcId = uniqueId(doc.components, 'fmea-ov-supply');
      addSyntheticComponent(doc, srcId, faultPartId, `${overV}V Fault Supply`, [270, 270, 0]);
      if (vinRp?.netId && doc.nets[vinRp.netId]) {
        doc.nets[vinRp.netId].connections.push({ componentId: srcId, pinId: 'PLUS' });
      } else {
        const netId = uniqueId(doc.nets, 'fmea-vin-ov');
        doc.nets[netId] = {
          id: netId,
          kind: 'power',
          connections: [
            { componentId: board.componentId, pinId: vinPin.id },
            { componentId: srcId, pinId: 'PLUS' },
          ],
        };
      }
      doc.nets[gndNetId].connections.push({ componentId: srcId, pinId: 'MINUS' });
      return {
        applicable: true,
        doc,
        catalog: faultCatalog,
        note: `Attached ${overV} V overvoltage supply "${srcId}" to ${board.componentId}.${vinPin.id}.`,
      };
    },
  },
  {
    faultId: 'regulator_overload',
    title: 'Onboard regulator overload',
    category: 'power',
    description: 'Places an excessive continuous current draw onto the board primary regulated rail (5V or 3V3).',
    severity: 8,
    occurrence: 5,
    detectedErrorScore: 2,
    detectedWarningScore: 3,
    undetectedScore: 9,
    expectedCodes: ['PWR_REGULATOR_OVERLOAD'],
    mitigation: 'Power servos, motors, and high-draw modules from a dedicated buck converter rated above peak stall current.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const rail = ensureBoardMainRailNet(doc, catalog);
      const gndNetId = ensureBoardGroundNet(doc, catalog);
      if (!rail || !gndNetId) {
        return { applicable: false, note: 'Board primary power rail or ground net unavailable.' };
      }

      const overloadMa = Math.max(rail.railMaxMa + 350, 900);
      const loadPartId = 'fmea-overload-load';
      const loadPart = makeSyntheticPart(
        loadPartId,
        `Overload Test Load (${overloadMa}mA)`,
        'sensor',
        [
          { id: 'VCC', position: [-5, 0, 0], normal: [0, 0, 1], role: 'power', direction: 'power', voltageDomain: rail.railId === '3V3' ? 3.3 : 5, rail: rail.railId },
          { id: 'GND', position: [5, 0, 0], normal: [0, 0, 1], role: 'ground', direction: 'power', voltageDomain: 0 },
        ],
        overloadMa,
        { kind: 'analog_sensor', params: {} },
      );
      const faultCatalog = withPartOverride(catalog, { [loadPartId]: loadPart });

      const loadId = uniqueId(doc.components, 'fmea-overload');
      addSyntheticComponent(doc, loadId, loadPartId, 'Fault Overload', [280, 280, 0]);
      doc.nets[rail.netId].connections.push({ componentId: loadId, pinId: 'VCC' });
      doc.nets[gndNetId].connections.push({ componentId: loadId, pinId: 'GND' });
      return {
        applicable: true,
        doc,
        catalog: faultCatalog,
        note: `Injected ${overloadMa} mA load "${loadId}" onto board ${rail.railId} rail (limit ${rail.railMaxMa} mA).`,
      };
    },
  },
  {
    faultId: 'brownout_battery_sag',
    title: 'Brownout battery voltage sag',
    category: 'power',
    description: 'Replaces (or attaches) a high-internal-resistance depleted battery feeding VIN so load current collapses the MCU rail below brownout threshold.',
    severity: 8,
    occurrence: 6,
    detectedErrorScore: 2,
    detectedWarningScore: 3,
    undetectedScore: 9,
    expectedCodes: ['PWR_BROWNOUT_RISK', 'PWR_VIN_SAG', 'PWR_REGULATOR_DROPOUT', 'PWR_BATTERY_DISCHARGE_RATE'],
    mitigation: 'Use low-ESR lithium packs (e.g., 2S 18650), add 470–1000 µF bulk capacitance, and separate motor power from logic power.',
    inject(baseDoc, catalog) {
      const doc = structuredClone(baseDoc);
      const netlist = buildNetlist(doc, catalog);
      const board = netlist.board;
      if (!board) return { applicable: false, note: 'Project has no controller board.' };
      const vinPin = board.part.electrical.pins.find((p) => p.role === 'power' && p.rail === 'VIN');
      if (!vinPin) return { applicable: false, note: 'Board has no VIN input pin for brownout battery sag injection.' };

      const faultPartId = 'fmea-sagging-battery';
      const faultPart = makeSyntheticPart(
        faultPartId,
        'Depleted High-ESR Battery',
        'power',
        [
          { id: 'PLUS', position: [-5, 0, 0], normal: [0, 0, 1], role: 'power', direction: 'power', voltageDomain: 9, rail: 'VIN' },
          { id: 'MINUS', position: [5, 0, 0], normal: [0, 0, 1], role: 'ground', direction: 'power', voltageDomain: 0 },
        ],
        0,
        {
          kind: 'power_source',
          params: { chemistry: 'alkaline-depleted', vocV: 4.0, rintOhm: 10.0, maxDischargeA: 0.2, nominalV: 9 },
        },
      );
      const faultCatalog = withPartOverride(catalog, { [faultPartId]: faultPart });

      const vinRp = netlist.pins.get(pinKey({ componentId: board.componentId, pinId: vinPin.id }));
      const vinNet = vinRp?.netId ? netlist.nets.find((n) => n.id === vinRp.netId) : undefined;
      const existingSrc = vinNet?.pins.find(
        (p) => p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power',
      );
      if (existingSrc) {
        doc.components[existingSrc.componentId].partId = faultPartId;
        return {
          applicable: true,
          doc,
          catalog: faultCatalog,
          note: `Degraded VIN source "${existingSrc.componentId}" to 4.0 V / 10 Ω depleted pack.`,
        };
      }

      const gndNetId = ensureBoardGroundNet(doc, catalog);
      if (!gndNetId) return { applicable: false, note: 'Board ground net unavailable.' };
      const srcId = uniqueId(doc.components, 'fmea-sag-batt');
      addSyntheticComponent(doc, srcId, faultPartId, 'Depleted Fault Battery', [290, 290, 0]);
      if (vinRp?.netId && doc.nets[vinRp.netId]) {
        doc.nets[vinRp.netId].connections.push({ componentId: srcId, pinId: 'PLUS' });
      } else {
        const netId = uniqueId(doc.nets, 'fmea-vin-sag');
        doc.nets[netId] = {
          id: netId,
          kind: 'power',
          connections: [
            { componentId: board.componentId, pinId: vinPin.id },
            { componentId: srcId, pinId: 'PLUS' },
          ],
        };
      }
      doc.nets[gndNetId].connections.push({ componentId: srcId, pinId: 'MINUS' });
      return {
        applicable: true,
        doc,
        catalog: faultCatalog,
        note: `Attached depleted 4.0 V / 10 Ω battery "${srcId}" to ${board.componentId}.${vinPin.id}.`,
      };
    },
  },
];

function collectAllDiagnostics(
  doc: ProjectDoc,
  catalog: PartLookup,
  scenarios: PowerScenario[],
): Diagnostic[] {
  const erc = runErc(doc, catalog);
  const power = simulatePowerBudget(doc, catalog, scenarios);
  return [...erc, ...power.diagnostics];
}

function countByCode(diags: Diagnostic[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const d of diags) {
    counts.set(d.code, (counts.get(d.code) ?? 0) + 1);
  }
  return counts;
}

function diffDiagnostics(baseline: Diagnostic[], faulted: Diagnostic[]): Diagnostic[] {
  const baseCounts = countByCode(baseline);
  const seen = new Map<string, number>();
  const added: Diagnostic[] = [];
  for (const d of faulted) {
    const n = (seen.get(d.code) ?? 0) + 1;
    seen.set(d.code, n);
    if (n > (baseCounts.get(d.code) ?? 0)) {
      added.push(d);
    }
  }
  return added;
}

/**
 * Runs a deterministic, non-mutating fault-injection FMEA matrix over a ProjectDoc
 * using the real ERC and power-budget verifiers.
 */
export function runFmeaMatrix(
  doc: ProjectDoc,
  catalog: PartLookup,
  options: FmeaOptions = {},
): FmeaReport {
  const scenarios = options.scenarios ?? DEFAULT_SCENARIOS;
  const selectedIds = options.faultIds ? new Set<FaultId>(options.faultIds) : undefined;
  const defs = selectedIds
    ? FAULT_DEFINITIONS.filter((def) => selectedIds.has(def.faultId))
    : FAULT_DEFINITIONS;

  // Run baseline on a deep clone so caller's ProjectDoc can never be mutated.
  const baselineDoc = structuredClone(doc);
  const baselineDiags = collectAllDiagnostics(baselineDoc, catalog, scenarios);
  const baselineErrorCount = baselineDiags.filter((d) => d.severity === 'error').length;
  const baselineWarningCount = baselineDiags.filter((d) => d.severity === 'warning').length;

  const rows: FmeaRow[] = [];

  for (const def of defs) {
    const injection = def.inject(baselineDoc, catalog);
    if (!injection.applicable || !injection.doc || !injection.catalog) {
      const severity = clampScore(def.severity);
      const occurrence = clampScore(def.occurrence);
      const detection = clampScore(def.undetectedScore);
      rows.push({
        faultId: def.faultId,
        title: def.title,
        category: def.category,
        description: def.description,
        applicable: false,
        injected: false,
        severity,
        occurrence,
        detection,
        rpn: severity * occurrence * detection,
        detected: false,
        expectedCodes: [...def.expectedCodes],
        triggeredCodes: [],
        newDiagnostics: [],
        mitigation: def.mitigation,
        note: injection.note,
      });
      continue;
    }

    const faultedDiags = collectAllDiagnostics(injection.doc, injection.catalog, scenarios);
    const newlyTriggered = diffDiagnostics(baselineDiags, faultedDiags);
    const triggeredCodes = [...new Set(newlyTriggered.map((d) => d.code))].sort();
    const matched = newlyTriggered.filter((d) => def.expectedCodes.includes(d.code));
    const detected = matched.length > 0;
    const hasErrorMatch = matched.some((d) => d.severity === 'error');

    const severity = clampScore(def.severity);
    const occurrence = clampScore(def.occurrence);
    const detection = clampScore(
      detected
        ? hasErrorMatch
          ? def.detectedErrorScore
          : def.detectedWarningScore
        : def.undetectedScore,
    );

    rows.push({
      faultId: def.faultId,
      title: def.title,
      category: def.category,
      description: def.description,
      applicable: true,
      injected: true,
      severity,
      occurrence,
      detection,
      rpn: severity * occurrence * detection,
      detected,
      expectedCodes: [...def.expectedCodes],
      triggeredCodes,
      newDiagnostics: newlyTriggered.map((d) => ({
        code: d.code,
        severity: d.severity,
        title: d.title,
        message: d.message,
      })),
      mitigation: def.mitigation,
      note: injection.note,
    });
  }

  const applicableRows = rows.filter((r) => r.applicable);
  const detectedScenarios = applicableRows.filter((r) => r.detected).length;
  const undetectedScenarios = applicableRows.length - detectedScenarios;
  const detectionCoveragePct =
    applicableRows.length === 0
      ? 0
      : Math.round((detectedScenarios / applicableRows.length) * 1000) / 10;

  const rpnSource = applicableRows.length > 0 ? applicableRows : rows;
  const maxRpn = rpnSource.length === 0 ? 0 : Math.max(...rpnSource.map((r) => r.rpn));
  const meanRpn =
    rpnSource.length === 0
      ? 0
      : Math.round((rpnSource.reduce((acc, r) => acc + r.rpn, 0) / rpnSource.length) * 10) / 10;

  return {
    projectId: baselineDoc.id,
    projectName: baselineDoc.meta.name,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    totalScenarios: rows.length,
    applicableScenarios: applicableRows.length,
    detectedScenarios,
    undetectedScenarios,
    detectionCoveragePct,
    maxRpn,
    meanRpn,
    baselineErrorCount,
    baselineWarningCount,
    baselineDiagnostics: baselineDiags.map((d) => ({
      code: d.code,
      severity: d.severity,
      title: d.title,
    })),
    rows,
  };
}

/** Escapes untrusted strings so Markdown tables and HTML renderers stay safe. */
export function escapeMarkdownText(input: string): string {
  return String(input)
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '&#124;')
    .replace(/`/g, '&#96;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;');
}

/** Formats an FMEA report as safe GitHub-Flavored Markdown. */
export function formatFmeaMarkdown(report: FmeaReport): string {
  const lines: string[] = [];
  lines.push(`# FMEA Fault-Injection Report: ${escapeMarkdownText(report.projectName)}`);
  lines.push('');
  lines.push(`- **Project ID:** ${escapeMarkdownText(report.projectId)}`);
  lines.push(`- **Generated:** ${escapeMarkdownText(report.generatedAt)}`);
  lines.push(`- **Detection Coverage:** ${report.detectionCoveragePct.toFixed(1)}% (${report.detectedScenarios}/${report.applicableScenarios} applicable scenarios)`);
  lines.push(`- **Max RPN:** ${report.maxRpn} | **Mean RPN:** ${report.meanRpn.toFixed(1)}`);
  lines.push(`- **Baseline Issues:** ${report.baselineErrorCount} errors, ${report.baselineWarningCount} warnings`);
  lines.push('');
  lines.push('| Fault ID | Category | S | O | D | RPN | Status | Triggered Codes | Mitigation |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |');

  for (const row of report.rows) {
    const status = !row.applicable ? 'N/A' : row.detected ? 'Detected' : 'Missed';
    const codes = row.triggeredCodes.length > 0
      ? row.triggeredCodes.map((c) => escapeMarkdownText(c)).join(', ')
      : '—';
    lines.push(
      `| ${escapeMarkdownText(row.faultId)} | ${escapeMarkdownText(row.category)} | ${row.severity} | ${row.occurrence} | ${row.detection} | ${row.rpn} | ${status} | ${codes} | ${escapeMarkdownText(row.mitigation)} |`,
    );
  }

  const notes = report.rows.filter((r) => r.note);
  if (notes.length > 0) {
    lines.push('');
    lines.push('## Scenario Notes');
    lines.push('');
    for (const row of notes) {
      lines.push(`- **${escapeMarkdownText(row.faultId)}**: ${escapeMarkdownText(row.note!)}`);
    }
  }

  return lines.join('\n') + '\n';
}

/** Returns a compact, JSON-serializable summary of an FMEA report. */
export function buildFmeaJsonSummary(report: FmeaReport): FmeaSummary {
  return {
    projectId: report.projectId,
    projectName: report.projectName,
    totalScenarios: report.totalScenarios,
    applicableScenarios: report.applicableScenarios,
    detectedScenarios: report.detectedScenarios,
    undetectedScenarios: report.undetectedScenarios,
    detectionCoveragePct: report.detectionCoveragePct,
    maxRpn: report.maxRpn,
    meanRpn: report.meanRpn,
    baselineErrorCount: report.baselineErrorCount,
    baselineWarningCount: report.baselineWarningCount,
    rows: report.rows.map((r) => ({
      ...r,
      expectedCodes: [...r.expectedCodes],
      triggeredCodes: [...r.triggeredCodes],
      newDiagnostics: r.newDiagnostics.map((d) => ({ ...d })),
    })),
  };
}
