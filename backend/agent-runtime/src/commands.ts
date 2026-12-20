// SPDX-License-Identifier: AGPL-3.0-only
//
// Agent slash-command support: skill-library routes + prompt expansion helpers
// for /swarm (Auto-Pilot swarm mode) and persistent /goal directives.
import type { FastifyInstance } from 'fastify';
import { SKILLS } from '@breadbox/agent-sdk';
import {
  getDynamicSkillSource,
  getInstalledSkillUrl,
  installSkillFromUrl,
  listBundledLibrarySkills,
  listDynamicSkills,
  loadInstalledSkills,
  removeInstalledSkill,
  saveCustomSkill,
  MAX_SKILL_BYTES,
} from '../../../packages/breadbox-agent-sdk/src/skillRegistry.js';

export const MAX_GOAL_CHARS = 500;

export const SWARM_DIRECTIVE =
  'SWARM MODE — SPECIALIST TEAM EXECUTION: Decompose this task across specialist skills, ' +
  'delegate each scoped subtask to a sub-agent with spawn_subagent (at most 4 sub-agents; ' +
  'name the relevant skill and minimal toolset for each), integrate all sub-agent results ' +
  'into the canonical project, and run the required verifiers until every gate passes before finishing.';

/** Normalize an optional persistent goal (trimmed, max 500 chars). Empty → undefined. */
export function normalizeGoal(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const goal = raw.trim().slice(0, MAX_GOAL_CHARS);
  return goal || undefined;
}

/** Detect a leading `/swarm` command and strip it from the task prompt. */
export function parseSwarmPrompt(prompt: string): { swarm: boolean; task: string } {
  const trimmed = (prompt ?? '').trim();
  const m = /^\/swarm(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!m) return { swarm: false, task: trimmed };
  return { swarm: true, task: (m[1] ?? '').trim() };
}

/**
 * Expand an agent run prompt:
 * - strips a `/swarm ` prefix and prepends the SWARM MODE directive;
 * - prepends `PERSISTENT GOAL (do not lose sight of this): <goal>` when a goal is set.
 */
export function expandAgentPrompt(args: { prompt: string; goal?: string }): { prompt: string; swarm: boolean; task: string } {
  const { swarm, task } = parseSwarmPrompt(args.prompt);
  let out = task;
  if (swarm) out = `${SWARM_DIRECTIVE}\n\n${out}`;
  const goal = normalizeGoal(args.goal);
  if (goal) out = `PERSISTENT GOAL (do not lose sight of this): ${goal}\n\n${out}`;
  return { prompt: out, swarm, task };
}

export interface SkillApiEntry {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  tools: string[];
  verificationContract: string[];
  requiresVerifiedEmail: boolean;
  source: 'builtin' | 'bundled' | 'installed';
  url?: string;
}

function summarizeSkill(
  skill: {
    id: unknown;
    name: string;
    description: string;
    triggers?: RegExp[];
    tools: string[];
    verificationContract: string[];
    requiresVerifiedEmail?: boolean;
  },
  source: SkillApiEntry['source'],
  url?: string,
): SkillApiEntry {
  const id = String(skill.id);
  return {
    id,
    name: skill.name,
    description: skill.description,
    triggers: (skill.triggers ?? []).map((r) => String(r)),
    tools: skill.tools ?? [],
    verificationContract: skill.verificationContract ?? [],
    requiresVerifiedEmail: !!skill.requiresVerifiedEmail,
    source,
    ...(url ? { url } : {}),
  };
}

/** Built-in SKILLS + dynamic bundled/installed skills for `/api/agent/skills`. */
export async function listAgentSkills(dataDir?: string): Promise<SkillApiEntry[]> {
  try {
    await loadInstalledSkills(dataDir);
  } catch {
    /* non-fatal: keep whatever is already registered */
  }
  const builtin = Object.values(SKILLS).map((s) => summarizeSkill(s, 'builtin'));
  const dynamic = listDynamicSkills().map((s) =>
    summarizeSkill(s, getDynamicSkillSource(String(s.id)) ?? 'installed', getInstalledSkillUrl(String(s.id))),
  );
  const seen = new Set(builtin.map((s) => s.id));
  return [...builtin, ...dynamic.filter((s) => !seen.has(s.id))];
}

export interface AgentCommandUser {
  id?: string;
  email?: string | null;
  verifiedEmail?: boolean;
  isAnonymous?: boolean;
}

