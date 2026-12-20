// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { projectDocSchema, type ProjectDoc } from '@breadbox/schema';

export const CLASSROOM_BOUNDS = {
  maxNameLength: 120,
  maxDescriptionLength: 2_000,
  maxCourseCodeLength: 32,
  maxDisplayNameLength: 120,
  maxFeedbackLength: 1_000,
  maxCriterionTitleLength: 120,
  maxCriterionIdLength: 64,
  maxCriteriaCount: 30,
  maxPoints: 10_000,
  maxRequiredParts: 50,
  maxRequiredBoards: 20,
  maxRosterSize: 500,
  maxClassrooms: 200,
  maxAssignmentsPerClassroom: 200,
  maxSubmissionsPerAssignment: 2_000,
  maxAttemptsPerStudent: 50,
  maxLateMinutes: 365 * 24 * 60,
  maxLibraries: 50,
  maxAllowCodes: 50,
} as const;

export const CLASSROOM_ROLES = ['instructor', 'ta', 'student'] as const;
export type ClassroomRole = (typeof CLASSROOM_ROLES)[number];

export const RUBRIC_RULE_TYPES = [
  'required_parts',
  'erc_zero_error',
  'power_budget',
  'no_mech_collision',
  'firmware_entry',
  'manual',
] as const;
export type RubricRuleType = (typeof RUBRIC_RULE_TYPES)[number];

export const POWER_SCENARIOS = ['idle', 'motor_start', 'motor_stall', 'wifi_burst'] as const;
export type ClassroomPowerScenario = (typeof POWER_SCENARIOS)[number];

export const FIRMWARE_FRAMEWORKS = ['arduino', 'micropython', 'circuitpython', 'esp-idf'] as const;

const safeIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(CLASSROOM_BOUNDS.maxCriterionIdLength)
  .regex(/^[a-zA-Z0-9._-]+$/, 'ID may contain only letters, numbers, dots, underscores, and hyphens');

const isoDateStringSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Must be a valid ISO-8601 date string')
  .transform((v) => new Date(v).toISOString());

export const latePolicySchema = z
  .object({
    allowLate: z.boolean().default(false),
    maxLateMinutes: z.number().int().min(1).max(CLASSROOM_BOUNDS.maxLateMinutes).optional(),
    penaltyPercentPerDay: z.number().finite().min(0).max(100).optional(),
    maxPenaltyPercent: z.number().finite().min(0).max(100).optional(),
  })
  .strict();
export type LatePolicy = z.infer<typeof latePolicySchema>;

export const rubricRuleConfigSchema = z
  .object({
    partIds: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredParts).optional(),
    boardPartIds: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredBoards).optional(),
    minComponentCount: z.number().int().min(0).max(500).optional(),
    maxWarnings: z.number().int().min(0).max(500).optional(),
    allowCodes: z.array(z.string().trim().min(1).max(64)).max(CLASSROOM_BOUNDS.maxAllowCodes).optional(),
    scenarios: z.array(z.enum(POWER_SCENARIOS)).min(1).max(4).optional(),
    maxPowerErrors: z.number().int().min(0).max(100).optional(),
    maxPowerWarnings: z.number().int().min(0).max(200).optional(),
    maxCollisions: z.number().int().min(0).max(100).optional(),
    requireNonEmpty: z.boolean().optional(),
    allowedFrameworks: z.array(z.enum(FIRMWARE_FRAMEWORKS)).min(1).max(4).optional(),
    requiredLibraries: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxLibraries).optional(),
    instructions: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).optional(),
  })
  .strict();
export type RubricRuleConfig = z.infer<typeof rubricRuleConfigSchema>;

export const rubricCriterionSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxCriterionTitleLength),
    description: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).optional(),
    rule: z.enum(RUBRIC_RULE_TYPES),
    maxPoints: z.number().finite().min(0).max(CLASSROOM_BOUNDS.maxPoints),
    required: z.boolean().optional(),
    config: rubricRuleConfigSchema.optional(),
  })
  .strict();
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;

