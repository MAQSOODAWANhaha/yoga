import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  blankAssessment, photoLabels, photoViews, planSchema,
  type AssessmentInput, type AssessmentTask, type PhotoView, type PlanContent, type Publication,
  type ScheduleRequest, type ScheduleTask, type StaffUser,
} from "@/lib/contracts";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { enqueueEvaluation, getEvaluationQueue } from "./queue";
import {
  assessments, assessmentTasks, comments, photos, plans, shares, students, type EvaluationSnapshot, type ScheduleSnapshot,
} from "./schema";
import { storePhoto } from "./storage";

export function photoSummary(photo: typeof photos.$inferSelect) {
  return { id: photo.id, view: photo.view, side: photo.side, createdAt: photo.createdAt };
}

export function taskSummary(task: typeof assessmentTasks.$inferSelect): AssessmentTask {
  return { id: task.id, status: task.status, error: task.error };
}

export function shareSummary(share: typeof shares.$inferSelect) {
  return { token: share.token, expiresAt: share.expiresAt, revokedAt: share.revokedAt };
}

export function latestPhotos(rows: (typeof photos.$inferSelect)[]) {
  return photoViews.flatMap((view) => {
    const match = rows.find((photo) => photo.view === view);
    return match ? [match] : [];
  });
}

type AssessmentReference = Pick<typeof assessments.$inferSelect, "id" | "kind" | "stage" | "result">;

export function previousCompletedAssessment(assessment: AssessmentReference, newestFirst: AssessmentReference[]) {
  if (assessment.kind === "initial") return undefined;
  return newestFirst.find((entry) => entry.result && (entry.kind === "initial" || entry.stage < assessment.stage));
}

const studentRecordFields = { id: students.id, name: students.name, ownerId: students.ownerId, createdAt: students.createdAt };

export async function getStudent(actor: StaffUser, id: string, write = false) {
  const [student] = await db.select(studentRecordFields).from(students).where(eq(students.id, id));
  if (!student || (actor.role === "teacher" && student.ownerId !== actor.id)) fail(404, "学生档案不存在");
  if (write && actor.role !== "teacher") fail(403, "由创建学生档案的老师操作");
  return student;
}

export async function addStudent(actor: StaffUser, name: string, phone: string | null = null) {
  if (actor.role !== "teacher") fail(403, "请使用老师账号建档");
  const [student] = await db.insert(students).values({ name, phone, ownerId: actor.id }).returning(studentRecordFields);
  return student;
}

export async function studentDetail(actor: StaffUser, id: string) {
  const student = await getStudent(actor, id);
  const [assessmentRows, planRows, shareRows, commentRows] = await Promise.all([
    db.select().from(assessments).where(eq(assessments.studentId, id)).orderBy(desc(assessments.createdAt)),
    db.select().from(plans).where(eq(plans.studentId, id)).orderBy(desc(plans.stage), desc(plans.createdAt)),
    db.select().from(shares).where(eq(shares.studentId, id)),
    db.select().from(comments).where(eq(comments.studentId, id)).orderBy(comments.createdAt),
  ]);
  const assessmentIds = assessmentRows.map((a) => a.id);
  const taskIds = assessmentRows.flatMap((a) => a.latestTaskId ? [a.latestTaskId] : []);
  const [photoRows, taskRows] = await Promise.all([
    assessmentIds.length ? db.select().from(photos).where(inArray(photos.assessmentId, assessmentIds))
      .orderBy(desc(photos.createdAt), desc(photos.id)) : [],
    taskIds.length ? db.select().from(assessmentTasks).where(inArray(assessmentTasks.id, taskIds)) : [],
  ]);
  return {
    student,
    assessments: assessmentRows.map(({ latestTaskId, ...assessment }) => {
      const task = taskRows.find((row) => row.id === latestTaskId);
      return {
        ...assessment,
        comparisonId: previousCompletedAssessment(assessment, assessmentRows)?.id ?? null,
        photos: latestPhotos(photoRows.filter((photo) => photo.assessmentId === assessment.id)).map(photoSummary),
        task: task ? taskSummary(task) : null,
      };
    }),
    plans: planRows.flatMap((plan) => {
      const content = planSchema.safeParse(plan.content);
      return content.success ? [{ ...plan, content: content.data }] : [];
    }),
    share: shareRows[0] ? shareSummary(shareRows[0]) : null,
    comments: commentRows,
  };
}

