// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Project forks, upstream attribution lineage, visibility rules, and ownership
 * checks for the Breadbox gallery. Pure and storage-agnostic so it can be
 * mounted directly inside Fastify routes or backed by any database adapter.
 */
import { randomUUID } from 'node:crypto';

export type ProjectVisibility = 'public' | 'unlisted' | 'private';

export const PROJECT_VISIBILITIES: readonly ProjectVisibility[] = [
  'public',
  'unlisted',
  'private',
] as const;

export const MAX_ATTRIBUTION_DEPTH = 64;

export class GalleryError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = 'GalleryError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class GalleryValidationError extends GalleryError {
  constructor(message: string) {
    super(message, 'GALLERY_VALIDATION_ERROR', 400);
    this.name = 'GalleryValidationError';
  }
}

export class GalleryAccessError extends GalleryError {
  constructor(message: string) {
    super(message, 'GALLERY_ACCESS_ERROR', 403);
    this.name = 'GalleryAccessError';
  }
}

export class GalleryNotFoundError extends GalleryError {
  constructor(message: string) {
    super(message, 'GALLERY_NOT_FOUND', 404);
    this.name = 'GalleryNotFoundError';
  }
}

export class GalleryConflictError extends GalleryError {
  constructor(message: string) {
    super(message, 'GALLERY_CONFLICT', 409);
    this.name = 'GalleryConflictError';
  }
}

export class ForkCycleError extends GalleryError {
  readonly cycle: string[];

  constructor(cycle: string[], message?: string) {
    super(
      message ?? `Fork lineage cycle detected: ${cycle.join(' -> ')}`,
      'FORK_CYCLE_ERROR',
      409,
    );
    this.name = 'ForkCycleError';
    this.cycle = cycle;
  }
}

export interface ActorContext {
  userId: string | null;
  isAdmin?: boolean;
}

export interface AttributionEntry {
  projectId: string;
  title: string;
  ownerId: string;
  ownerDisplayName: string | null;
  commitId: string | null;
  visibility: ProjectVisibility;
  forkedAt: string;
  /** 1 = direct parent, 2 = grandparent, etc. */
  depth: number;
}

export interface PublicAttributionEntry {
  projectId: string | null;
  title: string;
  ownerDisplayName: string | null;
  commitId: string | null;
  visibility: ProjectVisibility;
  forkedAt: string;
  depth: number;
  redacted: boolean;
}

