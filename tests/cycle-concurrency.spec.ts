import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { Pool } from "pg";
import { blankAssessment, type PlanContent, type StudentDetail } from "../src/lib/contracts";
import { cyclePlanConcurrency } from "../src/server/cycle-concurrency";
import { modelTextOutput, sendModelStream } from "../src/server/evaluation/model-sse-fixture";
import { acceptedCycle, cycleGate, cycleOutline, cyclePhase, finishCycle, savedCycle } from "./cycle-fixture";

const totals = [24, 36, 48, 60];
const failureTotal = 36;
const goal = (total: number) => `合成站姿练习${total}`;

async function success<T = unknown>(response: APIResponse) {
  expect(response.ok(), `HTTP ${response.status()}`).toBe(true);
  return response.json() as Promise<T>;
}

// Start the timed run with already assessed, unpublished synthetic drafts.
async function prepareDraft(admin: APIRequestContext, teacher: APIRequestContext, db: Pool, total: number) {
  const login = { email: `load-${randomUUID()}@example.test`, password: randomUUID() };
  await success(await admin.post("/api/teachers", { data: { name: "并发验收老师", ...login } }));
  await success(await teacher.post("/api/auth/sign-in/email", { data: login }));
  const { student } = await success<{ student: { id: string } }>(
    await teacher.post("/api/students", { data: { name: "并发验收会员" } }),
  );
  const input = { ...blankAssessment, goals: [goal(total)], consent: true, age: 36, height_cm: 165, weight_kg: 58 };
  const assessment = { summary: goal(total), observations: [], highlights: [], review_notes: [] };
  const content: PlanContent = {
    goals: input.goals, expected_at: null, rationale: "每节40分钟。",
    training_directions: [{ title: "站姿控制", guidance: "山式配合垫上普拉提练习。" }],
  };
  const id = randomUUID();
  await db.query(
    `WITH seed AS (
       INSERT INTO assessment (student_id, kind, stage, input_data, analysis_result)
       VALUES ($1, 'initial', 1, $2, $3) RETURNING id, student_id
     )
     INSERT INTO training_plan (id, student_id, assessment_id, stage, content)
     SELECT $4, student_id, id, 1, $5 FROM seed`,
    [student.id, JSON.stringify(input), JSON.stringify(assessment), id, JSON.stringify(content)],
  );
  return { teacher, student, id, total, path: `/api/plans/${id}/cycle`, content };
}

function classes(total: number) {
  return ["坐姿猫牛式", "扶墙山式", "站姿侧伸", "战士二式"].map((title) => ({
    title, lessons: total / 4, target: goal(total), milestone: "站立时平稳呼吸", guidance: `${goal(total)} · ${title}`,
    weekly_action: "按体感调整幅度", daily_action: "山式呼吸三轮",
    sample_class: {
      duration_minutes: 40,
      blocks: ["坐姿呼吸", title, "仰卧交替滑腿", "屈膝放松"].map((instruction) => ({ title: instruction, instruction, minutes: 10 })),
      simplification: "缩小幅度", progression: "呼吸稳定后进阶",
    },
  }));
}