export async function newAssessment(actor: StaffUser, studentId: string, kind: "initial" | "review") {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    await tx.select({ id: students.id }).from(students).where(eq(students.id, studentId)).for("update");
    if (kind === "initial") {
      const [existing] = await tx.select().from(assessments)
        .where(and(eq(assessments.studentId, studentId), eq(assessments.kind, "initial")));
      if (existing) return existing;
      const [record] = await tx.insert(assessments).values({ studentId, kind, stage: 1, data: blankAssessment }).returning();
      return record;
    }
    const [source] = await tx.select().from(plans)
      .where(and(eq(plans.studentId, studentId), eq(plans.status, "published")))
      .orderBy(desc(plans.stage), desc(plans.publishedAt)).limit(1);
    if (!source) fail(409, "请先发布本阶段训练计划");
    const [existing] = await tx.select().from(assessments).where(and(
      eq(assessments.studentId, studentId), eq(assessments.stage, source.stage), eq(assessments.kind, "review"),
    ));
    if (existing) return existing;
    const [prior] = await tx.select().from(assessments).where(eq(assessments.id, source.assessmentId));
    const [record] = await tx.insert(assessments).values({
      studentId, kind, stage: source.stage, sourcePlanId: source.id,
      data: {
        ...(prior?.data ?? blankAssessment),
        goals: source.content.goals, waistCm: null,
        expectedAt: null, feedback: "",
      },
    }).returning();
    return record;
  });
}

async function getAssessment(actor: StaffUser, id: string, write = true) {
  const [assessment] = await db.select().from(assessments).where(eq(assessments.id, id));
  if (!assessment) fail(404, "评估记录不存在");
  await getStudent(actor, assessment.studentId, write);
  return assessment;
}

async function lockAssessment(tx: Transaction, id: string) {
  const [assessment] = await tx.select().from(assessments).where(eq(assessments.id, id)).for("update");
  if (!assessment) fail(404, "评估记录不存在");
  return assessment;
}

async function ensureAssessmentCanChange(tx: Transaction, assessment: typeof assessments.$inferSelect) {
  const [published] = await tx.select({ id: plans.id }).from(plans)
    .where(and(eq(plans.assessmentId, assessment.id), eq(plans.status, "published"))).limit(1);
  if (published || assessment.publication) fail(409, "该评估已归档，请创建下一阶段复测");
  if (assessment.latestTaskId) {
    const [task] = await tx.select({ status: assessmentTasks.status }).from(assessmentTasks)
      .where(eq(assessmentTasks.id, assessment.latestTaskId));
    if (task?.status === "queued" || task?.status === "running") fail(409, "正在分析，请完成后再修改资料");
  }
}

export async function updateAssessment(actor: StaffUser, id: string, data: AssessmentInput) {
  await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
    const updatedInput = { ...record.data, ...data };
    if (isDeepStrictEqual({ ...blankAssessment, ...record.data }, { ...blankAssessment, ...updatedInput })) return record;
    await ensureAssessmentCanChange(tx, record);
    const [saved] = await tx.update(assessments).set({ data: updatedInput, result: null, latestTaskId: null })
      .where(eq(assessments.id, id)).returning();
    return saved;
  });
}

export async function addPhoto(actor: StaffUser, id: string, view: PhotoView, side: "left" | "right" | null, file: File) {
  await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
    await ensureAssessmentCanChange(tx, record);
    const stored = await storePhoto(file, tx);
    const [photo] = await tx.insert(photos).values({ assessmentId: id, view, side, ...stored }).returning();
    if (record.latestTaskId || record.result) {
      await tx.update(assessments).set({ result: null, latestTaskId: null }).where(eq(assessments.id, id));
    }
    return photoSummary(photo);
  });
}

async function assessmentPhotos(tx: Transaction, id: string) {
  const rows = await tx.select().from(photos).where(eq(photos.assessmentId, id))
    .orderBy(desc(photos.createdAt), desc(photos.id));
  return latestPhotos(rows).map(({ id, view, side, storageId, key, contentType }) => ({
    id, view, side, storageId, key, contentType,
  }));
}

