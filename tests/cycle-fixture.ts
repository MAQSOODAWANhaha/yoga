import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import type { CycleTask, Plan, PlanContent, StudentDetail } from "../src/lib/contracts";
import type { TrainingCycle } from "../src/lib/training-cycle";

type Phase = TrainingCycle["phases"][number];

export function cycleGate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

/** The synthetic gateway, like the model, first returns only the outline. */
export function cycleOutline(
  focus: string, phases: Omit<Phase, "sample_class">[], retests: NonNullable<PlanContent["retests"]>,
) {
  return {
    focus,
    phases: phases.map(({ title, lessons, target, guidance, milestone }) =>
      ({ title, lessons, target, practice: guidance, milestone })),
    retests,
  };
}

export function cyclePhase(phase: number, item: Omit<Phase, "lessons">) {
  const { guidance, weekly_action, daily_action, sample_class } = item;
  return { phases: [{ phase, guidance, weekly_action, daily_action, sample_class }] };
}

export async function acceptedCycle(response: APIResponse): Promise<CycleTask> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBe(202);
  const { task } = await response.json();
  expect(task).toMatchObject({ id: expect.any(String), status: expect.stringMatching(/^(queued|running)$/) });
  return task;
}

export async function cycleStatus(api: APIRequestContext, planId: string): Promise<CycleTask> {
  const response = await api.get(`/api/plans/${planId}/cycle`);
  expect(response.status()).toBe(200);
  const { task } = await response.json();
  expect(task).toMatchObject({ plan_id: planId });
  return task;
}

export async function finishCycle(api: APIRequestContext, started: CycleTask) {
  let current = started;
  await expect.poll(async () => {
    current = await cycleStatus(api, started.plan_id);
    expect(current.id).toBe(started.id);
    return current.status;
  }, { timeout: 25_000, intervals: [100, 250, 500] }).toMatch(/^(succeeded|failed)$/);
  return current;
}

export async function savedCycle(api: APIRequestContext, studentId: string, started: CycleTask) {
  const task = await finishCycle(api, started);
  expect(task.status, task.error_message ?? "Cycle generation failed").toBe("succeeded");
  expect(task.result_plan_id).toBeTruthy();
  const response = await api.get(`/api/students/${studentId}`);
  expect(response.status()).toBe(200);
  const detail: StudentDetail = await response.json();
  const plan = detail.plans.find((item) => item.id === task.result_plan_id);
  if (!plan || plan.status !== "draft") throw new Error("Completed cycle did not save its draft");
  return plan;
}

export async function generateCycle(api: APIRequestContext, studentId: string, plan: Plan, totalSessions: number) {
  const task = await acceptedCycle(await api.post(`/api/plans/${plan.id}/cycle`, {
    data: { revision: plan.revision, total_sessions: totalSessions },
  }));
  expect(task).toMatchObject({ plan_id: plan.id, revision: plan.revision, total_sessions: totalSessions });
  return savedCycle(api, studentId, task);
}
