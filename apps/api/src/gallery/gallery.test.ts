// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ForkCycleError,
  ForkRegistry,
  GalleryAccessError,
  GalleryConflictError,
  GalleryNotFoundError,
  GalleryValidationError,
  HistoryCycleError,
  HistoryValidationError,
  assignHistoryLanes,
  buildEmbedCspHeader,
  buildEmbedUrl,
  buildEmbedViewer,
  buildHistoryDag,
  detectForkCycle,
  escapeHtml,
  findCommonAncestors,
  findHistoryCycle,
  findLowestCommonAncestor,
  normalizeSandboxFlags,
  redactEmbedSnapshot,
  safeJsonForHtml,
  topologicalSortCommits,
  validateCommitAddition,
  validateEmbedBaseUrl,
  validateEmbedToken,
  verifyEmbedTokenHash,
  type GalleryProjectRecord,
} from './index.js';

describe('ForkRegistry & attribution lineage', () => {
  it('preserves multi-generation upstream attribution chain on forks', () => {
    let clock = 0;
    const registry = new ForkRegistry({
      now: () => `2026-01-01T00:00:0${++clock}.000Z`,
    });

    registry.registerProject({
      id: 'proj-root',
      title: 'Line Follower Base',
      description: 'PID controller chassis',
      ownerId: 'u-alice',
      ownerDisplayName: 'Alice',
      visibility: 'public',
      tags: ['Robotics', 'PID'],
    });

    const fork1 = registry.forkProject(
      { userId: 'u-bob' },
      {
        id: 'proj-fork-1',
        sourceProjectId: 'proj-root',
        sourceCommitId: 'c-root-1',
        title: 'Line Follower Turbo',
        ownerDisplayName: 'Bob',
      },
    );

    const fork2 = registry.forkProject(
      { userId: 'u-carol' },
      {
        id: 'proj-fork-2',
        sourceProjectId: 'proj-fork-1',
        sourceCommitId: 'c-bob-2',
        title: 'Line Follower OLED',
        ownerDisplayName: 'Carol',
      },
    );

    expect(fork1.rootProjectId).toBe('proj-root');
    expect(fork1.sourceProjectId).toBe('proj-root');
    expect(fork1.attributionChain).toHaveLength(1);
    expect(fork1.attributionChain[0]).toMatchObject({
      projectId: 'proj-root',
      title: 'Line Follower Base',
      ownerDisplayName: 'Alice',
      commitId: 'c-root-1',
      depth: 1,
      redacted: false,
    });

    expect(fork2.rootProjectId).toBe('proj-root');
    expect(fork2.attributionChain).toHaveLength(2);
    expect(fork2.attributionChain[0].projectId).toBe('proj-fork-1');
    expect(fork2.attributionChain[0].depth).toBe(1);
    expect(fork2.attributionChain[1].projectId).toBe('proj-root');
    expect(fork2.attributionChain[1].depth).toBe(2);

    const rootView = registry.getProject('proj-root', { userId: null });
    expect(rootView.forkCount).toBe(1);

    const tree = registry.getForkTree('proj-root', { userId: null });
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].project.id).toBe('proj-fork-1');
    expect(tree.children[0].children[0].project.id).toBe('proj-fork-2');
  });

  it('enforces public/unlisted/private visibility, collaborator access, and ownership rules', () => {
    const registry = new ForkRegistry();
    registry.registerProject({
      id: 'pub-1',
      title: 'Public Bot',
      ownerId: 'u-alice',
      visibility: 'public',
    });
    registry.registerProject({
      id: 'unl-1',
      title: 'Unlisted Draft',
      ownerId: 'u-alice',
      visibility: 'unlisted',
    });
    registry.registerProject({
      id: 'prv-1',
      title: 'Secret Prototype',
      ownerId: 'u-alice',
      visibility: 'private',
      collaboratorIds: ['u-collab'],
    });

    // Anonymous browse listing only returns public projects
    expect(registry.listProjects({ userId: null }).map((p) => p.id)).toEqual(['pub-1']);

    // Unlisted is reachable by direct ID, denied to browse listing
    expect(registry.getProject('unl-1', { userId: null }).title).toBe('Unlisted Draft');
    expect(registry.listProjects({ userId: 'u-stranger' }).map((p) => p.id)).toEqual(['pub-1']);

    // Owner can include own unlisted & private projects
    const ownerIds = registry
      .listProjects({ userId: 'u-alice' }, { includeOwn: true, includeUnlisted: true })
      .map((p) => p.id);
    expect(ownerIds).toEqual(expect.arrayContaining(['pub-1', 'unl-1', 'prv-1']));

    // Private denied to strangers and anonymous, allowed to collaborator & owner
    expect(() => registry.getProject('prv-1', { userId: null })).toThrow(GalleryAccessError);
    expect(() => registry.getProject('prv-1', { userId: 'u-stranger' })).toThrow(GalleryAccessError);
    expect(registry.getProject('prv-1', { userId: 'u-collab' }).id).toBe('prv-1');
    expect(registry.getProject('prv-1', { userId: 'u-alice' }).id).toBe('prv-1');

    // Forking requires authentication and source view permission
    expect(() =>
      registry.forkProject({ userId: null }, { sourceProjectId: 'pub-1' }),
    ).toThrow(GalleryAccessError);
    expect(() =>
      registry.forkProject({ userId: 'u-stranger' }, { sourceProjectId: 'prv-1' }),
    ).toThrow(GalleryAccessError);

    // Ownership checks for visibility mutation and deletion
    expect(() =>
      registry.updateVisibility({ userId: 'u-collab' }, 'prv-1', 'public'),
    ).toThrow(GalleryAccessError);
    expect(() => registry.deleteProject({ userId: 'u-stranger' }, 'pub-1')).toThrow(
      GalleryAccessError,
    );

    const updated = registry.updateVisibility({ userId: 'u-alice' }, 'prv-1', 'public');
    expect(updated.visibility).toBe('public');
  });

  it('redacts private upstream projects from attribution lineage for unauthorized viewers', () => {
    const registry = new ForkRegistry();
    registry.registerProject({
      id: 'prv-root',
      title: 'Confidential Chassis',
      ownerId: 'u-alice',
      ownerDisplayName: 'Alice',
      visibility: 'private',
      collaboratorIds: ['u-bob'],
    });

    registry.forkProject(
      { userId: 'u-bob' },
      {
        id: 'pub-child',
        sourceProjectId: 'prv-root',
        sourceCommitId: 'c-secret-9',
        visibility: 'public',
        title: 'Derived Public Bot',
      },
    );

    const strangerView = registry.getProject('pub-child', { userId: 'u-stranger' });
    expect(strangerView.sourceProjectId).toBeNull();
    expect(strangerView.sourceCommitId).toBeNull();
    expect(strangerView.attributionChain[0]).toMatchObject({
      projectId: null,
      title: '[private project]',
      ownerDisplayName: null,
      commitId: null,
      visibility: 'private',
      redacted: true,
    });

    const ownerView = registry.getProject('pub-child', { userId: 'u-alice' });
    expect(ownerView.sourceProjectId).toBe('prv-root');
    expect(ownerView.attributionChain[0].redacted).toBe(false);
    expect(ownerView.attributionChain[0].title).toBe('Confidential Chassis');
  });

  it('rejects self-forks, reparenting cycles, duplicates, and missing parents', () => {
    const parentMap = new Map<string, string | null>([
      ['a', null],
      ['b', 'a'],
      ['c', 'b'],
    ]);
    expect(detectForkCycle(parentMap, 'a', 'c')).toEqual(['a', 'c', 'b', 'a']);
    expect(detectForkCycle(parentMap, 'b', 'b')).toEqual(['b', 'b']);
    expect(detectForkCycle(parentMap, 'd', 'c')).toBeNull();

    const registry = new ForkRegistry();
    registry.registerProject({ id: 'a', title: 'A', ownerId: 'u-1', visibility: 'public' });
    registry.forkProject({ userId: 'u-1' }, { id: 'b', sourceProjectId: 'a' });
    registry.forkProject({ userId: 'u-1' }, { id: 'c', sourceProjectId: 'b' });

    expect(() =>
      registry.forkProject({ userId: 'u-1' }, { id: 'a', sourceProjectId: 'a' }),
    ).toThrow(ForkCycleError);

    expect(() => registry.reparentFork({ userId: 'u-1' }, 'a', 'c')).toThrow(ForkCycleError);

    expect(() =>
      registry.registerProject({ id: 'a', title: 'Dup', ownerId: 'u-1' }),
    ).toThrow(GalleryConflictError);

    expect(() =>
      registry.getProject('missing', { userId: null }),
    ).toThrow(GalleryNotFoundError);

    // Valid reparent updates attribution chain
    registry.registerProject({ id: 'x', title: 'Root X', ownerId: 'u-1', visibility: 'public' });
    const reparented = registry.reparentFork({ userId: 'u-1' }, 'b', 'x', 'cx-1');
    expect(reparented.rootProjectId).toBe('x');
    expect(registry.getAttributionLineage('c', { userId: 'u-1' }).map((e) => e.projectId)).toEqual([
      'b',
      'x',
    ]);
  });

  it('hides unlisted forks from listForks unless viewer is owner or admin', () => {
    const registry = new ForkRegistry();
    registry.registerProject({ id: 'root', title: 'Root', ownerId: 'u-1', visibility: 'public' });
    registry.forkProject({ userId: 'u-2' }, { id: 'f-pub', sourceProjectId: 'root', visibility: 'public' });
    registry.forkProject({ userId: 'u-2' }, { id: 'f-unl', sourceProjectId: 'root', visibility: 'unlisted' });
    registry.forkProject({ userId: 'u-2' }, { id: 'f-prv', sourceProjectId: 'root', visibility: 'private' });

    expect(registry.listForks('root', { userId: null }).map((f) => f.id)).toEqual(['f-pub']);
    expect(registry.listForks('root', { userId: 'u-2' }).map((f) => f.id)).toEqual(
      expect.arrayContaining(['f-pub', 'f-unl', 'f-prv']),
    );
    expect(registry.listForks('root', { userId: null, isAdmin: true })).toHaveLength(3);
  });
});

