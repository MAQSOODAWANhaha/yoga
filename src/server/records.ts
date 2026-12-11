import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray } from "drizzle-orm";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  blankAssessment, photoLabels, photoViews, planSchema,
  type AssessmentInput, type AssessmentTask, type PhotoView, type PlanContent, type StaffUser,
} from "@/lib/contracts";
import { completeCycleTotal } from "@/lib/training-cycle";
import { hasConfirmedReviewConsent, reviewConsentRequiredMessage, type StoredAssessmentInput } from "./assessment-consent";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { enqueueEvaluation, getEvaluationQueue, STALE_TASK_MS } from "./queue";
import { generateCyclePlan, isEvaluationMock } from "./model";
import { nutritionForAssessment, nutritionForPlanEdit } from "./plan-nutrition";
import { getRuntimeSettings } from "./settings";
import {
  assessments, assessmentTasks, comments, photos, plans, shares, students, trainingProgress, type EvaluationSnapshot,
} from "./schema";
import { StorageError, storePhoto } from "./storage";
import { lockActiveTeacher, lockOwnedStudent } from "./student-access";

export function photoSummary(photo: typeof photos.$inferSelect) {
  return { id: photo.id, view: photo.view, side: photo.side, created_at: photo.created_at };
}

export function taskSummary(task: typeof assessmentTasks.$inferSelect): AssessmentTask {
  return { id: task.id, status: task.status, error_message: task.error_message };
}

export function shareSummary(share: typeof shares.$inferSelect) {
  return { token: share.token, expires_at: share.expires_at, revoked_at: share.revoked_at };
}

export function latestPhotos(rows: (typeof photos.$inferSelect)[]) {
  return photoViews.flatMap((view) => {
    const match = rows.find((photo) => photo.view === view);
    return match ? [match] : [];
  });
}

type AssessmentReference = Pick<typeof assessments.$inferSelect, "id" | "kind" | "stage" | "analysis_result">;

export function previousCompletedAssessment(assessment: AssessmentReference, newestFirst: AssessmentReference[]) {
  if (assessment.kind === "initial") return undefined;
  return newestFirst.find((entry) => entry.analysis_result && (entry.kind === "initial" || entry.stage < assessment.stage));
}

const studentRecordFields = {
  id: students.id, name: students.name, owner_id: students.owner_id, created_at: students.created_at, archived_at: students.archived_at,
};

export async function getStudent(actor: StaffUser, id: string, write = false) {
  const [student] = await db.select(studentRecordFields).from(students).where(eq(students.id, id));
  if (!student || (actor.role === "teacher" && student.owner_id !== actor.id)) fail(404, "学生档案不存在");
  if (write && actor.role !== "teacher") fail(403, "由创建学生档案的老师操作");
  return student;
}

export async function addStudent(actor: StaffUser, name: string, phone: string | null = null) {
  return db.transaction(async (tx) => {
    await lockActiveTeacher(tx, actor);
    const [student] = await tx.insert(students).values({ name, phone, owner_id: actor.id }).returning(studentRecordFields);
    return student;
  });
}

export async function updateStudentProfile(actor: StaffUser, id: string, input: { name?: string; phone?: string | null }) {
  return db.transaction(async (tx) => {
    await lockOwnedStudent(tx, actor, id);
    const [updated] = await tx.update(students).set(input).where(eq(students.id, id)).returning(studentRecordFields);
    return updated;
  });
}

function assessmentInputView(assessment: Pick<typeof assessments.$inferSelect, "kind" | "input_data">, published = false): AssessmentInput {
  const input = { ...assessment.input_data };
  delete input.review_consent_confirmed_at;
  if (assessment.kind === "review" && !published) input.consent = hasConfirmedReviewConsent(assessment.input_data);
  return input;
}

