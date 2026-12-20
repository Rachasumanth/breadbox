// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  ClassroomError,
  ClassroomStore,
  autoGradeSubmission,
  computeLateStatus,
  createAssignmentSchema,
  escapeCsvCell,
  neutralizeCsvCell,
  registerClassroomStudioRoutes,
  sanitizeCsvFilename,
  type ClassroomActor,
  type CreateAssignmentInput,
} from './index.js';

const tempDirs: string[] = [];
const apps: FastifyInstance[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'breadbox-classroom-test-'));
  tempDirs.push(dir);
  return dir;
}

function cloneWeatherDoc(mutate?: (doc: ProjectDoc) => void): ProjectDoc {
  const base = getTemplate('weather-station');
  if (!base) throw new Error('weather-station template missing');
  const doc = structuredClone(base);
  if (mutate) mutate(doc);
  return doc;
}

function cloneLineFollowerDoc(mutate?: (doc: ProjectDoc) => void): ProjectDoc {
  const base = getTemplate('line-follower');
  if (!base) throw new Error('line-follower template missing');
  const doc = structuredClone(base);
  if (mutate) mutate(doc);
  return doc;
}

function makeStandardAssignmentInput(overrides: Partial<CreateAssignmentInput> = {}): CreateAssignmentInput {
  return {
    title: 'Lab 1: Weather Station',
    description: 'Build a verified weather station with DHT22 and OLED.',
    dueAt: '2026-12-25T23:59:00.000Z',
    maxPoints: 100,
    requiredParts: ['dht22', 'ssd1306-oled-i2c'],
    requiredBoardPartIds: ['arduino-uno-r3'],
    latePolicy: {
      allowLate: true,
      maxLateMinutes: 3 * 24 * 60,
      penaltyPercentPerDay: 10,
      maxPenaltyPercent: 30,
    },
    rubric: [
      { id: 'parts', title: 'Required Parts & Board', rule: 'required_parts', maxPoints: 25, required: true },
      { id: 'erc', title: 'ERC Zero Errors', rule: 'erc_zero_error', maxPoints: 30, required: true },
      { id: 'power', title: 'Power Budget', rule: 'power_budget', maxPoints: 20, required: true },
      { id: 'mech', title: 'No Mechanical Collisions', rule: 'no_mech_collision', maxPoints: 15 },
      { id: 'fw', title: 'Firmware Entry Present', rule: 'firmware_entry', maxPoints: 10, required: true },
    ],
    ...overrides,
  };
}

