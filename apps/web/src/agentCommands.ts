// SPDX-License-Identifier: AGPL-3.0-only
//
// OpenCode-style slash command definitions, parser/executor helpers, usage
// aggregation and conversation compaction helpers for the agent composer.
import type { AgentEvent, AgentMode, AgentSessionRecord, StagedProposal } from './agentTypes';
import type { SkillLibraryEntry } from './agentApi';

export type SlashCommandName = 'help' | 'usage' | 'goal' | 'swarm' | 'skill' | 'skills' | 'compact' | 'clear' | 'new' | 'model';

export interface SlashCommandDef {
  name: SlashCommandName;
  usage: string;
  description: string;
  /** Whether the command takes arguments (palette inserts a trailing space). */
  hasArgs: boolean;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  { name: 'help', usage: '/help', description: 'List available slash commands', hasArgs: false },
  { name: 'usage', usage: '/usage', description: 'Show aggregated agent usage for this session and saved sessions', hasArgs: false },
  { name: 'goal', usage: '/goal [text | clear]', description: 'Set, show, or clear the persistent goal included in every run', hasArgs: true },
  { name: 'swarm', usage: '/swarm <task>', description: 'Run Auto-Pilot swarm mode across specialist skills', hasArgs: true },
  { name: 'skill', usage: '/skill <id> [task]', description: 'Load and apply a built-in or library skill for the task', hasArgs: true },
  { name: 'skills', usage: '/skills', description: 'List built-in and library skills', hasArgs: false },
  { name: 'compact', usage: '/compact', description: 'Compact the conversation into a short summary', hasArgs: false },
  { name: 'clear', usage: '/clear', description: 'Clear chat/context and the persistent goal', hasArgs: false },
  { name: 'new', usage: '/new', description: 'Start a new task/session', hasArgs: false },
  { name: 'model', usage: '/model fast | reasoning', description: 'Set the model tier for subsequent runs', hasArgs: true },
];

export const MAX_GOAL_CHARS = 500;
export type ModelTierSetting = 'auto' | 'fast' | 'reasoning';

export interface ParsedSlashCommand {
  name: string;
  args: string;
  raw: string;
}

