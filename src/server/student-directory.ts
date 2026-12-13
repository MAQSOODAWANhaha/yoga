import { and, count, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { bodyReportMetrics } from "@/lib/assessment-metrics";
import { hasReviewInput } from "@/lib/assessment-intake";
import type { AssessmentInput, AssessmentResult, StaffUser } from "@/lib/contracts";
import type { StudentDirectoryEntry, StudentDirectoryStatus, StudentTrainingProgress } from "@/lib/student-directory";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { latestPublishedPlan } from "./records";
import { assessments, assessmentTasks, comments, cycleTasks, photos, plans, students, trainingProgress, user } from "./schema";
import { lockOwnedStudent } from "./student-access";

const shanghaiDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

const assessmentFields = {
  id: assessments.id,
  student_id: assessments.student_id,
  kind: assessments.kind,
  stage: assessments.stage,
  latest_task_id: assessments.latest_task_id,
  created_at: assessments.created_at,
  completed: sql<boolean>`${assessments.analysis_result} is not null`,
  review_fields: sql<Partial<AssessmentInput>>`jsonb_build_object(
    'discomfort', ${assessments.input_data}->'discomfort', 'feedback', ${assessments.input_data}->'feedback',
    'expected_at', ${assessments.input_data}->'expected_at', 'review_weight_kg', ${assessments.input_data}->'review_weight_kg',
    'review_waist_cm', ${assessments.input_data}->'review_waist_cm'
  )`,
  body: sql<Partial<AssessmentInput> | null>`case when ${assessments.kind} = 'initial' then jsonb_build_object(
    'age', ${assessments.input_data}->'age', 'gender', ${assessments.input_data}->'gender',
    'height_cm', ${assessments.input_data}->'height_cm', 'weight_kg', ${assessments.input_data}->'weight_kg',
    'waist_cm', ${assessments.input_data}->'waist_cm'
  ) end`,
  observations: sql<AssessmentResult["observations"] | null>`${assessments.analysis_result}->'observations'`,
};

function directoryAssessments(studentIds: string[]) {
  return db.select(assessmentFields).from(assessments).where(inArray(assessments.student_id, studentIds))
    .orderBy(desc(assessments.stage), desc(assessments.kind), desc(assessments.created_at), desc(assessments.id));
}

function directoryPlans(connection: typeof db | Transaction, studentIds: string[]) {
  return connection.select({
    id: plans.id,
    assessment_id: plans.assessment_id,
    student_id: plans.student_id,
    stage: plans.stage,
    status: plans.status,
    expected_at: sql<string | null>`${plans.content}->>'expected_at'`,
    total_sessions: trainingProgress.total_sessions,
    completed_sessions: trainingProgress.completed_sessions,
  }).from(plans)
    .innerJoin(assessments, eq(assessments.id, plans.assessment_id))
    .leftJoin(trainingProgress, eq(trainingProgress.plan_id, plans.id))
    .where(and(inArray(plans.student_id, studentIds), or(eq(plans.status, "published"), isNotNull(assessments.analysis_result))))
    .orderBy(desc(plans.stage), plans.status);
}

type DirectoryPlan = Awaited<ReturnType<typeof directoryPlans>>[number];
type DirectoryAssessment = Awaited<ReturnType<typeof directoryAssessments>>[number];

function statusFor(
  archivedAt: Date | null, assessed: boolean, plan: DirectoryPlan | undefined,
  followUpPending: boolean, progress: StudentTrainingProgress | null, today: string,
): StudentDirectoryStatus {
  if (archivedAt) return "archived";
  if (!assessed) return "pending-capture";
  if (plan?.status !== "published") return "pending-plan";
  if (followUpPending || (plan.expected_at && plan.expected_at <= today) || (progress && progress.completed_sessions >= progress.total_sessions)) return "reassess";
  return progress ? "training" : "pending-plan";
}

function maskedPhone(phone: string | null) {
  if (!phone) return { phone_last4: null, phone_display: null };
  const phoneLast4 = phone.slice(-4);
  const domestic = phone.startsWith("+86") ? phone.slice(3) : phone;
  const prefix = /^1\d{10}$/.test(domestic) ? domestic.slice(0, 3) : "";
  return { phone_last4: phoneLast4, phone_display: `${prefix}****${phoneLast4}` };
}

export async function listStudents(actor: StaffUser): Promise<StudentDirectoryEntry[]> {
  const records = await db.select({
    id: students.id,
    name: students.name,
    teacher_id: students.owner_id,
    created_at: students.created_at,
    teacher_name: user.name,
    archived_at: students.archived_at,
    phone: students.phone,
  }).from(students).innerJoin(user, eq(user.id, students.owner_id))
    .where(actor.role === "teacher" ? eq(students.owner_id, actor.id) : undefined)
    .orderBy(desc(students.created_at), desc(students.id));
  if (!records.length) return [];

  const ids = records.map(({ id }) => id);
  const [assessmentRows, planRows, commentCountRows] = await Promise.all([
    directoryAssessments(ids),
    directoryPlans(db, ids),
    db.select({ student_id: comments.student_id, total: count() }).from(comments).where(inArray(comments.student_id, ids)).groupBy(comments.student_id),
  ]);
  const commentsByStudent = new Map(commentCountRows.map((row) => [row.student_id, Number(row.total)]));
  const assessmentsByStudent = new Map<string, DirectoryAssessment[]>();
  for (const assessment of assessmentRows) {
    const group = assessmentsByStudent.get(assessment.student_id);
    if (group) group.push(assessment);
    else assessmentsByStudent.set(assessment.student_id, [assessment]);
  }
  const activePlans = new Map<string, DirectoryPlan>();
  const publishedPlans = new Map<string, DirectoryPlan>();
  for (const plan of planRows) {
    if (!activePlans.has(plan.student_id)) activePlans.set(plan.student_id, plan);
    if (plan.status === "published" && !publishedPlans.has(plan.student_id)) publishedPlans.set(plan.student_id, plan);
  }
  const today = shanghaiDay.format();
  const pendingByStudent = new Map<string, DirectoryAssessment>();
  for (const { id } of records) {
    const history = assessmentsByStudent.get(id) ?? [];
    const baseline = history.find(({ kind }) => kind === "initial");
    const plan = activePlans.get(id);
    const followUp = plan?.status === "published" ? history.find(({ kind, stage, completed }) =>
      kind === "review" && stage === plan.stage && !completed) : undefined;
    const pending = followUp ?? (!plan && baseline && !baseline.completed ? baseline : undefined);
    if (pending) pendingByStudent.set(id, pending);
  }
  const pendingAssessments = [...pendingByStudent.values()];
  const pendingIds = pendingAssessments.map(({ id }) => id);
  const pendingTaskIds = pendingAssessments.flatMap(({ latest_task_id: latestTaskId }) => latestTaskId ? [latestTaskId] : []);
  const [pendingPhotoRows, pendingTaskRows] = pendingIds.length ? await Promise.all([
    db.select({
      assessment_id: photos.assessment_id,
      total: sql<number>`count(distinct ${photos.view})::int`,
    }).from(photos).where(inArray(photos.assessment_id, pendingIds)).groupBy(photos.assessment_id),
    pendingTaskIds.length
      ? db.select({ id: assessmentTasks.id, status: assessmentTasks.status }).from(assessmentTasks).where(inArray(assessmentTasks.id, pendingTaskIds))
      : [],
  ]) : [[], []];
  const photoCountByAssessment = new Map(pendingPhotoRows.map((row) => [row.assessment_id, Number(row.total)]));
  const taskStatusById = new Map(pendingTaskRows.map((row) => [row.id, row.status]));

  return records.map(({ id, name, teacher_id: teacherId, teacher_name: teacherName, created_at: createdAt, archived_at: archivedAt, phone }) => {
    const history = assessmentsByStudent.get(id) ?? [];
    const baseline = history.find(({ kind, completed }) => kind === "initial" && completed)
      ?? history.find(({ kind }) => kind === "initial");
    const recent = history.find(({ completed }) => completed);
    const plan = activePlans.get(id);
    const candidate = pendingByStudent.get(id);
    const emptyReview = candidate?.kind === "review" && !candidate.latest_task_id && !photoCountByAssessment.has(candidate.id)
      && !hasReviewInput(candidate.review_fields, history.find((row) => row.id === plan?.assessment_id)?.review_fields.discomfort);
    const pending = emptyReview ? undefined : candidate;
    const rawTaskStatus = pending?.latest_task_id ? taskStatusById.get(pending.latest_task_id) ?? null : null;
    const published = publishedPlans.get(id);
    const progress = published && published.total_sessions !== null && published.completed_sessions !== null
      ? { total_sessions: published.total_sessions, completed_sessions: published.completed_sessions } : null;
    const issues = new Set<string>();
    for (const observation of recent?.observations ?? []) {
      if (observation.comparable === false) continue;
      const title = observation.title?.trim();
      if (title) issues.add(title);
      if (issues.size === 3) break;
    }
    return {
      id, name, teacher_id: teacherId, teacher_name: teacherName,
      created_at: createdAt.toISOString(),
      body: baseline?.body ? bodyReportMetrics(baseline.body) : null,
      ...maskedPhone(phone),
      issues: [...issues],
      status: statusFor(archivedAt, Boolean(recent), plan, pending?.kind === "review", progress, today),
      recent_assessment: recent ? { id: recent.id, created_at: recent.created_at.toISOString() } : null,
      pending_assessment_id: pending?.id ?? null,
      pending_assessment: pending ? {
        id: pending.id,
        kind: pending.kind,
        photo_count: photoCountByAssessment.get(pending.id) ?? 0,
        task_status: rawTaskStatus && rawTaskStatus !== "succeeded" ? rawTaskStatus : null,
      } : null,
      plan_id: progress ? published?.id ?? null : null,
      progress,
      comment_count: commentsByStudent.get(id) ?? 0,
    };
  });
}

export async function updateStudentProgress(actor: StaffUser, studentId: string, input: { plan_id: string; completed_sessions: number }) {
  return db.transaction(async (tx) => {
    const student = await lockOwnedStudent(tx, actor, studentId);
    if (student.archived_at) fail(409, "请先恢复训练再更新进度");
    const active = await latestPublishedPlan(tx, studentId);
    if (active?.id !== input.plan_id) fail(409, "当前生效方案已变化，请刷新档案后重试");
    const [progress] = await tx.select().from(trainingProgress).where(eq(trainingProgress.plan_id, active.id));
    if (!progress) fail(409, "生效方案没有课程总节数，请在报告中重新生成方案并发布");
    const completed = input.completed_sessions;
    if (completed > progress.total_sessions) fail(422, "已完成节数不能超过计划节数");
    if (completed !== progress.completed_sessions) {
      await tx.update(trainingProgress).set({ completed_sessions: completed, updated_at: new Date() })
        .where(eq(trainingProgress.plan_id, active.id));
    }
    return { total_sessions: progress.total_sessions, completed_sessions: completed };
  });
}

export async function updateStudentArchive(actor: StaffUser, studentId: string, archived: boolean) {
  return db.transaction(async (tx) => {
    const student = await lockOwnedStudent(tx, actor, studentId);
    if (archived !== Boolean(student.archived_at)) {
      if (archived) await tx.delete(cycleTasks).where(eq(cycleTasks.student_id, studentId));
      await tx.update(students).set({ archived_at: archived ? new Date() : null }).where(eq(students.id, studentId));
    }
    return archived;
  });
}