describe('historyGraph DAG', () => {
  const diamondCommits = [
    { id: 'c0', parentIds: [], message: 'init', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
    { id: 'c1', parentIds: ['c0'], message: 'main-1', authorId: 'u1', timestamp: '2026-01-01T00:01:00Z', branch: 'main' },
    { id: 'c2', parentIds: ['c0'], message: 'feat-1', authorId: 'u2', timestamp: '2026-01-01T00:02:00Z', branch: 'feat' },
    { id: 'c3', parentIds: ['c1'], message: 'main-2', authorId: 'u1', timestamp: '2026-01-01T00:03:00Z', branch: 'main' },
    { id: 'c4', parentIds: ['c2'], message: 'feat-2', authorId: 'u2', timestamp: '2026-01-01T00:04:00Z', branch: 'feat' },
    { id: 'c5', parentIds: ['c3', 'c4'], message: 'merge feat', authorId: 'u1', timestamp: '2026-01-01T00:05:00Z', branch: 'main' },
  ];

  it('builds a DAG with valid topological ordering, roots, heads, and branch refs', () => {
    const dag = buildHistoryDag(diamondCommits, {
      branches: [
        { name: 'main', commitId: 'c5', isDefault: true },
        { name: 'feat', commitId: 'c4' },
      ],
    });

    expect(dag.roots).toEqual(['c0']);
    expect(dag.heads).toEqual(['c5']);
    expect(dag.nodes.get('c5')?.isMerge).toBe(true);
    expect(dag.nodes.get('c5')?.branches).toEqual(['main']);

    // Every parent appears strictly before each of its children
    for (const commit of diamondCommits) {
      const idx = dag.topoOrder.indexOf(commit.id);
      for (const parentId of commit.parentIds) {
        expect(dag.topoOrder.indexOf(parentId)).toBeLessThan(idx);
      }
    }
    expect(dag.reverseTopoOrder[0]).toBe('c5');
    expect(dag.reverseTopoOrder[dag.reverseTopoOrder.length - 1]).toBe('c0');
  });

  it('finds lowest common ancestors for diamond and criss-cross merges', () => {
    const dag = buildHistoryDag(diamondCommits);
    expect(findCommonAncestors(dag, 'c3', 'c4')).toEqual(['c0']);
    expect(findLowestCommonAncestor(dag, 'c3', 'c4')).toBe('c0');
    expect(findLowestCommonAncestor(dag, 'c5', 'c4')).toBe('c4');

    const crissCross = buildHistoryDag([
      { id: 'r', parentIds: [], message: 'root', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      { id: 'a1', parentIds: ['r'], message: 'a1', authorId: 'u1', timestamp: '2026-01-01T00:01:00Z' },
      { id: 'b1', parentIds: ['r'], message: 'b1', authorId: 'u2', timestamp: '2026-01-01T00:02:00Z' },
      { id: 'a2', parentIds: ['a1', 'b1'], message: 'a2', authorId: 'u1', timestamp: '2026-01-01T00:03:00Z' },
      { id: 'b2', parentIds: ['b1', 'a1'], message: 'b2', authorId: 'u2', timestamp: '2026-01-01T00:04:00Z' },
    ]);
    expect(findCommonAncestors(crissCross, 'a2', 'b2').sort()).toEqual(['a1', 'b1']);

    const disjoint = buildHistoryDag([
      { id: 'x', parentIds: [], message: 'x', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      { id: 'y', parentIds: [], message: 'y', authorId: 'u2', timestamp: '2026-01-01T00:01:00Z' },
    ]);
    expect(findCommonAncestors(disjoint, 'x', 'y')).toEqual([]);
    expect(findLowestCommonAncestor(disjoint, 'x', 'y')).toBeNull();
  });

  it('rejects self-cycles, multi-node cycles, duplicates, and missing parents', () => {
    expect(() =>
      topologicalSortCommits([
        { id: 'self', parentIds: ['self'], message: 'bad', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      ]),
    ).toThrow(HistoryCycleError);

    const cyclic = [
      { id: 'a', parentIds: ['c'], message: 'a', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      { id: 'b', parentIds: ['a'], message: 'b', authorId: 'u1', timestamp: '2026-01-01T00:01:00Z' },
      { id: 'c', parentIds: ['b'], message: 'c', authorId: 'u1', timestamp: '2026-01-01T00:02:00Z' },
    ];
    expect(() => buildHistoryDag(cyclic)).toThrow(HistoryCycleError);

    const map = new Map<string, readonly string[]>([
      ['a', ['c']],
      ['b', ['a']],
      ['c', ['b']],
    ]);
    expect(findHistoryCycle(map)).not.toBeNull();

    expect(() =>
      buildHistoryDag([
        { id: 'orphan', parentIds: ['missing'], message: 'm', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      ]),
    ).toThrow(HistoryValidationError);

    const dag = buildHistoryDag(diamondCommits);
    expect(validateCommitAddition(dag, 'c0', ['c5'])).not.toBeNull();
    expect(validateCommitAddition(dag, 'c6', ['c5'])).toBeNull();
  });

  it('assigns compact lanes keeping linear history in 1 lane and diamonds in 2 lanes', () => {
    const linear = buildHistoryDag([
      { id: 'l0', parentIds: [], message: '0', authorId: 'u1', timestamp: '2026-01-01T00:00:00Z' },
      { id: 'l1', parentIds: ['l0'], message: '1', authorId: 'u1', timestamp: '2026-01-01T00:01:00Z' },
      { id: 'l2', parentIds: ['l1'], message: '2', authorId: 'u1', timestamp: '2026-01-01T00:02:00Z' },
    ]);
    const linearLayout = assignHistoryLanes(linear);
    expect(linearLayout.laneCount).toBe(1);
    expect(linearLayout.nodes.map((n) => n.id)).toEqual(['l2', 'l1', 'l0']);

    const diamondLayout = assignHistoryLanes(buildHistoryDag(diamondCommits));
    expect(diamondLayout.laneCount).toBe(2);
    expect(diamondLayout.rowCount).toBe(6);

    // Every edge points strictly downward (child row < parent row)
    for (const edge of diamondLayout.edges) {
      expect(edge.fromRow).toBeLessThan(edge.toRow);
    }
    const mergeEdges = diamondLayout.edges.filter((e) => e.fromCommitId === 'c5');
    expect(mergeEdges.filter((e) => e.isMergeParent)).toHaveLength(1);
  });
});

describe('embedViewer safe builder', () => {
  const baseProject: GalleryProjectRecord = {
    id: 'proj-bot-42',
    title: 'Bot "><script>alert(1)</script> contact alice@example.com',
    description: 'Uses key sk-1234567890abcdefghijklmnop and mail bob@secret.org',
    ownerId: 'alice@example.com',
    ownerDisplayName: 'Alice (alice@example.com)',
    visibility: 'public',
    sourceProjectId: null,
    sourceCommitId: null,
    rootProjectId: 'proj-bot-42',
    attributionChain: [],
    collaboratorIds: [],
    tags: ['robot'],
    forkCount: 2,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };

  it('escapes XSS vectors in iframe HTML and JSON payload and redacts emails & secrets', () => {
    const token = 'tok_0123456789abcdef_safe';
    const result = buildEmbedViewer(
      baseProject,
      [
        {
          projectId: 'up-1',
          title: 'Upstream <img src=x onerror=alert(1)>',
          ownerDisplayName: 'Upstream (owner@upstream.io)',
          commitId: 'c-1',
          visibility: 'public',
          forkedAt: '2026-01-01T00:00:00Z',
          depth: 1,
          redacted: false,
        },
      ],
      {
        bom: [{ part: 'ESP32', qty: 1 }],
        owner_email: 'leaked@example.com',
        apiKey: 'sk-should-be-dropped',
        nested: {
          secretToken: 'ghp_123456789012345678901234',
          note: 'Email dev@team.org with Bearer abcdefghijklmnopqrstuvwxyz12345',
        },
        html: '</script><script>evil()</script>',
      },
      {
        baseUrl: 'https://app.breadbox.dev',
        token,
        commitId: 'c-42',
        width: 800,
        height: 500,
        theme: 'dark',
        frameAncestors: ['https://docs.example.edu'],
      },
    );

    // No raw HTML/script breakout anywhere in iframe markup or serialized payload
    expect(result.iframeHtml).not.toContain('<script>');
    expect(result.iframeHtml).toContain('&lt;script&gt;');
    expect(result.iframeHtml).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(result.iframeHtml).toContain('referrerpolicy="no-referrer"');
    expect(result.iframeHtml).toContain('loading="lazy"');
    expect(result.safePayloadJson).not.toContain('</script>');
    expect(result.safePayloadJson).toContain('\\u003c/script\\u003e');

    // Emails and secrets fully redacted from payload, owner, attribution, and snapshot
    const json = JSON.stringify(result.payload);
    expect(json).not.toContain('alice@example.com');
    expect(json).not.toContain('bob@secret.org');
    expect(json).not.toContain('leaked@example.com');
    expect(json).not.toContain('owner@upstream.io');
    expect(json).not.toContain('dev@team.org');
    expect(json).not.toContain('sk-1234567890abcdefghijklmnop');
    expect(json).not.toContain('sk-should-be-dropped');
    expect(json).not.toContain('ghp_123456789012345678901234');
    expect(json).not.toContain('Bearer abcdefghijklmnopqrstuvwxyz12345');

    expect(result.payload.project.owner.id).toMatch(/^usr_[a-f0-9]{12}$/);
    expect(result.payload.project.owner.displayName).toBe('Alice ([redacted-email])');
    expect(result.payload.mode).toBe('readonly');
    expect(result.cspHeader).toContain("object-src 'none'");
    expect(result.cspHeader).toContain('frame-ancestors https://docs.example.edu');
    expect(result.embedUrl).toContain('https://app.breadbox.dev/embed/proj-bot-42?');
    expect(result.embedUrl).toContain('commit=c-42');
    expect(result.embedUrl).toContain('theme=dark');
  });

  it('rejects dangerous URLs, invalid tokens, forbidden sandbox flags, and wildcard CSP', () => {
    expect(() => validateEmbedBaseUrl('javascript:alert(1)')).toThrow(GalleryValidationError);
    expect(() => validateEmbedBaseUrl('data:text/html,<script>alert(1)</script>')).toThrow(
      GalleryValidationError,
    );
    expect(() => validateEmbedBaseUrl('http://evil.example.com')).toThrow(GalleryValidationError);
    expect(() => validateEmbedBaseUrl('https://user:pass@app.breadbox.dev')).toThrow(
      GalleryValidationError,
    );
    expect(() => validateEmbedBaseUrl('https://app.breadbox.dev?x=1')).toThrow(
      GalleryValidationError,
    );
    expect(() =>
      validateEmbedBaseUrl('https://evil.example.com', { allowedHosts: ['app.breadbox.dev'] }),
    ).toThrow(GalleryValidationError);

    expect(validateEmbedBaseUrl('http://localhost:5173').origin).toBe('http://localhost:5173');
    expect(validateEmbedBaseUrl('https://app.breadbox.dev').origin).toBe('https://app.breadbox.dev');

    expect(() => validateEmbedToken('short')).toThrow(GalleryValidationError);
    expect(() => validateEmbedToken('invalid<script>token12345')).toThrow(GalleryValidationError);
    const validToken = 'valid_Token-1234567890';
    const hash = createHash('sha256').update(validToken).digest('hex');
    expect(verifyEmbedTokenHash(validToken, hash)).toBe(true);
    expect(verifyEmbedTokenHash('wrong_Token-1234567890', hash)).toBe(false);

    expect(() => normalizeSandboxFlags(['allow-top-navigation'])).toThrow(GalleryValidationError);
    expect(() => normalizeSandboxFlags(['allow-forms'])).toThrow(GalleryValidationError);
    expect(() => normalizeSandboxFlags(['allow-unknown'])).toThrow(GalleryValidationError);

    expect(() => buildEmbedCspHeader(['*'])).toThrow(GalleryValidationError);
    expect(() =>
      buildEmbedUrl('../etc/passwd', { baseUrl: 'https://app.breadbox.dev' }),
    ).toThrow(GalleryValidationError);

    // Private projects require an explicit token
    expect(() =>
      buildEmbedViewer(
        { ...baseProject, visibility: 'private' },
        [],
        null,
        { baseUrl: 'https://app.breadbox.dev' },
      ),
    ).toThrow(GalleryValidationError);
  });

  it('safely handles circular objects and HTML attribute escaping helpers', () => {
    const obj: Record<string, unknown> = { ok: true };
    obj.self = obj;
    expect(redactEmbedSnapshot(obj)).toEqual({ ok: true, self: '[circular]' });
    expect(escapeHtml(`<a href="x" onclick='y'>\`z\`</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&#96;z&#96;&lt;/a&gt;',
    );
    expect(safeJsonForHtml({ a: '<>&\u2028\u2029' })).toBe(
      '{"a":"\\u003c\\u003e\\u0026\\u2028\\u2029"}',
    );
  });
});