function validateRubricConsistency(
  rubric: RubricCriterion[],
  maxPoints: number,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  let total = 0;
  for (let i = 0; i < rubric.length; i++) {
    const c = rubric[i];
    if (seen.has(c.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rubric', i, 'id'],
        message: `Duplicate rubric criterion id "${c.id}"`,
      });
    }
    seen.add(c.id);
    total += c.maxPoints;
  }
  // Allow tiny floating-point jitter (1e-6)
  if (total > maxPoints + 1e-6) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['rubric'],
      message: `Rubric criteria total (${Number(total.toFixed(2))}) exceeds assignment maxPoints (${maxPoints})`,
    });
  }
}

export const createClassroomSchema = z
  .object({
    name: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxNameLength),
    courseCode: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxCourseCodeLength).optional(),
    description: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).optional(),
  })
  .strict();
export type CreateClassroomInput = z.infer<typeof createClassroomSchema>;

export const updateClassroomSchema = z
  .object({
    name: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxNameLength).optional(),
    courseCode: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxCourseCodeLength).nullable().optional(),
    description: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).nullable().optional(),
  })
  .strict();
export type UpdateClassroomInput = z.infer<typeof updateClassroomSchema>;

export const enrollMemberSchema = z
  .object({
    userId: z.string().trim().min(1).max(128),
    displayName: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxDisplayNameLength),
    role: z.enum(CLASSROOM_ROLES),
  })
  .strict();
export type EnrollMemberInput = z.infer<typeof enrollMemberSchema>;

export const updateEnrollmentSchema = z
  .object({
    displayName: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxDisplayNameLength).optional(),
    role: z.enum(CLASSROOM_ROLES).optional(),
  })
  .strict();
export type UpdateEnrollmentInput = z.infer<typeof updateEnrollmentSchema>;

export const createAssignmentSchema = z
  .object({
    title: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxNameLength),
    description: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).optional(),
    dueAt: isoDateStringSchema.optional(),
    maxPoints: z.number().finite().positive().max(CLASSROOM_BOUNDS.maxPoints),
    requiredParts: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredParts).default([]),
    requiredBoardPartIds: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredBoards).default([]),
    latePolicy: latePolicySchema.default({ allowLate: false }),
    rubric: z.array(rubricCriterionSchema).min(1).max(CLASSROOM_BOUNDS.maxCriteriaCount),
  })
  .strict()
  .superRefine((val, ctx) => {
    validateRubricConsistency(val.rubric, val.maxPoints, ctx);
  });
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;

export const updateAssignmentSchema = z
  .object({
    title: z.string().trim().min(1).max(CLASSROOM_BOUNDS.maxNameLength).optional(),
    description: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).nullable().optional(),
    dueAt: isoDateStringSchema.nullable().optional(),
    maxPoints: z.number().finite().positive().max(CLASSROOM_BOUNDS.maxPoints).optional(),
    requiredParts: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredParts).optional(),
    requiredBoardPartIds: z.array(z.string().trim().min(1).max(80)).max(CLASSROOM_BOUNDS.maxRequiredBoards).optional(),
    latePolicy: latePolicySchema.optional(),
    rubric: z.array(rubricCriterionSchema).min(1).max(CLASSROOM_BOUNDS.maxCriteriaCount).optional(),
  })
  .strict();
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;

export const createSubmissionSchema = z
  .object({
    projectDoc: projectDocSchema,
    notes: z.string().trim().max(CLASSROOM_BOUNDS.maxDescriptionLength).optional(),
  })
  .strict();
export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;

export const manualGradeSchema = z
  .object({
    totalScore: z.number().finite().min(0).max(CLASSROOM_BOUNDS.maxPoints).optional(),
    criterionOverrides: z
      .array(
        z
          .object({
            criterionId: safeIdSchema,
            score: z.number().finite().min(0).max(CLASSROOM_BOUNDS.maxPoints),
            feedback: z.string().trim().max(CLASSROOM_BOUNDS.maxFeedbackLength).optional(),
          })
          .strict(),
      )
      .max(CLASSROOM_BOUNDS.maxCriteriaCount)
      .optional(),
    feedback: z.string().trim().max(CLASSROOM_BOUNDS.maxFeedbackLength).optional(),
  })
  .strict();
export type ManualGradeInput = z.infer<typeof manualGradeSchema>;

export interface ClassroomActor {
  id: string;
  displayName: string;
}