export async function studentDetail(actor: StaffUser, id: string) {
  const student = await getStudent(actor, id);
  const [assessmentRows, planRows, shareRows, commentRows] = await Promise.all([
    db.select().from(assessments).where(eq(assessments.student_id, id)).orderBy(desc(assessments.created_at)),
    db.select().from(plans).where(eq(plans.student_id, id)).orderBy(desc(plans.stage), desc(plans.created_at)),
    db.select().from(shares).where(eq(shares.student_id, id)),
    db.select().from(comments).where(eq(comments.student_id, id)).orderBy(comments.created_at),
  ]);
  const assessmentIds = assessmentRows.map((a) => a.id);
  const taskIds = assessmentRows.flatMap((a) => a.latest_task_id ? [a.latest_task_id] : []);
  const [photoRows, taskRows] = await Promise.all([
    assessmentIds.length ? db.select().from(photos).where(inArray(photos.assessment_id, assessmentIds))
      .orderBy(desc(photos.created_at), desc(photos.id)) : [],
    taskIds.length ? db.select().from(assessmentTasks).where(inArray(assessmentTasks.id, taskIds)) : [],
  ]);
  const publishedAssessmentIds = new Set(planRows.filter(({ status }) => status === "published").map(({ assessment_id }) => assessment_id));
  return {
    student,
    assessments: assessmentRows.map(({ latest_task_id: latestTaskId, ...assessment }) => {
      const task = taskRows.find((row) => row.id === latestTaskId);
      return {
        ...assessment,
        input_data: assessmentInputView(assessment, publishedAssessmentIds.has(assessment.id)),
        comparison_id: previousCompletedAssessment(assessment, assessmentRows)?.id ?? null,
        photos: latestPhotos(photoRows.filter((photo) => photo.assessment_id === assessment.id)).map(photoSummary),
        task: task ? taskSummary(task) : null,
      };
    }),
    plans: planRows.flatMap((plan) => {
      const content = planSchema.safeParse(plan.content);
      if (!content.success) {
        console.warn("Skipped invalid stored plan", {
          plan_id: plan.id,
          assessment_id: plan.assessment_id,
          issues: content.error.issues.map((issue) => issue.path.join(".")),
        });
        return [];
      }
      return [{ ...plan, content: content.data }];
    }),
    share: shareRows[0] ? shareSummary(shareRows[0]) : null,
    comments: commentRows,
  };
}

export async function latestPublishedPlan(tx: Transaction, studentId: string) {
  const [latest] = await tx.select().from(plans)
    .where(and(eq(plans.student_id, studentId), eq(plans.status, "published")))
    .orderBy(desc(plans.stage), desc(plans.published_at), desc(plans.created_at), desc(plans.id)).limit(1);
  return latest;
}

async function lockTrainingStudent(tx: Transaction, actor: StaffUser, studentId: string) {
  const student = await lockOwnedStudent(tx, actor, studentId);
  if (student.archived_at) fail(409, "请先恢复训练再操作评估或方案");
}

export async function newAssessment(actor: StaffUser, studentId: string, kind: "initial" | "review") {
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, studentId);
    if (kind === "initial") {
      const [existing] = await tx.select().from(assessments)
        .where(and(eq(assessments.student_id, studentId), eq(assessments.kind, "initial")));
      if (existing) return existing;
      const [record] = await tx.insert(assessments).values({ student_id: studentId, kind, stage: 1, input_data: blankAssessment }).returning();
      return record;
    }
    const source = await latestPublishedPlan(tx, studentId);
    if (!source) fail(409, "请先发布本阶段训练计划");
    const [existing] = await tx.select().from(assessments).where(and(
      eq(assessments.student_id, studentId), eq(assessments.stage, source.stage), eq(assessments.kind, "review"),
    ));
    if (existing) return { ...existing, input_data: assessmentInputView(existing) };
    const [prior] = await tx.select().from(assessments).where(eq(assessments.id, source.assessment_id));
    const [record] = await tx.insert(assessments).values({
      student_id: studentId, kind, stage: source.stage, source_plan_id: source.id,
      input_data: {
        ...(prior ? assessmentInputView(prior) : blankAssessment),
        // 上次复测重新测量过体重、腰围时，以最新实测作为档案背景；本次实测需重新录入，不沿用
        weight_kg: prior?.input_data.review_weight_kg ?? prior?.input_data.weight_kg ?? null,
        waist_cm: prior?.input_data.review_waist_cm ?? prior?.input_data.waist_cm ?? null,
        review_weight_kg: null, review_waist_cm: null,
        goals: source.content.goals,
        expected_at: null, feedback: "", consent: false,
      },
    }).returning();
    return record;
  });
}

