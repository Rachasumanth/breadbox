// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';
import { catalog as defaultCatalog } from '@breadbox/catalog';
import type { PartLookup } from '@breadbox/schema';
import { authUserFromRequest } from '../auth.js';
import type { ClassroomStore } from './store.js';
import {
  ClassroomError,
  createAssignmentSchema,
  createClassroomSchema,
  createSubmissionSchema,
  enrollMemberSchema,
  manualGradeSchema,
  updateAssignmentSchema,
  updateClassroomSchema,
  updateEnrollmentSchema,
  type ClassroomActor,
  type ClassroomRole,
} from './types.js';

export interface ClassroomRouteDeps {
  store: ClassroomStore;
  /** Optional catalog lookup override; defaults to the live @breadbox/catalog. */
  catalog?: PartLookup;
  /** Optional session resolver override; defaults to Breadbox's session cookie/Bearer auth. */
  getUser?: (req: FastifyRequest) => ClassroomActor | undefined;
  /** Optional ISO clock override for deterministic timestamps. */
  now?: () => string;
  /** Route prefix (defaults to "/api/classroom"). */
  prefix?: string;
}

const MAX_SUBMISSION_BODY_BYTES = 4 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 256 * 1024;

function defaultGetUser(req: FastifyRequest): ClassroomActor | undefined {
  const user = authUserFromRequest(req);
  if (!user) return undefined;
  return {
    id: user.id,
    displayName: user.name?.trim() || user.email?.trim() || 'Member',
  };
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof ClassroomError) {
    return reply.code(err.statusCode).send({ error: err.message, code: err.code });
  }
  throw err;
}