/** Parse a `/command args...` string. Returns null for non-command input. */
export function parseSlashCommand(input: string): ParsedSlashCommand | null {
  const raw = (input ?? '').trim();
  if (!raw.startsWith('/')) return null;
  const m = /^\/([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$/.exec(raw);
  if (!m) return null;
  return { name: m[1].toLowerCase(), args: (m[2] ?? '').trim(), raw };
}

/** Returns the filter query when the composer is typing a bare `/command` token (palette open). */
export function getSlashQuery(input: string): string | null {
  if (!input.startsWith('/')) return null;
  const m = /^\/([^\s]*)$/.exec(input);
  return m ? m[1] : null;
}

/** Filter slash commands by name, usage or description. */
export function filterSlashCommands(query: string): SlashCommandDef[] {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return SLASH_COMMANDS.slice();
  const starts = SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
  const rest = SLASH_COMMANDS.filter((c) => !c.name.startsWith(q) && (c.name.includes(q) || c.usage.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)));
  return [...starts, ...rest];
}

export function isKnownSlashCommand(input: string): boolean {
  const parsed = parseSlashCommand(input);
  return !!parsed && SLASH_COMMANDS.some((c) => c.name === parsed.name);
}

export function helpText(): string {
  return ['Available commands:', ...SLASH_COMMANDS.map((c) => `${c.usage} — ${c.description}`)].join('\n');
}

export type SlashEffect =
  | { kind: 'inline'; text: string; tone?: 'normal' | 'error' | 'ok' }
  | { kind: 'usage' }
  | { kind: 'goal'; action: 'set' | 'clear'; goal?: string; text: string }
  | { kind: 'run'; runPrompt: string; mode?: AgentMode; displayPrompt?: string }
  | { kind: 'skill'; skillId: string; task?: string }
  | { kind: 'skills' }
  | { kind: 'compact' }
  | { kind: 'clear' }
  | { kind: 'new' }
  | { kind: 'model'; tier: 'fast' | 'reasoning'; text: string };

export interface SlashCommandContext {
  goal?: string | null;
  modelTier?: ModelTierSetting;
}

/**
 * Execute a slash command into a declarative effect for App to apply.
 * Returns null when the input is not a slash command (normal agent prompt).
 */
export function executeSlashCommand(input: string, ctx: SlashCommandContext = {}): SlashEffect | null {
  const parsed = parseSlashCommand(input);
  if (!parsed) return null;
  const { name, args } = parsed;
  const goal = (ctx.goal ?? '').trim();
  const modelTier = ctx.modelTier ?? 'auto';

  switch (name) {
    case 'help':
      return { kind: 'inline', text: helpText() };
    case 'usage':
      return { kind: 'usage' };
    case 'goal': {
      if (!args) {
        return {
          kind: 'inline',
          text: goal ? `Current persistent goal: ${goal}` : 'No persistent goal set. Use `/goal <text>` to set one.',
        };
      }
      if (/^clear$/i.test(args)) {
        return { kind: 'goal', action: 'clear', text: 'Persistent goal cleared.' };
      }
      const next = args.trim().slice(0, MAX_GOAL_CHARS);
      return { kind: 'goal', action: 'set', goal: next, text: `Persistent goal set (included in every subsequent run until cleared): ${next}` };
    }
    case 'swarm': {
      if (!args) return { kind: 'inline', tone: 'error', text: 'Usage: /swarm <task>' };
      const prompt = `/swarm ${args}`;
      return { kind: 'run', runPrompt: prompt, displayPrompt: prompt, mode: 'autopilot' };
    }
    case 'skill': {
      const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args);
      if (!m) return { kind: 'inline', tone: 'error', text: 'Usage: /skill <id> [task]' };
      return { kind: 'skill', skillId: m[1], ...(m[2]?.trim() ? { task: m[2].trim() } : {}) };
    }
    case 'skills':
      return { kind: 'skills' };
    case 'compact':
      return { kind: 'compact' };
    case 'clear':
      return { kind: 'clear' };
    case 'new':
      return { kind: 'new' };
    case 'model': {
      if (!args) {
        return { kind: 'inline', text: `Current model tier: ${modelTier} (use /model fast or /model reasoning).` };
      }
      const tier = args.trim().toLowerCase();
      if (tier === 'fast' || tier === 'reasoning') {
        return { kind: 'model', tier, text: `Model tier set to ${tier} for subsequent runs.` };
      }
      if (tier === 'auto') {
        return { kind: 'inline', text: 'Use /model fast or /model reasoning to pin a tier.' };
      }
      return { kind: 'inline', tone: 'error', text: 'Usage: /model fast | reasoning' };
    }
    default:
      return {
        kind: 'inline',
        tone: 'error',
        text: `Unknown command "/${name}". Type /help to see available commands.`,
      };
  }
}

/** Build the agent prompt for `/skill <id> [task]`. */
export function buildSkillPrompt(skillId: string, task?: string): string {
  const id = skillId.trim();
  const instruction =
    `Use the "${id}" skill for this task: load it with load_skill("${id}") if available (it may be a built-in or library skill), ` +
    `follow its playbook and tool scope, and honor its verification contract before finishing.`;
  return task?.trim() ? `${instruction}\n\nTask: ${task.trim()}` : `${instruction}\n\nSummarize the skill playbook and apply it to the current project.`;
}

/** Inline description of one skill (used by `/skill <id>` with no task). */
export function formatSkillDetail(skill: SkillLibraryEntry): string {
  const lines = [
    `${skill.name} (${skill.id}) · ${skill.source}`,
    skill.description,
    `Tools: ${skill.tools.length ? skill.tools.join(', ') : '(read-only / none)'}`,
    `Verifiers: ${skill.verificationContract.length ? skill.verificationContract.join(', ') : '(none)'}`,
  ];
  if (skill.url) lines.push(`Source: ${skill.url}`);
  return lines.join('\n');
}

