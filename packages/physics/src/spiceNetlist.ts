import type { ComponentInstance, PartLookup, ProjectDoc } from '@breadbox/schema';

export type SpiceComponentKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'diode'
  | 'bjt'
  | 'mosfet'
  | 'dc_motor'
  | 'voltage_source'
  | 'current_source';

export interface SpiceResistor {
  kind: 'resistor';
  id: string;
  nodes: [string, string];
  resistanceOhm: number;
}

export interface SpiceCapacitor {
  kind: 'capacitor';
  id: string;
  nodes: [string, string];
  capacitanceF: number;
  initialV?: number;
}

export interface SpiceInductor {
  kind: 'inductor';
  id: string;
  nodes: [string, string];
  inductanceH: number;
  initialA?: number;
}

export interface SpiceDiode {
  kind: 'diode';
  id: string;
  /** [anode, cathode] */
  nodes: [string, string];
  model?: 'D_GEN' | 'D_SCHOTTKY' | 'D_LED' | string;
}

export interface SpiceBjt {
  kind: 'bjt';
  id: string;
  /** [collector, base, emitter] */
  nodes: [string, string, string];
  polarity: 'npn' | 'pnp';
  model?: string;
}

export interface SpiceMosfet {
  kind: 'mosfet';
  id: string;
  /** [drain, gate, source, bulk?] — bulk defaults to source */
  nodes: [string, string, string] | [string, string, string, string];
  polarity: 'nmos' | 'pmos';
  model?: string;
}

export interface SpiceDcMotor {
  kind: 'dc_motor';
  id: string;
  /** [positive, negative] */
  nodes: [string, string];
  resistanceOhm: number;
  inductanceH: number;
  backEmfV?: number;
}

export interface SpiceVoltageSource {
  kind: 'voltage_source';
  id: string;
  /** [positive, negative] */
  nodes: [string, string];
  voltageV: number;
  rintOhm?: number;
  waveform?: {
    type: 'dc' | 'pulse';
    /** For pulse: [v1, v2, td, tr, tf, pw, per] */
    v1?: number;
    v2?: number;
    tdS?: number;
    trS?: number;
    tfS?: number;
    pwS?: number;
    perS?: number;
  };
}

export interface SpiceCurrentSource {
  kind: 'current_source';
  id: string;
  /** [from, to] (conventional current flows from node[0] into source to node[1]) */
  nodes: [string, string];
  currentA: number;
}

export type SpiceElement =
  | SpiceResistor
  | SpiceCapacitor
  | SpiceInductor
  | SpiceDiode
  | SpiceBjt
  | SpiceMosfet
  | SpiceDcMotor
  | SpiceVoltageSource
  | SpiceCurrentSource;

export interface SpiceModelDef {
  name: string;
  type: 'D' | 'NPN' | 'PNP' | 'NMOS' | 'PMOS';
  params?: Record<string, number>;
}

export interface SpiceConvergenceOptions {
  reltol?: number;
  abstol?: number;
  vntol?: number;
  gmin?: number;
  itl1?: number;
  itl2?: number;
  itl4?: number;
  method?: 'trap' | 'gear';
}

export interface SpiceNetlistInput {
  title?: string;
  elements: SpiceElement[];
  models?: SpiceModelDef[];
  /** Raw SPICE directives subject to strict allowlist & injection validation. */
  directives?: string[];
  /** Explicit ground net/node names to alias to SPICE node "0". */
  groundNames?: string[];
  convergence?: SpiceConvergenceOptions;
  /** Require a ground node "0" in the generated netlist (default: true). */
  requireGround?: boolean;
}

export interface SpiceNetlistResult {
  ok: boolean;
  netlist: string;
  nodes: string[];
  nodeMap: Record<string, string>;
  elementCount: number;
  models: string[];
  warnings: string[];
  errors: string[];
}

export const SAFE_SPICE_DIRECTIVES = new Set([
  '.op',
  '.dc',
  '.ac',
  '.tran',
  '.options',
  '.model',
  '.ic',
  '.nodeset',
  '.print',
  '.plot',
  '.save',
  '.temp',
  '.param',
  '.end',
]);

const FORBIDDEN_DIRECTIVES = new Set([
  '.shell',
  '.system',
  '.cshell',
  '.exec',
  '.include',
  '.inc',
  '.lib',
  '.control',
  '.endc',
  '.wrdata',
  '.write',
  '.load',
  '.source',
  '.pipe',
  '.chdir',
  '.cd',
  '.edit',
  '.destroy',
  '.quit',
  '.exit',
  '.alter',
]);

