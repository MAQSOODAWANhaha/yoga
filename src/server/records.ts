import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray } from "drizzle-orm";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  blankAssessment, photoLabels, photoViews, planSchema,
  type AssessmentInput, type AssessmentTask, type PhotoView, type PlanContent, type StaffUser,
} from "@/lib/contracts";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { enqueueEvaluation, getEvaluationQueue, STALE_TASK_MS } from "./queue";
import { generateCyclePlan, isEvaluationMock } from "./model";
import { getRuntimeSettings } from "./settings";
import {
  assessments, assessmentTasks, comments, photos, plans, shares, students, trainingProgress, type EvaluationSnapshot,
} from "./schema";
import { storePhoto } from "./storage";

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

const studentRecordFields = { id: students.id, name: students.name, owner_id: students.owner_id, created_at: students.created_at };

export async function getStudent(actor: StaffUser, id: string, write = false) {
  const [student] = await db.select(studentRecordFields).from(students).where(eq(students.id, id));
  if (!student || (actor.role === "teacher" && student.owner_id !== actor.id)) fail(404, "学生档案不存在");
  if (write && actor.role !== "teacher") fail(403, "由创建学生档案的老师操作");
  return student;
}

export async function addStudent(actor: StaffUser, name: string, phone: string | null = null) {
  if (actor.role !== "teacher") fail(403, "请使用老师账号建档");
  const [student] = await db.insert(students).values({ name, phone, owner_id: actor.id }).returning(studentRecordFields);
  return student;
}

