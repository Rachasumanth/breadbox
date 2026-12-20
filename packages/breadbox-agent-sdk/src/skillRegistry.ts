// SPDX-License-Identifier: AGPL-3.0-only
//
// Dynamic skill registry for Breadbox: OpenCode-style SKILL.md loader
// (YAML frontmatter + playbook body), JSON skill support, a bundled
// robotics/IoT skills library and install-from-URL support.
//
// IMPORTANT: this module must stay import-cycle free. `skills.ts` and
// `tools.ts` import from here (to look up dynamic skills), so this file
// only uses TYPE-ONLY imports from './skills.js' and hard-codes the
// runtime tool/verifier name lists (kept in sync via tests).
import { randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { AgentSkill, VerifierId } from './skills.js';

// ── Known agent tools / verifiers (runtime mirror of AGENT_TOOLS names) ─────
// Kept in sync with AGENT_TOOLS in './tools.ts' — parity is asserted by
// packages/breadbox-agent-sdk/__tests__/skills-library.test.ts.
export const KNOWN_AGENT_TOOL_NAMES: readonly string[] = [
  'get_project_summary',
  'search_part_catalog',
  'inspect_part_specs',
  'research_web',
  'get_netlist',
  'get_diagnostics',
  'run_fmea',
  'vfs_list',
  'vfs_read',
  'vfs_grep',
  'get_sim_telemetry',
  'control_simulation',
  'get_rl_job_status',
  'get_usb_status',
  'capture_screenshot',
  'place_component',
  'move_rotate_component',
  'delete_component',
  'auto_align_components',
  'generate_chassis',
  'generate_enclosure',
  'generate_standoffs_and_mounts',
  'build_cad_model',
  'mount_components_on_chassis',
  'attach_component_to_cad',
  'add_cad_cutout',
  'connect_pins',
  'disconnect_net',
  'auto_route_2d',
  'auto_arrange_2d',
  'vfs_write',
  'vfs_patch',
  'vfs_delete',
  'library_install',
  'sync_pins_header',
  'format_code',
  'configure_sim_arena',
  'set_sim_environment',
  'run_sim_rollout',
  'run_sim_test_script',
  'run_external_tool',
  'load_onnx_policy',
  'submit_rl_job',
  'stop_rl_job',
  'export_rl_mcu_weights',
  'run_verifiers',
  'update_plan',
  'load_skill',
  'spawn_subagent',
  'ask_user_clarification',
];

export const VALID_VERIFIER_IDS: readonly VerifierId[] = ['mechanical', 'cad', 'erc', 'compile', 'sim'];

const BUILT_IN_SKILL_IDS: readonly string[] = [
  'hardware-architect',
  'cad-engineer',
  'wiring-engineer',
  'firmware-vibecoder',
  'sim-debugger',
  'rl-trainer',
];

export const MAX_SKILL_BYTES = 200 * 1024;
export const SKILL_FETCH_TIMEOUT_MS = 15_000;
const SKILL_STORE_FILENAME = 'skills-library.json';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLED_SKILLS_DIR = resolve(HERE, '../skills-library');

// ── Installed-skill persistence record ──────────────────────────────────────
export interface InstalledSkillRecord {
  id: string;
  /** URL the skill was installed from (normalized, may be a raw GitHub URL). */
  url: string;
  format: 'markdown' | 'json';
  /** Raw fetched content so the skill can be re-parsed on startup. */
  content: string;
  installedAt: string;
}

// ── Registry state ──────────────────────────────────────────────────────────
const dynamicSkills = new Map<string, AgentSkill>();
const skillSources = new Map<string, 'bundled' | 'installed'>();
const installedRecords = new Map<string, InstalledSkillRecord>();
let activeDataDir: string | null = null;
let bundledCache: AgentSkill[] | null = null;

function defaultDataDir(): string {
  return resolve(process.cwd(), '.data');
}

function registerSkill(skill: AgentSkill, source: 'bundled' | 'installed'): void {
  const id = String(skill.id);
  dynamicSkills.set(id, skill);
  skillSources.set(id, source);
}

// ── Small YAML frontmatter parser (no dependency) ───────────────────────────
function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const inner = t.slice(1, -1);
    return t[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\') : inner;
  }
  return t;
}

