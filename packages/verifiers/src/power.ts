import type { Diagnostic, ProjectDoc, PartLookup, ComponentPackage } from '@breadbox/schema';
import { buildNetlist, pinKey, type Netlist, type ResolvedPin } from './netlist.js';
import { sortDiagnostics } from './erc.js';

export type PowerScenario = 'idle' | 'motor_start' | 'motor_stall' | 'wifi_burst';

export interface SourceResult {
  componentId: string;
  name: string;
  vocV: number;
  rintOhm: number;
  currentA: number;
  vUnderLoad: number;
  maxDischargeA: number;
}

export interface PowerResult {
  scenario: PowerScenario;
  sources: SourceResult[];
  rail5V?: { currentMa: number; maxMa: number; voltageV: number; railId?: '5V' | '3V3' };
  diagnostics: Diagnostic[];
}

interface Load {
  componentId: string;
  name: string;
  currentMa: number;
  /** Where the load draws from. */
  supply:
    | { kind: 'rail'; rail: '5V' | '3V3' }
    | { kind: 'source'; componentId: string }
    | { kind: 'unpowered' };
  kind?: string;
  isMotor?: boolean;
}

type JsonPatchOp = { op: 'replace' | 'add' | 'remove'; path: string; value?: unknown };

export type JsonPatchErrorCode = 'INVALID_OPERATION' | 'INVALID_PATH' | 'UNSAFE_PATH';

/** A rejected JSON Patch operation. No changes are made to the input document. */
export class JsonPatchError extends Error {
  constructor(
    public readonly code: JsonPatchErrorCode,
    public readonly path: string,
    public readonly operationIndex: number,
    message: string,
  ) {
    super(message);
    this.name = 'JsonPatchError';
  }
}

const L298_TO_TB6612: Record<string, string> = {
  IN1: 'AIN1',
  IN2: 'AIN2',
  IN3: 'BIN1',
  IN4: 'BIN2',
  ENA: 'PWMA',
  ENB: 'PWMB',
  '12V': 'VM',
  GND: 'GND',
  '5V': 'VCC',
  OUT1: 'AO1',
  OUT2: 'AO2',
  OUT3: 'BO1',
  OUT4: 'BO2',
};

function partKind(p: ComponentPackage | undefined): string | undefined {
  return p?.behavioral?.kind;
}

function loadCurrentMa(part: ComponentPackage, scenario: PowerScenario): number {
  const params = part.behavioral?.params ?? {};
  const num = (k: string, d: number) => {
    const v = params[k];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d;
  };
  const kind = part.behavioral?.kind;
  switch (kind) {
    case 'dc_motor':
      if (scenario === 'motor_stall') return num('stallCurrentA', 0.8) * 1000;
      if (scenario === 'motor_start') return num('stallCurrentA', 0.8) * 0.8 * 1000;
      return num('noLoadCurrentA', 0.15) * 1000;
    case 'pump':
      if (scenario === 'motor_stall') return num('stallCurrentA', 0.6) * 1000;
      if (scenario === 'motor_start') return num('stallCurrentA', 0.6) * 0.8 * 1000;
      return 50;
    case 'servo':
      return scenario === 'idle' ? 20 : num('stallCurrentA', 0.7) * 0.4 * 1000;
    default: {
      const typ = part.electrical.typicalCurrentMa;
      return typeof typ === 'number' && Number.isFinite(typ) && typ >= 0 ? typ : 0;
    }
  }
}