function setupApp(opts: { persistPath?: string; now?: () => string; useDefaultAuth?: boolean } = {}) {
  const store = new ClassroomStore({ persistPath: opts.persistPath, now: opts.now });
  const app = Fastify();
  apps.push(app);
  const actors = new Map<string, ClassroomActor>([
    ['tok-instructor', { id: 'usr-inst', displayName: 'Prof. Ada' }],
    ['tok-ta', { id: 'usr-ta', displayName: 'TA Alan' }],
    ['tok-s1', { id: 'usr-s1', displayName: 'Grace Hopper' }],
    ['tok-s2', { id: 'usr-s2', displayName: 'Katherine Johnson' }],
    ['tok-outsider', { id: 'usr-out', displayName: 'Outsider' }],
  ]);
  registerClassroomStudioRoutes(app, {
    store,
    catalog,
    now: opts.now,
    getUser: opts.useDefaultAuth
      ? undefined
      : (req) => {
          const token = req.headers['x-test-user'];
          return typeof token === 'string' ? actors.get(token) : undefined;
        },
  });
  return { app, store };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('ClassroomStore CRUD & persistence', () => {
  it('supports full CRUD for classrooms, enrollments, assignments, and cascading deletes', () => {
    let clock = '2026-12-20T12:00:00.000Z';
    const store = new ClassroomStore({ now: () => clock });

    const cls = store.createClassroom(
      { name: 'EE 101 Embedded Systems', courseCode: 'EE101', description: 'Intro lab' },
      { id: 'inst-1', displayName: 'Prof. Ada' },
    );
    expect(cls.id).toMatch(/^cls_/);
    expect(store.getUserRole(cls.id, 'inst-1')).toBe('instructor');

    // Update classroom
    clock = '2026-12-20T12:05:00.000Z';
    const updatedCls = store.updateClassroom(cls.id, { name: 'EE 101 Fall', description: null });
    expect(updatedCls.name).toBe('EE 101 Fall');
    expect(updatedCls.description).toBeUndefined();
    expect(updatedCls.courseCode).toBe('EE101');

    // Enrollments CRUD + duplicate conflict + last-instructor protection
    store.enrollMember(cls.id, { userId: 'ta-1', displayName: 'TA Alan', role: 'ta' });
    store.enrollMember(cls.id, { userId: 's-1', displayName: 'Student One', role: 'student' });
    expect(store.listEnrollments(cls.id).map((e) => e.role)).toEqual(['instructor', 'ta', 'student']);
    expect(() => store.enrollMember(cls.id, { userId: 's-1', displayName: 'Dup', role: 'student' })).toThrow(ClassroomError);
    expect(() => store.updateEnrollment(cls.id, 'inst-1', { role: 'student' })).toThrow(/last instructor/i);
    expect(() => store.removeEnrollment(cls.id, 'inst-1')).toThrow(/last instructor/i);

    // Promote TA to second instructor, then allow demoting original
    store.updateEnrollment(cls.id, 'ta-1', { role: 'instructor' });
    store.updateEnrollment(cls.id, 'inst-1', { role: 'ta' });
    expect(store.getUserRole(cls.id, 'inst-1')).toBe('ta');

    // Assignment CRUD + submission + cascade on assignment delete
    const asg = store.createAssignment(cls.id, makeStandardAssignmentInput(), 'ta-1');
    expect(store.listAssignments(cls.id)).toHaveLength(1);
    const updatedAsg = store.updateAssignment(cls.id, asg.id, { title: 'Lab 1 Revised', dueAt: null });
    expect(updatedAsg.title).toBe('Lab 1 Revised');
    expect(updatedAsg.dueAt).toBeUndefined();

    const sub = store.createSubmission(cls.id, asg.id, 's-1', cloneWeatherDoc(), catalog);
    expect(sub.attempt).toBe(1);
    expect(store.deleteAssignment(cls.id, asg.id)).toBe(true);
    expect(store.getSubmission(cls.id, sub.id)).toBeUndefined();

    // Cascade on classroom delete
    const asg2 = store.createAssignment(cls.id, makeStandardAssignmentInput({ title: 'Lab 2' }), 'ta-1');
    store.createSubmission(cls.id, asg2.id, 's-1', cloneWeatherDoc(), catalog);
    expect(store.deleteClassroom(cls.id)).toBe(true);
    expect(store.getClassroom(cls.id)).toBeUndefined();
    expect(store.listClassroomsForUser('s-1')).toEqual([]);
  });

  it('persists atomically to disk with 0600 permissions and restores full state', () => {
    const dir = makeTempDir();
    const persistPath = join(dir, 'classroom-state.json');
    const fixedNow = () => '2026-12-20T10:00:00.000Z';

    const store1 = new ClassroomStore({ persistPath, now: fixedNow });
    const cls = store1.createClassroom({ name: 'Robotics Studio' }, { id: 'inst-1', displayName: 'Ada' });
    store1.enrollMember(cls.id, { userId: 's-1', displayName: 'Grace', role: 'student' });
    const asg = store1.createAssignment(cls.id, makeStandardAssignmentInput(), 'inst-1');
    const sub = store1.createSubmission(cls.id, asg.id, 's-1', cloneWeatherDoc(), catalog, {
      notes: 'First try',
      submittedAt: '2026-12-20T12:00:00.000Z',
    });

    // Mode 0600 and no leftover tmp files
    expect(statSync(persistPath).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(['classroom-state.json']);

    // Reload into fresh store
    const store2 = new ClassroomStore({ persistPath, now: fixedNow });
    expect(store2.getClassroom(cls.id)?.name).toBe('Robotics Studio');
    expect(store2.listEnrollments(cls.id)).toHaveLength(2);
    expect(store2.getAssignment(cls.id, asg.id)?.title).toBe('Lab 1: Weather Station');
    expect(store2.getSubmission(cls.id, sub.id)?.grade.totalScore).toBe(sub.grade.totalScore);
    expect(store2.getSubmission(cls.id, sub.id)?.notes).toBe('First try');
  });

  it('enforces rubric bounds and rejects invalid assignment definitions', () => {
    // Rubric sum > maxPoints
    const overSum = createAssignmentSchema.safeParse(
      makeStandardAssignmentInput({
        maxPoints: 50,
        rubric: [
          { id: 'a', title: 'ERC', rule: 'erc_zero_error', maxPoints: 30 },
          { id: 'b', title: 'Power', rule: 'power_budget', maxPoints: 30 },
        ],
      }),
    );
    expect(overSum.success).toBe(false);

    // Duplicate criterion IDs
    const dupIds = createAssignmentSchema.safeParse(
      makeStandardAssignmentInput({
        rubric: [
          { id: 'same', title: 'One', rule: 'erc_zero_error', maxPoints: 20 },
          { id: 'same', title: 'Two', rule: 'power_budget', maxPoints: 20 },
        ],
      }),
    );
    expect(dupIds.success).toBe(false);

    // Negative / NaN / Infinity points
    for (const bad of [-5, Number.NaN, Number.POSITIVE_INFINITY, 0]) {
      expect(
        createAssignmentSchema.safeParse(makeStandardAssignmentInput({ maxPoints: bad })).success,
      ).toBe(false);
    }

    // Bad ISO date
    expect(
      createAssignmentSchema.safeParse(makeStandardAssignmentInput({ dueAt: 'not-a-date' })).success,
    ).toBe(false);

    // Updating assignment maxPoints below existing rubric total throws
    const store = new ClassroomStore();
    const cls = store.createClassroom({ name: 'Bounds Lab' }, { id: 'inst-1', displayName: 'Ada' });
    const asg = store.createAssignment(cls.id, makeStandardAssignmentInput(), 'inst-1');
    expect(() => store.updateAssignment(cls.id, asg.id, { maxPoints: 40 })).toThrow(/exceeds assignment maxPoints/i);
  });
});

describe('Deterministic auto-grader', () => {
  it('awards full credit deterministically to a clean passing ProjectDoc', () => {
    const store = new ClassroomStore({ now: () => '2026-12-20T12:00:00.000Z' });
    const cls = store.createClassroom({ name: 'Lab' }, { id: 'inst', displayName: 'Ada' });
    const asg = store.createAssignment(cls.id, makeStandardAssignmentInput(), 'inst');
    const doc = cloneWeatherDoc();

    const g1 = autoGradeSubmission(doc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
      gradedAt: '2026-12-20T12:00:00.000Z',
    });
    const g2 = autoGradeSubmission(doc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
      gradedAt: '2026-12-20T12:00:00.000Z',
    });

    expect(g1).toEqual(g2);
    expect(g1.docValid).toBe(true);
    expect(g1.verifierSummary.errors).toBe(0);
    expect(g1.totalScore).toBe(100);
    expect(g1.percentage).toBe(100);
    expect(g1.criteria.every((c) => c.passed)).toBe(true);
  });

  it('penalizes missing parts, ERC errors, power budget errors, mechanical collisions, and missing firmware entry', () => {
    const store = new ClassroomStore({ now: () => '2026-12-20T12:00:00.000Z' });
    const cls = store.createClassroom({ name: 'Lab' }, { id: 'inst', displayName: 'Ada' });
    const asg = store.createAssignment(cls.id, makeStandardAssignmentInput(), 'inst');

    // 1. Missing required parts (line follower lacks dht22 and ssd1306-oled-i2c)
    const missingPartsDoc = cloneLineFollowerDoc();
    const missingPartsGrade = autoGradeSubmission(missingPartsDoc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
    });
    const partsCrit = missingPartsGrade.criteria.find((c) => c.criterionId === 'parts')!;
    expect(partsCrit.passed).toBe(false);
    expect(partsCrit.score).toBeLessThan(partsCrit.maxPoints);
    expect(partsCrit.score).toBeGreaterThan(0); // Uno board matched 1/3 checks

    // 2. ERC short: tie uno.5V directly into the ground net
    const ercFaultDoc = cloneWeatherDoc((doc) => {
      doc.nets.gnd.connections.push({ componentId: 'uno', pinId: '5V' });
    });
    const ercGrade = autoGradeSubmission(ercFaultDoc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
    });
    const ercCrit = ercGrade.criteria.find((c) => c.criterionId === 'erc')!;
    expect(ercCrit.passed).toBe(false);
    expect(ercCrit.score).toBe(0);
    expect(ercGrade.verifierSummary.errors).toBeGreaterThan(0);

    // 3. Power budget fault: weak 9V PP3 battery driving two TT motors + Uno
    const powerFaultDoc = cloneLineFollowerDoc((doc) => {
      doc.components.battery.partId = 'battery-9v-pp3';
    });
    const powerGrade = autoGradeSubmission(powerFaultDoc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
    });
    const powerCrit = powerGrade.criteria.find((c) => c.criterionId === 'power')!;
    expect(powerCrit.passed).toBe(false);
    expect(powerCrit.score).toBe(0);
    expect(powerGrade.verifierSummary.diagnosticCodes.some((c) => c.startsWith('PWR_'))).toBe(true);

    // 4. Mechanical collision: place OLED right on top of Uno
    const collisionDoc = cloneWeatherDoc((doc) => {
      doc.components.oled.transform.position = [0, 0, 0];
      doc.components.dht.transform.position = [0, 0, 0];
    });
    const mechGrade = autoGradeSubmission(collisionDoc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
    });
    const mechCrit = mechGrade.criteria.find((c) => c.criterionId === 'mech')!;
    expect(mechCrit.passed).toBe(false);
    expect(mechCrit.score).toBe(0);
    expect(mechGrade.verifierSummary.diagnosticCodes).toContain('MECH_COLLISION');

    // 5. Missing firmware entry file
    const fwFaultDoc = cloneWeatherDoc((doc) => {
      doc.firmware.entry = 'missing.ino';
    });
    const fwGrade = autoGradeSubmission(fwFaultDoc, asg, catalog, {
      submittedAt: '2026-12-20T12:00:00.000Z',
    });
    const fwCrit = fwGrade.criteria.find((c) => c.criterionId === 'fw')!;
    expect(fwCrit.passed).toBe(false);
    expect(fwCrit.score).toBe(0);
    expect(fwGrade.docValid).toBe(false);
  });

  it('handles manual criteria, score clamping, and late policy penalties/rejections', () => {
    const store = new ClassroomStore({ now: () => '2026-12-20T12:00:00.000Z' });
    const cls = store.createClassroom({ name: 'Lab' }, { id: 'inst', displayName: 'Ada' });
    store.enrollMember(cls.id, { userId: 's-1', displayName: 'Grace', role: 'student' });

    const asg = store.createAssignment(
      cls.id,
      makeStandardAssignmentInput({
        maxPoints: 100,
        dueAt: '2026-12-20T12:00:00.000Z',
        latePolicy: { allowLate: true, maxLateMinutes: 5 * 24 * 60, penaltyPercentPerDay: 10, maxPenaltyPercent: 25 },
        rubric: [
          { id: 'erc', title: 'ERC', rule: 'erc_zero_error', maxPoints: 80 },
          { id: 'demo', title: 'Live Demo', rule: 'manual', maxPoints: 20, config: { instructions: 'Show OLED output' } },
        ],
      }),
      'inst',
    );

    // 2 days late => 20% penalty on rawScore (80) => 16 penalty => 64
    const lateSub = store.createSubmission(cls.id, asg.id, 's-1', cloneWeatherDoc(), catalog, {
      submittedAt: '2026-12-22T12:00:00.000Z',
    });
    expect(lateSub.status).toBe('needs_review');
    expect(lateSub.grade.manualReviewRequired).toBe(true);
    expect(lateSub.grade.rawScore).toBe(80);
    expect(lateSub.grade.latePenaltyPoints).toBe(16);
    expect(lateSub.grade.totalScore).toBe(64);

    // Manual override clamps above maxPoints to 100
    const manualGraded = store.applyManualGrade(
      cls.id,
      lateSub.id,
      { totalScore: 999, feedback: 'Clamped' },
      'inst',
    );
    expect(manualGraded.status).toBe('manual_graded');
    expect(manualGraded.grade.totalScore).toBe(100);

    // Disallowed late submission rejected
    const strictAsg = store.createAssignment(
      cls.id,
      makeStandardAssignmentInput({
        title: 'Strict Lab',
        dueAt: '2026-12-20T12:00:00.000Z',
        latePolicy: { allowLate: false },
      }),
      'inst',
    );
    expect(() =>
      store.createSubmission(cls.id, strictAsg.id, 's-1', cloneWeatherDoc(), catalog, {
        submittedAt: '2026-12-20T12:05:00.000Z',
      }),
    ).toThrow(ClassroomError);

    expect(
      computeLateStatus('2026-12-20T12:00:00.000Z', '2026-12-25T12:00:00.000Z', {
        allowLate: true,
        penaltyPercentPerDay: 15,
        maxPenaltyPercent: 30,
      }).penaltyPercent,
    ).toBe(30);
  });
});

