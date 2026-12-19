// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_TOOLS } from '../src/tools.js';
import {
  KNOWN_AGENT_TOOL_NAMES,
  VALID_VERIFIER_IDS,
  getDynamicSkill,
  getDynamicSkillSource,
  getInstalledSkillUrl,
  installSkillFromUrl,
  listBundledLibrarySkills,
  listDynamicSkills,
  listInstalledSkillRecords,
  loadInstalledSkills,
  normalizeSkillUrl,
  parseSkillJson,
  parseSkillMarkdown,
  registerDynamicSkill,
  removeInstalledSkill,
  resetSkillRegistryForTests,
  unregisterDynamicSkill,
} from '../src/skillRegistry.js';

const SKILL_MD = `---
name: Custom Test Skill
id: custom-test-skill
description: "A fixture SKILL.md used by the skills-library tests"
triggers:
  - \\bfixture\\b
  - testskill
keywords: [alpha, beta]
tools:
  - get_project_summary
  - vfs_read
verificationContract:
  - erc
  - compile
requiresVerifiedEmail: true
---

# Fixture playbook

1. Inspect the project.
2. Read only what is needed.
`;

const SKILL_JSON = JSON.stringify({
  id: 'json-test-skill',
  name: 'JSON Test Skill',
  description: 'A fixture JSON skill used by the skills-library tests',
  triggers: ['jsonskill'],
  tools: ['get_netlist', 'run_verifiers'],
  verificationContract: ['erc'],
  playbook: 'Read the netlist and run the ERC verifier.',
});

describe('skills library — tool/verifier validation lists', () => {
  it('KNOWN_AGENT_TOOL_NAMES exactly mirrors AGENT_TOOLS names', () => {
    expect([...KNOWN_AGENT_TOOL_NAMES].sort()).toEqual(AGENT_TOOLS.map((t) => t.name).sort());
  });

  it('VALID_VERIFIER_IDS covers the five deterministic verifier gates', () => {
    expect([...VALID_VERIFIER_IDS].sort()).toEqual(['cad', 'compile', 'erc', 'mechanical', 'sim']);
  });
});

describe('skills library — bundled library skills', () => {
  it('ships 6 valid bundled skills (pcb-design, mechanical-cad, ros2-integration, esp-idf, power-electronics, sensor-calibration)', () => {
    const bundled = listBundledLibrarySkills();
    expect(bundled.map((s) => s.id).sort()).toEqual(
      ['esp-idf', 'mechanical-cad', 'pcb-design', 'power-electronics', 'ros2-integration', 'sensor-calibration'].sort(),
    );
    for (const skill of bundled) {
      expect(skill.name).toBeTruthy();
      expect(skill.description).toBeTruthy();
      expect(skill.playbook.length).toBeGreaterThan(80);
      expect(skill.triggers.length).toBeGreaterThan(0);
      expect(skill.tools.length).toBeGreaterThan(0);
      for (const t of skill.tools) expect(KNOWN_AGENT_TOOL_NAMES).toContain(t);
      for (const v of skill.verificationContract) expect(VALID_VERIFIER_IDS).toContain(v);
    }
    expect(new Set(bundled.map((s) => s.id)).size).toBe(bundled.length);
  });

  it('triggers match relevant prompts', () => {
    const bundled = listBundledLibrarySkills();
    const pcb = bundled.find((s) => s.id === 'pcb-design');
    const esp = bundled.find((s) => s.id === 'esp-idf');
    expect(pcb?.triggers.some((r) => r.test('Design a PCB carrier board'))).toBe(true);
    expect(esp?.triggers.some((r) => r.test('set up an ESP32 idf.py project'))).toBe(true);
  });
});