function splitInlineList(v: string): string[] {
  const t = v.trim();
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return [];
    const parts: string[] = [];
    let cur = '';
    let quote: string | null = null;
    for (const ch of inner) {
      if (quote) {
        cur += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === ',') {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    parts.push(cur);
    return parts.map((p) => unquote(p)).filter((p) => p !== '');
  }
  return [unquote(t)];
}

/** Parse the leading `---` YAML frontmatter block of a SKILL.md document. */
export function parseYamlFrontmatter(md: string): { data: Record<string, unknown>; body: string } | null {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(md);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const data: Record<string, unknown> = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const kv = /^([A-Za-z][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!kv) {
      i++;
      continue;
    }
    const key = kv[1];
    const rest = kv[2].trim();
    if (rest === '' || rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
      // Block list (indented "- item" lines), block scalar, or empty value.
      const collected: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const l = lines[j];
        if (l.trim() === '') {
          j++;
          continue;
        }
        if (!/^[ \t]+/.test(l)) break;
        collected.push(l.replace(/^[ \t]+/, ''));
        j++;
      }
      if (rest === '' && collected.length === 0) {
        data[key] = '';
      } else if (collected.length > 0 && collected.every((c) => c === '-' || /^-\s+/.test(c))) {
        data[key] = collected.filter((c) => c !== '-').map((c) => unquote(c.replace(/^-\s*/, '')));
      } else {
        data[key] = collected.join('\n').trim();
      }
      i = j;
      continue;
    }
    if (rest.startsWith('[')) data[key] = splitInlineList(rest);
    else data[key] = unquote(rest);
    i++;
  }
  const body = md.slice(m[0].length).trim();
  return { data, body };
}

// ── Field coercion helpers ──────────────────────────────────────────────────
function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function strArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter((x) => x !== '');
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return [];
    return splitInlineList(t);
  }
  return [];
}

function boolVal(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (/^(true|yes)$/i.test(v.trim())) return true;
    if (/^(false|no)$/i.test(v.trim())) return false;
  }
  return undefined;
}