export interface GalleryProjectRecord {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  ownerDisplayName: string | null;
  visibility: ProjectVisibility;
  sourceProjectId: string | null;
  sourceCommitId: string | null;
  rootProjectId: string;
  /** Ordered from immediate upstream parent (depth 1) up to the root project. */
  attributionChain: AttributionEntry[];
  collaboratorIds: string[];
  tags: string[];
  forkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GalleryProjectView {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  ownerDisplayName: string | null;
  visibility: ProjectVisibility;
  sourceProjectId: string | null;
  sourceCommitId: string | null;
  rootProjectId: string;
  attributionChain: PublicAttributionEntry[];
  tags: string[];
  forkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterProjectInput {
  id?: string;
  title: string;
  description?: string;
  ownerId: string;
  ownerDisplayName?: string | null;
  visibility?: ProjectVisibility;
  sourceProjectId?: string | null;
  sourceCommitId?: string | null;
  collaboratorIds?: readonly string[];
  tags?: readonly string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ForkProjectInput {
  id?: string;
  sourceProjectId: string;
  sourceCommitId?: string | null;
  title?: string;
  description?: string;
  ownerDisplayName?: string | null;
  visibility?: ProjectVisibility;
  tags?: readonly string[];
  collaboratorIds?: readonly string[];
  createdAt?: string;
}

export interface ListProjectsOptions {
  /** Include the actor's own unlisted/private projects and public projects. */
  includeOwn?: boolean;
  /** Include unlisted projects when actor is admin or owner. */
  includeUnlisted?: boolean;
  ownerId?: string;
  tag?: string;
  visibility?: ProjectVisibility;
  limit?: number;
  offset?: number;
}

export interface ForkTreeNode {
  project: GalleryProjectView;
  children: ForkTreeNode[];
}

export interface ForkRegistryOptions {
  maxAttributionDepth?: number;
  now?: () => string;
  idGenerator?: () => string;
}

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function validateProjectId(id: string, field = 'projectId'): string {
  if (typeof id !== 'string') {
    throw new GalleryValidationError(`${field} must be a string`);
  }
  const trimmed = id.trim();
  if (!trimmed || !SAFE_ID_RE.test(trimmed) || trimmed.includes('..')) {
    throw new GalleryValidationError(`Invalid ${field}: "${trimmed.slice(0, 40)}"`);
  }
  return trimmed;
}

export function validateVisibility(visibility: unknown): ProjectVisibility {
  if (
    visibility === 'public' ||
    visibility === 'unlisted' ||
    visibility === 'private'
  ) {
    return visibility;
  }
  throw new GalleryValidationError(
    `Invalid visibility "${String(visibility)}". Must be one of: ${PROJECT_VISIBILITIES.join(', ')}`,
  );
}

function normalizeTags(tags?: readonly string[]): string[] {
  if (!tags) return [];
  const out = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().toLowerCase();
    if (tag && tag.length <= 48) out.add(tag);
  }
  return [...out];
}

function normalizeCollaborators(ids: readonly string[] | undefined, ownerId: string): string[] {
  if (!ids) return [];
  const out = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (id && id !== ownerId) out.add(id);
  }
  return [...out];
}

export function isOwner(project: Pick<GalleryProjectRecord, 'ownerId'>, actor: ActorContext): boolean {
  return Boolean(actor.userId && project.ownerId === actor.userId);
}

export function isCollaborator(
  project: Pick<GalleryProjectRecord, 'collaboratorIds'>,
  actor: ActorContext,
): boolean {
  return Boolean(actor.userId && project.collaboratorIds.includes(actor.userId));
}

/**
 * Determine whether `actor` may view `project` directly (by ID/link).
 * - `public`: viewable by everyone (including anonymous viewers)
 * - `unlisted`: viewable by anyone with the direct ID/link
 * - `private`: viewable only by owner, explicit collaborators, or admin
 */
export function canViewProject(project: GalleryProjectRecord, actor: ActorContext): boolean {
  if (actor.isAdmin) return true;
  if (project.visibility === 'public' || project.visibility === 'unlisted') return true;
  return isOwner(project, actor) || isCollaborator(project, actor);
}

/**
 * Determine whether `actor` may fork `project`.
 * Forking always requires an authenticated actor (`userId !== null`) who can view the source.
 */
export function canForkProject(project: GalleryProjectRecord, actor: ActorContext): boolean {
  if (!actor.userId) return false;
  return canViewProject(project, actor);
}

/**
 * Determine whether `actor` may mutate visibility, metadata, or delete `project`.
 * Only the owner or an admin may manage a project.
 */
export function canManageProject(project: GalleryProjectRecord, actor: ActorContext): boolean {
  if (actor.isAdmin) return true;
  return isOwner(project, actor);
}

/**
 * Check whether setting `projectId`'s parent to `candidateParentId` introduces a
 * fork cycle. Returns the cycle path when a cycle is detected, or `null` if acyclic.
 */
export function detectForkCycle(
  parentById: ReadonlyMap<string, string | null>,
  projectId: string,
  candidateParentId: string | null,
  maxDepth = MAX_ATTRIBUTION_DEPTH,
): string[] | null {
  if (candidateParentId === null) return null;
  if (candidateParentId === projectId) {
    return [projectId, candidateParentId];
  }

  const visited = new Map<string, number>();
  const path: string[] = [projectId];
  let current: string | null = candidateParentId;
  let steps = 0;

  while (current !== null) {
    if (current === projectId) {
      return [...path, current];
    }
    const prevIdx = visited.get(current);
    if (prevIdx !== undefined) {
      return [...path.slice(prevIdx), current];
    }
    if (steps >= maxDepth) {
      throw new GalleryValidationError(
        `Fork lineage exceeds maximum supported depth of ${maxDepth}`,
      );
    }
    visited.set(current, path.length);
    path.push(current);
    current = parentById.get(current) ?? null;
    steps += 1;
  }

  return null;
}

/**
 * Build the full upstream attribution chain for a fork, starting from its direct
 * source project (depth 1) up to the root project.
 * Preserves historical upstream attribution snapshots captured at fork time.
 */
export function buildAttributionChain(
  projectsById: ReadonlyMap<string, GalleryProjectRecord>,
  sourceProjectId: string,
  sourceCommitId: string | null,
  forkedAt: string,
  maxDepth = MAX_ATTRIBUTION_DEPTH,
): AttributionEntry[] {
  const source = projectsById.get(sourceProjectId);
  if (!source) {
    throw new GalleryNotFoundError(`Source project "${sourceProjectId}" not found`);
  }

  const chain: AttributionEntry[] = [
    {
      projectId: source.id,
      title: source.title,
      ownerId: source.ownerId,
      ownerDisplayName: source.ownerDisplayName,
      commitId: sourceCommitId,
      visibility: source.visibility,
      forkedAt,
      depth: 1,
    },
  ];

  const seen = new Set<string>([source.id]);
  for (const upstream of source.attributionChain) {
    if (seen.has(upstream.projectId)) {
      throw new ForkCycleError([
        source.id,
        ...chain.slice(1).map((e) => e.projectId),
        upstream.projectId,
      ]);
    }
    if (chain.length >= maxDepth) {
      throw new GalleryValidationError(
        `Fork lineage exceeds maximum supported depth of ${maxDepth}`,
      );
    }
    seen.add(upstream.projectId);
    chain.push({
      ...upstream,
      depth: chain.length + 1,
    });
  }

  return chain;
}

/**
 * Redact upstream attribution entries that are currently private and not visible
 * to `actor`. Preserves chain depth and timestamps while stripping private IDs,
 * titles, owner handles, and commit references.
 */
export function redactAttributionForViewer(
  chain: readonly AttributionEntry[],
  projectsById: ReadonlyMap<string, GalleryProjectRecord>,
  actor: ActorContext,
): PublicAttributionEntry[] {
  return chain.map((entry) => {
    const live = projectsById.get(entry.projectId);
    const effectiveVisibility = live ? live.visibility : entry.visibility;
    const allowed = live
      ? canViewProject(live, actor)
      : actor.isAdmin ||
        effectiveVisibility === 'public' ||
        effectiveVisibility === 'unlisted' ||
        (actor.userId !== null && actor.userId === entry.ownerId);

    if (!allowed) {
      return {
        projectId: null,
        title: '[private project]',
        ownerDisplayName: null,
        commitId: null,
        visibility: 'private',
        forkedAt: entry.forkedAt,
        depth: entry.depth,
        redacted: true,
      };
    }

    return {
      projectId: entry.projectId,
      title: entry.title,
      ownerDisplayName: entry.ownerDisplayName,
      commitId: entry.commitId,
      visibility: effectiveVisibility,
      forkedAt: entry.forkedAt,
      depth: entry.depth,
      redacted: false,
    };
  });
}

function toProjectView(
  record: GalleryProjectRecord,
  projectsById: ReadonlyMap<string, GalleryProjectRecord>,
  actor: ActorContext,
): GalleryProjectView {
  const sourceLive = record.sourceProjectId
    ? projectsById.get(record.sourceProjectId)
    : undefined;
  const sourceVisible =
    !record.sourceProjectId ||
    (sourceLive
      ? canViewProject(sourceLive, actor)
      : actor.isAdmin ||
        (record.attributionChain[0]?.visibility !== 'private' ||
          (actor.userId !== null &&
            record.attributionChain[0]?.ownerId === actor.userId)));

  return {
    id: record.id,
    title: record.title,
    description: record.description,
    ownerId: record.ownerId,
    ownerDisplayName: record.ownerDisplayName,
    visibility: record.visibility,
    sourceProjectId: sourceVisible ? record.sourceProjectId : null,
    sourceCommitId: sourceVisible ? record.sourceCommitId : null,
    rootProjectId: record.rootProjectId,
    attributionChain: redactAttributionForViewer(record.attributionChain, projectsById, actor),
    tags: [...record.tags],
    forkCount: record.forkCount,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * In-memory registry managing gallery projects, forks, attribution lineage,
 * cycle protection, visibility gating, and ownership checks.
 */
export class ForkRegistry {
  private readonly projects = new Map<string, GalleryProjectRecord>();
  private readonly maxAttributionDepth: number;
  private readonly now: () => string;
  private readonly idGenerator: () => string;

  constructor(options: ForkRegistryOptions = {}) {
    this.maxAttributionDepth = options.maxAttributionDepth ?? MAX_ATTRIBUTION_DEPTH;
    this.now = options.now ?? (() => new Date().toISOString());
    this.idGenerator = options.idGenerator ?? (() => randomUUID());
  }

  private parentMap(): Map<string, string | null> {
    const map = new Map<string, string | null>();
    for (const [id, project] of this.projects) {
      map.set(id, project.sourceProjectId);
    }
    return map;
  }

  private requireProject(projectId: string): GalleryProjectRecord {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new GalleryNotFoundError(`Project "${projectId}" not found`);
    }
    return project;
  }

  hasProject(projectId: string): boolean {
    return this.projects.has(projectId);
  }

  size(): number {
    return this.projects.size;
  }

  /**
   * Register a root project (or seed an existing project record with validated
   * upstream lineage). Throws on ID conflicts, missing parents, or cycles.
   */
  registerProject(input: RegisterProjectInput): GalleryProjectRecord {
    const id = input.id ? validateProjectId(input.id, 'id') : validateProjectId(this.idGenerator(), 'id');
    if (this.projects.has(id)) {
      throw new GalleryConflictError(`Project "${id}" already exists`);
    }
    const title = input.title?.trim();
    if (!title) {
      throw new GalleryValidationError('Project title is required');
    }
    const ownerId = input.ownerId?.trim();
    if (!ownerId) {
      throw new GalleryValidationError('Project ownerId is required');
    }
    const visibility = validateVisibility(input.visibility ?? 'private');
    const createdAt = input.createdAt ?? this.now();
    const updatedAt = input.updatedAt ?? createdAt;

    let sourceProjectId: string | null = null;
    let sourceCommitId: string | null = null;
    let attributionChain: AttributionEntry[] = [];
    let rootProjectId = id;

    if (input.sourceProjectId !== undefined && input.sourceProjectId !== null) {
      sourceProjectId = validateProjectId(input.sourceProjectId, 'sourceProjectId');
      sourceCommitId =
        input.sourceCommitId !== undefined && input.sourceCommitId !== null
          ? validateProjectId(input.sourceCommitId, 'sourceCommitId')
          : null;

      const cycle = detectForkCycle(
        this.parentMap(),
        id,
        sourceProjectId,
        this.maxAttributionDepth,
      );
      if (cycle) {
        throw new ForkCycleError(cycle);
      }

      attributionChain = buildAttributionChain(
        this.projects,
        sourceProjectId,
        sourceCommitId,
        createdAt,
        this.maxAttributionDepth,
      );
      rootProjectId = attributionChain[attributionChain.length - 1]?.projectId ?? sourceProjectId;

      const parent = this.projects.get(sourceProjectId);
      if (parent) {
        parent.forkCount += 1;
      }
    }

    const record: GalleryProjectRecord = {
      id,
      title,
      description: input.description?.trim() ?? '',
      ownerId,
      ownerDisplayName: input.ownerDisplayName?.trim() || null,
      visibility,
      sourceProjectId,
      sourceCommitId,
      rootProjectId,
      attributionChain,
      collaboratorIds: normalizeCollaborators(input.collaboratorIds, ownerId),
      tags: normalizeTags(input.tags),
      forkCount: 0,
      createdAt,
      updatedAt,
    };

    this.projects.set(id, record);
    return { ...record, attributionChain: record.attributionChain.map((e) => ({ ...e })) };
  }

  /**
   * Fork an existing project as `actor`, preserving full upstream attribution.
   * Enforces authentication, source visibility, cycle checks, and depth limits.
   */
  forkProject(actor: ActorContext, input: ForkProjectInput): GalleryProjectView {
    if (!actor.userId) {
      throw new GalleryAccessError('Authentication is required to fork a project');
    }
    const sourceProjectId = validateProjectId(input.sourceProjectId, 'sourceProjectId');
    const source = this.requireProject(sourceProjectId);
    if (!canForkProject(source, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to fork project "${sourceProjectId}"`);
    }

    const newId = input.id
      ? validateProjectId(input.id, 'id')
      : validateProjectId(this.idGenerator(), 'id');
    if (newId === sourceProjectId) {
      throw new ForkCycleError([newId, sourceProjectId], 'A project cannot fork itself');
    }
    if (this.projects.has(newId)) {
      throw new GalleryConflictError(`Project "${newId}" already exists`);
    }

    const cycle = detectForkCycle(
      this.parentMap(),
      newId,
      sourceProjectId,
      this.maxAttributionDepth,
    );
    if (cycle) {
      throw new ForkCycleError(cycle);
    }

    const visibility = validateVisibility(input.visibility ?? 'public');
    const sourceCommitId =
      input.sourceCommitId !== undefined && input.sourceCommitId !== null
        ? validateProjectId(input.sourceCommitId, 'sourceCommitId')
        : null;
    const now = input.createdAt ?? this.now();

    const attributionChain = buildAttributionChain(
      this.projects,
      sourceProjectId,
      sourceCommitId,
      now,
      this.maxAttributionDepth,
    );
    const rootProjectId = attributionChain[attributionChain.length - 1]?.projectId ?? sourceProjectId;

    const fork: GalleryProjectRecord = {
      id: newId,
      title: input.title?.trim() || `${source.title} (Fork)`,
      description: input.description !== undefined ? input.description.trim() : source.description,
      ownerId: actor.userId,
      ownerDisplayName: input.ownerDisplayName?.trim() || null,
      visibility,
      sourceProjectId,
      sourceCommitId,
      rootProjectId,
      attributionChain,
      collaboratorIds: normalizeCollaborators(input.collaboratorIds, actor.userId),
      tags: input.tags ? normalizeTags(input.tags) : [...source.tags],
      forkCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    source.forkCount += 1;
    this.projects.set(newId, fork);
    return toProjectView(fork, this.projects, actor);
  }

  /**
   * Fetch a single project by ID, enforcing visibility rules for `actor`.
   */
  getProject(projectId: string, actor: ActorContext): GalleryProjectView {
    const id = validateProjectId(projectId);
    const project = this.requireProject(id);
    if (!canViewProject(project, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to view project "${id}"`);
    }
    return toProjectView(project, this.projects, actor);
  }

  /**
   * List projects visible to `actor`. By default only `public` projects are returned
   * (unlisted projects are intentionally excluded from browse listings unless requested
   * by their owner/admin via `includeUnlisted`).
   */
  listProjects(actor: ActorContext, options: ListProjectsOptions = {}): GalleryProjectView[] {
    const tagFilter = options.tag?.trim().toLowerCase() || null;
    const ownerFilter = options.ownerId?.trim() || null;
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
    const offset = Math.max(0, options.offset ?? 0);

    const results: GalleryProjectRecord[] = [];
    for (const project of this.projects.values()) {
      if (ownerFilter && project.ownerId !== ownerFilter) continue;
      if (tagFilter && !project.tags.includes(tagFilter)) continue;
      if (options.visibility && project.visibility !== options.visibility) continue;

      const isSelfOwned = isOwner(project, actor) || Boolean(actor.isAdmin);
      const isCollab = isCollaborator(project, actor);

      if (project.visibility === 'public') {
        results.push(project);
      } else if (project.visibility === 'unlisted') {
        if (options.includeUnlisted && (isSelfOwned || isCollab)) {
          results.push(project);
        } else if (options.includeOwn && isSelfOwned) {
          results.push(project);
        }
      } else if (project.visibility === 'private') {
        if ((options.includeOwn || options.visibility === 'private') && (isSelfOwned || isCollab)) {
          results.push(project);
        }
      }
    }

    results.sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) return b.updatedAt.localeCompare(a.updatedAt);
      return a.id.localeCompare(b.id);
    });

