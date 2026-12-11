import { and, count, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { bodyReportMetrics } from "@/lib/assessment-metrics";
import type { AssessmentInput, AssessmentResult, StaffUser } from "@/lib/contracts";
import type { StudentDirectoryEntry, StudentDirectoryStatus, StudentTrainingProgress } from "@/lib/student-directory";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { getStudent } from "./records";
import { assessments, assessmentTasks, comments, photos, plans, students, trainingProgress, user } from "./schema";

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
  body: sql<Partial<AssessmentInput> | null>`case when ${assessments.kind} = 'initial' then jsonb_build_object(
    'age', ${assessments.input_data}->'age', 'gender', ${assessments.input_data}->'gender',
    'height_cm', ${assessments.input_data}->'height_cm', 'weight_kg', ${assessments.input_data}->'weight_kg',
    'waist_cm', ${assessments.input_data}->'waist_cm'
  ) end`,
  observations: sql<AssessmentResult["observations"] | null>`${assessments.analysis_result}->'observations'`,
};

function directoryAssessments(studentIds: string[]) {
  return db.select(assessmentFields).from(assessments).where(inArray(assessments.student_id, studentIds))
    .orderBy(desc(assessments.created_at), desc(assessments.id));
}

function directoryPlans(connection: typeof db | Transaction, studentIds: string[]) {
  return connection.select({
    id: plans.id,
    student_id: plans.student_id,
    stage: plans.stage,
    status: plans.status,
    expected_at: sql<string | null>`${plans.content}->>'expected_at'`,
    total_sessions: trainingProgress.total_sessions,
    completed_sessions: trainingProgress.completed_sessions,
  }).from(plans)
    .innerJoin(assessments, eq(assessments.id, plans.assessment_id))
    .leftJoin(trainingProgress, eq(trainingProgress.plan_id, plans.id))
    .where(and(inArray(plans.student_id, studentIds), or(eq(plans.status, "published"), isNotNull(assessments.analysis_result)), sql`
      jsonb_array_length(case when jsonb_typeof(${plans.content}->'training_directions') = 'array'
        then ${plans.content}->'training_directions' else '[]'::jsonb end) > 0
    `))
    .orderBy(desc(plans.stage), desc(sql`case when ${plans.status} = 'published' then 1 else 0 end`),
      desc(plans.published_at), desc(plans.created_at), desc(plans.id));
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
  for (const plan of planRows) {
    if (!activePlans.has(plan.student_id)) activePlans.set(plan.student_id, plan);
  }
  const today = shanghaiDay.format();
  const pendingByStudent = new Map<string, DirectoryAssessment>();
  for (const { id } of records) {
    const history = assessmentsByStudent.get(id) ?? [];
    const baseline = history.find(({ kind }) => kind === "initial");
    const plan = activePlans.get(id);
    const followUp = plan?.status === "published" ? history.find(({ kind, stage, completed }) =>
      kind === "review" && stage === plan.stage && !completed) : undefined;
    const pending = followUp ?? (baseline && !baseline.completed ? baseline : undefined);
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
    const baseline = history.find(({ kind }) => kind === "initial");
    const recent = history.find(({ completed }) => completed);
    const plan = activePlans.get(id);
    const followUp = plan?.status === "published" ? history.find(({ kind, stage, completed }) =>
      kind === "review" && stage === plan.stage && !completed) : undefined;
    const pending = pendingByStudent.get(id);
    const rawTaskStatus = pending?.latest_task_id ? taskStatusById.get(pending.latest_task_id) ?? null : null;
    const progress = plan && plan.total_sessions !== null && plan.completed_sessions !== null
      ? { total_sessions: plan.total_sessions, completed_sessions: plan.completed_sessions } : null;
    const issues = new Set<string>();
    for (const observation of recent?.observations ?? []) {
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
      status: statusFor(archivedAt, Boolean(recent), plan, Boolean(followUp), progress, today),
      recent_assessment: recent ? { id: recent.id, created_at: recent.created_at.toISOString() } : null,
      pending_assessment_id: pending?.id ?? null,
      pending_assessment: pending ? {
        id: pending.id,
        kind: pending.kind,
        photo_count: photoCountByAssessment.get(pending.id) ?? 0,
        task_status: rawTaskStatus && rawTaskStatus !== "succeeded" ? rawTaskStatus : null,
      } : null,
      plan_id: plan?.id ?? null,
      progress,
      comment_count: commentsByStudent.get(id) ?? 0,
    };
  });
}

async function lockStudent(tx: Transaction, id: string) {
  const [student] = await tx.select({ archived_at: students.archived_at }).from(students).where(eq(students.id, id)).for("update");
  if (!student) fail(404, "学生档案不存在");
  return student;
}

export async function updateStudentProgress(actor: StaffUser, studentId: string, input: { plan_id: string; total_sessions: number; completed_sessions?: number }) {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    await lockStudent(tx, studentId);
    const activeRows = await directoryPlans(tx, [studentId]);
    const active = activeRows[0];
    const targetPlan = active?.id === input.plan_id
      ? active
      : activeRows.find((entry) =>
          entry.id === input.plan_id
          && entry.status === "draft"
          && entry.stage >= (active?.stage ?? 0),
        );
    if (!targetPlan) fail(409, "当前训练方案已变化，请刷新档案后重试");
    let baselineCompleted = targetPlan.completed_sessions ?? 0;
    if (targetPlan.status === "draft" && targetPlan.completed_sessions === null && active?.status === "published" && active.stage === targetPlan.stage) {
      baselineCompleted = active.completed_sessions ?? 0;
    }
    const total = input.total_sessions;
    const completed = Math.min(input.completed_sessions ?? baselineCompleted, total);
    if (targetPlan.total_sessions !== total || targetPlan.completed_sessions !== completed) {
      await tx.insert(trainingProgress).values({ plan_id: targetPlan.id, total_sessions: total, completed_sessions: completed }).onConflictDoUpdate({
        target: trainingProgress.plan_id,
        set: { total_sessions: total, completed_sessions: completed, updated_at: new Date() },
      });
    }
    return { total_sessions: total, completed_sessions: completed };
  });
}

export async function updateStudentArchive(actor: StaffUser, studentId: string, archived: boolean) {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    const student = await lockStudent(tx, studentId);
    if (archived !== Boolean(student.archived_at)) {
      await tx.update(students).set({ archived_at: archived ? new Date() : null }).where(eq(students.id, studentId));
    }
    return archived;
  });
}
