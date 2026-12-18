import type { ComponentPackage, PartLookup, ProjectDoc } from '@breadbox/schema';
import { buildNetlist, pinKey, type Netlist, type ResolvedNet } from '@breadbox/verifiers';
import type {
  BoardDef,
  CapacitorDef,
  DriverDef,
  ElectricalModel,
  LoadDef,
  MotorDef,
  PumpDef,
  RegulatorDef,
  RelayDef,
  ServoDef,
  SourceDef,
  WiringFault,
} from './schema.js';

export interface ElectricalBuildResult {
  model: ElectricalModel;
  motors: Array<Pick<MotorDef, 'id' | 'componentId' | 'driverId' | 'channel' | 'side' | 'supplyNetId' | 'pins' | 'electrical'>>;
  servos: Array<Pick<ServoDef, 'id' | 'componentId' | 'signalPin' | 'supplyNetId' | 'electrical'>>;
  netlist: Netlist;
}

interface ChannelPins {
  in1: string;
  in2: string;
  en: string | null;
  out1: string;
  out2: string;
}

const DRIVER_CHANNELS: Record<string, { A: ChannelPins; B?: ChannelPins }> = {
  l298n: {
    A: { in1: 'IN1', in2: 'IN2', en: 'ENA', out1: 'OUT1', out2: 'OUT2' },
    B: { in1: 'IN3', in2: 'IN4', en: 'ENB', out1: 'OUT3', out2: 'OUT4' },
  },
  tb6612: {
    A: { in1: 'AIN1', in2: 'AIN2', en: 'PWMA', out1: 'AO1', out2: 'AO2' },
    B: { in1: 'BIN1', in2: 'BIN2', en: 'PWMB', out1: 'BO1', out2: 'BO2' },
  },
  drv8833: {
    A: { in1: 'AIN1', in2: 'AIN2', en: null, out1: 'AOUT1', out2: 'AOUT2' },
    B: { in1: 'BIN1', in2: 'BIN2', en: null, out1: 'BOUT1', out2: 'BOUT2' },
  },
  l9110s: {
    A: { in1: 'IA', in2: 'IB', en: null, out1: 'OA', out2: 'OB' },
  },
};

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function kindOf(part: ComponentPackage | undefined): string {
  return part?.behavioral?.kind ?? 'other';
}

function netOf(netlist: Netlist, componentId: string, pinId: string): ResolvedNet | undefined {
  const rp = netlist.pins.get(pinKey({ componentId, pinId }));
  if (!rp?.netId) return undefined;
  return netlist.nets.find((n) => n.id === rp.netId);
}

function netIdOf(netlist: Netlist, componentId: string, pinId: string): string | null {
  return netlist.pins.get(pinKey({ componentId, pinId }))?.netId ?? null;
}

function boardPinOnNet(netlist: Netlist, netId: string | null, excludeComponentId?: string): string | null {
  if (!netId) return null;
  const net = netlist.nets.find((n) => n.id === netId);
  if (!net) return null;
  for (const p of net.pins) {
    if (!p.boardRules) continue;
    if (excludeComponentId && p.componentId === excludeComponentId) continue;
    if (p.pin.role === 'ground') continue;
    return p.pin.id;
  }
  return null;
}

function boardPinForComponentPin(netlist: Netlist, componentId: string, pinId: string): string | null {
  const nid = netIdOf(netlist, componentId, pinId);
  if (!nid) return null;
  return boardPinOnNet(netlist, nid);
}