async function getAssessment(actor: StaffUser, id: string, write = true) {
  const [assessment] = await db.select().from(assessments).where(eq(assessments.id, id));
  if (!assessment) fail(404, "评估记录不存在");
  await getStudent(actor, assessment.student_id, write);
  return assessment;
}

async function lockAssessment(tx: Transaction, id: string) {
  const [assessment] = await tx.select().from(assessments).where(eq(assessments.id, id)).for("update");
  if (!assessment) fail(404, "评估记录不存在");
  return assessment;
}

async function hasPublishedAssessment(connection: typeof db | Transaction, assessmentId: string) {
  const [published] = await connection.select({ id: plans.id }).from(plans)
    .where(and(eq(plans.assessment_id, assessmentId), eq(plans.status, "published"))).limit(1);
  return Boolean(published);
}

async function requireReviewConsentForPlan(connection: typeof db | Transaction, assessment: typeof assessments.$inferSelect) {
  if (assessment.kind === "review" && !hasConfirmedReviewConsent(assessment.input_data)
    && !await hasPublishedAssessment(connection, assessment.id)) {
    fail(409, "请返回复测录入，重新确认本次照片分析授权并完成分析");
  }
}

async function ensureAssessmentCanChange(tx: Transaction, assessment: typeof assessments.$inferSelect) {
  if (await hasPublishedAssessment(tx, assessment.id)) fail(409, "该评估已归档，请创建下一阶段复测");
  if (assessment.latest_task_id) {
    const [task] = await tx.select({
      id: assessmentTasks.id,
      status: assessmentTasks.status,
      updated_at: assessmentTasks.updated_at,
    }).from(assessmentTasks).where(eq(assessmentTasks.id, assessment.latest_task_id));
    if (task?.status === "running" && Date.now() - task.updated_at.getTime() > STALE_TASK_MS) {
      await tx.update(assessmentTasks).set({
        status: "failed",
        error_message: "上次任务执行超时或服务中断，请重新发起。",
        updated_at: new Date(),
      }).where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
      return;
    }
    if (task?.status === "queued" || task?.status === "running") fail(409, "正在分析，请完成后再修改资料");
  }
}

export async function updateAssessment(actor: StaffUser, id: string, data: AssessmentInput, reviewConsentPhotoIds?: string[]) {
  const known = await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const record = await lockAssessment(tx, id);
    const updatedInput: StoredAssessmentInput = { ...record.input_data, ...data };
    if (record.kind === "review" && data.consent) {
      if (reviewConsentPhotoIds) {
        const currentPhotos = await assessmentPhotos(tx, id);
        const { missing_views: missingViews } = assessmentIntakeProgress("review", updatedInput, currentPhotos);
        if (missingViews.length) fail(422, "请先上传完整三视角照片，再确认本次复测授权");
        if (!currentPhotos.every(({ id: photoId }) => reviewConsentPhotoIds.includes(photoId))) {
          fail(409, "本次复测照片已变化，请刷新后重新确认授权");
        }
      }
      if (!hasConfirmedReviewConsent(record.input_data)) {
        if (!reviewConsentPhotoIds) fail(422, reviewConsentRequiredMessage);
        updatedInput.review_consent_confirmed_at = new Date().toISOString();
      }
    } else {
      delete updatedInput.review_consent_confirmed_at;
    }
    if (isDeepStrictEqual({ ...blankAssessment, ...record.input_data }, { ...blankAssessment, ...updatedInput })) {
      return { ...record, input_data: assessmentInputView(record) };
    }
    await ensureAssessmentCanChange(tx, record);
    const [saved] = await tx.update(assessments).set({ input_data: updatedInput, analysis_result: null, latest_task_id: null })
      .where(eq(assessments.id, id)).returning();
    return { ...saved, input_data: assessmentInputView(saved) };
  });
}