function parseBody<T>(schema: ZodType<T>, raw: unknown, reply: FastifyReply): T | undefined {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    reply.code(400).send({
      error: 'Invalid request body',
      code: 'VALIDATION_ERROR',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return undefined;
  }
  return parsed.data;
}

function isStaff(role: ClassroomRole): boolean {
  return role === 'instructor' || role === 'ta';
}

export function registerClassroomStudioRoutes(app: FastifyInstance, deps: ClassroomRouteDeps): void {
  const store = deps.store;
  const catalog = deps.catalog ?? defaultCatalog;
  const resolveUser = deps.getUser ?? defaultGetUser;
  const now = deps.now ?? (() => new Date().toISOString());
  const prefix = (deps.prefix ?? '/api/classroom').replace(/\/+$/, '');

  function requireActor(req: FastifyRequest, reply: FastifyReply): ClassroomActor | undefined {
    const actor = resolveUser(req);
    if (!actor || !actor.id) {
      reply.code(401).send({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
      return undefined;
    }
    return actor;
  }

  function requireClassroomRole(
    req: FastifyRequest,
    reply: FastifyReply,
    classroomId: string,
    allowedRoles: readonly ClassroomRole[],
  ): { actor: ClassroomActor; role: ClassroomRole } | undefined {
    const actor = requireActor(req, reply);
    if (!actor) return undefined;
    if (!store.getClassroom(classroomId)) {
      reply.code(404).send({ error: `Classroom "${classroomId}" not found`, code: 'NOT_FOUND' });
      return undefined;
    }
    const role = store.getUserRole(classroomId, actor.id);
    if (!role) {
      reply.code(403).send({ error: 'You are not enrolled in this classroom', code: 'FORBIDDEN' });
      return undefined;
    }
    if (!allowedRoles.includes(role)) {
      reply.code(403).send({ error: `Insufficient classroom role (requires ${allowedRoles.join(' or ')})`, code: 'FORBIDDEN' });
      return undefined;
    }
    return { actor, role };
  }

  // ── Classrooms ─────────────────────────────────────────────────────────────

  app.post(`${prefix}/classrooms`, { bodyLimit: MAX_JSON_BODY_BYTES }, async (req, reply) => {
    const actor = requireActor(req, reply);
    if (!actor) return;
    const body = parseBody(createClassroomSchema, req.body, reply);
    if (!body) return;
    try {
      const classroom = store.createClassroom(body, actor);
      return reply.code(201).send({ classroom });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get(`${prefix}/classrooms`, async (req, reply) => {
    const actor = requireActor(req, reply);
    if (!actor) return;
    return { classrooms: store.listClassroomsForUser(actor.id) };
  });

  app.get<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
    if (!auth) return;
    const classroom = store.getClassroom(req.params.classroomId);
    return { classroom, myRole: auth.role };
  });

  app.patch<{ Params: { classroomId: string } }>(
    `${prefix}/classrooms/:classroomId`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor']);
      if (!auth) return;
      const body = parseBody(updateClassroomSchema, req.body, reply);
      if (!body) return;
      try {
        return { classroom: store.updateClassroom(req.params.classroomId, body) };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.delete<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor']);
    if (!auth) return;
    const deleted = store.deleteClassroom(req.params.classroomId);
    if (!deleted) return reply.code(404).send({ error: 'Classroom not found', code: 'NOT_FOUND' });
    return { ok: true };
  });

  // ── Roster / Enrollments ───────────────────────────────────────────────────

  app.get<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId/enrollments`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
    if (!auth) return;
    try {
      return { enrollments: store.listEnrollments(req.params.classroomId) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<{ Params: { classroomId: string } }>(
    `${prefix}/classrooms/:classroomId/enrollments`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor']);
      if (!auth) return;
      const body = parseBody(enrollMemberSchema, req.body, reply);
      if (!body) return;
      try {
        const enrollment = store.enrollMember(req.params.classroomId, body);
        return reply.code(201).send({ enrollment });
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.patch<{ Params: { classroomId: string; userId: string } }>(
    `${prefix}/classrooms/:classroomId/enrollments/:userId`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor']);
      if (!auth) return;
      const body = parseBody(updateEnrollmentSchema, req.body, reply);
      if (!body) return;
      try {
        const enrollment = store.updateEnrollment(req.params.classroomId, req.params.userId, body);
        return { enrollment };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.delete<{ Params: { classroomId: string; userId: string } }>(
    `${prefix}/classrooms/:classroomId/enrollments/:userId`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor']);
      if (!auth) return;
      try {
        const removed = store.removeEnrollment(req.params.classroomId, req.params.userId);
        if (!removed) return reply.code(404).send({ error: 'Enrollment not found', code: 'NOT_FOUND' });
        return { ok: true };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  // ── Assignments ────────────────────────────────────────────────────────────

  app.get<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId/assignments`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
    if (!auth) return;
    try {
      return { assignments: store.listAssignments(req.params.classroomId) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<{ Params: { classroomId: string } }>(
    `${prefix}/classrooms/:classroomId/assignments`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      const body = parseBody(createAssignmentSchema, req.body, reply);
      if (!body) return;
      try {
        const assignment = store.createAssignment(req.params.classroomId, body, auth.actor.id);
        return reply.code(201).send({ assignment });
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get<{ Params: { classroomId: string; assignmentId: string } }>(
    `${prefix}/classrooms/:classroomId/assignments/:assignmentId`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
      if (!auth) return;
      const assignment = store.getAssignment(req.params.classroomId, req.params.assignmentId);
      if (!assignment) return reply.code(404).send({ error: 'Assignment not found', code: 'NOT_FOUND' });
      return { assignment };
    },
  );

  app.patch<{ Params: { classroomId: string; assignmentId: string } }>(
    `${prefix}/classrooms/:classroomId/assignments/:assignmentId`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      const body = parseBody(updateAssignmentSchema, req.body, reply);
      if (!body) return;
      try {
        const assignment = store.updateAssignment(req.params.classroomId, req.params.assignmentId, body);
        return { assignment };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.delete<{ Params: { classroomId: string; assignmentId: string } }>(
    `${prefix}/classrooms/:classroomId/assignments/:assignmentId`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      const deleted = store.deleteAssignment(req.params.classroomId, req.params.assignmentId);
      if (!deleted) return reply.code(404).send({ error: 'Assignment not found', code: 'NOT_FOUND' });
      return { ok: true };
    },
  );

  // ── Submissions & Auto-Grading ─────────────────────────────────────────────

  app.post<{ Params: { classroomId: string; assignmentId: string } }>(
    `${prefix}/classrooms/:classroomId/assignments/:assignmentId/submissions`,
    { bodyLimit: MAX_SUBMISSION_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
      if (!auth) return;
      const body = parseBody(createSubmissionSchema, req.body, reply);
      if (!body) return;
      try {
        const submission = store.createSubmission(
          req.params.classroomId,
          req.params.assignmentId,
          auth.actor.id,
          body.projectDoc,
          catalog,
          { notes: body.notes, submittedAt: now() },
        );
        return reply.code(201).send({ submission });
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get<{ Params: { classroomId: string; assignmentId: string }; Querystring: { studentId?: string } }>(
    `${prefix}/classrooms/:classroomId/assignments/:assignmentId/submissions`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
      if (!auth) return;
      const requestedStudentId = req.query.studentId;
      if (!isStaff(auth.role) && requestedStudentId && requestedStudentId !== auth.actor.id) {
        return reply.code(403).send({ error: 'Students may only view their own submissions', code: 'FORBIDDEN' });
      }
      const filterStudentId = isStaff(auth.role) ? requestedStudentId : auth.actor.id;
      try {
        const submissions = store.listSubmissions(req.params.classroomId, req.params.assignmentId, filterStudentId);
        return { submissions };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get<{ Params: { classroomId: string; submissionId: string } }>(
    `${prefix}/classrooms/:classroomId/submissions/:submissionId`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta', 'student']);
      if (!auth) return;
      const submission = store.getSubmission(req.params.classroomId, req.params.submissionId);
      if (!submission) return reply.code(404).send({ error: 'Submission not found', code: 'NOT_FOUND' });
      if (!isStaff(auth.role) && submission.studentId !== auth.actor.id) {
        return reply.code(403).send({ error: 'Students may only view their own submissions', code: 'FORBIDDEN' });
      }
      return { submission };
    },
  );

  app.post<{ Params: { classroomId: string; submissionId: string } }>(
    `${prefix}/classrooms/:classroomId/submissions/:submissionId/grade`,
    { bodyLimit: MAX_JSON_BODY_BYTES },
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      const body = parseBody(manualGradeSchema, req.body, reply);
      if (!body) return;
      try {
        const submission = store.applyManualGrade(
          req.params.classroomId,
          req.params.submissionId,
          body,
          auth.actor.id,
        );
        return { submission };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { classroomId: string; submissionId: string } }>(
    `${prefix}/classrooms/:classroomId/submissions/:submissionId/regrade`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      try {
        const submission = store.regradeSubmission(req.params.classroomId, req.params.submissionId, catalog);
        return { submission };
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.delete<{ Params: { classroomId: string; submissionId: string } }>(
    `${prefix}/classrooms/:classroomId/submissions/:submissionId`,
    async (req, reply) => {
      const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
      if (!auth) return;
      const deleted = store.deleteSubmission(req.params.classroomId, req.params.submissionId);
      if (!deleted) return reply.code(404).send({ error: 'Submission not found', code: 'NOT_FOUND' });
      return { ok: true };
    },
  );

  // ── Gradebook & CSV Export ─────────────────────────────────────────────────

  app.get<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId/gradebook`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
    if (!auth) return;
    try {
      return { gradebook: store.buildGradebook(req.params.classroomId) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get<{ Params: { classroomId: string } }>(`${prefix}/classrooms/:classroomId/gradebook.csv`, async (req, reply) => {
    const auth = requireClassroomRole(req, reply, req.params.classroomId, ['instructor', 'ta']);
    if (!auth) return;
    try {
      const { filename, csv } = store.exportGradebookCsv(req.params.classroomId);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