function resolveSupply(
  componentId: string,
  part: ComponentPackage,
  netlist: Netlist,
  catalog: PartLookup,
  depth = 0,
): Load['supply'] {
  if (depth > 5) return { kind: 'unpowered' };
  // Prefer the highest-voltage supply pin (e.g. a motor driver's VM over its 5V logic VCC).
  const powerPins = part.electrical.pins
    .filter((p) => p.role === 'power' && p.direction === 'power' && p.rail !== 'OUT')
    .sort((a, b) => b.voltageDomain - a.voltageDomain);
  for (const p of powerPins) {
    const rp = netlist.pins.get(pinKey({ componentId, pinId: p.id }));
    if (!rp?.netId) continue;
    const net = netlist.nets.find((n) => n.id === rp.netId);
    if (!net) continue;
    // Board rail? (Only 5V and 3V3 are supply rails; VIN is an input to the board regulator.)
    const boardRail = net.pins.find(
      (x) => x.boardRules && x.pin.role === 'power' && (x.pin.rail === '5V' || x.pin.rail === '3V3'),
    );
    if (boardRail) {
      const rail = boardRail.pin.rail === '3V3' ? '3V3' : '5V';
      return { kind: 'rail', rail };
    }
    // Direct power source?
    const src = net.pins.find((x) => partKind(x.part) === 'power_source' && x.pin.role === 'power');
    if (src) return { kind: 'source', componentId: src.componentId };
    // Driver output → trace the driver's supply
    const driverOut = net.pins.find((x) => x.pin.role === 'motor_out');
    if (driverOut) {
      const driverPart = catalog.get(netlist.doc.components[driverOut.componentId]?.partId ?? '');
      if (driverPart) {
        const s = resolveSupply(driverOut.componentId, driverPart, netlist, catalog, depth + 1);
        if (s.kind !== 'unpowered') return s;
      }
    }
    // Relay contact (NO/NC) → trace the relay COM net's supply
    const relayContact = net.pins.find(
      (x) => partKind(x.part) === 'relay' && (x.pin.id === 'NO' || x.pin.id === 'NC'),
    );
    if (relayContact) {
      const relayPart = catalog.get(netlist.doc.components[relayContact.componentId]?.partId ?? '');
      const comPin = relayPart?.electrical.pins.find((pp) => pp.id === 'COM');
      if (comPin) {
        const comRp = netlist.pins.get(pinKey({ componentId: relayContact.componentId, pinId: comPin.id }));
        const comNet = comRp?.netId ? netlist.nets.find((n) => n.id === comRp.netId) : undefined;
        if (comNet) {
          const boardRail = comNet.pins.find(
            (x) => x.boardRules && x.pin.role === 'power' && (x.pin.rail === '5V' || x.pin.rail === '3V3'),
          );
          if (boardRail) return { kind: 'rail', rail: boardRail.pin.rail === '3V3' ? '3V3' : '5V' };
          const src = comNet.pins.find((x) => partKind(x.part) === 'power_source' && x.pin.role === 'power');
          if (src) return { kind: 'source', componentId: src.componentId };
        }
      }
    }
  }
  return { kind: 'unpowered' };
}