export async function addPhoto(actor: StaffUser, id: string, view: PhotoView, side: "left" | "right" | null, file: File) {
  const initial = await getAssessment(actor, id);
  await db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, initial.student_id);
    const record = await lockAssessment(tx, id);
    await ensureAssessmentCanChange(tx, record);
  });
  const { photo: stored, version_id: versionId, discard } = await storePhoto(file);
  let commitMayHaveStarted = false;
  try {
    return await db.transaction(async (tx) => {
      await lockTrainingStudent(tx, actor, initial.student_id);
      const record = await lockAssessment(tx, initial.id);
      await ensureAssessmentCanChange(tx, record);
      const [photo] = await tx.insert(photos).values({ assessment_id: id, view, side, ...stored }).returning();
      const input = { ...record.input_data };
      if (record.kind === "review") {
        input.consent = false;
        delete input.review_consent_confirmed_at;
      }
      if (record.kind === "review" || record.latest_task_id || record.analysis_result) {
        await tx.update(assessments).set({ input_data: input, analysis_result: null, latest_task_id: null })
          .where(eq(assessments.id, id));
      }
      const summary = photoSummary(photo);
      // A failed commit acknowledgement can still leave a photo row referencing this object.
      commitMayHaveStarted = true;
      return summary;
    });
  } catch (error) {
    const storageLocator = {
      assessment_id: id,
      storage_location_id: stored.storage_location_id,
      object_key: stored.object_key,
      version_id: versionId,
    };
    if (commitMayHaveStarted) {
      console.warn("Photo upload commit outcome unknown", storageLocator);
    } else {
      try {
        await discard();
      } catch (cleanupError) {
        console.warn("Photo upload cleanup failed", {
          ...storageLocator,
          kind: cleanupError instanceof StorageError ? cleanupError.kind : "unknown",
        });
      }
    }
    throw error;
  }
}

async function assessmentPhotos(tx: Transaction, id: string) {
  const rows = await tx.select().from(photos).where(eq(photos.assessment_id, id))
    .orderBy(desc(photos.created_at), desc(photos.id));
  return latestPhotos(rows).map(({ id, view, side, storage_location_id: storageId, object_key: key, content_type: contentType }) => ({
    id, view, side, storage_location_id: storageId, object_key: key, content_type: contentType,
  }));
}