/** Format `/skills` output: built-in + bundled + installed library skills. */
export function formatSkillsList(skills: SkillLibraryEntry[]): string {
  const builtin = skills.filter((s) => s.source === 'builtin');
  const bundled = skills.filter((s) => s.source === 'bundled');
  const installed = skills.filter((s) => s.source === 'installed');
  const other = skills.filter((s) => !['builtin', 'bundled', 'installed'].includes(String(s.source)));
  const section = (title: string, list: SkillLibraryEntry[]) => {
    if (list.length === 0) return [];
    return [
      '',
      `${title} (${list.length}):`,
      ...list.map((s) => `• ${s.id} — ${s.name}: ${s.description}${s.tools.length ? ` [tools: ${s.tools.length}, verifiers: ${s.verificationContract.join('/') || 'none'}]` : ''}`),
    ];
  };
  const out = [
    'Skills available:',
    ...section('Built-in skills', builtin),
    ...section('Bundled library skills', bundled),
    ...section('Installed library skills', installed),
    ...section('Other skills', other),
    '',
    'Use /skill <id> [task] to load and apply one, or open the Skills library modal to install a skill from a URL.',
  ];
  return out.join('\n');
}

// ── Usage aggregation ───────────────────────────────────────────────────────
export interface UsageStats {
  sessions: number;
  runs: number;
  turns: number;
  toolCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  models: Record<string, number>;
}

function emptyStats(): UsageStats {
  return { sessions: 0, runs: 0, turns: 0, toolCalls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0, models: {} };
}

function findProposal(rec: { proposal?: StagedProposal | null; events?: AgentEvent[] }): StagedProposal | null {
  if (rec.proposal) return rec.proposal;
  const events = rec.events ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.type === 'proposal') return ev.proposal;
  }
  return null;
}

export function statsForRecord(rec: { proposal?: StagedProposal | null; events?: AgentEvent[] }): UsageStats {
  const stats = emptyStats();
  stats.sessions = 1;
  const proposal = findProposal(rec);
  const events = rec.events ?? [];
  if (proposal) {
    stats.runs = 1;
    stats.turns = Number(proposal.turns) || 0;
    stats.toolCalls = proposal.toolCalls?.length ?? 0;
    const u = proposal.usage;
    if (u) {
      stats.promptTokens = Number(u.promptTokens) || 0;
      stats.completionTokens = Number(u.completionTokens) || 0;
      stats.totalTokens = Number(u.totalTokens) || 0;
      stats.costUsd = Number(u.costUsd) || 0;
    }
    if (proposal.model) stats.models[proposal.model] = 1;
  } else {
    let turns = 0;
    let tools = 0;
    for (const ev of events) {
      if (ev.type === 'turn') turns = Math.max(turns, ev.turn);
      else if (ev.type === 'tool_call') tools++;
    }
    stats.turns = turns;
    stats.toolCalls = tools;
  }
  return stats;
}

export function aggregateUsage(records: Array<{ proposal?: StagedProposal | null; events?: AgentEvent[] }>): UsageStats {
  const total = emptyStats();
  for (const rec of records) {
    const s = statsForRecord(rec);
    total.sessions += 1;
    total.runs += s.runs;
    total.turns += s.turns;
    total.toolCalls += s.toolCalls;
    total.promptTokens += s.promptTokens;
    total.completionTokens += s.completionTokens;
    total.totalTokens += s.totalTokens;
    total.costUsd += s.costUsd;
    for (const [model, count] of Object.entries(s.models)) total.models[model] = (total.models[model] ?? 0) + count;
  }
  return total;
}

function shortModel(model: string): string {
  return String(model).split('/').pop() || String(model);
}

function formatModels(models: Record<string, number>): string {
  const entries = Object.entries(models);
  if (entries.length === 0) return '—';
  return entries.map(([m, n]) => `${shortModel(m)}×${n}`).join(', ');
}