export function normalizeSkillId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function buildTriggerRegex(src: string): RegExp {
  try {
    return new RegExp(src, 'i');
  } catch {
    // Not a valid regex — treat it as a literal keyword.
    return new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
}

/** Validate + assemble a skill from frontmatter data and a playbook body. Throws clear errors. */
function buildValidatedSkill(data: Record<string, unknown>, body: string, fallbackId?: string): AgentSkill {
  const name = str(data.name);
  if (!name) throw new Error('Skill is missing the required "name" field.');
  const description = str(data.description);
  if (!description) throw new Error(`Skill "${name}" is missing the required "description" field.`);
  const playbook = (body ?? '').trim() || str(data.playbook);
  if (!playbook) throw new Error(`Skill "${name}" is missing the playbook body (markdown after the frontmatter).`);

  const rawId = str(data.id) || (fallbackId ?? '') || name;
  const id = normalizeSkillId(rawId);
  if (!id) throw new Error(`Skill "${name}" has an unusable id ("${rawId}").`);
  if (BUILT_IN_SKILL_IDS.includes(id)) {
    throw new Error(`Skill id "${id}" collides with a built-in Breadbox skill id.`);
  }

  const triggerSources = [...strArray(data.triggers), ...strArray(data.keywords)];
  const triggers = triggerSources.map(buildTriggerRegex);

  const tools = [...new Set(strArray(data.tools))];
  const unknownTools = tools.filter((t) => !KNOWN_AGENT_TOOL_NAMES.includes(t));
  if (unknownTools.length > 0) {
    throw new Error(
      `Skill "${name}" lists unknown tool(s): ${unknownTools.join(', ')}. Valid agent tools: ${KNOWN_AGENT_TOOL_NAMES.join(', ')}`,
    );
  }

  const verifierSources = strArray(data.verificationContract ?? data.verification_contract ?? data.verifiers);
  const badVerifiers = verifierSources.filter((v) => !VALID_VERIFIER_IDS.includes(v as VerifierId));
  if (badVerifiers.length > 0) {
    throw new Error(
      `Skill "${name}" lists invalid verificationContract verifier(s): ${badVerifiers.join(', ')}. Valid verifiers: ${VALID_VERIFIER_IDS.join(', ')}`,
    );
  }

  const requiresVerifiedEmail = boolVal(data.requiresVerifiedEmail ?? data.requires_verified_email);
  const skill = {
    id,
    name,
    description,
    triggers,
    tools,
    playbook,
    verificationContract: verifierSources as VerifierId[],
    ...(requiresVerifiedEmail === undefined ? {} : { requiresVerifiedEmail }),
  };
  // `AgentSkill['id']` is typed as the built-in SkillId union; dynamic library
  // skills use arbitrary slug ids, so this one cast is intentional.
  return skill as unknown as AgentSkill;
}

/**
 * Parse an OpenCode-style SKILL.md document: YAML frontmatter (name,
 * description, id?, triggers?/keywords?, tools?, verificationContract?,
 * requiresVerifiedEmail?) + markdown playbook body. Throws clear errors on
 * invalid input.
 */
export function parseSkillMarkdown(md: string, fallbackId?: string): AgentSkill {
  if (typeof md !== 'string' || !md.trim()) throw new Error('Skill markdown is empty.');
  const parsed = parseYamlFrontmatter(md);
  if (!parsed) throw new Error('Skill markdown is missing the YAML frontmatter block (the document must start with "---").');
  return buildValidatedSkill(parsed.data, parsed.body, fallbackId);
}

/** Parse a JSON skill document ({ id?, name, description, triggers?, keywords?, tools?, verificationContract?, playbook }). */
export function parseSkillJson(text: string, fallbackId?: string): AgentSkill {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw new Error(`Skill JSON is invalid: ${(e as Error).message}`);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Skill JSON must be a single JSON object.');
  const data = obj as Record<string, unknown>;
  const body = str(data.playbook) || str(data.body) || str(data.instructions);
  if (!body) throw new Error('Skill JSON is missing the "playbook" field.');
  return buildValidatedSkill(data, body, fallbackId);
}

/** Parse raw skill content (markdown or JSON) using the format hint or content sniffing. */
export function parseSkillContent(
  content: string,
  opts: { format?: 'markdown' | 'json'; fallbackId?: string } = {},
): AgentSkill {
  const trimmed = (content ?? '').trim();
  const looksJson = opts.format === 'json' || (trimmed.startsWith('{') && trimmed.endsWith('}'));
  if (looksJson) return parseSkillJson(content, opts.fallbackId);
  return parseSkillMarkdown(content, opts.fallbackId);
}

// ── Bundled skills library (packages/breadbox-agent-sdk/skills-library/*.md) ─
/**
 * List the bundled robotics/IoT library skills shipped in the repo
 * (packages/breadbox-agent-sdk/skills-library/*.md, parsed from SKILL.md
 * frontmatter). Returns [] when the directory is unavailable.
 */
export function listBundledLibrarySkills(): AgentSkill[] {
  if (bundledCache) return bundledCache.slice();
  const skills: AgentSkill[] = [];
  let files: string[];
  try {
    files = readdirSync(BUNDLED_SKILLS_DIR).filter((f) => /\.(md|markdown|json)$/i.test(f)).sort();
  } catch {
    return [];
  }
  for (const file of files) {
    const fallbackId = normalizeSkillId(file.replace(/\.(md|markdown|json)$/i, ''));
    let content: string;
    try {
      content = readFileSync(resolve(BUNDLED_SKILLS_DIR, file), 'utf8');
    } catch {
      continue;
    }
    skills.push(parseSkillContent(content, { fallbackId }));
  }
  bundledCache = skills;
  return skills.slice();
}

function bundledSkillById(id: string): AgentSkill | undefined {
  return listBundledLibrarySkills().find((s) => String(s.id) === id);
}

// ── Registry API ────────────────────────────────────────────────────────────
/** Synchronous lookup over all registered dynamic (bundled + installed) skills. */
export function getDynamicSkill(id: string): AgentSkill | undefined {
  return dynamicSkills.get(String(id ?? ''));
}

/** All registered dynamic skills (bundled library + installed from URL). */
export function listDynamicSkills(): AgentSkill[] {
  return [...dynamicSkills.values()];
}

/** Register a dynamic skill at runtime (default source: 'installed'). */
export function registerDynamicSkill(skill: AgentSkill): void {
  if (!skill || !skill.id) throw new Error('registerDynamicSkill requires a parsed AgentSkill.');
  registerSkill(skill, 'installed');
}

/** Unregister a dynamic skill by id. Returns true when a skill was removed. */
export function unregisterDynamicSkill(id: string): boolean {
  const key = String(id ?? '').trim();
  const existed = dynamicSkills.delete(key);
  skillSources.delete(key);
  return existed;
}

/** Where a registered dynamic skill came from ('bundled' | 'installed'), if registered. */
export function getDynamicSkillSource(id: string): 'bundled' | 'installed' | undefined {
  return skillSources.get(String(id ?? ''));
}

/** Source URL for an installed skill, if any. */
export function getInstalledSkillUrl(id: string): string | undefined {
  const rec = installedRecords.get(String(id ?? ''));
  return rec?.url || undefined;
}

// ── Persistence (.data/skills-library.json) ─────────────────────────────────
function persistInstalledSkills(): void {
  const dir = activeDataDir;
  if (!dir) return; // no data dir configured — persistence is best-effort/skipped
  const dest = resolve(dir, SKILL_STORE_FILENAME);
  const tmp = resolve(dir, `${SKILL_STORE_FILENAME}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    mkdirSync(dir, { recursive: true });
    const payload = {
      version: 1,
      skills: [...installedRecords.values()].map((r) => ({ ...r })),
    };
    writeFileSync(tmp, JSON.stringify(payload, null, 2));
    renameSync(tmp, dest);
  } catch {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore cleanup errors */
    }
    /* persistence is best-effort */
  }
}

/**
 * Parse, register, record and atomically persist an inline/custom skill so
 * in-memory `installedRecords` and `skills-library.json` stay in sync.
 */
export function saveCustomSkill(
  content: string,
  opts: { format?: 'markdown' | 'json'; id?: string; url?: string; dataDir?: string } = {},
): AgentSkill {
  const skill = parseSkillContent(content, { format: opts.format, fallbackId: opts.id });
  const id = String(skill.id);
  const trimmed = content.trim();
  const format: 'markdown' | 'json' = opts.format === 'json' || (trimmed.startsWith('{') && trimmed.endsWith('}')) ? 'json' : 'markdown';
  registerSkill(skill, 'installed');
  installedRecords.set(id, {
    id,
    url: opts.url ?? 'inline://user-custom',
    format,
    content,
    installedAt: new Date().toISOString(),
  });
  if (typeof opts.dataDir === 'string' && opts.dataDir.trim()) activeDataDir = resolve(opts.dataDir);
  persistInstalledSkills();
  return skill;
}

/**
 * Load dynamic skills: registers the bundled skills-library skills and reads
 * installed skills from `<dataDir>/skills-library.json` (default dataDir is
 * `<cwd>/.data`). Missing or corrupt files are non-fatal.
 */
export async function loadInstalledSkills(dataDir?: string): Promise<void> {
  const hasExplicitDir = typeof dataDir === 'string' && dataDir.trim().length > 0;
  const dir = hasExplicitDir ? resolve(dataDir) : defaultDataDir();
  if (hasExplicitDir || activeDataDir === null) activeDataDir = dir;

  // Drop previously installed registrations so the on-disk store is authoritative.
  for (const [id, source] of [...skillSources]) {
    if (source === 'installed') {
      dynamicSkills.delete(id);
      skillSources.delete(id);
    }
  }
  installedRecords.clear();

  // Bundled library skills are always registered (an installed copy may override).
  for (const skill of listBundledLibrarySkills()) {
    const id = String(skill.id);
    if (skillSources.get(id) !== 'installed') registerSkill(skill, 'bundled');
  }

  let raw: string;
  try {
    raw = await readFile(resolve(dir, SKILL_STORE_FILENAME), 'utf8');
  } catch {
    return; // no installed skills yet — fine
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return; // corrupted store — ignore rather than crash startup
  }
  const list = Array.isArray(parsed)
    ? (parsed as unknown[])
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { skills?: unknown }).skills)
      ? ((parsed as { skills: unknown[] }).skills as unknown[])
      : null;
  if (!list) return;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<InstalledSkillRecord>;
    if (typeof rec.content !== 'string' || !rec.content.trim()) continue;
    try {
      const skill = parseSkillContent(rec.content, {
        format: rec.format === 'json' ? 'json' : 'markdown',
        fallbackId: typeof rec.id === 'string' ? rec.id : undefined,
      });
      const id = String(skill.id);
      registerSkill(skill, 'installed');
      installedRecords.set(id, {
        id,
        url: typeof rec.url === 'string' ? rec.url : '',
        format: rec.format === 'json' ? 'json' : 'markdown',
        content: rec.content,
        installedAt: typeof rec.installedAt === 'string' ? rec.installedAt : new Date().toISOString(),
      });
    } catch {
      /* skip an invalid stored skill rather than failing the whole load */
    }
  }
}

// ── Install from URL ────────────────────────────────────────────────────────
/**
 * Normalize a skill source URL:
 * - https:// is always allowed;
 * - http:// localhost/127.0.0.1/[::1] requires ALLOW_LOCAL_SKILL_URLS=true (explicit local-dev opt-in);
 * - github.com/{o}/{r}/blob/... and /raw/... are converted to raw.githubusercontent.com.
 * Throws a clear error otherwise.
 */
function ipv4Number(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  return parts.reduce((n, p) => (n * 256 + Number(p)) >>> 0, 0);
}

function inIpv4Range(n: number, base: string, prefix: number): boolean {
  const b = ipv4Number(base)!;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (n & mask) === (b & mask);
}

function isPrivateIpv4(address: string): boolean {
  const n = ipv4Number(address);
  if (n === null) return true;
  // Non-public unicast ranges, including loopback, link-local, CGNAT, benchmarking,
  // documentation, multicast and reserved space. Unknown/reserved ranges fail closed.
  return [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
    ['224.0.0.0', 4], ['240.0.0.0', 4],
  ].some(([base, prefix]) => inIpv4Range(n, String(base), Number(prefix)));
}

function ipv6Bytes(address: string): number[] | null {
  let h = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h.includes('%')) return null;
  const lastColon = h.lastIndexOf(':');
  if (h.includes('.')) {
    if (lastColon < 0) return null;
    const n = ipv4Number(h.slice(lastColon + 1));
    if (n === null) return null;
    h = `${h.slice(0, lastColon)}:${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  if ([...left, ...right].some((p) => !/^[0-9a-f]{1,4}$/.test(p))) return null;
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length > 7) return null;
  const groups = halves.length === 2
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left;
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => {
    const n = parseInt(g, 16);
    return [(n >>> 8) & 0xff, n & 0xff];
  });
}

function isPrivateIpv6(address: string): boolean {
  const b = ipv6Bytes(address);
  if (!b) return true;
  const allZero = b.slice(0, 15).every((n) => n === 0);
  if (allZero && b[15] <= 1) return true; // :: and ::1
  const first = (b[0] << 8) | b[1];
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
  if (first === 0x2002 || (first === 0x2001 && ((b[2] << 8) | b[3]) === 0x0db8)) return true; // 6to4/documentation
  const firstTwelveZero = b.slice(0, 12).every((n) => n === 0);
  const mapped = b.slice(0, 10).every((n) => n === 0) && b[10] === 0xff && b[11] === 0xff;
  // Reject deprecated IPv4-compatible and IPv4-mapped addresses, including their
  // hexadecimal URL form (for example ::ffff:7f00:1), based on the embedded IPv4.
  if (firstTwelveZero || mapped) {
    const embedded = b.slice(12).join('.');
    return isPrivateIpv4(embedded);
  }
  // NAT64 well-known prefixes can otherwise be used to reach an embedded private IPv4.
  const nat64 = first === 0x0064 && b[2] === 0xff && b[3] === 0x9b;
  if (nat64) return isPrivateIpv4(b.slice(12).join('.'));
  return false;
}

export function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) return true;
  const family = isIP(h);
  if (family === 4) return isPrivateIpv4(h);
  if (family === 6) return isPrivateIpv6(h);
  return false;
}