describe('skills library — SKILL.md / JSON parsing', () => {
  it('parses YAML frontmatter + playbook body', () => {
    const skill = parseSkillMarkdown(SKILL_MD);
    expect(String(skill.id)).toBe('custom-test-skill');
    expect(skill.name).toBe('Custom Test Skill');
    expect(skill.description).toContain('fixture');
    expect(skill.playbook).toContain('Fixture playbook');
    expect(skill.tools).toEqual(['get_project_summary', 'vfs_read']);
    expect(skill.verificationContract).toEqual(['erc', 'compile']);
    expect(skill.requiresVerifiedEmail).toBe(true);
    // triggers + keywords both become case-insensitive regexes
    expect(skill.triggers.some((r) => r.test('a FIXTURE prompt'))).toBe(true);
    expect(skill.triggers.some((r) => r.test('mentions ALPHA keyword'))).toBe(true);
  });

  it('falls back to a slugified id from the name and a fallbackId', () => {
    const noId = parseSkillMarkdown(SKILL_MD.replace(/id: custom-test-skill\n/, ''), 'fallback-id');
    expect(String(noId.id)).toBe('fallback-id');
    const noIdNoFallback = parseSkillMarkdown(SKILL_MD.replace(/id: custom-test-skill\n/, ''));
    expect(String(noIdNoFallback.id)).toBe('custom-test-skill');
  });

  it('rejects invalid skills with clear errors', () => {
    expect(() => parseSkillMarkdown('no frontmatter here')).toThrow(/frontmatter/i);
    expect(() => parseSkillMarkdown(SKILL_MD.replace('  - vfs_read', '  - not_a_real_tool'))).toThrow(/unknown tool/i);
    expect(() => parseSkillMarkdown(SKILL_MD.replace('  - compile', '  - verdict'))).toThrow(/verifier/i);
    expect(() => parseSkillMarkdown(SKILL_MD.replace('name: Custom Test Skill\n', ''))).toThrow(/"name"/i);
    expect(() => parseSkillMarkdown(SKILL_MD.split('---').slice(0, 2).join('---') + '---\n')).toThrow(/playbook/i);
    expect(() => parseSkillMarkdown('---\nname: Clash\ndescription: d\ntools: [get_netlist]\n---\nplaybook', 'hardware-architect')).toThrow(
      /built-in/i,
    );
  });

  it('parses JSON skills', () => {
    const skill = parseSkillJson(SKILL_JSON);
    expect(String(skill.id)).toBe('json-test-skill');
    expect(skill.name).toBe('JSON Test Skill');
    expect(skill.tools).toEqual(['get_netlist', 'run_verifiers']);
    expect(skill.playbook).toContain('ERC verifier');
    expect(() => parseSkillJson('{not json')).toThrow(/invalid/i);
    expect(() => parseSkillJson('{"name":"x","description":"d"}')).toThrow(/playbook/i);
  });
});

