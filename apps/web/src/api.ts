import type { BomItem, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';
import { ApiError, isAuthGateError, isClientGuestMode, localProjectDelete, localProjectGet, localProjectPut, localProjectsList, makeLocalProject } from './auth';

async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    credentials: 'include',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(`API ${path} returned non-JSON (${res.status}): ${text.slice(0, 200)}`, res.status);
  }
  if (!res.ok) throw new ApiError(json.error ?? `API ${path} failed (${res.status})`, res.status, json.code);
  return json as T;
}

export const getHealth = () => api<any>('/health');
export const getCatalog = () => api<{ version: string; parts: Part[] }>('/catalog');
export const getTemplates = () => api<{ templates: TemplateSummary[] }>('/templates');
async function localListResponse() {
  const local = await localProjectsList();
  return {
    projects: local.map((p) => ({ id: p.id, name: p.meta.name, updatedAt: p.meta.updatedAt, rev: p.meta.rev, components: Object.keys(p.components).length, role: 'owner' })),
  };
}
async function localCreate(body: { name?: string; templateId?: string }) {
  let templates: TemplateSummary[] = [];
  try {
    templates = (await getTemplates()).templates;
  } catch {
    /* templates unavailable */
  }
  const doc = makeLocalProject(body, templates);
  await localProjectPut(doc);
  return { project: doc };
}
export const getProjects = async () => {
  if (isClientGuestMode()) return localListResponse();
  try {
    return await api<{ projects: Array<{ id: string; name: string; updatedAt: string; rev: number; components: number; role?: string }> }>('/projects');
  } catch (e) {
    if (!isAuthGateError(e)) throw e;
    return localListResponse();
  }
};
export const createProject = async (body: { name?: string; templateId?: string }) => {
  if (isClientGuestMode()) return localCreate(body);
  try {
    return await api<{ project: ProjectDoc }>('/projects', { body });
  } catch (e) {
    if (!isAuthGateError(e)) throw e;
    return localCreate(body);
  }
};
export const getProject = async (id: string) => {
  if (isClientGuestMode()) {
    const local = await localProjectGet(id);
    if (local) return { project: local };
    throw new Error('Local project not found');
  }
  try {
    return await api<{ project: ProjectDoc }>(`/projects/${id}`);
  } catch (e) {
    if (isAuthGateError(e) || (e instanceof ApiError && e.status === 404)) {
      const local = await localProjectGet(id);
      if (local) return { project: local };
    }
    throw e;
  }
};
export const saveProject = async (id: string, doc: ProjectDoc) => {
  if (isClientGuestMode()) {
    const next = structuredClone(doc);
    next.meta.rev = (doc.meta.rev ?? 0) + 1;
    next.meta.updatedAt = new Date().toISOString();
    await localProjectPut(next);
    return { project: next };
  }
  try {
    return await api<{ project: ProjectDoc }>(`/projects/${id}`, { method: 'PUT', body: { doc, rev: doc.meta.rev } });
  } catch (e) {
    if (isAuthGateError(e)) {
      const next = structuredClone(doc);
      next.meta.rev = (doc.meta.rev ?? 0) + 1;
      next.meta.updatedAt = new Date().toISOString();
      await localProjectPut(next);
      return { project: next };
    }
    throw e;
  }
};
export const deleteProject = async (id: string) => {
  if (isClientGuestMode()) {
    await localProjectDelete(id);
    return { ok: true };
  }
  try {
    return await api<{ ok: boolean }>(`/projects/${id}`, { method: 'DELETE' });
  } catch (e) {
    if (isAuthGateError(e)) {
      await localProjectDelete(id);
      return { ok: true };
    }
    throw e;
  }
};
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


