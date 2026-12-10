import { and, count, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { bodyReportMetrics } from "@/lib/assessment-metrics";
import type { AssessmentInput, AssessmentResult, StaffUser } from "@/lib/contracts";
import type { StudentDirectoryEntry, StudentDirectoryStatus, StudentTrainingProgress } from "@/lib/student-directory";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { getStudent } from "./records";
import { assessments, comments, plans, students, trainingProgress, user } from "./schema";

const shanghaiDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

const assessmentFields = {
  id: assessments.id,
  studentId: assessments.studentId,
  kind: assessments.kind,
  stage: assessments.stage,
  createdAt: assessments.createdAt,
  completed: sql<boolean>`${assessments.result} is not null`,
  body: sql<Partial<AssessmentInput> | null>`case when ${assessments.kind} = 'initial' then jsonb_build_object(
    'age', ${assessments.data}->'age', 'gender', ${assessments.data}->'gender',
    'heightCm', ${assessments.data}->'heightCm', 'weightKg', ${assessments.data}->'weightKg',
    'waistCm', ${assessments.data}->'waistCm'
  ) end`,
  observations: sql<AssessmentResult["observations"] | null>`${assessments.result}->'observations'`,
};

function directoryAssessments(studentIds: string[]) {
  return db.select(assessmentFields).from(assessments).where(inArray(assessments.studentId, studentIds))
    .orderBy(desc(assessments.createdAt), desc(assessments.id));
}

function directoryPlans(connection: typeof db | Transaction, studentIds: string[]) {
  return connection.select({
    id: plans.id,
    studentId: plans.studentId,
    stage: plans.stage,
    status: plans.status,
    expectedAt: sql<string | null>`${plans.content}->>'expectedAt'`,
    total: trainingProgress.total,
    completed: trainingProgress.completed,
  }).from(plans)
    .innerJoin(assessments, eq(assessments.id, plans.assessmentId))
    .leftJoin(trainingProgress, eq(trainingProgress.planId, plans.id))
    .where(and(inArray(plans.studentId, studentIds), or(eq(plans.status, "published"), isNotNull(assessments.result)), sql`
      jsonb_array_length(case when jsonb_typeof(${plans.content}->'trainingDirections') = 'array'
        then ${plans.content}->'trainingDirections' else '[]'::jsonb end) > 0
    `))
    .orderBy(desc(plans.stage), desc(sql`case when ${plans.status} = 'published' then 1 else 0 end`),
      desc(plans.publishedAt), desc(plans.createdAt), desc(plans.id));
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
  if (followUpPending || (plan.expectedAt && plan.expectedAt <= today) || (progress && progress.completed >= progress.total)) return "reassess";
  return progress ? "training" : "pending-plan";
}

function maskedPhone(phone: string | null) {
  if (!phone) return { phoneLast4: null, phoneDisplay: null };
  const phoneLast4 = phone.slice(-4);
  const domestic = phone.startsWith("+86") ? phone.slice(3) : phone;
  const prefix = /^1\d{10}$/.test(domestic) ? domestic.slice(0, 3) : "";
  return { phoneLast4, phoneDisplay: `${prefix}****${phoneLast4}` };
}

export async function listStudents(actor: StaffUser): Promise<StudentDirectoryEntry[]> {
  const records = await db.select({
    id: students.id,
    name: students.name,
    teacherId: students.ownerId,
    createdAt: students.createdAt,
    teacherName: user.name,
    archivedAt: students.archivedAt,
    phone: students.phone,
  }).from(students).innerJoin(user, eq(user.id, students.ownerId))
    .where(actor.role === "teacher" ? eq(students.ownerId, actor.id) : undefined)
    .orderBy(desc(students.createdAt), desc(students.id));
  if (!records.length) return [];

  const ids = records.map(({ id }) => id);
  const [assessmentRows, planRows, commentCountRows] = await Promise.all([
    directoryAssessments(ids),
    directoryPlans(db, ids),
    db.select({ studentId: comments.studentId, total: count() }).from(comments).where(inArray(comments.studentId, ids)).groupBy(comments.studentId),
  ]);
  const commentsByStudent = new Map(commentCountRows.map((row) => [row.studentId, Number(row.total)]));
  const assessmentsByStudent = new Map<string, DirectoryAssessment[]>();
  for (const assessment of assessmentRows) {
    const group = assessmentsByStudent.get(assessment.studentId);
    if (group) group.push(assessment);
    else assessmentsByStudent.set(assessment.studentId, [assessment]);
  }
  const activePlans = new Map<string, DirectoryPlan>();
  for (const plan of planRows) {
    if (!activePlans.has(plan.studentId)) activePlans.set(plan.studentId, plan);
  }
  const today = shanghaiDay.format();
  return records.map(({ id, name, teacherId, teacherName, createdAt, archivedAt, phone }) => {
    const history = assessmentsByStudent.get(id) ?? [];
    const baseline = history.find(({ kind }) => kind === "initial");
    const recent = history.find(({ completed }) => completed);
    const plan = activePlans.get(id);
    const followUp = plan?.status === "published" ? history.find(({ kind, stage, completed }) =>
      kind === "review" && stage === plan.stage && !completed) : undefined;
    const progress = plan && plan.total !== null && plan.completed !== null ? { total: plan.total, completed: plan.completed } : null;
    const issues = new Set<string>();
    for (const observation of recent?.observations ?? []) {
      const title = observation.title?.trim();
      if (title) issues.add(title);
      if (issues.size === 3) break;
    }
    return {
      id, name, teacherId, teacherName,
      createdAt: createdAt.toISOString(),
      body: baseline?.body ? bodyReportMetrics(baseline.body) : null,
      ...maskedPhone(phone),
      issues: [...issues],
      status: statusFor(archivedAt, Boolean(recent), plan, Boolean(followUp), progress, today),
      recentAssessment: recent ? { id: recent.id, createdAt: recent.createdAt.toISOString() } : null,
      pendingAssessmentId: followUp?.id ?? (baseline && !baseline.completed ? baseline.id : null),
      planId: plan?.id ?? null,
      progress,
      commentCount: commentsByStudent.get(id) ?? 0,
    };
  });
}

async function lockStudent(tx: Transaction, id: string) {
  const [student] = await tx.select({ archivedAt: students.archivedAt }).from(students).where(eq(students.id, id)).for("update");
  if (!student) fail(404, "学生档案不存在");
  return student;
}

export async function updateStudentProgress(actor: StaffUser, studentId: string, input: { planId: string; total: number; completed?: number }) {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    await lockStudent(tx, studentId);
    const [plan] = await directoryPlans(tx, [studentId]).limit(1);
    if (!plan || plan.id !== input.planId) fail(409, "当前训练方案已变化，请刷新档案后重试");
    const total = input.total;
    const completed = Math.min(input.completed ?? plan.completed ?? 0, total);
    if (plan.total !== total || plan.completed !== completed) {
      await tx.insert(trainingProgress).values({ planId: plan.id, total, completed }).onConflictDoUpdate({
        target: trainingProgress.planId,
        set: { total, completed, updatedAt: new Date() },
      });
    }
    return { completed, total };
  });
}

export async function updateStudentArchive(actor: StaffUser, studentId: string, archived: boolean) {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    const student = await lockStudent(tx, studentId);
    if (archived !== Boolean(student.archivedAt)) {
      await tx.update(students).set({ archivedAt: archived ? new Date() : null }).where(eq(students.id, studentId));
    }
    return archived;
  });
}
