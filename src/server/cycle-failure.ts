import { and, eq, lt } from "drizzle-orm";
import { invalidSampleClassPhases } from "@/lib/training-cycle";
import { phaseNumbers } from "./cycle-task";
import { db } from "./db";
import type { CyclePhaseDetail } from "./cycle-model";
import { cycleTasks } from "./schema";

// Checkpoints arrive out of order and may have gaps. Compare in course order
// so duplicate practices keep their earliest valid phase.
export function reusableCyclePhases(details: CyclePhaseDetail[], rejected: number[] = []) {
  const candidates = details.filter(({ phase }) => !rejected.includes(phase)).sort((a, b) => a.phase - b.phase);
  const invalid = invalidSampleClassPhases(candidates);
  const retained = candidates.filter((_, index) => !invalid.includes(index + 1));
  return {
    phase_details: retained,
    failed_phases: phaseNumbers.filter((n) => !retained.some((detail) => detail.phase === n)),
  };
}

type FailureTarget = { id: string; rejected?: number[] } | { cutoff: Date };

// A timeout and a normal failure must expose the same retry options. Lock
// before reading checkpoints so a concurrent save or phase update wins intact.
export async function failRunningCycles(target: FailureTarget, message: string) {
  const filter = "id" in target ? eq(cycleTasks.id, target.id) : lt(cycleTasks.updated_at, target.cutoff);
  const rejected = "id" in target ? target.rejected : undefined;
  return db.transaction(async (tx) => {
    const tasks = await tx.select({
      id: cycleTasks.id, outline: cycleTasks.outline, phase_details: cycleTasks.phase_details,
    }).from(cycleTasks).where(and(eq(cycleTasks.status, "running"), filter)).orderBy(cycleTasks.id).for("update");
    for (const task of tasks) {
      const progress = task.outline ? reusableCyclePhases(task.phase_details, rejected) : { phase_details: [], failed_phases: [] };
      await tx.update(cycleTasks).set({
        status: "failed", updated_at: new Date(), error_message: message, running_phases: [], ...progress,
      }).where(eq(cycleTasks.id, task.id));
    }
    return tasks.map(({ id }) => id);
  });
}
