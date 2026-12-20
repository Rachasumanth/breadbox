// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolDefinition } from '@breadbox/tool-registry';
import type { AgentTool } from './types.js';

/**
 * Canonical mapping between `@breadbox/tool-registry` (MCP / OpenAI-style registry, 21 tools)
 * and `@breadbox/agent-sdk` (AgentRunner tool suite, 48 tools).
 *
 * Only 4 tools share the exact same name across both packages:
 *   - `place_component` (reconciled: registry supports `rotationDeg` in addition to `rotation`;
 *      SDK requires only `partId` and defaults `position` to `[0, 0, 0]`, registry requires `position`)
 *   - `connect_pins` (registry uses `{ from, to, netId?, color? }`; SDK uses `{ a, b, color? }` and delegates)
 *   - `generate_chassis` (shared CAD plate generator; registry also exposes `holeDiameterMm` and forwards `cadCutouts`)
 *   - `generate_enclosure` (shared CAD enclosure generator; registry also exposes `filletMm`, sets `multiPart: true`, forwards `cadCutouts`)
 *
 * Semantic aliases (different names, overlapping responsibilities) are listed in
 * `LEGACY_TO_SDK_TOOL_MAP` so callers and parity tests share a single source of truth.
 */
export interface ToolMappingEntry {
  legacyName: string;
  sdkName: string | null;
  relation: 'exact' | 'alias' | 'legacy-only';
  /** Argument name translations when invoking legacy from SDK-shaped args (sdkKey -> legacyKey). */
  argRenames?: Record<string, string>;
  notes?: string;
}

export const TOOL_MAPPING: readonly ToolMappingEntry[] = [
  { legacyName: 'get_scene_summary', sdkName: 'get_project_summary', relation: 'alias' },
  { legacyName: 'list_catalog', sdkName: 'search_part_catalog', relation: 'alias', notes: 'Both support query, category (9 schema categories), and limit.' },
  { legacyName: 'get_component_spec', sdkName: 'inspect_part_specs', relation: 'alias' },
  { legacyName: 'run_erc', sdkName: 'get_diagnostics', relation: 'alias', notes: 'SDK also runs mechanical + CAD DFM checks.' },
  { legacyName: 'simulate_power_budget', sdkName: null, relation: 'legacy-only', notes: 'Direct DC rail solver across idle/start/stall/burst scenarios.' },
  { legacyName: 'run_fmea', sdkName: 'run_fmea', relation: 'exact', notes: 'Read-only deterministic fault-injection FMEA matrix using ERC and power verifiers.' },
  { legacyName: 'read_firmware', sdkName: 'vfs_read', relation: 'alias', notes: 'Registry returns full firmware object; SDK reads line ranges.' },
  { legacyName: 'get_bom', sdkName: null, relation: 'legacy-only', notes: 'Used by POST /bom and MCP.' },
  {
    legacyName: 'place_component',
    sdkName: 'place_component',
    relation: 'exact',
    notes: 'Registry requires `position` (3-tuple); SDK defaults missing `position` to [0,0,0]. Both accept `id`, `label`, `rotation`, and `rotationDeg` (extrinsic XYZ).',
  },
  { legacyName: 'move_component', sdkName: 'move_rotate_component', relation: 'alias', notes: 'Registry requires `position` and accepts `rotation` or `rotationDeg`.' },
  { legacyName: 'remove_component', sdkName: 'delete_component', relation: 'alias' },
  {
    legacyName: 'connect_pins',
    sdkName: 'connect_pins',
    relation: 'exact',
    argRenames: { a: 'from', b: 'to' },
    notes: 'Registry uses `from`/`to` (+ optional `netId`, `color`); SDK uses `a`/`b` (+ optional `color`) and delegates to registry.',
  },
  { legacyName: 'disconnect_pin', sdkName: 'disconnect_net', relation: 'alias', notes: 'SDK accepts either `pin` or `netId`.' },
  { legacyName: 'write_firmware', sdkName: 'vfs_write', relation: 'alias', notes: 'Registry replaces full firmware files map; SDK writes one file at a time.' },
  { legacyName: 'compile_firmware', sdkName: 'run_verifiers', relation: 'alias', notes: 'SDK wraps compile inside `run_verifiers` with `which: ["compile"]`.' },
  { legacyName: 'run_simulation', sdkName: 'run_sim_rollout', relation: 'alias', notes: 'Registry accepts `envEvents`/`buttonEvents`/`faultEvents`/`arenaEnvironment`; SDK `run_sim_test_script` also wraps `run_simulation`.' },
  { legacyName: 'generate_chassis', sdkName: 'generate_chassis', relation: 'exact', notes: 'Registry adds optional `holeDiameterMm` and forwards `build.cadCutouts`.' },
  { legacyName: 'generate_enclosure', sdkName: 'generate_enclosure', relation: 'exact', notes: 'Registry adds optional `filletMm`, sets `multiPart: true`, and forwards `build.cadCutouts`.' },
  { legacyName: 'add_mount_for_part', sdkName: 'generate_standoffs_and_mounts', relation: 'alias', notes: 'Both default to `standoffs` with `multiPart: true`.' },
  { legacyName: 'add_cutout', sdkName: 'add_cad_cutout', relation: 'alias', notes: 'Registry also accepts `target`, `xMm`, `zMm`.' },
  { legacyName: 'auto_arrange_for_chassis', sdkName: 'mount_components_on_chassis', relation: 'alias', notes: 'Registry arranges components on the Z=0 XY plane; SDK also builds the chassis plate at z=thicknessMm.' },
  { legacyName: 'run_printability_check', sdkName: 'get_diagnostics', relation: 'alias', notes: 'Registry checks a single CAD kind with `multiPart: true` for enclosure/standoffs.' },
] as const;