// ── Multiplayer invites, members, team chat & commits ────────────────────────
export interface InviteInfo {
  valid: boolean;
  token: string;
  projectId: string;
  projectName: string;
  role: 'editor' | 'viewer';
  expiresAt: string | null;
  hostEmail: string | null;
  hostName: string;
  memberCount: number;
}
export interface ProjectInvite {
  id: string;
  role: 'editor' | 'viewer';
  expiresAt: string | null;
  path?: string;
  token?: string;
  useCount?: number;
  revokedAt?: string | null;
}
export interface ProjectMember {
  userId: string;
  email: string | null;
  name: string | null;
  role: 'owner' | 'editor' | 'viewer';
  joinedAt: string;
  online?: boolean;
}
export interface ChatMessage {
  id: string;
  projectId: string;
  userId: string | null;
  authorEmail: string | null;
  authorName: string | null;
  kind: 'chat' | 'system' | 'commit';
  text: string;
  refs?: any;
  createdAt: string;
}
export interface CommitSummary {
  id: string;
  shortHash: string;
  projectId: string;
  parentCommitId: string | null;
  authorId: string;
  authorEmail: string;
  message: string;
  tag: string | null;
  createdAt: string;
  summary: string;
  counts: Record<string, number>;
  diff: {
    hasChanges: boolean;
    summaryLines: string[];
    design: { added: any[]; removed: any[]; moved: any[]; modified: any[]; cadChanged: boolean };
    wire: { added: any[]; removed: any[]; changed: any[]; wiresAdded: any[]; wiresRemoved: any[] };
    code: { files: Array<{ path: string; status: string; added: number; removed: number; unified: string[] }> };
    sim: { changed: boolean; summary: string };
  };
}
export const getInvite = (token: string) => api<InviteInfo>(`/api/invites/${encodeURIComponent(token)}`);
export const acceptInvite = (token: string) => api<{ ok: boolean; projectId: string; role: string; project: ProjectDoc }>(`/api/invites/${encodeURIComponent(token)}/accept`, { body: {} });
export const createInvite = (projectId: string, body: { role: 'editor' | 'viewer'; expiresInDays?: number | null; maxUses?: number | null }) =>
  api<{ invite: ProjectInvite }>(`/api/projects/${encodeURIComponent(projectId)}/invites`, { body });
export const listInvites = (projectId: string) => api<{ invites: ProjectInvite[] }>(`/api/projects/${encodeURIComponent(projectId)}/invites`);
export const revokeInvite = (inviteId: string) => api<{ ok: boolean }>(`/api/invites/${encodeURIComponent(inviteId)}/revoke`, { body: {} });
export const listMembers = (projectId: string) => api<{ members: ProjectMember[] }>(`/api/projects/${encodeURIComponent(projectId)}/members`);
export const updateMemberRole = (projectId: string, userId: string, role: 'editor' | 'viewer') =>
  api<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, { method: 'PATCH', body: { role } });
export const removeMember = (projectId: string, userId: string) =>
  api<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
export const getChat = (projectId: string) => api<{ messages: ChatMessage[]; commits: CommitSummary[] }>(`/api/projects/${encodeURIComponent(projectId)}/chat`);
export const sendChat = (projectId: string, body: { text: string; refs?: unknown }) =>
  api<{ message: ChatMessage }>(`/api/projects/${encodeURIComponent(projectId)}/chat`, { body });
export const listCommits = (projectId: string) => api<{ commits: CommitSummary[] }>(`/api/projects/${encodeURIComponent(projectId)}/commits`);
export const getUncommitted = (projectId: string) =>
  api<{ headCommitId: string | null; headShortHash: string | null; hasChanges: boolean; summary: string; summaryLines: string[]; counts: Record<string, number> }>(
    `/api/projects/${encodeURIComponent(projectId)}/uncommitted`,
  );
export const createCommit = (projectId: string, body: { message: string; tag?: string }) =>
  api<{ commit: CommitSummary }>(`/api/projects/${encodeURIComponent(projectId)}/commits`, { body });
export const getCommit = (commitId: string) => api<{ commit: CommitSummary & { snapshot: ProjectDoc; fullDiff: any } }>(`/api/commits/${encodeURIComponent(commitId)}`);
export const restoreCommit = (commitId: string) => api<{ commit: CommitSummary; project: ProjectDoc }>(`/api/commits/${encodeURIComponent(commitId)}/restore`, { body: {} });