export function simulatePowerBudget(
  doc: ProjectDoc,
  catalog: PartLookup,
  scenarios: PowerScenario[] = ['motor_stall', 'motor_start', 'wifi_burst', 'idle'],
): { results: PowerResult[]; diagnostics: Diagnostic[] } {
  const netlist = buildNetlist(doc, catalog);
  const board = netlist.board;
  const rules = board?.rules;
  const mainRailId: '5V' | '3V3' =
    rules && !rules.rails.some((r) => r.id === '5V') && rules.rails.some((r) => r.id === '3V3') ? '3V3' : '5V';
  const mainRailV = mainRailId === '3V3' ? 3.3 : 5;
  const mainRailDropoutV = mainRailId === '3V3' ? 0.6 : 1.0;
  const results: PowerResult[] = [];

  // Identify explicit sources
  const sourceIds = Object.entries(doc.components)
    .filter(([, c]) => partKind(catalog.get(c.partId)) === 'power_source')
    .map(([id]) => id);

  // Which source feeds the board VIN?
  let vinSourceId: string | undefined;
  let board5VSourceId: string | undefined;
  if (board) {
    const vinPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.rail === 'VIN');
    if (vinPin?.netId) {
      const net = netlist.nets.find((n) => n.id === vinPin.netId);
      vinSourceId = net?.pins.find((p) => partKind(p.part) === 'power_source' && p.pin.role === 'power')?.componentId;
    }
    const mainPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.rail === mainRailId);
    if (mainPin?.netId) {
      const net = netlist.nets.find((n) => n.id === mainPin.netId);
      board5VSourceId = net?.pins.find((p) => partKind(p.part) === 'power_source' && p.pin.role === 'power')?.componentId;
    }
  }

  const hasMotor = Object.values(doc.components).some((c) => ['dc_motor', 'pump'].includes(partKind(catalog.get(c.partId)) ?? ''));
  const hasDcMotor = Object.values(doc.components).some((c) => partKind(catalog.get(c.partId)) === 'dc_motor');
  const hasCapacitor = Object.values(doc.components).some((c) => partKind(catalog.get(c.partId)) === 'capacitor');
  const l298 = Object.entries(doc.components).find(([, c]) => c.partId === 'l298n-module');
  const nineVolt = sourceIds.find((id) => doc.components[id].partId === 'battery-9v-pp3');

  for (const scenario of scenarios) {
    const diagnostics: Diagnostic[] = [];
    const loads: Load[] = [];

    // Board MCU draw (not for boards whose USB is absent and VIN absent → still count if board exists)
    if (board) {
      const params = board.part.behavioral?.params ?? {};
      const idle = typeof params.idleMa === 'number' && Number.isFinite(params.idleMa) && params.idleMa >= 0 ? params.idleMa : 50;
      const burst = typeof params.burstMa === 'number' && Number.isFinite(params.burstMa) && params.burstMa >= 0 ? params.burstMa : 80;
      const mcuMa = scenario === 'wifi_burst' ? burst : idle;
      let supply: Load['supply'];
      if (vinSourceId) supply = { kind: 'source', componentId: vinSourceId };
      else if (board5VSourceId) supply = { kind: 'source', componentId: board5VSourceId };
      else supply = { kind: 'rail', rail: mainRailId };
      loads.push({ componentId: board.componentId, name: board.part.name, currentMa: mcuMa, supply, kind: 'mcu_board' });
    }

    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      if (!part) continue;
      const kind = part.behavioral?.kind;
      if (!kind || ['power_source', 'capacitor', 'mechanical', 'resistor', 'mcu_board'].includes(kind)) continue;
      const currentMa = loadCurrentMa(part, scenario);
      if (currentMa <= 0) continue;
      const supply = resolveSupply(componentId, part, netlist, catalog);
      loads.push({
        componentId,
        name: part.name,
        currentMa,
        supply,
        kind,
        isMotor: kind === 'dc_motor' || kind === 'pump',
      });
    }

    // Sum loads by supply
    const railLoads: Record<'5V' | '3V3', number> = { '5V': 0, '3V3': 0 };
    const sourceDirect: Record<string, number> = {};
    for (const l of loads) {
      if (l.kind === 'mcu_board') continue; // MCU current is accounted for explicitly below
      if (l.supply.kind === 'rail') railLoads[l.supply.rail] += l.currentMa;
      else if (l.supply.kind === 'source') sourceDirect[l.supply.componentId] = (sourceDirect[l.supply.componentId] ?? 0) + l.currentMa;
    }

    const mainRail = rules?.rails.find((r) => r.id === mainRailId);
    const railMaxMa = mainRail?.maxMa ?? (mainRailId === '3V3' ? 600 : 500);
    const brownoutV = rules?.brownoutV ?? 2.7;
    const vinRail = rules?.rails.find((r) => r.id === 'VIN');
    const vinMinV = vinRail?.minV ?? 7;
    const vinMaxV = vinRail?.maxV ?? 12;
    const dropoutV = mainRailDropoutV;
    const regEff = 0.85;
    const otherRailId: '5V' | '3V3' = mainRailId === '5V' ? '3V3' : '5V';
    const otherRailV = otherRailId === '3V3' ? 3.3 : 5;

    // Total main-rail current includes MCU when supplied via rail (USB) or via the VIN regulator
    const mcuLoad = loads.find((l) => l.kind === 'mcu_board');
    let mainRailCurrentMa = railLoads[mainRailId];
    if (mcuLoad) {
      if (mcuLoad.supply.kind === 'rail' && mcuLoad.supply.rail === mainRailId) mainRailCurrentMa += mcuLoad.currentMa;
      else if (vinSourceId && mcuLoad.supply.kind === 'source' && mcuLoad.supply.componentId === vinSourceId) {
        mainRailCurrentMa += mcuLoad.currentMa;
      }
    }

    const sourceResults: SourceResult[] = [];
    let mainRailVoltageV = mainRailV;
    let mainRailSuppliedByUsb = false;

    // Explicit sources
    for (const sid of sourceIds) {
      const part = catalog.get(doc.components[sid].partId)!;
      const params = part.behavioral?.params ?? {};
      const vocV = typeof params.vocV === 'number' && Number.isFinite(params.vocV) && params.vocV >= 0 ? params.vocV : 5;
      const rint = typeof params.rintOhm === 'number' && Number.isFinite(params.rintOhm) && params.rintOhm >= 0 ? params.rintOhm : 0.2;
      const maxA = typeof params.maxDischargeA === 'number' && Number.isFinite(params.maxDischargeA) && params.maxDischargeA >= 0 ? params.maxDischargeA : 1;
      const feedsViaMainRail = board5VSourceId === sid;
      const directMa = (sourceDirect[sid] ?? 0) + (feedsViaMainRail ? railLoads['5V'] + railLoads['3V3'] : 0);
      let v = vocV;
      let totalA = 0;
      for (let i = 0; i < 30; i++) {
        // For VIN-fed boards, the board-rail loads are drawn through the regulator
        let regInputMa = 0;
        if (vinSourceId === sid) {
          const vIn = Math.max(1, v - dropoutV);
          const outMain = Math.min(mainRailV, vIn);
          const mcuOnSource = mcuLoad && mcuLoad.supply.kind === 'source' && mcuLoad.supply.componentId === sid ? mcuLoad.currentMa : 0;
          regInputMa = ((railLoads[mainRailId] + mcuOnSource) * (mainRailV / Math.max(1, outMain))) / regEff;
          regInputMa += (railLoads[otherRailId] * (otherRailV / Math.max(1, outMain))) / regEff;
        }
        totalA = (directMa + regInputMa) / 1000;
        v = Math.max(0, vocV - totalA * rint);
      }
      sourceResults.push({ componentId: sid, name: part.name, vocV, rintOhm: rint, currentA: totalA, vUnderLoad: v, maxDischargeA: maxA });

      const anchor = { componentId: sid, position: doc.components[sid].transform.position };

      if (totalA > maxA + 1e-9) {
        diagnostics.push({
          code: 'PWR_BATTERY_DISCHARGE_RATE',
          severity: 'error',
          title: `${part.name} is overloaded`,
          message: `Under "${scenario}" the circuit draws ${totalA.toFixed(2)} A from ${part.name}, above its ${maxA} A limit (terminal voltage sags to ${v.toFixed(2)} V).`,
          why: 'Every battery has internal resistance. Pulling more than its rated current collapses the terminal voltage and heats the cell.',
          anchors: [anchor],
          data: { scenario, sourceId: sid, currentA: totalA, maxDischargeA: maxA, vUnderLoad: v, vocV },
        });
      }
      if (vinSourceId === sid) {
        if (v < vinMinV - 0.2) {
          diagnostics.push({
            code: 'PWR_VIN_SAG',
            severity: 'error',
            title: `${part.name} sags below the board VIN minimum`,
            message: `Under "${scenario}" the supply sags to ${v.toFixed(2)} V, below the ${vinMinV} V VIN minimum of ${board?.part.name}.`,
            why: 'The onboard regulator needs at least ~7 V at VIN to hold a stable 5 V rail.',
            anchors: [anchor, ...(board ? [{ componentId: board.componentId }] : [])],
            data: { scenario, sourceId: sid, vUnderLoad: v, vinMinV },
          });
        } else if (v > vinMaxV) {
          diagnostics.push({
            code: 'PWR_VIN_RANGE',
            severity: 'warning',
            title: `${part.name} exceeds VIN maximum`,
            message: `${part.name} supplies ${v.toFixed(2)} V to VIN, above the ${vinMaxV} V recommended maximum.`,
            anchors: [anchor],
            data: { scenario, sourceId: sid, vUnderLoad: v, vinMaxV },
          });
        }
        const v5 = Math.min(mainRailV, Math.max(0, v - dropoutV));
        mainRailVoltageV = Math.min(mainRailVoltageV, v5);
        if (v5 < mainRailV - 0.25) {
          diagnostics.push({
            code: 'PWR_REGULATOR_DROPOUT',
            severity: v5 < brownoutV ? 'error' : 'warning',
            title: `${mainRailId} rail droops under load`,
            message: `Under "${scenario}" the ${mainRailId} rail falls to ${v5.toFixed(2)} V (regulator dropout ~${dropoutV} V).`,
            why: 'A linear regulator cannot hold 5 V when its input drops below ~6 V.',
            anchors: [anchor, ...(board ? [{ componentId: board.componentId }] : [])],
            data: { scenario, sourceId: sid, railV: v5 },
          });
        }
        if (v5 < brownoutV) {
          diagnostics.push({
            code: 'PWR_BROWNOUT_RISK',
            severity: 'error',
            title: 'Brownout reset risk',
            message: `Under "${scenario}" the MCU supply falls to ${v5.toFixed(2)} V, below the ${brownoutV} V brownout threshold — the board will reset.`,
            why: 'When the supply dips below the brownout detector threshold the MCU resets, which usually shows up as the robot restarting when the motors start.',
            anchors: [anchor, ...(board ? [{ componentId: board.componentId }] : [])],
            data: { scenario, sourceId: sid, railV: v5, brownoutV },
          });
        }
      }
    }

    // Implicit USB source for the board (when VIN is not fed and no source feeds 5V pin)
    if (board && !vinSourceId && !board5VSourceId) {
      mainRailSuppliedByUsb = true;
      const usbCurrentMa = mainRailCurrentMa + (mainRailId === '5V' ? railLoads['3V3'] : 0);
      const vUsb = Math.max(0, mainRailV - (usbCurrentMa / 1000) * 0.25);
      mainRailVoltageV = vUsb;
      if (usbCurrentMa > railMaxMa) {
        diagnostics.push({
          code: 'PWR_REGULATOR_OVERLOAD',
          severity: 'error',
          title: `USB / ${mainRailId} rail overloaded`,
          message: `Under "${scenario}" the ${mainRailId} rail draws ${Math.round(usbCurrentMa)} mA, above the ${railMaxMa} mA limit (${mainRail?.source ?? 'USB'}).`,
          why: 'The board supply rail (USB or onboard regulator) has a limited current budget; motors must use a separate supply through their driver.',
          anchors: [{ componentId: board.componentId }],
          data: { scenario, railId: mainRailId, currentMa: Math.round(usbCurrentMa), maxMa: railMaxMa },
        });
      }
      if (vUsb < brownoutV) {
        diagnostics.push({
          code: 'PWR_BROWNOUT_RISK',
          severity: 'error',
          title: 'Brownout reset risk',
          message: `Under "${scenario}" the MCU supply falls to ${vUsb.toFixed(2)} V, below the ${brownoutV} V brownout threshold — the board will reset.`,
          why: 'When the supply dips below the brownout detector threshold the MCU resets.',
          anchors: [{ componentId: board.componentId }],
          data: { scenario, railV: vUsb, brownoutV },
        });
      }
    } else if (board && board5VSourceId) {
      // Board rail fed by an external source (e.g., power bank on the 5V pin)
      const src = sourceResults.find((s) => s.componentId === board5VSourceId);
      mainRailVoltageV = src ? src.vUnderLoad : mainRailV;
    }

    // 5V regulator current check when VIN-fed (board regulator limit)
    if (board && vinSourceId) {
      if (mainRailCurrentMa > railMaxMa) {
        diagnostics.push({
          code: 'PWR_REGULATOR_OVERLOAD',
          severity: 'error',
          title: `Board ${mainRailId} regulator overloaded`,
          message: `Under "${scenario}" the board's ${mainRailId} rail draws ${Math.round(mainRailCurrentMa)} mA, above its ${railMaxMa} mA limit.`,
          why: 'The onboard regulator and its thermal limit cannot supply motor-class currents.',
          anchors: [{ componentId: board.componentId }],
          data: { scenario, railId: mainRailId, currentMa: Math.round(mainRailCurrentMa), maxMa: railMaxMa },
        });
      }
    }
    // 3.3V rail check (FTDI ~50 mA)
    const rail33 = rules?.rails.find((r) => r.id === '3V3');
    const rail33Max = rail33?.maxMa ?? 50;
    if (rail33 && mainRailId !== '3V3' && railLoads['3V3'] > rail33Max) {
      diagnostics.push({
        code: 'PWR_REGULATOR_OVERLOAD',
        severity: 'error',
        title: '3.3V rail overloaded',
        message: `Under "${scenario}" the 3.3V rail draws ${Math.round(railLoads['3V3'])} mA, above its ${rail33Max} mA limit.`,
        anchors: board ? [{ componentId: board.componentId }] : [],
        data: { scenario, railId: '3V3', currentMa: Math.round(railLoads['3V3']), maxMa: rail33Max },
      });
    }

    // Motor terminal voltage check (resolved per motor supply)
    const motors = loads.filter((l) => l.isMotor);
    if (motors.length > 0 && (scenario === 'motor_stall' || scenario === 'motor_start')) {
      const driver = Object.entries(doc.components).find(([, c]) => partKind(catalog.get(c.partId)) === 'motor_driver');
      const driverPart = driver ? catalog.get(driver[1].partId) : undefined;
      const dropV = typeof driverPart?.behavioral?.params.dropV === 'number' && Number.isFinite(driverPart.behavioral.params.dropV)
        ? Math.max(0, driverPart.behavioral.params.dropV as number)
        : 0;
      for (const m of motors) {
        const supply = m.supply;
        if (supply.kind === 'unpowered') continue;
        let supplyV = mainRailVoltageV;
        if (supply.kind === 'source') {
          supplyV = sourceResults.find((s) => s.componentId === supply.componentId)?.vUnderLoad ?? supplyV;
        }
        const motorV = Math.max(0, supplyV - dropV);
        const part = catalog.get(doc.components[m.componentId].partId)!;
        const nominal = typeof part.behavioral?.params.nominalV === 'number' && Number.isFinite(part.behavioral.params.nominalV) && part.behavioral.params.nominalV > 0
          ? (part.behavioral.params.nominalV as number)
          : 6;
        if (motorV < nominal * 0.65) {
          diagnostics.push({
            code: 'PWR_MOTOR_STALL_SAG',
            severity: 'warning',
            title: `${m.name} gets only ${motorV.toFixed(1)} V while stalled`,
            message: `Under "${scenario}" the motor terminals see ${motorV.toFixed(1)} V (nominal ${nominal} V)${driverPart ? ` after the ${driverPart.name} drops ~${dropV} V` : ''}. Expect weak torque or stalling.`,
            why: 'Motor torque falls with voltage; driver drop and battery sag compound under stall.',
            anchors: [{ componentId: m.componentId, position: doc.components[m.componentId].transform.position }],
            data: { scenario, motorV, nominalV: nominal, dropV },
          });
        }
      }
    }

    // Bulk capacitor recommendation
    if (hasDcMotor && !hasCapacitor && board && scenario === 'motor_stall') {
      const fix = buildCapFix(doc, netlist, catalog);
      diagnostics.push({
        code: 'PWR_CAP_RECOMMENDED',
        severity: 'info',
        title: 'Add a bulk capacitor near the motor supply',
        message: 'A 470–1000 µF capacitor across the 5V rail absorbs current spikes when motors start.',
        why: 'Motor start/stall current spikes cause short voltage dips; bulk capacitance rides through them.',
        anchors: [{ componentId: board.componentId }],
        fix: fix ? { kind: 'deterministic', label: 'Add 470 µF capacitor to the 5V rail', patch: fix } : undefined,
        data: { scenario },
      });
    }

    results.push({
      scenario,
      sources: sourceResults,
      rail5V: board
        ? {
            currentMa: Math.round(mainRailCurrentMa + (mainRailSuppliedByUsb && mainRailId === '5V' ? railLoads['3V3'] : 0)),
            maxMa: railMaxMa,
            voltageV: mainRailVoltageV,
            railId: mainRailId,
          }
        : undefined,
      diagnostics,
    });
  }

  // Dedupe across scenarios: scenarios are ordered worst-first, keep the first per (code + anchor components)
  const seen = new Set<string>();
  const deduped: Diagnostic[] = [];
  for (const r of results) {
    for (const diag of r.diagnostics) {
      const key =
        diag.code +
        '|' +
        diag.anchors
          .map((a) => `${a.componentId ?? ''}:${a.pinId ?? ''}`)
          .sort()
          .join(',') +
        '|' +
        (diag.data?.sourceId ?? '') +
        '|' +
        (diag.data?.railId ?? '') +
        '|' +
        (diag.data?.currentMa ? 'cur' : '');
      if (seen.has(key)) continue;
      seen.add(key);
      // Attach deterministic power fixes
      if (!diag.fix) {
        const wantsBatterySwap =
          !!nineVolt &&
          ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG', 'PWR_BROWNOUT_RISK', 'PWR_REGULATOR_DROPOUT'].includes(diag.code);
        const wantsDriverSwap =
          !!l298 &&
          ['PWR_MOTOR_STALL_SAG', 'PWR_VIN_SAG', 'PWR_BATTERY_DISCHARGE_RATE', 'PWR_REGULATOR_DROPOUT'].includes(diag.code);
        if (wantsBatterySwap || wantsDriverSwap) {
          const patch: JsonPatchOp[] = [];
          const labels: string[] = [];
          if (wantsBatterySwap && nineVolt) {
            patch.push(...batterySwapOps(nineVolt));
            labels.push('replace the 9V PP3 with a 2S 18650 pack');
          }
          if (wantsDriverSwap && l298) {
            patch.push(...driverSwapOps(doc, l298[0]));
            labels.push('replace the L298N with a TB6612FNG');
          }
          if (hasDcMotor && !hasCapacitor) {
            const capOps = buildCapFix(doc, netlist, catalog);
            if (capOps) {
              patch.push(...capOps);
              labels.push('add a 470 µF bulk capacitor');
            }
          }
          if (patch.length > 0) {
            diag.fix = { kind: 'deterministic', label: 'Fix: ' + labels.join(' + '), patch };
          }
        }
      }
      if (!diag.fix && diag.code === 'PWR_REGULATOR_OVERLOAD') {
        diag.fix = { kind: 'agent', label: 'Ask Breadbox AI to redesign the power supply' };
      }
      deduped.push(diag);
    }
  }

  return { results, diagnostics: sortDiagnostics(deduped) };
}

