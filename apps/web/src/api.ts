import type { BomItem, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';

async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`API ${path} returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(json.error ?? `API ${path} failed (${res.status})`);
  return json as T;
}

export const getHealth = () => api<any>('/health');
export const getCatalog = () => api<{ version: string; parts: Part[] }>('/catalog');
export const getTemplates = () => api<{ templates: TemplateSummary[] }>('/templates');
export const getProjects = () => api<{ projects: Array<{ id: string; name: string; updatedAt: string; rev: number; components: number }> }>('/projects');
export const createProject = (body: { name?: string; templateId?: string }) => api<{ project: ProjectDoc }>('/projects', { body });
export const getProject = (id: string) => api<{ project: ProjectDoc }>(`/projects/${id}`);
export const saveProject = (id: string, doc: ProjectDoc) => api<{ project: ProjectDoc }>(`/projects/${id}`, { method: 'PUT', body: { doc, rev: doc.meta.rev } });
export const verify = (doc: ProjectDoc) => api<VerifyResponse>('/verify', { body: { doc } });
export const compile = (doc: ProjectDoc) =>
  api<{
    success: boolean;
    sizeBytes?: number;
    diagnostics: any[];
    durationMs: number;
    cached: boolean;
    hexBase64?: string;
    binBase64?: string;
    uf2Base64?: string;
    pyBase64?: string;
    artifactFormat?: string;
    memory?: { flashUsed: number; flashMax: number; flashPct: number; sramUsed: number; sramMax: number; sramPct: number; sections?: Record<string, number> };
    language?: string;
    framework?: string;
    artifacts?: Array<{ name: string; format: string; sizeBytes: number; base64: string }>;
    buildLog?: string[];
  }>('/compile', { body: { doc } });
export const simulate = (doc: ProjectDoc, durationMs: number, inputs: Array<{ atMs: number; componentId: string; pinId: string; value: number }>) =>
  api<{ ok: boolean; data?: any; error?: string }>('/simulate', { body: { doc, durationMs, inputs } });
export const getBom = (doc: ProjectDoc) =>
  api<{ ok: boolean; data: { items: BomItem[]; totalInr: number }; pricing?: { source: string; fetchedAt?: string; status?: Array<{ vendor: string; ok: boolean; matched: number; error?: string }> } }>('/bom', { body: { doc } });
export const syncSourcing = () => api<{ fetchedAt: string; status: Array<{ vendor: string; ok: boolean; matched: number; error?: string }>; partsWithOffers: number; applied: boolean }>('/sourcing/sync', { body: {} });
export const applyFix = (doc: ProjectDoc, patch: Array<Record<string, unknown>>) => api<{ doc: ProjectDoc; errors: number; warnings: number; diagnostics: any[] }>('/fix', { body: { doc, patch } });
export const getGuide = (doc: ProjectDoc) =>
  api<{ markdown: string; wiringCsv: string; bomCsv: string; steps: Array<{ index: number; title: string; detail: string }> }>('/artifacts/guide', { body: { doc } });
export const runAgent = (body: { doc: ProjectDoc; projectId?: string; prompt: string; maxTurns?: number; lockedComponents?: string[]; lockedNets?: string[] }) =>
  api<{ proposal: Proposal }>('/agent', { body });
export const acceptProposal = (id: string, doc: ProjectDoc) => api<{ ok: boolean; doc?: ProjectDoc }>(`/proposals/${id}/accept`, { body: { doc, rev: doc.meta.rev } });
export const rejectProposal = (id: string) => api<{ ok: boolean }>(`/proposals/${id}/reject`, { body: {} });

export type CadKind = 'plate' | 'enclosure' | 'standoffs' | 'bracket-motor' | 'bracket-servo' | 'bracket-ultrasonic';

export const generateCad = (doc: ProjectDoc, kind: CadKind, options: Record<string, number | string> = {}) =>
  api<{
    ok: boolean;
    error?: string;
    kind?: string;
    stlBase64?: string;
    stepBase64?: string;
    threeMfBase64?: string;
    dfm?: {
      watertight: boolean;
      isVolume: boolean;
      bodies: number;
      triangles: number;
      volumeMm3: number;
      overhangAreaPct: number;
      minWallMm: number;
      bboxMm: number[];
      boundaryEdges?: number;
      nonManifoldEdges?: number;
    };
    printability?: {
      watertight: boolean;
      minWallMm: number;
      fitToleranceMm: number;
      bedSizeMm: number[];
      fitsBed: boolean;
      flatBase: boolean;
    };
    extra?: any;
    diagnostics: Diagnostic[];
  }>('/cad/generate', { body: { doc, kind, options } });

export type CadResponse = Awaited<ReturnType<typeof generateCad>>;

export interface ShareResponse {
  token: string;
  path: string;
  createdAt: string;
}
export interface ProjectComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  anchor?: { componentId?: string };
}
export const shareProject = (id: string) => api<ShareResponse>(`/projects/${id}/share`, { body: {} });
export const getShare = (token: string) =>
  api<{ token: string; readOnly: boolean; project: ProjectDoc; comments: ProjectComment[] }>(`/share/${encodeURIComponent(token)}`);
export const getComments = (id: string) => api<{ comments: ProjectComment[] }>(`/projects/${id}/comments`);
export const addComment = (id: string, body: { author: string; text: string; anchor?: { componentId?: string } }) =>
  api<{ comment: ProjectComment }>(`/projects/${id}/comments`, { body });
export const getClassroom = () =>
  api<{
    assignments: Array<{ id: string; title: string; templateId: string; dueDate: string; description: string }>;
    projects: Array<{ id: string; name: string; updatedAt: string; rev: number; components: number; errors: number; warnings: number; shareToken?: string; comments: number }>;
  }>('/classroom/overview');
