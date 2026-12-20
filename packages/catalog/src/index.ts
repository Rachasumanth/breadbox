import {
  componentPackageSchema,
  type ComponentPackage,
  type PartLookup,
  type BoardRules,
} from '@breadbox/schema';
import { PARTS } from './parts.js';

export const CATALOG_VERSION = '0.1.0';

export interface Catalog extends PartLookup {
  /** All parts whose electrical.boardRules is defined. */
  boards(): ComponentPackage[];
  getBoardRules(partId: string): BoardRules | undefined;
  has(partId: string): boolean;
  validate(): { ok: boolean; issues: Array<{ partId: string; message: string }> };
}

export function createCatalog(parts: ComponentPackage[] = PARTS): Catalog {
  const byId = new Map<string, ComponentPackage>();
  const issues: Array<{ partId: string; message: string }> = [];

  for (const raw of parts) {
    const parsed = componentPackageSchema.safeParse(raw);
    if (!parsed.success) {
      issues.push({ partId: (raw as { id?: string }).id ?? '<unknown>', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      continue;
    }
    const part = parsed.data;
    if (byId.has(part.id)) {
      issues.push({ partId: part.id, message: 'Duplicate part id' });
      continue;
    }
    // Invariant: pin ids unique
    const pinIds = new Set<string>();
    for (const p of part.electrical.pins) {
      if (pinIds.has(p.id)) issues.push({ partId: part.id, message: `Duplicate pin id ${p.id}` });
      pinIds.add(p.id);
    }
    // Invariant: board parts have boardRules and matching boardId
    if (part.category === 'board' && !part.electrical.boardRules) {
      issues.push({ partId: part.id, message: 'Board part is missing electrical.boardRules' });
    }
    if (part.electrical.boardRules && part.electrical.boardRules.boardId !== part.id) {
      issues.push({ partId: part.id, message: 'boardRules.boardId does not match part id' });
    }
    // Invariant: bbox positive
    if (part.mechanical.bbox.some((n) => n <= 0)) {
      issues.push({ partId: part.id, message: 'mechanical.bbox must be positive' });
    }
    // Invariant: offers have valid prices
    for (const o of part.sourcing.offers) {
      if (o.priceMinor < 0) issues.push({ partId: part.id, message: 'Negative offer price' });
    }
    byId.set(part.id, part);
  }

  return {
    version: CATALOG_VERSION,
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    boards: () => [...byId.values()].filter((p) => !!p.electrical.boardRules),
    getBoardRules: (id) => byId.get(id)?.electrical.boardRules,
    validate: () => ({ ok: issues.length === 0, issues }),
  };
}

export const catalog: Catalog = createCatalog();

export { PARTS } from './parts.js';
export {
  getBoardCapabilities,
  listBoardCapabilities,
  getSimulationSupportMatrix,
  findCompatibleBoards,
  type McuFamily,
  type SupportedFramework,
  type SimulationRuntime,
  type HardwareCaveatSeverity,
  type HardwareCaveatCategory,
  type HardwareCaveat,
  type I2cBusProfile,
  type SpiBusProfile,
  type UartBusProfile,
  type BoardCapabilityProfile,
  type SimulationSupportEntry,
  type BoardRequirements,
} from './boardCapabilities.js';

/** Find the first board component in a project doc (helper used by verifiers/sim). */
export function findBoard(
  doc: { components: Record<string, { partId: string }> },
  cat: PartLookup = catalog,
): { componentId: string; part: ComponentPackage; rules: BoardRules } | undefined {
  for (const [componentId, comp] of Object.entries(doc.components)) {
    const part = cat.get(comp.partId);
    const rules = part?.electrical.boardRules;
    if (part && rules) return { componentId, part, rules };
  }
  return undefined;
}
export * from './strictValidator.js';