// ───────────────────────── Deterministic fix patches ─────────────────────────

export function batterySwapOps(sourceComponentId: string): JsonPatchOp[] {
  return [{ op: 'replace', path: `/components/${sourceComponentId}/partId`, value: 'battery-2s-18650' }];
}

export function driverSwapOps(doc: ProjectDoc, driverComponentId: string): JsonPatchOp[] {
  const ops: JsonPatchOp[] = [];
  const comp = doc.components[driverComponentId];
  if (!comp || comp.partId !== 'l298n-module') return ops;
  ops.push({ op: 'replace', path: `/components/${driverComponentId}/partId`, value: 'tb6612fng-module' });
  const mapPin = (pinId: string) => L298_TO_TB6612[pinId] ?? pinId;

  // Remap nets: pin ids, plus connect STBY to VCC net
  let vccNetId: string | undefined;
  for (const [netId, net] of Object.entries(doc.nets)) {
    const hasDriver = net.connections.some((c) => c.componentId === driverComponentId);
    if (!hasDriver) continue;
    net.connections.forEach((c, idx) => {
      if (c.componentId !== driverComponentId) return;
      const newPin = mapPin(c.pinId);
      ops.push({ op: 'replace', path: `/nets/${netId}/connections/${idx}/pinId`, value: newPin });
      if (newPin === 'VCC') vccNetId = netId;
    });
  }
  if (!vccNetId) {
    // L298N's 5V pin is optional and often left unconnected; attach VCC/STBY to the board's 5V rail.
    for (const [netId, net] of Object.entries(doc.nets)) {
      const hasBoard5V = net.connections.some((c) => {
        const comp = doc.components[c.componentId];
        if (!comp) return false;
        return c.pinId === '5V' && ['arduino-uno-r3', 'arduino-nano-v3'].includes(comp.partId);
      });
      if (hasBoard5V) {
        vccNetId = netId;
        ops.push({ op: 'add', path: `/nets/${netId}/connections/-`, value: { componentId: driverComponentId, pinId: 'VCC' } });
        ops.push({
          op: 'add',
          path: `/wires/wire-vcc-${driverComponentId}`,
          value: {
            id: `wire-vcc-${driverComponentId}`,
            netId,
            from: { componentId: driverComponentId, pinId: 'VCC' },
            to: net.connections.find((c) => c.pinId === '5V') ?? net.connections[0],
          },
        });
        break;
      }
    }
  }
  if (vccNetId) {
    ops.push({
      op: 'add',
      path: `/nets/${vccNetId}/connections/-`,
      value: { componentId: driverComponentId, pinId: 'STBY' },
    });
    ops.push({
      op: 'add',
      path: `/wires/wire-stby-${driverComponentId}`,
      value: {
        id: `wire-stby-${driverComponentId}`,
        netId: vccNetId,
        from: { componentId: driverComponentId, pinId: 'STBY' },
        to: { componentId: driverComponentId, pinId: 'VCC' },
      },
    });
  }
  // Remap wires
  for (const [wireId, wire] of Object.entries(doc.wires)) {
    if (wire.from.componentId === driverComponentId) {
      ops.push({ op: 'replace', path: `/wires/${wireId}/from/pinId`, value: mapPin(wire.from.pinId) });
    }
    if (wire.to.componentId === driverComponentId) {
      ops.push({ op: 'replace', path: `/wires/${wireId}/to/pinId`, value: mapPin(wire.to.pinId) });
    }
  }
  return ops;
}