describe('Classroom Studio Fastify routes & role/tenant isolation', () => {
  it('returns 401 when unauthenticated (including default session cookie resolver)', async () => {
    const { app } = setupApp({ useDefaultAuth: true });
    expect((await app.inject({ method: 'GET', url: '/api/classroom/classrooms' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/classroom/classrooms', payload: { name: 'X' } })).statusCode).toBe(401);
  });

  it('enforces strict role and tenant authorization across instructor, TA, student, and outsider', async () => {
    const { app } = setupApp({ now: () => '2026-12-20T12:00:00.000Z' });

    // Unauthenticated
    expect((await app.inject({ method: 'GET', url: '/api/classroom/classrooms' })).statusCode).toBe(401);

    // Instructor creates classroom 1 and enrolls TA + 2 students
    const clsRes = await app.inject({
      method: 'POST',
      url: '/api/classroom/classrooms',
      headers: { 'x-test-user': 'tok-instructor' },
      payload: { name: 'IoT Studio', courseCode: 'CS-420' },
    });
    expect(clsRes.statusCode).toBe(201);
    const classroomId = clsRes.json().classroom.id;

    // Instructor creates classroom 2 for cross-tenant check
    const cls2Res = await app.inject({
      method: 'POST',
      url: '/api/classroom/classrooms',
      headers: { 'x-test-user': 'tok-instructor' },
      payload: { name: 'Other Class' },
    });
    const classroom2Id = cls2Res.json().classroom.id;

    for (const member of [
      { userId: 'usr-ta', displayName: 'TA Alan', role: 'ta' },
      { userId: 'usr-s1', displayName: 'Grace Hopper', role: 'student' },
      { userId: 'usr-s2', displayName: 'Katherine Johnson', role: 'student' },
    ]) {
      const enr = await app.inject({
        method: 'POST',
        url: `/api/classroom/classrooms/${classroomId}/enrollments`,
        headers: { 'x-test-user': 'tok-instructor' },
        payload: member,
      });
      expect(enr.statusCode).toBe(201);
    }

    // Outsider gets 403 everywhere in classroom 1
    expect(
      (await app.inject({ method: 'GET', url: `/api/classroom/classrooms/${classroomId}`, headers: { 'x-test-user': 'tok-outsider' } })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: `/api/classroom/classrooms/${classroomId}/assignments`, headers: { 'x-test-user': 'tok-outsider' } })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: `/api/classroom/classrooms/${classroomId}/gradebook.csv`, headers: { 'x-test-user': 'tok-outsider' } })).statusCode,
    ).toBe(403);

    // TA can create assignments, cannot mutate roster or delete classroom
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/classroom/classrooms/${classroomId}/enrollments`,
          headers: { 'x-test-user': 'tok-ta' },
          payload: { userId: 'usr-out', displayName: 'Sneak', role: 'student' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/classroom/classrooms/${classroomId}`,
          headers: { 'x-test-user': 'tok-ta' },
        })
      ).statusCode,
    ).toBe(403);

    const asgRes = await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/assignments`,
      headers: { 'x-test-user': 'tok-ta' },
      payload: makeStandardAssignmentInput(),
    });
    expect(asgRes.statusCode).toBe(201);
    const assignmentId = asgRes.json().assignment.id;

    // Cross-classroom assignment access returns 404
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/classroom/classrooms/${classroom2Id}/assignments/${assignmentId}`,
          headers: { 'x-test-user': 'tok-instructor' },
        })
      ).statusCode,
    ).toBe(404);

    // Student cannot create/edit assignments, view roster, or access gradebook
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/classroom/classrooms/${classroomId}/assignments`,
          headers: { 'x-test-user': 'tok-s1' },
          payload: makeStandardAssignmentInput(),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/classroom/classrooms/${classroomId}/enrollments`,
          headers: { 'x-test-user': 'tok-s1' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/classroom/classrooms/${classroomId}/gradebook.csv`,
          headers: { 'x-test-user': 'tok-s1' },
        })
      ).statusCode,
    ).toBe(403);

    // Both students submit
    const s1SubRes = await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/assignments/${assignmentId}/submissions`,
      headers: { 'x-test-user': 'tok-s1' },
      payload: { projectDoc: cloneWeatherDoc(), notes: 'All green' },
    });
    expect(s1SubRes.statusCode).toBe(201);
    const s1SubId = s1SubRes.json().submission.id;
    expect(s1SubRes.json().submission.grade.totalScore).toBe(100);

    const s2SubRes = await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/assignments/${assignmentId}/submissions`,
      headers: { 'x-test-user': 'tok-s2' },
      payload: { projectDoc: cloneLineFollowerDoc() },
    });
    expect(s2SubRes.statusCode).toBe(201);
    const s2SubId = s2SubRes.json().submission.id;

    // Student 1 sees ONLY their own submissions; cannot view Student 2's
    const s1List = await app.inject({
      method: 'GET',
      url: `/api/classroom/classrooms/${classroomId}/assignments/${assignmentId}/submissions`,
      headers: { 'x-test-user': 'tok-s1' },
    });
    expect(s1List.statusCode).toBe(200);
    expect(s1List.json().submissions).toHaveLength(1);
    expect(s1List.json().submissions[0].id).toBe(s1SubId);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/classroom/classrooms/${classroomId}/assignments/${assignmentId}/submissions?studentId=usr-s2`,
          headers: { 'x-test-user': 'tok-s1' },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/classroom/classrooms/${classroomId}/submissions/${s2SubId}`,
          headers: { 'x-test-user': 'tok-s1' },
        })
      ).statusCode,
    ).toBe(403);

    // Student cannot manually grade or regrade
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/classroom/classrooms/${classroomId}/submissions/${s1SubId}/grade`,
          headers: { 'x-test-user': 'tok-s1' },
          payload: { totalScore: 100 },
        })
      ).statusCode,
    ).toBe(403);

    // TA sees BOTH submissions, can manually grade and regrade
    const taList = await app.inject({
      method: 'GET',
      url: `/api/classroom/classrooms/${classroomId}/assignments/${assignmentId}/submissions`,
      headers: { 'x-test-user': 'tok-ta' },
    });
    expect(taList.statusCode).toBe(200);
    expect(taList.json().submissions).toHaveLength(2);

    const gradeRes = await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/submissions/${s2SubId}/grade`,
      headers: { 'x-test-user': 'tok-ta' },
      payload: {
        criterionOverrides: [{ criterionId: 'parts', score: 25, feedback: 'Approved alt parts' }],
        feedback: 'Nice work',
      },
    });
    expect(gradeRes.statusCode).toBe(200);
    expect(gradeRes.json().submission.status).toBe('manual_graded');

    const regradeRes = await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/submissions/${s2SubId}/regrade`,
      headers: { 'x-test-user': 'tok-ta' },
    });
    expect(regradeRes.statusCode).toBe(200);
    expect(regradeRes.json().submission.status).toBe('graded');
  });

  it('neutralizes CSV formula injection and sanitizes filenames in gradebook export', async () => {
    expect(neutralizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvCell('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvCell('-2+3')).toBe("'-2+3");
    expect(neutralizeCsvCell('@HYPERLINK("http://evil")')).toBe("'@HYPERLINK(\"http://evil\")");
    expect(neutralizeCsvCell('\t=cmd')).toBe("'\t=cmd");
    expect(neutralizeCsvCell('\r+cmd')).toBe("'\r+cmd");
    expect(neutralizeCsvCell('  =1+1')).toBe("'  =1+1");
    expect(neutralizeCsvCell('Normal Name')).toBe('Normal Name');
    expect(escapeCsvCell('=CMD|\' /C calc\'!A0,"x"')).toBe('"\'=CMD|\' /C calc\'!A0,""x"""');
    expect(sanitizeCsvFilename('EE101: "../Evil\r\nHeader!"')).toBe('ee101-evil-header-gradebook.csv');

    const { app } = setupApp({ now: () => '2026-12-20T12:00:00.000Z' });
    const clsRes = await app.inject({
      method: 'POST',
      url: '/api/classroom/classrooms',
      headers: { 'x-test-user': 'tok-instructor' },
      payload: { name: 'Lab =CMD\r\n"2026"' },
    });
    const classroomId = clsRes.json().classroom.id;

    await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/enrollments`,
      headers: { 'x-test-user': 'tok-instructor' },
      payload: { userId: '=evil', displayName: '@SUM(1,2), "Alice"', role: 'student' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/classroom/classrooms/${classroomId}/assignments`,
      headers: { 'x-test-user': 'tok-instructor' },
      payload: makeStandardAssignmentInput({ title: '+Formula Lab' }),
    });

    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/classroom/classrooms/${classroomId}/gradebook.csv`,
      headers: { 'x-test-user': 'tok-instructor' },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.headers['x-content-type-options']).toBe('nosniff');
    expect(csvRes.headers['content-disposition']).toMatch(/^attachment; filename="[a-z0-9._-]+-gradebook\.csv"$/);
    const body = csvRes.body;
    expect(body).toContain("'+Formula Lab (100)");
    expect(body).toContain("'=evil");
    expect(body).toContain('"\'@SUM(1,2), ""Alice"""');
  });
});