const GROUND_NAME_SET = new Set([
  '0',
  'gnd',
  'ground',
  'vss',
  'agnd',
  'dgnd',
  'pgnd',
  'com',
  'return',
  'neg',
]);

const DEFAULT_MODELS: Record<string, SpiceModelDef> = {
  D_GEN: { name: 'D_GEN', type: 'D', params: { Is: 1e-14, N: 1.0, Rs: 0.05 } },
  D_SCHOTTKY: { name: 'D_SCHOTTKY', type: 'D', params: { Is: 1e-6, N: 1.05, Rs: 0.08 } },
  D_LED: { name: 'D_LED', type: 'D', params: { Is: 1e-19, N: 1.8, Rs: 5 } },
  Q_NPN: { name: 'Q_NPN', type: 'NPN', params: { Is: 1e-14, Bf: 150, Vaf: 100 } },
  Q_PNP: { name: 'Q_PNP', type: 'PNP', params: { Is: 1e-14, Bf: 120, Vaf: 80 } },
  M_NMOS: { name: 'M_NMOS', type: 'NMOS', params: { Vto: 1.5, Kp: 0.5, Rd: 0.05, Rs: 0.05 } },
  M_PMOS: { name: 'M_PMOS', type: 'PMOS', params: { Vto: -1.5, Kp: 0.35, Rd: 0.08, Rs: 0.08 } },
};

const MAX_IDENTIFIER_LEN = 48;
const MAX_DIRECTIVE_LEN = 240;
const MAX_TITLE_LEN = 120;
const MAX_ELEMENTS = 10_000;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const INJECTION_TOKEN_RE = /[`$;|><&\r\n\x00]|\$\(|\.\.[\\/]/;
const SAFE_MODEL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

function finiteInRange(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

function formatSpiceNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e-3 && abs < 1e6) {
    return Number(n.toPrecision(6)).toString();
  }
  return n.toExponential(4);
}

/** Check whether a raw string contains control chars or shell/SPICE injection tokens. */
export function hasSpiceInjection(raw: string): boolean {
  return CONTROL_CHAR_RE.test(raw) || INJECTION_TOKEN_RE.test(raw);
}

/** Sanitize a free-form title into a single safe SPICE comment line. */
function sanitizeTitle(raw: string | undefined): string {
  const cleaned = (raw ?? 'Breadbox SPICE netlist')
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .replace(/[`$|><;]/g, '')
    .trim()
    .slice(0, MAX_TITLE_LEN);
  return cleaned.length > 0 ? cleaned : 'Breadbox SPICE netlist';
}

/**
 * Sanitize an arbitrary net name into a safe ngspice node identifier.
 * Ground aliases map to `"0"`.
 */
export function sanitizeSpiceNode(raw: string, extraGroundNames?: Set<string>): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === '0' || GROUND_NAME_SET.has(lower) || extraGroundNames?.has(lower)) {
    return '0';
  }
  let sanitized = trimmed.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!sanitized) sanitized = 'n_unnamed';
  if (/^[0-9]/.test(sanitized)) sanitized = `n_${sanitized}`;
  if (sanitized.toLowerCase() === 'gnd') return '0';
  return sanitized.slice(0, MAX_IDENTIFIER_LEN);
}