export function buildCapFix(doc: ProjectDoc, netlist: Netlist, _catalog: PartLookup): JsonPatchOp[] | undefined {
  const board = netlist.board;
  if (!board) return undefined;
  const fivePin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.rail === '5V');
  const gndPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.role === 'ground');
  if (!fivePin?.netId || !gndPin?.netId) return undefined;
  if (doc.components['cap-fix-1']) return undefined;
  const pos: [number, number, number] = [
    doc.components[board.componentId].transform.position[0],
    doc.components[board.componentId].transform.position[1],
    doc.components[board.componentId].transform.position[2] + 20,
  ];
  return [
    {
      op: 'add',
      path: '/components/cap-fix-1',
      value: {
        id: 'cap-fix-1',
        partId: 'capacitor-470uf',
        label: 'Bulk capacitor 470µF (auto-fix)',
        transform: { position: pos, rotation: [0, 0, 0, 1] },
      },
    },
    { op: 'add', path: `/nets/${fivePin.netId}/connections/-`, value: { componentId: 'cap-fix-1', pinId: 'PLUS' } },
    { op: 'add', path: `/nets/${gndPin.netId}/connections/-`, value: { componentId: 'cap-fix-1', pinId: 'MINUS' } },
    {
      op: 'add',
      path: '/wires/wire-cap-plus',
      value: {
        id: 'wire-cap-plus',
        netId: fivePin.netId,
        from: { componentId: 'cap-fix-1', pinId: 'PLUS' },
        to: { componentId: board.componentId, pinId: fivePin.pin.id },
      },
    },
    {
      op: 'add',
      path: '/wires/wire-cap-minus',
      value: {
        id: 'wire-cap-minus',
        netId: gndPin.netId,
        from: { componentId: 'cap-fix-1', pinId: 'MINUS' },
        to: { componentId: board.componentId, pinId: gndPin.pin.id },
      },
    },
  ];
}

