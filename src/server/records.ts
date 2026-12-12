import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, gt, inArray, isNull, notInArray } from "drizzle-orm";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  blankAssessment, photoLabels, photoViews, planSchema,
  type AssessmentInput, type AssessmentTask, type PhotoView, type PlanContent, type StaffUser,
} from "@/lib/contracts";
import { completeCycleTotal } from "@/lib/training-cycle";
import { hasConfirmedReviewConsent, reviewConsentRequiredMessage, type StoredAssessmentInput } from "./assessment-consent";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { finishedSnapshot, enqueueEvaluation, getEvaluationQueue, STALE_TASK_MS } from "./queue";
import { generateCyclePlan, isEvaluationMock } from "./model";
import { nutritionForAssessment, nutritionForPlanEdit } from "./plan-nutrition";
import { getRuntimeSettings } from "./settings";
import {
  assessments, assessmentTasks, comments, photos, plans, shares, students, trainingProgress, type EvaluationSnapshot,
} from "./schema";
import { deletePhotoObjects, StorageError, storePhoto } from "./storage";
import { planningContext, storedPlan } from "./stored-plan";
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

type AssessmentReference = Pick<typeof assessments.$inferSelect, "id" | "kind" | "stage" | "analysis_result" | "published_at">;

export function previousCompletedAssessment(assessment: Pick<AssessmentReference, "kind" | "stage">, newestFirst: AssessmentReference[]) {
  if (assessment.kind === "initial") return undefined;
  return newestFirst.find((entry) => entry.analysis_result && entry.published_at && (
    assessment.stage === 1 ? entry.kind === "initial" : entry.kind === "review" && entry.stage === assessment.stage - 1
  ));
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
    db.select().from(assessments).where(eq(assessments.student_id, id))
      .orderBy(desc(assessments.stage), desc(assessments.kind), desc(assessments.created_at)),
    db.select({ plan: plans, total: trainingProgress.total_sessions }).from(plans)
      .leftJoin(trainingProgress, eq(trainingProgress.plan_id, plans.id))
      .where(eq(plans.student_id, id)).orderBy(desc(plans.stage), desc(plans.created_at)),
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
  const inputs = new Map(assessmentRows.map((entry) => [entry.id, entry.input_data]));
  return {
    student,
    assessments: assessmentRows.map(({ latest_task_id: latestTaskId, published_at: publishedAt, ...assessment }) => {
      const task = taskRows.find((row) => row.id === latestTaskId);
      return {
        ...assessment,
        published: !!publishedAt,
        input_data: assessmentInputView(assessment, !!publishedAt),
        comparison_id: previousCompletedAssessment(assessment, assessmentRows)?.id ?? null,
        photos: latestPhotos(photoRows.filter((photo) => photo.assessment_id === assessment.id)).map(photoSummary),
        task: task ? taskSummary(task) : null,
      };
    }),
    plans: planRows.flatMap(({ plan, total }) => {
      const input = inputs.get(plan.assessment_id);
      return input ? [{ ...plan, ...storedPlan(plan, input, total) }] : [];
    }),
    share: shareRows[0] ? shareSummary(shareRows[0]) : null,
    comments: commentRows,
  };
}

export async function latestPublishedPlan(tx: Transaction, studentId: string) {
  const [latest] = await tx.select().from(plans)
    .where(and(eq(plans.student_id, studentId), eq(plans.status, "published")))
    .limit(1);
  return latest;
}

async function lockTrainingStudent(tx: Transaction, actor: StaffUser, studentId: string) {
  const student = await lockOwnedStudent(tx, actor, studentId);
  if (student.archived_at) fail(409, "请先恢复训练再操作评估或方案");
}

async function restartInitial(tx: Transaction, studentId: string, fromId: string) {
  const active = await latestPublishedPlan(tx, studentId);
  if (active?.stage !== 1 || active.assessment_id !== fromId) fail(409, "请从当前生效的初评报告重新初评");
  const prior = await lockAssessment(tx, fromId);
  if (prior.student_id !== studentId || prior.kind !== "initial" || !prior.published_at || !prior.analysis_result) {
    fail(409, "本次评估不能用作初评来源");
  }
  const [pending] = await tx.select().from(assessments).where(and(
    eq(assessments.student_id, studentId), eq(assessments.kind, "initial"), isNull(assessments.published_at),
  ));
  if (pending) return pending;
  await ensureDraftSlot(tx, studentId);
  const [record] = await tx.insert(assessments).values({
    student_id: studentId, kind: "initial", stage: 1, input_data: { ...assessmentInputView(prior), consent: false },
  }).returning();
  // Give each copy its own access boundary. The underlying RustFS objects are immutable.
  const originals = latestPhotos(await tx.select().from(photos).where(eq(photos.assessment_id, prior.id))
    .orderBy(desc(photos.created_at), desc(photos.id)));
  if (originals.length) await tx.insert(photos).values(originals.map((photo) => ({
    ...photo, id: undefined, assessment_id: record.id,
  })));
  return record;
}

