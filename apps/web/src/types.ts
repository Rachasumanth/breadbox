export type Vec3 = [number, number, number];

export type CadKind = 'plate' | 'enclosure' | 'standoffs' | 'bracket-motor' | 'bracket-servo' | 'bracket-ultrasonic' | 'custom';

export interface Pin {
  id: string;
  role: string;
  direction: string;
  voltageDomain: number;
  rail?: string;
  capabilities?: string[];
  reservedReason?: string;
  position: Vec3;
  normal: Vec3;
  label?: string;
  required?: boolean;
}

export interface Part {
  id: string;
  name: string;
  category: string;
  shape?: { kind: 'box' | 'cylinder'; size: Vec3; color?: string };
  mechanical: {
    bbox: Vec3;
    model?: string;
    massGrams?: number;
    frames?: Array<{ id: string; type: string; position: Vec3 }>;
    mountingHoles?: Array<{ id?: string; x: number; y: number; diameterMm: number }>;
    keepOut?: Array<{ kind: string; widthMm: number; depthMm: number; heightMm?: number; note?: string }>;
  };
  electrical: { pins: Pin[]; typicalCurrentMa?: number; boardRules?: any };
  behavioral?: { kind: string; params: Record<string, unknown> };
  sourcing: {
    offers: Array<{ vendor: string; sku: string; url: string; priceMinor: number; currency: string; inStock?: boolean }>;
    datasheetUrl?: string;
  };
  education?: { summary: string; commonMistakes?: string[] };
}

export interface Layout2D {
  x: number;
  y: number;
  rotationDeg: 0 | 90 | 180 | 270;
}

export interface ComponentInstance {
  id: string;
  partId: string;
  label?: string;
  transform: { position: Vec3; rotation: [number, number, number, number] };
  layout2D?: Layout2D;
  locked?: boolean;
  config?: Record<string, unknown>;
}

export interface Net {
  id: string;
  name?: string;
  kind: 'signal' | 'power' | 'ground';
  connections: Array<{ componentId: string; pinId: string }>;
  locked?: boolean;
}

export interface Wire {
  id: string;
  netId: string;
  from: { componentId: string; pinId: string };
  to: { componentId: string; pinId: string };
  waypoints?: Vec3[];
  color?: string;
}

export interface ProjectDoc {
  schemaVersion: '0.1';
  id: string;
  meta: { name: string; description?: string; ownerId: string; createdAt: string; updatedAt: string; rev: number };
  catalogVersion: string;
  components: Record<string, ComponentInstance>;
  mates: Record<string, any>;
  nets: Record<string, Net>;
  wires: Record<string, Wire>;
  firmware: {
    board: string;
    framework: 'arduino' | 'micropython' | 'circuitpython' | 'esp-idf';
    files: Record<string, string>;
    entry: string;
    libraries: string[];
    vfs?: boolean;
    language?: 'cpp' | 'python';
    activeBoardId?: string;
  };
  simulation?: any;
  build?: any;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  why?: string;
  anchors: Array<{ componentId?: string; pinId?: string; netId?: string; wireId?: string; position?: Vec3 }>;
  fix?: { kind: 'deterministic' | 'agent' | 'manual'; label: string; patch?: Array<Record<string, unknown>> };
  data?: Record<string, unknown>;
}

export interface VerifyResponse {
  errors: number;
  warnings: number;
  info: number;
  diagnostics: Diagnostic[];
  power?: Array<{ scenario: string; rail5V?: { currentMa: number; maxMa: number; voltageV: number }; sources: any[] }>;
}

export interface TemplateSummary {
  id: string;
  name: string;
  description?: string;
  doc: ProjectDoc;
}

export interface Proposal {
  id: string;
  prompt: string;
  stagedDoc: ProjectDoc;
  diff: { summaryLines: string[] };
  verifier: { errors: number; warnings: number; info: number; diagnostics: Diagnostic[] };
  lastSimulation?: any;
  summary: string;
  turns: number;
  stopReason: string;
  error?: string;
  usage: { totalTokens: number; costUsd: number };
  toolCalls: Array<{ name: string; ok: boolean; error?: string }>;
  model: string;
  status: string;
}

export interface BomItem {
  partId: string;
  name: string;
  qty: number;
  unitInr: number | null;
  lineInr: number | null;
  vendor?: string;
  url?: string;
}