export async function generateAssessment(actor: StaffUser, id: string, requestId: string) {
  const known = await getAssessment(actor, id);
  await getEvaluationQueue();
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const record = await lockAssessment(tx, id);
    if (record.kind === "review" && !hasConfirmedReviewConsent(record.input_data)) {
      fail(422, reviewConsentRequiredMessage);
    }
    const [existing] = await tx.select().from(assessmentTasks).where(and(
      eq(assessmentTasks.assessment_id, id), eq(assessmentTasks.request_id, requestId),
    ));
    if (existing) return taskSummary(existing);
    if (record.latest_task_id) {
      const [current] = await tx.select().from(assessmentTasks).where(eq(assessmentTasks.id, record.latest_task_id));
      if (current?.status === "running" && Date.now() - current.updated_at.getTime() > STALE_TASK_MS) {
        await tx.update(assessmentTasks).set({
          status: "failed",
          error_message: "上次任务执行超时或服务中断，请重新发起。",
          updated_at: new Date(),
        }).where(and(eq(assessmentTasks.id, current.id), eq(assessmentTasks.status, "running")));
      } else if (current?.status === "queued" || current?.status === "running") {
        return taskSummary(current);
      }
    }
    await ensureAssessmentCanChange(tx, record);
    const input = record.input_data;
    const currentPhotos = await assessmentPhotos(tx, id);
    const progress = assessmentIntakeProgress(record.kind, input, currentPhotos);
    if (!progress.ready) {
      if (progress.missing_measurements.length) {
        fail(422, `请先填写${progress.missing_measurements.map((name) => intakeMeasurementLabels[name]).join("、")}`);
      }
      if (progress.needs_goal) fail(422, "请先填写至少一个训练目标");
      if (progress.needs_consent) fail(422, "请先确认学生已同意照片用于 AI 分析");
      fail(422, `请先上传${progress.missing_views.map((view) => photoLabels[view]).join("、")}照片，侧面请注明所拍侧别`);
    }
    const snapshot: EvaluationSnapshot = {
      kind: "evaluation",
      input,
      photo_groups: [{ label: "current", photos: currentPhotos }],
      source_plan: null,
    };
    if (record.kind === "review") {
      // 分析时对照本阶段当前生效的版本：发起复测后若发布了同阶段修订，改用最新修订并更新引用
      const [source] = await tx.select().from(plans).where(and(
        eq(plans.student_id, record.student_id), eq(plans.stage, record.stage), eq(plans.status, "published"),
      )).orderBy(desc(plans.published_at), desc(plans.created_at), desc(plans.id)).limit(1);
      if (!source) fail(409, "未找到该阶段已发布的训练计划");
      snapshot.source_plan = source.content;
      if (record.source_plan_id !== source.id) {
        await tx.update(assessments).set({ source_plan_id: source.id }).where(eq(assessments.id, id));
      }
      const history = await tx.select().from(assessments)
        .where(eq(assessments.student_id, record.student_id)).orderBy(desc(assessments.created_at));
      const previous = previousCompletedAssessment(record, history);
      if (previous) snapshot.photo_groups.unshift({
        label: previous.kind === "initial" ? "baseline" : "previous",
        photos: await assessmentPhotos(tx, previous.id),
      });
      if (previous?.analysis_result?.posture_metrics?.length) snapshot.previous_metrics = previous.analysis_result.posture_metrics;
    }
    const [task] = await tx.insert(assessmentTasks).values({ assessment_id: id, request_id: requestId, input_snapshot: snapshot }).returning();
    await tx.update(assessments).set({ latest_task_id: task.id, analysis_result: null }).where(eq(assessments.id, id));
    await enqueueEvaluation(tx, task.id);
    return taskSummary(task);
  });
}

async function getPlan(actor: StaffUser, id: string) {
  const [plan] = await db.select().from(plans).where(eq(plans.id, id));
  if (!plan) fail(404, "计划不存在");
  const student = await getStudent(actor, plan.student_id, true);
  if (student.archived_at) fail(409, "请先恢复训练再操作评估或方案");
  return plan;
}

type EditablePlanContent = Pick<PlanContent, "goals" | "rationale" | "training_directions" | "expected_at" | "nutrition" | "recovery">;

export async function updatePlan(actor: StaffUser, id: string, revision: number, content: EditablePlanContent) {
  const known = await getPlan(actor, id);
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const assessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.status !== "draft") fail(409, "已发布的版本需要另建修订草案");
    if (plan.revision !== revision) fail(409, "草案已变化，请刷新后重试");
    if (!assessment.analysis_result) fail(409, "评估资料已变化，请重新生成后再编辑草案");
    if (assessment.latest_task_id) {
      const [task] = await tx.select({ status: assessmentTasks.status, updated_at: assessmentTasks.updated_at })
        .from(assessmentTasks).where(eq(assessmentTasks.id, assessment.latest_task_id));
      const expired = task?.status === "running" && Date.now() - task.updated_at.getTime() > STALE_TASK_MS;
      if (!expired && (task?.status === "queued" || task?.status === "running")) {
        fail(409, "正在重新评估，请等待完成后再编辑草案");
      }
    }
    const { goals, rationale, training_directions: directions, expected_at: expectedAt, nutrition, recovery } = content;
    const planningInputsChanged = !isDeepStrictEqual(plan.content.goals, goals)
      || (plan.content.rationale ?? "") !== (rationale ?? "")
      || !isDeepStrictEqual(plan.content.training_directions, directions);
    const nextContent: PlanContent = {
      ...plan.content,
      goals,
      rationale,
      training_directions: directions,
      expected_at: expectedAt,
      nutrition: nutritionForPlanEdit(nutrition, assessment.input_data),
      recovery,
    };
    if (planningInputsChanged) {
      delete nextContent.cycle;
      delete nextContent.retests;
      delete nextContent.focus;
      await tx.delete(trainingProgress).where(eq(trainingProgress.plan_id, id));
    }
    const [saved] = await tx.update(plans).set({ content: nextContent, revision: revision + 1 }).where(and(
      eq(plans.id, id), eq(plans.status, "draft"), eq(plans.revision, revision),
    )).returning();
    if (!saved) fail(409, "草案已变化，请刷新后重试");
    return saved;
  });
}