/** OCV curve [soc, volts] ascending in soc, derived from the catalog battery parameters. */
export function ocvCurveFor(part: ComponentPackage): Array<[number, number]> {
  const p = part.behavioral?.params ?? {};
  const voc = num(p.vocV, 5);
  const nominal = num(p.nominalV, voc);
  const chemistry = String(p.chemistry ?? 'generic');
  const capacityMah = num(p.capacityMah, 0);
  if (capacityMah <= 0) return [[0, voc], [1, voc]];
  if (chemistry === 'li-ion' || chemistry === 'li-po') {
    // per-cell curve scaled to the full pack voltage (voc = cells × 4.2 V)
    const pts: Array<[number, number]> = [
      [0, 3.1],
      [0.05, 3.3],
      [0.2, 3.55],
      [0.5, 3.8],
      [0.8, 4.0],
      [1, 4.2],
    ];
    return pts.map(([s, v]) => [s, Math.round((v / 4.2) * voc * 1000) / 1000]);
  }
  if (chemistry === 'alkaline') {
    const pts: Array<[number, number]> = [
      [0, 0.62],
      [0.2, 0.78],
      [0.5, 0.9],
      [1, 1],
    ];
    return pts.map(([s, f]) => [s, Math.round(voc * f * 1000) / 1000]);
  }
  return [[0, Math.round(voc * 0.8 * 1000) / 1000], [0.5, nominal], [1, voc]];
}

function sideForMotor(doc: ProjectDoc, componentId: string, allMotorIds: string[]): 'left' | 'right' | 'center' {
  if (allMotorIds.length === 1) return 'center';
  const comp = doc.components[componentId];
  const text = `${componentId} ${comp?.label ?? ''}`.toLowerCase();
  if (/\bleft\b|-l\b|_l\b/.test(text)) return 'left';
  if (/\bright\b|-r\b|_r\b/.test(text)) return 'right';
  const xs = allMotorIds.map((id) => doc.components[id]?.transform.position[0] ?? 0);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const x = comp?.transform.position[0] ?? 0;
  if (x < mid) return 'left';
  if (x > mid) return 'right';
  return allMotorIds.indexOf(componentId) === 0 ? 'left' : 'right';
}

