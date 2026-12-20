// SPDX-License-Identifier: AGPL-3.0-only
import { validateProjectDoc, type Diagnostic, type PartLookup, type ProjectDoc } from '@breadbox/schema';
import { verifyProject, type VerifyReport } from '@breadbox/verifiers';
import {
  clampScore,
  roundScore,
  type Assignment,
  type ClassroomPowerScenario,
  type CriterionGrade,
  type GradeReport,
  type LatePolicy,
  type RubricCriterion,
} from './types.js';

export const AUTOGRADER_VERSION = '1.0.0';

const DEFAULT_POWER_SCENARIOS: ClassroomPowerScenario[] = ['idle', 'motor_start', 'motor_stall', 'wifi_burst'];

export interface AutoGradeOptions {
  /** ISO-8601 submission timestamp used to compute lateness. */
  submittedAt?: string;
  /** ISO-8601 timestamp recorded as gradedAt (defaults to submittedAt or current time). */
  gradedAt?: string;
  /** Override power simulation scenarios. */
  scenarios?: ClassroomPowerScenario[];
}

export interface LateStatus {
  late: boolean;
  lateMinutes: number;
  allowed: boolean;
  reason?: string;
  penaltyPercent: number;
}

export function computeLateStatus(
  dueAt: string | undefined,
  submittedAt: string,
  policy: LatePolicy,
): LateStatus {
  if (!dueAt) {
    return { late: false, lateMinutes: 0, allowed: true, penaltyPercent: 0 };
  }
  const dueMs = Date.parse(dueAt);
  const subMs = Date.parse(submittedAt);
  if (Number.isNaN(dueMs) || Number.isNaN(subMs) || subMs <= dueMs) {
    return { late: false, lateMinutes: 0, allowed: true, penaltyPercent: 0 };
  }
  const lateMinutes = Math.ceil((subMs - dueMs) / 60_000);
  if (!policy.allowLate) {
    return {
      late: true,
      lateMinutes,
      allowed: false,
      reason: `Submission is ${lateMinutes} minute(s) past the deadline and late submissions are disabled`,
      penaltyPercent: 100,
    };
  }
  if (policy.maxLateMinutes !== undefined && lateMinutes > policy.maxLateMinutes) {
    return {
      late: true,
      lateMinutes,
      allowed: false,
      reason: `Submission is ${lateMinutes} minute(s) late, exceeding the ${policy.maxLateMinutes}-minute grace window`,
      penaltyPercent: 100,
    };
  }
  const daysLate = Math.ceil(lateMinutes / (24 * 60));
  const perDay = policy.penaltyPercentPerDay ?? 0;
  const cap = policy.maxPenaltyPercent ?? 100;
  const penaltyPercent = Math.min(cap, Math.max(0, roundScore(daysLate * perDay)));
  return { late: true, lateMinutes, allowed: true, penaltyPercent };
}

function uniqueStrings(items: Array<string | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item) continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function isPowerDiagnostic(d: Diagnostic): boolean {
  return d.code.startsWith('PWR_');
}

function isMechDiagnostic(d: Diagnostic): boolean {
  return d.code === 'MECH_COLLISION' || d.code.startsWith('MECH_');
}

