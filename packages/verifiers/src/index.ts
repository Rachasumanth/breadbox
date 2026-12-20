import type { Diagnostic, ProjectDoc, PartLookup, Firmware } from '@breadbox/schema';
import { runErc, sortDiagnostics } from './erc.js';
import { simulatePowerBudget, applyPatch } from './power.js';

export * from './netlist.js';
export * from './erc.js';
export * from './power.js';

export interface VerifyOptions {
  firmware?: Firmware;
  includePower?: boolean;
  scenarios?: Array<'idle' | 'motor_start' | 'motor_stall' | 'wifi_burst'>;
}

export interface VerifyReport {
  diagnostics: Diagnostic[];
  errors: number;
  warnings: number;
  info: number;
  power?: ReturnType<typeof simulatePowerBudget>;
}

/**
 * Run all deterministic T0/T2 verifiers over a project document.
 */
export function verifyProject(doc: ProjectDoc, catalog: PartLookup, opts: VerifyOptions = {}): VerifyReport {
  const erc = runErc(doc, catalog, { firmware: opts.firmware });
  const power = opts.includePower === false ? undefined : simulatePowerBudget(doc, catalog, opts.scenarios);
  const diagnostics = sortDiagnostics([...erc, ...(power?.diagnostics ?? [])]);
  return {
    diagnostics,
    errors: diagnostics.filter((d) => d.severity === 'error').length,
    warnings: diagnostics.filter((d) => d.severity === 'warning').length,
    info: diagnostics.filter((d) => d.severity === 'info').length,
    power,
  };
}

export { applyPatch };
export * from './fmea.js';