export interface ValidatedAddress {
  address: string;
  family: number;
}

export type ValidatedLookup = (hostname: string) => Promise<ValidatedAddress[]>;

async function defaultLookup(hostname: string): Promise<ValidatedAddress[]> {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

async function validatedAddresses(hostname: string, allowPrivate: boolean, lookupImpl: ValidatedLookup): Promise<ValidatedAddress[]> {
  const h = hostname.replace(/^\[|\]$/g, '');
  const family = isIP(h);
  const addresses = family ? [{ address: h, family }] : await lookupImpl(h);
  if (addresses.length === 0) throw new Error(`Could not resolve host "${hostname}".`);
  if (!allowPrivate && addresses.some((a) => isPrivateHostname(a.address))) {
    throw new Error(`Refusing to fetch host "${hostname}" because it resolves to a private/local address.`);
  }
  return addresses;
}

const nativeFetch = globalThis.fetch;

/** Node transport whose socket lookup is pinned to the addresses validated above. */
function pinnedFetch(url: URL, addresses: ValidatedAddress[], timeoutMs: number, headers: Record<string, string>): Promise<Response> {
  return new Promise<Response>((resolvePromise, rejectPromise) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      lookup: ((_hostname: string, options: { all?: boolean }, callback: (err: Error | null, address?: any, family?: number) => void) => {
        if (options?.all) callback(null, addresses.map((a) => ({ address: a.address, family: a.family })));
        else callback(null, addresses[0].address, addresses[0].family);
      }) as any,
    }, (incoming) => {
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) for (const v of value) responseHeaders.append(key, v);
        else if (value !== undefined) responseHeaders.set(key, String(value));
      }
      const status = incoming.statusCode ?? 500;
      const body = status === 204 || status === 205 || status === 304 ? null : Readable.toWeb(incoming);
      resolvePromise(new Response(body as any, { status, statusText: incoming.statusMessage ?? '', headers: responseHeaders }));
    });
    req.once('error', rejectPromise);
    req.end();
  });
}

