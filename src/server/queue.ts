import { and, eq, sql } from "drizzle-orm";
import { fromDrizzle, PgBoss, type Job } from "pg-boss";
import { db, type Transaction } from "@/server/db";
import {
  EVALUATION_PROMPT_VERSION,
  generateEvaluation,
  isEvaluationMock,
  ModelError,
} from "@/server/model";
import { assessmentTasks, assessments, plans } from "@/server/schema";
import { getRuntimeSettings, SettingsError } from "@/server/settings";
import { StorageError } from "@/server/storage";

const queueName = "yoga-evaluation";
const retryLimit = 2;
const runtime = globalThis as typeof globalThis & { yogaEvaluationQueue?: Promise<PgBoss> };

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
      return boss;
    } catch (error) {
      delete runtime.yogaEvaluationQueue;
      await boss.stop({ graceful: false }).catch(() => undefined);
      throw error;
    }
  })();
  return runtime.yogaEvaluationQueue;
}

export async function enqueueEvaluation(tx: Transaction, taskId: string) {
  const boss = await getEvaluationQueue();
  const id = await boss.send(queueName, { taskId }, { id: taskId, db: fromDrizzle(tx, sql) });
  if (!id) throw new Error("Cannot enqueue assessment task");
}

type EvaluationJob = Job<{ taskId: string }>;
type TaskRecord = typeof assessmentTasks.$inferSelect;

async function claimTask(job: EvaluationJob) {
  const [task] = await db.update(assessmentTasks)
    .set({ status: "running", error: null, updatedAt: new Date() })
    .where(and(eq(assessmentTasks.id, job.data.taskId), eq(assessmentTasks.status, "queued")))
    .returning();
  if (task) return task;

  if (job.retryCount > 0) {
    await db.update(assessmentTasks)
      .set({
        status: "failed",
        error: "上次任务因服务中断未完成，请重新发起。",
        updatedAt: new Date(),
      })
      .where(and(eq(assessmentTasks.id, job.data.taskId), eq(assessmentTasks.status, "running")));
  }
}

async function saveAssessment(
  task: TaskRecord,
  evaluated: Awaited<ReturnType<typeof generateEvaluation>>,
) {
  await db.transaction(async (tx) => {
    const [assessment] = await tx.select().from(assessments)
      .where(eq(assessments.id, task.assessmentId)).for("update");
    const [finished] = await tx.update(assessmentTasks)
      .set({
        status: "succeeded",
        error: null,
        openaiRequestId: evaluated.requestId ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")))
      .returning({ id: assessmentTasks.id });
    if (!finished || !assessment || assessment.latestTaskId !== task.id) return;

    await tx.update(assessments)
      .set({ result: evaluated.result }).where(eq(assessments.id, assessment.id));
    const [draft] = await tx.select().from(plans)
      .where(and(eq(plans.assessmentId, assessment.id), eq(plans.status, "draft"))).for("update");
    if (draft) {
      await tx.update(plans).set({ content: evaluated.plan, revision: draft.revision + 1 })
        .where(eq(plans.id, draft.id));
      return;
    }
    await tx.insert(plans).values({
      studentId: assessment.studentId,
      assessmentId: assessment.id,
      stage: assessment.kind === "review" ? assessment.stage + 1 : assessment.stage,
      content: evaluated.plan,
      status: "draft",
    });
  });
}

async function processEvaluation(job: EvaluationJob) {
  const task = await claimTask(job);
  if (!task) return;
  const { snapshot } = task;
  if (snapshot.kind === "schedule") {
    await db.update(assessmentTasks).set({
      status: "failed",
      error: "逐节排课功能已停用，请在报告页直接规划阶段周期。",
      updatedAt: new Date(),
    }).where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
    return;
  }
  try {
    const configuration = await getRuntimeSettings();
    await db.update(assessmentTasks).set({
      model: isEvaluationMock() ? "synthetic-local" : configuration.openai.model,
      configRevision: configuration.revision,
      promptVersion: EVALUATION_PROMPT_VERSION,
      updatedAt: new Date(),
    }).where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
    const evaluated = await generateEvaluation(configuration.openai, snapshot, job.signal);
    job.signal.throwIfAborted();
    await saveAssessment(task, evaluated);
  } catch (error) {
    const safeError = error instanceof ModelError || error instanceof StorageError || error instanceof SettingsError;
    const message = safeError ? error.message : "本次评估未完成，请检查服务后重新发起。";
    const mayRetry = error instanceof ModelError && error.retryable && !job.signal.aborted
      && job.retryCount < retryLimit;
    await db.update(assessmentTasks)
      .set({
        status: mayRetry ? "queued" : "failed",
        error: message,
        openaiRequestId: error instanceof ModelError ? error.requestId ?? null : null,
        updatedAt: new Date(),
      })
      .where(and(eq(assessmentTasks.id, task.id), eq(assessmentTasks.status, "running")));
    if (mayRetry) throw new Error("Temporary provider failure");
  }
}

export async function runEvaluationWorker() {
  const boss = await getEvaluationQueue();
  await boss.work<{ taskId: string }>(queueName, { localConcurrency: 1, batchSize: 1 }, async (jobs) => {
    for (const job of jobs) await processEvaluation(job);
  });
  return boss;
}