const UNSAFE_PATCH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

function invalidPatchPath(path: string, operationIndex: number, detail: string): JsonPatchError {
  return new JsonPatchError('INVALID_PATH', path, operationIndex, `Invalid JSON Patch path "${path}": ${detail}`);
}

function parsePatchPath(value: unknown, operationIndex: number): { path: string; parts: string[] } {
  const path = typeof value === 'string' ? value : '';
  if (typeof value !== 'string' || value.length === 0 || !value.startsWith('/')) {
    throw invalidPatchPath(path, operationIndex, 'expected a non-empty string beginning with "/"');
  }

  const parts = value.slice(1).split('/').map((part) => {
    if (/~(?:[^01]|$)/.test(part)) {
      throw invalidPatchPath(value, operationIndex, `invalid escape in segment "${part}"`);
    }
    const decoded = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (UNSAFE_PATCH_SEGMENTS.has(decoded)) {
      throw new JsonPatchError(
        'UNSAFE_PATH',
        value,
        operationIndex,
        `Unsafe JSON Patch path "${value}": segment "${decoded}" is not allowed`,
      );
    }
    return decoded;
  });
  return { path: value, parts };
}

function patchArrayIndex(
  segment: string,
  path: string,
  operationIndex: number,
  options: { allowEnd?: number; allowAppend?: boolean } = {},
): number | '-' {
  if (options.allowAppend && segment === '-') return '-';
  if (!/^(0|[1-9]\d*)$/.test(segment)) {
    throw invalidPatchPath(path, operationIndex, `"${segment}" is not a valid array index`);
  }
  const index = Number(segment);
  if (!Number.isSafeInteger(index)) {
    throw invalidPatchPath(path, operationIndex, `array index "${segment}" is too large`);
  }
  if (options.allowEnd !== undefined && index > options.allowEnd) {
    throw invalidPatchPath(path, operationIndex, `array index ${index} is out of bounds`);
  }
  return index;
}

