import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { modelTextOutput, sendModelStream } from "../src/server/evaluation/model-sse-fixture";
import type { AddressInfo } from "node:net";
import { expect, test, type APIResponse } from "@playwright/test";
import sharp from "sharp";
import { blankAssessment, type Photo, type Plan, type StudentDetail } from "../src/lib/contracts";
import type { ShareView } from "../src/lib/report-contracts";
import type { StudentDirectoryEntry } from "../src/lib/student-directory";
import { cycleOutline, cyclePhase, generateCycle } from "./cycle-fixture";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.ok(), response.ok() ? response.url() : `${response.url()} ${await response.text()}`).toBe(true);
  return response.json() as Promise<T>;
}

const evaluation = {
  mismatched_views: [],
  analysis_result: {
    summary: "关注坐姿时的肩颈舒适度。练习呼吸与抬手配合。",
    observations: [], highlights: [], details: null, review_notes: [], posture_metrics: [], photo_marks: [],
  },
  plan: {
    goals: ["体态调整"], expected_at: null, focus: "稳肩带", rationale: "从呼吸练到抬手。",
    cycle_recommendation: { recommended_min: 24, recommended_max: 36, weekly_lessons: 2 },
    training_directions: [
      { title: "呼吸节奏", target: "呼吸顺畅", guidance: "坐姿自然呼吸。" },
      { title: "肩带控制", target: "减少耸肩", guidance: "轻轻抬手。" },
    ],
    nutrition: {
      basis: "常规饮食", daily_kcal: null, macros: [], hydration: "按需补水", weight_goal: null,
      meals: ["早餐", "午餐", "晚餐"].map((label) => ({ label, suggestion: "搭配鸡蛋", alternative: "可用豆腐" })),
      training_day: "训练后补水。",
    },
    recovery: {
      basis: "规律作息", sleep_hours: "7–8 小时", positions: [], routine: "自然呼吸", review: "每周回顾睡眠。",
      steps: ["早上", "中午", "课后", "睡前"].map((label) => ({ label, action: "放松肩颈" })),
    },
  },
};

const cyclePlan = {
  focus: "稳肩带",
  retests: [8, 16, 24].map((lesson) => ({ lesson, views: "三视角", focus: "核对肩线" })),
  cycle: {
    weekly_lessons: 2,
    phases: ["坐姿猫牛式", "扶墙山式", "站姿侧伸", "战士二式"].map((title) => ({
      title, lessons: 6, guidance: "在舒适范围内抬手。", target: "改善控制", milestone: "抬手舒适",
      weekly_action: "观察抬手", daily_action: "放松呼吸",
      sample_class: {
        duration_minutes: 40,
        blocks: ["坐姿呼吸", title, "仰卧交替滑腿", "屈膝放松"].map((instruction) => ({ title: instruction, instruction, minutes: 10 })),
        simplification: "缩小幅度", progression: "呼吸稳定后进阶",
      },
    })),
  },
};