export async function updateStudentProfile(actor: StaffUser, id: string, input: { name?: string; phone?: string | null }) {
  const existing = await getStudent(actor, id, true);
  const patch: { name?: string; phone?: string | null } = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.phone !== undefined) patch.phone = input.phone;
  if (!Object.keys(patch).length) return existing;
  const [updated] = await db.update(students).set(patch).where(eq(students.id, id)).returning(studentRecordFields);
  return updated ?? existing;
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
  return {
    student,
    assessments: assessmentRows.map(({ latest_task_id: latestTaskId, ...assessment }) => {
      const task = taskRows.find((row) => row.id === latestTaskId);
      return {
        ...assessment,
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

export async function newAssessment(actor: StaffUser, studentId: string, kind: "initial" | "review") {
  await getStudent(actor, studentId, true);
  return db.transaction(async (tx) => {
    await tx.select({ id: students.id }).from(students).where(eq(students.id, studentId)).for("update");
    if (kind === "initial") {
      const [existing] = await tx.select().from(assessments)
        .where(and(eq(assessments.student_id, studentId), eq(assessments.kind, "initial")));
      if (existing) return existing;
      const [record] = await tx.insert(assessments).values({ student_id: studentId, kind, stage: 1, input_data: blankAssessment }).returning();
      return record;
    }
    const [source] = await tx.select().from(plans)
      .where(and(eq(plans.student_id, studentId), eq(plans.status, "published")))
      .orderBy(desc(plans.stage), desc(plans.published_at)).limit(1);
    if (!source) fail(409, "请先发布本阶段训练计划");
    const [existing] = await tx.select().from(assessments).where(and(
      eq(assessments.student_id, studentId), eq(assessments.stage, source.stage), eq(assessments.kind, "review"),
    ));
    if (existing) return existing;
    const [prior] = await tx.select().from(assessments).where(eq(assessments.id, source.assessment_id));
    const [record] = await tx.insert(assessments).values({
      student_id: studentId, kind, stage: source.stage, source_plan_id: source.id,
      input_data: {
        ...(prior?.input_data ?? blankAssessment),
        // 上次复测重新测量过体重、腰围时，以最新实测作为档案背景；本次实测需重新录入，不沿用
        weight_kg: prior?.input_data.review_weight_kg ?? prior?.input_data.weight_kg ?? null,
        waist_cm: prior?.input_data.review_waist_cm ?? prior?.input_data.waist_cm ?? null,
        review_weight_kg: null, review_waist_cm: null,
        goals: source.content.goals,
        expected_at: null, feedback: "",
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

async function ensureAssessmentCanChange(tx: Transaction, assessment: typeof assessments.$inferSelect) {
  const [published] = await tx.select({ id: plans.id }).from(plans)
    .where(and(eq(plans.assessment_id, assessment.id), eq(plans.status, "published"))).limit(1);
  if (published) fail(409, "该评估已归档，请创建下一阶段复测");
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

export async function updateAssessment(actor: StaffUser, id: string, data: AssessmentInput) {
  await getAssessment(actor, id);
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
    const updatedInput = { ...record.input_data, ...data };
    if (isDeepStrictEqual({ ...blankAssessment, ...record.input_data }, { ...blankAssessment, ...updatedInput })) return record;
    await ensureAssessmentCanChange(tx, record);
    const [saved] = await tx.update(assessments).set({ input_data: updatedInput, analysis_result: null, latest_task_id: null })
      .where(eq(assessments.id, id)).returning();
    return saved;
  });
}

export async function addPhoto(actor: StaffUser, id: string, view: PhotoView, side: "left" | "right" | null, file: File) {
  const initial = await getAssessment(actor, id);
  await db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
    await ensureAssessmentCanChange(tx, record);
  });
  const stored = await storePhoto(file);
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, initial.id);
    await ensureAssessmentCanChange(tx, record);
    const [photo] = await tx.insert(photos).values({ assessment_id: id, view, side, ...stored }).returning();
    if (record.latest_task_id || record.analysis_result) {
      await tx.update(assessments).set({ analysis_result: null, latest_task_id: null }).where(eq(assessments.id, id));
    }
    return photoSummary(photo);
  });
}

async function assessmentPhotos(tx: Transaction, id: string) {
  const rows = await tx.select().from(photos).where(eq(photos.assessment_id, id))
    .orderBy(desc(photos.created_at), desc(photos.id));
  return latestPhotos(rows).map(({ id, view, side, storage_location_id: storageId, object_key: key, content_type: contentType }) => ({
    id, view, side, storage_location_id: storageId, object_key: key, content_type: contentType,
  }));
}

export async function generateAssessment(actor: StaffUser, id: string, requestId: string) {
  await getAssessment(actor, id);
  await getEvaluationQueue();
  return db.transaction(async (tx) => {
    const record = await lockAssessment(tx, id);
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
      const [source] = record.source_plan_id ? await tx.select().from(plans)
        .where(and(eq(plans.id, record.source_plan_id), eq(plans.student_id, record.student_id), eq(plans.status, "published"))) : [];
      if (!source) fail(409, "未找到该阶段已发布的训练计划");
      snapshot.source_plan = source.content;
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

async function getPlan(actor: StaffUser, id: string, write = true) {
  const [plan] = await db.select().from(plans).where(eq(plans.id, id));
  if (!plan) fail(404, "计划不存在");
  await getStudent(actor, plan.student_id, write);
  return plan;
}

export async function updatePlan(actor: StaffUser, id: string, revision: number, content: PlanContent) {
  const known = await getPlan(actor, id);
  return db.transaction(async (tx) => {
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
    const [saved] = await tx.update(plans).set({ content, revision: revision + 1 }).where(and(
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
    await tx.select({ id: students.id }).from(students).where(eq(students.id, known.student_id)).for("update");
    const lockedAssessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.status !== "draft") fail(409, "已发布的版本请先点击「修订方案」生成修订草案");
    if (plan.revision !== revision || !lockedAssessment.analysis_result) fail(409, "草案已变化，请刷新后重试");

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

    const [ownProgress] = await tx.select({ completed_sessions: trainingProgress.completed_sessions }).from(trainingProgress)
      .where(eq(trainingProgress.plan_id, id));
    const [latest] = ownProgress ? [] : await tx.select({ id: plans.id, stage: plans.stage }).from(plans)
      .where(and(eq(plans.student_id, plan.student_id), eq(plans.status, "published")))
      .orderBy(desc(plans.stage), desc(plans.published_at), desc(plans.created_at), desc(plans.id)).limit(1);
    const [priorProgress] = !ownProgress && latest && latest.stage === plan.stage
      ? await tx.select({ completed_sessions: trainingProgress.completed_sessions }).from(trainingProgress).where(eq(trainingProgress.plan_id, latest.id))
      : [];
    const completed = Math.min(ownProgress?.completed_sessions ?? priorProgress?.completed_sessions ?? 0, totalSessions);

    await tx.insert(trainingProgress).values({ plan_id: id, total_sessions: totalSessions, completed_sessions: completed }).onConflictDoUpdate({
      target: trainingProgress.plan_id,
      set: { total_sessions: totalSessions, completed_sessions: completed, updated_at: new Date() },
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

    return { plan: saved, progress: { total_sessions: totalSessions, completed_sessions: completed } };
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
    await tx.select({ id: students.id }).from(students).where(eq(students.id, known.student_id)).for("update");
    const assessment = await lockAssessment(tx, known.assessment_id);
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id)).for("update");
    if (!plan || plan.revision !== revision) fail(409, "草案已变化，请刷新后重试");
    if (plan.status === "published") return plan;
    if (!assessment.analysis_result) fail(409, "评估资料已变化，请重新生成草案后发布");
    const [latest] = await tx.select().from(plans).where(and(
      eq(plans.student_id, plan.student_id), eq(plans.status, "published"),
    )).orderBy(desc(plans.stage), desc(plans.published_at), desc(plans.created_at), desc(plans.id)).limit(1);
    if (latest && latest.stage > plan.stage) fail(409, "此阶段已结束，请选择当前阶段");
    const [published] = await tx.update(plans).set({ status: "published", published_at: new Date() })
      .where(eq(plans.id, id)).returning();
    const [ownProgress] = await tx.select({ total_sessions: trainingProgress.total_sessions, completed_sessions: trainingProgress.completed_sessions })
      .from(trainingProgress).where(eq(trainingProgress.plan_id, id));
    const [priorProgress] = !ownProgress && latest && latest.stage === plan.stage
      ? await tx.select({ total_sessions: trainingProgress.total_sessions, completed_sessions: trainingProgress.completed_sessions })
        .from(trainingProgress).where(eq(trainingProgress.plan_id, latest.id))
      : [];
    const inherited = ownProgress ?? priorProgress;
    if (totalSessions !== undefined) {
      const completed = Math.min(inherited?.completed_sessions ?? 0, totalSessions);
      await tx.insert(trainingProgress).values({ plan_id: id, total_sessions: totalSessions, completed_sessions: completed }).onConflictDoUpdate({
        target: trainingProgress.plan_id,
        set: { total_sessions: totalSessions, completed_sessions: completed, updated_at: new Date() },
      });
    } else if (!ownProgress && priorProgress) {
      await tx.insert(trainingProgress).values({
        plan_id: id,
        total_sessions: priorProgress.total_sessions,
        completed_sessions: priorProgress.completed_sessions,
      }).onConflictDoNothing();
    }
    return published;
  });
}

export async function revisePlan(actor: StaffUser, id: string) {
  const known = await getPlan(actor, id);
  if (known.status !== "published") return known;
  return db.transaction(async (tx) => {
    await tx.select({ id: students.id }).from(students).where(eq(students.id, known.student_id)).for("update");
    const [latest] = await tx.select().from(plans).where(and(
      eq(plans.student_id, known.student_id), eq(plans.status, "published"),
    )).orderBy(desc(plans.stage), desc(plans.published_at), desc(plans.created_at), desc(plans.id)).limit(1);
    if (latest?.id !== id) fail(409, "请从当前生效计划创建修订");
    const [existing] = await tx.select().from(plans).where(and(
      eq(plans.assessment_id, known.assessment_id), eq(plans.status, "draft"),
    ));
    if (existing) return existing;
    const [draft] = await tx.insert(plans).values({
      student_id: known.student_id, assessment_id: known.assessment_id, stage: known.stage, content: known.content,
    }).returning();
    const [priorProgress] = await tx.select({ total_sessions: trainingProgress.total_sessions, completed_sessions: trainingProgress.completed_sessions })
      .from(trainingProgress).where(eq(trainingProgress.plan_id, known.id));
    if (priorProgress) {
      await tx.insert(trainingProgress).values({
        plan_id: draft.id,
        total_sessions: priorProgress.total_sessions,
        completed_sessions: priorProgress.completed_sessions,
      }).onConflictDoNothing();
    }
    return draft;
  });
}