function gradeRequiredParts(
  criterion: RubricCriterion,
  doc: ProjectDoc,
  assignment: Assignment,
  catalog: PartLookup,
): CriterionGrade {
  const requiredParts = uniqueStrings([...assignment.requiredParts, ...(criterion.config?.partIds ?? [])]);
  const requiredBoards = uniqueStrings([...assignment.requiredBoardPartIds, ...(criterion.config?.boardPartIds ?? [])]);
  const minCount = criterion.config?.minComponentCount ?? 0;

  const presentPartIds = new Set(Object.values(doc.components).map((c) => c.partId));
  const presentBoards = new Set<string>();
  for (const comp of Object.values(doc.components)) {
    const part = catalog.get(comp.partId);
    if (part?.electrical.boardRules) presentBoards.add(comp.partId);
  }

  let checksTotal = 0;
  let checksPassed = 0;
  const evidence: string[] = [];
  const missing: string[] = [];

  for (const partId of requiredParts) {
    checksTotal++;
    if (presentPartIds.has(partId)) {
      checksPassed++;
      evidence.push(`present:${partId}`);
    } else {
      missing.push(partId);
      evidence.push(`missing:${partId}`);
    }
  }

  if (requiredBoards.length > 0) {
    checksTotal++;
    const matchedBoard = requiredBoards.find((b) => presentBoards.has(b));
    if (matchedBoard) {
      checksPassed++;
      evidence.push(`board:${matchedBoard}`);
    } else {
      missing.push(`board(${requiredBoards.join('|')})`);
      evidence.push(`missing_board:${requiredBoards.join('|')}`);
    }
  }

  if (minCount > 0) {
    checksTotal++;
    const compCount = Object.keys(doc.components).length;
    if (compCount >= minCount) {
      checksPassed++;
      evidence.push(`components:${compCount}>=${minCount}`);
    } else {
      missing.push(`at least ${minCount} components (found ${compCount})`);
      evidence.push(`components:${compCount}<${minCount}`);
    }
  }

  if (checksTotal === 0) {
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score: clampScore(criterion.maxPoints, criterion.maxPoints),
      maxPoints: criterion.maxPoints,
      passed: true,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: 'No required parts or boards specified; full credit awarded.',
      evidence: ['no_constraints'],
    };
  }

  const ratio = checksPassed / checksTotal;
  const score = clampScore(criterion.maxPoints * ratio, criterion.maxPoints);
  const passed = checksPassed === checksTotal;
  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score,
    maxPoints: criterion.maxPoints,
    passed,
    autoGraded: true,
    manualReviewRequired: false,
    feedback: passed
      ? `All ${checksTotal} required part/board check(s) passed.`
      : `Passed ${checksPassed}/${checksTotal} required part/board check(s). Missing: ${missing.join(', ')}.`,
    evidence,
  };
}

function gradeErcZeroError(criterion: RubricCriterion, report: VerifyReport): CriterionGrade {
  const allowCodes = new Set(criterion.config?.allowCodes ?? []);
  const ercDiags = report.diagnostics.filter(
    (d) => !isPowerDiagnostic(d) && !isMechDiagnostic(d) && !allowCodes.has(d.code),
  );
  const errors = ercDiags.filter((d) => d.severity === 'error');
  const warnings = ercDiags.filter((d) => d.severity === 'warning');
  const maxWarnings = criterion.config?.maxWarnings;

  const evidence = ercDiags.map((d) => `${d.severity}:${d.code}`);
  if (errors.length > 0) {
    const codes = uniqueStrings(errors.map((d) => d.code)).join(', ');
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score: 0,
      maxPoints: criterion.maxPoints,
      passed: false,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: `ERC found ${errors.length} error(s): ${codes}.`,
      evidence,
    };
  }

  if (maxWarnings !== undefined && warnings.length > maxWarnings) {
    const excess = warnings.length - maxWarnings;
    const score = clampScore(criterion.maxPoints * Math.max(0, 1 - excess * 0.25), criterion.maxPoints);
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score,
      maxPoints: criterion.maxPoints,
      passed: false,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: `ERC has 0 errors, but ${warnings.length} warning(s) exceed limit of ${maxWarnings}.`,
      evidence,
    };
  }

  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score: clampScore(criterion.maxPoints, criterion.maxPoints),
    maxPoints: criterion.maxPoints,
    passed: true,
    autoGraded: true,
    manualReviewRequired: false,
    feedback:
      warnings.length === 0
        ? 'ERC passed with 0 errors and 0 warnings.'
        : `ERC passed with 0 errors (${warnings.length} warning(s)).`,
    evidence: evidence.length > 0 ? evidence : ['erc_clean'],
  };
}

function gradePowerBudget(criterion: RubricCriterion, report: VerifyReport): CriterionGrade {
  const powerDiags = report.diagnostics.filter(isPowerDiagnostic);
  const errors = powerDiags.filter((d) => d.severity === 'error');
  const warnings = powerDiags.filter((d) => d.severity === 'warning');
  const maxPowerErrors = criterion.config?.maxPowerErrors ?? 0;
  const maxPowerWarnings = criterion.config?.maxPowerWarnings;
  const evidence = powerDiags.map((d) => `${d.severity}:${d.code}`);

  if (errors.length > maxPowerErrors) {
    const codes = uniqueStrings(errors.map((d) => d.code)).join(', ');
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score: 0,
      maxPoints: criterion.maxPoints,
      passed: false,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: `Power budget check found ${errors.length} error(s): ${codes}.`,
      evidence,
    };
  }

  if (maxPowerWarnings !== undefined && warnings.length > maxPowerWarnings) {
    const excess = warnings.length - maxPowerWarnings;
    const score = clampScore(criterion.maxPoints * Math.max(0, 1 - excess * 0.25), criterion.maxPoints);
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score,
      maxPoints: criterion.maxPoints,
      passed: false,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: `Power budget has ${warnings.length} warning(s), exceeding limit of ${maxPowerWarnings}.`,
      evidence,
    };
  }

  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score: clampScore(criterion.maxPoints, criterion.maxPoints),
    maxPoints: criterion.maxPoints,
    passed: true,
    autoGraded: true,
    manualReviewRequired: false,
    feedback:
      warnings.length === 0
        ? 'Power budget passed with no errors or warnings.'
        : `Power budget passed with ${errors.length} error(s) and ${warnings.length} warning(s).`,
    evidence: evidence.length > 0 ? evidence : ['power_clean'],
  };
}