/** Sanitize a SPICE element designator ensuring the required prefix letter. */
function sanitizeElementName(prefix: string, rawId: string, usedNames: Set<string>): string {
  const cleaned = rawId.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  const baseBody = cleaned.length > 0 ? cleaned : 'el';
  const base = `${prefix}_${baseBody}`.slice(0, MAX_IDENTIFIER_LEN - 4);
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Validate a raw SPICE directive line against the safe allowlist and injection rules.
 * Returns `{ ok: true, line }` or `{ ok: false, error }`.
 */
export function validateSpiceDirective(raw: string): { ok: boolean; line?: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Directive must be a string' };
  }
  if (raw.length > MAX_DIRECTIVE_LEN) {
    return { ok: false, error: `Directive exceeds max length (${MAX_DIRECTIVE_LEN})` };
  }
  if (/[\r\n\x00]/.test(raw)) {
    return { ok: false, error: 'Directive contains forbidden newline or NUL character' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Directive is empty' };
  }
  // Allow plain comments starting with '*' only if free of control chars/injection
  if (trimmed.startsWith('*')) {
    if (hasSpiceInjection(trimmed)) {
      return { ok: false, error: `Comment directive rejected due to unsafe characters: "${trimmed}"` };
    }
    return { ok: true, line: trimmed };
  }
  if (INJECTION_TOKEN_RE.test(trimmed) || CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: `Directive rejected due to forbidden injection characters: "${trimmed}"` };
  }
  if (!trimmed.startsWith('.')) {
    return { ok: false, error: `Directive must start with a '.' command: "${trimmed}"` };
  }
  // Reject SPICE line continuation markers or inline shell invocations
  if (/^\+/.test(trimmed) || /\b(shell|system|cshell|exec|include|inc|lib|wrdata|source)\b/i.test(trimmed)) {
    return { ok: false, error: `Directive rejected by security filter: "${trimmed}"` };
  }
  const head = trimmed.split(/\s+/, 1)[0].toLowerCase();
  if (FORBIDDEN_DIRECTIVES.has(head)) {
    return { ok: false, error: `Forbidden SPICE directive "${head}"` };
  }
  if (!SAFE_SPICE_DIRECTIVES.has(head)) {
    return { ok: false, error: `Directive "${head}" is not in the safe allowlist` };
  }
  // Restrict file-path characters inside directives such as .save / .print / .model
  if (head === '.save' || head === '.print' || head === '.plot') {
    if (/[\\/]/.test(trimmed)) {
      return { ok: false, error: `Path characters are not allowed in "${head}" directive` };
    }
  }
  return { ok: true, line: trimmed };
}

function buildOptionsLine(opts?: SpiceConvergenceOptions): string {
  const reltol = finiteInRange(opts?.reltol, 1e-9, 0.1) ?? 1e-3;
  const abstol = finiteInRange(opts?.abstol, 1e-18, 1e-3) ?? 1e-12;
  const vntol = finiteInRange(opts?.vntol, 1e-12, 1e-1) ?? 1e-6;
  const gmin = finiteInRange(opts?.gmin, 1e-18, 1e-3) ?? 1e-12;
  const itl1 = Math.round(finiteInRange(opts?.itl1, 10, 5000) ?? 200);
  const itl2 = Math.round(finiteInRange(opts?.itl2, 10, 5000) ?? 100);
  const itl4 = Math.round(finiteInRange(opts?.itl4, 10, 5000) ?? 100);
  const method = opts?.method === 'trap' ? 'trap' : 'gear';
  return `.options reltol=${formatSpiceNum(reltol)} abstol=${formatSpiceNum(abstol)} vntol=${formatSpiceNum(vntol)} gmin=${formatSpiceNum(gmin)} itl1=${itl1} itl2=${itl2} itl4=${itl4} method=${method}`;
}

function formatModelLine(model: SpiceModelDef): { ok: boolean; line?: string; error?: string } {
  if (!SAFE_MODEL_NAME_RE.test(model.name)) {
    return { ok: false, error: `Invalid SPICE model name "${model.name}"` };
  }
  const paramEntries = Object.entries(model.params ?? {});
  const formattedParams: string[] = [];
  for (const [key, value] of paramEntries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(key)) {
      return { ok: false, error: `Invalid model parameter name "${key}" on model "${model.name}"` };
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ok: false, error: `Non-finite model parameter "${key}" on model "${model.name}"` };
    }
    formattedParams.push(`${key}=${formatSpiceNum(value)}`);
  }
  const paramStr = formattedParams.length > 0 ? `(${formattedParams.join(' ')})` : '';
  return { ok: true, line: `.model ${model.name} ${model.type}${paramStr}` };
}

/**
 * Build a validated, injection-safe ngspice netlist from an explicit circuit topology.
 */