export async function generatePlanCycle(
  actor: StaffUser,
  id: string,
  revision: number,
  totalSessions: number,
  weeklyLessons?: number,
) {
  const known = await getPlan(actor, id);
  if (known.status !== "draft") fail(409, "已发布的版本请先点击「修订方案」生成修订草案");
  if (known.revision !== revision) fail(409, "草案已变化，请刷新后重试");

  const [assessment] = await db.select().from(assessments).where(eq(assessments.id, known.assessment_id));
  if (!assessment?.analysis_result) fail(409, "评估资料已变化，请重新生成后再规划周期");
  await requireReviewConsentForPlan(db, assessment);
  if (assessment.latest_task_id) {
    const [task] = await db.select({ status: assessmentTasks.status, updated_at: assessmentTasks.updated_at })
      .from(assessmentTasks).where(eq(assessmentTasks.id, assessment.latest_task_id));
    const expired = task?.status === "running" && Date.now() - task.updated_at.getTime() > STALE_TASK_MS;
    if (!expired && (task?.status === "queued" || task?.status === "running")) {
      fail(409, "正在重新评估，请等待完成后再规划周期");
    }
  }

  const effectiveWeekly = weeklyLessons
    ?? known.content.cycle_recommendation?.weekly_lessons
    ?? known.content.cycle?.weekly_lessons
    ?? 2;
  const configuration = await getRuntimeSettings();
  const startedAt = Date.now();
  const generated = await generateCyclePlan(configuration.openai, {
    assessment_summary: assessment.analysis_result.summary,
    observations: assessment.analysis_result.observations.map(({ title, text, severity }) => ({ title, text, severity })),
    plan: {
      goals: known.content.goals,
      rationale: known.content.rationale,
      training_directions: known.content.training_directions,
      focus: known.content.focus,
      cycle_recommendation: known.content.cycle_recommendation,
    },
    restrictions: assessment.input_data.restrictions,
    precautions: assessment.input_data.precautions,
    professional_advice: assessment.input_data.professional_advice,
    total_sessions: totalSessions,
    weekly_lessons: effectiveWeekly,
  });

  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const lockedAssessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.status !== "draft") fail(409, "已发布的版本请先点击「修订方案」生成修订草案");
    if (plan.revision !== revision || !lockedAssessment.analysis_result) fail(409, "草案已变化，请刷新后重试");
    await requireReviewConsentForPlan(tx, lockedAssessment);

    const nextContent: PlanContent = {
      ...plan.content,
      cycle: generated.cycle,
      retests: generated.retests,
      ...(generated.focus ? { focus: generated.focus } : {}),
    };
    const [saved] = await tx.update(plans).set({ content: nextContent, revision: revision + 1 }).where(and(
      eq(plans.id, id), eq(plans.status, "draft"), eq(plans.revision, revision),
    )).returning();
    if (!saved) fail(409, "草案已变化，请刷新后重试");

    await tx.insert(trainingProgress).values({ plan_id: id, total_sessions: totalSessions, completed_sessions: 0 }).onConflictDoUpdate({
      target: trainingProgress.plan_id,
      set: { total_sessions: totalSessions, completed_sessions: 0, updated_at: new Date() },
    });

    console.info("Generated plan cycle", {
      plan_id: saved.id,
      assessment_id: saved.assessment_id,
      total_sessions: totalSessions,
      weekly_lessons: effectiveWeekly,
      model_id: isEvaluationMock() ? "synthetic-local" : configuration.openai.model_id,
      elapsed_ms: Date.now() - startedAt,
      openai_request_id: generated.request_id ?? null,
    });

    return { plan: saved, progress: { total_sessions: totalSessions, completed_sessions: 0 } };
  });
}