interface ValidatedFetchOptions {
  timeoutMs: number;
  headers: Record<string, string>;
  fetchImpl?: typeof fetch;
  lookupImpl?: ValidatedLookup;
  normalizeUrl: (raw: string) => string;
  allowPrivate?: (url: URL) => boolean;
}

async function fetchWithValidatedRedirects(rawUrl: string, opts: ValidatedFetchOptions): Promise<{ response: Response; url: string }> {
  let currentUrl = opts.normalizeUrl(rawUrl);
  // A custom fetch is a trusted test/embedding transport. DNS resolution is still
  // enforced when a lookup is supplied; real/default requests always use the pinned transport.
  const usePinnedTransport = !opts.fetchImpl || opts.fetchImpl === nativeFetch;
  for (let hop = 0; hop <= 5; hop++) {
    const parsed = new URL(currentUrl);
    const allowPrivate = opts.allowPrivate?.(parsed) ?? false;
    const addresses = usePinnedTransport || opts.lookupImpl
      ? await validatedAddresses(parsed.hostname, allowPrivate, opts.lookupImpl ?? defaultLookup)
      : [];
    const response = usePinnedTransport
      ? await pinnedFetch(parsed, addresses, opts.timeoutMs, opts.headers)
      : await opts.fetchImpl!(parsed.toString(), {
          signal: AbortSignal.timeout(opts.timeoutMs),
          headers: opts.headers,
          redirect: 'manual',
        });
    if (response.url && response.url !== parsed.toString()) {
      try { await response.body?.cancel(); } catch { /* ignore */ }
      throw new Error('Fetch transport followed a redirect without re-validating the destination.');
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { response, url: currentUrl };
      try { await response.body?.cancel(); } catch { /* ignore */ }
      if (hop === 5) throw new Error(`Too many redirects while fetching ${rawUrl}.`);
      currentUrl = opts.normalizeUrl(new URL(location, currentUrl).toString());
      continue;
    }
    return { response, url: currentUrl };
  }
  throw new Error(`Too many redirects while fetching ${rawUrl}.`);
}

function normalizePublicHttpUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs can be researched.');
  if (u.username || u.password) throw new Error('URLs containing credentials are not allowed.');
  if (isPrivateHostname(u.hostname)) throw new Error(`Refusing to fetch private/local host "${u.hostname}".`);
  return u.toString();
}

/** Fetch public HTTP(S) with per-hop SSRF checks, DNS pinning and manual redirects. */
export function fetchPublicHttp(rawUrl: string, opts: {
  timeoutMs: number;
  headers: Record<string, string>;
  fetchImpl?: typeof fetch;
  lookupImpl?: ValidatedLookup;
}): Promise<{ response: Response; url: string }> {
  return fetchWithValidatedRedirects(rawUrl, { ...opts, normalizeUrl: normalizePublicHttpUrl });
}

export function normalizeSkillUrl(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) throw new Error('Skill URL is empty.');
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error(`"${trimmed}" is not a valid URL.`);
  }
  if (u.username || u.password) throw new Error('Skill URLs containing credentials are not allowed.');
  const host = u.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
  if (u.protocol === 'https:') {
    if (isPrivateHostname(host)) {
      throw new Error(`Refusing to install a skill from private/local host "${u.hostname}".`);
    }
    if (host === 'github.com' || host === 'www.github.com') {
      const m = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(u.pathname);
      if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
    }
    return u.toString();
  }
  if (u.protocol === 'http:' && isLocal) {
    if (process.env.ALLOW_LOCAL_SKILL_URLS === 'true') return u.toString();
    throw new Error(
      `Refusing plain http:// localhost skill URL "${u.hostname}" unless ALLOW_LOCAL_SKILL_URLS=true is explicitly set.`,
    );
  }
  throw new Error(
    `Only https:// skill URLs are supported (http:// localhost requires ALLOW_LOCAL_SKILL_URLS=true); got ${u.protocol}//${u.hostname}.`,
  );
}

