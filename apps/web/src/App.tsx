import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addComment,
  applyFix,
  buildHarness,
  compile,
  createProject,
  generateCad,
  generateDxf,
  getBom,
  getCatalog,
  getClassroom,
  getComments,
  getGuide,
  getHealth,
  getProject,
  getProjects,
  getShare,
  getTemplates,
  runFmea,
  saveProject,
  shareProject,
  syncSourcing,
  verify,
} from './api';
import type { CadKind, CadResponse } from './api';
import { Scene3D, type RigViewMode } from './Scene3D';
import { readRigTypeFromDoc } from './render3d/proceduralRigs';
import { downloadBase64, downloadText, flashHexViaWebSerial } from './serial';
import { CollabClient, type CollabStatus } from './collab';
import { connectHil, getGrantedHilPorts, hilSupported, type HilConnection } from './hil';
import { instrumentFirmware, type TelemetryFrame } from '@breadbox/telemetry';
import { compileDigitalTwin, defaultArena, arenaSpecSchema, arenaEnvironmentSchema, type ArenaSpec, type DigitalTwinManifest } from '@breadbox/digital-twin';
import type { PeerInfo } from '@breadbox/collab';
import type { BomItem, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, Vec3, VerifyResponse } from './types';
import {
  autoWireComponent,
  connectPins,
  disconnectPin,
  findNetOfPin,
  nextComponentId,
  nextFreePosition,
  pickSmartWireColor,
  removeComponent,
  type PinRef,
} from './wiring';
import { TopBar, type FileMenuActions, type Mode } from './ui/TopBar';
import { PartsPanel, OutlinerContent } from './ui/PartsPanel';
import { InspectorPanel, NetInspector, NetlistPanel } from './ui/Inspector';
import { buildExplanation, fixStepsFor, type ChatMessage } from './ui/AIPanel';
import { AgentPanel } from './ui/AgentPanel';
import { streamAgentRun, steerAgent, stopAgent, getSkillsLibrary, sendAgentScreenshotResponse } from './agentApi';
import { buildSkillPrompt, executeSlashCommand, formatSkillDetail, formatSkillsList, formatUsageReport, summarizeConversation, type SlashEffect } from './agentCommands';
import {
  HISTORY_LIMIT,
  parseHistorySnapshot,
  projectDocContentHash,
  pushUndoSnapshot,
  redoSnapshot,
  serializeHistorySnapshot,
  undoSnapshot,
  withPreservedDocMeta,
  type AgentAttachment,
  type AgentEvent,
  type AgentHistoryEntry,
  type AgentMode,
  type AgentProjectSnapshot,
  type AgentSessionRecord,
  type AgentUiSnapshot,
  type HistorySnapshot,
  type PlanStep,
  type ProjectDiff,
  type StagedProposal,
} from './agentTypes';
import { MAX_ATTACHMENTS } from './ui/agent/Attachments';
import { captureAgentScreenshot, dataUrlByteSize } from './agentScreenshots';
import {
  clearAgentUsage,
  getLastAgentUsageStorageError,
  loadAgentBudgetUsd,
  loadAgentUsage,
  saveAgentBudgetUsdResult,
  subscribeAgentUsage,
} from './agentUsage';
import type { CommandItem } from './ui/CommandPalette';
import type { UsageRecord } from './ui/CostDashboard';
import {
  createDefaultAssemblyState,
  generateAssemblySteps,
  type AssemblyState,
} from './design/explodedView';
import './agent-panel.css';
import { TelemetryDrawer } from './ui/Telemetry';
import { useSimEngine, useSimState } from './sim/useSimEngine';
import type { AgentSimulationCommand } from './sim/protocol';
import { SimArena } from './sim/render/SimArena';
import { TelemetryPanel } from './ui/sim/TelemetryPanel';
import type { CameraMode } from './sim/render/SimRenderer';
import { useRlStudio, rlBackendBadge } from './ui/sim/useRlStudio';
import { fetchRlArtifact, fetchRlArtifactText, loadRlPolicyBundle, rlArtifactUrl, stopRlJob } from './ui/sim/rlApi';
import { OrientationGizmo, LayersCard, ToolDock, WireToolBar, type Tool, type ViewCubeView } from './ui/CanvasOverlays';
import { syncLegacyEntryFromVfs } from './ide/vfs';
import { Wire2D } from './wire2d/Wire2D';
import { autoArrange2D, ensureLayouts, project3DTo2D } from './wire2d/layout2d';
import { WIRE_COLORS } from './ui/helpers';
import {
  alignComponents,
  collisionSummary,
  computeCollisions,
  dropToFloor,
  duplicateComponents,
  eulerDegToQuat,
  mirrorComponents,
  quatToEulerDeg,
  resetOrientation,
  snapToSurface,
  type AlignMode,
} from './design/utils';
import type { CadItemState, ExportTab } from './ui/ExportKit';
import { Welcome, type RecentProject } from './ui/Welcome';
import { ApiError, authApi, isAbortError, localProjectDelete, resolveProjectRole, setClientGuestMode, type AuthUser } from './auth';
import { AuthModal } from './ui/AuthModal';
import { completeGoogleRedirect } from './googleAuth';
import { ShareModal } from './ui/ShareModal';
import { TeamChatDrawer, type CollabEventItem } from './ui/TeamChatDrawer';
import { JoinPage } from './ui/JoinPage';
import { listMembers } from './api';
import { MobileApp, type MobileTab } from './ui/Mobile';
import { Icon } from './ui/icons';
import { Kbd } from './ui/controls';
import { ErrorBoundary } from './ui/ErrorBoundary';
import {
  safeLocalStorageGet,
  safeLocalStorageGetJson,
  safeLocalStorageRemove,
  safeLocalStorageSet,
  useIsMobile,
} from './ui/hooks';