export async function publishPlan(
  actor: StaffUser,
  id: string,
  revision: number,
  totalSessions?: number,
) {
  const known = await getPlan(actor, id);
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const assessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.revision !== revision) fail(409, "草案已变化，请刷新后重试");
    const [savedProgress] = await tx.select({ total_sessions: trainingProgress.total_sessions })
      .from(trainingProgress).where(eq(trainingProgress.plan_id, id));
    if (totalSessions !== undefined && totalSessions !== savedProgress?.total_sessions) {
      fail(409, "课程总节数已变化，请按已保存的规划确认发布");
    }
    if (plan.status === "published") return plan;
    if (!assessment.analysis_result) fail(409, "评估资料已变化，请重新生成草案后发布");
    await requireReviewConsentForPlan(tx, assessment);
    const plannedTotal = completeCycleTotal(plan.content.cycle, plan.content.retests);
    if (plannedTotal === null || plannedTotal !== savedProgress?.total_sessions) {
      fail(409, "请先生成并保存详细周期，再确认发布");
    }
    const latest = await latestPublishedPlan(tx, plan.student_id);
    if (latest && latest.stage > plan.stage) fail(409, "此阶段已结束，请选择当前阶段");
    const [priorProgress] = latest?.stage === plan.stage
      ? await tx.select({ completed_sessions: trainingProgress.completed_sessions })
        .from(trainingProgress).where(eq(trainingProgress.plan_id, latest.id))
      : [];
    await tx.update(trainingProgress).set({
      completed_sessions: Math.min(priorProgress?.completed_sessions ?? 0, plannedTotal),
      updated_at: new Date(),
    }).where(eq(trainingProgress.plan_id, id));
    const [published] = await tx.update(plans).set({
      status: "published",
      published_at: new Date(),
      content: { ...plan.content, nutrition: nutritionForAssessment(plan.content.nutrition, assessment.input_data) },
    }).where(eq(plans.id, id)).returning();
    return published;
  });
}

export async function revisePlan(actor: StaffUser, id: string) {
  const known = await getPlan(actor, id);
  if (known.status !== "published") return known;
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const latest = await latestPublishedPlan(tx, known.student_id);
    if (latest?.id !== id) fail(409, "请从当前生效计划创建修订");
    const [existing] = await tx.select().from(plans).where(and(
      eq(plans.assessment_id, known.assessment_id), eq(plans.status, "draft"),
    ));
    if (existing) return existing;
    const [priorProgress] = await tx.select({ total_sessions: trainingProgress.total_sessions })
      .from(trainingProgress).where(eq(trainingProgress.plan_id, known.id));
    const plannedTotal = completeCycleTotal(known.content.cycle, known.content.retests);
    const hasSavedCycle = plannedTotal !== null && plannedTotal === priorProgress?.total_sessions;
    const content = hasSavedCycle ? known.content : {
      ...known.content, cycle_recommendation: known.content.cycle_recommendation ?? known.content.cycle, cycle: undefined, retests: undefined,
    };
    const [draft] = await tx.insert(plans).values({
      student_id: known.student_id, assessment_id: known.assessment_id, stage: known.stage, content,
    }).returning();
    if (hasSavedCycle) {
      await tx.insert(trainingProgress).values({
        plan_id: draft.id,
        total_sessions: plannedTotal,
        completed_sessions: 0,
      });
    }
    return draft;
  });
}
