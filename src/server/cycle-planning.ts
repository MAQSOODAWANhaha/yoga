import { and, eq } from "drizzle-orm";
import { planSchema, type StaffUser } from "@/lib/contracts";
import { cycleTaskSummary, type CycleTaskRow } from "./cycle-task";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import type { assembleCyclePlan, CycleGenerationInput } from "./cycle-model";
import { cycleQueueName, enqueueTask, getEvaluationQueue } from "./queue";
import { ensureDraftSlot, getPlan, lockTrainingStudent, requireReviewConsentForPlan } from "./records";
import { assessments, cycleTasks, plans, trainingProgress } from "./schema";
import { planningContext } from "./stored-plan";

type Source = Pick<CycleTaskRow, "student_id" | "teacher_id" | "plan_id" | "revision">;

// No model calls inside these transactions. Lock in the same order as plan edits,
// and check the source at submission, worker pickup and immediately before saving.
async function lockSource(tx: Transaction, source: Source) {
  const [row] = await tx.select({ plan: plans, assessment: assessments }).from(plans)
    .innerJoin(assessments, eq(assessments.id, plans.assessment_id))
    .where(and(eq(plans.id, source.plan_id), eq(plans.student_id, source.student_id),
      eq(assessments.student_id, source.student_id))).for("update");
  if (!row || row.plan.revision !== source.revision) fail(409, "方案已变化，请刷新后重试");
  const { assessment, plan } = row;
  if (!assessment.analysis_result) fail(409, "评估资料已变化，请重新生成后再规划周期");
  requireReviewConsentForPlan(assessment);
  await ensureDraftSlot(tx, source.student_id, plan.status === "draft" ? assessment.id : undefined);
  return { plan, assessment, result: assessment.analysis_result, context: planningContext(plan.content, assessment.input_data) };
}

type CycleRequest = {
  request_id?: string;
  revision: number;
  total_sessions: number;
  weekly_lessons?: number;
  retry_task_id?: string;
};

export async function generatePlanCycle(actor: StaffUser, id: string, request: CycleRequest) {
  const known = await getPlan(actor, id);
  await getEvaluationQueue();
  return db.transaction(async (tx) => {
    const source = { student_id: known.student_id, teacher_id: actor.id, plan_id: id, revision: request.revision };
    await lockTrainingStudent(tx, actor, source.student_id);
    const [previous] = await tx.select().from(cycleTasks)
      .where(eq(cycleTasks.student_id, known.student_id)).for("update");
    // A lost acknowledgement can be replayed even after saving advanced the
    // draft revision or consumed the failed attempt referenced by this retry.
    if (previous && previous.request_id === request.request_id) {
      if (previous.plan_id !== id || previous.teacher_id !== actor.id || previous.revision !== request.revision
        || previous.total_sessions !== request.total_sessions || previous.retry_task_id !== (request.retry_task_id ?? null)
        || (request.weekly_lessons !== undefined && request.weekly_lessons !== previous.weekly_lessons)) {
        fail(409, "同一请求编号的规划条件不一致，请刷新后重试");
      }
      return cycleTaskSummary(previous);
    }
    const { assessment, context } = await lockSource(tx, source);
    const weekly = request.weekly_lessons ?? (request.retry_task_id ? previous?.weekly_lessons : undefined)
      ?? context.cycle_recommendation?.weekly_lessons ?? 2;
    const same = previous && previous.plan_id === id && previous.revision === source.revision
      && previous.teacher_id === actor.id && previous.assessment_task_id === assessment.latest_task_id
      && previous.total_sessions === request.total_sessions && previous.weekly_lessons === weekly;
    if (request.retry_task_id && (!same || previous.id !== request.retry_task_id || previous.status !== "failed")) {
      fail(409, "重试任务或规划条件已变化，请刷新后重新生成");
    }
    if (previous && (previous.status === "queued" || previous.status === "running")) {
      if (same) return cycleTaskSummary(previous);
      fail(409, "该会员已有正在生成的训练方案，请完成后再操作");
    }

    // Each attempt gets a new id. Even a late delivery from the old job cannot
    // update the new attempt or save its plan.
    if (previous) await tx.delete(cycleTasks).where(eq(cycleTasks.id, previous.id));
    const [task] = await tx.insert(cycleTasks).values({
      ...source,
      request_id: request.request_id,
      retry_task_id: request.retry_task_id,
      assessment_task_id: assessment.latest_task_id,
      total_sessions: request.total_sessions,
      weekly_lessons: weekly,
      outline: request.retry_task_id ? previous.outline : null,
      phase_details: request.retry_task_id ? previous.phase_details : [],
    }).returning();
    await enqueueTask(tx, task.id, cycleQueueName);
    return cycleTaskSummary(task);
  });
}

async function lockRunningSource(tx: Transaction, task: CycleTaskRow) {
  await lockTrainingStudent(tx, { id: task.teacher_id, role: "teacher" }, task.student_id);
  const source = await lockSource(tx, task);
  const [active] = await tx.select({ id: cycleTasks.id }).from(cycleTasks)
    .where(and(eq(cycleTasks.id, task.id), eq(cycleTasks.status, "running"))).for("update");
  if (!active || task.assessment_task_id !== source.assessment.latest_task_id) {
    fail(409, "评估或规划任务已变化，请刷新后重试");
  }
  return source;
}

export async function cycleInput(task: CycleTaskRow): Promise<CycleGenerationInput> {
  const { assessment, context, result } = await db.transaction((tx) => lockRunningSource(tx, task));
  const input = assessment.input_data;
  return {
    assessment_summary: result.summary,
    observations: result.observations.filter(({ comparable }) => comparable !== false),
    region_findings: (result.region_checks ?? []).filter(({ status }) => status === "mild" || status === "marked"),
    muscle_patterns: result.muscle_patterns ?? [],
    screening_tests: result.screening_tests ?? [],
    goal_advice: result.goal_advice ?? [],
    experience: input.experience,
    feedback: input.feedback,
    history: input.history,
    plan: {
      goals: context.goals, rationale: context.rationale, training_directions: context.training_directions,
      focus: context.focus, cycle_recommendation: context.cycle_recommendation,
    },
    restrictions: input.restrictions,
    discomfort: input.discomfort,
    precautions: input.precautions,
    professional_advice: input.professional_advice,
    total_sessions: task.total_sessions,
    weekly_lessons: task.weekly_lessons,
  };
}

export async function saveCycle(task: CycleTaskRow, generated: ReturnType<typeof assembleCyclePlan>) {
  return db.transaction(async (tx) => {
    const { plan, context } = await lockRunningSource(tx, task);
    const nextContent = planSchema.safeParse({
      ...context,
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
        }).returning({ id: plans.id })
      : await tx.update(plans).set({ content: nextContent.data, revision: plan.revision + 1 })
          .where(eq(plans.id, plan.id)).returning({ id: plans.id });
    await tx.insert(trainingProgress).values({ plan_id: saved.id, total_sessions: task.total_sessions }).onConflictDoUpdate({
      target: trainingProgress.plan_id,
      set: { total_sessions: task.total_sessions, completed_sessions: 0, updated_at: new Date() },
    });
    await tx.update(cycleTasks).set({
      status: "succeeded", result_plan_id: saved.id, updated_at: new Date(),
      outline: null, phase_details: [], running_phases: [], failed_phases: [], error_message: null,
    }).where(eq(cycleTasks.id, task.id));
    return saved.id;
  });
}