export interface Classroom {
  id: string;
  name: string;
  courseCode?: string;
  description?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Enrollment {
  classroomId: string;
  userId: string;
  displayName: string;
  role: ClassroomRole;
  enrolledAt: string;
}

export interface Assignment {
  id: string;
  classroomId: string;
  title: string;
  description?: string;
  dueAt?: string;
  maxPoints: number;
  requiredParts: string[];
  requiredBoardPartIds: string[];
  latePolicy: LatePolicy;
  rubric: RubricCriterion[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CriterionGrade {
  criterionId: string;
  title: string;
  rule: RubricRuleType;
  score: number;
  maxPoints: number;
  passed: boolean;
  autoGraded: boolean;
  manualReviewRequired: boolean;
  feedback: string;
  evidence: string[];
}

export interface GradeReport {
  graderVersion: string;
  gradedAt: string;
  rawScore: number;
  latePenaltyPoints: number;
  totalScore: number;
  maxPoints: number;
  percentage: number;
  late: boolean;
  lateMinutes: number;
  manualReviewRequired: boolean;
  criteria: CriterionGrade[];
  summary: string;
  docValid: boolean;
  docIssues: Array<{ path: string; code: string; message: string }>;
  verifierSummary: {
    errors: number;
    warnings: number;
    info: number;
    diagnosticCodes: string[];
  };
}

export type SubmissionStatus = 'graded' | 'needs_review' | 'manual_graded';

export interface Submission {
  id: string;
  classroomId: string;
  assignmentId: string;
  studentId: string;
  attempt: number;
  notes?: string;
  projectDoc: ProjectDoc;
  submittedAt: string;
  late: boolean;
  lateMinutes: number;
  status: SubmissionStatus;
  grade: GradeReport;
  gradedBy: string;
  manualFeedback?: string;
}

export interface GradebookRow {
  studentId: string;
  displayName: string;
  scores: Record<string, { submissionId: string; score: number; maxPoints: number; status: SubmissionStatus; late: boolean; attempt: number } | null>;
  totalScore: number;
  totalPossible: number;
  percentage: number;
}

export interface Gradebook {
  classroomId: string;
  classroomName: string;
  generatedAt: string;
  assignments: Array<{ id: string; title: string; maxPoints: number; dueAt?: string }>;
  rows: GradebookRow[];
}

export interface ClassroomStoreSnapshot {
  version: 1;
  savedAt: string;
  classrooms: Classroom[];
  enrollments: Enrollment[];
  assignments: Assignment[];
  submissions: Submission[];
}

export function validateMergedRubric(rubric: RubricCriterion[], maxPoints: number): void {
  const seen = new Set<string>();
  let total = 0;
  for (const c of rubric) {
    if (seen.has(c.id)) {
      throw new ClassroomError('VALIDATION_ERROR', 400, `Duplicate rubric criterion id "${c.id}"`);
    }
    seen.add(c.id);
    if (!Number.isFinite(c.maxPoints) || c.maxPoints < 0) {
      throw new ClassroomError('VALIDATION_ERROR', 400, `Criterion "${c.id}" maxPoints must be finite and >= 0`);
    }
    total += c.maxPoints;
  }
  if (!Number.isFinite(maxPoints) || maxPoints <= 0 || maxPoints > CLASSROOM_BOUNDS.maxPoints) {
    throw new ClassroomError('VALIDATION_ERROR', 400, `maxPoints must be in (0, ${CLASSROOM_BOUNDS.maxPoints}]`);
  }
  if (total > maxPoints + 1e-6) {
    throw new ClassroomError(
      'VALIDATION_ERROR',
      400,
      `Rubric criteria total (${Number(total.toFixed(2))}) exceeds assignment maxPoints (${maxPoints})`,
    );
  }
}

export type ClassroomErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'LATE_SUBMISSION_CLOSED'
  | 'CAPACITY_EXCEEDED';

export class ClassroomError extends Error {
  constructor(
    public readonly code: ClassroomErrorCode,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ClassroomError';
  }
}

export function roundScore(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function clampScore(n: number, maxPoints: number): number {
  if (!Number.isFinite(n) || !Number.isFinite(maxPoints) || maxPoints <= 0) return 0;
  return Math.min(maxPoints, Math.max(0, roundScore(n)));
}
