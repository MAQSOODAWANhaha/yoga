import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { fromDrizzle, PgBoss, type Job } from "pg-boss";
import { hasConfirmedReviewConsent, reviewConsentRequiredMessage } from "@/server/assessment-consent";
import { failRunningCycles } from "@/server/cycle-failure";
import { db, type Transaction } from "@/server/db";
import { EVALUATION_PROMPT_VERSION, generateEvaluation } from "@/server/assessment-model";
import { isEvaluationMock, ModelError } from "@/server/model";
import { assessmentTasks, assessments, customerLeads, cycleTasks, plans } from "@/server/schema";
import { getRuntimeSettings, SettingsError } from "@/server/settings";
import { StorageError } from "@/server/storage";

// Keep the source only while a worker may still need it for a retry.
export const finishedSnapshot = sql`${assessmentTasks.input_snapshot} - 'source_plan'`;
export const cycleQueueName = "yoga-cycle-plan";
const queueName = "yoga-evaluation";
const retryLimit = 2;
export const STALE_TASK_MS = 11 * 60 * 1000;
const runtime = globalThis as typeof globalThis & { yogaEvaluationQueue?: Promise<PgBoss> };

export async function reapStaleTasks(staleAfterMs = STALE_TASK_MS) {
  const cutoff = new Date(Date.now() - staleAfterMs);
  const reaped = await db.update(assessmentTasks)
    .set({
      status: "failed",
      input_snapshot: finishedSnapshot,
      error_message: "上次任务执行超时或服务中断，请重新发起。",
      updated_at: new Date(),
    })
    .where(and(eq(assessmentTasks.status, "running"), lt(assessmentTasks.updated_at, cutoff)))
    .returning({ id: assessmentTasks.id, assessment_id: assessmentTasks.assessment_id });
  if (reaped.length) {
    console.warn("Reaped stale assessment tasks", { count: reaped.length, task_ids: reaped.map((entry) => entry.id) });
  }
  const interrupted = await failRunningCycles({ cutoff }, "训练规划中断，请重试未完成的部分。");
  if (interrupted.length) console.warn("Reaped stale cycle tasks", { task_ids: interrupted });
  // A long but healthy backlog must not be mistaken for a lost job.
  const waiting = await db.select({ id: cycleTasks.id }).from(cycleTasks)
    .where(and(eq(cycleTasks.status, "queued"), lt(cycleTasks.updated_at, cutoff)));
  const recovered = reaped.length + interrupted.length;
  if (!waiting.length) return recovered;
  const boss = await getEvaluationQueue();
  // A normal backlog consists of queued jobs. Confirm them together and
  // double-check only exceptions, including jobs currently being claimed.
  const queued = await boss.findJobs(cycleQueueName, { queued: true, limit: Math.min(waiting.length, 100_000) });
  const queuedIds = new Set(queued.map(({ id }) => id));
  const lost: string[] = [];
  for (const { id } of waiting) {
    if (queuedIds.has(id)) continue;
    const [job] = await boss.findJobs(cycleQueueName, { id });
    if (!job || !["created", "retry", "active"].includes(job.state)) lost.push(id);
  }
  if (!lost.length) return recovered;
  const missed = await db.update(cycleTasks)
    .set({ status: "failed", error_message: "规划任务未能启动，请重试。", updated_at: new Date() })
    .where(and(inArray(cycleTasks.id, lost), eq(cycleTasks.status, "queued"), lt(cycleTasks.updated_at, cutoff)))
    .returning({ id: cycleTasks.id });
  return recovered + missed.length;
}

export function getEvaluationQueue() {
  if (runtime.yogaEvaluationQueue) return runtime.yogaEvaluationQueue;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for the assessment queue");
  const boss = new PgBoss({ connectionString, max: 3, schema: "pgboss" });
  boss.on("error", () => console.error("Evaluation queue reported a database error."));
  boss.once("stopped", () => { delete runtime.yogaEvaluationQueue; });
  runtime.yogaEvaluationQueue = (async () => {
    try {
      await boss.start();
      await boss.createQueue(queueName, {
        retryLimit,
        retryDelay: 10,
        retryBackoff: true,
        expireInSeconds: 600,
        heartbeatSeconds: 45,
      });
      await boss.createQueue(cycleQueueName, {
        retryLimit: 1, retryDelay: 10, expireInSeconds: 600, heartbeatSeconds: 45,
      });
      return boss;
    } catch (error) {
      delete runtime.yogaEvaluationQueue;
      await boss.stop({ graceful: false }).catch(() => undefined);
      throw error;
    }
  })();
  return runtime.yogaEvaluationQueue;
}

export async function enqueueTask(tx: Transaction, taskId: string, queue: typeof queueName | typeof cycleQueueName = queueName) {
  const boss = await getEvaluationQueue();
  const id = await boss.send(queue, { task_id: taskId }, { id: taskId, db: fromDrizzle(tx, sql) });
  if (!id) throw new Error("Cannot enqueue assessment task");
}

