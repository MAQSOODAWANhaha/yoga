import { and, eq, sql } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";
import { createCycleRequestLimit, cyclePlanConcurrency, cycleRequestLimit } from "./cycle-concurrency";
import { failRunningCycles } from "./cycle-failure";
import { cycleInput, saveCycle } from "./cycle-planning";
import { phaseNumbers, type CycleTaskRow } from "./cycle-task";
import { db } from "./db";
import { HttpError } from "./http";
import { assembleCyclePlan, CyclePhaseError, generateCycleOutline, generateCyclePhase, type CyclePhaseDetail } from "./cycle-model";
import { isEvaluationMock, ModelError } from "./model";
import { cycleQueueName } from "./queue";
import { cycleTasks } from "./schema";
import { getRuntimeSettings, SettingsError } from "./settings";

type CycleJob = Job<{ task_id: string }>;
const withRequestSlot = createCycleRequestLimit();

function running(id: string) {
  return and(eq(cycleTasks.id, id), eq(cycleTasks.status, "running"));
}

function safeMessage(error: unknown): string {
  if (error instanceof ModelError || error instanceof SettingsError || error instanceof HttpError) return error.message;
  return "训练规划未完成，请稍后重试。";
}

// A task can be archived, transferred or retired while it waits for a slot.
// Recheck the attempt before sending anything, and report only active phases.
async function beginRequest(id: string, phase?: number) {
  const [active] = await db.update(cycleTasks).set({
    updated_at: new Date(),
    running_phases: phase ? sql`array_append(${cycleTasks.running_phases}, ${phase}::integer)` : undefined,
  }).where(running(id)).returning({ id: cycleTasks.id });
  if (!active) throw new Error("Planning task is no longer active");
}

// Append against the current row in one statement. Parallel completions cannot
// overwrite each other, and no class bodies need to be fetched back here.
async function checkpoint(id: string, phase: number, detail?: CyclePhaseDetail) {
  await db.update(cycleTasks).set({
    phase_details: detail ? sql`${cycleTasks.phase_details} || ${JSON.stringify([detail])}::jsonb` : undefined,
    failed_phases: detail ? undefined : sql`array_append(${cycleTasks.failed_phases}, ${phase}::integer)`,
    running_phases: sql`array_remove(${cycleTasks.running_phases}, ${phase}::integer)`,
    updated_at: new Date(),
  }).where(running(id));
}

async function runCycle(task: CycleTaskRow, signal: AbortSignal) {
  const input = await cycleInput(task);
  const details = [...task.phase_details];
  const missing = phaseNumbers.filter((n) => !details.some((d) => d.phase === n));
  // Retrying a failed commit only needs local validation and the database.
  if (task.outline && !missing.length) {
    signal.throwIfAborted();
    const generated = assembleCyclePlan(input, task.outline, details.sort((a, b) => a.phase - b.phase));
    const savedId = await saveCycle(task, generated);
    console.info("Saved completed cycle", { task_id: task.id, result_plan_id: savedId });
    return;
  }
  const { openai, revision } = await getRuntimeSettings();
  const log = {
    task_id: task.id, plan_id: task.plan_id, total_sessions: task.total_sessions,
    model_id: isEvaluationMock() ? "synthetic-local" : openai.model_id, config_revision: revision,
  };
  const started = Date.now();
  console.info("Started cycle planning", { ...log, pending_phases: missing });
  let outline = task.outline;
  if (!outline) {
    signal.throwIfAborted();
    const result = await withRequestSlot(signal, async () => {
      await beginRequest(task.id);
      signal.throwIfAborted();
      return generateCycleOutline(openai, input, signal);
    });
    outline = result.outline;
    const [saved] = await db.update(cycleTasks).set({ outline, updated_at: new Date() })
      .where(running(task.id)).returning({ id: cycleTasks.id });
    if (!saved) return;
    console.info("Generated cycle outline", {
      task_id: task.id, elapsed_ms: Date.now() - started, openai_request_id: result.request_id ?? null,
    });
  }

  const outcomes = await Promise.allSettled(missing.map(async (phase) => {
    signal.throwIfAborted();
    const waitingSince = Date.now();
    let phaseStart = waitingSince;
    let result;
    try {
      result = await withRequestSlot(signal, async () => {
        await beginRequest(task.id, phase);
        signal.throwIfAborted();
        phaseStart = Date.now();
        return generateCyclePhase(openai, input, outline, phase, signal, task.phase_details);
      });
    } catch (error) {
      await checkpoint(task.id, phase);
      console.warn("Cycle phase failed", {
        task_id: task.id, phase, elapsed_ms: Date.now() - phaseStart,
        openai_request_id: error instanceof ModelError ? error.request_id ?? null : null,
      });
      throw error;
    }
    await checkpoint(task.id, phase, result.detail);
    console.info("Generated cycle phase", {
      task_id: task.id, phase, wait_ms: phaseStart - waitingSince,
      elapsed_ms: Date.now() - phaseStart, openai_request_id: result.request_id ?? null,
    });
    return result.detail;
  }));
  // Wait for every branch before marking the task failed so that a retry can
  // always reuse the other validated results, even if the first call failed.
  const failure = outcomes.find((outcome) => outcome.status === "rejected");
  if (failure) throw failure.reason;
  signal.throwIfAborted();
  for (const outcome of outcomes) if (outcome.status === "fulfilled") details.push(outcome.value);
  details.sort((a, b) => a.phase - b.phase);
  const result = assembleCyclePlan(input, outline, details);
  const savedId = await saveCycle(task, result);
  console.info("Completed cycle planning", { ...log, result_plan_id: savedId, elapsed_ms: Date.now() - started });
}

async function failTask(id: string, error: unknown, elapsedMs?: number) {
  const rejected = error instanceof CyclePhaseError ? error.phase_numbers : undefined;
  const failed = await failRunningCycles({ id, rejected }, safeMessage(error));
  if (!failed.length) return;
  console.warn("Cycle planning failed", {
    task_id: id, elapsed_ms: elapsedMs, error_name: error instanceof Error ? error.name : "UnknownError",
    openai_request_id: error instanceof ModelError ? error.request_id ?? null : null,
  });
}

async function processCycle(job: CycleJob) {
  const id = job.data.task_id;
  const [task] = await db.update(cycleTasks).set({ status: "running", updated_at: new Date() })
    .where(and(eq(cycleTasks.id, id), eq(cycleTasks.status, "queued"))).returning();
  if (!task) {
    // pg-boss redelivery after a worker crash should never start paid calls again.
    if (job.retryCount > 0) await failTask(id, new Error("Worker interrupted"));
    return;
  }
  const started = Date.now();
  try {
    await runCycle(task, AbortSignal.any([job.signal, AbortSignal.timeout(540_000)]));
  } catch (error) {
    await failTask(task.id, error, Date.now() - started);
  }
}

export async function registerCycleWorker(boss: PgBoss) {
  const localConcurrency = cyclePlanConcurrency(process.env.CYCLE_PLAN_CONCURRENCY);
  await boss.work<{ task_id: string }>(cycleQueueName, {
    localConcurrency, batchSize: 1, pollingIntervalSeconds: 1,
  }, async (jobs) => {
    for (const job of jobs) await processCycle(job);
  });
  console.info("Cycle worker is ready", { concurrent_plans: localConcurrency, request_limit: cycleRequestLimit });
}
