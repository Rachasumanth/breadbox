import type { BomItem, CadKind, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';
export type { CadKind } from './types';
import {
  ApiError,
  DEFAULT_API_TIMEOUT_MS,
  fetchJsonWithTimeout,
  isAbortError,
  isAuthGateError,
  isClientGuestMode,
  localProjectDelete,
  localProjectGet,
  localProjectPut,
  localProjectsList,
  makeLocalProject,
  type FetchJsonOptions,
} from './auth';

export interface RequestOpts {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const FAST_TIMEOUT_MS = 15_000;
const HEAVY_TIMEOUT_MS = 120_000;

async function api<T>(path: string, opts: FetchJsonOptions = {}): Promise<T> {
  return fetchJsonWithTimeout<T>(path, { timeoutMs: DEFAULT_API_TIMEOUT_MS, ...opts });
}

export const getHealth = (opts?: RequestOpts) => api<any>('/health', { timeoutMs: FAST_TIMEOUT_MS, ...opts });
export const getCatalog = (opts?: RequestOpts) => api<{ version: string; parts: Part[] }>('/catalog', { timeoutMs: FAST_TIMEOUT_MS, ...opts });
export const getTemplates = (opts?: RequestOpts) => api<{ templates: TemplateSummary[] }>('/templates', { timeoutMs: FAST_TIMEOUT_MS, ...opts });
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
export const getProjects = async (opts?: RequestOpts) => {
  if (isClientGuestMode()) return localListResponse();
  try {
    return await api<{ projects: Array<{ id: string; name: string; updatedAt: string; rev: number; components: number; role?: string }> }>('/projects', { timeoutMs: FAST_TIMEOUT_MS, ...opts });
  } catch (e) {
    if (isAbortError(e) || !isAuthGateError(e)) throw e;
    return localListResponse();
  }
};
export const createProject = async (body: { name?: string; templateId?: string }, opts?: RequestOpts) => {
  if (isClientGuestMode()) return localCreate(body);
  try {
    return await api<{ project: ProjectDoc }>('/projects', { body, ...opts });
  } catch (e) {
    if (isAbortError(e) || !isAuthGateError(e)) throw e;
    return localCreate(body);
  }
};
export const getProject = async (id: string, opts?: RequestOpts) => {
  if (isClientGuestMode()) {
    const local = await localProjectGet(id);
    if (local) return { project: local };
    throw new Error('Local project not found');
  }
  try {
    return await api<{ project: ProjectDoc }>(`/projects/${encodeURIComponent(id)}`, opts);
  } catch (e) {
    if (isAbortError(e)) throw e;
    if (isAuthGateError(e) || (e instanceof ApiError && e.status === 404)) {
      const local = await localProjectGet(id);
      if (local) return { project: local };
    }
    throw e;
  }
};
export const saveProject = async (id: string, doc: ProjectDoc, opts?: RequestOpts) => {
  if (isClientGuestMode()) {
    const next = structuredClone(doc);
    next.meta.rev = (doc.meta.rev ?? 0) + 1;
    next.meta.updatedAt = new Date().toISOString();
    await localProjectPut(next);
    return { project: next };
  }
  try {
    return await api<{ project: ProjectDoc }>(`/projects/${encodeURIComponent(id)}`, { method: 'PUT', body: { doc, rev: doc.meta.rev }, ...opts });
  } catch (e) {
    if (isAbortError(e)) throw e;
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
export const deleteProject = async (id: string, opts?: RequestOpts) => {
  if (isClientGuestMode()) {
    await localProjectDelete(id);
    return { ok: true };
  }
  try {
    return await api<{ ok: boolean }>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE', ...opts });
  } catch (e) {
    if (isAbortError(e) || !isAuthGateError(e)) throw e;
    await localProjectDelete(id);
    return { ok: true };
  }
};
export const verify = (doc: ProjectDoc, opts?: RequestOpts) => api<VerifyResponse>('/verify', { body: { doc }, ...opts });
export const compile = (doc: ProjectDoc, opts?: RequestOpts) =>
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
  }>('/compile', { body: { doc }, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });
export const simulate = (doc: ProjectDoc, durationMs: number, inputs: Array<{ atMs: number; componentId: string; pinId: string; value: number }>, opts?: RequestOpts) =>
  api<{ ok: boolean; data?: any; error?: string }>('/simulate', { body: { doc, durationMs, inputs }, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });
export const getBom = (doc: ProjectDoc, opts?: RequestOpts) =>
  api<{ ok: boolean; data: { items: BomItem[]; totalInr: number }; pricing?: { source: string; fetchedAt?: string; status?: Array<{ vendor: string; ok: boolean; matched: number; error?: string }> } }>('/bom', { body: { doc }, ...opts });
export const syncSourcing = (opts?: RequestOpts) => api<{ fetchedAt: string; status: Array<{ vendor: string; ok: boolean; matched: number; error?: string }>; partsWithOffers: number; applied: boolean }>('/sourcing/sync', { body: {}, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });
export const applyFix = (doc: ProjectDoc, patch: Array<Record<string, unknown>>, opts?: RequestOpts) => api<{ doc: ProjectDoc; errors: number; warnings: number; diagnostics: any[] }>('/fix', { body: { doc, patch }, ...opts });
export const getGuide = (doc: ProjectDoc, opts?: RequestOpts) =>
  api<{ markdown: string; wiringCsv: string; bomCsv: string; steps: Array<{ index: number; title: string; detail: string }> }>('/artifacts/guide', { body: { doc }, ...opts });
export const runAgent = (body: { doc: ProjectDoc; projectId?: string; prompt: string; maxTurns?: number; lockedComponents?: string[]; lockedNets?: string[] }, opts?: RequestOpts) =>
  api<{ proposal: Proposal }>('/agent', { body, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });
export const acceptProposal = (id: string, doc: ProjectDoc, opts?: RequestOpts) => api<{ ok: boolean; doc?: ProjectDoc }>(`/proposals/${encodeURIComponent(id)}/accept`, { body: { doc, rev: doc.meta.rev }, ...opts });
export const rejectProposal = (id: string, opts?: RequestOpts) => api<{ ok: boolean }>(`/proposals/${encodeURIComponent(id)}/reject`, { body: {}, ...opts });

export const generateCad = (doc: ProjectDoc, kind: CadKind, options: Record<string, any> = {}, opts?: RequestOpts) =>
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
  }>('/cad/generate', { body: { doc, kind, options }, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });

export type CadResponse = Awaited<ReturnType<typeof generateCad>>;

export type FmeaFaultId =
  | 'open_ground'
  | 'power_ground_short'
  | 'floating_sensor_net'
  | 'missing_led_resistor'
  | 'reversed_overvoltage_supply'
  | 'regulator_overload'
  | 'brownout_battery_sag';

export type FmeaScenario = 'idle' | 'motor_start' | 'motor_stall' | 'wifi_burst';

export interface FmeaRow {
  faultId: FmeaFaultId;
  title: string;
  category: 'power' | 'grounding' | 'short' | 'signal' | 'component';
  description: string;
  applicable: boolean;
  injected: boolean;
  severity: number;
  occurrence: number;
  detection: number;
  rpn: number;
  detected: boolean;
  expectedCodes: string[];
  triggeredCodes: string[];
  newDiagnostics: Array<{ code: string; severity: 'error' | 'warning' | 'info'; title: string; message: string }>;
  mitigation: string;
  note?: string;
}

export interface FmeaSummary {
  projectId: string;
  projectName: string;
  totalScenarios: number;
  applicableScenarios: number;
  detectedScenarios: number;
  undetectedScenarios: number;
  detectionCoveragePct: number;
  maxRpn: number;
  meanRpn: number;
  baselineErrorCount: number;
  baselineWarningCount: number;
  rows: FmeaRow[];
}

export interface FmeaReport extends FmeaSummary {
  generatedAt: string;
  baselineDiagnostics: Array<{ code: string; severity: 'error' | 'warning' | 'info'; title: string }>;
}

export interface FmeaResponse {
  summary: FmeaSummary;
  report: FmeaReport;
  markdown: string;
}

export const runFmea = (
  doc: ProjectDoc,
  options?: { faultIds?: FmeaFaultId[]; scenarios?: FmeaScenario[] },
  opts?: RequestOpts,
) =>
  api<FmeaResponse>('/fmea', {
    body: {
      doc,
      ...(options?.faultIds ? { faultIds: options.faultIds } : {}),
      ...(options?.scenarios ? { scenarios: options.scenarios } : {}),
    },
    timeoutMs: HEAVY_TIMEOUT_MS,
    ...opts,
  });

export interface DxfOptions {
  marginMm?: number;
  cornerRadiusMm?: number;
  holeDiameterMm?: number;
  mountingHoleInsetMm?: number;
  addCenterMarks?: boolean;
}

export interface DxfResponse {
  filename: string;
  dxf: string;
  mime: 'application/dxf';
  entityCount: number;
  layerNames: string[];
}

export const generateDxf = (doc: ProjectDoc, options?: DxfOptions, opts?: RequestOpts) =>
  api<DxfResponse>('/cad/dxf', {
    body: { doc, ...(options ? { options } : {}) },
    timeoutMs: HEAVY_TIMEOUT_MS,
    ...opts,
  });

export interface HarnessWire {
  wireId: string;
  netId: string;
  netName: string;
  kind: 'power' | 'ground' | 'signal';
  fromComponentId: string;
  fromComponentName: string;
  fromPinId: string;
  toComponentId: string;
  toComponentName: string;
  toPinId: string;
  estimatedCurrentMa: number;
  awg: number;
  color: { name: string; hex: string; label: string };
  lengthMm: number;
  terminationHint: string;
  notes?: string;
}

export interface HarnessSheet {
  projectId: string;
  projectName: string;
  board: string;
  catalogVersion: string;
  generatedAt?: string;
  checksumSha256: string;
  wires: HarnessWire[];
  summary: {
    wireCount: number;
    totalLengthMm: number;
    byAwg: Record<string, { count: number; lengthMm: number }>;
    byColor: Record<string, { count: number; lengthMm: number }>;
    byKind: Record<'power' | 'ground' | 'signal', number>;
  };
  qrPayloadJson: string;
  qrPayloadUri: string;
}

export interface HarnessOptions {
  slackFactor?: number;
  minLengthMm?: number;
  defaultLengthMm?: number;
  netCurrentOverridesMa?: Record<string, number>;
  generatedAt?: string;
  qrBaseUri?: string;
}

export interface HarnessResponse {
  sheet: HarnessSheet;
  csv: string;
  qrUri: string;
}

export const buildHarness = (doc: ProjectDoc, options?: HarnessOptions, opts?: RequestOpts) =>
  api<HarnessResponse>('/artifacts/harness', {
    body: { doc, ...(options ? { options } : {}) },
    timeoutMs: FAST_TIMEOUT_MS,
    ...opts,
  });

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
export const shareProject = (id: string, opts?: RequestOpts) => api<ShareResponse>(`/projects/${encodeURIComponent(id)}/share`, { body: {}, ...opts });
export const getShare = (token: string, opts?: RequestOpts) =>
  api<{ token: string; readOnly: boolean; project: ProjectDoc; comments: ProjectComment[] }>(`/share/${encodeURIComponent(token)}`, opts);
export const getComments = (id: string, opts?: RequestOpts) => api<{ comments: ProjectComment[] }>(`/projects/${encodeURIComponent(id)}/comments`, opts);
export const addComment = (id: string, body: { author: string; text: string; anchor?: { componentId?: string } }, opts?: RequestOpts) =>
  api<{ comment: ProjectComment }>(`/projects/${encodeURIComponent(id)}/comments`, { body, ...opts });
export const getClassroom = (opts?: RequestOpts) =>
  api<{
    assignments: Array<{ id: string; title: string; templateId: string; dueDate: string; description: string }>;
    projects: Array<{ id: string; name: string; updatedAt: string; rev: number; components: number; errors: number; warnings: number; shareToken?: string; comments: number }>;
  }>('/classroom/overview', opts);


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


export interface SpiceExportResponse {
  ok: boolean;
  netlist: string;
  nodes: string[];
  nodeMap: Record<string, string>;
  elementCount: number;
  models: string[];
  warnings: string[];
  errors: string[];
  filename: string;
}

export const exportSpiceNetlist = (doc: ProjectDoc, options: Record<string, unknown> = {}, opts?: RequestOpts) =>
  api<SpiceExportResponse>('/spice/export', { body: { doc, options }, timeoutMs: HEAVY_TIMEOUT_MS, ...opts });


export interface PackPartsResponse {
  ok: boolean;
  bedSizeMm: [number, number, number];
  totalPartsRequested: number;
  totalPartsPlaced: number;
  plateCount: number;
  plates: Array<{ index: number; placements: Array<{ id: string; name?: string; xMm: number; yMm: number; widthMm: number; depthMm: number; rotated: boolean }>; usedAreaMm2: number; utilizationPct: number }>;
  rejected: Array<{ id: string; name?: string; reason: string }>;
  diagnostics: Array<{ code: string; severity: string; message: string }>;
}

export const packPartsOnBedApi = (parts: Array<{ id: string; name?: string; sizeMm: [number, number, number]; quantity?: number }>, options: Record<string, unknown> = {}) =>
  api<PackPartsResponse>('/cad/pack', { body: { parts, options } });

export interface OrientationAdviceResponse {
  recommended: { id: string; label: string; score: number; footprintMm: [number, number]; zHeightMm: number; overhangAreaPct: number; stabilityRatio: number; fitsBed: boolean };
  orientations: Array<{ id: string; label: string; score: number; fitsBed: boolean }>;
  warnings: string[];
}

export const adviseOrientationApi = (stlBase64: string, options: Record<string, unknown> = {}) =>
  api<OrientationAdviceResponse>('/cad/orientation', { body: { stlBase64, options } });

export interface EnclosurePlanResponse {
  validation: { valid: boolean; errors: Array<{ code: string; message: string; severity?: string }>; warnings: Array<{ code: string; message: string; severity?: string }> };
  plan: {
    valid: boolean;
    errors: Array<{ code: string; message: string }>;
    warnings: Array<{ code: string; message: string }>;
    geometry: { outerMm?: [number, number, number]; innerMm?: [number, number, number]; volumeMm3?: number; [k: string]: unknown };
    billOfFasteners?: Array<{ name?: string; quantity?: number; size?: string }>;
  };
}

export const buildEnclosurePlanApi = (spec: Record<string, unknown>) =>
  api<EnclosurePlanResponse>('/cad/enclosure-plan', { body: { spec } });

export interface DfmHeatmapResponse {
  summary: {
    triangleCount: number;
    bedContactAreaMm2: number;
    stabilityRatio: number;
    maxOverhangAngleDeg: number;
    minMeasuredWallMm: number | null;
    overhangFaces: number;
    thinWallFaces: number;
    sharpCornerFaces: number;
    bedIssueFaces: number;
    criticalFaces: number;
    warningFaces: number;
    cautionFaces: number;
    okFaces: number;
  };
  fixes: Array<{ code?: string; message?: string; [k: string]: unknown }>;
  thresholds?: Record<string, number>;
}

export const dfmHeatmapApi = (stlBase64: string, options: Record<string, unknown> = {}) =>
  api<DfmHeatmapResponse>('/cad/dfm-heatmap', { body: { stlBase64, options } });

export interface OtaBundleResponse {
  ok: boolean;
  code?: string;
  error?: string;
  manifest?: {
    version?: string;
    board?: string;
    artifacts?: Array<{ path: string; sizeBytes: number; sha256: string }>;
    [k: string]: unknown;
  };
  payloads?: Record<string, string>;
}

export const buildOtaBundleApi = (input: {
  version: string;
  board: string;
  framework?: string;
  artifacts: Array<{ path: string; contentBase64?: string; content?: string; contentType?: string }>;
}) => api<OtaBundleResponse>('/ota/bundle', { body: input });