describe('skills library — dynamic registry', () => {
  afterEach(() => resetSkillRegistryForTests());

  it('registers, lists, looks up and unregisters dynamic skills', () => {
    const skill = parseSkillMarkdown(SKILL_MD);
    registerDynamicSkill(skill);
    expect(getDynamicSkill('custom-test-skill')).toBeDefined();
    expect(listDynamicSkills().map((s) => String(s.id))).toContain('custom-test-skill');
    expect(getDynamicSkillSource('custom-test-skill')).toBe('installed');
    expect(unregisterDynamicSkill('custom-test-skill')).toBe(true);
    expect(getDynamicSkill('custom-test-skill')).toBeUndefined();
    expect(unregisterDynamicSkill('custom-test-skill')).toBe(false);
  });

  it('loadInstalledSkills registers bundled + persisted installed skills, and removeInstalledSkill persists removal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bbx-skills-'));
    try {
      writeFileSync(
        join(dir, 'skills-library.json'),
        JSON.stringify({
          version: 1,
          skills: [{ id: 'custom-test-skill', url: 'https://example.com/skill.md', format: 'markdown', content: SKILL_MD, installedAt: '2026-01-01T00:00:00.000Z' }],
        }),
      );
      await loadInstalledSkills(dir);
      expect(getDynamicSkill('custom-test-skill')).toBeDefined();
      expect(getDynamicSkillSource('custom-test-skill')).toBe('installed');
      expect(getInstalledSkillUrl('custom-test-skill')).toBe('https://example.com/skill.md');
      // bundled skills are registered alongside installed ones
      expect(getDynamicSkill('pcb-design')).toBeDefined();
      expect(getDynamicSkillSource('pcb-design')).toBe('bundled');
      expect(listInstalledSkillRecords().map((r) => r.id)).toContain('custom-test-skill');

      expect(removeInstalledSkill('custom-test-skill', dir)).toBe(true);
      expect(getDynamicSkill('custom-test-skill')).toBeUndefined();
      const store = JSON.parse(readFileSync(join(dir, 'skills-library.json'), 'utf8'));
      expect(store.skills.map((s: { id: string }) => s.id)).not.toContain('custom-test-skill');
      expect(removeInstalledSkill('custom-test-skill', dir)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loadInstalledSkills tolerates a missing or corrupt store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bbx-skills-empty-'));
    try {
      await expect(loadInstalledSkills(dir)).resolves.toBeUndefined();
      writeFileSync(join(dir, 'skills-library.json'), '{corrupt json');
      await expect(loadInstalledSkills(dir)).resolves.toBeUndefined();
      expect(getDynamicSkill('pcb-design')).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('skills library — install from URL', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? '';
      if (url === '/skill.md') {
        res.writeHead(200, { 'Content-Type': 'text/markdown' });
        res.end(SKILL_MD);
      } else if (url === '/skill.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(SKILL_JSON);
      } else if (url === '/bad-tool.md') {
        res.writeHead(200, { 'Content-Type': 'text/markdown' });
        res.end(SKILL_MD.replace('  - vfs_read', '  - definitely_not_a_tool'));
      } else if (url === '/big.md') {
        const body = 'x'.repeat(200 * 1024 + 100);
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': String(body.length) });
        res.end(body);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(() => {
    server.close();
  });
  afterEach(() => resetSkillRegistryForTests());

  it('normalizeSkillUrl converts GitHub blob URLs to raw, keeps raw https, and blocks unsafe protocols', () => {
    const prevAllow = process.env.ALLOW_LOCAL_SKILL_URLS;
    delete process.env.ALLOW_LOCAL_SKILL_URLS;
    try {
      expect(normalizeSkillUrl('https://github.com/owner/repo/blob/main/skills/my-skill.md')).toBe(
        'https://raw.githubusercontent.com/owner/repo/main/skills/my-skill.md',
      );
      expect(normalizeSkillUrl('https://github.com/owner/repo/raw/dev/skills/s.json')).toBe(
        'https://raw.githubusercontent.com/owner/repo/dev/skills/s.json',
      );
      expect(normalizeSkillUrl('https://raw.githubusercontent.com/o/r/main/s.md')).toBe('https://raw.githubusercontent.com/o/r/main/s.md');
      expect(() => normalizeSkillUrl('http://example.com/skill.md')).toThrow(/https/i);
      expect(() => normalizeSkillUrl('http://127.0.0.1:8000/skill.md')).toThrow(/ALLOW_LOCAL_SKILL_URLS/i);
      expect(() => normalizeSkillUrl('http://localhost:8000/skill.md')).toThrow(/ALLOW_LOCAL_SKILL_URLS/i);
      expect(() => normalizeSkillUrl('http://[::1]:8000/skill.md')).toThrow(/ALLOW_LOCAL_SKILL_URLS/i);
      expect(() => normalizeSkillUrl('ftp://example.com/skill.md')).toThrow(/https/i);
      expect(() => normalizeSkillUrl('')).toThrow(/empty/i);
      process.env.ALLOW_LOCAL_SKILL_URLS = 'true';
      expect(normalizeSkillUrl('http://127.0.0.1:8000/skill.md')).toBe('http://127.0.0.1:8000/skill.md');
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOCAL_SKILL_URLS;
      else process.env.ALLOW_LOCAL_SKILL_URLS = prevAllow;
    }
  });

  it('installs a markdown skill over http (localhost) and persists it to skills-library.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bbx-skills-install-'));
    const prevAllow = process.env.ALLOW_LOCAL_SKILL_URLS;
    process.env.ALLOW_LOCAL_SKILL_URLS = 'true';
    try {
      const skill = await installSkillFromUrl(`${baseUrl}/skill.md`, dir);
      expect(String(skill.id)).toBe('custom-test-skill');
      expect(getDynamicSkill('custom-test-skill')).toBeDefined();
      expect(getDynamicSkillSource('custom-test-skill')).toBe('installed');
      expect(getInstalledSkillUrl('custom-test-skill')).toBe(`${baseUrl}/skill.md`);
      const store = JSON.parse(readFileSync(join(dir, 'skills-library.json'), 'utf8'));
      expect(store.skills).toHaveLength(1);
      expect(store.skills[0].id).toBe('custom-test-skill');
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOCAL_SKILL_URLS;
      else process.env.ALLOW_LOCAL_SKILL_URLS = prevAllow;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('installs a JSON skill and survives a reload from the persisted store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bbx-skills-json-'));
    const prevAllow = process.env.ALLOW_LOCAL_SKILL_URLS;
    process.env.ALLOW_LOCAL_SKILL_URLS = 'true';
    try {
      const skill = await installSkillFromUrl(`${baseUrl}/skill.json`, dir);
      expect(String(skill.id)).toBe('json-test-skill');
      resetSkillRegistryForTests();
      await loadInstalledSkills(dir);
      expect(getDynamicSkill('json-test-skill')).toBeDefined();
      expect(getDynamicSkillSource('json-test-skill')).toBe('installed');
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOCAL_SKILL_URLS;
      else process.env.ALLOW_LOCAL_SKILL_URLS = prevAllow;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects oversized skills, invalid tool lists and HTTP failures with clear errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bbx-skills-err-'));
    const prevAllow = process.env.ALLOW_LOCAL_SKILL_URLS;
    process.env.ALLOW_LOCAL_SKILL_URLS = 'true';
    try {
      await expect(installSkillFromUrl(`${baseUrl}/big.md`, dir)).rejects.toThrow(/too large|exceeds/i);
      await expect(installSkillFromUrl(`${baseUrl}/bad-tool.md`, dir)).rejects.toThrow(/unknown tool/i);
      await expect(installSkillFromUrl(`${baseUrl}/missing.md`, dir)).rejects.toThrow(/HTTP 404/);
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOCAL_SKILL_URLS;
      else process.env.ALLOW_LOCAL_SKILL_URLS = prevAllow;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