export function formatStatsLine(s: UsageStats): string {
  return `turns ${s.turns} · tool calls ${s.toolCalls} · tokens ${s.totalTokens.toLocaleString()} (prompt ${s.promptTokens.toLocaleString()} / completion ${s.completionTokens.toLocaleString()}) · cost $${s.costUsd.toFixed(4)} · models ${formatModels(s.models)}`;
}

export function formatUsageReport(
  current: { sessionId: string | null; proposal?: StagedProposal | null; events: AgentEvent[] },
  sessions: AgentSessionRecord[],
): string {
  const cur = statsForRecord(current);
  const saved = aggregateUsage(sessions);
  const curInSaved = !!current.sessionId && sessions.some((s) => s.id === current.sessionId);
  const overall = curInSaved
    ? saved
    : aggregateUsage([...sessions, { proposal: current.proposal ?? null, events: current.events }]);
  return [
    'Agent usage',
    '',
    `Current session (${current.sessionId ?? 'no active session'}) · ${cur.runs} run(s):`,
    `  ${formatStatsLine(cur)}`,
    '',
    `Saved sessions total (${sessions.length} session(s), ${saved.runs} run(s)):`,
    `  ${formatStatsLine(saved)}`,
    '',
    `All sessions (incl. current):`,
    `  ${formatStatsLine(overall)}`,
  ].join('\n');
}

// ── Conversation compaction ─────────────────────────────────────────────────
/** Build a short, deterministic summary of the current conversation for `/compact`. */
export function summarizeConversation(events: AgentEvent[]): string {
  const userMsgs: string[] = [];
  const assistantMsgs: string[] = [];
  const skills = new Set<string>();
  const verifiersPass = new Set<string>();
  const verifiersFail = new Set<string>();
  let toolCalls = 0;
  let turns = 0;
  let model = '';
  for (const ev of events) {
    if (ev.type === 'user') {
      const t = ev.content.trim();
      if (t) userMsgs.push(t);
    } else if (ev.type === 'assistant') {
      const t = ev.content.trim();
      if (t) assistantMsgs.push(t);
    } else if (ev.type === 'tool_call') {
      toolCalls++;
    } else if (ev.type === 'skill') {
      for (const s of ev.skills) skills.add(s);
    } else if (ev.type === 'turn') {
      turns = Math.max(turns, ev.turn);
    } else if (ev.type === 'verifier') {
      (ev.result.pass ? verifiersPass : verifiersFail).add(ev.result.id);
    } else if (ev.type === 'proposal') {
      model = ev.proposal.model ?? model;
      for (const s of ev.proposal.skills ?? []) skills.add(s);
    }
  }
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+/g, ' ').trim()}…` : s.replace(/\s+/g, ' ').trim());
  const lines: string[] = ['Conversation summary (compacted context):'];
  if (userMsgs.length > 0) {
    lines.push(`- Initial request: ${clip(userMsgs[0], 220)}`);
    if (userMsgs.length > 1) lines.push(`- Latest request: ${clip(userMsgs[userMsgs.length - 1], 220)}`);
  }
  if (assistantMsgs.length > 0) {
    const picks = assistantMsgs.length <= 3 ? assistantMsgs : [assistantMsgs[0], ...assistantMsgs.slice(-2)];
    for (const m of picks) lines.push(`- Assistant: ${clip(m, 240)}`);
  }
  const facts: string[] = [`${userMsgs.length} user message(s)`, `${assistantMsgs.length} assistant message(s)`, `${toolCalls} tool call(s)`, `${turns} turn(s)`];
  if (skills.size > 0) facts.push(`skills: ${[...skills].join(', ')}`);
  if (verifiersPass.size > 0) facts.push(`verifiers passing: ${[...verifiersPass].join(', ')}`);
  if (verifiersFail.size > 0) facts.push(`verifiers failing: ${[...verifiersFail].join(', ')}`);
  if (model) facts.push(`model: ${shortModel(model)}`);
  lines.push(`- State: ${facts.join(' · ')}`);
  return lines.join('\n').slice(0, 1600);
}