export async function generateAssessment(actor: StaffUser, id: string, requestId: string) {
  await getAssessment(actor, id);
  await getEvaluationQueue();
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
    const [existing] = await tx.select().from(assessmentTasks).where(and(
      eq(assessmentTasks.assessmentId, id), eq(assessmentTasks.requestId, requestId),
    ));
    if (existing) return taskSummary(existing);
    if (record.latestTaskId) {
      const [current] = await tx.select().from(assessmentTasks).where(eq(assessmentTasks.id, record.latestTaskId));
      if (current?.status === "queued" || current?.status === "running") return taskSummary(current);
    }
    await ensureAssessmentCanChange(tx, record);
    const input = record.data;
    const currentPhotos = await assessmentPhotos(tx, id);
    const progress = assessmentIntakeProgress(record.kind, input, currentPhotos);
    if (!progress.ready) {
      if (progress.missingMeasurements.length) {
        fail(422, `请先填写${progress.missingMeasurements.map((name) => intakeMeasurementLabels[name]).join("、")}`);
      }
      if (progress.needsGoal) fail(422, "请先填写至少一个训练目标");
      if (progress.needsConsent) fail(422, "请先确认学生已同意照片用于 AI 分析");
      fail(422, `请先上传${progress.missingViews.map((view) => photoLabels[view]).join("、")}照片，侧面请注明所拍侧别`);
    }
    const snapshot: EvaluationSnapshot = {
      kind: "evaluation",
      input,
      photoGroups: [{ label: "current", photos: currentPhotos }],
      sourcePlan: null,
    };
    if (record.kind === "review") {
      const [source] = record.sourcePlanId ? await tx.select().from(plans)
        .where(and(eq(plans.id, record.sourcePlanId), eq(plans.studentId, record.studentId), eq(plans.status, "published"))) : [];
      if (!source) fail(409, "未找到该阶段已发布的训练计划");
      snapshot.sourcePlan = source.content;
      const history = await tx.select().from(assessments)
        .where(eq(assessments.studentId, record.studentId)).orderBy(desc(assessments.createdAt));
      const previous = previousCompletedAssessment(record, history);
      if (previous) snapshot.photoGroups.unshift({
        label: previous.kind === "initial" ? "baseline" : "previous",
        photos: await assessmentPhotos(tx, previous.id),
      });
    }
    const [task] = await tx.insert(assessmentTasks).values({ assessmentId: id, requestId, snapshot }).returning();
    await tx.update(assessments).set({ latestTaskId: task.id, result: null }).where(eq(assessments.id, id));
    await enqueueEvaluation(tx, task.id);
    return taskSummary(task);
  });
}

function assessmentPublication(assessment: typeof assessments.$inferSelect, publication: Publication) {
  if (!assessment.result) fail(409, "完成评估分析后才能发布");
  const observations = [...new Set(publication.observations ?? [])];
  if (observations.some((index) => index >= assessment.result!.observations.length)) {
    fail(422, "评估发现已变化，请重新核对发布范围");
  }
  const highlights = Boolean(publication.highlights && assessment.result.highlights?.length);
  const details = Boolean(publication.details && assessment.result.details
    && Object.values(assessment.result.details).some((value) => value?.length));
  const metrics = assessment.kind === "initial" && publication.metrics;
  const photoViews = [...new Set(publication.photoViews)];
  if (!(publication.summary || metrics || photoViews.length || observations.length || highlights || details)) return null;
  return { ...publication, observations, highlights, details, photoViews, metrics };
}

export async function publishAssessment(actor: StaffUser, id: string, publication: Publication) {
  await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    const assessment = await lockAssessment(tx, id);
    const approved = assessmentPublication(assessment, publication);
    const [updated] = await tx.update(assessments).set({ publication: approved })
      .where(eq(assessments.id, id)).returning();
    return updated.publication;
  });
}

async function getPlan(actor: StaffUser, id: string, write = true) {
  const [plan] = await db.select().from(plans).where(eq(plans.id, id));
  if (!plan) fail(404, "计划不存在");
  await getStudent(actor, plan.studentId, write);
  return plan;
}

async function latestScheduleTask(connection: typeof db | Transaction, planId: string, assessmentId: string) {
  const [task] = await connection.select().from(assessmentTasks).where(and(
    eq(assessmentTasks.assessmentId, assessmentId),
    sql`${assessmentTasks.snapshot}->>'kind' = 'schedule'`,
    sql`${assessmentTasks.snapshot}->>'planId' = ${planId}`,
  )).orderBy(desc(assessmentTasks.createdAt), desc(assessmentTasks.id)).limit(1);
  return task;
}

function scheduleSummary(task: typeof assessmentTasks.$inferSelect, snapshot: ScheduleSnapshot): ScheduleTask {
  return { ...taskSummary(task), lessonCount: snapshot.lessonCount, planRevision: snapshot.planRevision };
}

function schedulePlanContext(content: PlanContent): ScheduleSnapshot["plan"] {
  const { goals, rationale, trainingDirections, nutrition, recovery, expectedAt, cycle } = content;
  return { goals, rationale, trainingDirections, nutrition, recovery, expectedAt, cycle };
}

export async function planScheduleTask(actor: StaffUser, id: string) {
  const plan = await getPlan(actor, id, false);
  const task = await latestScheduleTask(db, plan.id, plan.assessmentId);
  return task?.snapshot.kind === "schedule" ? scheduleSummary(task, task.snapshot) : null;
}