    return results
      .slice(offset, offset + limit)
      .map((project) => toProjectView(project, this.projects, actor));
  }

  /**
   * List direct forks of a given project that `actor` is permitted to see.
   * Unlisted forks are excluded unless `actor` owns them (or is admin).
   */
  listForks(projectId: string, actor: ActorContext): GalleryProjectView[] {
    const id = validateProjectId(projectId);
    const source = this.requireProject(id);
    if (!canViewProject(source, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to view forks of project "${id}"`);
    }

    const forks: GalleryProjectRecord[] = [];
    for (const project of this.projects.values()) {
      if (project.sourceProjectId !== id) continue;
      const privileged = isOwner(project, actor) || isCollaborator(project, actor) || Boolean(actor.isAdmin);
      if (project.visibility === 'public' || privileged) {
        forks.push(project);
      }
    }

    forks.sort((a, b) => {
      if (a.createdAt !== b.createdAt) return b.createdAt.localeCompare(a.createdAt);
      return a.id.localeCompare(b.id);
    });

    return forks.map((f) => toProjectView(f, this.projects, actor));
  }

  /**
   * Return the attribution lineage chain for a project, redacting any private
   * upstream entries that `actor` cannot view.
   */
  getAttributionLineage(projectId: string, actor: ActorContext): PublicAttributionEntry[] {
    const id = validateProjectId(projectId);
    const project = this.requireProject(id);
    if (!canViewProject(project, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to view lineage of project "${id}"`);
    }
    return redactAttributionForViewer(project.attributionChain, this.projects, actor);
  }

  /**
   * Build a visible downstream fork tree rooted at `projectId`.
   */
  getForkTree(projectId: string, actor: ActorContext, maxDepth = 10): ForkTreeNode {
    const id = validateProjectId(projectId);
    const root = this.requireProject(id);
    if (!canViewProject(root, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to view fork tree for "${id}"`);
    }

    const buildNode = (record: GalleryProjectRecord, depth: number): ForkTreeNode => {
      const children: ForkTreeNode[] = [];
      if (depth < maxDepth) {
        for (const candidate of this.projects.values()) {
          if (candidate.sourceProjectId !== record.id) continue;
          const privileged =
            isOwner(candidate, actor) ||
            isCollaborator(candidate, actor) ||
            Boolean(actor.isAdmin);
          if (candidate.visibility === 'public' || privileged) {
            children.push(buildNode(candidate, depth + 1));
          }
        }
        children.sort((a, b) => a.project.createdAt.localeCompare(b.project.createdAt));
      }
      return {
        project: toProjectView(record, this.projects, actor),
        children,
      };
    };

    return buildNode(root, 0);
  }

  /**
   * Update a project's visibility. Owner (or admin) only.
   */
  updateVisibility(
    actor: ActorContext,
    projectId: string,
    visibility: ProjectVisibility,
  ): GalleryProjectView {
    const id = validateProjectId(projectId);
    const project = this.requireProject(id);
    if (!canManageProject(project, actor)) {
      throw new GalleryAccessError(
        `Only the owner may change visibility of project "${id}"`,
      );
    }
    const next = validateVisibility(visibility);
    project.visibility = next;
    project.updatedAt = this.now();
    return toProjectView(project, this.projects, actor);
  }

  /**
   * Reparent a fork to a new upstream project while enforcing ownership,
   * visibility, cycle protection, and recomputing downstream attribution chains.
   */
  reparentFork(
    actor: ActorContext,
    projectId: string,
    newSourceProjectId: string | null,
    newSourceCommitId: string | null = null,
  ): GalleryProjectView {
    const id = validateProjectId(projectId);
    const project = this.requireProject(id);
    if (!canManageProject(project, actor)) {
      throw new GalleryAccessError(`Only the owner may reparent project "${id}"`);
    }

    const oldSourceId = project.sourceProjectId;
    if (newSourceProjectId === null) {
      if (oldSourceId) {
        const oldParent = this.projects.get(oldSourceId);
        if (oldParent && oldParent.forkCount > 0) oldParent.forkCount -= 1;
      }
      project.sourceProjectId = null;
      project.sourceCommitId = null;
      project.attributionChain = [];
      project.rootProjectId = project.id;
      project.updatedAt = this.now();
      this.recomputeDescendantChains(project.id);
      return toProjectView(project, this.projects, actor);
    }

    const targetId = validateProjectId(newSourceProjectId, 'newSourceProjectId');
    const target = this.requireProject(targetId);
    if (!canViewProject(target, actor)) {
      throw new GalleryAccessError(`Actor is not permitted to link project "${targetId}"`);
    }

    const cycle = detectForkCycle(
      this.parentMap(),
      id,
      targetId,
      this.maxAttributionDepth,
    );
    if (cycle) {
      throw new ForkCycleError(cycle);
    }

    const now = this.now();
    const commitId =
      newSourceCommitId !== null ? validateProjectId(newSourceCommitId, 'newSourceCommitId') : null;
    const nextChain = buildAttributionChain(
      this.projects,
      targetId,
      commitId,
      now,
      this.maxAttributionDepth,
    );

    if (oldSourceId && oldSourceId !== targetId) {
      const oldParent = this.projects.get(oldSourceId);
      if (oldParent && oldParent.forkCount > 0) oldParent.forkCount -= 1;
    }
    if (oldSourceId !== targetId) {
      target.forkCount += 1;
    }

    project.sourceProjectId = targetId;
    project.sourceCommitId = commitId;
    project.attributionChain = nextChain;
    project.rootProjectId = nextChain[nextChain.length - 1]?.projectId ?? targetId;
    project.updatedAt = now;
    this.recomputeDescendantChains(project.id);
    return toProjectView(project, this.projects, actor);
  }

  private recomputeDescendantChains(parentId: string): void {
    const queue: string[] = [parentId];
    const visited = new Set<string>([parentId]);

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const candidate of this.projects.values()) {
        if (candidate.sourceProjectId !== currentId) continue;
        if (visited.has(candidate.id)) {
          throw new ForkCycleError([currentId, candidate.id]);
        }
        visited.add(candidate.id);
        candidate.attributionChain = buildAttributionChain(
          this.projects,
          currentId,
          candidate.sourceCommitId,
          candidate.createdAt,
          this.maxAttributionDepth,
        );
        candidate.rootProjectId =
          candidate.attributionChain[candidate.attributionChain.length - 1]?.projectId ?? currentId;
        queue.push(candidate.id);
      }
    }
  }

  /**
   * Delete a project. Owner (or admin) only.
   * Existing downstream forks keep their captured attribution snapshot.
   */
  deleteProject(actor: ActorContext, projectId: string): void {
    const id = validateProjectId(projectId);
    const project = this.requireProject(id);
    if (!canManageProject(project, actor)) {
      throw new GalleryAccessError(`Only the owner may delete project "${id}"`);
    }
    if (project.sourceProjectId) {
      const parent = this.projects.get(project.sourceProjectId);
      if (parent && parent.forkCount > 0) {
        parent.forkCount -= 1;
      }
    }
    this.projects.delete(id);
  }
}