const CodeIDE = lazy(() => import('./ide/CodeIDE').then((m) => ({ default: m.CodeIDE })));
const ExportKit = lazy(() => import('./ui/ExportKit').then((m) => ({ default: m.ExportKit })));
const SimulateLayer = lazy(() => import('./ui/sim/SimulateLayer').then((m) => ({ default: m.SimulateLayer })));
const CommandPalette = lazy(() => import('./ui/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const CostDashboard = lazy(() => import('./ui/CostDashboard').then((m) => ({ default: m.CostDashboard })));
const AssemblyPanel = lazy(() => import('./ui/AssemblyPanel').then((m) => ({ default: m.AssemblyPanel })));

function cadItemKey(item: { kind: string; id?: string; options?: Record<string, any> }): string {
  if (item.id) return item.id;
  if (item.kind === 'custom') {
    return `custom:${String(item.options?.name ?? item.options?.custom?.name ?? 'custom')}`;
  }
  return item.kind;
}

function safeDecodeBase64(b64: string): string {
  return atob(b64);
}
import {
  categoryIcon,
  diagnosticComponentIds,
  isBrokenRover,
  makeBrokenRover,
  powerSnapshot,
  restoreHealthyRover,
  shortPartName,
  timeAgo,
} from './ui/helpers';
import { base64ToBytes, buildZip, downloadZip, type ZipEntry } from './zip';

type Modal = 'shortcuts' | 'preferences' | 'projects' | null;
type Guide = Awaited<ReturnType<typeof getGuide>>;

function slug(name: string): string {
  return name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'robot';
}

/**
 * Normalize an agent-provided arena (legacy `type`/`rampDeg` obstacles or partial
 * objects) into a canonical ArenaSpec accepted by the physics sandbox. Returns
 * null when the input cannot be salvaged, so callers can keep the current arena.
 */
function sanitizeAgentArena(raw: unknown): ArenaSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  const base = defaultArena();
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isNum);
  let obstacles = base.obstacles;
  if (Array.isArray(r.obstacles)) {
    obstacles = [];
    for (const o of r.obstacles) {
      if (!o || typeof o !== 'object') continue;
      const kind = ['wall', 'box', 'cylinder', 'ramp'].includes(o.kind)
        ? o.kind
        : ['wall', 'box', 'cylinder', 'ramp'].includes(o.type)
          ? o.type
          : undefined;
      if (!kind || !isVec3(o.position) || !isVec3(o.size)) continue;
      const yaw = isNum(o.yaw) ? o.yaw : 0;
      const tilt = isNum(o.tilt) ? o.tilt : isNum(o.rampDeg) ? (o.rampDeg * Math.PI) / 180 : 0;
      obstacles.push({
        id: typeof o.id === 'string' && o.id ? o.id : `obs-${Math.random().toString(36).slice(2, 8)}`,
        kind,
        position: o.position,
        size: o.size,
        yaw,
        tilt,
        ...(isNum(o.friction) && o.friction > 0 ? { friction: o.friction } : {}),
        ...(isNum(o.reflectance) ? { reflectance: Math.max(0, Math.min(1, o.reflectance)) } : {}),
        ...(typeof o.color === 'string' ? { color: o.color } : {}),
        ...(typeof o.label === 'string' ? { label: o.label } : {}),
      });
    }
  }
  // Preserve staged physical environment (light/wind/water/temperature) so agent-applied
  // arenas and subsequent agent snapshots never silently drop set_sim_environment effects.
  const envParsed = r.environment && typeof r.environment === 'object' ? arenaEnvironmentSchema.safeParse(r.environment) : null;
  const candidate = {
    ...base,
    ...(isVec3(r.gravity) ? { gravity: r.gravity } : {}),
    ...(r.ground && typeof r.ground === 'object' && isNum(r.ground.friction) && isNum(r.ground.reflectance) && typeof r.ground.color === 'string' ? { ground: r.ground } : {}),
    ...(r.spawn && typeof r.spawn === 'object' && isNum(r.spawn.x) && isNum(r.spawn.y) && isNum(r.spawn.yaw) ? { spawn: r.spawn } : {}),
    ...(envParsed?.success ? { environment: envParsed.data } : {}),
    obstacles,
    patches: Array.isArray(r.patches) ? r.patches : base.patches,
  };
  const parsed = arenaSpecSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function defaultCadOptions(kind: string): Record<string, any> {
  if (kind === 'plate') return { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2, holeDiameterMm: 3.2 };
  if (kind === 'enclosure') return { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, ventCount: 4, filletMm: 5 };
  if (kind === 'standoffs') return { holeDiameterMm: 3.2, pillarHeightMm: 8 };
  if (kind === 'bracket-servo') return { thicknessMm: 3, holeDiameterMm: 2.2 };
  if (kind === 'custom') return {};
  return { thicknessMm: 3, holeDiameterMm: 3.2 };
}

const MAX_AGENT_SESSIONS = 30;
const MAX_AGENT_SESSIONS_BYTES = 2_000_000;
const AGENT_TEXT_LIMIT = 4000;
const AGENT_HISTORY_LIMIT = 12;
const AGENT_HISTORY_CHARS = 4000;

function round3(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

/** Build the compact conversation history replayed to the agent for follow-up turns. */
function buildAgentHistory(events: AgentEvent[]): AgentHistoryEntry[] {
  const msgs: AgentHistoryEntry[] = [];
  for (const ev of events) {
    if (ev.type === 'clarification') {
      // Replay the clarification pause as an assistant turn so the model has the
      // question/options context when the user answers ("option 2", "the OLED", …).
      const q = ev.question.trim();
      if (!q) continue;
      const opts = ev.choices?.length ? `\nOptions: ${ev.choices.map((c, i) => `${i + 1}) ${c}`).join(' | ')}` : '';
      msgs.push({ role: 'assistant', content: `[Asked the user for clarification] ${q}${opts}`.slice(0, AGENT_HISTORY_CHARS) });
      continue;
    }
    if (ev.type !== 'user' && ev.type !== 'assistant') continue;
    const content = ev.content.trim();
    if (!content) continue;
    msgs.push({ role: ev.type, content: content.slice(0, AGENT_HISTORY_CHARS) });
  }
  return msgs.slice(-AGENT_HISTORY_LIMIT);
}

function trimStoredText(text: string, max = AGENT_TEXT_LIMIT): string {
  if (!text || text.length <= max) return text ?? '';
  return `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`;
}

function sanitizeDiffForStorage(diff: ProjectDiff, maxText = AGENT_TEXT_LIMIT): ProjectDiff {
  return {
    ...diff,
    code: {
      files: (diff.code?.files ?? []).map((f) => ({
        ...f,
        before: trimStoredText(f.before ?? '', maxText),
        after: trimStoredText(f.after ?? '', maxText),
        unified: (f.unified ?? []).slice(0, 160).map((l) => trimStoredText(l, 2000)),
      })),
    },
  };
}

function sanitizeProposalForStorage(p: StagedProposal, maxText = AGENT_TEXT_LIMIT): StagedProposal {
  let simConfig = p.shadow?.simConfig;
  if (simConfig && typeof simConfig === 'object' && 'telemetry' in simConfig) {
    const { telemetry: _telemetry, ...rest } = simConfig as Record<string, unknown>;
    simConfig = rest;
  }
  return {
    ...p,
    diff: sanitizeDiffForStorage(p.diff, maxText),
    toolCalls: (p.toolCalls ?? []).map(({ rawResult: _rawResult, ...rest }) => rest),
    shadow: p.shadow ? { ...p.shadow, simConfig } : p.shadow,
  };
}

function sanitizeSessionRecordForStorage(rec: AgentSessionRecord, keepShadow: boolean): AgentSessionRecord {
  const events: AgentEvent[] = [];
  for (const ev of rec.events ?? []) {
    if (ev.type === 'tool_result') {
      const { rawResult: _rawResult, ...rest } = ev;
      events.push(rest);
    } else if (ev.type === 'diff') {
      events.push({ ...ev, diff: sanitizeDiffForStorage(ev.diff) });
    } else if (ev.type === 'proposal') {
      if (keepShadow) events.push({ ...ev, proposal: sanitizeProposalForStorage(ev.proposal) });
    } else if (ev.type === 'user' || ev.type === 'assistant' || ev.type === 'assistant_delta' || ev.type === 'reasoning') {
      events.push({ ...ev, content: trimStoredText(ev.content, 8000) });
    } else if (ev.type === 'error') {
      events.push({ ...ev, message: trimStoredText(ev.message, 2000) });
    } else if (ev.type === 'shadow') {
      // Live shadow snapshots are ephemeral — never persist them in session history.
    } else {
      events.push(ev);
    }
  }
  return {
    ...rec,
    events,
    proposal: keepShadow && rec.proposal ? sanitizeProposalForStorage(rec.proposal) : null,
  };
}

export default function App() {
  const isMobile = useIsMobile();
  const isNarrow = useIsMobile(1181);

  // ── Remote data ────────────────────────────────────────────────────────────
  const [health, setHealth] = useState<any>(null);
  const [catalog, setCatalog] = useState<Part[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [loaded, setLoaded] = useState(false);

  // ── Project / editor state ────────────────────────────────────────────────
  const [view, setView] = useState<'welcome' | 'workspace'>('welcome');
  const [doc, setDoc] = useState<ProjectDoc | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<PinRef | null>(null);
  const [verifyRes, setVerifyRes] = useState<VerifyResponse | null>(null);
  const [bom, setBom] = useState<{ items: BomItem[]; totalInr: number } | null>(null);
  const [pricing, setPricing] = useState<{ source: string; fetchedAt?: string } | null>(null);
  const [sourcingBusy, setSourcingBusy] = useState(false);
  const [sourcingMsg, setSourcingMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [readOnly, setReadOnly] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [collabStatus, setCollabStatus] = useState<CollabStatus>('off');
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [showClassroom, setShowClassroom] = useState(false);
  const [classroom, setClassroom] = useState<Awaited<ReturnType<typeof getClassroom>> | null>(null);
  const [classroomError, setClassroomError] = useState<string | null>(null);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [comments, setComments] = useState<Array<{ id: string; author: string; text: string; createdAt: string }>>([]);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(() => safeLocalStorageGet('breadbox-name') || 'Student');

  // ── UI chrome state ────────────────────────────────────────────────────────
  const [mode, setMode] = useState<Mode>('design');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'parts' | 'outliner'>('parts');
  const [wireLeftTab, setWireLeftTab] = useState<'netlist' | 'outliner'>('netlist');
  const [rightTab, setRightTab] = useState<'inspector' | 'agent'>('inspector');
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const [units, setUnits] = useState<'metric' | 'imperial'>(() => (safeLocalStorageGet('breadbox-units') === 'imperial' ? 'imperial' : 'metric'));
  const [toastMsg, setToastMsg] = useState<{ id: number; text: string } | null>(null);
  const [layers, setLayers] = useState({ xray: false, pinLabels: true, sensorCones: false });
  const [rigViewMode, setRigViewMode] = useState<RigViewMode>('assembled');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [snapOn, setSnapOn] = useState(true);
  const [catQuery, setCatQuery] = useState('');
  const [catCategory, setCatCategory] = useState('all');
  const [selectedNetId, setSelectedNetId] = useState<string | null>(null);
  const [netFilter, setNetFilter] = useState('');
  const [wireColorId, setWireColorId] = useState('auto');
  const [wireSnap, setWireSnap] = useState(true);
  const [wireOrthogonal, setWireOrthogonal] = useState(true);
  const [wireAutoRoute, setWireAutoRoute] = useState(true);
  const [focusPin, setFocusPin] = useState<{ componentId: string; pinId: string; nonce: number } | null>(null);
  const [pendingOpenFile, setPendingOpenFile] = useState<string | null>(null);
  const [wireFitRequest, setWireFitRequest] = useState(0);
  const [extraSelectedIds, setExtraSelectedIds] = useState<Set<string>>(new Set());
  const [selectedCadKind, setSelectedCadKind] = useState<string | null>(null);
  const [cadHidden, setCadHidden] = useState<Set<string>>(new Set());
  const [viewCommand, setViewCommand] = useState<{ view: ViewCubeView; nonce: number } | null>(null);
  const [frameRequest, setFrameRequest] = useState(0);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [costDashboardOpen, setCostDashboardOpen] = useState(false);
  const [usageRecords, setUsageRecords] = useState<UsageRecord[]>(() => loadAgentUsage());
  const [budgetUsd, setBudgetUsd] = useState<number | null>(() => loadAgentBudgetUsd());
  const [budgetInput, setBudgetInput] = useState<string>(() => {
    const saved = loadAgentBudgetUsd();
    return saved !== null ? String(saved) : '';
  });
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [composerPrefill, setComposerPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const [assemblyOpen, setAssemblyOpen] = useState(false);
  const [assemblyState, setAssemblyState] = useState<AssemblyState>(() => createDefaultAssemblyState());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authReason, setAuthReason] = useState('Sign in with Google to save projects to the cloud and run off-laptop RL training.');
  const [shareOpen, setShareOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [collabEvents, setCollabEvents] = useState<CollabEventItem[]>([]);
  const [myRole, setMyRole] = useState<'owner' | 'editor' | 'viewer'>('owner');
  const [joinToken, setJoinToken] = useState<string | null>(() => {
    const m = /^\/join\/([^/]+)/.exec(window.location.pathname);
    return m ? decodeURIComponent(m[1]) : null;
  });
  const pendingActionRef = useRef<null | (() => void)>(null);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;
  const [mobileTab, setMobileTab] = useState<MobileTab>('workspace');
  const [dragGhost, setDragGhost] = useState<{ part: Part; x: number; y: number; over: boolean } | null>(null);

  // ── Undo / redo ────────────────────────────────────────────────────────────
  const historyRef = useRef<string[]>([]);
  const futureRef = useRef<string[]>([]);
  const [, setHistTick] = useState(0);

  // ── Simulation / telemetry state ──────────────────────────────────────────
  const [compileRes, setCompileRes] = useState<any>(null);
  const [debugSession, setDebugSession] = useState(false);
  const [simSubMode, setSimSubMode] = useState<'sandbox' | 'scenarios' | 'rl'>('sandbox');
  const [policyCompile, setPolicyCompile] = useState<{ status: 'idle' | 'busy' | 'ok' | 'error'; message?: string; sizeBytes?: number; hexBase64?: string }>({ status: 'idle' });
  const [cameraMode, setCameraMode] = useState<CameraMode>('orbit');
  const [telemetryOpen, setTelemetryOpen] = useState(true);
  const [flashStatus, setFlashStatus] = useState<string | null>(null);
  const [hilStatus, setHilStatus] = useState<string>('not connected');
  const [hilFrame, setHilFrame] = useState<TelemetryFrame | null>(null);
  const [hilConnected, setHilConnected] = useState(false);
  const [hilLines, setHilLines] = useState<Array<{ t: number; dir: 'rx' | 'tx' | 'sys'; text: string; count?: number }>>([]);
  const [hilPortInfo, setHilPortInfo] = useState<{ vendorId?: number; productId?: number } | null>(null);
  const hilConnRef = useRef<HilConnection | null>(null);

  // ── Breadbox Agent SDK state (unified across DESIGN / WIRE / CODE / SIMULATE) ──
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentAttachments, setAgentAttachments] = useState<AgentAttachment[]>([]);
  const [proposal, setProposal] = useState<StagedProposal | null>(null);
  // Live shadow snapshot streamed by the running agent (for real-time Design/Wire/Code/Sim sync).
  const [liveShadow, setLiveShadow] = useState<AgentProjectSnapshot | null>(null);
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([]);
  const [agentPlan, setAgentPlan] = useState<PlanStep[]>([]);
  const [agentSkills, setAgentSkills] = useState<string[]>([]);
  const [agentSessionId, setAgentSessionId] = useState<string | null>(null);
  const [agentSessions, setAgentSessions] = useState<AgentSessionRecord[]>(() =>
    safeLocalStorageGetJson<AgentSessionRecord[]>('breadbox-agent-sessions', [], Array.isArray),
  );
  const [agentProvider, setAgentProvider] = useState('auto');
  const [agentGoal, setAgentGoal] = useState<string>(() => safeLocalStorageGet('breadbox-agent-goal') ?? '');
  const [agentModelTier, setAgentModelTier] = useState<'auto' | 'fast' | 'reasoning'>('auto');
  const [agentLog, setAgentLog] = useState<string | null>(null);
  const [previewProposal, setPreviewProposal] = useState(true);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [dial, setDial] = useState<AgentMode>('cobuild');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const msgIdRef = useRef(0);
  const agentAbortRef = useRef<AbortController | null>(null);
  const agentEventsRef = useRef<AgentEvent[]>([]);
  const agentSessionIdRef = useRef<string | null>(null);
  // Render-synced refs so history snapshots can capture agent UI state synchronously.
  const proposalRef = useRef<StagedProposal | null>(null);
  proposalRef.current = proposal;
  const agentPlanRef = useRef<PlanStep[]>([]);
  agentPlanRef.current = agentPlan;
  const agentSkillsRef = useRef<string[]>([]);
  agentSkillsRef.current = agentSkills;
  const agentLogRef = useRef<string | null>(null);
  agentLogRef.current = agentLog;
  const agentErrorRef = useRef<string | null>(null);
  agentErrorRef.current = agentError;
  const agentUndoDocRef = useRef<string | null>(null);
  const agentBaseDocRef = useRef<string | null>(null);
  const docHashCacheRef = useRef<WeakMap<ProjectDoc, string>>(new WeakMap());
  const agentRunDocMetaRef = useRef<{ docId: string; docRev: number } | null>(null);
  // Anti-loop guard for the agent's `capture_screenshot` client action (auto visual-check runs).
  const autoScreenshotCyclesRef = useRef<{ count: number; firstAt: number }>({ count: 0, firstAt: 0 });
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  // Owner user id that created the active agent session (server binds sessions to
  // the owner; after sign-in we must mint a fresh session id, keeping history).
  const agentSessionOwnerRef = useRef<string | null>(null);
  const catalogRef = useRef<Part[]>([]);
  catalogRef.current = catalog;
  const appliedSimBuildRef = useRef<string>('');
  const appliedPolicyRef = useRef<string>('');

  // ── Export kit state ───────────────────────────────────────────────────────
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTab, setExportTab] = useState<ExportTab>('bom');
  const [wiringStep, setWiringStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [guide, setGuide] = useState<Guide | null>(null);
  const [guideBusy, setGuideBusy] = useState(false);
  const [cadItems, setCadItems] = useState<CadItemState[]>([
    { kind: 'enclosure', status: 'idle', options: defaultCadOptions('enclosure') },
    { kind: 'plate', status: 'idle', options: defaultCadOptions('plate') },
  ]);
  const [cadBusy, setCadBusy] = useState(false);
  const [cadError, setCadError] = useState<string | null>(null);
  const [liveCadPreviews, setLiveCadPreviews] = useState<Array<{ id: string; kind: CadKind; stlBase64: string; visible: boolean }>>([]);
  const liveCadSigRef = useRef<string>('');
  const liveCadPendingRef = useRef<Promise<void> | null>(null);
  const cadSigRef = useRef<string>('');
  const cadItemsRef = useRef<CadItemState[]>(cadItems);
  cadItemsRef.current = cadItems;

  // ── Refs ───────────────────────────────────────────────────────────────────
  const lastSavedRef = useRef<string>('');
  const saveAbortRef = useRef<AbortController | null>(null);
  const saveRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRetryCountRef = useRef(0);
  const saveSeqRef = useRef(0);
  const [saveRetryTick, setSaveRetryTick] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = doc?.id ?? null;
  const projectOpenSeqRef = useRef(0);
  const recentSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const collabRef = useRef<CollabClient | null>(null);
  const applyingRemoteRef = useRef(false);
  const partsSearchRef = useRef<HTMLInputElement | null>(null);
  const docRef = useRef<ProjectDoc | null>(null);
  docRef.current = doc;
  const modeRef = useRef<Mode>('design');
  modeRef.current = mode;
  const viewRef = useRef<'welcome' | 'workspace'>('welcome');
  viewRef.current = view;
  const shareTokenRef = useRef<string | null>(null);
  shareTokenRef.current = shareToken;

  const closeChatDrawer = useCallback(() => setChatOpen(false), []);
  const consumePendingOpenFile = useCallback(() => setPendingOpenFile(null), []);

  const parseUrlMode = (raw: string | null): Mode | null =>
    raw === 'design' || raw === 'wire' || raw === 'code' || raw === 'simulate' ? raw : null;

  const syncUrl = (projectId: string | null, nextMode: Mode, method: 'replace' | 'push' = 'replace') => {
    if (shareTokenRef.current || /^\/(share|join)\//.test(window.location.pathname)) return;
    const url = new URL(window.location.href);
    if (projectId) {
      url.searchParams.set('project', projectId);
      url.searchParams.set('mode', nextMode);
    } else {
      url.searchParams.delete('project');
      url.searchParams.delete('mode');
    }
    const nextHref = `${url.pathname}${url.search}${url.hash}`;
    const curHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextHref === curHref) return;
    if (method === 'push') window.history.pushState({}, '', nextHref);
    else window.history.replaceState({}, '', nextHref);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
      if (saveRetryTimerRef.current !== null) {
        clearTimeout(saveRetryTimerRef.current);
        saveRetryTimerRef.current = null;
      }
      agentAbortRef.current?.abort();
      agentAbortRef.current = null;
      collabRef.current?.close();
      collabRef.current = null;
      hilConnRef.current?.close();
      hilConnRef.current = null;
    };
  }, []);

  const toast = (text: string) => setToastMsg({ id: Date.now(), text });
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3600);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const roverTemplate = useMemo(() => templates.find((t) => t.id === 'tpl-obstacle-rover')?.doc ?? null, [templates]);
  const engine: 'local' | 'cloud' = mode === 'simulate' || agentBusy || !!busy ? 'cloud' : 'local';
  // RL Studio controller: backend health, active job stream, reconnect + submit actions
  const rl = useRlStudio({ canSyncJobs: !!user?.verifiedEmail, enabled: view === 'workspace' && mode === 'simulate' });
  const rlBackend = rlBackendBadge(rl);

  // ── Recent projects (with fault counts) ────────────────────────────────────
  const refreshRecent = async () => {
    const seq = ++recentSeqRef.current;
    try {
      const p = await getProjects();
      if (!mountedRef.current || recentSeqRef.current !== seq) return;
      const base: RecentProject[] = p.projects
        .map((x) => ({ id: x.id, name: x.name, updatedAt: x.updatedAt, components: x.components }))
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
      setRecent(base);
      for (const item of base.slice(0, 6)) {
        getProject(item.id)
          .then(async (res) => {
            if (!mountedRef.current || recentSeqRef.current !== seq) return;
            const v = await verify(res.project);
            if (!mountedRef.current || recentSeqRef.current !== seq) return;
            setRecent((prev) => prev.map((r) => (r.id === item.id ? { ...r, errors: v.errors, warnings: v.warnings } : r)));
          })
          .catch(() => {});
      }
    } catch {
      /* ignore */
    }
  };

  // ── Initial load ───────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const shareMatch = /^\/share\/([^/]+)/.exec(window.location.pathname);
        const [h, c, t, me] = await Promise.all([getHealth(), getCatalog(), getTemplates(), authApi.me().catch(() => ({ user: null as AuthUser | null }))]);
        setHealth(h);
        setCatalog(c.parts);
        setTemplates(t.templates);
        if (me.user) {
          setUser(me.user);
          setClientGuestMode(!me.user.verifiedEmail);
        } else {
          try {
            const g = await authApi.guest();
            setUser(g.user);
            setClientGuestMode(true);
          } catch {
            setClientGuestMode(true);
            /* guest local mode still works without a server session */
          }
        }
        if (shareMatch) {
          const token = decodeURIComponent(shareMatch[1]);
          const shared = await getShare(token);
          setReadOnly(true);
          setShareToken(token);
          setComments(shared.comments);
          lastSavedRef.current = JSON.stringify(shared.project);
          setDoc(shared.project);
          setLeftOpen(false);
          setRightTab('inspector');
          setView('workspace');
          setLoaded(true);
          return;
        }
        if (/^\/join\//.test(window.location.pathname)) {
          refreshRecent();
          setLoaded(true);
          return;
        }
        const params = new URLSearchParams(window.location.search);
        const urlProjectId = params.get('project');
        const urlMode = parseUrlMode(params.get('mode'));
        if (urlProjectId) {
          try {
            const res = await getProject(urlProjectId);
            if (!mountedRef.current) return;
            openLoadedDoc(res.project, { initialMode: urlMode ?? 'design', historyMethod: 'replace', catalogOverride: c.parts });
          } catch {
            if (!mountedRef.current) return;
            syncUrl(null, 'design', 'replace');
            toast('Could not restore project from URL.');
          }
        }
        refreshRecent();
        setLoaded(true);
      } catch (e) {
        setError((e as Error).message);
        setLoaded(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Yjs real-time collaboration (one room per project; members only — guests
  // who joined via a direct invite link connect too; the server rejects
  // non-members. Local (offline) projects never open a room.) ──
  useEffect(() => {
    if (!doc || readOnly || !user || doc.meta.ownerId === 'local') {
      setCollabStatus('off');
      setPeers([]);
      return;
    }
    const projectId = doc.id;
    safeLocalStorageSet('breadbox-name', user.name ?? user.email ?? 'Student');
    const client = new CollabClient(projectId, doc, {
      onDoc: (remote) => {
        applyingRemoteRef.current = true;
        setDoc((prev) => {
          if (!prev || prev.id !== remote.id) return prev;
          const merged = { ...remote, meta: { ...remote.meta, rev: prev.meta.rev, createdAt: prev.meta.createdAt, ownerId: prev.meta.ownerId } };
          lastSavedRef.current = JSON.stringify(merged);
          return merged;
        });
        setTimeout(() => (applyingRemoteRef.current = false), 0);
      },
      onPeers: (p) => setPeers(p),
      onStatus: (st) => {
        setCollabStatus(st);
        if (st === 'online') client.setPresence({ tab: modeRef.current.toUpperCase() });
      },
      onEvent: (ev) => {
        setCollabEvents((prev) => [...prev.slice(-120), { seq: Date.now() + Math.random(), event: ev }]);
        if (!chatOpenRef.current && (ev.type === 'chat' || ev.type === 'commit')) setChatUnread((n) => n + 1);
      },
      onError: (err) => {
        if (/access denied/i.test(err.message)) {
          toast(`Collaboration stopped: ${err.message}`);
        }
      },
    });
    collabRef.current = client;
    return () => {
      client.close();
      collabRef.current = null;
      setPeers([]);
      setCollabStatus('off');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, readOnly, user?.id, doc?.meta.ownerId]);



  useEffect(() => {
    if (readOnly) return;
    collabRef.current?.setSelection(selectedId);
  }, [selectedId, readOnly]);

  useEffect(() => {
    collabRef.current?.setPresence({ tab: mode.toUpperCase() });
  }, [mode]);

  useEffect(() => {
    if (!doc || doc.meta.ownerId === 'local') {
      setMyRole('owner');
      return;
    }
    if (!user) {
      setMyRole('viewer');
      return;
    }
    const controller = new AbortController();
    let alive = true;
    listMembers(doc.id)
      .then((res) => {
        if (!alive || controller.signal.aborted) return;
        setMyRole(resolveProjectRole(doc, user, res.members));
      })
      .catch(() => {
        if (alive && !controller.signal.aborted) setMyRole(resolveProjectRole(doc, user));
      });
    return () => {
      alive = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, user?.id, doc?.meta.ownerId]);

  // ── Verify + BOM on doc change (debounced) ────────────────────────────────
  useEffect(() => {
    if (!doc) return;
    const projectId = doc.id;
    const controller = new AbortController();
    const t = setTimeout(() => {
      verify(doc, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted || activeProjectIdRef.current !== projectId) return;
          setVerifyRes(res);
        })
        .catch(() => {});
      getBom(doc, { signal: controller.signal })
        .then((r) => {
          if (controller.signal.aborted || activeProjectIdRef.current !== projectId) return;
          if (r.ok) {
            setBom(r.data);
            setPricing(r.pricing ?? null);
          }
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [doc]);

  const viewerReadOnly = myRole === 'viewer' && !readOnly;
  const isReadOnly = readOnly || viewerReadOnly;

  // ── Autosave (REST fallback; collaboration server persists when connected) ─
  useEffect(() => {
    if (!doc || readOnly || viewerReadOnly) return;
    const targetId = doc.id;
    const snapshot = JSON.stringify(doc);
    if (collabRef.current && collabRef.current.online) {
      if (snapshot === lastSavedRef.current) {
        setSaveState('saved');
        setSaveError(null);
        saveRetryCountRef.current = 0;
      } else {
        setSaveState('saving');
      }
      return;
    }
    if (snapshot === lastSavedRef.current) {
      setSaveState('saved');
      setSaveError(null);
      saveRetryCountRef.current = 0;
      return;
    }
    setSaveState('dirty');
    if (saveRetryTimerRef.current !== null) {
      clearTimeout(saveRetryTimerRef.current);
      saveRetryTimerRef.current = null;
    }
    const controller = new AbortController();
    const seq = ++saveSeqRef.current;
    const docToSave = doc;
    const t = setTimeout(async () => {
      if (controller.signal.aborted || activeProjectIdRef.current !== targetId) return;
      saveAbortRef.current?.abort();
      saveAbortRef.current = controller;
      setSaveState('saving');
      try {
        const res = await saveProject(targetId, docToSave, { signal: controller.signal });
        if (controller.signal.aborted || saveSeqRef.current !== seq || activeProjectIdRef.current !== targetId) return;
        const savedMeta = res.project.meta;
        lastSavedRef.current = JSON.stringify({ ...docToSave, meta: savedMeta });
        saveRetryCountRef.current = 0;
        setSaveError(null);
        setDoc((prev) =>
          prev && prev.id === res.project.id
            ? { ...prev, meta: { ...prev.meta, rev: savedMeta.rev, updatedAt: savedMeta.updatedAt } }
            : prev,
        );
        const curDoc = docRef.current;
        if (!curDoc || JSON.stringify(curDoc) === snapshot || JSON.stringify({ ...curDoc, meta: savedMeta }) === lastSavedRef.current) {
          setSaveState('saved');
        } else {
          setSaveState('dirty');
        }
      } catch (e) {
        if (isAbortError(e) || controller.signal.aborted || saveSeqRef.current !== seq || activeProjectIdRef.current !== targetId) return;
        const msg = e instanceof Error ? e.message : String(e);
        // Never pretend saved on a failed PUT: stay honest in dirty state and surface the error.
        setSaveState('dirty');
        setSaveError(`Save failed: ${msg}`);
        const retryable = e instanceof ApiError ? e.isRetryable : true;
        if (retryable && saveRetryCountRef.current < 5) {
          const delayMs = e instanceof ApiError && e.retryAfterMs
            ? Math.min(30_000, Math.max(1000, e.retryAfterMs))
            : Math.min(30_000, 1500 * 2 ** saveRetryCountRef.current);
          saveRetryCountRef.current += 1;
          saveRetryTimerRef.current = setTimeout(() => {
            saveRetryTimerRef.current = null;
            if (mountedRef.current && activeProjectIdRef.current === targetId) {
              setSaveRetryTick((n) => n + 1);
            }
          }, delayMs);
        }
      } finally {
        if (saveAbortRef.current === controller) saveAbortRef.current = null;
      }
    }, 800);
    return () => {
      clearTimeout(t);
      controller.abort();
      if (saveRetryTimerRef.current !== null) {
        clearTimeout(saveRetryTimerRef.current);
        saveRetryTimerRef.current = null;
      }
    };
  }, [doc, readOnly, viewerReadOnly, collabStatus, saveRetryTick]);

  // ── Derived ────────────────────────────────────────────────────────────────
  const selectedComp = doc && selectedId ? doc.components[selectedId] : null;
  const selectedPart = selectedComp ? catalog.find((p) => p.id === selectedComp.partId) : null;
  const selectionIds = useMemo(() => {
    const ids = selectedId ? [selectedId, ...Array.from(extraSelectedIds)] : Array.from(extraSelectedIds);
    return [...new Set(ids)].filter((id) => !!doc?.components[id]);
  }, [selectedId, extraSelectedIds, doc]);
  const collisions = useMemo(() => (doc ? computeCollisions(doc, catalog) : []), [doc, catalog]);
  const collisionText = collisionSummary(collisions);
  const selectedCadItem = cadItems.find((i) => cadItemKey(i) === selectedCadKind) ?? null;
  const errorCount = verifyRes?.errors ?? 0;
  const warningCount = verifyRes?.warnings ?? 0;
  const faultComponents = useMemo(() => diagnosticComponentIds(verifyRes?.diagnostics ?? []), [verifyRes]);
  const previewing = !!(proposal && previewProposal && !proposal.autoApplied && proposal.diff.hasChanges);
  // Live preview: while the agent runs, the latest shadow snapshot is streamed over SSE and
  // shown in Design/Wire/Code/Simulate so progress is visible before a proposal is finalized.
  const liveShadowDoc = liveShadow?.doc ?? null;
  const previewDoc = (previewing && proposal ? proposal.shadow.doc : null) ?? liveShadowDoc;
  const viewPreviewing = previewing || !!liveShadowDoc;
  const cadPreviews = useMemo(() => {
    const base = cadItems
      .filter((i) => i.status === 'done' && i.res?.stlBase64 && !cadHidden.has(cadItemKey(i)))
      .map((i) => ({ id: cadItemKey(i), kind: i.kind, stlBase64: i.res!.stlBase64!, visible: true }));
    if (viewPreviewing && previewDoc) {
      const rawPlan = (previewDoc as any)?.build?.cad;
      if (Array.isArray(rawPlan)) {
        if (rawPlan.length === 0) return [];
        const allowedIds = new Set(
          rawPlan.map((item: { kind?: string; options?: Record<string, any> }) =>
            cadItemKey({ kind: item.kind ?? 'plate', options: { ...defaultCadOptions(item.kind ?? 'plate'), ...(item.options ?? {}) } }),
          ),
        );
        const merged = new Map<string, { id: string; kind: CadKind; stlBase64: string; visible: boolean }>();
        for (const b of base) {
          if (allowedIds.has(b.id) && !cadHidden.has(b.id)) merged.set(b.id, b);
        }
        for (const l of liveCadPreviews) {
          if (allowedIds.has(l.id) && !cadHidden.has(l.id)) merged.set(l.id, l);
        }
        return [...merged.values()];
      }
      if (liveCadPreviews.length > 0) {
        const merged = new Map<string, { id: string; kind: CadKind; stlBase64: string; visible: boolean }>();
        for (const b of base) merged.set(b.id, b);
        for (const l of liveCadPreviews) merged.set(l.id, l);
        return [...merged.values()];
      }
    }
    return base;
  }, [cadItems, cadHidden, viewPreviewing, previewDoc, liveCadPreviews]);

  // Live 3D CAD mesh preview while the agent is working or staging a proposal — ensures
  // BOTH the user and mid-run `capture_screenshot(view="design")` actually SEE custom CAD!
  const previewCadSig = useMemo(() => {
    const plan = ((previewDoc as any)?.build?.cad ?? []) as Array<{ kind?: string; options?: Record<string, any> }>;
    if (!viewPreviewing || plan.length === 0) return '';
    try {
      const comps = Object.entries(previewDoc?.components ?? {})
        .map(([id, c]) => `${id}:${c.transform.position.map((n) => Math.round(n)).join(',')}`)
        .sort()
        .join('|');
      return `${JSON.stringify(plan)}::${comps}`;
    } catch {
      return '';
    }
  }, [previewDoc, viewPreviewing]);

  useEffect(() => {
    if (!previewCadSig || !previewDoc) {
      if (liveCadSigRef.current) {
        liveCadSigRef.current = '';
        setLiveCadPreviews([]);
      }
      liveCadPendingRef.current = null;
      return;
    }
    if (previewCadSig === liveCadSigRef.current) return;
    let cancelled = false;
    let resolvePending!: () => void;
    const pendingPromise = new Promise<void>((r) => {
      resolvePending = r;
    });
    liveCadPendingRef.current = pendingPromise;
    const finishPending = () => {
      if (liveCadPendingRef.current === pendingPromise) liveCadPendingRef.current = null;
      resolvePending();
    };
    const timer = setTimeout(() => {
      const plan = ((previewDoc as any)?.build?.cad ?? []) as Array<{ kind: string; options?: Record<string, any> }>;
      void Promise.all(
        plan.map(async (item) => {
          const kind = (item.kind ?? 'plate') as CadKind;
          const opts = { ...defaultCadOptions(kind), ...(item.options ?? {}) };
          try {
            const res = await generateCad(previewDoc, kind, opts);
            if (res.ok && res.stlBase64) {
              return { id: cadItemKey({ kind, options: opts }), kind, stlBase64: res.stlBase64, visible: true };
            }
          } catch {
            /* ignore live preview error */
          }
          return null;
        }),
      )
        .then((rows) => {
          if (cancelled) return;
          const okRows = rows.filter((r): r is { id: string; kind: CadKind; stlBase64: string; visible: boolean } => !!r);
          liveCadSigRef.current = previewCadSig;
          setLiveCadPreviews(okRows);
        })
        .finally(finishPending);
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      finishPending();
    };
  }, [previewCadSig, previewDoc]);
  const visibleDoc = useMemo(() => {
    if (!doc || hiddenIds.size === 0) return doc;
    const d = structuredClone(doc);
    for (const id of hiddenIds) delete d.components[id];
    for (const [nid, net] of Object.entries(d.nets)) {
      net.connections = net.connections.filter((c) => !hiddenIds.has(c.componentId));
      if (net.connections.length === 0) delete d.nets[nid];
    }
    for (const [wid, w] of Object.entries(d.wires)) {
      if (hiddenIds.has(w.from.componentId) || hiddenIds.has(w.to.componentId) || !d.nets[w.netId]) delete d.wires[wid];
    }
    return d;
  }, [doc, hiddenIds]);
  const sceneDocMaybe = previewDoc ?? visibleDoc;

  // Real-time WebGPU physics sandbox engine (worker + MuJoCo WASM + coupled solver).
  // Fed the preview doc so SIMULATE reflects live agent progress (and staged proposals).
  const simDoc = previewDoc ?? doc;
  const simEngine = useSimEngine({ active: view === 'workspace' && (mode === 'simulate' || (mode === 'code' && debugSession)), doc: simDoc, catalog });
  // Rare engine state changes (status / arena / policy) — used to push persisted
  // `doc.build.arena` / `build.initialSoc` into the engine once it becomes ready.
  const simState = useSimState(simEngine);

  // Apply the project's persisted sim config (arena / initial SoC) to the engine
  // whenever the doc's build config changes and a twin is loaded. Applied once per
  // (project, arena, soc) key so live sandbox arena edits are never reverted.
  useEffect(() => {
    if (!simDoc || simState.status !== 'ready') return;
    const build = (simDoc as any).build ?? {};
    const arenaKey = build.arena ? JSON.stringify(build.arena) : '';
    const envKey = build.environment ? JSON.stringify(build.environment) : '';
    const key = `${simDoc.id}:${arenaKey}:${typeof build.initialSoc === 'number' ? build.initialSoc : ''}:${envKey}`;
    if (appliedSimBuildRef.current === key) return;
    appliedSimBuildRef.current = key;
    if (build.arena && typeof build.arena === 'object' && Object.keys(build.arena).length > 0) {
      const clean = sanitizeAgentArena(build.arena);
      if (clean) {
        try {
          simEngine.setArena(clean, { keepState: true });
        } catch {
          /* engine not ready for this arena — keep doc state authoritative */
        }
      }
    }
    if (typeof build.initialSoc === 'number') {
      try {
        simEngine.setInitialSoc(build.initialSoc);
      } catch {
        /* ignore */
      }
    }
    if (build.environment && typeof build.environment === 'object') {
      try {
        simEngine.applySensorValues(build.environment as Record<string, number>);
      } catch {
        /* ignore */
      }
    }
  }, [simDoc, simState.status, simEngine]);

  // Auto-load a template's bundled RL policy (e.g. rl-robot-spider) once per project
  // when Simulate reaches ready status, without overriding later manual mode switches.
  useEffect(() => {
    if (!simDoc || simState.status !== 'ready') return;
    const build = (simDoc as any).build ?? {};
    const policyUrl = typeof build.policyUrl === 'string' && build.policyUrl.trim() ? build.policyUrl.trim() : '';
    const policySpecUrl = typeof build.policySpecUrl === 'string' && build.policySpecUrl.trim() ? build.policySpecUrl.trim() : '';
    if (!policyUrl || !policySpecUrl) return;
    const policyKey = `${simDoc.id}:${policyUrl}:${policySpecUrl}`;
    if (appliedPolicyRef.current === policyKey) return;
    appliedPolicyRef.current = policyKey;
    try {
      simEngine.loadPolicyFromUrl(policyUrl, policySpecUrl, { autoActivate: true });
    } catch (e) {
      appliedPolicyRef.current = '';
      toast(`Could not load bundled RL policy: ${(e as Error).message}`);
    }
  }, [simDoc, simState.status, simEngine]);
  const canUndo = historyRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;

  // ── History helpers ────────────────────────────────────────────────────────
  // Snapshots capture both the ProjectDoc and the AI chat/agent UI state so
  // Undo/Redo stay coherent across manual edits and agent runs/proposals.
  const captureAgentUiSnapshot = (): AgentUiSnapshot => ({
    events: agentEventsRef.current,
    proposal: proposalRef.current,
    plan: agentPlanRef.current,
    skills: agentSkillsRef.current,
    sessionId: agentSessionIdRef.current,
    agentLog: agentLogRef.current,
    agentError: agentErrorRef.current,
    undoDoc: agentUndoDocRef.current,
  });

  const serializeCurrentSnapshot = (d: ProjectDoc): string =>
    serializeHistorySnapshot({ doc: d, agent: captureAgentUiSnapshot() });

  const applyHistorySnapshot = (snap: HistorySnapshot, opts?: { preserveDocMeta?: boolean }) => {
    const cur = docRef.current;
    const restoredDoc = opts?.preserveDocMeta ? withPreservedDocMeta(snap.doc, cur) : snap.doc;
    docRef.current = restoredDoc;
    setDoc(restoredDoc);
    collabRef.current?.pushDoc(restoredDoc);
    if (snap.agent) {
      const a = snap.agent;
      agentEventsRef.current = a.events;
      setAgentEvents(a.events);
      proposalRef.current = a.proposal;
      setProposal(a.proposal);
      agentPlanRef.current = a.plan;
      setAgentPlan(a.plan);
      agentSkillsRef.current = a.skills;
      setAgentSkills(a.skills);
      agentSessionIdRef.current = a.sessionId;
      setAgentSessionId(a.sessionId);
      agentLogRef.current = a.agentLog;
      setAgentLog(a.agentLog);
      agentErrorRef.current = a.agentError;
      setAgentError(a.agentError);
      agentUndoDocRef.current = a.undoDoc ?? null;
      // A restored proposal is re-based on the restored document so collaborative
      // rebase safety keeps working if a teammate edits after the undo.
      agentBaseDocRef.current = a.proposal ? JSON.stringify(restoredDoc) : null;
    }
    setLiveShadow(null);
    // Keep selection when the restored document still contains it.
    setSelectedId((prev) => (prev && restoredDoc.components[prev] ? prev : null));
    setExtraSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => !!restoredDoc.components[id]));
      return next.size === prev.size ? prev : next;
    });
    setPendingPin(null);
  };

  const pushHistory = () => {
    const d = docRef.current;
    if (!d) return;
    pushUndoSnapshot(historyRef.current, futureRef.current, serializeCurrentSnapshot(d));
    setHistTick((t) => t + 1);
  };
  const updateDoc = (fn: (d: ProjectDoc) => ProjectDoc) => {
    if (readOnly || viewerReadOnly) return;
    const cur = docRef.current;
    if (!cur) return;
    pushHistory();
    const next = fn(structuredClone(cur));
    setDoc(next);
    collabRef.current?.pushDoc(next);
  };
  const updateDocSilent = (fn: (d: ProjectDoc) => ProjectDoc) => {
    if (readOnly || viewerReadOnly) return;
    const cur = docRef.current;
    if (!cur) return;
    const next = fn(structuredClone(cur));
    setDoc(next);
    collabRef.current?.pushDoc(next);
  };
  const replaceDocWithHistory = (next: ProjectDoc) => {
    pushHistory();
    lastSavedRef.current = JSON.stringify(next);
    setDoc(next);
    collabRef.current?.pushDoc(next);
  };
  const undo = () => {
    if (isReadOnly) return;
    const cur = docRef.current;
    if (!cur) return;
    const prev = undoSnapshot(historyRef.current, futureRef.current, serializeCurrentSnapshot(cur));
    if (!prev) {
      setHistTick((t) => t + 1);
      return;
    }
    applyHistorySnapshot(prev, { preserveDocMeta: true });
    setHistTick((t) => t + 1);
  };
  const redo = () => {
    if (isReadOnly) return;
    const cur = docRef.current;
    if (!cur) return;
    const next = redoSnapshot(historyRef.current, futureRef.current, serializeCurrentSnapshot(cur));
    if (!next) {
      setHistTick((t) => t + 1);
      return;
    }
    applyHistorySnapshot(next, { preserveDocMeta: true });
    setHistTick((t) => t + 1);
  };

  // ── Loading / opening projects ─────────────────────────────────────────────
  const openLoadedDoc = (
    d: ProjectDoc,
    opts?: { keepExport?: boolean; initialMode?: Mode; historyMethod?: 'push' | 'replace'; catalogOverride?: Part[] },
  ) => {
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    if (saveRetryTimerRef.current !== null) {
      clearTimeout(saveRetryTimerRef.current);
      saveRetryTimerRef.current = null;
    }
    saveRetryCountRef.current = 0;
    saveSeqRef.current += 1;
    setSaveState('saved');
    setSaveError(null);
    collabRef.current?.close();
    collabRef.current = null;
    const cat = opts?.catalogOverride ?? catalog;
    const nextMode: Mode = opts?.initialMode ?? 'design';
    let nextDoc = d;
    if (nextMode === 'wire') {
      const { doc: migrated, changed } = ensureLayouts(nextDoc, cat);
      if (changed) nextDoc = migrated;
    } else if (nextMode === 'simulate' && (nextDoc.firmware as any).vfs) {
      const synced = syncLegacyEntryFromVfs(nextDoc, cat);
      if (
        JSON.stringify(synced.firmware.files) !== JSON.stringify(nextDoc.firmware.files) ||
        synced.firmware.entry !== nextDoc.firmware.entry
      ) {
        nextDoc = synced;
      }
    }
    lastSavedRef.current = JSON.stringify(nextDoc);
    activeProjectIdRef.current = nextDoc.id;
    setDoc(nextDoc);
    setSelectedId(null);
    setPendingPin(null);
    agentAbortRef.current?.abort();
    agentAbortRef.current = null;
    setProposal(null);
    setAgentEvents([]);
    agentEventsRef.current = [];
    setAgentPlan([]);
    setAgentSkills([]);
    setAgentSessionId(null);
    agentSessionIdRef.current = null;
    agentSessionOwnerRef.current = null;
    agentUndoDocRef.current = null;
    agentBaseDocRef.current = null;
    setAgentAttachments([]);
    setAgentError(null);
    setAgentLog(null);
    setCompileRes(null);
    setVerifyRes(null);
    setMessages([]);
    setSelectedNetId(null);
    setHiddenIds(new Set());
    historyRef.current = [];
    futureRef.current = [];
    setHistTick((t) => t + 1);
    setWiringStep(0);
    setCompletedSteps(new Set());
    setGuide(null);
    cadSigRef.current = '';
    appliedPolicyRef.current = '';
    setRigViewMode('assembled');
    const cadPlan = (((d as any).build?.cad ?? []) as Array<{ kind: string; options?: Record<string, unknown> }>);
    if (cadPlan.length > 0) {
      setCadItems(
        cadPlan.map((item) => {
          const opts = (item.options ?? {}) as Record<string, any>;
          return { id: cadItemKey({ kind: item.kind, options: opts }), kind: item.kind as CadKind, status: 'idle' as const, options: opts };
        }),
      );
      setTimeout(() => {
        for (const item of cadPlan) {
          const key = cadItemKey({ kind: item.kind, options: item.options as Record<string, any> });
          const opts = { ...defaultCadOptions(item.kind), ...(item.options ?? {}) };
          void runCadItem(d, item.kind, opts, key);
        }
      }, 60);
    } else {
      setCadItems([
        { kind: 'enclosure', status: 'idle' },
        { kind: 'plate', status: 'idle' },
      ]);
    }
    if (!opts?.keepExport) {
      setExportOpen(false);
      setMobileTab('workspace');
    }
    setMode(nextMode);
    setActiveTool(nextMode === 'wire' ? 'wire' : 'select');
    setLeftOpen(!readOnly);
    setRightOpen(true);
    setRightTab(nextMode === 'simulate' ? 'agent' : 'inspector');
    if (nextMode === 'simulate') setTelemetryOpen(true);
    setView('workspace');
    setMobileTab('workspace');
    syncUrl(nextDoc.id, nextMode, opts?.historyMethod ?? 'push');
  };

  const openTemplate = async (templateId: string, opts?: { brokenDemo?: boolean; projectName?: string }) => {
    if (busy) return;
    setBusy('Creating project…');
    try {
      const created = await createProject({ templateId, name: opts?.projectName });
      let d = created.project;
      if (opts?.brokenDemo) {
        d = makeBrokenRover(d);
        const saved = await saveProject(d.id, d);
        d = saved.project;
      }
      openLoadedDoc(d);
      refreshRecent();
      const quickTestHint = typeof (d as any).build?.quickTestHint === 'string' ? (d as any).build.quickTestHint : '';
      toast(
        opts?.brokenDemo
          ? `${d.meta.name} loaded with the Broken Robot demo wiring — open Simulate to see the brownout.`
          : quickTestHint
            ? `${d.meta.name} ready — ${quickTestHint}`
            : `${d.meta.name} created from template.`,
      );
    } catch (e) {
      setError((e as Error).message);
      toast('Could not create project: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openBlank = async (partId?: string) => {
    if (busy) return;
    setBusy('Creating project…');
    try {
      const created = await createProject({ name: partId ? `${shortPartName(catalog.find((p) => p.id === partId))} build` : 'Untitled project' });
      let d = created.project;
      let addedId: string | null = null;
      if (partId) {
        d = structuredClone(d);
        addedId = nextComponentId(d, partId);
        d.components[addedId] = { id: addedId, partId, transform: { position: nextFreePosition(d, catalog, partId), rotation: [0, 0, 0, 1] } };
        const saved = await saveProject(d.id, d);
        d = saved.project;
      }
      openLoadedDoc(d);
      if (addedId) setSelectedId(addedId);
      refreshRecent();
    } catch (e) {
      setError((e as Error).message);
      toast('Could not create project: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openProject = async (
    id: string,
    openExport = false,
    opts?: { initialMode?: Mode; historyMethod?: 'push' | 'replace' },
  ) => {
    const seq = ++projectOpenSeqRef.current;
    setBusy('Opening project…');
    try {
      const res = await getProject(id);
      if (!mountedRef.current || projectOpenSeqRef.current !== seq) return;
      openLoadedDoc(res.project, { keepExport: openExport, initialMode: opts?.initialMode, historyMethod: opts?.historyMethod });
      if (openExport) openExportKitFor(res.project);
      refreshRecent();
    } catch (e) {
      if (!mountedRef.current || projectOpenSeqRef.current !== seq) return;
      setError((e as Error).message);
      toast('Could not open project: ' + (e as Error).message);
    } finally {
      if (mountedRef.current && projectOpenSeqRef.current === seq) setBusy(null);
    }
  };

  const openAiBuild = async (prompt: string, projectName?: string) => {
    if (busy) return;
    setBusy('Creating project…');
    let createdDoc: ProjectDoc | null = null;
    try {
      const created = await createProject({ name: projectName ?? 'ai_build' });
      createdDoc = created.project;
      openLoadedDoc(created.project);
      refreshRecent();
      setAgentPrompt(prompt);
      setRightOpen(true);
      setRightTab('agent');
      if (isMobile) setMobileTab('agent');
    } catch (e) {
      setError((e as Error).message);
      toast('Could not start AI build: ' + (e as Error).message);
      setBusy(null);
      return;
    }
    if (createdDoc) {
      await runAgentWith(createdDoc, prompt);
    }
  };

  const importConfig = async (file: File) => {
    if (file.name.toLowerCase().endsWith('.stl')) {
      toast('STL chassis import is handled by the CAD flow — import a Breadbox project .json here.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ProjectDoc;
      if (!parsed || typeof parsed !== 'object' || !parsed.components || !parsed.nets || !parsed.firmware) {
        throw new Error('Not a Breadbox project JSON (missing components / nets / firmware).');
      }
      const created = await createProject({ name: parsed.meta?.name ?? file.name.replace(/\.json$/i, '') });
      const imported: ProjectDoc = {
        ...parsed,
        id: created.project.id,
        meta: {
          ...created.project.meta,
          ...parsed.meta,
          name: parsed.meta?.name ?? created.project.meta.name,
          ownerId: created.project.meta.ownerId,
          rev: 0,
          createdAt: created.project.meta.createdAt,
          updatedAt: created.project.meta.updatedAt,
        },
      };
      const saved = await saveProject(created.project.id, imported);
      openLoadedDoc(saved.project);
      refreshRecent();
      toast(`Imported ${file.name}`);
    } catch (e) {
      toast('Import failed: ' + (e as Error).message);
    }
  };

  const duplicateProject = async () => {
    if (!doc || readOnly) return;
    setBusy('Duplicating project…');
    try {
      const newName = `${doc.meta.name}_copy`;
      const created = await createProject({ name: newName });
      const clone: ProjectDoc = {
        ...structuredClone(doc),
        id: created.project.id,
        meta: { ...doc.meta, name: newName, rev: 0, createdAt: created.project.meta.createdAt, updatedAt: created.project.meta.updatedAt },
      };
      const saved = await saveProject(created.project.id, clone);
      openLoadedDoc(saved.project);
      refreshRecent();
      toast(`Duplicated as ${newName}`);
    } catch (e) {
      toast('Duplicate failed: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const goDashboard = () => {
    setFileMenuOpen(false);
    setModal(null);
    setExportOpen(false);
    simEngine.setPaused(true);
    setView('welcome');
    setMobileTab('workspace');
    syncUrl(null, 'design', 'push');
    refreshRecent();
  };

  // ── Part / component actions ───────────────────────────────────────────────
  const addPart = (partId: string) => {
    if (!doc || readOnly || viewerReadOnly) return;
    const id = nextComponentId(doc, partId);
    const position = nextFreePosition(doc, catalog, partId);
    updateDoc((d) => {
      d.components[id] = { id, partId, transform: { position, rotation: [0, 0, 0, 1] } };
      // Give the new part an initial 2D layout and unstack any overlaps.
      d.components[id].layout2D = project3DTo2D(d.components[id]);
      return ensureLayouts(d, catalog).doc;
    });
    setSelectedId(id);
    setSelectedCadKind(null);
    setExtraSelectedIds(new Set());
    setRightOpen(true);
    setRightTab('inspector');
  };

  const connectPinPair = (a: PinRef, b: PinRef, waypoints?: Vec3[]) => {
    if (!doc || readOnly || viewerReadOnly) return;
    if (a.componentId === b.componentId && a.pinId === b.pinId) {
      setPendingPin(null);
      return;
    }
    const explicitHex = wireColorId === 'auto' ? undefined : WIRE_COLORS.find((c) => c.id === wireColorId)?.hex;
    updateDoc((d) => {
      const before = new Set(Object.keys(d.wires));
      const next = connectPins(d, catalog, a, b);
      const addedId = Object.keys(next.wires).find((wid) => !before.has(wid));
      if (addedId && next.wires[addedId]) {
        next.wires[addedId].color = explicitHex ?? pickSmartWireColor(next, catalog, a, b);
        if (waypoints && waypoints.length > 0 && !wireAutoRoute) next.wires[addedId].waypoints = waypoints;
      }
      return next;
    });
    setPendingPin(null);
  };

  const handlePinAction = (ref: PinRef, waypoints?: Vec3[]) => {
    if (!doc || readOnly || viewerReadOnly) return;
    if (!pendingPin) {
      setPendingPin(ref);
      return;
    }
    connectPinPair(pendingPin, ref, waypoints);
  };

  const deleteSelected = () => {
    if (!doc || readOnly || viewerReadOnly) return;
    if (selectedCadKind && !selectedId) {
      deleteCadPart(selectedCadKind);
      return;
    }
    if (modeRef.current === 'wire' && selectedNetId && !selectedId) {
      updateDoc((d) => {
        delete d.nets[selectedNetId];
        for (const [wid, w] of Object.entries(d.wires)) if (w.netId === selectedNetId) delete d.wires[wid];
        return d;
      });
      setSelectedNetId(null);
      return;
    }
    const ids = selectionIds;
    if (ids.length === 0) return;
    const lockedOne = ids.find((id) => doc.components[id]?.locked);
    if (lockedOne) {
      toast('A selected component is locked — unlock it in the Outliner first.');
      return;
    }
    updateDoc((d) => {
      let next = d;
      for (const id of ids) next = removeComponent(next, id);
      return next;
    });
    setSelectedId(null);
    setExtraSelectedIds(new Set());
    setPendingPin(null);
  };

  const handleSceneSelect = (id: string | null, additive = false) => {
    if (viewPreviewing) return;
    if (!id) {
      if (!additive) {
        setSelectedId(null);
        setExtraSelectedIds(new Set());
        setSelectedCadKind(null);
      }
      return;
    }
    setSelectedCadKind(null);
    if (additive) {
      if (!selectedId) {
        setSelectedId(id);
        return;
      }
      if (id === selectedId) return;
      setExtraSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    setSelectedId(id);
    setExtraSelectedIds(new Set());
  };

  const handleSceneTransform = (id: string, patch: { position?: Vec3; rotation?: [number, number, number, number]; config?: Record<string, unknown> }) => {
    if (isReadOnly) return;
    updateDoc((d) => {
      const c = d.components[id];
      if (!c || c.locked) return d;
      if (patch.position) c.transform.position = patch.position.map((n) => Math.round(n * 10) / 10) as Vec3;
      if (patch.rotation) c.transform.rotation = patch.rotation;
      if (patch.config) c.config = patch.config;
      return d;
    });
  };

  const rotateSelectedEuler = (rx: number, ry: number, rz: number) => {
    if (!selectedId || isReadOnly) return;
    updateDoc((d) => {
      const c = d.components[selectedId];
      if (!c || c.locked) return d;
      c.transform.rotation = eulerDegToQuat(rx, ry, rz);
      return d;
    });
  };

  const rotateSelectedAxis = (axis: 0 | 1 | 2, delta: number) => {
    if (!selectedId || isReadOnly) return;
    const c = doc?.components[selectedId];
    if (!c) return;
    const e = quatToEulerDeg(c.transform.rotation);
    const next = [e.rx, e.ry, e.rz];
    next[axis] += delta;
    rotateSelectedEuler(next[0], next[1], next[2]);
  };

  const dropSelectedToFloor = () => {
    if (selectionIds.length === 0 || isReadOnly) return;
    updateDoc((d) => dropToFloor(d, selectionIds));
    toast('Dropped to floor (Y = 0 mm).');
  };

  const snapSelectedToSurface = () => {
    if (!selectedId || isReadOnly) return;
    updateDoc((d) => snapToSurface(d, catalog, selectedId));
    toast('Snapped to the surface below.');
  };

  const resetSelectedOrientation = () => {
    if (selectionIds.length === 0 || isReadOnly) return;
    updateDoc((d) => resetOrientation(d, selectionIds));
  };

  const alignSelected = (mode: AlignMode) => {
    if (selectionIds.length < 2 || isReadOnly) return;
    updateDoc((d) => alignComponents(d, catalog, selectionIds, mode));
  };

  const mirrorSelected = () => {
    if (selectionIds.length === 0 || isReadOnly) return;
    updateDoc((d) => mirrorComponents(d, catalog, selectionIds));
    toast('Mirrored left ↔ right (3D + 2D layout).');
  };

  const duplicateSelected = () => {
    if (!doc || selectionIds.length === 0 || isReadOnly) return;
    const { doc: duped, newIds } = duplicateComponents(doc, catalog, selectionIds);
    const next = ensureLayouts(duped, catalog).doc;
    pushHistory();
    setDoc(next);
    collabRef.current?.pushDoc(next);
    if (newIds[0]) setSelectedId(newIds[0]);
    setExtraSelectedIds(new Set(newIds.slice(1)));
    toast(`Duplicated ${newIds.length} component${newIds.length === 1 ? '' : 's'} (Ctrl+D).`);
  };

  const moveSelected = (axis: 0 | 1 | 2, value: number) => {
    if (!selectedId || Number.isNaN(value) || isReadOnly) return;
    const comp = doc?.components[selectedId];
    if (comp?.locked) {
      toast('This component is locked — unlock it in the Outliner first.');
      return;
    }
    updateDoc((d) => {
      const c = d.components[selectedId];
      if (c) c.transform.position[axis] = value;
      return d;
    });
  };

  const nudgeSelected = (dx: number, dy: number) => {
    if (!doc || !selectedId || isReadOnly) return;
    const comp = doc.components[selectedId];
    if (!comp || comp.locked) return;
    updateDoc((d) => {
      const c = d.components[selectedId];
      if (c) {
        c.transform.position[0] += dx;
        c.transform.position[1] += dy;
      }
      return d;
    });
  };

  const toggleHidden = (id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleLock = (id: string) => {
    updateDoc((d) => {
      const c = d.components[id];
      if (c) c.locked = !c.locked;
      return d;
    });
  };

  const autoWireSelected = () => {
    if (!doc || !selectedComp || !selectedPart || isReadOnly) return;
    if (selectedPart.electrical.boardRules) {
      toast('Select a module (sensor, driver, display) to auto-wire it to the controller board.');
      return;
    }
    const boardEntry = Object.values(doc.components).find((c) => !!catalog.find((p) => p.id === c.partId)?.electrical.boardRules);
    if (!boardEntry) {
      toast('Add a controller board (Uno, ESP32, Pico) before auto-wiring.');
      return;
    }
    const boardPart = catalog.find((p) => p.id === boardEntry.partId)!;
    const res = autoWireComponent(doc, catalog, selectedComp.id);
    if (res.count === 0) {
      toast('All compatible pins are already wired or no free board pins remain.');
      return;
    }
    pushHistory();
    setDoc(res.doc);
    collabRef.current?.pushDoc(res.doc);
    toast(`Auto-wired ${res.count} pin${res.count === 1 ? '' : 's'} to ${shortPartName(boardPart)}${res.skipped > 0 ? ` (${res.skipped} manual/power left)` : ''}.`);
  };

  // ── Verification / fixes ───────────────────────────────────────────────────
  const applyDiagnosticFix = async (diag: Diagnostic) => {
    if (!doc || !diag.fix?.patch) return;
    setBusy('Applying fix…');
    try {
      const res = await applyFix(doc, diag.fix.patch);
      replaceDocWithHistory(res.doc);
      setSelectedId(null);
      toast('Deterministic fix applied.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const deterministicRepair = async () => {
    if (!doc) return;
    if (isBrokenRover(doc) && roverTemplate) {
      const next = restoreHealthyRover(roverTemplate, doc);
      replaceDocWithHistory(next);
      setProposal(null);
      setAgentError(null);
      setAgentLog(null);
      setMessages([]);
      toast('Deterministic repair applied: 18650 pack reconnected to the L298N feed with common ground.');
      return;
    }
    const diag = (verifyRes?.diagnostics ?? []).find((d) => d.fix?.patch);
    if (diag) await applyDiagnosticFix(diag);
    else toast('No deterministic fix is available for these diagnostics — use Auto-Fix via AI.');
  };

  // ── Compile / flash ────────────────────────────────────────────────────────
  const runCompile = async () => {
    if (!doc) return null;
    setBusy('Compiling…');
    setCompileRes(null);
    try {
      const res = await compile(doc);
      setCompileRes(res);
      if (res.success) toast(`Compiled ${doc.firmware.entry} · ${res.sizeBytes ?? '?'} bytes`);
      else toast('Compile failed — see Problems.');
      return res;
    } catch (e) {
      setError((e as Error).message);
      toast('Compile failed: ' + (e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const downloadCompiledImage = (res: any, baseName?: string) => {
    if (!doc || !res?.success) return;
    const base = baseName ?? doc.firmware.entry.replace(/\.ino$/i, '');
    try {
      if (res.hexBase64) downloadText(base + '.hex', safeDecodeBase64(res.hexBase64), 'text/plain');
      else if (res.uf2Base64) downloadBase64(base + '.uf2', res.uf2Base64, 'application/octet-stream');
      else if (res.binBase64) downloadBase64(base + '.bin', res.binBase64, 'application/octet-stream');
    } catch {
      toast('Failed to decode compiled firmware image.');
    }
  };

  const downloadCompiled = async () => {
    if (!doc) return;
    let res = compileRes;
    if (!res?.success) {
      setBusy('Compiling…');
      try {
        res = await compile(doc);
        setCompileRes(res);
      } catch (e) {
        toast('Compile failed: ' + (e as Error).message);
        setBusy(null);
        return;
      }
      setBusy(null);
    }
    if (!res?.success) {
      toast('Compile failed — fix the errors in Code mode first.');
      return;
    }
    downloadCompiledImage(res);
    toast('Compiled firmware downloaded.');
  };

  const flashFirmware = async () => {
    if (!doc || readOnly) return;
    setFlashStatus('Compiling…');
    try {
      let res = compileRes;
      if (!res?.success || !res.hexBase64) {
        res = await compile(doc);
        setCompileRes(res);
      }
      if (!res.success) {
        setFlashStatus('Compile failed — fix the errors first.');
        return;
      }
      if (!res.hexBase64) {
        setFlashStatus(
          res.uf2Base64
            ? 'Pico firmware compiled — download the .uf2 and drag it onto the RPI-RP2 USB drive (hold BOOTSEL while plugging in).'
            : 'This board uses a binary image — download it and flash with the board toolchain (esptool / UF2).',
        );
        return;
      }
      const hexText = atob(res.hexBase64);
      const result = await flashHexViaWebSerial(hexText, (p) => setFlashStatus(`Flashing page ${p.pagesWritten}/${p.pagesTotal}…`));
      setFlashStatus(`✓ Flashed ${result.pagesWritten} pages (${result.bytesWritten} bytes)${result.signature ? ` · signature ${result.signature}` : ''}`);
    } catch (e) {
      setFlashStatus(`Flash failed: ${(e as Error).message}`);
    }
  };

  const addTelemetryToFirmware = () => {
    if (!doc || readOnly) return;
    updateDoc((d) => {
      d.firmware.files = instrumentFirmware(d.firmware.files, d.firmware.entry);
      return d;
    });
    setFlashStatus('HIL telemetry helper added — Serial switched to 115200 baud. Compile, flash, then connect in the Simulate telemetry panel.');
    toast('HIL telemetry helper added to firmware.');
  };

  const pushHilLine = (dir: 'rx' | 'tx' | 'sys', text: string) => {
    const line = text.trim();
    if (!line) return;
    setHilLines((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.dir === dir && last.text === line) {
        // Collapse repeated lines (e.g. Wi-Fi retry loops) into a counter.
        const merged = { ...last, t: Date.now(), count: (last.count ?? 1) + 1 };
        return [...prev.slice(0, -1), merged];
      }
      const next = [...prev, { t: Date.now(), dir, text: line }];
      return next.length > 400 ? next.slice(-400) : next;
    });
  };

  const hilConnectAction = async () => {
    if (hilConnRef.current) {
      hilConnRef.current.close();
      hilConnRef.current = null;
      setHilConnected(false);
      setHilFrame(null);
      setHilStatus('disconnected');
      return;
    }
    if (!hilSupported()) {
      const msg = 'WebSerial is not available in this browser. Use Chrome/Edge on desktop.';
      setHilStatus(`error: ${msg}`);
      pushHilLine('sys', msg);
      toast(msg);
      return;
    }
    try {
      // Fast reconnect: if the user already granted exactly one USB serial port to this origin,
      // open it directly. Otherwise fall through to the browser's port chooser.
      const granted = await getGrantedHilPorts();
      const usbGranted = granted.filter((p) => {
        try {
          const info = p?.getInfo?.() ?? {};
          return info.usbVendorId !== undefined;
        } catch {
          return false;
        }
      });
      const port = usbGranted.length === 1 ? usbGranted[0] : granted.length === 1 ? granted[0] : undefined;
      const conn = await connectHil(
        (ev, latest) => {
          if (latest) setHilFrame(latest);
          if (ev.type === 'text') pushHilLine('rx', ev.text);
          else if (ev.type === 'frame') pushHilLine('rx', `@B:${JSON.stringify(ev.frame)}`);
        },
        (st) => {
          setHilStatus(st);
          if (st === 'disconnected') {
            setHilConnected(false);
            setHilFrame(null);
            pushHilLine('sys', 'Serial port disconnected.');
          }
        },
        port ? { port } : {},
      );
      hilConnRef.current = conn;
      setHilConnected(true);
      const info = conn.info();
      setHilPortInfo(info);
      const vid = info.vendorId !== undefined ? `0x${info.vendorId.toString(16).padStart(4, '0')}` : '?';
      const pid = info.productId !== undefined ? `0x${info.productId.toString(16).padStart(4, '0')}` : '?';
      pushHilLine('sys', `Connected over WebSerial (VID ${vid} · PID ${pid} · 115200 baud).`);
    } catch (e) {
      const msg = (e as Error).message || String(e);
      setHilStatus(`error: ${msg}`);
      setHilConnected(false);
      setHilFrame(null);
      pushHilLine('sys', `Connect failed: ${msg}`);
      toast('HIL connect failed: ' + msg);
    }
  };

  const hilSendAction = async (text: string) => {
    const conn = hilConnRef.current;
    if (!conn) {
      toast('Connect a board over HIL first.');
      return;
    }
    const line = text.replace(/[\r\n]+$/g, '');
    if (!line) return;
    try {
      await conn.send(line);
      pushHilLine('tx', line);
    } catch (e) {
      const msg = (e as Error).message || String(e);
      pushHilLine('sys', `Send failed: ${msg}`);
      toast('HIL send failed: ' + msg);
    }
  };

  // ── Breadbox Agent SDK (unified cross-mode agent) ─────────────────────────
  const pushAgentEvent = (ev: AgentEvent) => {
    const next = [...agentEventsRef.current, ev];
    agentEventsRef.current = next;
    setAgentEvents(next);
  };

  const pushMessage = (role: 'user' | 'agent', text: string, tone?: ChatMessage['tone']) => {
    msgIdRef.current += 1;
    setMessages((m) => [...m, { id: `m${msgIdRef.current}`, role, text, tone }]);
  };

  const persistAgentSessions = (updater: (prev: AgentSessionRecord[]) => AgentSessionRecord[]) => {
    setAgentSessions((prev) => {
      const base = updater(prev).slice(0, MAX_AGENT_SESSIONS);
      // Keep full shadow/proposal for the newest 5 records; summarize older ones
      // (strip shadow, rawResult, heavy diff text) so localStorage stays bounded.
      let next = base.map((rec, idx) => sanitizeSessionRecordForStorage(rec, idx < 5));
      const sizeOf = (arr: AgentSessionRecord[]) => {
        try {
          return JSON.stringify(arr).length;
        } catch {
          return Number.POSITIVE_INFINITY;
        }
      };
      // Over ~2MB: drop proposal shadows from the oldest records first.
      for (let i = next.length - 1; i >= 0 && sizeOf(next) > MAX_AGENT_SESSIONS_BYTES; i--) {
        if (next[i].proposal || next[i].events.some((e) => e.type === 'proposal')) {
          next = next.map((r, j) => (j === i ? sanitizeSessionRecordForStorage(r, false) : r));
        }
      }
      // Still too big: shrink event history and drop non-active proposals.
      let pass = 0;
      while (sizeOf(next) > MAX_AGENT_SESSIONS_BYTES && pass < 4) {
        pass++;
        next = next.map((r, idx) => ({
          ...r,
          events: idx === 0 ? r.events.slice(-60) : r.events.slice(-20),
          proposal: idx === 0 ? r.proposal : null,
        }));
      }
      const write = (arr: AgentSessionRecord[]) => safeLocalStorageSet('breadbox-agent-sessions', JSON.stringify(arr));
      let saved = write(next);
      // Quota exceeded: progressively drop oldest records / shadows until it fits.
      while (!saved && next.length > 1) {
        next = next.slice(0, Math.max(1, Math.floor(next.length / 2)));
        saved = write(next);
      }
      if (!saved) {
        next = next.map((r) => sanitizeSessionRecordForStorage(r, false));
        saved = write(next);
      }
      if (!saved) {
        safeLocalStorageRemove('breadbox-agent-sessions');
      }
      return next;
    });
  };

  const finishAgentSession = (p: StagedProposal, evs: AgentEvent[]) => {
    const runMeta = agentRunDocMetaRef.current;
    // Fingerprint the doc the run was staged against so a later rev bump (e.g.
    // autosave after undoing an Accept & Apply) doesn't falsely mark it stale.
    let docHash: string | undefined;
    const baseRaw = agentBaseDocRef.current;
    if (baseRaw) {
      try {
        docHash = projectDocContentHash(JSON.parse(baseRaw) as ProjectDoc);
      } catch {
        docHash = undefined;
      }
    }
    const record: AgentSessionRecord = {
      id: p.sessionId,
      title: p.prompt.slice(0, 46),
      prompt: p.prompt,
      createdAt: p.createdAt,
      mode: p.mode,
      events: evs.slice(-120),
      proposal: p,
      provider: p.provider,
      docId: runMeta?.docId ?? p.shadow?.doc?.id,
      docRev: runMeta?.docRev ?? p.shadow?.doc?.meta?.rev ?? 0,
      ...(docHash ? { docHash } : {}),
    };
    persistAgentSessions((prev) => {
      const existing = prev.find((x) => x.id === record.id);
      const merged = existing
        ? { ...record, title: existing.title, prompt: existing.prompt, createdAt: existing.createdAt }
        : record;
      return [merged, ...prev.filter((x) => x.id !== record.id)];
    });
  };

  const rebaseProposalOnto = (baseDoc: ProjectDoc, shadowDoc: ProjectDoc, currentDoc: ProjectDoc): ProjectDoc => {
    const merged = structuredClone(currentDoc);
    const syncMap = <T,>(key: 'components' | 'nets' | 'wires') => {
      const base = (baseDoc as any)[key] as Record<string, T>;
      const shadow = (shadowDoc as any)[key] as Record<string, T>;
      const cur = (merged as any)[key] as Record<string, T>;
      for (const id of Object.keys(shadow)) {
        if (!(id in base)) cur[id] = structuredClone(shadow[id]);
        else if (JSON.stringify(base[id]) !== JSON.stringify(shadow[id])) cur[id] = structuredClone(shadow[id]);
      }
      for (const id of Object.keys(base)) if (!(id in shadow)) delete cur[id];
    };
    syncMap('components');
    syncMap('nets');
    syncMap('wires');
    const bf = baseDoc.firmware.files ?? {};
    const sf = shadowDoc.firmware.files ?? {};
    const cf = (merged.firmware.files ??= {});
    for (const path of Object.keys(sf)) {
      if (!(path in bf)) cf[path] = sf[path];
      else if (bf[path] !== sf[path]) cf[path] = sf[path];
    }
    for (const path of Object.keys(bf)) if (!(path in sf)) delete cf[path];
    // Sync firmware metadata changed by the agent (e.g. library_install).
    const bFw = baseDoc.firmware as any;
    const sFw = shadowDoc.firmware as any;
    const mFw = merged.firmware as any;
    for (const key of ['board', 'entry', 'framework'] as const) {
      if (bFw[key] !== sFw[key]) mFw[key] = sFw[key];
    }
    if (JSON.stringify(bFw.libraries ?? []) !== JSON.stringify(sFw.libraries ?? [])) {
      mFw.libraries = [...(sFw.libraries ?? [])];
    }
    if (JSON.stringify((baseDoc as any).build ?? null) !== JSON.stringify((shadowDoc as any).build ?? null)) {
      (merged as any).build = structuredClone((shadowDoc as any).build);
    }
    return merged;
  };

  const applyProposalSnapshot = (p: StagedProposal): ProjectDoc | null => {
    const cur = docRef.current;
    if (!cur) return null;
    agentUndoDocRef.current = JSON.stringify(cur);
    let nextDoc = structuredClone(p.shadow.doc);
    // Multiplayer lock safety: if a teammate edited the project while the proposal was staged,
    // rebase only the agent's changed fields onto the latest live document.
    const baseRaw = agentBaseDocRef.current;
    if (baseRaw && JSON.stringify(cur) !== baseRaw && collabStatus === 'online') {
      try {
        const baseDoc = JSON.parse(baseRaw) as ProjectDoc;
        nextDoc = rebaseProposalOnto(baseDoc, p.shadow.doc, cur);
        toast('Teammate edits detected — AI proposal rebased onto the latest project.');
      } catch {
        /* fall back to proposal snapshot */
      }
    }
    agentBaseDocRef.current = null;
    // P0-8: merge staged simConfig (arena / initial SoC) into the live doc.
    // Done after any rebase so both direct-apply and rebased paths persist it.
    const simCfg = (p.shadow?.simConfig ?? null) as { arena?: unknown; initialSoc?: unknown; environment?: unknown } | null;
    const simArena = simCfg?.arena;
    const hasRawArena = !!simArena && typeof simArena === 'object' && Object.keys(simArena as Record<string, unknown>).length > 0;
    const cleanArena = hasRawArena ? sanitizeAgentArena(simArena) : null;
    const hasSimArena = !!cleanArena;
    const hasInitialSoc = typeof simCfg?.initialSoc === 'number' && Number.isFinite(simCfg.initialSoc);
    const cleanEnvironment: Record<string, number> = {};
    if (simCfg?.environment && typeof simCfg.environment === 'object') {
      for (const [k, v] of Object.entries(simCfg.environment as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) cleanEnvironment[k] = Math.max(0, Math.min(1, v));
      }
    }
    const hasEnvironment = Object.keys(cleanEnvironment).length > 0;
    // An explicit empty environment map means set_sim_environment(reset:true) cleared overrides.
    const simEnvironmentProvided = !!simCfg && typeof simCfg.environment === 'object' && simCfg.environment !== null;
    if (hasSimArena || hasInitialSoc || hasEnvironment || simEnvironmentProvided) {
      const build = ((nextDoc as any).build ??= {});
      if (cleanArena) build.arena = structuredClone(cleanArena);
      if (hasInitialSoc) build.initialSoc = Math.max(0, Math.min(1, Number(simCfg!.initialSoc)));
      if (simEnvironmentProvided) build.environment = cleanEnvironment;
    }
    const hasCadPlan = Array.isArray((nextDoc as any).build?.cad);
    const cadPlan = ((nextDoc as any).build?.cad ?? []) as Array<{ kind: string; options?: Record<string, unknown> }>;
    if (hasCadPlan) {
      const nextKeys = new Set(cadPlan.map((item) => cadItemKey({ kind: item.kind, options: item.options as Record<string, any> })));
      setCadItems((prev) => {
        const next = prev.filter((i) => nextKeys.has(cadItemKey(i)));
        for (const item of cadPlan) {
          const itemKey = cadItemKey({ kind: item.kind, options: item.options as Record<string, any> });
          const idx = next.findIndex((i) => cadItemKey(i) === itemKey);
          if (idx >= 0) next[idx] = { ...next[idx], options: { ...(next[idx].options ?? {}), ...(item.options ?? {}) } as Record<string, any> };
          else next.push({ id: itemKey, kind: item.kind as CadKind, status: 'idle', options: (item.options ?? {}) as Record<string, any> });
        }
        return next;
      });
      if (cadPlan.length > 0) {
        // Immediately build STL previews for agent-generated CAD so custom 3D models show in DESIGN.
        setTimeout(() => {
          for (const item of cadPlan) {
            const key = cadItemKey({ kind: item.kind, options: item.options as Record<string, any> });
            const opts = { ...defaultCadOptions(item.kind), ...(item.options ?? {}) };
            void runCadItem(nextDoc, item.kind, opts, key);
          }
        }, 60);
      }
    }
    replaceDocWithHistory(nextDoc);
    // Refresh the live sim engine if it already has a loaded twin (status 'idle'
    // means no worker yet — the doc.build sync effect applies it once ready).
    if ((hasSimArena || hasInitialSoc || hasEnvironment) && simEngine.state.status !== 'idle') {
      if (cleanArena) {
        try {
          simEngine.setArena(cleanArena as any, { keepState: true });
        } catch {
          /* ignore */
        }
      }
      if (hasInitialSoc) {
        try {
          simEngine.setInitialSoc(Number(simCfg!.initialSoc));
        } catch {
          /* ignore */
        }
      }
      if (hasEnvironment) {
        try {
          simEngine.applySensorValues(cleanEnvironment);
        } catch {
          /* ignore */
        }
      }
      const nb = (nextDoc as any).build ?? {};
      appliedSimBuildRef.current = `${nextDoc.id}:${nb.arena ? JSON.stringify(nb.arena) : ''}:${typeof nb.initialSoc === 'number' ? nb.initialSoc : ''}:${nb.environment ? JSON.stringify(nb.environment) : ''}`;
    }
    return nextDoc;
  };

  const docContentHash = (d: ProjectDoc): string => {
    let hash = docHashCacheRef.current.get(d);
    if (!hash) {
      hash = projectDocContentHash(d);
      docHashCacheRef.current.set(d, hash);
    }
    return hash;
  };

  const proposalIsStale = (p: StagedProposal | null, cur: ProjectDoc | null): boolean => {
    if (!p || !cur) return false;
    const rec = agentSessions.find((s) => s.id === p.sessionId);
    if (!rec || !rec.docId) return false;
    if (rec.docId !== cur.id) return true;
    if (typeof rec.docRev !== 'number') return false;
    if (rec.docRev === cur.meta.rev) return false;
    // A rev bump (e.g. autosave after undo/redo) is not a real edit when the
    // document content still matches what the run was staged against.
    if (rec.docHash && docContentHash(cur) === rec.docHash) return false;
    return true;
  };

  const buildRlManifestFor = (docArg?: ProjectDoc | null): DigitalTwinManifest => {
    const cur = docArg ?? docRef.current;
    if (!cur) throw new Error('No project is open.');
    const parts = catalogRef.current;
    const byId = new Map(parts.map((p) => [p.id, p]));
    const lookup = { version: '0.1.0', get: (id: string) => byId.get(id) as any, all: () => parts as any[] };
    const build = (cur as any).build ?? {};
    const arena = build.arena && typeof build.arena === 'object' && Object.keys(build.arena).length > 0 ? build.arena : undefined;
    const initialSoc = typeof build.initialSoc === 'number' ? build.initialSoc : undefined;
    try {
      return compileDigitalTwin(cur, lookup as any, {
        ...(arena ? { arena } : {}),
        ...(initialSoc !== undefined ? { initialSoc } : {}),
      });
    } catch {
      // Stored arena may be partial (e.g. from an agent tool) — fall back to default arena.
      return compileDigitalTwin(cur, lookup as any);
    }
  };

  const executeClientActionsNow = async (
    actions: NonNullable<StagedProposal['clientActions']>,
    docOverride?: ProjectDoc | null,
  ) => {
    for (const action of actions) {
      try {
        if (action.type === 'submit_rl_job') {
          const params = (action.params ?? {}) as { taskPreset?: string; totalTimesteps?: number; name?: string; prompt?: string };
          const preset = params.taskPreset ?? 'obstacle_avoidance';
          const totalTimesteps = Number(params.totalTimesteps) > 0 ? Math.round(Number(params.totalTimesteps)) : 2048;
          const name = params.name?.trim() || 'Agent RL run';
          const manifest = buildRlManifestFor(docOverride ?? null);
          if (!manifest.capabilities.rl) {
            throw new Error(manifest.capabilities.rlReason ?? 'RL tasks require a mobile robot with driven wheels.');
          }
          const jobId = await rl.submit({
            manifest,
            task: { preset, ...(params.prompt ? { prompt: params.prompt } : {}) },
            hyperparams: {
              total_timesteps: totalTimesteps,
              n_envs: 8,
              seed: 1,
              domain_randomization: true,
              checkpoint_every: Math.max(256, Math.round(totalTimesteps / 4)),
              eval_every: Math.max(256, Math.round(totalTimesteps / 6)),
            },
            name,
            ...(params.prompt ? { prompt: params.prompt } : {}),
          });
          toast(`RL training launched on the backend VM (${jobId.slice(0, 8)}…) — ${name}`);
        } else if (action.type === 'stop_rl_job') {
          const jobId = action.jobId ?? rl.activeJobId;
          if (!jobId) throw new Error('No RL job id to stop.');
          await stopRlJob(jobId);
          if (jobId === rl.activeJobId) rl.selectJob(jobId);
          void rl.refreshJobs();
          toast(`Stop requested for RL job ${jobId.slice(0, 8)}…`);
        } else if (action.type === 'load_onnx_policy') {
          const jobId = action.jobId ?? rl.activeJobId;
          if (!jobId) throw new Error('No RL job id to load a policy from.');
          if (jobId !== rl.activeJobId) rl.selectJob(jobId);
          const { onnx, spec } = await loadRlPolicyBundle(jobId);
          simEngine.loadPolicy(onnx, spec);
          simEngine.reset();
          toast(`Trained policy from job ${jobId.slice(0, 8)}… loaded into the simulation sandbox.`);
        } else if (action.type === 'control_simulation') {
          const command = (action.params ?? {}) as AgentSimulationCommand;
          simEngine.applyAgentControl(command);
          const summary = command.action === 'step'
            ? `stepped ${command.steps ?? 4} frame${(command.steps ?? 4) === 1 ? '' : 's'}`
            : command.action ?? 'live controls updated';
          toast(`Simulation ${summary}.`);
        } else if (action.type === 'set_sim_environment') {
          const params = (action.params ?? {}) as {
            values?: Record<string, number>;
            reset?: boolean;
            arenaEnvironment?: Record<string, any>;
            spawnPose?: { x: number; y: number; yaw: number; z?: number; pitch?: number; roll?: number };
          };
          const values: Record<string, number> = { ...(params.values && typeof params.values === 'object' ? params.values : {}) };
          if (params.reset) {
            // Reset clears every manual sensor override so sensors return to Auto world coupling.
            for (const s of simState.manifest?.sensors ?? []) {
              simEngine.clearSensorOverride(s.id);
              if (s.componentId) simEngine.clearSensorOverride(s.componentId);
            }
          }
          // Apply global physical effects first; explicit per-sensor values then win over the
          // conflicting-override clearing that setEnvironment performs for light/rain/temp/water.
          if (params.arenaEnvironment && typeof params.arenaEnvironment === 'object') {
            simEngine.setEnvironment(params.arenaEnvironment);
          }
          simEngine.applySensorValues(values);
          if (params.spawnPose && typeof params.spawnPose === 'object') {
            simEngine.setSpawnPose(params.spawnPose, true);
          }
          const count = Object.keys(values).length;
          const fx: string[] = [];
          if (count > 0) fx.push(`${count} sensor${count === 1 ? '' : 's'}`);
          if (params.arenaEnvironment) fx.push('3D physics FX');
          if (params.spawnPose) fx.push('3D spawn pose');
          toast(fx.length > 0 ? `Simulated environment applied (${fx.join(', ')}).` : 'Simulated environment cleared.');
        } else if (action.type === 'capture_screenshot') {
          const params = (action.params ?? {}) as { view?: 'design' | 'simulate' | 'auto'; note?: string };
          // Guard against auto-capture feedback loops (agent requesting another screenshot forever).
          const now = Date.now();
          const guard = autoScreenshotCyclesRef.current;
          if (now - guard.firstAt > 120_000) autoScreenshotCyclesRef.current = { count: 0, firstAt: 0 };
          if (autoScreenshotCyclesRef.current.count >= 2) {
            toast('Auto screenshot limit reached (2 visual-check cycles). Use the camera button in the agent panel to capture again.');
            continue;
          }
          if (autoScreenshotCyclesRef.current.count === 0) autoScreenshotCyclesRef.current.firstAt = now;
          autoScreenshotCyclesRef.current.count += 1;
          const requestedView = params.view ?? 'auto';
          const dataUrl = await captureAgentScreenshot(requestedView);
          if (!dataUrl) {
            toast(`Could not capture the ${requestedView === 'auto' ? 'current 3D' : requestedView} view — open that view and try again.`);
            continue;
          }
          const cur = docOverride ?? docRef.current;
          if (!cur) {
            toast('No project is open — screenshot visual check skipped.');
            continue;
          }
          const label = requestedView === 'simulate' ? 'SIMULATE (3D physics sandbox)' : requestedView === 'design' ? 'DESIGN (3D workbench)' : 'current 3D';
          const attachment: AgentAttachment = {
            kind: 'image',
            name: `${requestedView === 'simulate' ? 'simulate' : requestedView === 'design' ? 'design' : 'view'}-screenshot.jpg`,
            mime: 'image/jpeg',
            dataUrl,
            size: dataUrlByteSize(dataUrl),
          };
          const noteSuffix = params.note?.trim() ? ` Focus: ${params.note.trim()}` : '';
          toast('Screenshot captured — running a visual check…');
          void runAgentWith(
            cur,
            `Visual check requested. Screenshot of the ${label} view is attached — inspect the robot/design for visual problems (misplaced/overlapping parts, missing components, wrong wiring, UI faults) and fix them, then verify.${noteSuffix}`,
            { attachments: [attachment], mode: dial },
          );
        } else {
          toast(`Unsupported agent client action: ${action.type}`);
        }
      } catch (e) {
        toast(`Client action "${action.type}" failed: ${(e as Error).message}`);
      }
    }
  };

  const runClientActionsWithAuth = (
    actions: NonNullable<StagedProposal['clientActions']>,
    docOverride?: ProjectDoc | null,
  ) => {
    if (!actions || actions.length === 0) return;
    // Only backend-VM RL actions require a verified email. Local sandbox actions
    // (environment overrides, screenshots) must run immediately for guests too.
    const rlActionTypes = new Set(['submit_rl_job', 'stop_rl_job', 'load_onnx_policy']);
    const localActions = actions.filter((a) => !rlActionTypes.has(a.type));
    const rlActions = actions.filter((a) => rlActionTypes.has(a.type));
    if (localActions.length > 0) void executeClientActionsNow(localActions, docOverride);
    if (rlActions.length === 0) return;
    if (userRef.current?.verifiedEmail) {
      void executeClientActionsNow(rlActions, docOverride);
      return;
    }
    toast('Sign in with Google to run RL actions on the backend VM.');
    requireVerified('Sign in with Google to run uninterrupted RL training on the backend VM', () => {
      void executeClientActionsNow(rlActions, docOverride);
    });
  };

  const buildSimTelemetrySnapshot = () => {
    const frame = simEngine.latestFrame;
    if (!frame) return null;
    const serialTail = simEngine.serial
      .slice(-10)
      .map((s) => s.text)
      .join('\n')
      .slice(-800);
    const motors: Record<string, { duty: number; currentA: number; stalled: boolean; omega: number }> = {};
    for (const [id, m] of Object.entries(frame.electrical?.motors ?? {})) {
      motors[id] = { duty: round3(m.duty), currentA: round3(m.currentA), stalled: !!m.stalled, omega: round3(m.omega) };
    }
    const rails: Record<string, { voltageV: number; currentA: number; brownout: boolean }> = {};
    for (const [id, r] of Object.entries(frame.electrical?.rails ?? {})) {
      rails[id] = { voltageV: round3(r.voltageV), currentA: round3(r.currentA), brownout: !!r.brownout };
    }
    const sensors: Record<string, { value: number; unit?: string }> = {};
    for (const [id, s] of Object.entries(frame.sensors ?? {}).slice(0, 12)) {
      sensors[id] = { value: round3(s.value), ...(s.unit ? { unit: s.unit } : {}) };
    }
    const pins = frame.mcu?.pins
      ? Object.fromEntries(Object.entries(frame.mcu.pins).slice(0, 24).map(([k, v]) => [k, round3(v)]))
      : null;
    return {
      timeMs: Math.round(frame.simTime * 1000),
      running: frame.status === 'running',
      status: frame.status,
      paused: simEngine.state.paused,
      controllerMode: frame.controller?.mode,
      inputs: { pins, firmwareRunning: !!frame.controller?.firmwareRunning, policyLoaded: !!frame.controller?.policyLoaded },
      power: {
        batteryV: round3(frame.electrical?.batteryV),
        batteryA: round3(frame.electrical?.batteryA),
        soc: round3(frame.electrical?.soc),
        totalCurrentA: round3(frame.electrical?.totalCurrentA),
        brownout: !!frame.electrical?.brownout,
        brownoutCount: frame.electrical?.brownoutCount ?? 0,
        rails,
      },
      motors,
      leds: frame.mcu?.leds ?? null,
      sensors,
      serialTail,
      faults: {
        brownoutNets: frame.faults?.brownoutNets ?? [],
        collision: !!frame.faults?.collision,
        stalledMotors: frame.faults?.stalledMotors ?? [],
      },
    };
  };

  const buildAgentSnapshot = (docArg: ProjectDoc): AgentProjectSnapshot => {
    const build = (docArg as any).build ?? {};
    const rawArena = build.arena && typeof build.arena === 'object' && Object.keys(build.arena).length > 0 ? build.arena : undefined;
    const arena = rawArena ? sanitizeAgentArena(rawArena) ?? rawArena : undefined;
    const simConfig: Record<string, unknown> = {
      arena: arena ?? {},
      telemetry: buildSimTelemetrySnapshot(),
      controls: {
        paused: simEngine.state.paused,
        timeScale: simEngine.state.timeScale,
        initialSoc: simEngine.state.initialSoc,
        randomization: simEngine.state.randomization,
        lowPower: simEngine.state.lowPower,
        controllerMode: simEngine.state.controllerMode,
        manualControl: simEngine.getManualControl(),
        injectedFaults: structuredClone(simEngine.state.injectedFaults),
        goal: { ...simEngine.goal },
      },
    };
    if (typeof build.initialSoc === 'number') simConfig.initialSoc = build.initialSoc;
    if (build.environment && typeof build.environment === 'object') simConfig.environment = build.environment;
    simConfig.usb = { connected: hilConnected, status: hilStatus, port: hilPortInfo };
    const rlJobs = rl.jobs.slice(0, 8).map((j) => ({
      id: j.id,
      name: j.name,
      status: j.status,
      task: j.task,
      preset: j.preset,
      step: j.step,
      total_steps: j.total_steps,
      progress: Math.round((j.progress ?? 0) * 100) / 100,
      latest_reward: j.latest_reward ?? null,
      success_rate: j.success_rate ?? null,
    }));
    const cadSolids = cadItemsRef.current.slice(0, 12).map((it) => {
      const name =
        typeof it.options?.name === 'string'
          ? it.options.name
          : typeof (it.options?.custom as any)?.name === 'string'
            ? (it.options!.custom as any).name
            : undefined;
      const metaOpts: Record<string, unknown> = {
        ...(name ? { name } : {}),
        ...(it.options?.multiPart !== undefined ? { multiPart: it.options.multiPart } : {}),
        ...(it.options?.waiveThinWall !== undefined ? { waiveThinWall: it.options.waiveThinWall } : {}),
      };
      return {
        kind: it.kind,
        ...(name ? { name } : {}),
        ...(Object.keys(metaOpts).length > 0 ? { options: metaOpts } : {}),
        status: it.status,
        error: it.error ?? null,
        printability: it.res?.printability ?? null,
        dfm: it.res?.dfm
          ? {
              bboxMm: it.res.dfm.bboxMm,
              watertight: it.res.dfm.watertight,
              volumeMm3: it.res.dfm.volumeMm3,
              bodies: it.res.dfm.bodies,
              minWallMm: it.res.dfm.minWallMm,
              ...(typeof (it.res.dfm as any).overhangAreaPct === 'number' ? { overhangAreaPct: (it.res.dfm as any).overhangAreaPct } : {}),
              ...(typeof (it.res.dfm as any).flatBase === 'boolean' ? { flatBase: (it.res.dfm as any).flatBase } : {}),
              ...(typeof (it.res.dfm as any).multiPart === 'boolean' ? { multiPart: (it.res.dfm as any).multiPart } : {}),
            }
          : null,
      };
    });
    return { doc: docArg, simConfig, rlJobs, cadSolids };
  };

  const undoAgentRun = () => {
    const cur = docRef.current;
    if (!cur) return;
    const prevRaw = agentUndoDocRef.current;
    if (!prevRaw) {
      undo();
      return;
    }
    let prevDoc: ProjectDoc;
    try {
      prevDoc = JSON.parse(prevRaw) as ProjectDoc;
    } catch {
      undo();
      return;
    }
    // Snapshot the applied state so topbar Undo re-applies it and Redo restores it.
    const appliedRaw = serializeCurrentSnapshot(cur);
    historyRef.current.push(appliedRaw);
    if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
    futureRef.current = [appliedRaw];
    agentUndoDocRef.current = null;
    const restored = withPreservedDocMeta(prevDoc, cur);
    docRef.current = restored;
    lastSavedRef.current = JSON.stringify(restored);
    setDoc(restored);
    collabRef.current?.pushDoc(restored);
    proposalRef.current = null;
    setProposal(null);
    agentErrorRef.current = null;
    setAgentError(null);
    setLiveShadow(null);
    // Keep selection when the reverted document still contains it.
    setSelectedId((prev) => (prev && restored.components[prev] ? prev : null));
    setExtraSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => !!restored.components[id]));
      return next.size === prev.size ? prev : next;
    });
    setPendingPin(null);
    setHistTick((t) => t + 1);
    toast('Auto-Pilot run undone.');
  };

  const addAgentAttachments = (next: AgentAttachment[]) => {
    if (!next.length) return;
    setAgentAttachments((prev) => {
      const room = Math.max(0, MAX_ATTACHMENTS - prev.length);
      if (room <= 0) {
        toast(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
        return prev;
      }
      if (next.length > room) toast(`Only ${room} more attachment${room === 1 ? '' : 's'} allowed (max ${MAX_ATTACHMENTS}).`);
      return [...prev, ...next.slice(0, room)];
    });
  };

  const removeAgentAttachment = (index: number) => {
    setAgentAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const runAgentWith = async (
    docArg: ProjectDoc,
    promptArg: string,
    opts?: { mode?: AgentMode; attachments?: AgentAttachment[]; modelTier?: 'fast' | 'reasoning'; skills?: string[] },
  ) => {
    if (readOnly) return;
    if (agentAbortRef.current) agentAbortRef.current.abort();
    const controller = new AbortController();
    agentAbortRef.current = controller;
    // P1-12 multi-turn continuity: reuse the active session id + conversation
    // history on follow-ups; "New Task" / "Clear Context" resets both.
    // Sessions are owner-bound server-side, so after sign-in / user change we
    // keep the conversation history but mint a fresh session id.
    const continuing = !!agentSessionIdRef.current;
    const currentOwnerId = userRef.current?.id ?? null;
    const sameOwner = agentSessionOwnerRef.current === currentOwnerId;
    const sid = continuing && sameOwner ? agentSessionIdRef.current! : `sess_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4)}`;
    agentSessionOwnerRef.current = currentOwnerId;
    const history = continuing ? buildAgentHistory(agentEventsRef.current) : [];
    const runAttachments = opts?.attachments ?? agentAttachments;
    const attachmentEvent = runAttachments.length > 0 ? { attachments: runAttachments } : {};
    if (opts?.attachments === undefined) setAgentAttachments([]);
    agentBaseDocRef.current = JSON.stringify(docArg);
    agentRunDocMetaRef.current = { docId: docArg.id, docRev: docArg.meta?.rev ?? 0 };
    const userEvent: AgentEvent = { type: 'user', content: promptArg, ...attachmentEvent };
    const initialEvents: AgentEvent[] = continuing ? [...agentEventsRef.current, userEvent] : [userEvent];
    agentEventsRef.current = initialEvents;
    setAgentEvents(initialEvents);
    setAgentPlan([]);
    setAgentSkills([]);
    setAgentSessionId(sid);
    agentSessionIdRef.current = sid;
    setAgentBusy(true);
    setBusy('AI agent is working…');
    setAgentError(null);
    setAgentLog(null);
    setProposal(null);
    setLiveShadow(null);
    setRightOpen(true);
    setRightTab('agent');
    if (isMobile) setMobileTab('agent');

    const runMode = opts?.mode ?? dial;
    // A newer run (or New Task) may supersede this one (e.g. a capture_screenshot client action
    // auto-starts a follow-up run). Only the current controller may mutate shared UI state.
    const isCurrentRun = () => agentAbortRef.current === controller;
    const handleEvent = (ev: AgentEvent) => {
      if (!isCurrentRun()) return;
      if (ev.type === 'shadow') {
        // Live sync: stream the agent's in-progress shadow workspace to the views
        // (Design / Wire / Code / Simulate) without adding noise to the event feed.
        setLiveShadow(ev.snapshot);
        return;
      }
      if (ev.type === 'screenshot_request') {
        // Live mid-run screenshot RPC: switch to requested view if needed, wait briefly
        // for Three.js/SVG to render, capture the requested angle, and POST pixels back
        // so the agent visually inspects its own work in the SAME run.
        const reqEv = ev as {
          type: 'screenshot_request';
          requestId: string;
          view: 'design' | 'simulate' | 'wire' | 'auto';
          angle?: 'current' | 'iso' | 'top' | 'front' | 'side';
          note?: string;
        };
        const activeSid = agentSessionIdRef.current ?? sid;
        void (async () => {
          try {
            const targetView = reqEv.view === 'auto' ? (modeRef.current === 'simulate' ? 'simulate' : modeRef.current === 'wire' ? 'wire' : 'design') : reqEv.view;
            const prevMode = modeRef.current;
            const switched = targetView !== prevMode;
            if (switched) {
              setMode(targetView);
              await new Promise((r) => setTimeout(r, targetView === 'simulate' ? 950 : 350));
            }
            if (targetView === 'design') {
              // Give the liveCadPreviews debounce + in-flight /cad/generate requests time to settle.
              if (!switched) await new Promise((r) => setTimeout(r, 150));
              const deadline = Date.now() + 2000;
              while (liveCadPendingRef.current && Date.now() < deadline) {
                const pending = liveCadPendingRef.current;
                await Promise.race([pending, new Promise<void>((r) => setTimeout(r, Math.max(50, deadline - Date.now())))]);
              }
              await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
            }
            const dataUrl = await captureAgentScreenshot(targetView, reqEv.angle ?? 'iso');
            if (dataUrl) {
              await sendAgentScreenshotResponse({ sessionId: activeSid, requestId: reqEv.requestId, dataUrl, view: targetView });
            } else {
              await sendAgentScreenshotResponse({
                sessionId: activeSid,
                requestId: reqEv.requestId,
                error: `Could not capture ${targetView} view canvas.`,
              });
            }
          } catch (err) {
            await sendAgentScreenshotResponse({
              sessionId: activeSid,
              requestId: reqEv.requestId,
              error: (err as Error)?.message ?? 'Screenshot capture failed.',
            });
          }
        })();
        return;
      }
      const next = [...agentEventsRef.current, ev];
      agentEventsRef.current = next;
      setAgentEvents(next);
      if (ev.type === 'session') {
        setAgentSessionId(ev.sessionId);
        agentSessionIdRef.current = ev.sessionId;
      } else if (ev.type === 'plan') {
        setAgentPlan(ev.plan);
      } else if (ev.type === 'skill') {
        setAgentSkills(ev.skills);
      } else if (ev.type === 'error') {
        setAgentError(ev.message);
      } else if (ev.type === 'proposal') {
        const p = ev.proposal;
        // The finalized proposal (or the auto-applied doc) takes over from the live shadow.
        setLiveShadow(null);
        setProposal(p);
        setAgentPlan(p.plan);
        setAgentSkills(p.skills);
        if (p.error) setAgentError(p.error);
        setAgentLog(
          `${p.turns} turns · ${p.toolCalls.length} tool calls · ${p.usage.totalTokens.toLocaleString()} tokens · $${p.usage.costUsd.toFixed(4)} · ${String(p.model).split('/').pop()}`,
        );
        if (p.autoApplied) {
          const appliedDoc = applyProposalSnapshot(p);
          toast(`Auto-Pilot applied: ${p.diff.shortSummary}`);
          if (p.clientActions && p.clientActions.length > 0) runClientActionsWithAuth(p.clientActions, appliedDoc);
        }
        finishAgentSession(p, next);
      }
    };

    try {
      const runModelTier = opts?.modelTier ?? (agentModelTier === 'auto' ? undefined : agentModelTier);
      const requestBody = {
        prompt: promptArg,
        snapshot: buildAgentSnapshot(docArg),
        mode: runMode,
        activeTab: modeRef.current.toUpperCase(),
        selection: selectedId ?? null,
        provider: agentProvider === 'auto' ? undefined : agentProvider,
        sessionId: sid,
        ...(history.length > 0 ? { history } : {}),
        ...(runAttachments.length > 0 ? { attachments: runAttachments } : {}),
        ...(runModelTier ? { modelTier: runModelTier } : {}),
        ...(agentGoal ? { goal: agentGoal } : {}),
        ...(opts?.skills?.length ? { skills: opts.skills } : {}),
        user: userRef.current
          ? { id: userRef.current.id, email: userRef.current.email ?? null, verifiedEmail: !!userRef.current.verifiedEmail }
          : null,
      };
      await streamAgentRun(
        requestBody,
        {
          signal: controller.signal,
          onSession: (id) => {
            setAgentSessionId(id);
            agentSessionIdRef.current = id;
          },
          onReconnecting: ({ attempt, maxAttempts }) => {
            if (!isCurrentRun()) return;
            setBusy(
              attempt === 1
                ? 'Connection dropped — reconnecting to agent…'
                : `Reconnecting to agent (${attempt}/${maxAttempts})…`,
            );
          },
          onReconnected: () => {
            if (!isCurrentRun()) return;
            setBusy('AI agent is working…');
          },
          onEvent: handleEvent,
        },
      );
    } catch (e) {
      const err = e as Error;
      if (!isCurrentRun()) {
        /* superseded by a newer run or New Task — do not touch its state */
      } else if (err.name === 'AbortError' || controller.signal.aborted) {
        pushAgentEvent({ type: 'guard', kind: 'steer', message: 'Run stopped by user.' });
      } else {
        setAgentError(err.message);
        pushAgentEvent({ type: 'error', message: err.message });
      }
    } finally {
      if (isCurrentRun()) {
        agentAbortRef.current = null;
        // Any remaining live shadow is either superseded by the proposal preview or
        // discarded (aborted / errored runs revert the views to the canonical doc).
        setLiveShadow(null);
        setAgentBusy(false);
        setBusy(null);
      }
    }
  };

  const stopAgentRun = () => {
    const sid = agentSessionIdRef.current;
    agentAbortRef.current?.abort();
    if (sid) void stopAgent(sid).catch(() => {});
    setLiveShadow(null);
    setAgentBusy(false);
    setBusy(null);
  };

  const steerAgentRun = async (text: string) => {
    const p = text.trim();
    if (!p) return;
    setAgentPrompt('');
    const sid = agentSessionIdRef.current;
    if (!sid || !agentBusy) {
      if (doc) void runAgentWith(doc, p);
      return;
    }
    const res = await steerAgent(sid, p);
    if (res.ok) pushAgentEvent({ type: 'user', content: `Steer: ${p}` });
    else toast(res.error ?? 'Steer failed.');
  };

  const newAgentTask = () => {
    if (agentAbortRef.current) agentAbortRef.current.abort();
    agentAbortRef.current = null;
    agentEventsRef.current = [];
    setAgentEvents([]);
    setAgentPlan([]);
    setAgentSkills([]);
    setProposal(null);
    setLiveShadow(null);
    setAgentError(null);
    setAgentLog(null);
    setAgentSessionId(null);
    agentSessionIdRef.current = null;
    agentSessionOwnerRef.current = null;
    agentUndoDocRef.current = null;
    agentBaseDocRef.current = null;
    agentRunDocMetaRef.current = null;
    autoScreenshotCyclesRef.current = { count: 0, firstAt: 0 };
    setAgentBusy(false);
    setBusy(null);
    setAgentPrompt('');
    setAgentAttachments([]);
  };

  const resumeAgentSession = (id: string) => {
    const rec = agentSessions.find((s) => s.id === id);
    if (!rec) return;
    if (agentAbortRef.current) agentAbortRef.current.abort();
    agentAbortRef.current = null;
    agentEventsRef.current = rec.events;
    setAgentEvents(rec.events);
    setProposal(rec.proposal ?? null);
    setLiveShadow(null);
    const curDoc = docRef.current;
    if (rec.proposal && rec.docId && curDoc && (rec.docId !== curDoc.id || (typeof rec.docRev === 'number' && rec.docRev !== curDoc.meta.rev))) {
      toast('Warning: this session was staged on a different project revision — Accept is disabled until you re-run the task.');
    }
    const lastPlan = [...rec.events].reverse().find((e) => e.type === 'plan') as Extract<AgentEvent, { type: 'plan' }> | undefined;
    const lastSkill = [...rec.events].reverse().find((e) => e.type === 'skill') as Extract<AgentEvent, { type: 'skill' }> | undefined;
    setAgentPlan(rec.proposal?.plan ?? lastPlan?.plan ?? []);
    setAgentSkills(rec.proposal?.skills ?? lastSkill?.skills ?? []);
    setAgentSessionId(rec.id);
    agentSessionIdRef.current = rec.id;
    agentSessionOwnerRef.current = userRef.current?.id ?? null;
    setAgentError(null);
    setAgentLog(
      rec.proposal
        ? `${rec.proposal.turns} turns · ${rec.proposal.toolCalls.length} tool calls · ${rec.proposal.usage.totalTokens.toLocaleString()} tokens · $${rec.proposal.usage.costUsd.toFixed(4)} · ${String(rec.proposal.model).split('/').pop()}`
        : null,
    );
    setAgentBusy(false);
    setRightOpen(true);
    setRightTab('agent');
    if (isMobile) setMobileTab('agent');
  };

  const setPersistentGoal = (goal: string | null) => {
    const next = (goal ?? '').trim().slice(0, 500);
    setAgentGoal(next);
    if (next) safeLocalStorageSet('breadbox-agent-goal', next);
    else safeLocalStorageRemove('breadbox-agent-goal');
  };

  const clearAgentContext = () => {
    newAgentTask();
    setPersistentGoal(null);
    toast('Chat/context and persistent goal cleared.');
  };

  const handleSlashEffect = async (effect: SlashEffect, rawCommand: string) => {
    if (!doc) return;
    const showInline = (text: string, tone?: 'normal' | 'error' | 'ok') => {
      pushAgentEvent({ type: 'user', content: rawCommand });
      pushAgentEvent({ type: 'assistant', content: text });
      if (tone === 'error') setAgentError(text);
      else setAgentError(null);
    };
    switch (effect.kind) {
      case 'inline':
        showInline(effect.text, effect.tone);
        return;
      case 'usage': {
        const report = formatUsageReport(
          { sessionId: agentSessionId, proposal, events: agentEventsRef.current },
          agentSessions,
        );
        showInline(report);
        return;
      }
      case 'goal':
        setPersistentGoal(effect.action === 'clear' ? null : effect.goal ?? null);
        showInline(effect.text);
        return;
      case 'run':
        if (effect.mode) setDial(effect.mode);
        void runAgentWith(doc, effect.runPrompt, effect.mode ? { mode: effect.mode } : undefined);
        return;
      case 'skills': {
        try {
          const lib = await getSkillsLibrary();
          const all = lib.skills?.length ? lib.skills : [...lib.bundled, ...lib.installed];
          showInline(formatSkillsList(all));
        } catch (e) {
          showInline(`Could not load skills library: ${(e as Error).message}`, 'error');
        }
        return;
      }
      case 'skill': {
        try {
          const lib = await getSkillsLibrary();
          const all = lib.skills?.length ? lib.skills : [...lib.bundled, ...lib.installed];
          const found = all.find((s) => s.id === effect.skillId);
          if (!found) {
            showInline(`Unknown skill "${effect.skillId}". Available skills: ${all.map((s) => s.id).join(', ') || '(none)'}`, 'error');
            return;
          }
          if (effect.task) void runAgentWith(doc, buildSkillPrompt(found.id, effect.task), { skills: [found.id] });
          else showInline(formatSkillDetail(found));
        } catch (e) {
          showInline(`Could not load skills library: ${(e as Error).message}`, 'error');
        }
        return;
      }
      case 'compact': {
        if (agentBusy) {
          showInline('Cannot compact while the agent is running — stop or wait for the run to finish.', 'error');
          return;
        }
        const summary = summarizeConversation(agentEventsRef.current);
        const next: AgentEvent[] = [{ type: 'compacted', summary }, { type: 'assistant', content: summary }];
        agentEventsRef.current = next;
        setAgentEvents(next);
        setAgentPlan([]);
        setAgentError(null);
        toast('Conversation compacted — continuing with trimmed context.');
        return;
      }
      case 'clear':
        clearAgentContext();
        return;
      case 'new':
        newAgentTask();
        toast(agentGoal ? 'Started a new task — persistent goal kept.' : 'Started a new task.');
        return;
      case 'model':
        setAgentModelTier(effect.tier);
        showInline(effect.text);
        return;
    }
  };

  const sendAgentPrompt = (text?: string) => {
    if (!doc || readOnly) return;
    const p = (text ?? agentPrompt).trim();
    if (!p) return;
    if (!text) setAgentPrompt('');
    const effect = executeSlashCommand(p, { goal: agentGoal, modelTier: agentModelTier });
    if (effect) {
      void handleSlashEffect(effect, p);
      return;
    }
    void runAgentWith(doc, p);
  };

  const runAutoFix = () => {
    if (!doc || readOnly) return;
    const diags = (verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info');
    const steps = fixStepsFor(verifyRes);
    const detail = diags.map((d) => `${d.code}: ${d.message}`).join(' ');
    const prompt = `Fix the detected design faults while keeping all existing parts and firmware. ${detail} Steps to apply: ${steps.join(' ')} Make sure the design passes ERC and power checks with zero errors and warnings.`;
    setRightOpen(true);
    setRightTab('agent');
    if (isMobile) setMobileTab('agent');
    void runAgentWith(doc, prompt);
  };

  const explainPhysics = () => {
    if (!doc) return;
    const snap = powerSnapshot(verifyRes);
    const errors = (verifyRes?.diagnostics ?? []).filter((d) => d.severity === 'error');
    const warnings = (verifyRes?.diagnostics ?? []).filter((d) => d.severity === 'warning');
    setRightTab('agent');
    setRightOpen(true);
    if (isMobile) setMobileTab('agent');
    const reply = (text: string) => pushAgentEvent({ type: 'assistant', content: text });
    if (errors.length === 0 && warnings.length === 0) {
      reply(
        'Physics check: the verifier builds a netlist from your wiring, checks every pin for electrical-rule violations, then solves the power network for idle, motor start, motor stall and Wi-Fi burst scenarios. Your supply holds its voltage under every scenario, so no brownout is predicted.',
      );
      return;
    }
    const parts: string[] = [];
    if (errors.some((e) => e.code === 'PWR_REGULATOR_OVERLOAD')) {
      parts.push(
        `Why the 5V rail collapses: the board's 5V pin comes from a small regulator rated for about ${(snap.railMaxMa / 1000).toFixed(1)} A. In the motor-stall scenario the connected loads ask for ${(snap.railCurrentMa / 1000).toFixed(2)} A — ${Math.round(snap.pct)}% of that limit.`,
        `When current exceeds the limit, the regulator's output voltage sags to roughly ${snap.railVoltageV.toFixed(2)} V. Below about 4.3 V the microcontroller's brownout detector resets the chip, so the robot restarts in a loop whenever the motors start.`,
        `A 2S 18650 pack (7.4 V nominal, ~0.15 Ω internal resistance, 5 A max discharge) can supply motor current directly through the L298N. Keep the board's 5V pin for logic and sensors only, and join all grounds so signals share a 0 V reference.`,
      );
    }
    for (const w of warnings) {
      if (w.code === 'PWR_MOTOR_STALL_SAG') {
        parts.push(
          'Why the motors feel weak: a stalled DC motor draws its highest current, and the L298N\'s bipolar outputs drop about 2 V. If the supply is only 5 V, the motor sees ~2.5 V instead of its 6 V nominal rating, so torque falls sharply. Feeding the driver from the 7.4 V pack — or swapping to a MOSFET driver such as the TB6612FNG — restores the missing voltage.',
        );
        break;
      }
    }
    if (parts.length === 0) parts.push(buildExplanation(verifyRes));
    reply(parts.join(' '));
  };

  const acceptProposalAction = async () => {
    if (!doc || !proposal) return;
    if (proposalIsStale(proposal, docRef.current)) {
      const msg = 'This proposal is stale — the project changed since it was staged. Re-run the task before applying.';
      setAgentError(msg);
      toast(msg);
      return;
    }
    if (!proposal.verifiers.pass) {
      setAgentError('Resolve verifier errors before applying this proposal.');
      toast('Verifier gate: resolve critical errors before applying.');
      return;
    }
    const clientActions = proposal.clientActions ?? [];
    setBusy('Applying proposal…');
    try {
      const appliedDoc = applyProposalSnapshot(proposal);
      setProposal(null);
      setSelectedId(null);
      setPendingPin(null);
      setAgentError(null);
      toast('Agent proposal applied.');
      if (clientActions.length > 0) runClientActionsWithAuth(clientActions, appliedDoc);
    } finally {
      setBusy(null);
    }
  };

  const rejectProposalAction = async () => {
    setProposal(null);
    setAgentError(null);
    toast('Agent proposal rejected.');
  };

  const autoCompleteNetlist = () => {
    if (!doc || readOnly) return;
    const prompt =
      'Review the netlist and auto-complete any missing, floating or incomplete connections. Keep the existing components and working wiring, add wires for unconnected required pins, then run ERC and power checks and fix any remaining errors.';
    setRightTab('agent');
    setRightOpen(true);
    if (isMobile) setMobileTab('agent');
    void runAgentWith(doc, prompt);
  };

  // ── Export kit ─────────────────────────────────────────────────────────────
  const cadSignature = (d: ProjectDoc) =>
    `${d.id}:${Object.keys(d.components).length}:${Object.keys(d.wires).length}:${d.firmware.board}:${cadItemsRef.current.map((c) => `${cadItemKey(c)}:${JSON.stringify(c.options ?? {})}`).join(',')}`;

  const runCadItem = async (docArg: ProjectDoc, kind: string, options: Record<string, any>, itemKey?: string) => {
    const projectId = docArg.id;
    const key = itemKey ?? (kind === 'custom' ? cadItemKey({ kind, options }) : kind);
    setCadItems((prev) => prev.map((it) => (cadItemKey(it) === key ? { ...it, status: 'busy', options, error: undefined } : it)));
    try {
      const res = await generateCad(docArg, kind as CadKind, options);
      if (!mountedRef.current || activeProjectIdRef.current !== projectId) return null;
      setCadItems((prev) =>
        prev.map((it) => (cadItemKey(it) === key ? { ...it, status: res.ok ? 'done' : 'error', res, error: res.ok ? undefined : res.error ?? 'CAD generation failed', options } : it)),
      );
      if (res.ok && kind === 'plate') {
        const t = Number(options.thicknessMm ?? 3);
        const cur = docRef.current;
        const hasCustomCad = cadItemsRef.current.some((i) => i.kind === 'custom');
        const hasWheelOrBelowDeck = cur
          ? Object.values(cur.components).some((c) => {
              if (c.locked) return false;
              const z = c.transform.position[2];
              if (z < -0.5) return true;
              const part = catalog.find((p) => p.id === c.partId);
              return /\b(wheel|tire|tyre|motor|tt[-_ ]?gear)\b/i.test(`${c.partId} ${part?.name ?? ''}`) && z < t;
            })
          : false;
        if (cur && !hasCustomCad && !hasWheelOrBelowDeck && Object.values(cur.components).some((c) => !c.locked && c.transform.position[2] < t)) {
          updateDoc((d) => {
            for (const c of Object.values(d.components)) if (!c.locked) c.transform.position[2] = Math.max(c.transform.position[2], t);
            return d;
          });
        }
      }
      return res;
    } catch (e) {
      if (!mountedRef.current || activeProjectIdRef.current !== projectId) return null;
      const msg = (e as Error).message;
      setCadItems((prev) => prev.map((it) => (cadItemKey(it) === key ? { ...it, status: 'error', error: msg, options } : it)));
      return null;
    }
  };

  const generateCadFor = async (docArg: ProjectDoc) => {
    setCadBusy(true);
    setCadError(null);
    const list = cadItemsRef.current.length > 0 ? cadItemsRef.current : [{ kind: 'enclosure' as CadKind, status: 'idle' as const }, { kind: 'plate' as CadKind, status: 'idle' as const }];
    // Raise components onto the baseplate only when there is no custom CAD or authored wheel/below-deck placement.
    let workDoc = docArg;
    const plateItem = list.find((i) => i.kind === 'plate');
    const hasCustomCad = list.some((i) => i.kind === 'custom');
    if (plateItem && !hasCustomCad) {
      const t = Number(plateItem.options?.thicknessMm ?? 3);
      const hasWheelOrBelowDeck = Object.values(workDoc.components).some((c) => {
        if (c.locked) return false;
        const z = c.transform.position[2];
        if (z < -0.5) return true;
        const part = catalog.find((p) => p.id === c.partId);
        return /\b(wheel|tire|tyre|motor|tt[-_ ]?gear)\b/i.test(`${c.partId} ${part?.name ?? ''}`) && z < t;
      });
      if (!hasWheelOrBelowDeck && Object.values(workDoc.components).some((c) => !c.locked && c.transform.position[2] < t)) {
        workDoc = structuredClone(workDoc);
        for (const c of Object.values(workDoc.components)) if (!c.locked) c.transform.position[2] = Math.max(c.transform.position[2], t);
        setDoc(workDoc);
        collabRef.current?.pushDoc(workDoc);
      }
    }
    try {
      const results = await Promise.all(list.map((item) => runCadItem(workDoc, item.kind, item.options ?? defaultCadOptions(item.kind), cadItemKey(item))));
      if (results.some((r) => r?.ok)) cadSigRef.current = cadSignature(workDoc);
      else setCadError('CAD generation failed');
    } finally {
      setCadBusy(false);
    }
  };

  const addCadPart = (kind: string) => {
    if (readOnly || !doc) return;
    const options = defaultCadOptions(kind);
    if (kind === 'standoffs') {
      const target = selectedId ?? Object.values(doc.components).find((c) => catalog.find((p) => p.id === c.partId)?.electrical.boardRules)?.id;
      if (target) options.targetComponentId = target;
    }
    const key = kind === 'custom' ? cadItemKey({ kind, options }) : kind;
    const exists = cadItemsRef.current.some((i) => cadItemKey(i) === key);
    if (!exists) {
      setCadItems((prev) => [...prev, { id: key, kind: kind as CadKind, status: 'idle', options }]);
    } else {
      setCadItems((prev) => prev.map((i) => (cadItemKey(i) === key ? { ...i, options } : i)));
    }
    setSelectedCadKind(key);
    setSelectedId(null);
    setExtraSelectedIds(new Set());
    setRightOpen(true);
    setRightTab('inspector');
    setLeftTab('outliner');
    void runCadItem(doc, kind, options, key);
  };

  const updateCadOption = (key: string, patch: Record<string, any>) => {
    setCadItems((prev) =>
      prev.map((it) => {
        if (cadItemKey(it) !== key) return it;
        const base = { ...defaultCadOptions(it.kind), ...(it.options ?? {}) };
        return { ...it, options: { ...base, ...patch } };
      }),
    );
  };

  const regenerateCad = (key: string) => {
    if (!doc || readOnly) return;
    const item = cadItemsRef.current.find((i) => cadItemKey(i) === key);
    if (!item) return;
    const kind = item.kind;
    const options = { ...defaultCadOptions(kind), ...(item.options ?? {}) };
    if (kind === 'standoffs' && !options.targetComponentId) {
      const target = selectedId ?? Object.values(doc.components).find((c) => catalog.find((p) => p.id === c.partId)?.electrical.boardRules)?.id;
      if (target) options.targetComponentId = target;
    }
    void runCadItem(doc, kind, options, key);
  };

  const deleteCadPart = (key: string) => {
    setCadItems((prev) => prev.filter((i) => cadItemKey(i) !== key));
    if (selectedCadKind === key) setSelectedCadKind(null);
    setCadHidden((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const toggleCadVisible = (key: string) => {
    setCadHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const loadGuideFor = async (docArg: ProjectDoc) => {
    setGuideBusy(true);
    try {
      const g = await getGuide(docArg);
      setGuide(g);
    } catch {
      /* non-fatal */
    } finally {
      setGuideBusy(false);
    }
  };

  const openExportKitFor = (docArg: ProjectDoc, tab?: ExportTab) => {
    setChatOpen(false);
    setShareOpen(false);
    setExportOpen(true);
    setExportTab(tab ?? 'bom');
    if (isMobile) setMobileTab('export');
    void loadGuideFor(docArg);
    if (cadSigRef.current !== cadSignature(docArg)) void generateCadFor(docArg);
  };

  const openExportKit = (tab?: ExportTab) => {
    if (!doc) return;
    openExportKitFor(doc, tab);
  };

  const closeExportKit = () => {
    setExportOpen(false);
    if (mobileTab === 'export') setMobileTab('workspace');
  };

  const downloadGuideFile = async () => {
    if (!doc) return;
    setGuideBusy(true);
    try {
      const g = guide ?? (await getGuide(doc));
      const base = slug(doc.meta.name);
      downloadText(`${base}-guide.md`, g.markdown, 'text/markdown');
      downloadText(`${base}-wiring.csv`, g.wiringCsv, 'text/csv');
      downloadText(`${base}-bom.csv`, g.bomCsv, 'text/csv');
      toast('Build guide + CSV files downloaded.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuideBusy(false);
    }
  };

  const downloadBomCsv = async () => {
    if (!doc) return;
    try {
      const g = guide ?? (await getGuide(doc));
      downloadText(`${slug(doc.meta.name)}-bom.csv`, g.bomCsv, 'text/csv');
      toast('BOM CSV downloaded.');
    } catch (e) {
      toast('BOM export failed: ' + (e as Error).message);
    }
  };

  const downloadStlsZip = () => {
    if (!doc) return;
    const entries: ZipEntry[] = [];
    const base = slug(doc.meta.name);
    for (const item of cadItems) {
      if (item.status === 'done' && item.res?.stlBase64) {
        const customName = item.kind === 'custom' ? String(item.options?.name ?? item.options?.custom?.name ?? 'custom') : undefined;
        const stem = item.kind === 'enclosure' ? 'chassis_base' : item.kind === 'plate' ? 'mount_plate' : item.kind === 'custom' ? `custom_${slug(customName ?? 'model')}` : item.kind;
        entries.push({ name: `${base}_${stem}.stl`, data: base64ToBytes(item.res.stlBase64) });
        if (item.res.stepBase64) entries.push({ name: `${base}_${stem}.step`, data: base64ToBytes(item.res.stepBase64) });
      }
    }
    if (entries.length === 0) {
      toast('No STL files ready yet — wait for generation to finish.');
      return;
    }
    downloadZip(`${base}_stls.zip`, entries);
    toast('STL bundle downloaded.');
  };

  const downloadSource = () => {
    if (!doc) return;
    const entries: ZipEntry[] = Object.entries(doc.firmware.files).map(([name, content]) => ({ name, data: content }));
    if (entries.length === 1) {
      const [first] = entries;
      downloadText(first.name, first.data as string, 'text/plain');
    } else {
      downloadZip(`${slug(doc.meta.name)}_firmware.zip`, entries);
    }
    toast('Firmware source downloaded.');
  };

  const downloadCompleteKit = async () => {
    if (!doc) return;
    try {
      const g = guide ?? (await getGuide(doc));
      const base = slug(doc.meta.name);
      const snap = powerSnapshot(verifyRes);
      const entries: ZipEntry[] = [
        {
          name: 'README.txt',
          data: `Breadbox Export Kit — ${doc.meta.name}\n\nChecks: ${errorCount} errors, ${warningCount} warnings\nPower (motor stall): ${snap.railVoltageV.toFixed(2)} V rail, ${(snap.railCurrentMa / 1000).toFixed(2)} A / ${(snap.railMaxMa / 1000).toFixed(2)} A limit\nComponents: ${Object.keys(doc.components).length} · Nets: ${Object.keys(doc.nets).length} · Wires: ${Object.keys(doc.wires).length}\n\nContents:\n- bom.csv\n- wiring.csv\n- guide.md\n- dxf/chassis_cutplan.dxf (when available)\n- harness_schedule.csv (when available)\n- fmea_report.md (when available)\n- firmware/ (source files)\n- stl/ (generated STL + STEP when available)\n`,
        },
        { name: 'bom.csv', data: g.bomCsv },
        { name: 'wiring.csv', data: g.wiringCsv },
        { name: 'guide.md', data: g.markdown },
      ];
      // Best-effort Track 1 manufacturing & reliability artifacts (non-fatal if API call fails)
      const [dxfSettled, harnessSettled, fmeaSettled] = await Promise.allSettled([
        generateDxf(doc),
        buildHarness(doc),
        runFmea(doc),
      ]);
      if (dxfSettled.status === 'fulfilled' && dxfSettled.value?.dxf) {
        entries.push({ name: 'dxf/chassis_cutplan.dxf', data: dxfSettled.value.dxf });
      }
      if (harnessSettled.status === 'fulfilled' && harnessSettled.value?.csv) {
        entries.push({ name: 'harness_schedule.csv', data: harnessSettled.value.csv });
      }
      if (fmeaSettled.status === 'fulfilled' && fmeaSettled.value?.markdown) {
        entries.push({ name: 'fmea_report.md', data: fmeaSettled.value.markdown });
      }
      for (const [name, content] of Object.entries(doc.firmware.files)) entries.push({ name: `firmware/${name}`, data: content });
      for (const item of cadItems) {
        if (item.status === 'done' && item.res?.stlBase64) {
          const customName = item.kind === 'custom' ? String(item.options?.name ?? item.options?.custom?.name ?? 'custom') : undefined;
          const stem = item.kind === 'enclosure' ? 'chassis_base' : item.kind === 'plate' ? 'mount_plate' : item.kind === 'custom' ? `custom_${slug(customName ?? 'model')}` : item.kind;
          entries.push({ name: `stl/${base}_${stem}.stl`, data: base64ToBytes(item.res.stlBase64) });
          if (item.res.stepBase64) entries.push({ name: `stl/${base}_${stem}.step`, data: base64ToBytes(item.res.stepBase64) });
        }
      }
      // Trained RL policy + quantized firmware (when a checkpoint job is active)
      const rlJob = rl.activeJob;
      const rlArts = rl.detail?.artifacts ?? [];
      if (rlJob && rlArts.length > 0) {
        for (const a of rlArts) {
          try {
            const buf = await fetchRlArtifact(rlJob.id, a.name);
            entries.push({ name: `rl-policy/${a.name}`, data: new Uint8Array(buf) });
          } catch {
            /* skip unavailable artifact */
          }
        }
        if (policyCompile.hexBase64) {
          entries.push({ name: 'rl-policy/policy_firmware.hex', data: atob(policyCompile.hexBase64) });
        }
        entries.push({
          name: 'rl-policy/README.txt',
          data: `RL policy bundle — job ${rlJob.id} (${rlJob.name})\nTask: ${rlJob.task} · status: ${rlJob.status} · step: ${rlJob.step}\n\nFiles:\n- policy.onnx (browser preview via ONNX Runtime Web)\n- policy.json (observation/action spec)\n- policy_weights.h + breadbox_policy.h (int8 C++ inference for Arduino/ESP32)\n- policy_*.ino (flash-ready sketch reading HC-SR04 + driving the L298N)\n- firmware_bundle.zip (sketch + headers + policy + wiring/BOM)\n`,
        });
      }
      downloadZip(`${base}_export_kit.zip`, entries);
      toast('Complete kit downloaded (.zip).');
    } catch (e) {
      toast('Kit export failed: ' + (e as Error).message);
    }
  };

  // ── Sourcing / share / classroom ──────────────────────────────────────────
  const syncSourcingAction = async () => {
    setSourcingBusy(true);
    setSourcingMsg('Contacting Robocraze and Zbotic…');
    try {
      const res = await syncSourcing();
      const parts = res.status.map((s) => `${s.vendor}: ${s.ok ? `${s.matched} matched` : `unavailable (${s.error})`}`).join(' · ');
      setSourcingMsg(res.applied ? `Updated ${res.partsWithOffers} parts · ${parts}` : `No live prices fetched — ${parts}. Using curated prices.`);
      if (doc) {
        const r = await getBom(doc);
        if (r.ok) {
          setBom(r.data);
          setPricing(r.pricing ?? null);
        }
      }
    } catch (e) {
      setSourcingMsg(`Sync failed: ${(e as Error).message}`);
    } finally {
      setSourcingBusy(false);
    }
  };

  const requireVerified = (reason: string, action: () => void): boolean => {
    if (user?.verifiedEmail) {
      action();
      return true;
    }
    setAuthReason(reason);
    pendingActionRef.current = action;
    setAuthOpen(true);
    return false;
  };

  const handleVerified = async (u: AuthUser, migratedProjectId?: string) => {
    setUser(u);
    setClientGuestMode(!u.verifiedEmail);
    setAuthOpen(false);
    safeLocalStorageSet('breadbox-name', u.name ?? u.email ?? 'Student');
    if (migratedProjectId && docRef.current) {
      const cur = docRef.current;
      const migratedDoc: ProjectDoc = { ...cur, meta: { ...cur.meta, ownerId: u.id } };
      try {
        const saved = await saveProject(cur.id, migratedDoc);
        lastSavedRef.current = JSON.stringify(saved.project);
        setDoc((prev) =>
          prev && prev.id === saved.project.id
            ? { ...prev, meta: { ...prev.meta, ...saved.project.meta } }
            : prev,
        );
        collabRef.current?.pushDoc(saved.project);
        try {
          await localProjectDelete(cur.id);
        } catch {
          /* ignore local cleanup failure after successful cloud save */
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        toast(`Cloud migration failed — local copy kept: ${msg}`);
      }
    }
    refreshRecent();
    toast(`Signed in as ${u.email}`);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action) setTimeout(action, 120);
  };

  // Finish a redirect-based Google sign-in when the page reloads.
  const googleRedirectHandledRef = useRef(false);
  useEffect(() => {
    if (googleRedirectHandledRef.current) return;
    googleRedirectHandledRef.current = true;
    void completeGoogleRedirect()
      .then((res) => {
        if (res) void handleVerified(res.user, res.migratedProjectId);
      })
      .catch((e) => {
        toast(`Google sign-in failed: ${(e as Error).message}`);
      });
  }, []);

  const shareProjectAction = () => {
    if (!doc) return;
    setShareOpen(true);
  };

  const openChatDrawer = () => {
    setChatOpen(true);
    setChatUnread(0);
  };

  const openProfile = () => {
    if (user?.verifiedEmail) setAccountOpen(true);
    else {
      setAuthReason('Sign in with Google to save projects to the cloud and run off-laptop RL training.');
      pendingActionRef.current = null;
      setAuthOpen(true);
    }
  };

  const openClassroom = async () => {
    setShowClassroom(true);
    setClassroomError(null);
    try {
      setClassroom(await getClassroom());
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  const openProjectFromClassroom = async (id: string) => {
    try {
      const res = await getProject(id);
      openLoadedDoc(res.project);
      setShowClassroom(false);
      refreshRecent();
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  const loadComments = async (projectId: string) => {
    setCommentsFor(projectId);
    setClassroomError(null);
    try {
      const res = await getComments(projectId);
      setComments(res.comments);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setClassroomError(`Failed to load comments: ${msg}`);
    }
  };

  const submitComment = async () => {
    const pid = commentsFor;
    if (!pid || !commentText.trim()) return;
    try {
      const res = await addComment(pid, { author: commentAuthor.trim() || 'Student', text: commentText.trim() });
      setComments((c) => [...c, res.comment]);
      setCommentText('');
      if (classroom) {
        setClassroom({ ...classroom, projects: classroom.projects.map((p) => (p.id === pid ? { ...p, comments: p.comments + 1 } : p)) });
      }
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  // ── Mode / tool / shortcuts ────────────────────────────────────────────────
  const changeMode = (m: Mode, opts?: { skipHistory?: boolean }) => {
    setMode(m);
    setFileMenuOpen(false);
    if (m !== 'design') {
      setAssemblyOpen(false);
      setAssemblyState((prev) => (prev.playing ? { ...prev, playing: false } : prev));
    }
    if (!opts?.skipHistory && docRef.current) {
      syncUrl(docRef.current.id, m, 'replace');
    }
    if (m === 'wire') {
      const cur = docRef.current;
      if (cur) {
        const { doc: migrated, changed } = ensureLayouts(cur, catalog);
        if (changed) {
          setDoc(migrated);
          collabRef.current?.pushDoc(migrated);
        }
      }
    }
    if (m === 'simulate') {
      const cur = docRef.current;
      if (cur && (cur.firmware as any).vfs) {
        const synced = syncLegacyEntryFromVfs(cur, catalog);
        if (JSON.stringify(synced.firmware.files) !== JSON.stringify(cur.firmware.files) || synced.firmware.entry !== cur.firmware.entry) {
          setDoc(synced);
          collabRef.current?.pushDoc(synced);
        }
      }
      setRightTab('agent');
      setRightOpen(true);
      setTelemetryOpen(true);
      if (isMobile) setMobileTab('workspace');
    } else {
      if (isMobile) setMobileTab('workspace');
      if ((m === 'design' || m === 'wire') && rightTab !== 'agent') {
        setRightTab('inspector');
      }
      if (m === 'wire') setActiveTool('wire');
      if (m === 'design' && activeTool === 'wire') setActiveTool('select');
    }
  };

  const setTool = (t: Tool) => {
    setActiveTool(t);
    if (t === 'wire' && modeRef.current === 'design') {
      // 3D wire tool inside DESIGN: pins highlight on the 3D models and clicks mutate the canonical netlist.
      setRightTab('inspector');
      return;
    }
    if (t === 'wire' && modeRef.current !== 'wire') {
      setMode('wire');
      setRightTab('inspector');
      setLeftOpen(true);
      const cur = docRef.current;
      if (cur) {
        const { doc: migrated, changed } = ensureLayouts(cur, catalog);
        if (changed) setDoc(migrated);
      }
    }
  };

  const focusPartsSearch = () => {
    setLeftOpen(true);
    if (modeRef.current === 'wire') {
      setWireLeftTab('netlist');
      setTimeout(() => document.querySelector<HTMLInputElement>('.netlist .search-box input')?.focus(), 80);
      return;
    }
    if (modeRef.current !== 'design') {
      setMode('design');
      simEngine.setPaused(true);
      setRightTab('inspector');
    }
    setLeftTab('parts');
    setRightTab('inspector');
    setTimeout(() => partsSearchRef.current?.focus(), 80);
  };

  const focusAiCommand = (prefillPrompt?: string) => {
    setRightOpen(true);
    setRightTab('agent');
    if (isMobile) setMobileTab('agent');
    if (typeof prefillPrompt === 'string' && prefillPrompt.trim()) {
      setComposerPrefill({ text: prefillPrompt.trim(), nonce: Date.now() + Math.random() });
    }
    setTimeout(
      () => document.querySelector<HTMLElement>('.agent-composer-input, .ai-composer textarea, .ai-composer input')?.focus(),
      80,
    );
  };

  const onDragPartStart = (part: Part, e: React.MouseEvent) => {
    if (readOnly) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    const move = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) moved = true;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const over = !!el?.closest('.scene-layer') || !!el?.closest('.m-stage');
      setDragGhost({ part, x: ev.clientX, y: ev.clientY, over });
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setDragGhost(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const over = !!el?.closest('.scene-layer') || !!el?.closest('.m-stage');
      if (!moved) {
        addPart(part.id);
        return;
      }
      if (over) {
        addPart(part.id);
        toast(`${shortPartName(part)} placed on the workbench.`);
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Browser back/forward (popstate) restores project + mode or returns to dashboard
  useEffect(() => {
    const onPopState = () => {
      if (shareTokenRef.current || /^\/(share|join)\//.test(window.location.pathname)) return;
      const params = new URLSearchParams(window.location.search);
      const urlProjectId = params.get('project');
      const urlMode = parseUrlMode(params.get('mode'));
      if (!urlProjectId) {
        setFileMenuOpen(false);
        setModal(null);
        setExportOpen(false);
        simEngine.setPaused(true);
        setView('welcome');
        setMobileTab('workspace');
        refreshRecent();
        return;
      }
      if (activeProjectIdRef.current === urlProjectId && viewRef.current === 'workspace') {
        if (urlMode && urlMode !== modeRef.current) {
          changeMode(urlMode, { skipHistory: true });
        }
        return;
      }
      void openProject(urlProjectId, false, { initialMode: urlMode ?? 'design', historyMethod: 'replace' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Warn before closing/reloading tab with unsaved changes
  useEffect(() => {
    if (saveState !== 'dirty') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveState]);

  // Subscribe to real agent usage updates for CostDashboard.
  useEffect(() => {
    const unsub = subscribeAgentUsage((next) => setUsageRecords(next));
    return unsub;
  }, []);

  useEffect(() => {
    if (costDashboardOpen) {
      setUsageRecords(loadAgentUsage());
    }
  }, [costDashboardOpen]);

  // Keyboard shortcuts
  useEffect(() => {
    const closeTopOverlay = (e: KeyboardEvent, includeLower: boolean): boolean => {
      if (e.defaultPrevented) return true;
      // Close exactly one topmost overlay per Escape press (works on Welcome and Workspace)
      if (commandPaletteOpen) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        return true;
      }
      if (authOpen) {
        e.preventDefault();
        setAuthOpen(false);
        pendingActionRef.current = null;
        return true;
      }
      if (shareOpen) {
        e.preventDefault();
        setShareOpen(false);
        return true;
      }
      if (accountOpen) {
        e.preventDefault();
        setAccountOpen(false);
        return true;
      }
      if (costDashboardOpen) {
        e.preventDefault();
        setCostDashboardOpen(false);
        return true;
      }
      if (showClassroom) {
        e.preventDefault();
        setShowClassroom(false);
        return true;
      }
      if (showDiagnostics) {
        e.preventDefault();
        setShowDiagnostics(false);
        return true;
      }
      if (shareLink) {
        e.preventDefault();
        setShareLink(null);
        return true;
      }
      if (modal) {
        e.preventDefault();
        setModal(null);
        return true;
      }
      if (!includeLower) return false;
      if (exportOpen) {
        e.preventDefault();
        closeExportKit();
        return true;
      }
      if (assemblyOpen) {
        e.preventDefault();
        setAssemblyOpen(false);
        setAssemblyState((prev) => (prev.playing ? { ...prev, playing: false } : prev));
        return true;
      }
      if (chatOpen) {
        e.preventDefault();
        setChatOpen(false);
        return true;
      }
      if (fileMenuOpen) {
        e.preventDefault();
        setFileMenuOpen(false);
        return true;
      }
      if (pendingPin) {
        e.preventDefault();
        setPendingPin(null);
        return true;
      }
      if (extraSelectedIds.size > 0) {
        e.preventDefault();
        setExtraSelectedIds(new Set());
        return true;
      }
      return false;
    };
    const onCaptureEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Run in capture phase when an overlay sits above ExportKit so ExportKit's
      // standalone bubble listener sees defaultPrevented and stays open.
      closeTopOverlay(e, false);
    };
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const typing = !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable || !!target.closest('.monaco-editor'));
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape') {
        closeTopOverlay(e, true);
        return;
      }
      // Global Cmd/Ctrl+K opens Command Palette; Cmd/Ctrl+Shift+K focuses AI Agent directly.
      if (view === 'workspace' && mod && e.key.toLowerCase() === 'k') {
        const modalBlocking =
          costDashboardOpen ||
          exportOpen ||
          !!modal ||
          showClassroom ||
          showDiagnostics ||
          authOpen ||
          shareOpen ||
          accountOpen;
        if (authOpen || shareOpen || accountOpen) return;
        e.preventDefault();
        if (e.shiftKey) {
          if (modalBlocking) return;
          setCommandPaletteOpen(false);
          focusAiCommand();
        } else {
          setCommandPaletteOpen((open) => !open);
        }
        return;
      }
      const anyOverlayOpen =
        commandPaletteOpen ||
        costDashboardOpen ||
        exportOpen ||
        !!modal ||
        showClassroom ||
        authOpen ||
        shareOpen ||
        accountOpen ||
        showDiagnostics ||
        chatOpen ||
        !!shareLink;
      if (view !== 'workspace' || anyOverlayOpen || typing) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        goDashboard();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a' && (modeRef.current === 'design' || modeRef.current === 'wire')) {
        e.preventDefault();
        const ids = Object.keys(docRef.current?.components ?? {});
        if (ids.length > 0) {
          setSelectedId(ids[0]);
          setExtraSelectedIds(new Set(ids.slice(1)));
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (mod && e.key === '\\') {
        e.preventDefault();
        const open = leftOpen || rightOpen;
        setLeftOpen(!open);
        setRightOpen(!open);
        return;
      }
      if (mod) return;
      if (e.key === '/') {
        e.preventDefault();
        focusPartsSearch();
        return;
      }
      if (e.key === ' ' || e.code === 'Space') {
        if (modeRef.current === 'code') return;
        e.preventDefault();
        if (modeRef.current === 'simulate') simEngine.togglePlay();
        else changeMode('simulate');
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'v') setTool('select');
      else if (k === 'g') setTool('move');
      else if (k === 'r') setTool('rotate');
      else if (k === 'w') setTool('wire');
      else if (k === 'm') setTool('measure');
      else if (modeRef.current !== 'code' && (k === 'x' || e.key === 'Delete' || e.key === 'Backspace')) deleteSelected();
      else if (modeRef.current !== 'code' && k === 'd') dropSelectedToFloor();
      else if (k === 'f') {
        setFrameRequest((n) => n + 1);
        if (!selectedId) toast('Framed all components · orbit with drag · zoom with scroll · Ctrl/⌘+\\ maximises the canvas.');
      }
      else if (activeTool === 'move' && selectedId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 5;
        if (e.key === 'ArrowLeft') nudgeSelected(-step, 0);
        if (e.key === 'ArrowRight') nudgeSelected(step, 0);
        if (e.key === 'ArrowUp') nudgeSelected(0, step);
        if (e.key === 'ArrowDown') nudgeSelected(0, -step);
      }
    };
    const hasOverlayAboveExport =
      commandPaletteOpen || costDashboardOpen || authOpen || shareOpen || accountOpen || showClassroom || showDiagnostics || !!shareLink || !!modal;
    if (hasOverlayAboveExport) window.addEventListener('keydown', onCaptureEscape, true);
    window.addEventListener('keydown', onKey);
    return () => {
      if (hasOverlayAboveExport) window.removeEventListener('keydown', onCaptureEscape, true);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    view,
    leftOpen,
    rightOpen,
    selectedId,
    activeTool,
    doc,
    readOnly,
    commandPaletteOpen,
    costDashboardOpen,
    assemblyOpen,
    exportOpen,
    modal,
    showClassroom,
    authOpen,
    shareOpen,
    accountOpen,
    showDiagnostics,
    chatOpen,
    shareLink,
    fileMenuOpen,
    pendingPin,
    extraSelectedIds,
  ]);

  const assemblySteps = useMemo(
    () => (doc ? generateAssemblySteps(doc, catalog) : []),
    [doc, catalog],
  );

  const paletteCommands = useMemo<CommandItem[]>(() => {
    const cmds: CommandItem[] = [
      {
        id: 'ask-ai',
        label: 'Ask AI Agent…',
        description: 'Focus the Breadbox Agent prompt composer',
        category: 'AI Agent',
        keywords: ['agent', 'prompt', 'chat', 'copilot', 'assistant'],
        shortcut: ['Ctrl', 'Shift', 'K'],
        icon: 'sparkles',
        onSelect: () => focusAiCommand(),
      },
      {
        id: 'ai-autofix',
        label: 'Auto-Fix Diagnostics with AI',
        description: 'Run the agent to resolve active ERC / mechanical faults',
        category: 'AI Agent',
        keywords: ['fix', 'repair', 'debug', 'brownout', 'erc'],
        icon: 'warning',
        disabled: readOnly,
        onSelect: () => {
          setRightOpen(true);
          setRightTab('agent');
          if (isMobile) setMobileTab('agent');
          runAutoFix();
        },
      },
      {
        id: 'cost-dashboard',
        label: 'Cost & Usage Dashboard',
        description: 'Inspect token spend, latency, and budget alerts',
        category: 'AI Agent',
        keywords: ['cost', 'usage', 'budget', 'tokens', 'spend', 'billing'],
        icon: 'gauge',
        onSelect: () => setCostDashboardOpen(true),
      },
      {
        id: 'mode-design',
        label: 'Switch to Design Mode',
        description: '3D workbench placement, CAD & assembly',
        category: 'Modes',
        keywords: ['3d', 'layout', 'cad', 'place'],
        icon: 'pencil',
        onSelect: () => changeMode('design'),
      },
      {
        id: 'mode-wire',
        label: 'Switch to Wire Mode',
        description: '2D schematic & pin-to-pin wiring',
        category: 'Modes',
        keywords: ['schematic', 'netlist', 'pins', 'jumper'],
        icon: 'wire',
        onSelect: () => changeMode('wire'),
      },
      {
        id: 'mode-code',
        label: 'Switch to Code Mode',
        description: 'Firmware editor, compile & flash',
        category: 'Modes',
        keywords: ['firmware', 'arduino', 'ide', 'ino'],
        icon: 'code',
        onSelect: () => changeMode('code'),
      },
      {
        id: 'mode-simulate',
        label: 'Switch to Simulate Mode',
        description: 'Physics arena, scope, FMEA & survival certificate',
        category: 'Modes',
        keywords: ['sim', 'physics', 'scope', 'fmea', 'monte carlo', 'rl'],
        shortcut: ['Space'],
        icon: 'simulate',
        onSelect: () => changeMode('simulate'),
      },
      {
        id: 'toggle-assembly',
        label: assemblyOpen ? 'Hide Assembly View' : 'Open Assembly View (Exploded / Cutaway)',
        description: 'Exploded layers, cutaway plane & animated build steps',
        category: 'Design',
        keywords: ['explode', 'exploded', 'cutaway', 'section', 'assembly', 'steps'],
        icon: 'layers',
        onSelect: () => {
          if (modeRef.current !== 'design') changeMode('design');
          setAssemblyOpen((prev) => !prev);
        },
      },
      {
        id: 'reset-camera',
        label: 'Reset Camera / Frame All',
        description: 'Frame all components in the 3D viewport',
        category: 'View',
        keywords: ['camera', 'frame', 'fit', 'zoom', 'reset'],
        shortcut: ['F'],
        icon: 'move',
        onSelect: () => {
          setFrameRequest((n) => n + 1);
          setViewCommand({ view: 'iso', nonce: Date.now() });
        },
      },
      {
        id: 'open-diagnostics',
        label: 'Open Fault Diagnostics',
        description: `${errorCount} errors · ${warningCount} warnings`,
        category: 'Project',
        keywords: ['errors', 'warnings', 'checks', 'verify', 'faults'],
        icon: 'shieldCheck',
        onSelect: () => setShowDiagnostics(true),
      },
      {
        id: 'compile-firmware',
        label: 'Compile Firmware',
        description: 'Verify & compile the Arduino / ESP32 sketch',
        category: 'Project',
        keywords: ['build', 'verify', 'hex', 'bin', 'uf2'],
        icon: 'zap',
        onSelect: () => void runCompile(),
      },
      {
        id: 'export-kit',
        label: 'Export Kit (BOM, STL, DXF, Harness)',
        description: 'Open manufacturing & assembly export modal',
        category: 'Export',
        keywords: ['export', 'zip', 'stl', 'dxf', 'harness', 'bom', 'download'],
        icon: 'download',
        onSelect: () => openExportKit(),
      },
      {
        id: 'export-dxf',
        label: 'Export 3D Print & DXF Cut Plan',
        description: 'Jump directly to STL / DXF R12 export tab',
        category: 'Export',
        keywords: ['dxf', 'laser', 'cnc', 'stl', '3mf', 'print'],
        icon: 'printer',
        onSelect: () => openExportKit('stl'),
      },
      {
        id: 'share-project',
        label: 'Share Project Link',
        description: 'Generate a read-only link or invite collaborators',
        category: 'Project',
        keywords: ['invite', 'collab', 'link', 'team'],
        icon: 'share',
        disabled: readOnly,
        onSelect: () => void shareProjectAction(),
      },
      {
        id: 'open-classroom',
        label: 'Open Classroom',
        description: 'Assignments, student projects & review comments',
        category: 'Project',
        keywords: ['teacher', 'student', 'assignment', 'class'],
        icon: 'users',
        onSelect: () => void openClassroom(),
      },
      {
        id: 'undo',
        label: 'Undo',
        category: 'Project',
        shortcut: ['Ctrl', 'Z'],
        icon: 'undo',
        disabled: readOnly || !canUndo,
        onSelect: () => undo(),
      },
      {
        id: 'redo',
        label: 'Redo',
        category: 'Project',
        shortcut: ['Ctrl', 'Shift', 'Z'],
        icon: 'redo',
        disabled: readOnly || !canRedo,
        onSelect: () => redo(),
      },
    ];
    return cmds;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assemblyOpen, canRedo, canUndo, errorCount, isMobile, readOnly, warningCount]);

  // ── Join invite page (/join/<token>) ───────────────────────────────────────
  if (loaded && joinToken) {
    return (
      <div className="app-root">
        <JoinPage
          token={joinToken}
          user={user}
          onJoined={(project, _projectId, joinedUser, role) => {
            setUser(joinedUser);
            setClientGuestMode(!joinedUser.verifiedEmail);
            if (role === 'owner' || role === 'editor' || role === 'viewer') setMyRole(role);
            window.history.replaceState({}, '', '/');
            setJoinToken(null);
            openLoadedDoc(project);
            refreshRecent();
            toast(`Joined “${project.meta.name}” via invite link.`);
          }}
          onGoHome={() => {
            window.history.replaceState({}, '', '/');
            setJoinToken(null);
            refreshRecent();
          }}
        />
      </div>
    );
  }

  // ── Render helpers ─────────────────────────────────────────────────────────
  if (!loaded) {
    return (
      <div className="loading-screen">
        <div className="loading-mark">
          <Icon name="logo" size={34} />
        </div>
        <div className="loading-title">BREADBOX</div>
        <div className="loading-sub">Warming up the workbench…</div>
      </div>
    );
  }

  const fileMenu: FileMenuActions = {
    onNewProject: () => {
      setView('welcome');
      setMobileTab('workspace');
      refreshRecent();
    },
    onOpenProject: () => {
      setModal('projects');
      refreshRecent();
    },
    onDuplicate: () => {
      void duplicateProject();
    },
    onImportConfig: (file) => {
      void importConfig(file);
    },
    onPreferences: () => setModal('preferences'),
    onToggleUnits: () => {
      const next = units === 'metric' ? 'imperial' : 'metric';
      setUnits(next);
      safeLocalStorageSet('breadbox-units', next);
      toast(`Units set to ${next === 'metric' ? 'Metric (mm)' : 'Imperial (in)'}.`);
    },
    units,
    onShortcuts: () => setModal('shortcuts'),
    onDashboard: goDashboard,
    onShare: () => void shareProjectAction(),
    onClassroom: () => void openClassroom(),
  };

  const toastNode = toastMsg ? (
    <div className="toast" role="status">
      <span className="toast-dot" />
      {toastMsg.text}
    </div>
  ) : null;

  const dragGhostNode = dragGhost ? (
    <div className={`drag-ghost ${dragGhost.over ? 'is-over' : ''}`} style={{ left: dragGhost.x + 14, top: dragGhost.y + 12 }}>
      <PartGlyphSmall part={dragGhost.part} />
      <div>
        <b>{dragGhost.part.name.replace(/\s*\(.*\)\s*$/, '')}</b>
        <span className="mono">{dragGhost.over ? 'Release to place on workbench' : 'Drag onto the 3D workbench'}</span>
      </div>
    </div>
  ) : null;

  // ── Welcome dashboard ──────────────────────────────────────────────────────
  if (view === 'welcome') {
    return (
      <div className="app-root">
        <Welcome
          health={health}
          catalog={catalog}
          projects={recent}
          busy={busy}
          onOpenTemplate={(id, opts) => void openTemplate(id, opts)}
          onOpenBlank={() => void openBlank()}
          onOpenAiBuild={(prompt, name) => void openAiBuild(prompt, name)}
          onOpenProject={(id) => void openProject(id)}
          onImportProject={(f) => void importConfig(f)}
          onOpenClassroom={() => void openClassroom()}
          onStartWithPart={(partId) => void openBlank(partId)}
          onOpenRecent={(id, openExp) => void openProject(id, openExp)}
          onToast={toast}
        />
        {renderAuxModals()}
        {toastNode}
      </div>
    );
  }

  // ── Workspace guards ───────────────────────────────────────────────────────
  if (!doc) {
    return (
      <div className="loading-screen">
        <div className="loading-mark">
          <Icon name="logo" size={34} />
        </div>
        <div className="loading-title">BREADBOX</div>
        <div className="loading-sub">{error ? `Failed to load: ${error}` : 'Opening project…'}</div>
      </div>
    );
  }

  const sceneDoc: ProjectDoc = sceneDocMaybe ?? doc;
  const activeRigType = readRigTypeFromDoc(sceneDoc);

  const compilePolicyFirmware = async () => {
    if (!doc) return;
    const job = rl.activeJob;
    const arts = rl.detail?.artifacts ?? [];
    const ino = arts.find((a) => a.name.endsWith('.ino'));
    if (!job || !ino) {
      toast('No trained policy firmware sketch available yet.');
      return;
    }
    setPolicyCompile({ status: 'busy', message: 'Compiling policy firmware with arduino-cli…' });
    try {
      const [weights, runner, sketch] = await Promise.all([
        fetchRlArtifactText(job.id, 'policy_weights.h'),
        fetchRlArtifactText(job.id, 'breadbox_policy.h'),
        fetchRlArtifactText(job.id, ino.name),
      ]);
      const temp: ProjectDoc = {
        ...doc,
        firmware: { ...doc.firmware, entry: ino.name, files: { [ino.name]: sketch, 'policy_weights.h': weights, 'breadbox_policy.h': runner }, libraries: [] },
      };
      const res = await compile(temp);
      if (res.success) {
        setPolicyCompile({ status: 'ok', sizeBytes: res.sizeBytes, hexBase64: res.hexBase64, message: `Compiled ${ino.name} · ${res.sizeBytes ?? '?'} bytes` });
        toast(`Policy firmware compiled (${res.sizeBytes ?? '?'} bytes).`);
      } else {
        const msg = res.diagnostics?.find((d: any) => d.severity === 'error')?.message ?? 'Compile failed';
        setPolicyCompile({ status: 'error', message: msg });
        toast('Policy firmware compile failed: ' + msg);
      }
    } catch (e) {
      setPolicyCompile({ status: 'error', message: (e as Error).message });
      toast('Policy firmware compile failed: ' + (e as Error).message);
    }
  };

  const downloadPolicyCompiledHex = () => {
    if (!doc || !policyCompile.hexBase64) return;
    try {
      downloadText(`${slug(doc.meta.name)}_policy.hex`, safeDecodeBase64(policyCompile.hexBase64), 'text/plain');
      toast('Compiled policy firmware downloaded (.hex).');
    } catch {
      toast('Failed to decode policy firmware hex.');
    }
  };

  const exportProps = {
    doc,
    catalog,
    verifyRes,
    bom,
    pricing,
    sourcingBusy,
    sourcingMsg,
    onSyncSourcing: () => void syncSourcingAction(),
    guide,
    onDownloadGuide: () => void downloadGuideFile(),
    compileRes,
    flashStatus,
    onCompile: () => void runCompile(),
    onFlash: () => void flashFirmware(),
    onDownloadSource: downloadSource,
    onDownloadCompiled: () => void downloadCompiled(),
    onDownloadCompleteKit: () => void downloadCompleteKit(),
    onDownloadBomCsv: () => void downloadBomCsv(),
    onDownloadStlsZip: downloadStlsZip,
    cadItems,
    cadBusy,
    cadError,
    onGenerateCad: () => void generateCadFor(doc),
    tab: exportTab,
    onTab: setExportTab,
    onClose: closeExportKit,
    wiringStep,
    onWiringStep: setWiringStep,
    completedSteps,
    onCompleteStep: (i: number) =>
      setCompletedSteps((prev) => {
        const next = new Set(prev);
        next.add(i);
        return next;
      }),
    onToast: toast,
    onOpenAiFix: () => {
      closeExportKit();
      setRightOpen(true);
      setRightTab('agent');
      if (isMobile) setMobileTab('agent');
      runAutoFix();
    },
    policyKit: {
      jobId: rl.activeJobId,
      jobName: rl.activeJob?.name ?? null,
      task: rl.activeJob?.task ?? null,
      status: rl.activeJob?.status ?? null,
      step: rl.activeJob?.step ?? null,
      artifacts: (rl.detail?.artifacts ?? []).map((a) => ({ name: a.name, size: a.size, url: rlArtifactUrl(rl.activeJobId!, a.name) })),
      compile: policyCompile,
      onCompile: () => void compilePolicyFirmware(),
      onDownloadCompiledHex: downloadPolicyCompiledHex,
    },
  };

  const legacyProposal: Proposal | null = proposal
    ? {
        id: proposal.id,
        prompt: proposal.prompt,
        stagedDoc: proposal.shadow.doc,
        diff: { summaryLines: proposal.diff.summaryLines },
        verifier: { errors: proposal.verifiers.errors.length, warnings: proposal.verifiers.warnings.length, info: 0, diagnostics: [] },
        summary: proposal.summary,
        turns: proposal.turns,
        stopReason: proposal.stopReason,
        error: proposal.error,
        usage: proposal.usage,
        toolCalls: proposal.toolCalls.map((t) => ({ name: t.name, ok: t.ok, error: t.error })),
        model: proposal.model,
        status: proposal.autoApplied ? 'accepted' : 'pending',
      }
    : null;

  const proposalStale = proposalIsStale(proposal, doc);
  const agentPanelProps = {
    doc,
    catalog,
    verifyRes,
    proposal,
    events: agentEvents,
    plan: agentPlan,
    skills: agentSkills,
    agentBusy,
    agentError,
    agentLog,
    sessionId: agentSessionId,
    sessions: agentSessions,
    dial,
    onDial: setDial,
    provider: agentProvider,
    onProvider: setAgentProvider,
    prompt: agentPrompt,
    onPrompt: setAgentPrompt,
    attachments: agentAttachments,
    onAddAttachments: addAgentAttachments,
    onRemoveAttachment: removeAgentAttachment,
    onSend: (text?: string) => sendAgentPrompt(text),
    onStop: () => stopAgentRun(),
    onSteer: (text: string) => void steerAgentRun(text),
    onNewTask: newAgentTask,
    onResumeSession: resumeAgentSession,
    onAcceptProposal: () => void acceptProposalAction(),
    onRejectProposal: () => void rejectProposalAction(),
    onUndoRun: undoAgentRun,
    previewProposal,
    onPreviewProposal: setPreviewProposal,
    onRequestAuth: (reason: string, resume: () => void) => {
      requireVerified(reason, resume);
    },
    onRunClientActions: (actions: NonNullable<StagedProposal['clientActions']>) => runClientActionsWithAuth(actions),
    proposalStale,
    readOnly,
    selectedId,
    proposalActiveBy: proposal && collabStatus === 'online' && peers.length > 0 ? user?.email?.split('@')[0] ?? user?.name ?? 'You' : null,
    onExplain: explainPhysics,
    onFix: runAutoFix,
    onDeterministicFix: () => void deterministicRepair(),
    goal: agentGoal,
    onClearGoal: () => setPersistentGoal(null),
    modelTier: agentModelTier,
    busy,
    onToast: toast,
    onOpenCostDashboard: () => setCostDashboardOpen(true),
    composerPrefill,
  };

  const leftPanel =
    mode === 'wire' ? (
      <div className="side-card left-card float-left">
        <div className="card-tabs">
          <button type="button" className={`card-tab ${wireLeftTab === 'netlist' ? 'is-active' : ''}`} onClick={() => setWireLeftTab('netlist')}>
            <Icon name="wire" size={14} /> Netlist &amp; Pins
          </button>
          <button type="button" className={`card-tab ${wireLeftTab === 'outliner' ? 'is-active' : ''}`} onClick={() => setWireLeftTab('outliner')}>
            <Icon name="layers" size={14} /> Outliner
          </button>
          <button type="button" className="card-collapse" onClick={() => setLeftOpen(false)} title="Collapse panel" aria-label="Collapse panel">
            <Icon name="chevronLeft" size={14} />
          </button>
        </div>
        {wireLeftTab === 'netlist' ? (
          <NetlistPanel
            doc={doc}
            catalog={catalog}
            selectedNetId={selectedNetId}
            onSelectNet={(nid) => {
              setSelectedNetId(nid);
              setRightTab('inspector');
              const net = doc.nets[nid];
              if (net?.connections[0]) setSelectedId(net.connections[0].componentId);
            }}
            onSelectComponent={setSelectedId}
            onFocusPin={(ref) => {
              setSelectedId(ref.componentId);
              setFocusPin({ ...ref, nonce: Date.now() });
            }}
            filter={netFilter}
            onFilter={setNetFilter}
            onCollapse={() => setLeftOpen(false)}
          />
        ) : (
          <OutlinerContent
            catalog={catalog}
            doc={doc}
            leftTab="outliner"
            onLeftTab={() => setWireLeftTab('netlist')}
            catQuery={catQuery}
            onCatQuery={setCatQuery}
            catCategory={catCategory}
            onCatCategory={setCatCategory}
            onAddPart={addPart}
            onDragPartStart={onDragPartStart}
            onGenerateStl={() => openExportKit('stl')}
            readOnly={readOnly || viewerReadOnly}
            selectedId={selectedId}
            onSelect={handleSceneSelect}
            hiddenIds={hiddenIds}
            onToggleHidden={toggleHidden}
            onToggleLock={toggleLock}
            faultComponents={faultComponents}
            onSelectNet={(nid) => {
              setSelectedNetId(nid);
              setRightTab('inspector');
            }}
            onCollapse={() => setLeftOpen(false)}
            onDelete={deleteSelected}
            onRename={(id, label) => updateDoc((d) => { if (d.components[id]) d.components[id].label = label; return d; })}
            cadItems={cadItems}
            selectedCadKind={selectedCadKind}
            onSelectCad={(kind) => { setSelectedCadKind(kind); setSelectedId(null); setRightOpen(true); setRightTab('inspector'); }}
            onDeleteCad={deleteCadPart}
            onToggleCadVisible={toggleCadVisible}
            cadHidden={cadHidden}
          />
        )}
      </div>
    ) : (
      <div className="float-left">
        <PartsPanel
          catalog={catalog}
          doc={doc}
          leftTab={leftTab}
          onLeftTab={setLeftTab}
          catQuery={catQuery}
          onCatQuery={setCatQuery}
          catCategory={catCategory}
          onCatCategory={setCatCategory}
          onAddPart={addPart}
          onDragPartStart={onDragPartStart}
          onGenerateStl={() => openExportKit('stl')}
          readOnly={readOnly || viewerReadOnly}
          selectedId={selectedId}
          onSelect={handleSceneSelect}
          hiddenIds={hiddenIds}
          onToggleHidden={toggleHidden}
          onToggleLock={toggleLock}
          faultComponents={faultComponents}
          onSelectNet={(nid) => {
            setSelectedNetId(nid);
            changeMode('wire');
            setRightTab('inspector');
          }}
          onCollapse={() => setLeftOpen(false)}
          onDelete={deleteSelected}
          searchRef={partsSearchRef}
          onRename={(id, label) => updateDoc((d) => { if (d.components[id]) d.components[id].label = label; return d; })}
          onAddCad={addCadPart}
          cadItems={cadItems}
          selectedCadKind={selectedCadKind}
          onSelectCad={(kind) => { setSelectedCadKind(kind); setSelectedId(null); setRightOpen(true); setRightTab('inspector'); }}
          onDeleteCad={deleteCadPart}
          onToggleCadVisible={toggleCadVisible}
          cadHidden={cadHidden}
        />
      </div>
    );

  const rightPanel =
    rightTab === 'agent' ? (
      <ErrorBoundary label="AI Agent" resetKeys={[doc.id]}>
        <AgentPanel {...agentPanelProps} onCollapse={() => setRightOpen(false)} />
      </ErrorBoundary>
    ) : mode === 'wire' ? (
      <NetInspector
        doc={doc}
        catalog={catalog}
        selectedNetId={selectedNetId}
        verifyRes={verifyRes}
        onAutoComplete={autoCompleteNetlist}
        onRecolorNet={(netId, hex) => {
          updateDoc((d) => {
            for (const w of Object.values(d.wires)) if (w.netId === netId) w.color = hex;
            return d;
          });
        }}
        onDeleteNet={(netId) => {
          updateDoc((d) => {
            delete d.nets[netId];
            for (const [wid, w] of Object.entries(d.wires)) if (w.netId === netId) delete d.wires[wid];
            return d;
          });
          setSelectedNetId(null);
          toast('Net and attached wires deleted.');
        }}
        onCollapse={() => setRightOpen(false)}
      />
    ) : (
      <InspectorPanel
        doc={doc}
        catalog={catalog}
        selectedId={selectedId}
        readOnly={readOnly || viewerReadOnly}
        units={units}
        onMove={moveSelected}
        onDelete={deleteSelected}
        onAutoWire={autoWireSelected}
        onConnectPin={handlePinAction}
        onDisconnectPin={(ref) => {
          updateDoc((d) => disconnectPin(d, ref));
          setPendingPin(null);
        }}
        pendingPin={pendingPin}
        onCollapse={() => setRightOpen(false)}
        onRotate={rotateSelectedEuler}
        onDropToFloor={dropSelectedToFloor}
        onSnapSurface={snapSelectedToSurface}
        onResetOrientation={resetSelectedOrientation}
        multiCount={selectionIds.length}
        onAlign={alignSelected}
        onMirror={mirrorSelected}
        onDuplicate={duplicateSelected}
        selectedCad={selectedCadItem}
        cadOptions={selectedCadItem ? { ...defaultCadOptions(selectedCadItem.kind), ...(selectedCadItem.options ?? {}) } : undefined}
        onCadOption={(patch) => selectedCadKind && updateCadOption(selectedCadKind, patch)}
        onRegenerateCad={() => selectedCadKind && regenerateCad(selectedCadKind)}
        onDeleteCad={() => selectedCadKind && deleteCadPart(selectedCadKind)}
      />
    );

  // ── Desktop workspace ──────────────────────────────────────────────────────
  const desktopWorkspace = (
    <div className="ws">
      <TopBar
        doc={doc}
        mode={mode}
        onMode={changeMode}
        saveState={saveState}
        errorCount={errorCount}
        warningCount={warningCount}
        onFaultClick={() => setShowDiagnostics(true)}
        engine={engine}
        readOnly={readOnly}
        collabStatus={collabStatus}
        peers={peers}
        fileMenuOpen={fileMenuOpen}
        onFileMenu={setFileMenuOpen}
        onProjectName={(name) => updateDocSilent((d) => ((d.meta.name = name), d))}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onExport={() => openExportKit()}
        onShare={() => void shareProjectAction()}
        onClassroom={() => void openClassroom()}
        menu={fileMenu}
        simEngine={simEngine}
        rlBackend={rlBackend}
        busy={busy}
        user={user}
        onProfile={openProfile}
        onChat={openChatDrawer}
        unreadCount={chatUnread}
      />

      {(error || saveError) && (
        <div className="error-bar" role="alert">
          <Icon name="warning" size={14} />
          <span>{saveError ?? error}</span>
          {saveError && (
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                saveRetryCountRef.current = 0;
                setSaveRetryTick((n) => n + 1);
              }}
            >
              Retry save
            </button>
          )}
          <button
            type="button"
            className="mini-icon"
            onClick={() => {
              if (saveError) setSaveError(null);
              else setError(null);
            }}
            aria-label="Dismiss error"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      )}

      {mode === 'code' ? (
        <ErrorBoundary label="Code IDE" resetKeys={[doc.id, mode]}>
          <Suspense fallback={<div className="loading-screen"><div className="loading-sub">Loading Code IDE…</div></div>}>
            <CodeIDE
              key={doc.id}
              doc={previewDoc ?? doc}
              catalog={catalog}
              readOnly={isReadOnly || viewPreviewing}
              pendingOpenFile={pendingOpenFile}
              onPendingOpenFileConsumed={consumePendingOpenFile}
              compileRes={compileRes}
              busy={busy}
              flashStatus={flashStatus}
              proposal={legacyProposal}
              agentLog={agentLog}
              agentBusy={agentBusy}
              agentError={agentError}
              previewProposal={previewProposal}
              previewing={viewPreviewing}
              sceneDoc={sceneDoc}
              simEngine={simEngine}
              debugSession={debugSession}
              agentPanel={
                <ErrorBoundary label="AI Agent" resetKeys={[doc.id, mode]}>
                  <AgentPanel {...agentPanelProps} showHeader={false} className="is-ide-agent" />
                </ErrorBoundary>
              }
              onSetDebugSession={setDebugSession}
              onCompile={() => runCompile()}
              onFlash={() => void flashFirmware()}
              onDownload={() => void downloadCompiled()}
              onOpenExport={() => openExportKit()}
              onAskAi={(prompt) => {
                void runAgentWith(doc, prompt);
              }}
              onAcceptProposal={() => void acceptProposalAction()}
              onRejectProposal={() => void rejectProposalAction()}
              onPreviewProposal={setPreviewProposal}
              onRunInSim={() => changeMode('simulate')}
              onToast={toast}
              onDocChange={(fn, opts) => {
                if (viewPreviewing) return;
                if (opts?.history === false) updateDocSilent(fn);
                else updateDoc(fn);
              }}
              collab={collabStatus === 'online' && collabRef.current ? { ydoc: collabRef.current.getYDoc(), awareness: collabRef.current.getAwareness() } : null}
              onPresenceFile={(path) => collabRef.current?.setPresence({ activeFile: path })}
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <div
          className={`ws-stage mode-${mode}`}
          style={{
            ['--left-w' as string]: mode !== 'simulate' && leftOpen ? '318px' : '0px',
            ['--right-w' as string]: rightOpen ? (rightTab === 'agent' ? '386px' : '338px') : '0px',
            ['--tele-bottom' as string]: telemetryOpen ? (isNarrow ? '372px' : '246px') : '16px',
          }}
        >
          <div className="dot-grid" />
          <div className="scene-layer">
            {mode === 'simulate' ? (
              <ErrorBoundary label="Simulation Arena" resetKeys={[doc.id, mode]}>
                <SimArena
                  engine={simEngine}
                  cameraMode={cameraMode}
                  cadPreviews={cadPreviews}
                  selectedComponentId={selectedId}
                  onSelectComponent={(id) => setSelectedId(id)}
                />
              </ErrorBoundary>
            ) : mode === 'wire' ? (
              <ErrorBoundary label="2D Schematic" resetKeys={[doc.id, mode]}>
                <Wire2D
                  doc={sceneDoc}
                  catalog={catalog}
                  readOnly={isReadOnly || viewPreviewing}
                  selectedId={viewPreviewing ? null : selectedId}
                  selectedNetId={selectedNetId}
                  pendingPin={viewPreviewing || isReadOnly ? null : pendingPin}
                  tool={activeTool}
                  snapOn={snapOn}
                  wireColorId={wireColorId}
                  wireSnap={wireSnap}
                  wireOrthogonal={wireOrthogonal}
                  wireAutoRoute={wireAutoRoute}
                  focusPin={focusPin}
                  fitRequest={wireFitRequest}
                  leftInset={leftOpen ? 346 : 24}
                  rightInset={rightOpen ? 366 : 24}
                  onSelectComponent={(id) => {
                    if (!viewPreviewing) setSelectedId(id);
                  }}
                  onSelectNet={(nid) => {
                    setSelectedNetId(nid);
                    if (nid) setRightTab('inspector');
                  }}
                  onPinClick={(ref, waypoints) => {
                    if (!viewPreviewing && !isReadOnly) handlePinAction(ref, waypoints);
                  }}
                  onQuickConnect={(a, b) => {
                    if (!viewPreviewing && !isReadOnly) connectPinPair(a, b);
                  }}
                  onAutoWire={autoWireSelected}
                  onCommitDoc={(fn) => updateDoc(fn)}
                  onCancelPending={() => setPendingPin(null)}
                  onToast={toast}
                  remoteCursors={peers.filter((p) => p.cursor && p.userId !== user?.id).map((p) => ({ id: p.id, name: p.name, color: p.color, x: p.cursor!.x, y: p.cursor!.y }))}
                  onCursorMove={(pt) => collabRef.current?.setCursor(pt)}
                />
              </ErrorBoundary>
            ) : (
              <ErrorBoundary label="3D Workbench" resetKeys={[doc.id, mode]}>
                <Scene3D
                  doc={sceneDoc}
                  catalog={catalog}
                  selectedId={viewPreviewing ? null : selectedId}
                  onSelect={handleSceneSelect}
                  pendingPin={viewPreviewing || isReadOnly ? null : pendingPin}
                  onPinClick={(ref) => {
                    if (!viewPreviewing && !isReadOnly) handlePinAction(ref);
                  }}
                  ghost={viewPreviewing}
                  readOnly={isReadOnly || viewPreviewing}
                  activeTool={activeTool}
                  snapOn={snapOn}
                  layers={layers}
                  cadPreviews={cadPreviews}
                  collisions={viewPreviewing ? [] : collisions}
                  viewCommand={viewCommand}
                  frameRequest={frameRequest}
                  onTransform={handleSceneTransform}
                  onRequestFrame={() => setFrameRequest((n) => n + 1)}
                  assemblyState={mode === 'design' && assemblyOpen ? assemblyState : null}
                  rigViewMode={rigViewMode}
                  remoteEditors={peers.filter((p) => p.selection && p.userId !== user?.id).map((p) => ({ id: p.id, name: p.name, color: p.color, selection: p.selection }))}
                />
              </ErrorBoundary>
            )}
          </div>

          {mode === 'wire' && (
            <div className="wire-mode-chip">
              <Icon name="wire" size={13} /> WIRE MODE
              <button
                type="button"
                className="chip-btn"
                title="Neatly lay out all parts left-to-right by signal flow without touching 3D placement"
                onClick={() => {
                  if (readOnly) return;
                  updateDoc((d) => autoArrange2D(d, catalog));
                  setWireFitRequest((n) => n + 1);
                  toast('Auto-arranged 2D layout by signal flow (3D placement unchanged).');
                }}
              >
                Auto-Arrange 2D
              </button>
            </div>
          )}

          {pendingPin && !viewPreviewing && mode !== 'wire' && (
            <div className="canvas-banner is-orange">
              <Icon name="wire" size={14} /> Wiring from <b className="mono">{pendingPin.componentId}.{pendingPin.pinId}</b> — click another pin in 3D or the Inspector
              <button type="button" className="mini-btn" onClick={() => setPendingPin(null)}>
                Cancel (Esc)
              </button>
            </div>
          )}
          {viewPreviewing && (
            <div className="canvas-banner is-orange">
              <Icon name="sparkles" size={14} />{' '}
              {previewing
                ? 'Previewing AI proposal — staged changes are shown, not applied yet'
                : 'Agent is working — live preview of staged changes (not applied yet)'}
            </div>
          )}

          {mode === 'design' && (
            <>
              <div className="canvas-topright">
                <OrientationGizmo onView={(view) => setViewCommand({ view, nonce: Date.now() })} />
                <LayersCard layers={layers} onChange={(patch) => setLayers((l) => ({ ...l, ...patch }))} />
              </div>
              <div className="design-toolbar">
                <span className="tb-count">{selectionIds.length > 1 ? `${selectionIds.length} selected` : selectionIds.length === 1 ? '1 selected' : 'No selection'}</span>
                <button type="button" onClick={dropSelectedToFloor} disabled={readOnly || selectionIds.length === 0} title="Drop to floor (D)">Drop to Floor</button>
                <button type="button" onClick={() => setFrameRequest((n) => n + 1)} title="Frame selected or all (F)">{selectedId ? 'Frame' : 'Frame All'}</button>
                {selectionIds.length > 1 && (
                  <>
                    <span className="tb-sep" />
                    <button type="button" onClick={() => alignSelected('left')} disabled={readOnly}>Align Left</button>
                    <button type="button" onClick={() => alignSelected('centerX')} disabled={readOnly}>Center</button>
                    <button type="button" onClick={() => alignSelected('right')} disabled={readOnly}>Right</button>
                    <button type="button" onClick={() => alignSelected('front')} disabled={readOnly}>Front</button>
                    <button type="button" onClick={() => alignSelected('back')} disabled={readOnly}>Back</button>
                  </>
                )}
                <span className="tb-sep" />
                <button type="button" onClick={mirrorSelected} disabled={readOnly || selectionIds.length === 0} title="Mirror left ↔ right">Mirror</button>
                <button type="button" onClick={duplicateSelected} disabled={readOnly || selectionIds.length === 0} title="Duplicate (Ctrl+D)">Duplicate</button>
                <button type="button" onClick={resetSelectedOrientation} disabled={readOnly || selectionIds.length === 0}>Reset Rot</button>
                <span className="tb-sep" />
                <button type="button" onClick={() => selectedId && rotateSelectedAxis(1, 90)} disabled={readOnly || !selectedId}>Rotate 90°</button>
                <button type="button" onClick={addCadPart.bind(null, 'plate')} disabled={readOnly} title="Add parametric baseplate">+ Baseplate</button>
                <button type="button" onClick={addCadPart.bind(null, 'enclosure')} disabled={readOnly} title="Add parametric enclosure">+ Enclosure</button>
                <span className="tb-sep" />
                <button
                  type="button"
                  className={`assembly-toggle-btn ${assemblyOpen ? 'is-active' : ''}`}
                  onClick={() => setAssemblyOpen((open) => !open)}
                  aria-pressed={assemblyOpen}
                  data-testid="assembly-toggle-btn"
                  title="Exploded Assembly View & Cutaway Plane"
                >
                  Assembly
                </button>
                {activeRigType && (
                  <>
                    <span className="tb-sep" />
                    <div className="rig-view-toggle" role="tablist" aria-label="3D Design View" data-testid="rig-view-toggle">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={rigViewMode === 'assembled'}
                        className={rigViewMode === 'assembled' ? 'is-active' : ''}
                        data-testid="rig-view-assembled"
                        onClick={() => setRigViewMode('assembled')}
                        title="Assembled 3D model matching Simulate Mode"
                      >
                        Assembled
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={rigViewMode === 'electronics'}
                        className={rigViewMode === 'electronics' ? 'is-active' : ''}
                        data-testid="rig-view-electronics"
                        onClick={() => setRigViewMode('electronics')}
                        title="Inspect and edit individual flat electronics & wires"
                      >
                        Electronics
                      </button>
                    </div>
                  </>
                )}
              </div>
              {assemblyOpen && (
                <div className="assembly-overlay">
                  <ErrorBoundary label="Assembly Panel" resetKeys={[doc.id]} onReset={() => setAssemblyOpen(false)}>
                    <Suspense fallback={<div className="assembly-panel"><div className="empty-note">Loading Assembly…</div></div>}>
                      <AssemblyPanel
                        state={assemblyState}
                        onChange={setAssemblyState}
                        steps={assemblySteps}
                        onClose={() => {
                          setAssemblyOpen(false);
                          setAssemblyState((prev) => (prev.playing ? { ...prev, playing: false } : prev));
                        }}
                      />
                    </Suspense>
                  </ErrorBoundary>
                </div>
              )}
              {collisionText && (
                <div className="collision-banner" role="status">
                  <Icon name="warning" size={14} /> {collisionText}
                </div>
              )}
              {activeTool === 'wire' && !pendingPin && (
                <div className="design-tool-hint">3D Wire Tool — click a pin on any component, then click its destination pin</div>
              )}
              {activeTool === 'measure' && !pendingPin && (
                <div className="design-tool-hint">Measure tool — click two points or pins to read exact mm distance (Esc clears)</div>
              )}
            </>
          )}

          {!readOnly && mode !== 'simulate' && leftOpen && leftPanel}
          {!leftOpen && mode !== 'simulate' && !readOnly && (
            <button type="button" className="panel-reopen left" onClick={() => setLeftOpen(true)} title="Open left panel">
              <Icon name="panelLeft" size={16} />
            </button>
          )}

          {rightOpen ? (
            <aside className={`side-card right-card float-right ${rightTab === 'agent' ? 'is-agent' : ''}`}>
              <div className="card-tabs">
                {mode === 'wire' ? (
                  <>
                    <button type="button" className={`card-tab ${rightTab === 'inspector' ? 'is-active' : ''}`} onClick={() => setRightTab('inspector')}>
                      <Icon name="info" size={14} /> Inspector
                    </button>
                    <button type="button" className={`card-tab ${rightTab === 'agent' ? 'is-active' : ''}`} onClick={() => setRightTab('agent')}>
                      <Icon name="sparkles" size={14} /> AI Assistant
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={`card-tab ${rightTab === 'agent' ? 'is-active' : ''}`} onClick={() => setRightTab('agent')}>
                      <Icon name="sparkles" size={14} /> AI Agent
                    </button>
                    <button type="button" className={`card-tab ${rightTab === 'inspector' ? 'is-active' : ''}`} onClick={() => setRightTab('inspector')}>
                      <Icon name="info" size={14} /> Inspector
                    </button>
                  </>
                )}
                <button type="button" className="card-collapse" onClick={() => setRightOpen(false)} title="Collapse panel" aria-label="Collapse panel">
                  <Icon name="chevronRight" size={14} />
                </button>
              </div>
              {rightPanel}
            </aside>
          ) : (
            <button type="button" className="panel-reopen right" onClick={() => setRightOpen(true)} title="Open AI / Inspector panel">
              <Icon name="panelRight" size={16} />
            </button>
          )}

          {mode !== 'simulate' && (
            <div className="dock-stack">
              {mode === 'wire' && (
                <WireToolBar
                  colorId={wireColorId}
                  onColor={setWireColorId}
                  snapOn={wireSnap}
                  onSnap={setWireSnap}
                  orthogonal={wireOrthogonal}
                  onOrthogonal={setWireOrthogonal}
                  autoRoute={wireAutoRoute}
                  onAutoRoute={(v) => {
                    setWireAutoRoute(v);
                    if (v && doc && !readOnly) {
                      updateDoc((d) => {
                        for (const w of Object.values(d.wires)) delete w.waypoints;
                        return d;
                      });
                      toast('Auto-Route enabled — all wires routed orthogonally around component footprints.');
                    }
                  }}
                />
              )}
              <ToolDock
                tool={activeTool}
                onTool={setTool}
                snapOn={snapOn}
                onSnap={setSnapOn}
                onDelete={deleteSelected}
              />
            </div>
          )}

          {mode === 'simulate' && (
            <>
              <ErrorBoundary label="Simulation Layer" resetKeys={[doc.id, simSubMode]}>
                <Suspense fallback={null}>
                  <SimulateLayer
                    doc={doc}
                    catalog={catalog}
                    engine={simEngine}
                    subMode={simSubMode}
                    onSubMode={setSimSubMode}
                    rlBackend={rlBackend}
                    rl={rl}
                    cameraMode={cameraMode}
                    onCameraMode={setCameraMode}
                    onToast={toast}
                    verified={!!user?.verifiedEmail}
                    onRequireAuth={(reason) => {
                      requireVerified(reason, () => {});
                      return !!user?.verifiedEmail;
                    }}
                    selectedComponentId={selectedId}
                    onSelectComponent={setSelectedId}
                    onSaveTestScript={(path, content) => {
                      if (isReadOnly) return;
                      updateDoc((d) => {
                        d.firmware.files[path] = content;
                        return d;
                      });
                    }}
                    onOpenDesign={() => changeMode('design')}
                    onAskAgent={(promptText?: string) => {
                      focusAiCommand(promptText);
                    }}
                    onLoadExample={templates[0] ? () => void openTemplate(templates[0].id) : undefined}
                  />
                </Suspense>
              </ErrorBoundary>
              {Object.keys(doc?.components ?? {}).length > 0 && (
                <TelemetryDrawer
                  open={telemetryOpen}
                  onToggle={() => setTelemetryOpen(!telemetryOpen)}
                  title="Telemetry"
                  subtitle="MuJoCo WASM · 240 Hz · passive live monitor"
                >
                  <TelemetryPanel
                    engine={simEngine}
                    hilStatus={hilStatus}
                    hilConnected={hilConnected}
                    onHilConnect={() => void hilConnectAction()}
                    hilLines={hilLines}
                    hilFrame={hilFrame}
                    hilPortInfo={hilPortInfo}
                    onHilSend={(text) => void hilSendAction(text)}
                    onHilClear={() => setHilLines([])}
                    doc={doc}
                    catalog={catalog}
                    onSelectComponent={setSelectedId}
                  />
                </TelemetryDrawer>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  // ── Mobile workspace ───────────────────────────────────────────────────────
  const mobileWorkspace = (
    <MobileApp
      doc={doc}
      catalog={catalog}
      selectedId={selectedId}
      onSelect={setSelectedId}
      pendingPin={pendingPin}
      onPinClick={handlePinAction}
      previewing={viewPreviewing}
      sceneDoc={sceneDoc}
      ghost={viewPreviewing}
      readOnly={readOnly}
      mode={mode}
      onMode={changeMode}
      saveState={saveState}
      errorCount={errorCount}
      warningCount={warningCount}
      diagnostics={verifyRes?.diagnostics ?? []}
      onFaultClick={() => {
        if (mode !== 'simulate') changeMode('simulate');
        else setMobileTab('agent');
      }}
      onDashboard={goDashboard}
      mobileTab={mobileTab}
      onMobileTab={(t) => {
        if (t === 'export') openExportKit();
        else setMobileTab(t);
      }}
      onOpenExport={() => openExportKit()}
      catQuery={catQuery}
      onCatQuery={setCatQuery}
      catCategory={catCategory}
      onCatCategory={setCatCategory}
      onAddPart={addPart}
      onDragPartStart={onDragPartStart}
      onGenerateStl={() => openExportKit('stl')}
      onDelete={deleteSelected}
      onToggleLock={toggleLock}
      onToggleHidden={toggleHidden}
      hiddenIds={hiddenIds}
      faultComponents={faultComponents}
      verifyRes={verifyRes}
      selectedNetId={selectedNetId}
      onSelectNet={(nid) => {
        setSelectedNetId(nid);
        setRightTab('inspector');
      }}
      netFilter={netFilter}
      onNetFilter={setNetFilter}
      onAutoWire={autoWireSelected}
      onMove={moveSelected}
      onConnectPin={handlePinAction}
      onDisconnectPin={(ref) => {
        updateDoc((d) => disconnectPin(d, ref));
        setPendingPin(null);
      }}
      onAutoCompleteNetlist={autoCompleteNetlist}
      proposal={legacyProposal}
      agentPanelProps={agentPanelProps}
      agentLog={agentLog}
      busy={busy}
      agentBusy={agentBusy}
      agentError={agentError}
      dial={dial}
      onDial={setDial}
      messages={messages}
      prompt={agentPrompt}
      onPrompt={setAgentPrompt}
      onSend={(text) => sendAgentPrompt(text)}
      onExplain={explainPhysics}
      onFix={runAutoFix}
      onDeterministicFix={() => void deterministicRepair()}
      onAcceptProposal={() => void acceptProposalAction()}
      onRejectProposal={() => void rejectProposalAction()}
      previewProposal={previewProposal}
      onPreviewProposal={setPreviewProposal}
      onQuick={(q) => sendAgentPrompt(q)}
      onToast={toast}
      simEngine={simEngine}
      hilStatus={hilStatus}
      hilFrame={hilFrame}
      hilConnected={hilConnected}
      onHilConnect={() => void hilConnectAction()}
      compileRes={compileRes}
      flashStatus={flashStatus}
      onCompile={() => void runCompile()}
      onFlash={() => void flashFirmware()}
      onDownloadBinary={() => void downloadCompiled()}
      onEditFile={(name, content) => updateDocSilent((d) => ((d.firmware.files[name] = content), d))}
      onAskAi={(prompt) => {
        void runAgentWith(doc, prompt);
      }}
      menu={fileMenu}
      tool={activeTool}
      onTool={setTool}
      snapOn={snapOn}
      onSnap={setSnapOn}
      wireColorId={wireColorId}
      onWireColor={setWireColorId}
      wireSnap={wireSnap}
      wireOrthogonal={wireOrthogonal}
      wireAutoRoute={wireAutoRoute}
      onDocChange={(fn) => updateDoc(fn)}
      assemblyOpen={assemblyOpen}
      assemblyState={assemblyState}
      assemblySteps={assemblySteps}
      onAssemblyToggle={() => setAssemblyOpen((open) => !open)}
      onAssemblyChange={setAssemblyState}
      onAssemblyClose={() => {
        setAssemblyOpen(false);
        setAssemblyState((prev) => (prev.playing ? { ...prev, playing: false } : prev));
      }}
      onAskAgentPrompt={(promptText?: string) => focusAiCommand(promptText)}
    />
  );

  return (
    <div className="app-root">
      {isMobile ? mobileWorkspace : desktopWorkspace}

      {exportOpen && (
        <ErrorBoundary label="Export Kit" resetKeys={[doc.id, exportTab]} onReset={closeExportKit}>
          <Suspense fallback={<div className="modal-backdrop"><div className="modal modal-sm"><div className="empty-note">Loading Export Kit…</div></div></div>}>
            <ExportKit {...exportProps} />
          </Suspense>
        </ErrorBoundary>
      )}

      {commandPaletteOpen && (
        <ErrorBoundary label="Command Palette" onReset={() => setCommandPaletteOpen(false)}>
          <Suspense fallback={null}>
            <CommandPalette
              open={commandPaletteOpen}
              onClose={() => setCommandPaletteOpen(false)}
              commands={paletteCommands}
              pinnedIds={['ask-ai']}
              placeholder="Ask AI, switch mode, export, or jump to a command…"
              shortcutHint="Ctrl/⌘+K"
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {costDashboardOpen && (
        <div className="modal-backdrop cost-modal-backdrop" onClick={() => setCostDashboardOpen(false)}>
          <div
            className="modal cost-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Agent Cost and Usage Dashboard"
            data-testid="cost-dashboard-modal"
          >
            <div className="modal-head">
              <b>Agent Cost &amp; Usage</b>
              <button type="button" className="mini-icon" onClick={() => setCostDashboardOpen(false)} aria-label="Close cost dashboard">
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="cost-modal-body">
              <div className="cost-modal-controls">
                <label className="cost-budget-field" htmlFor="cost-budget-usd-input">
                  <span>Budget limit (USD)</span>
                  <input
                    id="cost-budget-usd-input"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="e.g. 5.00"
                    className="cost-budget-input"
                    data-testid="cost-budget-input"
                    aria-invalid={budgetError ? 'true' : undefined}
                    aria-describedby={budgetError ? 'cost-budget-error' : undefined}
                    value={budgetInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setBudgetInput(raw);
                      if (!raw.trim()) {
                        setBudgetError(null);
                        setBudgetUsd(null);
                        const res = saveAgentBudgetUsdResult(null);
                        if (!res.ok && res.error) toast(res.error);
                        return;
                      }
                      const parsed = Number(raw);
                      if (!Number.isFinite(parsed) || parsed < 0) {
                        setBudgetError('Budget must be > $0');
                        return;
                      }
                      if (parsed === 0) {
                        setBudgetError(null);
                        setBudgetUsd(null);
                        const res = saveAgentBudgetUsdResult(null);
                        if (!res.ok && res.error) toast(res.error);
                        return;
                      }
                      setBudgetError(null);
                      setBudgetUsd(parsed);
                      const res = saveAgentBudgetUsdResult(parsed);
                      if (!res.ok && res.error) toast(res.error);
                    }}
                  />
                  {budgetError && (
                    <span id="cost-budget-error" className="cost-budget-error" role="alert" data-testid="cost-budget-error">
                      {budgetError}
                    </span>
                  )}
                </label>
                <div className="cost-modal-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    disabled={usageRecords.length === 0}
                    onClick={() => {
                      clearAgentUsage();
                      setUsageRecords([]);
                      const storageErr = getLastAgentUsageStorageError();
                      toast(storageErr ?? 'Cleared stored agent usage history.');
                    }}
                    data-testid="cost-clear-btn"
                  >
                    Clear Usage
                  </button>
                </div>
              </div>
              <ErrorBoundary label="Cost Dashboard" onReset={() => setCostDashboardOpen(false)}>
                <Suspense fallback={<div className="empty-note">Loading Cost Dashboard…</div>}>
                  <CostDashboard records={usageRecords} budgetUsd={budgetUsd} />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        </div>
      )}

      {renderAuxModals()}
      {dragGhostNode}
      {toastNode}
    </div>
  );

  // ── Auxiliary modals (share, classroom, projects, shortcuts, preferences) ──
  function renderAuxModals() {
    return (
      <>
        {showDiagnostics && (
          <div className="modal-backdrop" onClick={() => setShowDiagnostics(false)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Fault Diagnostics · {errorCount} errors · {warningCount} warnings</b>
                <button type="button" className="mini-icon" onClick={() => setShowDiagnostics(false)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="diag-modal-list">
                {(verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d, i) => (
                  <button
                    key={`${d.code}-${i}`}
                    type="button"
                    className={`diag-modal-row is-${d.severity}`}
                    onClick={() => {
                      const anchor = d.anchors?.find((a) => a.componentId)?.componentId;
                      if (anchor) {
                        setSelectedId(anchor);
                        setSelectedCadKind(null);
                        setRightOpen(true);
                        setRightTab('inspector');
                        if (mode === 'wire') setFocusPin({ componentId: anchor, pinId: d.anchors?.find((a) => a.componentId === anchor)?.pinId ?? '', nonce: Date.now() });
                        else setFrameRequest((n) => n + 1);
                      }
                      setShowDiagnostics(false);
                    }}
                  >
                    <span className={`diag-sev is-${d.severity}`}>{d.severity.toUpperCase()}</span>
                    <span className="diag-modal-text">
                      <b>{d.title}</b>
                      <span>{d.message}</span>
                    </span>
                    <span className="mono muted">{d.code}</span>
                  </button>
                ))}
                {(verifyRes?.diagnostics ?? []).filter((d) => d.severity !== 'info').length === 0 && (
                  <div className="empty-note">No faults detected — all deterministic checks pass.</div>
                )}
              </div>
            </div>
          </div>
        )}
        <AuthModal
          open={authOpen}
          reason={authReason}
          migrateProject={doc && doc.meta.ownerId === 'local' && !readOnly && !shareToken ? doc : undefined}
          claimProjectId={doc && doc.meta.ownerId !== 'local' ? doc.id : undefined}
          onClose={() => { setAuthOpen(false); pendingActionRef.current = null; }}
          onVerified={(u, migratedId) => void handleVerified(u, migratedId)}
        />
        {shareOpen && doc && user && (
          <ShareModal
            doc={doc}
            user={user}
            onClose={() => setShareOpen(false)}
            onToast={toast}
            onSignIn={() => {
              setShareOpen(false);
              setAuthReason('Sign in with Google to save this project to the cloud and create invite links.');
              pendingActionRef.current = () => setShareOpen(true);
              setAuthOpen(true);
            }}
          />
        )}
        {accountOpen && user?.verifiedEmail && (
          <div className="modal-backdrop" onClick={() => setAccountOpen(false)}>
            <div className="modal modal-sm account-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Account</b>
                <button type="button" className="mini-icon" onClick={() => setAccountOpen(false)} aria-label="Close"><Icon name="x" size={16} /></button>
              </div>
              <div className="account-info">
                <span className="profile-avatar is-verified">{user.name?.slice(0, 1).toUpperCase() ?? 'U'}</span>
                <div>
                  <b>{user.email}</b>
                  <span className="pill is-ok">Google account</span>
                  <div className="muted small">Cloud sync + multiplayer + team chat/commits + RL Studio enabled.</div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-outline full-btn"
                onClick={async () => {
                  try {
                    await authApi.logout();
                  } catch (e) {
                    const msg = e instanceof Error ? e.message : String(e);
                    toast(`Sign out failed: ${msg}`);
                    return;
                  }
                  collabRef.current?.close();
                  collabRef.current = null;
                  setUser({ id: 'local', email: null, name: 'Guest', verifiedEmail: false, isAnonymous: true, createdAt: new Date().toISOString() });
                  setClientGuestMode(true);
                  setAccountOpen(false);
                  setChatOpen(false);
                  toast('Signed out — local guest mode active.');
                }}
              >
                Sign out
              </button>
            </div>
          </div>
        )}
        {chatOpen && doc && user && (
          <TeamChatDrawer
            open={chatOpen}
            doc={doc}
            user={user}
            role={myRole}
            peers={peers}
            events={collabEvents}
            onClose={closeChatDrawer}
            onJump={(target) => {
              if (target.kind === 'component') {
                setSelectedId(target.id);
                changeMode('design');
              } else if (target.kind === 'net') {
                setSelectedNetId(target.id);
                changeMode('wire');
              } else if (target.kind === 'file') {
                setPendingOpenFile(target.id);
                changeMode('code');
              } else if (target.kind === 'rl') {
                changeMode('simulate');
                setSimSubMode('rl');
              }
            }}
            onRestored={(project) => {
              replaceDocWithHistory(project);
              lastSavedRef.current = JSON.stringify(project);
            }}
            onToast={toast}
            onTyping={(typing) => collabRef.current?.setPresence({ typing })}
          />
        )}
        {shareLink && (
          <div className="modal-backdrop" onClick={() => setShareLink(null)}>
            <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Read-only share link</b>
                <button type="button" className="mini-icon" onClick={() => setShareLink(null)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <p className="muted small">Anyone with this link can view the 3D scene, checks, firmware and BOM in read-only mode.</p>
              <div className="share-row">
                <input readOnly value={shareLink} onFocus={(e) => e.target.select()} />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(shareLink).catch(() => {});
                    toast('Link copied.');
                  }}
                >
                  Copy
                </button>
                <a className="btn btn-outline btn-sm" href={shareLink} target="_blank" rel="noreferrer">
                  Open ↗
                </a>
              </div>
            </div>
          </div>
        )}

        {modal === 'projects' && (
          <div className="modal-backdrop" onClick={() => setModal(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Open Project</b>
                <button type="button" className="mini-icon" onClick={() => setModal(null)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="project-list">
                {recent.length === 0 && <div className="empty-note">No saved projects yet.</div>}
                {recent.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="project-row"
                    onClick={() => {
                      setModal(null);
                      void openProject(p.id);
                    }}
                  >
                    <span className="project-row-icon">
                      <Icon name="folder" size={16} />
                    </span>
                    <span className="project-row-text">
                      <b>{p.name}</b>
                      <em className="mono">
                        {p.components} parts · edited {timeAgo(p.updatedAt)} · {p.errors ? `${p.errors} faults` : '0 faults'}
                      </em>
                    </span>
                    <Icon name="chevronRight" size={15} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {modal === 'shortcuts' && (
          <div className="modal-backdrop" onClick={() => setModal(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Keyboard Shortcuts</b>
                <button type="button" className="mini-icon" onClick={() => setModal(null)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="shortcuts-grid">
                {[
                  ['V', 'Select / Orbit'],
                  ['G', 'Move (arrow keys nudge 5 mm)'],
                  ['R', 'Rotate'],
                  ['W', 'Wire mode'],
                  ['M', 'Measure'],
                  ['X / Del', 'Delete selected part'],
                  ['F', 'Fit all (camera hint)'],
                  ['Space', 'Play / pause simulation'],
                  ['/', 'Focus part search'],
                  ['Ctrl/⌘ + K', 'AI quick command'],
                  ['Ctrl/⌘ + Z', 'Undo'],
                  ['Ctrl/⌘ + Shift + Z', 'Redo'],
                  ['Ctrl/⌘ + \\', 'Toggle sidebars for fullscreen canvas'],
                  ['Esc', 'Cancel wiring / close menu'],
                ].map(([k, d]) => (
                  <div key={k} className="shortcut-row">
                    <Kbd>{k}</Kbd>
                    <span>{d}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {modal === 'preferences' && (
          <div className="modal-backdrop" onClick={() => setModal(null)}>
            <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Preferences</b>
                <button type="button" className="mini-icon" onClick={() => setModal(null)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="pref-row">
                <div>
                  <b>Units</b>
                  <span className="muted small">Used for transform inputs and CAD readouts.</span>
                </div>
                <div className="pref-seg">
                  <button type="button" className={units === 'metric' ? 'is-active' : ''} onClick={() => { setUnits('metric'); safeLocalStorageSet('breadbox-units', 'metric'); }}>
                    Metric (mm)
                  </button>
                  <button type="button" className={units === 'imperial' ? 'is-active' : ''} onClick={() => { setUnits('imperial'); safeLocalStorageSet('breadbox-units', 'imperial'); }}>
                    Imperial (in)
                  </button>
                </div>
              </div>
              <div className="pref-row">
                <div>
                  <b>AI backend</b>
                  <span className="muted small">Fireworks · {health?.fireworks?.configured ? String(health.fireworks.model).split('/').pop() : 'not configured'}</span>
                </div>
                <span className={`pill ${health?.fireworks?.configured ? 'is-ok' : 'is-bad'}`}>{health?.fireworks?.configured ? 'Connected' : 'Offline'}</span>
              </div>
              <div className="pref-row">
                <div>
                  <b>Runtimes</b>
                  <span className="muted small">AVR (avr8js) · RP2040 (rp2040js) · ESP32 (QEMU)</span>
                </div>
                <span className="pill is-ok">
                  {['avr', 'rp2040', 'esp32Qemu'].filter((k) => health?.runtimes?.[k]).length}/3 ready
                </span>
              </div>
              <div className="pref-row">
                <div>
                  <b>Theme</b>
                  <span className="muted small">Tactile Hardware — light workbench chrome.</span>
                </div>
                <span className="pill">Light</span>
              </div>
            </div>
          </div>
        )}

        {showClassroom && (
          <div className="modal-backdrop" onClick={() => setShowClassroom(false)}>
            <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <b>Classroom</b>
                <button type="button" className="mini-icon" onClick={() => setShowClassroom(false)} aria-label="Close">
                  <Icon name="x" size={16} />
                </button>
              </div>
              {classroomError && <div className="mini-diag error">{classroomError}</div>}
              {!classroom ? (
                <div className="empty-note">Loading classroom…</div>
              ) : (
                <>
                  <div className="proposal-section-title">Assignments</div>
                  <div className="assignment-grid">
                    {classroom.assignments.map((a) => (
                      <div key={a.id} className="assignment-card">
                        <div className="assignment-title">{a.title}</div>
                        <div className="muted small">Due {a.dueDate}</div>
                        <p className="small">{a.description}</p>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            setShowClassroom(false);
                            void openTemplate(a.templateId);
                          }}
                        >
                          Start from template
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="proposal-section-title">Student projects</div>
                  <table className="bom-table classroom-table">
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th>Parts</th>
                        <th>Checks</th>
                        <th>Comments</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {classroom.projects.length === 0 && (
                        <tr>
                          <td colSpan={5} className="empty-note">No student projects yet.</td>
                        </tr>
                      )}
                      {classroom.projects.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <div>{p.name}</div>
                            <div className="muted small">{new Date(p.updatedAt).toLocaleString()}</div>
                          </td>
                          <td>{p.components}</td>
                          <td>
                            <span className={p.errors > 0 ? 'bad-text' : 'ok-text'}>{p.errors} err</span> ·{' '}
                            <span className={p.warnings > 0 ? 'warn-text' : 'ok-text'}>{p.warnings} warn</span>
                          </td>
                          <td>{p.comments}</td>
                          <td className="classroom-actions">
                            <button type="button" className="btn btn-outline btn-xs" onClick={() => void openProjectFromClassroom(p.id)}>
                              Open
                            </button>
                            <button type="button" className="btn btn-outline btn-xs" onClick={() => void loadComments(p.id)}>
                              Comments
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {commentsFor && (
                    <div className="comments-panel">
                      <div className="proposal-section-title">Comments · {classroom.projects.find((p) => p.id === commentsFor)?.name}</div>
                      {comments.length === 0 && <div className="muted small">No comments yet.</div>}
                      {comments.map((c) => (
                        <div key={c.id} className="comment-row">
                          <b>{c.author}</b> <span className="muted small">{new Date(c.createdAt).toLocaleString()}</span>
                          <div>{c.text}</div>
                        </div>
                      ))}
                      <div className="comment-form">
                        <input placeholder="Your name" value={commentAuthor} onChange={(e) => setCommentAuthor(e.target.value)} style={{ width: 110 }} />
                        <input
                          placeholder="Leave feedback for the student…"
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && void submitComment()}
                        />
                        <button type="button" className="btn btn-primary btn-xs" onClick={() => void submitComment()} disabled={!commentText.trim()}>
                          Post
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </>
    );
  }
}

function PartGlyphSmall({ part }: { part: Part }) {
  return (
    <span className="drag-ghost-art" style={{ background: part.shape?.color ?? '#7d8fa3' }}>
      <Icon name={categoryIcon(part.category)} size={18} />
    </span>
  );
}


// keep some helpers referenced for type-only imports used in other modules
export type { CadResponse, TemplateSummary, Part, BomItem, Diagnostic };