export async function newAssessment(actor: StaffUser, studentId: string, kind: "initial" | "review", restartFromId?: string) {
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, studentId);
    if (kind === "initial") {
      if (restartFromId) return restartInitial(tx, studentId, restartFromId);
      const [existing] = await tx.select().from(assessments)
        .where(and(eq(assessments.student_id, studentId), eq(assessments.kind, "initial")))
        .orderBy(desc(assessments.created_at)).limit(1);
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
    await ensureDraftSlot(tx, studentId);
    const [prior] = await tx.select().from(assessments).where(eq(assessments.id, source.assessment_id));
    const [record] = await tx.insert(assessments).values({
      student_id: studentId, kind, stage: source.stage, source_plan_id: source.id,
      input_data: {
        ...(prior ? assessmentInputView(prior) : blankAssessment),
        // 上次复测重新测量过体重、腰围时，以最新实测作为档案背景；本次实测需重新录入，不沿用
        weight_kg: prior?.input_data.review_weight_kg ?? prior?.input_data.weight_kg ?? null,
        waist_cm: prior?.input_data.review_waist_cm ?? prior?.input_data.waist_cm ?? null,
        review_weight_kg: null, review_waist_cm: null,
        goals: planningContext(source.content, prior?.input_data ?? blankAssessment).goals,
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

function requireReviewConsentForPlan(assessment: typeof assessments.$inferSelect) {
  if (assessment.kind === "review" && !assessment.published_at && !hasConfirmedReviewConsent(assessment.input_data)) {
    fail(409, "请返回复测录入，重新确认本次照片分析授权并完成分析");
  }
}

// A queued evaluation reserves the student's single draft until the worker commits.
// Read the task before the draft so a finishing worker cannot fall between the checks.
async function ensureDraftSlot(connection: typeof db | Transaction, studentId: string, assessmentId?: string) {
  const [pending] = await connection.select({ id: assessmentTasks.id }).from(assessmentTasks)
    .innerJoin(assessments, eq(assessments.latest_task_id, assessmentTasks.id))
    .where(and(eq(assessments.student_id, studentId), inArray(assessmentTasks.status, ["queued", "running"]))).limit(1);
  if (pending) fail(409, "正在评估，请等待评估完成后再操作");
  const [draft] = await connection.select({ assessment_id: plans.assessment_id }).from(plans)
    .where(and(eq(plans.student_id, studentId), eq(plans.status, "draft"))).limit(1);
  if (draft && draft.assessment_id !== assessmentId) fail(409, "已有待确认的方案草案，请先处理草案");
}

async function discardAssessmentDraft(tx: Transaction, assessmentId: string) {
  const [draft] = await tx.select({ id: plans.id }).from(plans)
    .where(and(eq(plans.assessment_id, assessmentId), eq(plans.status, "draft")));
  if (!draft) return;
  await tx.delete(trainingProgress).where(eq(trainingProgress.plan_id, draft.id));
  await tx.delete(plans).where(eq(plans.id, draft.id));
}

async function ensureAssessmentCanChange(tx: Transaction, assessment: typeof assessments.$inferSelect) {
  if (assessment.published_at) fail(409, "该评估已归档，请创建下一阶段复测");
  if (assessment.kind === "initial") {
    const [later] = await tx.select({ id: plans.id }).from(plans).where(and(
      eq(plans.student_id, assessment.student_id), eq(plans.status, "published"), gt(plans.stage, assessment.stage),
    ));
    if (later) fail(409, "已进入下一阶段，不能再修改初评");
  }
  if (assessment.latest_task_id) {
    const [task] = await tx.select({
      id: assessmentTasks.id,
      status: assessmentTasks.status,
      updated_at: assessmentTasks.updated_at,
    }).from(assessmentTasks).where(eq(assessmentTasks.id, assessment.latest_task_id));
    if (task?.status === "running" && Date.now() - task.updated_at.getTime() > STALE_TASK_MS) {
      await tx.update(assessmentTasks).set({
        status: "failed",
        input_snapshot: finishedSnapshot,
        error_message: "上次任务执行超时或服务中断，请重新发起。",
        updated_at: new Date(),
      }).where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
      return;
    }
    if (task?.status === "queued" || task?.status === "running") fail(409, "正在分析，请完成后再修改资料");
  }
}

export async function updateAssessment(actor: StaffUser, id: string, data: AssessmentInput, reviewConsentPhotoIds?: string[], comparisonId?: string) {
  const known = await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const record = await lockAssessment(tx, id);
    if (record.kind === "review" && comparisonId && (await latestPublishedPlan(tx, record.student_id))?.assessment_id !== comparisonId) {
      fail(409, "上次评估已变化，请刷新后重新核对复测资料");
    }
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
    await discardAssessmentDraft(tx, id);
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
      await discardAssessmentDraft(tx, id);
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
          input_snapshot: finishedSnapshot,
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
    await ensureDraftSlot(tx, record.student_id, id);
    await discardAssessmentDraft(tx, id);
    let sourcePlanId = record.source_plan_id;
    const snapshot: EvaluationSnapshot = {
      kind: "evaluation",
      input,
      photo_groups: [{ label: "current", photos: currentPhotos }],
      source_plan: null,
    };
    if (record.kind === "review") {
      // 录入期间可能已更换生效方案，以本次分析提交时的来源为准。
      const [source] = await tx.select({
        plan: plans, input: assessments.input_data, total: trainingProgress.total_sessions,
      }).from(plans).innerJoin(assessments, eq(plans.assessment_id, assessments.id))
        .leftJoin(trainingProgress, eq(trainingProgress.plan_id, plans.id)).where(and(
          eq(plans.student_id, record.student_id), eq(plans.stage, record.stage), eq(plans.status, "published"),
        ));
      if (!source) fail(409, "未找到该阶段已发布的训练计划");
      sourcePlanId = source.plan.id;
      snapshot.source_plan = storedPlan(source.plan, source.input, source.total).content;
      snapshot.input = { ...input, goals: snapshot.source_plan.goals };
      const history = await tx.select().from(assessments)
        .where(eq(assessments.student_id, record.student_id)).orderBy(desc(assessments.created_at));
      const previous = previousCompletedAssessment(record, history);
      if (previous) snapshot.photo_groups.unshift({
        label: previous.kind === "initial" ? "baseline" : "previous",
        photos: await assessmentPhotos(tx, previous.id),
      });
      if (previous?.analysis_result) {
        snapshot.previous_observations = previous.analysis_result.observations;
        snapshot.previous_metrics = previous.analysis_result.posture_metrics;
        snapshot.previous_region_checks = previous.analysis_result.region_checks;
        snapshot.previous_muscle_patterns = previous.analysis_result.muscle_patterns;
        snapshot.previous_screening_tests = previous.analysis_result.screening_tests;
      }
    }
    const [task] = await tx.insert(assessmentTasks).values({ assessment_id: id, request_id: requestId, input_snapshot: snapshot }).returning();
    await tx.update(assessments).set({
      latest_task_id: task.id,
      analysis_result: null,
      input_data: snapshot.input,
      source_plan_id: sourcePlanId,
    }).where(eq(assessments.id, id));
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
    if (!plan || plan.status !== "draft") fail(409, "已发布方案请先重新生成方案，再编辑草案");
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
  if (known.status === "published") await ensureDraftSlot(db, known.student_id);
  if (known.revision !== revision) fail(409, "草案已变化，请刷新后重试");

  const [assessment] = await db.select().from(assessments).where(eq(assessments.id, known.assessment_id));
  if (!assessment?.analysis_result) fail(409, "评估资料已变化，请重新生成后再规划周期");
  requireReviewConsentForPlan(assessment);
  if (assessment.latest_task_id) {
    const [task] = await db.select({ status: assessmentTasks.status, updated_at: assessmentTasks.updated_at })
      .from(assessmentTasks).where(eq(assessmentTasks.id, assessment.latest_task_id));
    const expired = task?.status === "running" && Date.now() - task.updated_at.getTime() > STALE_TASK_MS;
    if (!expired && (task?.status === "queued" || task?.status === "running")) {
      fail(409, "正在重新评估，请等待完成后再规划周期");
    }
  }

  const context = planningContext(known.content, assessment.input_data);
  const effectiveWeekly = weeklyLessons ?? context.cycle_recommendation?.weekly_lessons ?? 2;
  const configuration = await getRuntimeSettings();
  const startedAt = Date.now();
  const generated = await generateCyclePlan(configuration.openai, {
    assessment_summary: assessment.analysis_result.summary,
    observations: assessment.analysis_result.observations.filter(({ comparable }) => comparable !== false),
    region_findings: (assessment.analysis_result.region_checks ?? []).filter(({ status }) => status === "mild" || status === "marked"),
    muscle_patterns: assessment.analysis_result.muscle_patterns ?? [],
    screening_tests: assessment.analysis_result.screening_tests ?? [],
    goal_advice: assessment.analysis_result.goal_advice ?? [],
    experience: assessment.input_data.experience,
    feedback: assessment.input_data.feedback,
    history: assessment.input_data.history,
    plan: {
      goals: context.goals,
      rationale: context.rationale,
      training_directions: context.training_directions,
      focus: context.focus,
      cycle_recommendation: context.cycle_recommendation,
    },
    restrictions: assessment.input_data.restrictions,
    discomfort: assessment.input_data.discomfort,
    precautions: assessment.input_data.precautions,
    professional_advice: assessment.input_data.professional_advice,
    total_sessions: totalSessions,
    weekly_lessons: effectiveWeekly,
  });

  return db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const lockedAssessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.status !== known.status || plan.revision !== revision || !lockedAssessment.analysis_result
      || lockedAssessment.latest_task_id !== assessment.latest_task_id) fail(409, "评估或方案已变化，请刷新后重试");
    requireReviewConsentForPlan(lockedAssessment);
    if (plan.status === "published") await ensureDraftSlot(tx, known.student_id);

    const nextContent = planSchema.safeParse({
      ...context,
      // If no usable directions survived, use only the newly generated phase guidance.
      training_directions: context.training_directions.length ? context.training_directions
        : generated.cycle.phases.map(({ title, guidance, target }) => ({ title, guidance, target })),
      cycle: generated.cycle,
      retests: generated.retests,
      focus: generated.focus || context.focus,
    });
    if (!nextContent.success) fail(409, "训练资料不完整，请核对训练目标和建议后再生成");
    const [saved] = plan.status === "published"
      ? await tx.insert(plans).values({
          student_id: plan.student_id, assessment_id: plan.assessment_id, stage: plan.stage,
          status: "draft", content: nextContent.data,
        }).returning()
      : await tx.update(plans).set({ content: nextContent.data, revision: revision + 1 }).where(eq(plans.id, id)).returning();
    await tx.insert(trainingProgress).values({ plan_id: saved.id, total_sessions: totalSessions, completed_sessions: 0 }).onConflictDoUpdate({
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

// A review may have been opened before the teacher decided to redo the initial assessment.
// Keep the teacher's new measurements, feedback and photos, and refresh the inherited data.
async function updateReviewBaseline(
  tx: Transaction, priorId: string, baseline: typeof assessments.$inferSelect, plan: typeof plans.$inferSelect,
) {
  const [review] = await tx.select().from(assessments).where(and(
    eq(assessments.student_id, baseline.student_id), eq(assessments.kind, "review"),
    eq(assessments.stage, plan.stage), isNull(assessments.published_at),
  ));
  if (!review) return;
  const [prior] = await tx.select({ input_data: assessments.input_data }).from(assessments).where(eq(assessments.id, priorId));
  const input = review.input_data;
  const data = assessmentInputView(baseline);
  await tx.update(assessments).set({
    source_plan_id: plan.id,
    input_data: {
      ...data, goals: plan.content.goals, consent: false,
      discomfort: input.discomfort === prior.input_data.discomfort ? data.discomfort : input.discomfort,
      review_weight_kg: input.review_weight_kg, review_waist_cm: input.review_waist_cm,
      feedback: input.feedback, expected_at: input.expected_at,
    },
  }).where(eq(assessments.id, review.id));
}

export async function publishPlan(
  actor: StaffUser,
  id: string,
  revision: number,
  totalSessions?: number,
) {
  const known = await getPlan(actor, id);
  let orphanedPhotos: { storage_location_id: string; object_key: string }[] = [];
  let replacedInitialId: string | null = null;
  const result = await db.transaction(async (tx) => {
    await lockTrainingStudent(tx, actor, known.student_id);
    const assessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    const retry = plan?.status === "published" && plan.revision === revision + 1;
    if (!plan || (!retry && plan.revision !== revision)) fail(409, "草案已变化，请刷新后重试");
    const [savedProgress] = await tx.select({ total_sessions: trainingProgress.total_sessions })
      .from(trainingProgress).where(eq(trainingProgress.plan_id, id));
    if (totalSessions !== undefined && totalSessions !== savedProgress?.total_sessions) {
      fail(409, "课程总节数已变化，请按已保存的规划确认发布");
    }
    if (plan.status === "published") return plan;
    if (!assessment.analysis_result) fail(409, "评估资料已变化，请重新生成草案后发布");
    requireReviewConsentForPlan(assessment);
    const content = planSchema.safeParse(plan.content).data;
    const plannedTotal = completeCycleTotal(content?.cycle, content?.retests);
    if (!content || plannedTotal === null || plannedTotal !== savedProgress?.total_sessions) {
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
    if (latest) {
      const replacesInitial = assessment.kind === "initial" && latest.assessment_id !== assessment.id;
      if (replacesInitial) await updateReviewBaseline(tx, latest.assessment_id, assessment, plan);
      // 重新初评发布后，旧初评整体删除，留言改挂到新初评
      const commentTarget = replacesInitial ? assessment.id : latest.assessment_id;
      await tx.update(comments).set({ target_type: "assessment", target_id: commentTarget }).where(and(
        eq(comments.student_id, latest.student_id), eq(comments.target_type, "plan"), eq(comments.target_id, latest.id),
      ));
      await tx.delete(trainingProgress).where(eq(trainingProgress.plan_id, latest.id));
      await tx.delete(plans).where(eq(plans.id, latest.id));
      if (replacesInitial) {
        orphanedPhotos = await deleteReplacedInitial(tx, latest.assessment_id, assessment.id);
        replacedInitialId = latest.assessment_id;
      }
    }
    const publishedAt = new Date();
    if (!assessment.published_at) {
      await tx.update(assessments).set({ published_at: publishedAt }).where(eq(assessments.id, assessment.id));
    }
    const [published] = await tx.update(plans).set({
      status: "published",
      published_at: publishedAt,
      revision: revision + 1,
      content: { ...content, nutrition: nutritionForAssessment(content.nutrition, assessment.input_data) },
    }).where(eq(plans.id, id)).returning();
    return published;
  });
  if (replacedInitialId) {
    const cleanup = await deletePhotoObjects(orphanedPhotos);
    console.info("Deleted replaced initial assessment", {
      student_id: result.student_id, assessment_id: replacedInitialId, replacement_id: result.assessment_id, photo_objects: cleanup,
    });
  }
  return result;
}

/** 删除被重新初评替换的旧初评及其任务、照片记录，返回已无引用、可删除的照片对象 */
async function deleteReplacedInitial(tx: Transaction, priorId: string, replacementId: string) {
  const prior = await lockAssessment(tx, priorId);
  if (prior.kind !== "initial") return [];
  await tx.update(comments).set({ target_id: replacementId }).where(and(
    eq(comments.student_id, prior.student_id), eq(comments.target_type, "assessment"), eq(comments.target_id, prior.id),
  ));
  const removed = await tx.delete(photos).where(eq(photos.assessment_id, prior.id))
    .returning({ storage_location_id: photos.storage_location_id, object_key: photos.object_key });
  await tx.delete(assessmentTasks).where(eq(assessmentTasks.assessment_id, prior.id));
  await tx.delete(assessments).where(eq(assessments.id, prior.id));
  const keys = [...new Set(removed.map((photo) => photo.object_key))];
  if (!keys.length) return [];
  // 新初评复制的原照片若已被老师换掉，副本记录不再展示，一并删除
  const copies = latestPhotos(await tx.select().from(photos).where(eq(photos.assessment_id, replacementId))
    .orderBy(desc(photos.created_at), desc(photos.id)));
  const shown = copies.map((photo) => photo.id);
  await tx.delete(photos).where(and(eq(photos.assessment_id, replacementId), inArray(photos.object_key, keys),
    ...(shown.length ? [notInArray(photos.id, shown)] : [])));
  // 沿用的原照片仍被新初评引用，对应对象保留
  const kept = new Set((await tx.select({ object_key: photos.object_key }).from(photos)
    .where(inArray(photos.object_key, keys))).map((photo) => photo.object_key));
  return removed.filter((photo, index) => !kept.has(photo.object_key)
    && removed.findIndex((other) => other.object_key === photo.object_key) === index);
}
