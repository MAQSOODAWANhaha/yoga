import { and, eq, inArray, sql } from "drizzle-orm";
import type { CycleTask, StaffUser } from "@/lib/contracts";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { cycleTasks, plans, students } from "./schema";

export type CycleTaskRow = typeof cycleTasks.$inferSelect;
export const phaseNumbers = [1, 2, 3, 4] as const;

// Polling and report previews need phase numbers and titles, never class bodies.
export const cycleProgressFields = {
  id: cycleTasks.id,
  request_id: cycleTasks.request_id,
  plan_id: cycleTasks.plan_id,
  revision: cycleTasks.revision,
  total_sessions: cycleTasks.total_sessions,
  weekly_lessons: cycleTasks.weekly_lessons,
  status: cycleTasks.status,
  error_message: cycleTasks.error_message,
  result_plan_id: cycleTasks.result_plan_id,
  running_phases: cycleTasks.running_phases,
  failed_phases: cycleTasks.failed_phases,
  phase_titles: sql<string[] | null>`jsonb_path_query_array(${cycleTasks.outline}, '$.phases[*].title')`,
  completed_phases: sql<number[]>`jsonb_path_query_array(${cycleTasks.phase_details}, '$[*].phase')`,
};

export const cycleTaskForPlan = and(eq(cycleTasks.student_id, plans.student_id), eq(cycleTasks.plan_id, plans.id));

type Progress = Omit<CycleTask, "outline_ready" | "phases"> & {
  running_phases: number[];
  failed_phases: number[];
  phase_titles: string[] | null;
  completed_phases: number[];
};

export function cycleTaskSummary(task: CycleTaskRow | Progress): CycleTask {
  const done = task.status === "succeeded";
  const titles = "phase_titles" in task ? task.phase_titles : task.outline?.phases.map(({ title }) => title);
  const completed = "completed_phases" in task ? task.completed_phases : task.phase_details.map(({ phase }) => phase);
  return {
    id: task.id,
    request_id: task.request_id,
    plan_id: task.plan_id,
    revision: task.revision,
    total_sessions: task.total_sessions,
    weekly_lessons: task.weekly_lessons,
    status: task.status,
    outline_ready: done || Boolean(titles),
    phases: phaseNumbers.map((phase) => ({
      phase,
      title: titles?.[phase - 1] ?? null,
      status: done || completed.includes(phase) ? "succeeded"
        : titles && (task.status === "failed" || task.failed_phases.includes(phase)) ? "failed"
        : task.status === "running" && task.running_phases.includes(phase) ? "running" : "pending",
    })),
    error_message: task.error_message,
    result_plan_id: task.result_plan_id,
  };
}

// Check ownership on each poll. Do not return partial course contents to the browser.
export async function getCycleTask(actor: StaffUser, planId: string) {
  const [row] = await db.select({ plan_id: plans.id, task: cycleProgressFields }).from(plans)
    .innerJoin(students, eq(students.id, plans.student_id))
    .leftJoin(cycleTasks, cycleTaskForPlan)
    .where(and(eq(plans.id, planId), actor.role === "teacher" ? eq(students.owner_id, actor.id) : undefined));
  if (!row) fail(404, "计划不存在");
  return row.task ? cycleTaskSummary(row.task) : null;
}

// All competing writes lock the student before checking this reservation.
export async function ensureCycleIdle(tx: Transaction, studentId: string) {
  const [active] = await tx.select({ id: cycleTasks.id }).from(cycleTasks).where(and(
    eq(cycleTasks.student_id, studentId), inArray(cycleTasks.status, ["queued", "running"]),
  ));
  if (active) fail(409, "正在生成训练方案，请完成后再操作");
}
