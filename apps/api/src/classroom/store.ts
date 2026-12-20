// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { PartLookup, ProjectDoc } from '@breadbox/schema';
import { atomicWriteFileSync } from '../persistence.js';
import { autoGradeSubmission, computeLateStatus } from './autograder.js';
import {
  CLASSROOM_BOUNDS,
  ClassroomError,
  clampScore,
  roundScore,
  validateMergedRubric,
  type Assignment,
  type Classroom,
  type ClassroomRole,
  type ClassroomStoreSnapshot,
  type CreateAssignmentInput,
  type CreateClassroomInput,
  type EnrollMemberInput,
  type Enrollment,
  type Gradebook,
  type GradebookRow,
  type ManualGradeInput,
  type Submission,
  type UpdateAssignmentInput,
  type UpdateClassroomInput,
  type UpdateEnrollmentInput,
} from './types.js';

export interface ClassroomStoreOptions {
  /** Optional JSON file path for atomic persistence (`atomicWriteFileSync`, mode 0o600). */
  persistPath?: string;
  /** Clock provider for deterministic testing. */
  now?: () => string;
  /** Capacity overrides. */
  maxClassrooms?: number;
  maxRosterSize?: number;
  maxAssignmentsPerClassroom?: number;
  maxSubmissionsPerAssignment?: number;
  maxAttemptsPerStudent?: number;
}

const FORMULA_TRIGGER_RE = /^(?:[\t\r]|[ ]*[=+\-@\t\r])/;

/**
 * Neutralize spreadsheet formula injection (OWASP CSV Injection mitigation).
 * Prefixes cells starting with `=`, `+`, `-`, `@`, tab, CR (or spaces before
 * one of those characters) with a leading single quote.
 */
