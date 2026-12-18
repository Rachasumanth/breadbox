import type {
  ProjectDoc,
  ComponentPackage,
  Pin,
  PinRef,
  Net,
  PartLookup,
  BoardRules,
} from '@breadbox/schema';

export interface ResolvedPin {
  ref: PinRef;
  key: string;
  componentId: string;
  partId: string;
  part: ComponentPackage;
  pin: Pin;
  netId?: string;
  netKind?: Net['kind'];
  boardRules?: BoardRules;
}

export interface ResolvedNet {
  id: string;
  net: Net;
  pins: ResolvedPin[];
  /** Voltage of the net if it is a power rail fed by a board rail pin. */
  railVoltage?: number;
  railId?: string;
}

export interface BoardInfo {
  componentId: string;
  part: ComponentPackage;
  rules: BoardRules;
}

export interface Netlist {
  doc: ProjectDoc;
  catalog: PartLookup;
  pins: Map<string, ResolvedPin>;
  nets: ResolvedNet[];
  boards: BoardInfo[];
  board?: BoardInfo;
}

export function pinKey(ref: PinRef): string {
  return `${ref.componentId}:${ref.pinId}`;
}

export function buildNetlist(doc: ProjectDoc, catalog: PartLookup): Netlist {
  const pins = new Map<string, ResolvedPin>();
  const boards: BoardInfo[] = [];

  for (const [componentId, comp] of Object.entries(doc.components)) {
    const part = catalog.get(comp.partId);
    if (!part) continue;
    const rules = part.electrical.boardRules;
    if (rules) boards.push({ componentId, part, rules });
    for (const pin of part.electrical.pins) {
      const ref = { componentId, pinId: pin.id };
      pins.set(pinKey(ref), {
        ref,
        key: pinKey(ref),
        componentId,
        partId: comp.partId,
        part,
        pin,
        boardRules: rules,
      });
    }
  }

  const nets: ResolvedNet[] = [];
  for (const [id, net] of Object.entries(doc.nets)) {
    const resolved: ResolvedPin[] = [];
    for (const ref of net.connections) {
      const rp = pins.get(pinKey(ref));
      if (rp) resolved.push(rp);
    }
    for (const rp of resolved) {
      rp.netId = id;
      rp.netKind = net.kind;
    }
    // Determine if this net is a named board rail (5V / 3V3 / VIN)
    let railVoltage: number | undefined;
    let railId: string | undefined;
    for (const rp of resolved) {
      if (rp.boardRules && rp.pin.role === 'power' && rp.pin.rail) {
        railId = rp.pin.rail;
        railVoltage = rp.pin.voltageDomain;
      }
    }
    nets.push({ id, net, pins: resolved, railVoltage, railId });
  }

  return { doc, catalog, pins, nets, boards, board: boards[0] };
}

export function findNetOf(netlist: Netlist, ref: PinRef): ResolvedNet | undefined {
  const rp = netlist.pins.get(pinKey(ref));
  if (!rp?.netId) return undefined;
  return netlist.nets.find((n) => n.id === rp.netId);
}

export function boardGroundNets(netlist: Netlist): ResolvedNet[] {
  return netlist.nets.filter((n) =>
    n.pins.some((p) => p.boardRules !== undefined && p.pin.role === 'ground'),
  );
}

export function isGroundedThroughBoard(netlist: Netlist, netId: string | undefined): boolean {
  if (!netId) return false;
  return boardGroundNets(netlist).some((n) => n.id === netId);
}

export function boardPinByRole(netlist: Netlist, role: string): ResolvedPin[] {
  return [...netlist.pins.values()].filter((p) => p.boardRules && p.pin.role === role);
}

export function connectedPinsOfComponent(netlist: Netlist, componentId: string): ResolvedPin[] {
  return [...netlist.pins.values()].filter((p) => p.componentId === componentId && p.netId !== undefined);
}