export async function generatePlanSchedule(actor: StaffUser, id: string, request: ScheduleRequest) {
  const known = await getPlan(actor, id);
  await getEvaluationQueue();
  const requestKey = `schedule/${id}/${createHash("sha256").update(request.requestId).digest("hex")}`;

  return db.transaction(async (tx) => {
    const assessment = await lockAssessment(tx, known.assessmentId);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan) fail(404, "计划不存在");
    const [existing] = await tx.select().from(assessmentTasks).where(and(
      eq(assessmentTasks.assessmentId, assessment.id), eq(assessmentTasks.requestId, requestKey),
    ));
    if (existing) {
      const { snapshot } = existing;
      if (snapshot.kind !== "schedule" || snapshot.planRevision !== request.revision
        || snapshot.lessonCount !== request.lessonCount) fail(409, "排课请求重复且参数不同，请重新提交");
      return scheduleSummary(existing, snapshot);
    }
    if (plan.status !== "draft") fail(409, "请在训练建议草案中生成详细排课");
    if (plan.revision !== request.revision) fail(409, "草案已变化，请刷新后重试");
    if (!assessment.result) fail(409, "请先完成与草案关联的评估");
    const active = await latestScheduleTask(tx, id, assessment.id);
    if (active?.snapshot.kind === "schedule" && active.snapshot.planRevision === plan.revision
      && active.snapshot.assessmentVersion === assessment.latestTaskId
      && isDeepStrictEqual(active.snapshot.plan.cycle, plan.content.cycle)
      && (active.status === "queued" || active.status === "running")) fail(409, "当前草案正在生成排课");
    const snapshot: ScheduleSnapshot = {
      kind: "schedule",
      planId: id,
      planRevision: plan.revision,
      assessmentVersion: assessment.latestTaskId,
      lessonCount: request.lessonCount,
      input: assessment.data,
      result: assessment.result,
      plan: schedulePlanContext(plan.content),
    };
    const [task] = await tx.insert(assessmentTasks).values({
      assessmentId: assessment.id, requestId: requestKey, snapshot, createdAt: sql`clock_timestamp()`,
    }).returning();
    await enqueueEvaluation(tx, task.id);
    return scheduleSummary(task, snapshot);
  });
}

export async function updatePlan(actor: StaffUser, id: string, revision: number, content: PlanContent) {
  const plan = await getPlan(actor, id);
  if (plan.status !== "draft") fail(409, "已发布的版本需要另建修订草案");
  if (plan.revision !== revision) fail(409, "草案已变化，请刷新后重试");
  const keepSchedule = isDeepStrictEqual(schedulePlanContext(plan.content), schedulePlanContext(content));
  const next = { ...content, schedule: keepSchedule ? plan.content.schedule : undefined };
  const [saved] = await db.update(plans).set({ content: next, revision: revision + 1 }).where(and(
    eq(plans.id, id), eq(plans.status, "draft"), eq(plans.revision, revision),
  )).returning();
  if (!saved) fail(409, "草案已变化，请刷新后重试");
  return saved;
}

export async function publishPlan(actor: StaffUser, id: string, revision: number, publication?: Publication) {
  const known = await getPlan(actor, id);
  return db.transaction(async (tx) => {
    await tx.select({ id: students.id }).from(students).where(eq(students.id, known.studentId)).for("update");
    const assessment = await lockAssessment(tx, known.assessmentId);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.revision !== revision) fail(409, "草案已变化，请刷新后重试");
    if (plan.status === "published") return plan;
    if (!assessment.result) fail(409, "评估资料已变化，请重新生成草案后发布");
    const [latest] = await tx.select().from(plans).where(and(
      eq(plans.studentId, plan.studentId), eq(plans.status, "published"),
    )).orderBy(desc(plans.stage), desc(plans.publishedAt)).limit(1);
    if (latest && latest.stage > plan.stage) fail(409, "此阶段已结束，请选择当前阶段");
    const [published] = await tx.update(plans).set({ status: "published", publishedAt: new Date() })
      .where(eq(plans.id, id)).returning();
    if (publication && !assessment.publication) {
      const approved = assessmentPublication(assessment, publication);
      await tx.update(assessments).set({ publication: approved }).where(eq(assessments.id, assessment.id));
    }
    return published;
  });
}

export async function revisePlan(actor: StaffUser, id: string) {
  const known = await getPlan(actor, id);
  if (known.status !== "published") return known;
  return db.transaction(async (tx) => {
    await tx.select({ id: students.id }).from(students).where(eq(students.id, known.studentId)).for("update");
    const [latest] = await tx.select().from(plans).where(and(
      eq(plans.studentId, known.studentId), eq(plans.status, "published"),
    )).orderBy(desc(plans.stage), desc(plans.publishedAt)).limit(1);
    if (latest?.id !== id) fail(409, "请从当前生效计划创建修订");
    const [existing] = await tx.select().from(plans).where(and(
      eq(plans.assessmentId, known.assessmentId), eq(plans.status, "draft"),
    ));
    if (existing) return existing;
    const [draft] = await tx.insert(plans).values({
      studentId: known.studentId, assessmentId: known.assessmentId, stage: known.stage, content: known.content,
    }).returning();
    return draft;
  });
}