export function buildSpiceNetlist(input: SpiceNetlistInput): SpiceNetlistResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodeMap: Record<string, string> = {};
  const usedNodeNames = new Set<string>();
  const usedElementNames = new Set<string>();
  const nodeDegree = new Map<string, number>();
  const modelDefs = new Map<string, SpiceModelDef>();

  if (!Array.isArray(input.elements) || input.elements.length === 0) {
    return {
      ok: false,
      netlist: '',
      nodes: [],
      nodeMap: {},
      elementCount: 0,
      models: [],
      warnings,
      errors: ['Netlist requires at least one circuit element'],
    };
  }
  if (input.elements.length > MAX_ELEMENTS) {
    return {
      ok: false,
      netlist: '',
      nodes: [],
      nodeMap: {},
      elementCount: 0,
      models: [],
      warnings,
      errors: [`Too many elements (${input.elements.length} > ${MAX_ELEMENTS})`],
    };
  }

  const extraGroundNames = new Set((input.groundNames ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean));

  const mapNode = (rawNode: string, elementId: string): string | undefined => {
    if (typeof rawNode !== 'string' || rawNode.trim().length === 0) {
      errors.push(`Element "${elementId}" has an empty node name`);
      return undefined;
    }
    if (hasSpiceInjection(rawNode)) {
      errors.push(`Element "${elementId}" node name contains forbidden characters: "${rawNode}"`);
      return undefined;
    }
    if (rawNode.trim().startsWith('.')) {
      errors.push(`Element "${elementId}" node name must not start with '.'`);
      return undefined;
    }
    if (nodeMap[rawNode] !== undefined) {
      return nodeMap[rawNode];
    }
    const base = sanitizeSpiceNode(rawNode, extraGroundNames);
    if (base === '0') {
      nodeMap[rawNode] = '0';
      usedNodeNames.add('0');
      return '0';
    }
    let candidate = base;
    let suffix = 2;
    while (usedNodeNames.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}`;
      suffix += 1;
    }
    usedNodeNames.add(candidate.toLowerCase());
    nodeMap[rawNode] = candidate;
    return candidate;
  };

  const bumpDegree = (node: string) => {
    nodeDegree.set(node, (nodeDegree.get(node) ?? 0) + 1);
  };

  // Pre-register caller-provided models (validated)
  for (const m of input.models ?? []) {
    if (!SAFE_MODEL_NAME_RE.test(m.name)) {
      errors.push(`Invalid SPICE model name "${m.name}"`);
      continue;
    }
    modelDefs.set(m.name, m);
  }

  const ensureModel = (name: string | undefined, fallbackName: string): string | undefined => {
    const target = name?.trim() || fallbackName;
    if (!SAFE_MODEL_NAME_RE.test(target)) {
      errors.push(`Invalid SPICE model reference "${target}"`);
      return undefined;
    }
    if (!modelDefs.has(target)) {
      const builtIn = DEFAULT_MODELS[target];
      if (!builtIn) {
        errors.push(`Unknown SPICE model "${target}"`);
        return undefined;
      }
      modelDefs.set(target, builtIn);
    }
    return target;
  };

  const elementLines: string[] = [];

  for (const el of input.elements) {
    if (!el || typeof el.id !== 'string' || el.id.trim().length === 0) {
      errors.push('Element has an empty id');
      continue;
    }
    if (hasSpiceInjection(el.id)) {
      errors.push(`Element id contains forbidden characters: "${el.id}"`);
      continue;
    }

    switch (el.kind) {
      case 'resistor': {
        const n1 = mapNode(el.nodes[0], el.id);
        const n2 = mapNode(el.nodes[1], el.id);
        if (!n1 || !n2) break;
        if (!Number.isFinite(el.resistanceOhm) || el.resistanceOhm <= 0) {
          errors.push(`Resistor "${el.id}" requires finite positive resistanceOhm`);
          break;
        }
        const name = sanitizeElementName('R', el.id, usedElementNames);
        elementLines.push(`${name} ${n1} ${n2} ${formatSpiceNum(el.resistanceOhm)}`);
        bumpDegree(n1);
        bumpDegree(n2);
        break;
      }
      case 'capacitor': {
        const n1 = mapNode(el.nodes[0], el.id);
        const n2 = mapNode(el.nodes[1], el.id);
        if (!n1 || !n2) break;
        if (!Number.isFinite(el.capacitanceF) || el.capacitanceF <= 0) {
          errors.push(`Capacitor "${el.id}" requires finite positive capacitanceF`);
          break;
        }
        let icSuffix = '';
        if (el.initialV !== undefined) {
          if (!Number.isFinite(el.initialV)) {
            errors.push(`Capacitor "${el.id}" requires finite initialV`);
            break;
          }
          icSuffix = ` IC=${formatSpiceNum(el.initialV)}`;
        }
        const name = sanitizeElementName('C', el.id, usedElementNames);
        elementLines.push(`${name} ${n1} ${n2} ${formatSpiceNum(el.capacitanceF)}${icSuffix}`);
        bumpDegree(n1);
        bumpDegree(n2);
        break;
      }
      case 'inductor': {
        const n1 = mapNode(el.nodes[0], el.id);
        const n2 = mapNode(el.nodes[1], el.id);
        if (!n1 || !n2) break;
        if (!Number.isFinite(el.inductanceH) || el.inductanceH <= 0) {
          errors.push(`Inductor "${el.id}" requires finite positive inductanceH`);
          break;
        }
        let icSuffix = '';
        if (el.initialA !== undefined) {
          if (!Number.isFinite(el.initialA)) {
            errors.push(`Inductor "${el.id}" requires finite initialA`);
            break;
          }
          icSuffix = ` IC=${formatSpiceNum(el.initialA)}`;
        }
        const name = sanitizeElementName('L', el.id, usedElementNames);
        elementLines.push(`${name} ${n1} ${n2} ${formatSpiceNum(el.inductanceH)}${icSuffix}`);
        bumpDegree(n1);
        bumpDegree(n2);
        break;
      }
      case 'diode': {
        const nA = mapNode(el.nodes[0], el.id);
        const nK = mapNode(el.nodes[1], el.id);
        const model = ensureModel(el.model, 'D_GEN');
        if (!nA || !nK || !model) break;
        const name = sanitizeElementName('D', el.id, usedElementNames);
        elementLines.push(`${name} ${nA} ${nK} ${model}`);
        bumpDegree(nA);
        bumpDegree(nK);
        break;
      }
      case 'bjt': {
        const nC = mapNode(el.nodes[0], el.id);
        const nB = mapNode(el.nodes[1], el.id);
        const nE = mapNode(el.nodes[2], el.id);
        const fallback = el.polarity === 'pnp' ? 'Q_PNP' : 'Q_NPN';
        const model = ensureModel(el.model, fallback);
        if (!nC || !nB || !nE || !model) break;
        const name = sanitizeElementName('Q', el.id, usedElementNames);
        elementLines.push(`${name} ${nC} ${nB} ${nE} ${model}`);
        bumpDegree(nC);
        bumpDegree(nB);
        bumpDegree(nE);
        break;
      }
      case 'mosfet': {
        const nD = mapNode(el.nodes[0], el.id);
        const nG = mapNode(el.nodes[1], el.id);
        const nS = mapNode(el.nodes[2], el.id);
        const nB = el.nodes.length === 4 ? mapNode(el.nodes[3], el.id) : nS;
        const fallback = el.polarity === 'pmos' ? 'M_PMOS' : 'M_NMOS';
        const model = ensureModel(el.model, fallback);
        if (!nD || !nG || !nS || !nB || !model) break;
        const name = sanitizeElementName('M', el.id, usedElementNames);
        elementLines.push(`${name} ${nD} ${nG} ${nS} ${nB} ${model}`);
        bumpDegree(nD);
        bumpDegree(nG);
        bumpDegree(nS);
        bumpDegree(nB);
        break;
      }
      case 'dc_motor': {
        const nP = mapNode(el.nodes[0], el.id);
        const nN = mapNode(el.nodes[1], el.id);
        if (!nP || !nN) break;
        if (!Number.isFinite(el.resistanceOhm) || el.resistanceOhm <= 0) {
          errors.push(`Motor "${el.id}" requires finite positive resistanceOhm`);
          break;
        }
        if (!Number.isFinite(el.inductanceH) || el.inductanceH <= 0) {
          errors.push(`Motor "${el.id}" requires finite positive inductanceH`);
          break;
        }
        const emf = el.backEmfV ?? 0;
        if (!Number.isFinite(emf)) {
          errors.push(`Motor "${el.id}" requires finite backEmfV`);
          break;
        }
        const midRL = sanitizeNodeInternal(`mot_rl_${el.id}`, usedNodeNames);
        const rName = sanitizeElementName('R', `${el.id}_ra`, usedElementNames);
        const lName = sanitizeElementName('L', `${el.id}_la`, usedElementNames);
        if (emf !== 0) {
          const midEmf = sanitizeNodeInternal(`mot_emf_${el.id}`, usedNodeNames);
          const vName = sanitizeElementName('V', `${el.id}_bemf`, usedElementNames);
          elementLines.push(`${rName} ${nP} ${midRL} ${formatSpiceNum(el.resistanceOhm)}`);
          elementLines.push(`${lName} ${midRL} ${midEmf} ${formatSpiceNum(el.inductanceH)}`);
          elementLines.push(`${vName} ${midEmf} ${nN} DC ${formatSpiceNum(emf)}`);
          bumpDegree(midRL);
          bumpDegree(midRL);
          bumpDegree(midEmf);
          bumpDegree(midEmf);
        } else {
          elementLines.push(`${rName} ${nP} ${midRL} ${formatSpiceNum(el.resistanceOhm)}`);
          elementLines.push(`${lName} ${midRL} ${nN} ${formatSpiceNum(el.inductanceH)}`);
          bumpDegree(midRL);
          bumpDegree(midRL);
        }
        bumpDegree(nP);
        bumpDegree(nN);
        break;
      }
      case 'voltage_source': {
        const nP = mapNode(el.nodes[0], el.id);
        const nN = mapNode(el.nodes[1], el.id);
        if (!nP || !nN) break;
        if (!Number.isFinite(el.voltageV)) {
          errors.push(`Voltage source "${el.id}" requires finite voltageV`);
          break;
        }
        let sourceNode = nP;
        if (el.rintOhm !== undefined && el.rintOhm !== 0) {
          if (!Number.isFinite(el.rintOhm) || el.rintOhm < 0) {
            errors.push(`Voltage source "${el.id}" requires finite non-negative rintOhm`);
            break;
          }
          const intNode = sanitizeNodeInternal(`src_int_${el.id}`, usedNodeNames);
          const rName = sanitizeElementName('R', `${el.id}_rint`, usedElementNames);
          elementLines.push(`${rName} ${intNode} ${nP} ${formatSpiceNum(el.rintOhm)}`);
          sourceNode = intNode;
          bumpDegree(intNode);
          bumpDegree(intNode);
        }
        const vName = sanitizeElementName('V', el.id, usedElementNames);
        if (el.waveform?.type === 'pulse') {
          const { v1 = 0, v2 = el.voltageV, tdS = 0, trS = 1e-6, tfS = 1e-6, pwS = 0.01, perS = 0.02 } = el.waveform;
          if (![v1, v2, tdS, trS, tfS, pwS, perS].every(Number.isFinite)) {
            errors.push(`Voltage source "${el.id}" pulse waveform contains non-finite value`);
            break;
          }
          elementLines.push(
            `${vName} ${sourceNode} ${nN} PULSE(${formatSpiceNum(v1)} ${formatSpiceNum(v2)} ${formatSpiceNum(tdS)} ${formatSpiceNum(trS)} ${formatSpiceNum(tfS)} ${formatSpiceNum(pwS)} ${formatSpiceNum(perS)})`,
          );
        } else {
          elementLines.push(`${vName} ${sourceNode} ${nN} DC ${formatSpiceNum(el.voltageV)}`);
        }
        bumpDegree(nP);
        bumpDegree(nN);
        break;
      }
      case 'current_source': {
        const nFrom = mapNode(el.nodes[0], el.id);
        const nTo = mapNode(el.nodes[1], el.id);
        if (!nFrom || !nTo) break;
        if (!Number.isFinite(el.currentA)) {
          errors.push(`Current source "${el.id}" requires finite currentA`);
          break;
        }
        const iName = sanitizeElementName('I', el.id, usedElementNames);
        elementLines.push(`${iName} ${nFrom} ${nTo} DC ${formatSpiceNum(el.currentA)}`);
        bumpDegree(nFrom);
        bumpDegree(nTo);
        break;
      }
      default: {
        errors.push(`Unsupported element kind: ${String((el as { kind?: unknown }).kind)}`);
      }
    }
  }

  // Validate directives
  const directiveLines: string[] = [];
  for (const rawDir of input.directives ?? []) {
    const check = validateSpiceDirective(rawDir);
    if (!check.ok || !check.line) {
      errors.push(check.error ?? `Rejected directive "${rawDir}"`);
      continue;
    }
    if (check.line.toLowerCase() === '.end') continue; // emitted once at end
    directiveLines.push(check.line);
  }

  // Format model definitions
  const modelLines: string[] = [];
  for (const model of modelDefs.values()) {
    const formatted = formatModelLine(model);
    if (!formatted.ok || !formatted.line) {
      errors.push(formatted.error ?? `Invalid model "${model.name}"`);
      continue;
    }
    modelLines.push(formatted.line);
  }

  // Ground requirement
  const requireGround = input.requireGround !== false;
  const hasGround = usedNodeNames.has('0') && (nodeDegree.get('0') ?? 0) > 0;
  if (requireGround && !hasGround) {
    errors.push('Netlist requires a ground reference node "0" (MISSING_GROUND)');
  }

  // Check dangling / floating nodes
  for (const [node, deg] of nodeDegree.entries()) {
    if (node !== '0' && deg < 2) {
      warnings.push(`Floating node "${node}" has only ${deg} connection`);
    }
  }

  const allNodes = Array.from(nodeDegree.keys()).sort((a, b) => (a === '0' ? -1 : b === '0' ? 1 : a.localeCompare(b)));

  if (errors.length > 0) {
    return {
      ok: false,
      netlist: '',
      nodes: allNodes,
      nodeMap,
      elementCount: elementLines.length,
      models: Array.from(modelDefs.keys()),
      warnings,
      errors,
    };
  }

  const lines: string[] = [
    `* ${sanitizeTitle(input.title)}`,
    buildOptionsLine(input.convergence),
    ...modelLines,
    ...elementLines,
    ...directiveLines,
    '.end',
  ];

  return {
    ok: true,
    netlist: lines.join('\n') + '\n',
    nodes: allNodes,
    nodeMap,
    elementCount: elementLines.length,
    models: Array.from(modelDefs.keys()),
    warnings,
    errors: [],
  };
}

function sanitizeNodeInternal(raw: string, usedNodeNames: Set<string>): string {
  const base = sanitizeSpiceNode(raw);
  let candidate = base === '0' ? 'n_int' : base;
  let suffix = 2;
  while (usedNodeNames.has(candidate.toLowerCase())) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedNodeNames.add(candidate.toLowerCase());
  return candidate;
}

export interface ProjectSpiceOptions {
  title?: string;
  directives?: string[];
  convergence?: SpiceConvergenceOptions;
  /** Default motor inductance when part omits inductanceH (default 1 mH). */
  defaultMotorInductanceH?: number;
  /** Include un-modeled board/sensor quiescent currents as resistive loads to ground. */
  includeBaseLoad?: boolean;
}

/**
 * Convert a Breadbox `ProjectDoc` + `PartLookup` into a validated ngspice netlist.
 */
export function buildSpiceNetlistFromProject(
  doc: ProjectDoc,
  catalog: PartLookup,
  opts: ProjectSpiceOptions = {},
): SpiceNetlistResult {
  const pinToNet = new Map<string, string>();
  const groundNames: string[] = [];

  for (const net of Object.values(doc.nets ?? {})) {
    const netLabel = net.name?.trim() || net.id;
    if (net.kind === 'ground') {
      groundNames.push(netLabel);
    }
    for (const ref of net.connections) {
      pinToNet.set(`${ref.componentId}:${ref.pinId}`, netLabel);
    }
  }

  const nodeFor = (comp: ComponentInstance, pinIds: string[]): string | undefined => {
    for (const pid of pinIds) {
      const hit = pinToNet.get(`${comp.id}:${pid}`);
      if (hit) return hit;
    }
    return undefined;
  };

  const elements: SpiceElement[] = [];
  const defaultMotorL = finiteInRange(opts.defaultMotorInductanceH, 1e-9, 10) ?? 0.001;

  for (const comp of Object.values(doc.components ?? {})) {
    const part = catalog.get(comp.partId);
    const kind = part?.behavioral?.kind;
    if (!part || !kind) continue;
    const params = part.behavioral?.params ?? {};
    const pins = part.electrical.pins;

    const pickPinIdsByRole = (...roles: string[]) => pins.filter((p) => roles.includes(p.role)).map((p) => p.id);
    const pickPinIdsByRegex = (re: RegExp) => pins.filter((p) => re.test(p.id) || (p.label ? re.test(p.label) : false)).map((p) => p.id);

    switch (kind) {
      case 'power_source': {
        const pos = nodeFor(comp, [...pickPinIdsByRole('power'), ...pickPinIdsByRegex(/^(vcc|vin|pos|bat\+?|\+|vout)$/i)]);
        const neg = nodeFor(comp, [...pickPinIdsByRole('ground'), ...pickPinIdsByRegex(/^(gnd|neg|bat-|vss|-)$/i)]);
        if (!pos || !neg) continue;
        const vocV = finiteInRange(params.vocV ?? params.nominalV, -1000, 1000) ?? 5;
        const rintOhm = finiteInRange(params.rintOhm, 0, 1000) ?? 0.2;
        elements.push({
          kind: 'voltage_source',
          id: comp.id,
          nodes: [pos, neg],
          voltageV: vocV,
          rintOhm,
        });
        break;
      }
      case 'resistor': {
        if (pins.length < 2) continue;
        const n1 = nodeFor(comp, [pins[0].id]);
        const n2 = nodeFor(comp, [pins[1].id]);
        if (!n1 || !n2) continue;
        const r = finiteInRange(params.resistanceOhm, 1e-6, 1e12) ?? 1000;
        elements.push({ kind: 'resistor', id: comp.id, nodes: [n1, n2], resistanceOhm: r });
        break;
      }
      case 'capacitor': {
        if (pins.length < 2) continue;
        const n1 = nodeFor(comp, [pins[0].id]);
        const n2 = nodeFor(comp, [pins[1].id]);
        if (!n1 || !n2) continue;
        const uf = finiteInRange(params.capacitanceUf, 1e-9, 1e9) ?? 10;
        elements.push({ kind: 'capacitor', id: comp.id, nodes: [n1, n2], capacitanceF: uf * 1e-6 });
        break;
      }
      case 'diode':
      case 'led': {
        const anode = nodeFor(comp, [...pickPinIdsByRegex(/^(a|anode|pos|\+)$/i), ...(pins[0] ? [pins[0].id] : [])]);
        const cathode = nodeFor(comp, [...pickPinIdsByRegex(/^(k|c|cathode|neg|-)$/i), ...(pins[1] ? [pins[1].id] : [])]);
        if (!anode || !cathode) continue;
        elements.push({
          kind: 'diode',
          id: comp.id,
          nodes: [anode, cathode],
          model: kind === 'led' ? 'D_LED' : params.schottky ? 'D_SCHOTTKY' : 'D_GEN',
        });
        break;
      }
      case 'transistor': {
        const transType = String(params.type ?? 'npn').toLowerCase();
        if (transType === 'nmos' || transType === 'pmos') {
          const d = nodeFor(comp, [...pickPinIdsByRegex(/^(d|drain)$/i), ...(pins[0] ? [pins[0].id] : [])]);
          const g = nodeFor(comp, [...pickPinIdsByRegex(/^(g|gate)$/i), ...(pins[1] ? [pins[1].id] : [])]);
          const s = nodeFor(comp, [...pickPinIdsByRegex(/^(s|source)$/i), ...(pins[2] ? [pins[2].id] : [])]);
          if (!d || !g || !s) continue;
          elements.push({ kind: 'mosfet', id: comp.id, nodes: [d, g, s], polarity: transType });
        } else {
          const c = nodeFor(comp, [...pickPinIdsByRegex(/^(c|collector)$/i), ...(pins[0] ? [pins[0].id] : [])]);
          const b = nodeFor(comp, [...pickPinIdsByRegex(/^(b|base)$/i), ...(pins[1] ? [pins[1].id] : [])]);
          const e = nodeFor(comp, [...pickPinIdsByRegex(/^(e|emitter)$/i), ...(pins[2] ? [pins[2].id] : [])]);
          if (!c || !b || !e) continue;
          elements.push({
            kind: 'bjt',
            id: comp.id,
            nodes: [c, b, e],
            polarity: transType === 'pnp' ? 'pnp' : 'npn',
          });
        }
        break;
      }
      case 'dc_motor':
      case 'pump': {
        if (pins.length < 2) continue;
        const n1 = nodeFor(comp, [...pickPinIdsByRegex(/^(\+|pos|m1|a|vcc|in\+)$/i), pins[0].id]);
        const n2 = nodeFor(comp, [...pickPinIdsByRegex(/^(-|neg|m2|b|gnd|in-)$/i), pins[1].id]);
        if (!n1 || !n2) continue;
        const r = finiteInRange(params.resistanceOhm, 1e-4, 1e6) ?? 7.5;
        const l = finiteInRange(params.inductanceH, 1e-9, 10) ?? defaultMotorL;
        elements.push({ kind: 'dc_motor', id: comp.id, nodes: [n1, n2], resistanceOhm: r, inductanceH: l });
        break;
      }
      default: {
        if (opts.includeBaseLoad && part.electrical.typicalCurrentMa && part.electrical.typicalCurrentMa > 0) {
          const pwr = nodeFor(comp, pickPinIdsByRole('power'));
          const gnd = nodeFor(comp, pickPinIdsByRole('ground'));
          if (pwr && gnd) {
            const vNom = finiteInRange(params.nominalV ?? pins.find((p) => p.role === 'power')?.voltageDomain, 0.5, 100) ?? 5;
            const iA = Math.max(1e-6, part.electrical.typicalCurrentMa / 1000);
            elements.push({
              kind: 'resistor',
              id: `${comp.id}_load`,
              nodes: [pwr, gnd],
              resistanceOhm: vNom / iA,
            });
          }
        }
        break;
      }
    }
  }

  return buildSpiceNetlist({
    title: opts.title ?? `Breadbox project: ${doc.meta?.name ?? doc.id}`,
    elements,
    directives: opts.directives,
    groundNames,
    convergence: opts.convergence,
  });
}