export function buildElectrical(doc: ProjectDoc, catalog: PartLookup, opts: { initialSoc?: number } = {}): ElectricalBuildResult {
  const netlist = buildNetlist(doc, catalog);
  const comps = Object.entries(doc.components);
  const partOf = (cid: string) => catalog.get(doc.components[cid]?.partId ?? '');
  const warnings: WiringFault[] = [];

  // ── Sources ────────────────────────────────────────────────────────────────
  const sources: SourceDef[] = [];
  for (const [cid, comp] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'power_source') continue;
    const p = part.behavioral?.params ?? {};
    const vocV = num(p.vocV, 5);
    const capacityMah = num(p.capacityMah, 0);
    const chemistry = String(p.chemistry ?? 'generic');
    const plusPin = part.electrical.pins.find((x) => x.id === 'PLUS') ?? part.electrical.pins.find((x) => x.role === 'power');
    const minusPin = part.electrical.pins.find((x) => x.id === 'MINUS') ?? part.electrical.pins.find((x) => x.role === 'ground');
    sources.push({
      id: cid,
      componentId: cid,
      kind: chemistry === 'usb' ? 'usb' : chemistry === 'solar' ? 'solar' : 'battery',
      chemistry,
      plusNetId: plusPin ? netIdOf(netlist, cid, plusPin.id) : null,
      minusNetId: minusPin ? netIdOf(netlist, cid, minusPin.id) : null,
      vocV,
      nominalV: num(p.nominalV, vocV),
      rintOhm: num(p.rintOhm, 0.2),
      capacityMah,
      maxDischargeA: num(p.maxDischargeA, 2),
      initialSoc: capacityMah > 0 ? (opts.initialSoc ?? 0.85) : 1,
      ocvCurve: ocvCurveFor(part),
    });
  }
  const sourceByPlusNet = new Map<string, SourceDef>();
  for (const s of sources) if (s.plusNetId) sourceByPlusNet.set(s.plusNetId, s);

  // ── Capacitors ─────────────────────────────────────────────────────────────
  const capacitors: CapacitorDef[] = [];
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'capacitor') continue;
    const p = part.behavioral?.params ?? {};
    const uf = num(p.capacitanceUf, 0);
    const plusPin = part.electrical.pins.find((x) => x.id === 'PLUS') ?? part.electrical.pins[0];
    capacitors.push({
      id: cid,
      componentId: cid,
      netId: plusPin ? netIdOf(netlist, cid, plusPin.id) : null,
      farads: uf * 1e-6,
      maxV: num(p.maxV, 16),
    });
  }
  const capByNet = new Map<string, number>();
  for (const c of capacitors) {
    if (c.netId) capByNet.set(c.netId, (capByNet.get(c.netId) ?? 0) + c.farads);
  }

  // ── Board + regulators ─────────────────────────────────────────────────────
  const boardInfo = netlist.board;
  const regulators: RegulatorDef[] = [];
  const regByOutputNet = new Map<string, RegulatorDef>();
  let boardDef: BoardDef | null = null;
  let brownoutThresholdV = 4.3;

  if (boardInfo) {
    const rules = boardInfo.rules;
    const boardPart = boardInfo.part;
    const mainRailId = rules.rails.some((r) => r.id === '5V') ? '5V' : rules.rails.some((r) => r.id === '3V3') ? '3V3' : '5V';
    const railRule = rules.rails.find((r) => r.id === mainRailId);
    const mainRailV = railRule ? (mainRailId === '5V' ? 5 : 3.3) : rules.logicVoltage;
    const mainRailPin = boardPart.electrical.pins.find((p) => p.role === 'power' && p.rail === mainRailId);
    const mainRailNetId = mainRailPin ? netIdOf(netlist, boardInfo.componentId, mainRailPin.id) : null;
    const vinPin = boardPart.electrical.pins.find((p) => p.role === 'power' && p.rail === 'VIN');
    const vinNetId = vinPin ? netIdOf(netlist, boardInfo.componentId, vinPin.id) : null;
    const brownoutV = mainRailId === '5V' ? 4.3 : (railRule?.minV ?? 3.0);
    brownoutThresholdV = brownoutV;

    const maxCurrentA = railRule?.maxMa ? railRule.maxMa / 1000 : 0.5;

    if (mainRailNetId && !sourceByPlusNet.has(mainRailNetId) && !regByOutputNet.has(mainRailNetId)) {
      // Is an external regulator module (buck / breadboard PSU / boost) feeding the board rail?
      let external: RegulatorDef | null = null;
      for (const [cid] of comps) {
        const part = partOf(cid);
        if (!part || kindOf(part) !== 'power_module') continue;
        const p = part.behavioral?.params ?? {};
        const type = String(p.type ?? '');
        if (!['buck', 'breadboard-psu', 'boost'].includes(type)) continue;
        const outPin = part.electrical.pins.find((x) => ['OUT+', '5V'].includes(x.id) && x.role === 'power');
        if (!outPin) continue;
        if (netIdOf(netlist, cid, outPin.id) !== mainRailNetId) continue;
        const inPin = part.electrical.pins.find((x) => ['IN+', 'VIN'].includes(x.id) && x.role === 'power');
        const inputNetId = inPin ? netIdOf(netlist, cid, inPin.id) : null;
        const inputSourceId = inputNetId ? (sourceByPlusNet.get(inputNetId)?.id ?? null) : null;
        external = {
          id: `reg-${cid}`,
          kind: 'buck',
          boardId: boardInfo.componentId,
          label: `${part.name} → ${mainRailId}`,
          inputNetId,
          inputSourceId,
          outputNetId: mainRailNetId,
          outputV: mainRailV,
          dropoutV: type === 'buck' ? 0.3 : 0.8,
          maxCurrentA: num(p.maxCurrentA, 2),
          rintOhm: 0.05,
          foldbackOhm: 25,
          brownoutV,
          capacitanceF: capByNet.get(mainRailNetId) ?? 0,
          efficiency: type === 'buck' ? 0.85 : 1,
        };
        break;
      }
      if (external) {
        regulators.push(external);
        regByOutputNet.set(external.outputNetId, external);
      } else {
        const vinSource = vinNetId ? sourceByPlusNet.get(vinNetId) : undefined;
        const reg: RegulatorDef = vinSource
          ? {
              id: 'reg-board',
              kind: 'linear',
              boardId: boardInfo.componentId,
              label: `${boardPart.name} ${mainRailId} regulator`,
              inputNetId: vinNetId,
              inputSourceId: vinSource.id,
              outputNetId: mainRailNetId,
              outputV: mainRailV,
              dropoutV: mainRailId === '5V' ? 1.0 : 0.5,
              maxCurrentA,
              rintOhm: 0.1,
              foldbackOhm: 25,
              brownoutV,
              capacitanceF: capByNet.get(mainRailNetId) ?? 0,
              efficiency: 1,
            }
          : {
              id: 'reg-board',
              kind: 'usb',
              boardId: boardInfo.componentId,
              label: `${boardPart.name} implicit USB ${mainRailId}`,
              inputNetId: null,
              inputSourceId: null,
              outputNetId: mainRailNetId,
              outputV: mainRailV,
              dropoutV: 0,
              maxCurrentA,
              rintOhm: 0.1,
              foldbackOhm: 25,
              brownoutV,
              capacitanceF: capByNet.get(mainRailNetId) ?? 0,
              efficiency: 1,
            };
        regulators.push(reg);
        regByOutputNet.set(reg.outputNetId, reg);
      }
    } else if (mainRailNetId && sourceByPlusNet.has(mainRailNetId)) {
      brownoutThresholdV = brownoutV;
    }

    const pins = boardPart.electrical.pins.map((p) => {
      const nid = netIdOf(netlist, boardInfo.componentId, p.id);
      const net = netlist.nets.find((n) => n.id === nid);
      const targets = (net?.pins ?? [])
        .filter((x) => !(x.componentId === boardInfo.componentId && x.pin.id === p.id))
        .map((x) => ({ componentId: x.componentId, pinId: x.pin.id, kind: kindOf(catalog.get(x.partId)) }));
      return { pinId: p.id, netId: nid, role: p.role, targets };
    });
    boardDef = {
      componentId: boardInfo.componentId,
      partId: boardInfo.part.id,
      logicVoltage: rules.logicVoltage,
      mainRailId,
      mainRailNetId,
      vinNetId,
      brownoutV,
      pins,
    };
  }

  // External power modules feeding other nets (no board, or auxiliary rail)
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'power_module') continue;
    const p = part.behavioral?.params ?? {};
    const type = String(p.type ?? '');
    if (!['buck', 'breadboard-psu', 'boost'].includes(type)) continue;
    const outPin = part.electrical.pins.find((x) => ['OUT+', '5V'].includes(x.id) && x.role === 'power');
    if (!outPin) continue;
    const outNet = netIdOf(netlist, cid, outPin.id);
    if (!outNet || sourceByPlusNet.has(outNet) || regByOutputNet.has(outNet)) continue;
    const inPin = part.electrical.pins.find((x) => ['IN+', 'VIN'].includes(x.id) && x.role === 'power');
    const inputNetId = inPin ? netIdOf(netlist, cid, inPin.id) : null;
    const inputSourceId = inputNetId ? (sourceByPlusNet.get(inputNetId)?.id ?? null) : null;
    if (!inputSourceId && !(inputNetId && (regByOutputNet.has(inputNetId) || sourceByPlusNet.has(inputNetId)))) continue;
    const reg: RegulatorDef = {
      id: `reg-${cid}`,
      kind: 'buck',
      boardId: boardDef?.componentId ?? null,
      label: `${part.name} → ${outNet}`,
      inputNetId,
      inputSourceId,
      outputNetId: outNet,
      outputV: 5,
      dropoutV: type === 'buck' ? 0.3 : 0.8,
      maxCurrentA: num(p.maxCurrentA, 1),
      rintOhm: 0.05,
      foldbackOhm: 25,
      brownoutV: 4.3,
      capacitanceF: capByNet.get(outNet) ?? 0,
      efficiency: type === 'buck' ? 0.85 : 1,
    };
    regulators.push(reg);
    regByOutputNet.set(outNet, reg);
  }

  const supplyNetIds = new Set<string>([...sourceByPlusNet.keys(), ...regByOutputNet.keys()]);

  // ── Drivers ────────────────────────────────────────────────────────────────
  const drivers: DriverDef[] = [];
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'motor_driver') continue;
    const p = part.behavioral?.params ?? {};
    const type = String(p.type ?? '');
    const map = DRIVER_CHANNELS[type];
    if (!map) continue;
    const vmPin = part.electrical.pins.find((x) => x.role === 'power' && x.rail === 'VM');
    const logicPin = part.electrical.pins.find((x) => x.role === 'power' && x.rail === '5V');
    const supplyPin = vmPin ?? part.electrical.pins.find((x) => x.role === 'power' && x.direction === 'power');
    const supplyNetId = supplyPin ? netIdOf(netlist, cid, supplyPin.id) : null;
    const logicSupplyNetId = logicPin ? netIdOf(netlist, cid, logicPin.id) : null;
    const channels: DriverDef['channels'] = {};
    for (const ch of ['A', 'B'] as const) {
      const cm = map[ch];
      if (!cm) continue;
      channels[ch] = {
        in1: boardPinForComponentPin(netlist, cid, cm.in1),
        in2: boardPinForComponentPin(netlist, cid, cm.in2),
        en: cm.en ? boardPinForComponentPin(netlist, cid, cm.en) : null,
        out1: cm.out1,
        out2: cm.out2,
      };
    }
    drivers.push({
      id: cid,
      componentId: cid,
      type,
      dropV: num(p.dropV, 0),
      maxCurrentA: num(p.maxCurrentA, 1),
      supplyNetId,
      logicSupplyNetId,
      logicCurrentA: (part.electrical.typicalCurrentMa ?? 10) / 1000,
      channels,
    });
  }

  // ── Motors ─────────────────────────────────────────────────────────────────
  const motorComps = comps.filter(([cid]) => kindOf(partOf(cid)) === 'dc_motor');
  const motorIds = motorComps.map(([cid]) => cid);
  const motors: ElectricalBuildResult['motors'] = [];
  for (const [cid] of motorComps) {
    const part = partOf(cid)!;
    const p = part.behavioral?.params ?? {};
    const plusNet = netOf(netlist, cid, 'M+');
    let driverId: string | null = null;
    let channel: 'A' | 'B' | null = null;
    const driverOut = plusNet?.pins.find((x) => x.pin.role === 'motor_out');
    if (driverOut) {
      const d = drivers.find((x) => x.id === driverOut.componentId);
      if (d) {
        for (const ch of Object.keys(d.channels)) {
          const c = d.channels[ch];
          if (c.out1 === driverOut.pin.id || c.out2 === driverOut.pin.id) {
            driverId = d.id;
            channel = ch as 'A' | 'B';
            break;
          }
        }
      }
    }
    const driver = driverId ? drivers.find((d) => d.id === driverId)! : null;
    const chPins = driver && channel ? driver.channels[channel] : null;
    const stallCurrentA = num(p.stallCurrentA, 0.8);
    const stallTorqueNm = num(p.stallTorqueNm, 0.078);
    const wheelDiameterMm = num(p.wheelDiameterMm, 65);
    motors.push({
      id: cid,
      componentId: cid,
      driverId,
      channel,
      side: sideForMotor(doc, cid, motorIds),
      supplyNetId: driver?.supplyNetId ?? null,
      pins: {
        in1: chPins?.in1 ?? null,
        in2: chPins?.in2 ?? null,
        en: chPins?.en ?? null,
      },
      electrical: {
        resistanceOhm: num(p.resistanceOhm, 7.5),
        stallCurrentA,
        noLoadCurrentA: num(p.noLoadCurrentA, 0.15),
        nominalV: num(p.nominalV, 6),
        ktNmPerA: stallTorqueNm / stallCurrentA,
        stallTorqueNm,
        gearRatio: num(p.gearRatio, 48),
        wheelRadiusM: wheelDiameterMm / 2000,
      },
    });
  }

  // ── Servos ─────────────────────────────────────────────────────────────────
  const servos: ElectricalBuildResult['servos'] = [];
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'servo') continue;
    const p = part.behavioral?.params ?? {};
    const sigPin = part.electrical.pins.find((x) => x.id === 'SIG') ?? part.electrical.pins.find((x) => x.role === 'pwm' || x.role === 'gpio');
    const vccPin = part.electrical.pins.find((x) => x.role === 'power' && x.direction === 'power');
    const stallCurrentA = num(p.stallCurrentA, 0.7);
    servos.push({
      id: cid,
      componentId: cid,
      signalPin: sigPin ? boardPinForComponentPin(netlist, cid, sigPin.id) : null,
      supplyNetId: vccPin ? netIdOf(netlist, cid, vccPin.id) : null,
      electrical: {
        stallCurrentA,
        noLoadCurrentA: num(p.noLoadCurrentA, 0.1),
        stallTorqueNm: num(p.stallTorqueNm, part.id.includes('mg996') ? 0.98 : 0.176),
        minPulseUs: num(p.minPulseUs, 500),
        maxPulseUs: num(p.maxPulseUs, 2400),
        angleRangeDeg: num(p.angleRangeDeg, 180),
        nominalV: num(p.nominalV, 5),
      },
    });
  }

  // ── Relays + pumps ─────────────────────────────────────────────────────────
  const relays: RelayDef[] = [];
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'relay') continue;
    const p = part.behavioral?.params ?? {};
    const inPin = part.electrical.pins.find((x) => x.id === 'IN');
    const vccPin = part.electrical.pins.find((x) => x.role === 'power' && x.direction === 'power');
    const comPin = part.electrical.pins.find((x) => x.id === 'COM');
    relays.push({
      id: cid,
      componentId: cid,
      inputPin: inPin ? boardPinForComponentPin(netlist, cid, inPin.id) : null,
      coilNetId: vccPin ? netIdOf(netlist, cid, vccPin.id) : null,
      coilCurrentA: num(p.coilCurrentMa, 70) / 1000,
      switchedSupplyNetId: comPin ? netIdOf(netlist, cid, comPin.id) : null,
    });
  }
  const pumps: PumpDef[] = [];
  for (const [cid] of comps) {
    const part = partOf(cid);
    if (!part || kindOf(part) !== 'pump') continue;
    const p = part.behavioral?.params ?? {};
    const plusNet = netOf(netlist, cid, 'PLUS');
    const relayPin = plusNet?.pins.find((x) => kindOf(catalog.get(x.partId)) === 'relay' && ['NO', 'NC'].includes(x.pin.id));
    const relay = relayPin ? relays.find((r) => r.id === relayPin.componentId) : undefined;
    const stallA = num(p.stallCurrentA, 0.45);
    pumps.push({
      id: cid,
      componentId: cid,
      relayId: relay?.id ?? null,
      supplyNetId: relay?.switchedSupplyNetId ?? (plusNet && supplyNetIds.has(plusNet.id) ? plusNet.id : null),
      runningA: num(p.noLoadCurrentA, stallA * 0.65),
      stallA,
    });
  }

  // ── Static loads ───────────────────────────────────────────────────────────
  const loads: LoadDef[] = [];
  const excludedKinds = new Set(['power_source', 'capacitor', 'dc_motor', 'servo', 'pump', 'relay', 'mechanical', 'resistor', 'diode', 'transistor', 'logic', 'power_module']);
  for (const [cid, comp] of comps) {
    const part = partOf(cid);
    if (!part) continue;
    const kind = kindOf(part);
    if (excludedKinds.has(kind) || kind === 'motor_driver') continue;
    let netId: string | null = null;
    if (kind === 'mcu_board' && boardDef) {
      const mainPin = part.electrical.pins.find((p) => p.role === 'power' && p.rail === boardDef!.mainRailId);
      netId = mainPin ? netIdOf(netlist, cid, mainPin.id) : null;
    } else {
      const powerPins = part.electrical.pins
        .filter((p) => p.role === 'power' && p.direction === 'power' && p.rail !== 'OUT')
        .sort((a, b) => b.voltageDomain - a.voltageDomain);
      for (const pin of powerPins) {
        const nid = netIdOf(netlist, cid, pin.id);
        if (nid && supplyNetIds.has(nid)) {
          netId = nid;
          break;
        }
      }
    }
    if (!netId || !supplyNetIds.has(netId)) continue;
    const p = part.behavioral?.params ?? {};
    let currentA = 0;
    if (kind === 'mcu_board') currentA = num(p.idleMa, 50) / 1000;
    else if (part.electrical.typicalCurrentMa !== undefined) currentA = part.electrical.typicalCurrentMa / 1000;
    else if (typeof p.typicalMa === 'number') currentA = p.typicalMa / 1000;
    else if (kind === 'led') currentA = 0.01;
    else currentA = 0.005;
    if (currentA <= 0) continue;
    loads.push({
      id: `load-${cid}`,
      componentId: cid,
      kind,
      label: comp.label ?? part.name,
      netId,
      currentA,
      dynamic: 'static',
    });
  }
  // Driver logic supply current
  for (const d of drivers) {
    if (!d.logicSupplyNetId || !supplyNetIds.has(d.logicSupplyNetId)) continue;
    loads.push({
      id: `load-${d.id}-logic`,
      componentId: d.id,
      kind: 'driver_logic',
      label: `${d.id} logic`,
      netId: d.logicSupplyNetId,
      currentA: d.logicCurrentA,
      dynamic: 'static',
    });
  }

  // ── Wiring faults ──────────────────────────────────────────────────────────
  const motorOnLogic = motors.find((m) => m.supplyNetId && regByOutputNet.has(m.supplyNetId));
  if (motorOnLogic) {
    const reg = regByOutputNet.get(motorOnLogic.supplyNetId!)!;
    warnings.push({
      code: 'MOTOR_POWER_ON_LOGIC_RAIL',
      severity: 'error',
      message: `Motor driver ${motorOnLogic.driverId ?? ''} draws motor power from the ${reg.outputV.toFixed(1)} V logic rail (${reg.label}) instead of the battery. Motor current flows through the regulator and collapses the rail.`,
      componentIds: [motorOnLogic.driverId ?? motorOnLogic.componentId, ...(boardDef ? [boardDef.componentId] : [])],
    });
  }
  for (const d of drivers) {
    if (!d.supplyNetId || !supplyNetIds.has(d.supplyNetId)) {
      warnings.push({
        code: 'DRIVER_UNPOWERED',
        severity: 'warning',
        message: `Motor driver ${d.id} has no supply connected.`,
        componentIds: [d.id],
      });
    }
  }
  for (const m of motors) {
    if (!m.driverId) {
      warnings.push({
        code: 'MOTOR_UNWIRED',
        severity: 'warning',
        message: `Motor ${m.id} is not connected to a motor driver output.`,
        componentIds: [m.id],
      });
    }
  }
  if (boardDef && boardInfo) {
    const battery = sources.find((s) => s.kind === 'battery');
    if (battery && battery.minusNetId) {
      const boardGndNets = boardInfo.part.electrical.pins
        .filter((p) => p.role === 'ground')
        .map((p) => netIdOf(netlist, boardInfo.componentId, p.id));
      if (!boardGndNets.includes(battery.minusNetId)) {
        warnings.push({
          code: 'MISSING_COMMON_GROUND',
          severity: 'warning',
          message: `Battery ${battery.id} ground is not connected to the ${boardInfo.part.name} ground — the driver and MCU need a common ground.`,
          componentIds: [battery.id, boardInfo.componentId],
        });
      }
    }
  }
  if (boardDef && sources.length === 0) {
    warnings.push({
      code: 'IMPLICIT_USB_POWER',
      severity: 'info',
      message: `${boardInfo?.part.name ?? 'Board'} has no external power source; the 5V rail is fed by an implicit USB supply (500 mA).`,
      componentIds: [boardDef.componentId],
    });
  }

  // ── Pin map ────────────────────────────────────────────────────────────────
  const pinMap: ElectricalModel['pinMap'] = {};
  if (boardDef) {
    for (const p of boardDef.pins) {
      pinMap[p.pinId] = { netId: p.netId, targets: p.targets };
    }
  }

  const model: ElectricalModel = {
    board: boardDef,
    nets: netlist.nets.map((n) => ({ id: n.id, kind: n.net.kind, ...(n.net.name ? { name: n.net.name } : {}) })),
    sources,
    regulators,
    drivers,
    loads,
    relays,
    pumps,
    capacitors,
    wiringFaults: warnings,
    pinMap,
    initialBatterySoc: opts.initialSoc ?? 0.85,
    brownoutThresholdV,
  };

  return { model, motors, servos, netlist };
}
