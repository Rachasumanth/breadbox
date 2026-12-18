import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Diagnostic, ProjectDoc, PartLookup } from '@breadbox/schema';

export type CadKind = 'plate' | 'enclosure';

export interface CadOptions {
  thicknessMm?: number;
  marginMm?: number;
  wallMm?: number;
  clearanceMm?: number;
  holeDiameterMm?: number;
}

export interface CadComponentInput {
  id: string;
  name: string;
  bbox: [number, number, number];
  position: [number, number, number];
  category: string;
  frames: Array<{ id: string; type: string; position: [number, number, number] }>;
}

export interface CadRequest {
  kind: CadKind;
  components: CadComponentInput[];
  options?: CadOptions;
}

export interface RawCadDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  why?: string;
  data?: Record<string, unknown>;
}

export interface CadResult {
  ok: boolean;
  error?: string;
  kind?: CadKind;
  stlBase64?: string;
  stepBase64?: string;
  dfm?: {
    watertight: boolean;
    isVolume: boolean;
    bodies: number;
    triangles: number;
    volumeMm3: number;
    surfaceAreaMm2: number;
    overhangAreaPct: number;
    minWallMm: number;
    bboxMm: [number, number, number];
  };
  extra?: Record<string, unknown>;
  diagnostics: Diagnostic[];
  options?: CadOptions;
}

const SCRIPT_CANDIDATES = [
  resolve(import.meta.dirname, '../../../services/cad/generate.py'),
  resolve(process.cwd(), 'services/cad/generate.py'),
];

export function cadScriptPath(): string {
  const found = SCRIPT_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('services/cad/generate.py not found');
  return found;
}

export function buildCadRequest(doc: ProjectDoc, catalog: PartLookup, kind: CadKind, options: CadOptions = {}): CadRequest {
  const components: CadComponentInput[] = [];
  for (const [id, comp] of Object.entries(doc.components)) {
    const part = catalog.get(comp.partId);
    if (!part) continue;
    // Pure mechanical helpers (breadboard/caster) stay out of the enclosure footprint unless they are the only parts.
    components.push({
      id,
      name: comp.label ?? part.name,
      bbox: part.mechanical.bbox as [number, number, number],
      position: comp.transform.position as [number, number, number],
      category: part.category,
      frames: part.mechanical.frames.map((f) => ({
        id: f.id,
        type: f.type,
        position: f.position as [number, number, number],
      })),
    });
  }
  return { kind, components, options };
}

export function runCad(request: CadRequest, opts: { python?: string; timeoutMs?: number } = {}): CadResult {
  const python = opts.python ?? process.env.BREADBOX_PYTHON ?? 'python3';
  let script: string;
  try {
    script = cadScriptPath();
  } catch (e) {
    return { ok: false, error: (e as Error).message, diagnostics: [] };
  }
  const res = spawnSync(python, [script], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) {
    return { ok: false, error: `CAD worker failed to start: ${res.error.message}`, diagnostics: [] };
  }
  if (res.status !== 0) {
    return { ok: false, error: `CAD worker exited with ${res.status}: ${(res.stderr || '').slice(-400)}`, diagnostics: [] };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    return { ok: false, error: `CAD worker returned invalid JSON: ${(e as Error).message}`, diagnostics: [] };
  }
  const diagnostics: Diagnostic[] = (parsed.diagnostics ?? []).map((d: RawCadDiagnostic) => ({
    code: d.code,
    severity: d.severity,
    title: d.title,
    message: d.message,
    ...(d.why ? { why: d.why } : {}),
    anchors: [],
    ...(d.data ? { data: d.data } : {}),
  }));
  if (!parsed.ok) {
    return { ok: false, error: parsed.error ?? 'CAD generation failed', diagnostics };
  }
  return {
    ok: true,
    kind: parsed.kind,
    stlBase64: parsed.stlBase64,
    stepBase64: parsed.stepBase64,
    dfm: parsed.dfm,
    extra: parsed.extra,
    diagnostics,
    options: parsed.options,
  };
}

export function generateCad(doc: ProjectDoc, catalog: PartLookup, kind: CadKind, options: CadOptions = {}): CadResult {
  if (Object.keys(doc.components).length === 0) {
    return { ok: false, error: 'Add at least one component before generating a part.', diagnostics: [] };
  }
  return runCad(buildCadRequest(doc, catalog, kind, options));
}
