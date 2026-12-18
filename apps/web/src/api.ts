import type { BomItem, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';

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
export const compile = (doc: ProjectDoc) => api<{ success: boolean; sizeBytes?: number; diagnostics: any[]; durationMs: number; cached: boolean }>('/compile', { body: { doc } });
export const simulate = (doc: ProjectDoc, durationMs: number, inputs: Array<{ atMs: number; componentId: string; pinId: string; value: number }>) =>
  api<{ ok: boolean; data?: any; error?: string }>('/simulate', { body: { doc, durationMs, inputs } });
export const getBom = (doc: ProjectDoc) => api<{ ok: boolean; data: { items: BomItem[]; totalInr: number } }>('/bom', { body: { doc } });
export const applyFix = (doc: ProjectDoc, patch: Array<Record<string, unknown>>) => api<{ doc: ProjectDoc; errors: number; warnings: number; diagnostics: any[] }>('/fix', { body: { doc, patch } });
export const runAgent = (body: { doc: ProjectDoc; projectId?: string; prompt: string; maxTurns?: number; lockedComponents?: string[]; lockedNets?: string[] }) =>
  api<{ proposal: Proposal }>('/agent', { body });
export const acceptProposal = (id: string, doc: ProjectDoc) => api<{ ok: boolean; doc?: ProjectDoc }>(`/proposals/${id}/accept`, { body: { doc, rev: doc.meta.rev } });
export const rejectProposal = (id: string) => api<{ ok: boolean }>(`/proposals/${id}/reject`, { body: {} });