type EvaluationJob = Job<{ task_id: string }>;
type TaskRecord = typeof assessmentTasks.$inferSelect;

async function claimTask(job: EvaluationJob) {
  const [task] = await db.update(assessmentTasks)
    .set({ status: "running", error_message: null, updated_at: new Date() })
    .where(and(eq(assessmentTasks.id, job.data.task_id), eq(assessmentTasks.status, "queued")))
    .returning();
  if (task) return task;

  if (job.retryCount > 0) {
    await db.update(assessmentTasks)
      .set({
        status: "failed",
        input_snapshot: finishedSnapshot,
        error_message: "上次任务因服务中断未完成，请重新发起。",
        updated_at: new Date(),
      })
      .where(and(eq(assessmentTasks.id, job.data.task_id), eq(assessmentTasks.status, "running")));
  }
}

async function saveAssessment(
  task: TaskRecord,
  evaluated: Awaited<ReturnType<typeof generateEvaluation>>,
) {
  await db.transaction(async (tx) => {
    const [assessment] = await tx.select().from(assessments)
      .where(eq(assessments.id, task.assessment_id)).for("update");
    const [finished] = await tx.update(assessmentTasks)
      .set({
        status: "succeeded",
        input_snapshot: finishedSnapshot,
        error_message: null,
        openai_request_id: evaluated.request_id ?? null,
        updated_at: new Date(),
      })
      .where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")))
      .returning({ id: assessmentTasks.id });
    if (!finished || !assessment || assessment.latest_task_id !== task.id) return;

    await tx.update(assessments)
      .set({ analysis_result: evaluated.analysis_result }).where(eq(assessments.id, assessment.id));
    await tx.insert(plans).values({
      student_id: assessment.student_id,
      assessment_id: assessment.id,
      stage: assessment.kind === "review" ? assessment.stage + 1 : assessment.stage,
      content: evaluated.plan,
      status: "draft",
    });
    await tx.update(customerLeads).set({
      status: "visited_assessed",
      updated_at: new Date(),
    }).where(and(
      eq(customerLeads.student_id, assessment.student_id),
      inArray(customerLeads.status, ["new", "contacted"]),
    ));
  });
}

async function processEvaluation(job: EvaluationJob) {
  const task = await claimTask(job);
  if (!task) return;
  const startedAt = Date.now();
  const { input_snapshot: snapshot } = task;
  let model = isEvaluationMock() ? "synthetic-local" : "";
  try {
    if (snapshot.source_plan && !hasConfirmedReviewConsent(snapshot.input)) {
      throw new ModelError(reviewConsentRequiredMessage, false);
    }
    const configuration = await getRuntimeSettings();
    model = isEvaluationMock() ? "synthetic-local" : configuration.openai.model_id;
    console.info("Started evaluation task", {
      task_id: task.id,
      assessment_id: task.assessment_id,
      attempt: job.retryCount + 1,
      model_id: model,
    });
    await db.update(assessmentTasks).set({
      model_id: model,
      config_revision: configuration.revision,
      prompt_version: EVALUATION_PROMPT_VERSION,
      updated_at: new Date(),
    }).where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
    const evaluated = await generateEvaluation(configuration.openai, snapshot, job.signal);
    job.signal.throwIfAborted();
    await saveAssessment(task, evaluated);
    console.info("Completed evaluation task", {
      task_id: task.id,
      assessment_id: task.assessment_id,
      model_id: model,
      elapsed_ms: Date.now() - startedAt,
      openai_request_id: evaluated.request_id ?? null,
    });
  } catch (error) {
    const safeError = error instanceof ModelError || error instanceof StorageError || error instanceof SettingsError;
    const message = safeError ? error.message : "本次评估未完成，请检查服务后重新发起。";
    const mayRetry = error instanceof ModelError && error.retryable && !job.signal.aborted
      && job.retryCount < retryLimit;
    await db.update(assessmentTasks)
      .set({
        status: mayRetry ? "queued" : "failed",
        input_snapshot: mayRetry ? undefined : finishedSnapshot,
        error_message: message,
        openai_request_id: error instanceof ModelError ? error.request_id ?? null : null,
        updated_at: new Date(),
      })
      .where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
    console.warn("Evaluation task failed", {
      task_id: task.id,
      assessment_id: task.assessment_id,
      model_id: model,
      retrying: mayRetry,
      elapsed_ms: Date.now() - startedAt,
      error_name: error instanceof Error ? error.name : "UnknownError",
    });
    if (mayRetry) throw new Error("Temporary provider failure");
  }
}

export async function runEvaluationWorker() {
  const boss = await getEvaluationQueue();
  await boss.work<{ task_id: string }>(queueName, { localConcurrency: 1, batchSize: 1 }, async (jobs) => {
    for (const job of jobs) await processEvaluation(job);
  });
  return boss;
}