export const LEGACY_TO_SDK_TOOL_MAP: Record<string, ToolMappingEntry> = Object.fromEntries(
  TOOL_MAPPING.map((entry) => [entry.legacyName, entry]),
);

/**
 * Translate SDK-shaped arguments for an exact-overlap tool into legacy tool-registry arguments.
 * Currently remaps `connect_pins` (`a`/`b` -> `from`/`to`); all other tools pass through unchanged.
 */
export function normalizeArgsForRegistry(toolName: string, sdkArgs: Record<string, unknown>): Record<string, unknown> {
  const entry = LEGACY_TO_SDK_TOOL_MAP[toolName];
  if (!entry?.argRenames) return { ...sdkArgs };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sdkArgs)) {
    const mappedKey = Object.hasOwn(entry.argRenames, k) ? entry.argRenames[k] : k;
    out[mappedKey] = v;
  }
  return out;
}

/**
 * Compare a legacy ToolDefinition's JSON Schema against an AgentTool's JSON Schema.
 * Reports property-set and required-field mismatches after applying any documented `argRenames`.
 */
export function diffToolSchemas(
  legacyTool: Pick<ToolDefinition, 'name' | 'parameters'>,
  sdkTool: Pick<AgentTool, 'name' | 'parameters'>,
  argRenames: Record<string, string> = {},
): {
  missingInLegacy: string[];
  missingInSdk: string[];
  requiredOnlyInLegacy: string[];
  requiredOnlyInSdk: string[];
} {
  const rename = (key: string) => (Object.hasOwn(argRenames, key) ? argRenames[key] : key);
  const legacyProps = Object.keys(((legacyTool.parameters as any)?.properties ?? {}) as Record<string, unknown>);
  const sdkProps = Object.keys(((sdkTool.parameters as any)?.properties ?? {}) as Record<string, unknown>).map(rename);
  const legacyReq = new Set<string>(((legacyTool.parameters as any)?.required ?? []) as string[]);
  const sdkReq = new Set<string>((((sdkTool.parameters as any)?.required ?? []) as string[]).map(rename));
  const legacySet = new Set(legacyProps);
  const sdkSet = new Set(sdkProps);
  return {
    missingInLegacy: sdkProps.filter((k) => !legacySet.has(k)),
    missingInSdk: legacyProps.filter((k) => !sdkSet.has(k)),
    requiredOnlyInLegacy: [...legacyReq].filter((k) => !sdkReq.has(k)),
    requiredOnlyInSdk: [...sdkReq].filter((k) => !legacyReq.has(k)),
  };
}