test("opening a review leaves training active and the teacher can redo the initial assessment without losing progress", async ({
  playwright, baseURL, page, context, request: admin,
}) => {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
  if (!baseURL || !email || !password) throw new Error("Provide the isolated E2E environment");
  const teacher = context.request;
  const other = await playwright.request.newContext({ baseURL });
  const student = await playwright.request.newContext({ baseURL });
  const model = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    let result: unknown = evaluation;
    if (body.text.format.name === "yoga_cycle_outline") {
      result = cycleOutline(cyclePlan.focus, cyclePlan.cycle.phases, cyclePlan.retests);
    } else if (body.text.format.name === "yoga_cycle_expand_1") {
      const [phase] = JSON.parse(body.input[0].content[0].text).assigned_phases;
      result = cyclePhase(phase, cyclePlan.cycle.phases[phase - 1]);
    }
    sendModelStream(res, { id: `resp_${randomUUID()}`, output: modelTextOutput(result) });
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  try {
    await success(await admin.post("/api/auth/sign-in/email", { data: { email, password } }));
    await success(await admin.patch("/api/settings", { data: { values: {
      openai_base_url: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,
      openai_api_key: "restart-fixture", openai_model: "restart-test",
    } } }));
    for (const account of [teacher, other]) {
      const login = { email: `restart-${randomUUID()}@example.test`, password: randomUUID() };
      await success(await admin.post("/api/teachers", { data: { name: "初评验收教练", ...login } }));
      await success(await account.post("/api/auth/sign-in/email", { data: login }));
    }
    const { student: { id } } = await success<{ student: { id: string } }>(await teacher.post("/api/students", { data: { name: "初评验收会员" } }));
    const path = `/api/students/${id}`;
    const detail = async () => success<StudentDetail>(await teacher.get(path));
    async function directoryEntry() {
      const { students } = await success<{ students: StudentDirectoryEntry[] }>(await teacher.get("/api/students"));
      return students.find((entry) => entry.id === id);
    }
    async function create(data: { kind: "initial" | "review"; restart_from_id?: string }) {
      const { assessment } = await success<{ assessment: { id: string } }>(await teacher.post(`${path}/assessments`, { data }));
      return assessment.id;
    }
    async function upload(assessmentId: string, view: Photo["view"], background: string) {
      const buffer = await sharp({ create: { width: 80, height: 120, channels: 3, background } }).png().toBuffer();
      const { photo } = await success<{ photo: Photo }>(await teacher.post(`/api/assessments/${assessmentId}/photos`, {
        multipart: { view, ...(view === "side" ? { side: "left" } : {}), file: { name: `${view}.png`, mimeType: "image/png", buffer } },
      }));
      return photo.id;
    }
    const generate = (assessmentId: string) => teacher.post(`/api/assessments/${assessmentId}/generate`, { data: { request_id: randomUUID() } });
    async function analyze(assessmentId: string) {
      await success(await generate(assessmentId));
      await expect.poll(async () => {
        const { assessments } = await detail();
        return assessments.find((entry) => entry.id === assessmentId)?.task?.status;
      }, { timeout: 25_000 }).toBe("succeeded");
      const draft = (await detail()).plans.find((plan) => plan.assessment_id === assessmentId && plan.status === "draft");
      if (!draft) throw new Error("Missing assessment draft");
      return draft;
    }
    async function publish(draft: Plan) {
      const plan = await generateCycle(teacher, id, draft, 24);
      await success(await teacher.post(`/api/plans/${plan.id}/publish`, { data: { revision: plan.revision } }));
    }
    const initialId = await create({ kind: "initial" });
    const input = { ...blankAssessment, age: 32, height_cm: 165, weight_kg: 58, goals: ["体态调整"], discomfort: "伏案肩紧", consent: true };
    await success(await teacher.patch(`/api/assessments/${initialId}`, { data: input }));
    await upload(initialId, "front", "#345678");
    await upload(initialId, "back", "#765432");
    await upload(initialId, "side", "#456789");
    const initialPlan = await analyze(initialId);
    await publish(initialPlan);
    const progress = (completed: number) => teacher.patch(`${path}/progress`, {
      data: { plan_id: initialPlan.id, completed_sessions: completed },
    });
    await success(await progress(3));
    const code = "135790";
    const { share } = await success<{ share: { token: string } }>(await teacher.post(`${path}/share`, { data: { code, expires_at: null } }));
    const sharedPath = `/api/share/${share.token}`;
    await success(await student.post(`${sharedPath}/verify`, { data: { code } }));
    const shared = async () => success<ShareView>(await student.get(sharedPath));
    await success(await student.post(`${sharedPath}/comments`, { data: {
      target_type: "plan", target_id: initialPlan.id, body: "上课反馈样例",
    } }));
    const original = await shared();
    const preview = `/workspace/students/${id}/preview?assessment=${initialId}`;
    await page.goto(preview);
    await page.getByRole("button", { name: "发起复评", exact: true }).click();
    await expect(page.getByRole("heading", { name: "照片分析授权" })).toBeVisible();
    expect(await directoryEntry()).toMatchObject({ status: "training", pending_assessment: null, progress: { completed_sessions: 3 } });
    const emptyReview = (await detail()).assessments.find((entry) => entry.kind === "review")!;
    const reviewPath = `/api/assessments/${emptyReview.id}`;
    const reviewInput = { ...emptyReview.input_data, comparison_id: initialId };
    await success(await teacher.patch(reviewPath, { data: { ...reviewInput, feedback: "练习后轻松" } }));
    expect((await directoryEntry())?.status).toBe("reassess");
    await success(await teacher.patch(reviewPath, { data: reviewInput }));
    expect((await directoryEntry())?.status).toBe("training");
    await success(await progress(24));
    expect((await directoryEntry())?.status).toBe("reassess");
    await success(await progress(3));
    expect((await directoryEntry())?.status).toBe("training");

    const restart = { kind: "initial", restart_from_id: initialId } as const;
    for (const [api, expected] of [[admin, 403], [other, 404], [student, 401]] as const) {
      expect((await api.post(`${path}/assessments`, { data: restart })).status()).toBe(expected);
    }
    await success(await teacher.patch(`${path}/archive`, { data: { archived: true } }));
    expect((await teacher.post(`${path}/assessments`, { data: restart })).status()).toBe(409);
    await success(await teacher.patch(`${path}/archive`, { data: { archived: false } }));
    await page.getByRole("link", { name: "返回初评报告" }).click();
    await expect(page).toHaveURL(preview);
    await expect(page.getByRole("button", { name: "发起复评", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 760 });
    await expect(page.getByRole("button", { name: "重新初评", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByRole("button", { name: "重新初评", exact: true }).click();
    await expect(page.getByRole("heading", { name: "会员身体信息", exact: true })).toBeVisible();
    await expect(page.locator("header").getByText("重新初评", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "返回评估报告" }).click();
    await expect(page).toHaveURL(preview);
    await page.getByRole("button", { name: "继续初评", exact: true }).click();
    await expect(page.getByLabel("学生已同意使用照片进行 AI 评估", { exact: true })).not.toBeChecked();
    const replacementId = await create(restart);
    expect(replacementId).not.toBe(initialId);
    expect(new URL(page.url()).pathname).toBe(`/workspace/students/${id}/intake/${replacementId}`);
    const initials = (await detail()).assessments.filter((item) => item.kind === "initial");
    expect(initials).toHaveLength(2);
    const replacement = initials.find((item) => item.id === replacementId)!;
    expect(replacement).toMatchObject({ input_data: { ...input, consent: false }, published: false, analysis_result: null, task: null });
    expect(replacement.photos).toHaveLength(3);
    for (const photo of replacement.photos) {
      const prior = original.assessments[0].photos.find((item) => item.view === photo.view)!;
      expect(photo.side).toBe(prior.side);
      expect(photo.id).not.toBe(prior.id);
      expect((await student.get(`/api/photos/${photo.id}`)).status()).toBe(404);
      const copy = await teacher.get(`/api/photos/${photo.id}`);
      const source = await student.get(`/api/photos/${prior.id}`);
      expect([copy.status(), source.status()]).toEqual([200, 200]);
      expect(await copy.body()).toEqual(await source.body());
    }
    expect((await generate(replacementId)).status()).toBe(422);
    const newFront = await upload(replacementId, "front", "#123abc");
    await success(await teacher.patch(`/api/assessments/${replacementId}`, { data: { ...input, weight_kg: 61 } }));
    const replacementPlan = await analyze(replacementId);
    expect(replacementPlan.stage).toBe(1);
    expect(await shared()).toEqual(original);
    await success(await progress(5));
    await publish(replacementPlan);
    expect(await directoryEntry()).toMatchObject({ status: "training", progress: { completed_sessions: 5, total_sessions: 24 } });
    const current = await shared();
    expect(current.plans).toMatchObject([{ id: replacementPlan.id, assessment_id: replacementId }]);
    // 发布新初评后旧初评整体删除，留言改挂到新初评，沿用的照片仍可读取
    expect(current.comments).toMatchObject([{ target_type: "assessment", target_id: replacementId, body: "上课反馈样例" }]);
    expect(current.assessments.find((item) => item.id === initialId)).toBeUndefined();
    expect(current.assessments.find((item) => item.id === replacementId)?.metrics?.weight_kg).toBe(61);
    expect((await detail()).assessments.filter((item) => item.kind === "initial").map((item) => item.id)).toEqual([replacementId]);
    for (const prior of original.assessments[0].photos) {
      expect((await teacher.get(`/api/photos/${prior.id}`)).status()).toBe(404);
    }
    const kept = (await detail()).assessments.find((item) => item.id === replacementId)!.photos;
    expect(kept.map((photo) => photo.view).sort()).toEqual(["back", "front", "side"]);
    expect(kept.find((photo) => photo.view === "front")?.id).toBe(newFront);
    for (const photo of kept) expect((await student.get(`/api/photos/${photo.id}`)).status()).toBe(200);
    expect((await teacher.post(`${path}/assessments`, { data: restart })).status()).toBe(409);

    const reviewId = await create({ kind: "review" });
    expect(reviewId).toBe(emptyReview.id);
    expect((await teacher.patch(reviewPath, { data: reviewInput })).status()).toBe(409);
    const review = (await detail()).assessments.find((entry) => entry.id === reviewId)!;
    expect(review).toMatchObject({ comparison_id: replacementId, input_data: { weight_kg: 61, consent: false } });
    const front = await upload(reviewId, "front", "#89abcd");
    expect((await directoryEntry())?.status).toBe("reassess");
    const back = await upload(reviewId, "back", "#cdef12");
    const side = await upload(reviewId, "side", "#ef1234");
    await success(await teacher.patch(`/api/assessments/${reviewId}`, { data: {
      ...review.input_data, consent: true, confirm_review_consent: true, review_consent_photo_ids: [front, back, side],
    } }));
    const reviewPlan = await analyze(reviewId);
    expect(reviewPlan.stage).toBe(2);
    expect((await directoryEntry())?.recent_assessment?.id).toBe(reviewId);
    expect((await detail()).assessments.find((item) => item.id === reviewId)?.source_plan_id).toBe(replacementPlan.id);
    const report = await success<ShareView>(await teacher.get(`${path}/report-preview`));
    const comparison = report.assessments.find((item) => item.id === reviewId)!;
    expect(comparison.comparison_id).toBe(replacementId);
    expect(comparison.photo_comparisons.find((pair) => pair.current.id === front)?.previous.id).toBe(newFront);
    const lateRestart = { kind: "initial", restart_from_id: replacementId };
    expect((await teacher.post(`${path}/assessments`, { data: lateRestart })).status()).toBe(409);
    await publish(reviewPlan);
    expect((await teacher.post(`${path}/assessments`, { data: lateRestart })).status()).toBe(409);
  } finally {
    await admin.patch("/api/settings", { data: { values: { openai_base_url: null, openai_api_key: null, openai_model: null } } });
    await Promise.all([student.dispose(), other.dispose(), new Promise<void>((resolve) => model.close(() => resolve()))]);
  }
});