export async function readResponseWithLimit(res: Response, maxBytes: number, target: string, label = 'Skill'): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw new Error(`${label} at ${target} is too large (${declared} bytes; limit ${maxBytes}).`);
  }
  if (!res.body) {
    // Real null-body responses have no payload. The fallback supports lightweight
    // Response-compatible test doubles while retaining the same byte limit.
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`${label} at ${target} exceeds the ${maxBytes}-byte limit.`);
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw new Error(`${label} at ${target} exceeds the ${maxBytes}-byte limit.`);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
}

function fallbackIdFromUrl(url: string): string | undefined {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    const base = last.replace(/\.(md|markdown|json)$/i, '');
    const slug = normalizeSkillId(base);
    return slug || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fetch a skill from an https URL (raw GitHub, a GitHub blob URL — converted
 * to raw — or any https .md/.json document), parse + validate it, register it
 * dynamically and persist it to `<dataDir>/skills-library.json`.
 * Timeout 15s, max 200KB. Throws clear errors.
 */
export async function installSkillFromUrl(url: string, dataDir?: string): Promise<AgentSkill> {
  const target = normalizeSkillUrl(url);
  const fallbackId = fallbackIdFromUrl(target);
  let fetched: { response: Response; url: string };
  try {
    fetched = await fetchWithValidatedRedirects(target, {
      timeoutMs: SKILL_FETCH_TIMEOUT_MS,
      headers: { Accept: 'text/markdown, text/plain, application/json, */*', 'User-Agent': 'breadbox-skill-installer/1.0' },
      normalizeUrl: normalizeSkillUrl,
      allowPrivate: (u) => {
        const host = u.hostname.toLowerCase();
        const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
        return u.protocol === 'http:' && local && process.env.ALLOW_LOCAL_SKILL_URLS === 'true';
      },
    });
  } catch (e) {
    throw new Error(`Could not fetch skill from ${target}: ${(e as Error)?.message ?? String(e)}`);
  }
  const { response: res, url: currentUrl } = fetched;
  if (!res.ok) throw new Error(`Fetching skill from ${target} failed (HTTP ${res.status}).`);
  const content = await readResponseWithLimit(res, MAX_SKILL_BYTES, target);
  if (!content.trim()) throw new Error(`Skill at ${target} is empty.`);

  const trimmed = content.trim();
  const format: 'markdown' | 'json' =
    trimmed.startsWith('{') && trimmed.endsWith('}') ? 'json' : /\.json$/i.test(new URL(currentUrl).pathname) ? 'json' : 'markdown';
  const skill = parseSkillContent(content, { format, fallbackId });
  const id = String(skill.id);
  registerSkill(skill, 'installed');
  installedRecords.set(id, { id, url: target, format, content, installedAt: new Date().toISOString() });
  if (typeof dataDir === 'string' && dataDir.trim()) activeDataDir = resolve(dataDir);
  persistInstalledSkills();
  return skill;
}

/**
 * Remove an installed skill (by id): unregisters it, restores the bundled copy
 * when an installed skill shadowed a bundled id, and updates the persisted
 * store. Returns false when no installed skill with that id exists.
 */
export function removeInstalledSkill(id: string, dataDir?: string): boolean {
  const key = String(id ?? '').trim();
  if (!installedRecords.has(key)) return false;
  installedRecords.delete(key);
  const bundled = bundledSkillById(key);
  dynamicSkills.delete(key);
  skillSources.delete(key);
  if (bundled) registerSkill(bundled, 'bundled');
  if (typeof dataDir === 'string' && dataDir.trim()) activeDataDir = resolve(dataDir);
  persistInstalledSkills();
  return true;
}

/** List the installed-skill persistence records currently held in memory. */
export function listInstalledSkillRecords(): InstalledSkillRecord[] {
  return [...installedRecords.values()].map((r) => ({ ...r }));
}

/** Test-only: wipe all dynamic registrations, installed records and caches. */
export function resetSkillRegistryForTests(): void {
  dynamicSkills.clear();
  skillSources.clear();
  installedRecords.clear();
  bundledCache = null;
  activeDataDir = null;
}