export interface AgentCommandRoutesOptions {
  /** Data directory holding skills-library.json (usually `<repo>/.data`). */
  dataDir?: string;
  /** Session resolver for the server-wide skill store. */
  getUser?: (req: any) => AgentCommandUser | null;
  /** Optional deployment-specific authorization override (for example, an admin role check). */
  canManageSkills?: (user: AgentCommandUser, req: any) => boolean;
}

/** Register skill-library list/install/remove routes. */
export function registerAgentCommandRoutes(app: FastifyInstance, opts: AgentCommandRoutesOptions = {}): void {
  const dataDir = opts.dataDir;
  const getUser = opts.getUser ?? (() => null);
  const canManageSkills = opts.canManageSkills ?? ((user: AgentCommandUser) => user.verifiedEmail === true && user.isAnonymous !== true);
  const requireSkillManager = (req: any, reply: any): boolean => {
    const user = getUser(req);
    if (!user) {
      reply.code(401).send({ error: 'A session is required to manage skills', code: 'AUTH_REQUIRED' });
      return false;
    }
    if (!canManageSkills(user, req)) {
      reply.code(403).send({ error: 'Verify your email to manage the shared agent skill library', code: 'EMAIL_VERIFIED_REQUIRED' });
      return false;
    }
    return true;
  };

  // Best-effort startup load of bundled + installed skills (non-fatal).
  void loadInstalledSkills(dataDir).catch(() => {});

  const libraryPayload = async () => {
    try {
      await loadInstalledSkills(dataDir);
    } catch {
      /* non-fatal */
    }
    const bundled = listBundledLibrarySkills().map((s) => summarizeSkill(s, 'bundled'));
    const installed = listDynamicSkills()
      .filter((s) => getDynamicSkillSource(String(s.id)) === 'installed')
      .map((s) => summarizeSkill(s, 'installed', getInstalledSkillUrl(String(s.id))));
    const builtin = Object.values(SKILLS).map((s) => summarizeSkill(s, 'builtin'));
    return { bundled, installed, skills: [...builtin, ...bundled, ...installed] };
  };

  app.get('/api/agent/skills/library', async (_req, reply) => {
    try {
      return await libraryPayload();
    } catch (e) {
      return reply.code(500).send({ error: (e as Error).message });
    }
  });

  app.post('/api/agent/skills/install', async (req, reply) => {
    if (!requireSkillManager(req, reply)) return;
    const body = (req.body ?? {}) as { url?: unknown };
    if (typeof body.url !== 'string' || !body.url.trim()) {
      return reply.code(400).send({ error: 'Missing "url" for skill install', code: 'INVALID_REQUEST' });
    }
    try {
      const skill = await installSkillFromUrl(body.url, dataDir);
      const lib = await libraryPayload();
      return { ok: true, skill: summarizeSkill(skill, 'installed', getInstalledSkillUrl(String(skill.id))), ...lib };
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message, code: 'SKILL_INSTALL_FAILED' });
    }
  });

  app.post('/api/agent/skills/custom', async (req, reply) => {
    if (!requireSkillManager(req, reply)) return;
    const body = (req.body ?? {}) as { content?: unknown; format?: 'markdown' | 'json'; id?: string };
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return reply.code(400).send({ error: 'Missing skill "content" (SKILL.md or JSON).', code: 'INVALID_REQUEST' });
    }
    if (Buffer.byteLength(body.content, 'utf8') > MAX_SKILL_BYTES) {
      return reply.code(400).send({ error: `Skill content exceeds ${MAX_SKILL_BYTES} bytes.`, code: 'SKILL_TOO_LARGE' });
    }
    try {
      await loadInstalledSkills(dataDir);
      const skill = saveCustomSkill(body.content, {
        format: body.format,
        id: body.id,
        url: 'inline://user-custom',
        dataDir,
      });
      const lib = await libraryPayload();
      return { ok: true, skill: summarizeSkill(skill, 'installed', 'inline://user-custom'), ...lib };
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message, code: 'SKILL_INVALID' });
    }
  });

  const removeHandler = async (req: any, reply: any) => {
    if (!requireSkillManager(req, reply)) return;
    const id = String((req.params as { id?: string })?.id ?? '').trim();
    if (!id) return reply.code(400).send({ error: 'Missing skill id', code: 'INVALID_REQUEST' });
    const removed = removeInstalledSkill(id, dataDir);
    if (!removed) return reply.code(404).send({ error: `Installed skill "${id}" not found`, code: 'SKILL_NOT_FOUND' });
    const lib = await libraryPayload();
    return { ok: true, removed: id, ...lib };
  };
  app.delete('/api/agent/skills/installed/:id', removeHandler);
  app.delete('/api/agent/skills/:id', removeHandler);
}