function gradeMechanicalCollisions(criterion: RubricCriterion, report: VerifyReport): CriterionGrade {
  const collisions = report.diagnostics.filter((d) => d.code === 'MECH_COLLISION');
  const maxCollisions = criterion.config?.maxCollisions ?? 0;
  const evidence = collisions.map((d) => {
    const a = typeof d.data?.a === 'string' ? d.data.a : '?';
    const b = typeof d.data?.b === 'string' ? d.data.b : '?';
    return `collision:${a}<->${b}`;
  });

  if (collisions.length <= maxCollisions) {
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score: clampScore(criterion.maxPoints, criterion.maxPoints),
      maxPoints: criterion.maxPoints,
      passed: true,
      autoGraded: true,
      manualReviewRequired: false,
      feedback:
        collisions.length === 0
          ? 'No 3D mechanical collisions detected.'
          : `${collisions.length} collision(s) within allowed limit of ${maxCollisions}.`,
      evidence: evidence.length > 0 ? evidence : ['no_collisions'],
    };
  }

  const excess = collisions.length - maxCollisions;
  const score = clampScore(criterion.maxPoints * Math.max(0, 1 - excess * 0.5), criterion.maxPoints);
  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score,
    maxPoints: criterion.maxPoints,
    passed: false,
    autoGraded: true,
    manualReviewRequired: false,
    feedback: `Detected ${collisions.length} 3D mechanical collision(s) (limit: ${maxCollisions}).`,
    evidence,
  };
}

function gradeFirmwareEntry(criterion: RubricCriterion, doc: ProjectDoc): CriterionGrade {
  const requireNonEmpty = criterion.config?.requireNonEmpty ?? true;
  const allowedFrameworks = criterion.config?.allowedFrameworks;
  const requiredLibraries = criterion.config?.requiredLibraries ?? [];
  const entry = doc.firmware.entry?.trim() ?? '';
  const files = doc.firmware.files ?? {};
  const evidence: string[] = [];
  const problems: string[] = [];

  if (!entry) {
    problems.push('firmware entry path is empty');
    evidence.push('missing_entry_name');
  } else if (!Object.prototype.hasOwnProperty.call(files, entry)) {
    problems.push(`entry file "${entry}" not found in firmware.files`);
    evidence.push(`missing_entry_file:${entry}`);
  } else {
    const content = files[entry];
    evidence.push(`entry:${entry}`);
    if (requireNonEmpty && (!content || content.trim().length === 0)) {
      problems.push(`entry file "${entry}" is empty`);
      evidence.push('empty_entry_file');
    }
  }

  if (allowedFrameworks && allowedFrameworks.length > 0 && !allowedFrameworks.includes(doc.firmware.framework)) {
    problems.push(`framework "${doc.firmware.framework}" not in allowed list (${allowedFrameworks.join(', ')})`);
    evidence.push(`framework_disallowed:${doc.firmware.framework}`);
  } else {
    evidence.push(`framework:${doc.firmware.framework}`);
  }

  const installedLibs = new Set((doc.firmware.libraries ?? []).map((l) => l.trim().toLowerCase()));
  for (const lib of requiredLibraries) {
    if (installedLibs.has(lib.trim().toLowerCase())) {
      evidence.push(`lib:${lib}`);
    } else {
      problems.push(`missing required library "${lib}"`);
      evidence.push(`missing_lib:${lib}`);
    }
  }

  if (problems.length > 0) {
    return {
      criterionId: criterion.id,
      title: criterion.title,
      rule: criterion.rule,
      score: 0,
      maxPoints: criterion.maxPoints,
      passed: false,
      autoGraded: true,
      manualReviewRequired: false,
      feedback: `Firmware check failed: ${problems.join('; ')}.`,
      evidence,
    };
  }

  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score: clampScore(criterion.maxPoints, criterion.maxPoints),
    maxPoints: criterion.maxPoints,
    passed: true,
    autoGraded: true,
    manualReviewRequired: false,
    feedback: `Firmware entry "${entry}" (${doc.firmware.framework}) is present and valid.`,
    evidence,
  };
}