function assertPatchContainer(value: unknown, path: string, operationIndex: number): asserts value is Record<string, any> | any[] {
  if (value === null || typeof value !== 'object') {
    throw invalidPatchPath(path, operationIndex, 'path traverses a non-object value');
  }
}

/** Apply an RFC-6902-style JSON Patch subset (add/replace/remove) to a deep-cloned doc. */
export function applyPatch<T>(input: T, patch: Array<Record<string, unknown>>): T {
  if (!Array.isArray(patch)) {
    throw new JsonPatchError('INVALID_OPERATION', '', -1, 'JSON Patch must be an array');
  }
  const doc = structuredClone(input) as unknown;
  for (let operationIndex = 0; operationIndex < patch.length; operationIndex++) {
    const op = patch[operationIndex];
    if (op === null || typeof op !== 'object') {
      throw new JsonPatchError('INVALID_OPERATION', '', operationIndex, 'JSON Patch operation must be an object');
    }
    const { path, parts } = parsePatchPath(op.path, operationIndex);
    const kind = op.op;
    if (kind !== 'add' && kind !== 'replace' && kind !== 'remove') {
      throw new JsonPatchError(
        'INVALID_OPERATION',
        path,
        operationIndex,
        `Unsupported JSON Patch operation "${String(kind)}"`,
      );
    }

    let parent: any = doc;
    for (let i = 0; i < parts.length - 1; i++) {
      assertPatchContainer(parent, path, operationIndex);
      const key = parts[i];
      if (Array.isArray(parent)) {
        const index = patchArrayIndex(key, path, operationIndex, { allowEnd: parent.length - 1 }) as number;
        if (parent[index] === undefined) parent[index] = {};
        parent = parent[index];
      } else {
        // Never traverse inherited properties: they can lead to shared prototypes.
        if (!Object.prototype.hasOwnProperty.call(parent, key) || parent[key] === undefined) parent[key] = {};
        parent = parent[key];
      }
    }

    assertPatchContainer(parent, path, operationIndex);
    const last = parts[parts.length - 1];
    if (Array.isArray(parent)) {
      const index = patchArrayIndex(last, path, operationIndex, {
        allowEnd: kind === 'add' ? parent.length : parent.length - 1,
        allowAppend: kind === 'add',
      });
      if (kind === 'remove') parent.splice(index as number, 1);
      else if (kind === 'add' && index === '-') parent.push(structuredClone(op.value));
      else if (kind === 'add') parent.splice(index as number, 0, structuredClone(op.value));
      else parent[index as number] = structuredClone(op.value);
    } else if (kind === 'remove') {
      delete parent[last];
    } else {
      parent[last] = structuredClone(op.value);
    }
  }
  return doc as T;
}