export function neutralizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (raw.length === 0) return '';
  if (FORMULA_TRIGGER_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Escape a single CSV cell with formula-injection neutralization and RFC 4180 quoting.
 */
export function escapeCsvCell(value: unknown): string {
  const safe = neutralizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Sanitize a Content-Disposition filename stem to prevent header injection or path issues.
 */
export function sanitizeCsvFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${cleaned || 'classroom'}-gradebook.csv`;
}

/**
 * Format a Gradebook object as RFC 4180 CSV with formula-injection neutralization.
 */
export function formatGradebookCsv(gradebook: Gradebook): string {
  const headers = [
    'Student ID',
    'Display Name',
    ...gradebook.assignments.map((a) => `${a.title} (${a.maxPoints})`),
    'Total Score',
    'Total Possible',
    'Percentage (%)',
  ];
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const row of gradebook.rows) {
    const cells: Array<string | number> = [row.studentId, row.displayName];
    for (const a of gradebook.assignments) {
      const entry = row.scores[a.id];
      cells.push(entry ? entry.score : '');
    }
    cells.push(row.totalScore, row.totalPossible, row.percentage);
    lines.push(cells.map(escapeCsvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function enrollmentKey(classroomId: string, userId: string): string {
  return `${classroomId}\0${userId}`;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export class ClassroomStore {
  private readonly classrooms = new Map<string, Classroom>();
  private readonly enrollments = new Map<string, Enrollment>();
  private readonly assignments = new Map<string, Assignment>();
  private readonly submissions = new Map<string, Submission>();

  private readonly persistPath?: string;
  private readonly now: () => string;
  private readonly maxClassrooms: number;
  private readonly maxRosterSize: number;
  private readonly maxAssignmentsPerClassroom: number;
  private readonly maxSubmissionsPerAssignment: number;
  private readonly maxAttemptsPerStudent: number;

  constructor(opts: ClassroomStoreOptions = {}) {
    this.persistPath = opts.persistPath;
    this.now = opts.now ?? (() => new Date().toISOString());
    this.maxClassrooms = opts.maxClassrooms ?? CLASSROOM_BOUNDS.maxClassrooms;
    this.maxRosterSize = opts.maxRosterSize ?? CLASSROOM_BOUNDS.maxRosterSize;
    this.maxAssignmentsPerClassroom = opts.maxAssignmentsPerClassroom ?? CLASSROOM_BOUNDS.maxAssignmentsPerClassroom;
    this.maxSubmissionsPerAssignment = opts.maxSubmissionsPerAssignment ?? CLASSROOM_BOUNDS.maxSubmissionsPerAssignment;
    this.maxAttemptsPerStudent = opts.maxAttemptsPerStudent ?? CLASSROOM_BOUNDS.maxAttemptsPerStudent;
    if (this.persistPath && existsSync(this.persistPath)) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    const rawText = readFileSync(this.persistPath, 'utf8');
    const parsed: unknown = JSON.parse(rawText);
    if (
      !isPlainObject(parsed) ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.classrooms) ||
      !Array.isArray(parsed.enrollments) ||
      !Array.isArray(parsed.assignments) ||
      !Array.isArray(parsed.submissions)
    ) {
      throw new Error(`Invalid classroom store snapshot at ${this.persistPath}`);
    }
    const snap = parsed as unknown as ClassroomStoreSnapshot;
    for (const c of snap.classrooms) this.classrooms.set(c.id, structuredClone(c));
    for (const e of snap.enrollments) this.enrollments.set(enrollmentKey(e.classroomId, e.userId), structuredClone(e));
    for (const a of snap.assignments) this.assignments.set(a.id, structuredClone(a));
    for (const s of snap.submissions) this.submissions.set(s.id, structuredClone(s));
  }

  private persist(): void {
    if (!this.persistPath) return;
    const snap: ClassroomStoreSnapshot = {
      version: 1,
      savedAt: this.now(),
      classrooms: [...this.classrooms.values()],
      enrollments: [...this.enrollments.values()],
      assignments: [...this.assignments.values()],
      submissions: [...this.submissions.values()],
    };
    atomicWriteFileSync(this.persistPath, JSON.stringify(snap, null, 2), { mode: 0o600 });
  }

  // ── Classrooms ─────────────────────────────────────────────────────────────

  createClassroom(input: CreateClassroomInput, creator: { id: string; displayName: string }): Classroom {
    if (this.classrooms.size >= this.maxClassrooms) {
      throw new ClassroomError('CAPACITY_EXCEEDED', 429, `Classroom limit (${this.maxClassrooms}) reached`);
    }
    const ts = this.now();
    const classroom: Classroom = {
      id: `cls_${randomUUID()}`,
      name: input.name,
      ...(input.courseCode !== undefined ? { courseCode: input.courseCode } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      createdBy: creator.id,
      createdAt: ts,
      updatedAt: ts,
    };
    this.classrooms.set(classroom.id, classroom);
    const ownerEnrollment: Enrollment = {
      classroomId: classroom.id,
      userId: creator.id,
      displayName: creator.displayName || 'Instructor',
      role: 'instructor',
      enrolledAt: ts,
    };
    this.enrollments.set(enrollmentKey(classroom.id, creator.id), ownerEnrollment);
    this.persist();
    return structuredClone(classroom);
  }

  getClassroom(classroomId: string): Classroom | undefined {
    const c = this.classrooms.get(classroomId);
    return c ? structuredClone(c) : undefined;
  }

  requireClassroom(classroomId: string): Classroom {
    const c = this.classrooms.get(classroomId);
    if (!c) throw new ClassroomError('NOT_FOUND', 404, `Classroom "${classroomId}" not found`);
    return c;
  }

  listClassroomsForUser(userId: string): Array<Classroom & { role: ClassroomRole }> {
    const out: Array<Classroom & { role: ClassroomRole }> = [];
    for (const e of this.enrollments.values()) {
      if (e.userId !== userId) continue;
      const c = this.classrooms.get(e.classroomId);
      if (c) out.push({ ...structuredClone(c), role: e.role });
    }
    out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return out;
  }

  updateClassroom(classroomId: string, patch: UpdateClassroomInput): Classroom {
    const existing = this.requireClassroom(classroomId);
    const updated: Classroom = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      updatedAt: this.now(),
    };
    if (patch.courseCode === null) delete updated.courseCode;
    else if (patch.courseCode !== undefined) updated.courseCode = patch.courseCode;
    if (patch.description === null) delete updated.description;
    else if (patch.description !== undefined) updated.description = patch.description;
    this.classrooms.set(classroomId, updated);
    this.persist();
    return structuredClone(updated);
  }

  deleteClassroom(classroomId: string): boolean {
    if (!this.classrooms.has(classroomId)) return false;
    this.classrooms.delete(classroomId);
    for (const [k, e] of this.enrollments) {
      if (e.classroomId === classroomId) this.enrollments.delete(k);
    }
    for (const [id, a] of this.assignments) {
      if (a.classroomId === classroomId) this.assignments.delete(id);
    }
    for (const [id, s] of this.submissions) {
      if (s.classroomId === classroomId) this.submissions.delete(id);
    }
    this.persist();
    return true;
  }

  // ── Enrollments / Roster ───────────────────────────────────────────────────

  getUserRole(classroomId: string, userId: string): ClassroomRole | undefined {
    return this.enrollments.get(enrollmentKey(classroomId, userId))?.role;
  }

  getEnrollment(classroomId: string, userId: string): Enrollment | undefined {
    const e = this.enrollments.get(enrollmentKey(classroomId, userId));
    return e ? structuredClone(e) : undefined;
  }

  listEnrollments(classroomId: string): Enrollment[] {
    this.requireClassroom(classroomId);
    const out: Enrollment[] = [];
    for (const e of this.enrollments.values()) {
      if (e.classroomId === classroomId) out.push(structuredClone(e));
    }
    const roleRank: Record<ClassroomRole, number> = { instructor: 0, ta: 1, student: 2 };
    out.sort((a, b) => roleRank[a.role] - roleRank[b.role] || a.displayName.localeCompare(b.displayName) || a.userId.localeCompare(b.userId));
    return out;
  }

  private countRoster(classroomId: string): number {
    let n = 0;
    for (const e of this.enrollments.values()) {
      if (e.classroomId === classroomId) n++;
    }
    return n;
  }

  private countInstructors(classroomId: string): number {
    let n = 0;
    for (const e of this.enrollments.values()) {
      if (e.classroomId === classroomId && e.role === 'instructor') n++;
    }
    return n;
  }

  enrollMember(classroomId: string, input: EnrollMemberInput): Enrollment {
    this.requireClassroom(classroomId);
    const key = enrollmentKey(classroomId, input.userId);
    if (this.enrollments.has(key)) {
      throw new ClassroomError('CONFLICT', 409, `User "${input.userId}" is already enrolled in classroom "${classroomId}"`);
    }
    if (this.countRoster(classroomId) >= this.maxRosterSize) {
      throw new ClassroomError('CAPACITY_EXCEEDED', 429, `Classroom roster limit (${this.maxRosterSize}) reached`);
    }
    const enrollment: Enrollment = {
      classroomId,
      userId: input.userId,
      displayName: input.displayName,
      role: input.role,
      enrolledAt: this.now(),
    };
    this.enrollments.set(key, enrollment);
    this.persist();
    return structuredClone(enrollment);
  }

  updateEnrollment(classroomId: string, userId: string, patch: UpdateEnrollmentInput): Enrollment {
    this.requireClassroom(classroomId);
    const key = enrollmentKey(classroomId, userId);
    const existing = this.enrollments.get(key);
    if (!existing) {
      throw new ClassroomError('NOT_FOUND', 404, `Enrollment for user "${userId}" not found`);
    }
    if (patch.role && patch.role !== 'instructor' && existing.role === 'instructor' && this.countInstructors(classroomId) <= 1) {
      throw new ClassroomError('CONFLICT', 409, 'Cannot demote the last instructor in a classroom');
    }
    const updated: Enrollment = {
      ...existing,
      ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
    };
    this.enrollments.set(key, updated);
    this.persist();
    return structuredClone(updated);
  }

  removeEnrollment(classroomId: string, userId: string): boolean {
    this.requireClassroom(classroomId);
    const key = enrollmentKey(classroomId, userId);
    const existing = this.enrollments.get(key);
    if (!existing) return false;
    if (existing.role === 'instructor' && this.countInstructors(classroomId) <= 1) {
      throw new ClassroomError('CONFLICT', 409, 'Cannot remove the last instructor from a classroom');
    }
    this.enrollments.delete(key);
    this.persist();
    return true;
  }

  // ── Assignments ────────────────────────────────────────────────────────────

  private countAssignments(classroomId: string): number {
    let n = 0;
    for (const a of this.assignments.values()) {
      if (a.classroomId === classroomId) n++;
    }
    return n;
  }

  createAssignment(classroomId: string, input: CreateAssignmentInput, createdBy: string): Assignment {
    this.requireClassroom(classroomId);
    if (this.countAssignments(classroomId) >= this.maxAssignmentsPerClassroom) {
      throw new ClassroomError('CAPACITY_EXCEEDED', 429, `Assignment limit (${this.maxAssignmentsPerClassroom}) reached`);
    }
    validateMergedRubric(input.rubric, input.maxPoints);
    const ts = this.now();
    const assignment: Assignment = {
      id: `asg_${randomUUID()}`,
      classroomId,
      title: input.title,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
      maxPoints: input.maxPoints,
      requiredParts: structuredClone(input.requiredParts),
      requiredBoardPartIds: structuredClone(input.requiredBoardPartIds),
      latePolicy: structuredClone(input.latePolicy),
      rubric: structuredClone(input.rubric),
      createdBy,
      createdAt: ts,
      updatedAt: ts,
    };
    this.assignments.set(assignment.id, assignment);
    this.persist();
    return structuredClone(assignment);
  }

  getAssignment(classroomId: string, assignmentId: string): Assignment | undefined {
    const a = this.assignments.get(assignmentId);
    if (!a || a.classroomId !== classroomId) return undefined;
    return structuredClone(a);
  }

  requireAssignment(classroomId: string, assignmentId: string): Assignment {
    const a = this.assignments.get(assignmentId);
    if (!a || a.classroomId !== classroomId) {
      throw new ClassroomError('NOT_FOUND', 404, `Assignment "${assignmentId}" not found in classroom "${classroomId}"`);
    }
    return a;
  }

  listAssignments(classroomId: string): Assignment[] {
    this.requireClassroom(classroomId);
    const out: Assignment[] = [];
    for (const a of this.assignments.values()) {
      if (a.classroomId === classroomId) out.push(structuredClone(a));
    }
    out.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || a.createdAt.localeCompare(b.createdAt));
    return out;
  }

  updateAssignment(classroomId: string, assignmentId: string, patch: UpdateAssignmentInput): Assignment {
    const existing = this.requireAssignment(classroomId, assignmentId);
    const nextMaxPoints = patch.maxPoints ?? existing.maxPoints;
    const nextRubric = patch.rubric ?? existing.rubric;
    validateMergedRubric(nextRubric, nextMaxPoints);

    const updated: Assignment = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      maxPoints: nextMaxPoints,
      rubric: structuredClone(nextRubric),
      ...(patch.requiredParts !== undefined ? { requiredParts: structuredClone(patch.requiredParts) } : {}),
      ...(patch.requiredBoardPartIds !== undefined ? { requiredBoardPartIds: structuredClone(patch.requiredBoardPartIds) } : {}),
      ...(patch.latePolicy !== undefined ? { latePolicy: structuredClone(patch.latePolicy) } : {}),
      updatedAt: this.now(),
    };
    if (patch.description === null) delete updated.description;
    else if (patch.description !== undefined) updated.description = patch.description;
    if (patch.dueAt === null) delete updated.dueAt;
    else if (patch.dueAt !== undefined) updated.dueAt = patch.dueAt;

    this.assignments.set(assignmentId, updated);
    this.persist();
    return structuredClone(updated);
  }

  deleteAssignment(classroomId: string, assignmentId: string): boolean {
    const existing = this.assignments.get(assignmentId);
    if (!existing || existing.classroomId !== classroomId) return false;
    this.assignments.delete(assignmentId);
    for (const [id, s] of this.submissions) {
      if (s.assignmentId === assignmentId) this.submissions.delete(id);
    }
    this.persist();
    return true;
  }

  // ── Submissions & Grading ──────────────────────────────────────────────────

  private countSubmissionsForAssignment(assignmentId: string): number {
    let n = 0;
    for (const s of this.submissions.values()) {
      if (s.assignmentId === assignmentId) n++;
    }
    return n;
  }

  private countAttempts(assignmentId: string, studentId: string): number {
    let maxAttempt = 0;
    for (const s of this.submissions.values()) {
      if (s.assignmentId === assignmentId && s.studentId === studentId && s.attempt > maxAttempt) {
        maxAttempt = s.attempt;
      }
    }
    return maxAttempt;
  }

  createSubmission(
    classroomId: string,
    assignmentId: string,
    studentId: string,
    projectDoc: ProjectDoc,
    catalog: PartLookup,
    opts: { notes?: string; submittedAt?: string } = {},
  ): Submission {
    const assignment = this.requireAssignment(classroomId, assignmentId);
    if (this.countSubmissionsForAssignment(assignmentId) >= this.maxSubmissionsPerAssignment) {
      throw new ClassroomError(
        'CAPACITY_EXCEEDED',
        429,
        `Submission limit (${this.maxSubmissionsPerAssignment}) reached for assignment`,
      );
    }
    const prevAttempt = this.countAttempts(assignmentId, studentId);
    if (prevAttempt >= this.maxAttemptsPerStudent) {
      throw new ClassroomError(
        'CAPACITY_EXCEEDED',
        429,
        `Attempt limit (${this.maxAttemptsPerStudent}) reached for this assignment`,
      );
    }

    const submittedAt = opts.submittedAt ?? this.now();
    const lateStatus = computeLateStatus(assignment.dueAt, submittedAt, assignment.latePolicy);
    if (lateStatus.late && !lateStatus.allowed) {
      throw new ClassroomError('LATE_SUBMISSION_CLOSED', 422, lateStatus.reason ?? 'Late submissions are not allowed');
    }

    const grade = autoGradeSubmission(projectDoc, assignment, catalog, {
      submittedAt,
      gradedAt: submittedAt,
    });

    const submission: Submission = {
      id: `sub_${randomUUID()}`,
      classroomId,
      assignmentId,
      studentId,
      attempt: prevAttempt + 1,
      ...(opts.notes !== undefined ? { notes: opts.notes } : {}),
      projectDoc: structuredClone(projectDoc),
      submittedAt,
      late: lateStatus.late,
      lateMinutes: lateStatus.lateMinutes,
      status: grade.manualReviewRequired ? 'needs_review' : 'graded',
      grade,
      gradedBy: 'autograder',
    };
    this.submissions.set(submission.id, submission);
    this.persist();
    return structuredClone(submission);
  }

  getSubmission(classroomId: string, submissionId: string): Submission | undefined {
    const s = this.submissions.get(submissionId);
    if (!s || s.classroomId !== classroomId) return undefined;
    return structuredClone(s);
  }

  requireSubmission(classroomId: string, submissionId: string): Submission {
    const s = this.submissions.get(submissionId);
    if (!s || s.classroomId !== classroomId) {
      throw new ClassroomError('NOT_FOUND', 404, `Submission "${submissionId}" not found in classroom "${classroomId}"`);
    }
    return s;
  }

  listSubmissions(classroomId: string, assignmentId: string, filterStudentId?: string): Submission[] {
    this.requireAssignment(classroomId, assignmentId);
    const out: Submission[] = [];
    for (const s of this.submissions.values()) {
      if (s.classroomId !== classroomId || s.assignmentId !== assignmentId) continue;
      if (filterStudentId !== undefined && s.studentId !== filterStudentId) continue;
      out.push(structuredClone(s));
    }
    out.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.attempt - a.attempt);
    return out;
  }

  applyManualGrade(
    classroomId: string,
    submissionId: string,
    input: ManualGradeInput,
    graderId: string,
  ): Submission {
    const existing = this.requireSubmission(classroomId, submissionId);
    const assignment = this.requireAssignment(classroomId, existing.assignmentId);
    const nextCriteria = structuredClone(existing.grade.criteria);

    if (input.criterionOverrides && input.criterionOverrides.length > 0) {
      const byId = new Map(nextCriteria.map((c) => [c.criterionId, c]));
      for (const ov of input.criterionOverrides) {
        const target = byId.get(ov.criterionId);
        if (!target) {
          throw new ClassroomError(
            'VALIDATION_ERROR',
            400,
            `Unknown rubric criterion id "${ov.criterionId}" on assignment "${assignment.id}"`,
          );
        }
        target.score = clampScore(ov.score, target.maxPoints);
        target.passed = target.score >= target.maxPoints;
        target.manualReviewRequired = false;
        if (ov.feedback !== undefined) target.feedback = ov.feedback;
      }
    }

    const criterionSum = clampScore(
      nextCriteria.reduce((acc, c) => acc + c.score, 0),
      assignment.maxPoints,
    );
    const lateStatus = computeLateStatus(assignment.dueAt, existing.submittedAt, assignment.latePolicy);
    const rawScore = input.totalScore !== undefined ? clampScore(input.totalScore, assignment.maxPoints) : criterionSum;
    const latePenaltyPoints =
      input.totalScore !== undefined
        ? 0
        : lateStatus.late && lateStatus.allowed && lateStatus.penaltyPercent > 0
          ? roundScore((rawScore * lateStatus.penaltyPercent) / 100)
          : 0;
    const totalScore = clampScore(rawScore - latePenaltyPoints, assignment.maxPoints);
    const percentage = assignment.maxPoints > 0 ? roundScore((totalScore / assignment.maxPoints) * 100) : 0;

    const updated: Submission = {
      ...existing,
      status: 'manual_graded',
      gradedBy: graderId,
      ...(input.feedback !== undefined ? { manualFeedback: input.feedback } : {}),
      grade: {
        ...existing.grade,
        gradedAt: this.now(),
        rawScore,
        latePenaltyPoints,
        totalScore,
        percentage,
        manualReviewRequired: false,
        criteria: nextCriteria,
        summary: `${totalScore}/${assignment.maxPoints} (${percentage}%) | manual grade`,
      },
    };
    this.submissions.set(submissionId, updated);
    this.persist();
    return structuredClone(updated);
  }

  regradeSubmission(classroomId: string, submissionId: string, catalog: PartLookup): Submission {
    const existing = this.requireSubmission(classroomId, submissionId);
    const assignment = this.requireAssignment(classroomId, existing.assignmentId);
    const gradedAt = this.now();
    const grade = autoGradeSubmission(existing.projectDoc, assignment, catalog, {
      submittedAt: existing.submittedAt,
      gradedAt,
    });
    const updated: Submission = {
      ...existing,
      late: grade.late,
      lateMinutes: grade.lateMinutes,
      status: grade.manualReviewRequired ? 'needs_review' : 'graded',
      grade,
      gradedBy: 'autograder',
    };
    this.submissions.set(submissionId, updated);
    this.persist();
    return structuredClone(updated);
  }

  deleteSubmission(classroomId: string, submissionId: string): boolean {
    const existing = this.submissions.get(submissionId);
    if (!existing || existing.classroomId !== classroomId) return false;
    this.submissions.delete(submissionId);
    this.persist();
    return true;
  }

  // ── Gradebook & CSV Export ─────────────────────────────────────────────────

  buildGradebook(classroomId: string): Gradebook {
    const classroom = this.requireClassroom(classroomId);
    const assignments = this.listAssignments(classroomId);
    const students = this.listEnrollments(classroomId).filter((e) => e.role === 'student');
    const totalPossible = roundScore(assignments.reduce((acc, a) => acc + a.maxPoints, 0));

    const bestByKey = new Map<string, Submission>();
    for (const s of this.submissions.values()) {
      if (s.classroomId !== classroomId) continue;
      const key = `${s.studentId}\0${s.assignmentId}`;
      const prev = bestByKey.get(key);
      if (
        !prev ||
        s.grade.totalScore > prev.grade.totalScore ||
        (s.grade.totalScore === prev.grade.totalScore && s.attempt > prev.attempt)
      ) {
        bestByKey.set(key, s);
      }
    }

    const rows: GradebookRow[] = students.map((student) => {
      const scores: GradebookRow['scores'] = {};
      let totalScore = 0;
      for (const a of assignments) {
        const best = bestByKey.get(`${student.userId}\0${a.id}`);
        if (best) {
          scores[a.id] = {
            submissionId: best.id,
            score: best.grade.totalScore,
            maxPoints: a.maxPoints,
            status: best.status,
            late: best.late,
            attempt: best.attempt,
          };
          totalScore += best.grade.totalScore;
        } else {
          scores[a.id] = null;
        }
      }
      totalScore = roundScore(totalScore);
      const percentage = totalPossible > 0 ? roundScore((totalScore / totalPossible) * 100) : 0;
      return {
        studentId: student.userId,
        displayName: student.displayName,
        scores,
        totalScore,
        totalPossible,
        percentage,
      };
    });

    return {
      classroomId: classroom.id,
      classroomName: classroom.name,
      generatedAt: this.now(),
      assignments: assignments.map((a) => ({
        id: a.id,
        title: a.title,
        maxPoints: a.maxPoints,
        ...(a.dueAt !== undefined ? { dueAt: a.dueAt } : {}),
      })),
      rows,
    };
  }

  exportGradebookCsv(classroomId: string): { filename: string; csv: string } {
    const gradebook = this.buildGradebook(classroomId);
    return {
      filename: sanitizeCsvFilename(gradebook.classroomName),
      csv: formatGradebookCsv(gradebook),
    };
  }
}
