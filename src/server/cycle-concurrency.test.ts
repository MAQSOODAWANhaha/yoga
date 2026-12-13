import assert from "node:assert/strict";
import { test } from "node:test";
import { createCycleRequestLimit, cyclePlanConcurrency } from "./cycle-concurrency";
import { cycleTaskSummary } from "./cycle-task";

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

test("a worker overlaps plans by default and limits configured capacity", () => {
  assert.equal(cyclePlanConcurrency(undefined), 4);
  assert.equal(cyclePlanConcurrency("  "), 4);
  for (const n of [1, 2, 3, 4]) assert.equal(cyclePlanConcurrency(String(n)), n);
  for (const invalid of ["0", "5", "1.5", "invalid"]) assert.equal(cyclePlanConcurrency(invalid), 1);
});

test("outlines and phases share four FIFO slots and a failed call releases its slot", async () => {
  const run = createCycleRequestLimit();
  const { signal } = new AbortController();
  const order: number[] = [];
  const gates = Array.from({ length: 6 }, gate);
  const jobs = gates.map(({ wait }, i) => run(signal, async () => {
    order.push(i);
    await wait;
    if (i === 1) throw new Error("simulated provider failure");
  }));
  const completed = Promise.allSettled(jobs);
  assert.deepEqual(order, [0, 1, 2, 3]);
  gates[1].release();
  await assert.rejects(jobs[1], /simulated provider failure/);
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
  gates[0].release();
  await jobs[0];
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5]);
  for (const entry of gates) entry.release();
  const results = await completed;
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 5);
});

test("a cancelled slot waiter never calls the model or strands the next phase", async () => {
  const run = createCycleRequestLimit();
  const controller = new AbortController();
  const { signal } = new AbortController();
  const busy = gate();
  const jobs = Array.from({ length: 4 }, () => run(signal, () => busy.wait));
  let calls = 0;
  const attempt = async () => ++calls;
  const cancelled = run(controller.signal, attempt);
  const next = run(signal, attempt);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  await assert.rejects(run(controller.signal, attempt), { name: "AbortError" });
  assert.equal(calls, 0);
  busy.release();
  await Promise.all(jobs);
  assert.equal(await next, 1);
});

test("the teacher sees only phases that obtained a model slot as running", () => {
  const summary = cycleTaskSummary({
    id: "attempt", plan_id: "plan", revision: 1, request_id: "first",
    total_sessions: 36, weekly_lessons: 2, status: "running",
    phase_titles: ["适应", "控制", "串联", "应用"],
    completed_phases: [1], running_phases: [3], failed_phases: [2],
    error_message: null, result_plan_id: null,
  });
  assert.deepEqual(summary.phases.map(({ status }) => status), ["succeeded", "failed", "running", "pending"]);
});