function gradeManualCriterion(criterion: RubricCriterion): CriterionGrade {
  return {
    criterionId: criterion.id,
    title: criterion.title,
    rule: criterion.rule,
    score: 0,
    maxPoints: criterion.maxPoints,
    passed: false,
    autoGraded: false,
    manualReviewRequired: true,
    feedback: criterion.config?.instructions
      ? `Pending instructor/TA review: ${criterion.config.instructions}`
      : 'Pending instructor/TA manual review.',
    evidence: ['manual_review_pending'],
  };
}

function collectPowerScenarios(assignment: Assignment, override?: ClassroomPowerScenario[]): ClassroomPowerScenario[] {
  if (override && override.length > 0) return uniqueStrings(override) as ClassroomPowerScenario[];
  const fromRubric = assignment.rubric
    .filter((c) => c.rule === 'power_budget')
    .flatMap((c) => c.config?.scenarios ?? []);
  return fromRubric.length > 0 ? (uniqueStrings(fromRubric) as ClassroomPowerScenario[]) : DEFAULT_POWER_SCENARIOS;
}

/**
 * Deterministically grade a submitted ProjectDoc against an assignment rubric
 * using the real @breadbox/verifiers suite (`verifyProject`).
 */
export function autoGradeSubmission(
  doc: ProjectDoc,
  assignment: Assignment,
  catalog: PartLookup,
  opts: AutoGradeOptions = {},
): GradeReport {
  const submittedAt = opts.submittedAt ?? new Date().toISOString();
  const gradedAt = opts.gradedAt ?? submittedAt;

  const docCheck = validateProjectDoc(doc, (partId) => catalog.get(partId));
  const scenarios = collectPowerScenarios(assignment, opts.scenarios);
  const report = verifyProject(doc, catalog, {
    firmware: doc.firmware,
    includePower: true,
    scenarios,
  });

  const criteria: CriterionGrade[] = assignment.rubric.map((criterion) => {
    switch (criterion.rule) {
      case 'required_parts':
        return gradeRequiredParts(criterion, doc, assignment, catalog);
      case 'erc_zero_error':
        return gradeErcZeroError(criterion, report);
      case 'power_budget':
        return gradePowerBudget(criterion, report);
      case 'no_mech_collision':
        return gradeMechanicalCollisions(criterion, report);
      case 'firmware_entry':
        return gradeFirmwareEntry(criterion, doc);
      case 'manual':
        return gradeManualCriterion(criterion);
    }
  });

  const rawSum = criteria.reduce((acc, c) => acc + c.score, 0);
  const rawScore = clampScore(rawSum, assignment.maxPoints);

  const lateStatus = computeLateStatus(assignment.dueAt, submittedAt, assignment.latePolicy);
  const latePenaltyPoints = lateStatus.late && lateStatus.allowed && lateStatus.penaltyPercent > 0
    ? roundScore((rawScore * lateStatus.penaltyPercent) / 100)
    : 0;
  const totalScore = clampScore(rawScore - latePenaltyPoints, assignment.maxPoints);
  const percentage = assignment.maxPoints > 0 ? roundScore((totalScore / assignment.maxPoints) * 100) : 0;
  const manualReviewRequired = criteria.some((c) => c.manualReviewRequired);
  const passedCount = criteria.filter((c) => c.passed).length;

  const summaryParts = [
    `${totalScore}/${assignment.maxPoints} (${percentage}%)`,
    `${passedCount}/${criteria.length} criteria passed`,
  ];
  if (lateStatus.late && latePenaltyPoints > 0) {
    summaryParts.push(`late penalty -${latePenaltyPoints} (${lateStatus.penaltyPercent}%)`);
  }
  if (manualReviewRequired) {
    summaryParts.push('manual review required');
  }

  return {
    graderVersion: AUTOGRADER_VERSION,
    gradedAt,
    rawScore,
    latePenaltyPoints,
    totalScore,
    maxPoints: assignment.maxPoints,
    percentage,
    late: lateStatus.late,
    lateMinutes: lateStatus.lateMinutes,
    manualReviewRequired,
    criteria,
    summary: summaryParts.join(' | '),
    docValid: docCheck.ok,
    docIssues: docCheck.issues,
    verifierSummary: {
      errors: report.errors,
      warnings: report.warnings,
      info: report.info,
      diagnosticCodes: uniqueStrings(report.diagnostics.map((d) => d.code)),
    },
  };
}