test("concurrent teachers share four model slots, isolate drafts and retry just one failed phase", async ({
  playwright, baseURL, request: admin,
}) => {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, DATABASE_URL: dbUrl } = process.env;
  if (!email || !password || !baseURL || !dbUrl || !new URL(dbUrl).pathname.endsWith("_e2e")) {
    throw new Error("Use the isolated E2E database and test application");
  }
  const concurrency = cyclePlanConcurrency(process.env.CYCLE_PLAN_CONCURRENCY);
  const ready = cycleGate();
  const calls: { total: number; phase: number; at: number }[] = [];
  const active = new Set<(typeof calls)[number]>();
  let peakRequests = 0;
  let peakPlans = 0;
  let injectFailure = true;
  const gateway = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const payload = JSON.parse(body.input[0].content[0].text);
    const total: number = payload.total_sessions;
    const phase: number = payload.assigned_phases?.[0] ?? 0;
    if (!totals.includes(total) || payload.assessment_summary !== goal(total) || payload.goals[0] !== goal(total)
      || (phase && payload.outline.focus !== goal(total))) {
      res.writeHead(400).end();
      return;
    }
    const call = { total, phase, at: Date.now() };
    calls.push(call);
    active.add(call);
    peakRequests = Math.max(peakRequests, active.size);
    peakPlans = Math.max(peakPlans, new Set([...active].map((item) => item.total)).size);
    try {
      await ready.promise;
      // Equal delays approximate the observed outline-to-class ratio.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const phases = classes(total);
      if (injectFailure && total === failureTotal && phase === 3) phases[2].sample_class.duration_minutes++;
      const value = phase ? cyclePhase(phase, phases[phase - 1]) : cycleOutline(goal(total), phases,
        [total / 3, 2 * total / 3, total].map((lesson) => ({ lesson, views: "正面", focus: goal(total) })));
      sendModelStream(res, { output: modelTextOutput(value) });
    } finally {
      active.delete(call);
    }
  });
  const db = new Pool({ connectionString: dbUrl });
  const teachers = await Promise.all(totals.map(() => playwright.request.newContext({ baseURL })));
  await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  try {
    await success(await admin.post("/api/auth/sign-in/email", { data: { email, password } }));
    await success(await admin.patch("/api/settings", { data: { values: {
      openai_base_url: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`,
      openai_api_key: "concurrency-fixture", openai_model: "synthetic-cycle",
    } } }));
    const drafts = await Promise.all(teachers.map((teacher, i) => prepareDraft(admin, teacher, db, totals[i])));
    const start = Date.now();
    const jobs = await Promise.all(drafts.map(async (draft) => {
      const data = { revision: 1, total_sessions: draft.total, request_id: randomUUID() };
      const sent = Date.now();
      const submit = async () => acceptedCycle(await draft.teacher.post(draft.path, { data }));
      const [task, replay] = await Promise.all([submit(), submit()]);
      expect(replay.id).toBe(task.id);
      expect(task).toMatchObject({ plan_id: draft.id, request_id: data.request_id, total_sessions: draft.total });
      return { ...draft, task, sent, accepted: Date.now() };
    }));
    // The same submission barrier applies to the serial run and the concurrent run.
    ready.release();
    const results = await Promise.all(jobs.map(async ({ teacher, task, sent, accepted, total }) => {
      const completed = await finishCycle(teacher, task);
      expect(completed.status).toBe(total === failureTotal ? "failed" : "succeeded");
      const stages = calls.filter((call) => call.total === total);
      expect(stages.map((call) => call.phase).sort()).toEqual([0, 1, 2, 3, 4]);
      return {
        total_sessions: total, accepted_ms: accepted - sent, submit_to_outline_ms: stages[0].at - sent,
        observed_terminal_ms: Date.now() - sent,
      };
    }));
    const batchMs = Date.now() - start;
    expect(peakRequests).toBe(4);
    expect(peakPlans).toBe(Math.min(concurrency, totals.length));
    const failed = jobs.find(({ total }) => total === failureTotal)!;
    const beforeRetry = await success<StudentDetail>(await failed.teacher.get(`/api/students/${failed.student.id}`));
    expect(beforeRetry.plans).toEqual([expect.objectContaining({ revision: 1, content: failed.content })]);
    const initialCalls = calls.length;
    injectFailure = false;
    const retry = await acceptedCycle(await failed.teacher.post(failed.path, {
      data: { revision: 1, total_sessions: failed.total, request_id: randomUUID(), retry_task_id: failed.task.id },
    }));
    await Promise.all(jobs.map(async (job, i) => {
      const plan = await savedCycle(job.teacher, job.student.id, job === failed ? retry : job.task);
      expect(plan).toMatchObject({ id: job.id, student_id: job.student.id, revision: 2, status: "draft" });
      expect(plan.content.cycle?.phases).toEqual(classes(job.total));
      expect((await teachers[(i + 1) % teachers.length].get(job.path)).status()).toBe(404);
    }));
    expect(calls.slice(initialCalls).map(({ total, phase }) => [total, phase])).toEqual([[failureTotal, 3]]);
    console.info("Cycle concurrency", JSON.stringify({
      concurrency, teachers: jobs.length, replayed_submissions: jobs.length, peak_plans: peakPlans,
      peak_requests: peakRequests, initial_calls: initialCalls, retry_calls: calls.length - initialCalls,
      batch_ms: batchMs, including_retry_ms: Date.now() - start, results,
    }));
  } finally {
    ready.release();
    await Promise.all([...teachers.map((teacher) => teacher.dispose()), db.end(),
      new Promise<void>((resolve) => gateway.close(() => resolve()))]);
  }
});
