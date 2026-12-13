import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { modelTextOutput, sendModelStream } from "../src/server/evaluation/model-sse-fixture";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import sharp from "sharp";
import { blankAssessment, type Plan } from "../src/lib/contracts";
import { acceptedCycle, cycleGate, cycleOutline, cyclePhase, cycleStatus, finishCycle, generateCycle, savedCycle } from "./cycle-fixture";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), "Staff sign-in").toBeTruthy();
}

async function makePhotoBlob(color: string) {
  return sharp({
    create: { width: 80, height: 120, channels: 3, background: color },
  }).png().toBuffer();
}

test("security boundaries, plan replacement progress, profile phone preservation, and UI flows", async ({ playwright, browser, baseURL }) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || !baseURL) {
    throw new Error("Provide the isolated E2E environment");
  }

  const stamp = randomUUID().slice(0, 8);
  const password = `Pw-${randomUUID()}`;
  const teacherAEmail = `sec-a-${stamp}@example.test`;
  const teacherBEmail = `sec-b-${stamp}@example.test`;

  const cycle = {
    recommended_min: 24,
    recommended_max: 36,
    weekly_lessons: 3,
    phases: [
      { title: "适应期", guidance: "建立呼吸配合", target: "找到舒适区间", milestone: "适应", weekly_action: "每周复核肩颈感受", daily_action: "每天坐姿自然呼吸三轮" },
      { title: "强化期", guidance: "稳定核心控制", target: "巩固姿势", milestone: "强化", weekly_action: "每周试练轻支撑", daily_action: "每天练习小幅开合三次" },
      { title: "整合期", guidance: "迁移日常活动", target: "站姿自然", milestone: "整合", weekly_action: "每周巩固抬臂控制", daily_action: "每天慢放手臂三次" },
      { title: "巩固期", guidance: "复拍对照巩固", target: "稳定保持", milestone: "巩固", weekly_action: "每周自主选择动作组合", daily_action: "每天温习熟悉的短串联" },
    ],
  };

  let holdOutline: Promise<void> | undefined;
  let invalidOutline = false;
  let outlineCount = 0;
  let phaseCount = 0;
  const mockOpenAI = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const formatName = body?.text?.format?.name;
    let value: unknown;
    if (formatName === "color_probe") {
      value = { color: "red" };
    } else if (formatName === "yoga_cycle_outline") {
      outlineCount++;
      await holdOutline;
      const { total_sessions: total } = JSON.parse(body.input[0].content[0].text) as { total_sessions: number };
      const c1 = Math.max(1, Math.round(total * 0.1875));
      const c2 = Math.max(1, Math.round(total * 0.375));
      const c3 = Math.max(1, Math.round(total * 0.3125));
      const counts = [c1, c2, c3, Math.max(1, total - c1 - c2 - c3)];
      if (invalidOutline) counts[0]++;
      value = cycleOutline(
        "稳肩带 · 立核心",
        cycle.phases.map((phase, idx) => ({ ...phase, lessons: counts[idx] })),
        [Math.round(total / 3), Math.round(total * 2 / 3), total].map((lesson) =>
          ({ lesson, views: "正面 + 侧面", focus: "观察肩线对比" })),
      );
    } else if (formatName === "yoga_cycle_expand_1") {
      phaseCount++;
      const [number] = JSON.parse(body.input[0].content[0].text).assigned_phases;
      const idx = number - 1;
      const phase = cycle.phases[idx];
      value = cyclePhase(number, {
        ...phase,
        sample_class: {
          duration_minutes: 60,
          blocks: [
            { title: "准备", minutes: 5, instruction: "坐姿自然呼吸三轮。" },
            { title: "瑜伽体式", minutes: 10, instruction: ["坐姿猫牛式四轮。", "扶墙山式开合双臂三次。", "山式接舒适上举三次。", "扶椅半拜日式两轮。"][idx] },
            { title: "普拉提练习", minutes: 20, instruction: ["仰卧滑动脚跟每侧三次。", "垫上侧卧开书式每侧三次。", "仰卧双臂画圈三次。", "手臂抬落配合脚跟滑动每侧三次。"][idx] },
            { title: "课堂复核", minutes: 15, instruction: phase.guidance },
            { title: "休息", minutes: 10, instruction: "屈膝仰卧放松，分段休息。" },
          ],
          simplification: "缩小幅度，若仍不适就停止练习。",
          progression: ["呼吸自然后增加支撑练习。", "可稳定支撑后再上举。", "上举舒适后练习串联。", "能独立完成后与老师复核。"][idx],
        },
      });
    } else {
      value = {
          mismatched_views: [],
          analysis_result: {
            summary: "合成评估结论。",
            observations: [{
              title: "站姿调整",
              text: "双肩轻微高低差。",
              impact: "久坐后肩颈易累。",
              evidence: "正面照片肩峰连线参考。",
              source: "photo",
              view: "front",
              comparable: true,
              severity: "mild",
              measure: null,
              reference: null,
            }],
            highlights: ["双脚支撑均匀。"],
            details: {
              grade: "B",
              status: "站姿轻微不对称。",
              priority: "先建立核心与肩带稳定。",
              daily_impact: "久坐后肩颈易累。",
              outlook: "改善空间大 · 早期易纠正",
              chain: [{ text: "肩带代偿带动上背紧张。", evidence: "正面照片肩峰轻度不等高。" }],
              causes: [{ text: "日常伏案久坐较多。", evidence: "正面双肩轻微高低差。" }],
              risks: [{ text: "负荷增加时肩颈疲劳可能更明显。", evidence: "当前记录提示久坐后肩颈易累。" }],
              risk_advice: "建议先建立核心稳定与沉肩发力习惯。",
              priorities: [{ title: "肩带稳定", note: "练习中减少耸肩" }],
            },
            review_notes: ["正面机位略有倾斜。"],
            posture_metrics: [],
            photo_marks: [],
          },
          plan: {
            goals: ["体态调整"],
            expected_at: null,
            rationale: "渐进建立肩带与核心控制。",
            focus: "稳肩带 · 立核心",
            cycle_recommendation: {
              recommended_min: cycle.recommended_min,
              recommended_max: cycle.recommended_max,
              weekly_lessons: cycle.weekly_lessons,
            },
            training_directions: [
              { title: "肩带放松", target: "减少耸肩", guidance: "呼气时沉肩下压。" },
              { title: "核心稳定", target: "减少骨盆代偿", guidance: "保持呼吸与腹壁收束。" },
            ],
            nutrition: {
              basis: "均衡饮食。",
              daily_kcal: null,
              macros: [],
              hydration: "每日饮水约 1600 ml。",
              weight_goal: null,
              meals: [
                { label: "早餐", suggestion: "燕麦鸡蛋配牛奶", alternative: "全麦吐司配豆浆" },
                { label: "午餐", suggestion: "清蒸鱼配杂粮", alternative: "豆腐配糙米" },
                { label: "晚餐", suggestion: "鸡胸肉配时蔬", alternative: "虾仁配西兰花" },
              ],
              training_day: "训练后补水。",
            },
            recovery: {
              basis: "保证充足睡眠。",
              sleep_hours: "7–8 小时",
              positions: [{ title: "仰卧放松", text: "膝下垫枕减轻腰部压力。" }],
              routine: "睡前保持平静呼吸。",
              steps: [
                { label: "晨起", action: "轻柔伸展脊柱" },
                { label: "日间", action: "每小时起身活动 3 分钟" },
                { label: "课后", action: "及时补充温水" },
                { label: "睡前", action: "腹式呼吸 5 分钟" },
              ],
              review: "每周回顾体感。",
            },
          },
        };
    }
    sendModelStream(res, { id: `resp_${randomUUID()}`, output: modelTextOutput(value) });
  });
  await new Promise<void>((resolve) => mockOpenAI.listen(0, "127.0.0.1", resolve));
  const gateway = `http://127.0.0.1:${(mockOpenAI.address() as AddressInfo).port}/v1`;

  const admin = await playwright.request.newContext({ baseURL });
  const teacherA = await playwright.request.newContext({ baseURL });
  const teacherB = await playwright.request.newContext({ baseURL });
  const studentACtx = await playwright.request.newContext({ baseURL });
  const guestCtx = await playwright.request.newContext({ baseURL });

  try {
    await signIn(admin, adminEmail, adminPassword);
    await success(await admin.post("/api/teachers", { data: { email: teacherAEmail, name: `安全甲 ${stamp}`, password } }));
    await success(await admin.post("/api/teachers", { data: { email: teacherBEmail, name: `安全乙 ${stamp}`, password } }));
    await signIn(teacherA, teacherAEmail, password);
    await signIn(teacherB, teacherBEmail, password);

    // 1. Settings SSRF & Origin-Change Exfiltration Guards
    await success(await admin.patch("/api/settings", {
      data: { values: { openai_base_url: gateway, openai_api_key: "sec-key-only", openai_model: "sec-model" } },
    }));
    const exfilProbe = await admin.post("/api/settings/test", {
      data: { service: "openai", values: { openai_base_url: "https://evil.example/v1" } },
    });
    expect(exfilProbe.status()).toBe(400);
    const exfilSave = await admin.patch("/api/settings", {
      data: { values: { openai_base_url: "https://evil.example/v1" } },
    });
    expect(exfilSave.status()).toBe(400);
    const ssrfMeta = await admin.patch("/api/settings", {
      data: { values: { openai_base_url: "http://169.254.169.254/latest/meta-data", openai_api_key: "k" } },
    });
    expect(ssrfMeta.status()).toBe(400);

    // 2. Create Student A (under Teacher A) & Student B (under Teacher B)
    const { student: studentA } = await success<{ student: { id: string } }>(
      await teacherA.post("/api/students", { data: { name: `甲会员 ${stamp}`, phone: "13800138999" } }),
    );
    const { student: studentB } = await success<{ student: { id: string } }>(
      await teacherB.post("/api/students", { data: { name: `乙会员 ${stamp}` } }),
    );

    async function completeAndPublish(api: APIRequestContext, student_id: string) {
      const { assessment } = await success<{ assessment: { id: string } }>(
        await api.post(`/api/students/${student_id}/assessments`, { data: { kind: "initial" } }),
      );
      await success(await api.patch(`/api/assessments/${assessment.id}`, {
        data: { ...blankAssessment, age: 30, gender: "female", height_cm: 165, weight_kg: 58, consent: true, goals: ["体态调整"] },
      }));
      for (const view of ["front", "back", "side"] as const) {
        const png = await makePhotoBlob({ front: "#245238", back: "#623147", side: "#127d8a" }[view]);
        const photoRes = await api.post(`/api/assessments/${assessment.id}/photos`, { multipart: {
          view,
          ...(view === "side" ? { side: "left" } : {}),
          file: { name: `${view}.png`, mimeType: "image/png", buffer: png },
        } });
        expect(photoRes.status()).toBe(201);
      }
      await success(await api.post(`/api/assessments/${assessment.id}/generate`, { data: { request_id: randomUUID() } }));
      await expect.poll(async () => {
        const d = await success<{ assessments: { id: string; task: { status: string } | null }[] }>(await api.get(`/api/students/${student_id}`));
        return d.assessments.find((a) => a.id === assessment.id)?.task?.status;
      }, { timeout: 25_000, intervals: [300, 600, 1000] }).toBe("succeeded");

      const detail = await success<{
        plans: Plan[];
        assessments: { id: string; photos: { id: string }[] }[];
      }>(await api.get(`/api/students/${student_id}`));
      const plan = detail.plans.find((entry) => entry.status === "draft" && entry.assessment_id === assessment.id);
      if (!plan) throw new Error("No draft for the completed assessment");
      expect((await api.post(`/api/plans/${plan.id}/publish`, { data: { revision: plan.revision } })).status()).toBe(409);
      const cycledPlan = await generateCycle(api, student_id, plan, 24);
      expect(cycledPlan.content.cycle?.phases.reduce((sum, p) => sum + (p.lessons ?? 0), 0)).toBe(24);
      const directory = await success<{ students: { id: string; status: string; progress: unknown }[] }>(await api.get("/api/students"));
      expect(directory.students.find(({ id }) => id === student_id)).toMatchObject({ status: "pending-plan", progress: null });
      // Stale revision must be rejected with 409
      const staleCycle = await api.post(`/api/plans/${plan.id}/cycle`, { data: { revision: plan.revision, total_sessions: 36 } });
      expect(staleCycle.status()).toBe(409);
      expect((await api.post(`/api/plans/${plan.id}/publish`, {
        data: { revision: cycledPlan.revision, total_sessions: 36 },
      })).status()).toBe(409);

      const { plan: published } = await success<{ plan: Plan }>(
        await api.post(`/api/plans/${plan.id}/publish`, { data: { revision: cycledPlan.revision } }),
      );
      expect(published.status).toBe("published");
      expect(published.revision).toBe(cycledPlan.revision + 1);
      expect((await api.post(`/api/plans/${plan.id}/publish`, { data: { revision: cycledPlan.revision } })).status()).toBe(200);
      expect((await api.post(`/api/plans/${plan.id}/cycle`, {
        data: { revision: cycledPlan.revision, total_sessions: 36 },
      })).status()).toBe(409);
      expect((await api.post(`/api/plans/${plan.id}/revise`)).status()).toBe(404);
      return { plan: published, photoId: detail.assessments[0].photos[0].id };
    }

    const resA = await completeAndPublish(teacherA, studentA.id);
    const resB = await completeAndPublish(teacherB, studentB.id);
    const regenerate = (api: APIRequestContext, plan: Plan, total = 24) => api.post(`/api/plans/${plan.id}/cycle`, {
      data: { revision: plan.revision, total_sessions: total },
    });

    async function inPreview<T>(api: APIRequestContext, studentId: string, run: (page: Page) => Promise<T>) {
      const context = await browser.newContext({ storageState: await api.storageState() });
      try {
        const page = await context.newPage();
        await page.goto(`/workspace/students/${studentId}/preview`);
        await expect(page.getByRole("spinbutton", { name: "设定训练节数" })).toBeEnabled({ timeout: 15_000 });
        return await run(page);
      } finally {
        await context.close();
      }
    }

    const archivePath = `/api/students/${studentB.id}/archive`;
    const cyclePath = `/api/plans/${resB.plan.id}/cycle`;
    const priorPhases = phaseCount;
    const rejected = await test.step("a conflicting tab follows the active count and keeps its retry action", () =>
      inPreview(teacherB, studentB.id, async (page) => {
        const total = page.getByRole("spinbutton", { name: "设定训练节数" });
        const progress = page.getByRole("region", { name: "训练方案生成进度" });
        await total.fill("60");
        const gate = cycleGate();
        invalidOutline = true;
        holdOutline = gate.promise;
        try {
          const task = await acceptedCycle(await regenerate(teacherB, resB.plan, 48));
          const conflict = page.waitForResponse((r) => r.url().endsWith(cyclePath) && r.request().method() === "POST");
          await page.getByRole("button", { name: "重新生成方案", exact: true }).click();
          expect((await conflict).status()).toBe(409);
          await expect(progress).toContainText("48 节方案");
          await expect(total).toHaveValue("48");
          gate.release();
          const failed = await finishCycle(teacherB, task);
          await expect(progress.getByRole("button", { name: "重试生成大纲" })).toBeEnabled({ timeout: 15_000 });
          await expect(total).toHaveValue("48");
          await expect(page.getByText(/已有正在生成的训练方案/)).toHaveCount(0);
          return failed;
        } finally {
          gate.release();
          holdOutline = undefined;
          invalidOutline = false;
        }
      }));
    expect(rejected).toMatchObject({
      status: "failed", outline_ready: false, result_plan_id: null, error_message: expect.stringContaining("合计 49 节"),
    });
    expect(rejected.phases.map(({ status }) => status)).toEqual(Array(4).fill("pending"));
    expect(phaseCount).toBe(priorPhases);

    // Even restoring the student before the model replies cannot revive an invalidated attempt.
    const archiveGate = cycleGate();
    const priorOutlines = outlineCount;
    holdOutline = archiveGate.promise;
    try {
      await test.step("an undelivered retry can be resent manually using its original request id", () =>
        inPreview(teacherB, studentB.id, async (page) => {
          const submissions: { request_id: string; retry_task_id: string; total_sessions: number }[] = [];
          await page.route(`**${cyclePath}`, (route) => {
            if (route.request().method() === "POST") {
              submissions.push(route.request().postDataJSON());
              if (submissions.length === 1) return route.abort();
            }
            return route.continue();
          });
          await page.getByRole("button", { name: "重试生成大纲" }).click();
          const resend = page.getByRole("button", { name: "再次提交本次请求" });
          await expect(resend).toBeEnabled({ timeout: 20_000 });
          expect(submissions).toHaveLength(1);
          expect(submissions[0]).toMatchObject({ request_id: expect.any(String), retry_task_id: rejected.id, total_sessions: 48 });
          const accepted = page.waitForResponse((r) => r.url().endsWith(cyclePath) && r.request().method() === "POST");
          await resend.click();
          const response = await accepted;
          expect(response.status()).toBe(202);
          expect(submissions).toEqual([submissions[0], submissions[0]]);
          const { task } = await response.json();
          expect(task.id).not.toBe(rejected.id);
          expect(task.request_id).toBe(submissions[0].request_id);
        }));
      await expect.poll(() => outlineCount, { timeout: 15_000 }).toBe(priorOutlines + 1);
      await success(await teacherB.patch(archivePath, { data: { archived: true } }));
      expect(await success(await teacherB.get(cyclePath))).toEqual({ task: null });
      expect((await teacherB.get(`/api/students/${studentB.id}/report-preview`)).status()).toBe(200);
      expect((await teacherB.post(`/api/students/${studentB.id}/assessments`, { data: { kind: "review" } })).status()).toBe(409);
      expect((await regenerate(teacherB, resB.plan)).status()).toBe(409);
      await success(await teacherB.patch(archivePath, { data: { archived: false } }));
    } finally {
      archiveGate.release();
      holdOutline = undefined;
    }

    // 3. RBAC Matrix: Admin read-only 403, Teacher admin-API 403, Cross-teacher 404
    expect((await teacherA.get("/api/admin/overview")).status()).toBe(403);
    expect((await teacherA.get("/api/teachers")).status()).toBe(403);
    expect((await admin.post("/api/students", { data: { name: "x" } })).status()).toBe(403);
    expect((await admin.patch(`/api/students/${studentA.id}`, { data: { name: "y" } })).status()).toBe(403);
    const progressPath = `/api/students/${studentA.id}/progress`;
    expect((await admin.patch(progressPath, { data: { plan_id: resA.plan.id, completed_sessions: 1 } })).status()).toBe(403);
    expect((await regenerate(admin, resA.plan)).status()).toBe(403);
    expect((await admin.post(`/api/students/${studentA.id}/share`, { data: { code: "123456", expires_at: null } })).status()).toBe(403);
    expect((await teacherB.get(`/api/students/${studentA.id}`)).status()).toBe(404);
    expect((await teacherB.get(`/api/students/${studentA.id}/report-preview`)).status()).toBe(404);
    expect((await regenerate(teacherB, resA.plan)).status()).toBe(404);

    // 4. Same-stage regeneration carries forward progress as of publication.
    expect((await teacherA.patch(progressPath, {
      data: { plan_id: resA.plan.id, total_sessions: 36, completed_sessions: 10 },
    })).status()).toBe(400);
    await success(await teacherA.patch(progressPath, {
      data: { plan_id: resA.plan.id, completed_sessions: 10 },
    }));
    // Requests from two open tabs cannot create two replacement drafts.
    const gate = cycleGate();
    holdOutline = gate.promise;
    const concurrent = await Promise.all([regenerate(teacherA, resA.plan), regenerate(teacherA, resA.plan)])
      .finally(() => { gate.release(); holdOutline = undefined; });
    const [first, duplicate] = await Promise.all(concurrent.map(acceptedCycle));
    expect(duplicate.id).toBe(first.id);
    const draftP2 = await savedCycle(teacherA, studentA.id, first);
    expect(phaseCount).toBe(priorPhases + 4);
    expect((await success<{ plans: Plan[] }>(await teacherB.get(`/api/students/${studentB.id}`))).plans)
      .toEqual([expect.objectContaining({ id: resB.plan.id, status: "published" })]);
    expect(draftP2.status).toBe("draft");
    expect(draftP2.id).not.toBe(resA.plan.id);
    expect(draftP2.assessment_id).toBe(resA.plan.assessment_id);
    expect((await regenerate(teacherA, resA.plan)).status()).toBe(409);
    expect((await teacherA.patch(progressPath, {
      data: { plan_id: draftP2.id, completed_sessions: 10 },
    })).status()).toBe(409);

    expect(draftP2.content.cycle?.phases[0].sample_class?.duration_minutes).toBe(60);
    expect(draftP2.content.cycle).toEqual(resA.plan.content.cycle);
    const { goals, training_directions, expected_at, nutrition, recovery } = draftP2.content;
    const { plan: editedP2 } = await success<{ plan: Plan }>(
      await teacherA.patch(`/api/plans/${draftP2.id}`, {
        data: {
          revision: draftP2.revision,
          content: { goals, training_directions, expected_at, nutrition, recovery, rationale: "老师更新了训练总体思路。" },
        },
      }),
    );
    expect(editedP2.content.cycle).toBeUndefined();
    expect(await success(await teacherA.get(`/api/plans/${resA.plan.id}/cycle`))).toEqual({ task: null });
    expect((await teacherA.post(`/api/plans/${editedP2.id}/publish`, { data: { revision: editedP2.revision } })).status()).toBe(409);
    const plannedP2 = await test.step("recover a lost submission after the first read sees no committed job", () =>
      inPreview(teacherA, studentA.id, async (page) => {
        const path = `/api/plans/${editedP2.id}/cycle`;
        const report = `/api/students/${studentA.id}/report-preview`;
        const empty = await teacherA.get(path);
        expect(await success(empty)).toEqual({ task: null });
        const previous = await teacherA.get(report);
        const submitted: string[] = [];
        let reads = 0;
        // Replay the pre-commit snapshots until the second poll, without timing a database lock.
        await page.route(`**${report}`, (route) => reads === 1 ? route.fulfill({ response: previous }) : route.continue());
        await page.route(`**${path}`, async (route) => {
          if (route.request().method() === "POST") {
            submitted.push(route.request().postDataJSON().request_id);
            await acceptedCycle(await route.fetch());
            return route.abort();
          }
          if (++reads === 1) return route.fulfill({ response: empty });
          return route.continue();
        });
        await page.getByRole("spinbutton", { name: "设定训练节数" }).fill("36");
        await page.getByRole("button", { name: "生成规划方案", exact: true }).click();
        await expect(page.getByText("已按 36 节生成并保存详细方案。", { exact: true })).toBeVisible({ timeout: 25_000 });
        expect(submitted).toEqual([expect.any(String)]);
        expect(reads).toBeGreaterThanOrEqual(2);
        const task = await cycleStatus(teacherA, editedP2.id);
        expect(task).toMatchObject({ request_id: submitted[0], total_sessions: 36 });
        return savedCycle(teacherA, studentA.id, task);
      }));
    const advanced = await success<{ progress: { total_sessions: number; completed_sessions: number } }>(
      await teacherA.patch(progressPath, { data: { plan_id: resA.plan.id, completed_sessions: 12 } }),
    );
    expect(advanced.progress).toEqual({ total_sessions: 24, completed_sessions: 12 });
    expect((await teacherA.patch(progressPath, {
      data: { plan_id: resA.plan.id, completed_sessions: 25 },
    })).status()).toBe(422);

    // Stale plan revision -> 409
    expect((await teacherA.post(`/api/plans/${draftP2.id}/publish`, { data: { revision: 99 } })).status()).toBe(409);

    await success(await teacherA.post(`/api/plans/${draftP2.id}/publish`, { data: { revision: plannedP2.revision } }));
    const dirA = await success<{ students: { id: string; status: string; progress: { total_sessions: number; completed_sessions: number } | null }[] }>(
      await teacherA.get("/api/students"),
    );
    expect(dirA.students.find((entry) => entry.id === studentA.id)).toMatchObject({
      status: "training",
      progress: { total_sessions: 36, completed_sessions: 12 },
    });
    // A retired plan cannot be regenerated or used to change current progress.
    expect((await regenerate(teacherA, resA.plan)).status()).toBe(404);
    expect((await teacherA.patch(progressPath, {
      data: { plan_id: resA.plan.id, completed_sessions: 13 },
    })).status()).toBe(409);
    const progressB = `/api/students/${studentB.id}/progress`;
    await success(await teacherB.patch(progressB, { data: { plan_id: resB.plan.id, completed_sessions: 18 } }));
    const shortened = await test.step("a delayed comment refresh cannot erase a newly accepted cycle", () =>
      inPreview(teacherB, studentB.id, async (page) => {
        const snapshot = cycleGate();
        const outline = cycleGate();
        const report = `**/api/students/${studentB.id}/report-preview`;
        const total = page.getByRole("spinbutton", { name: "设定训练节数" });
        const progress = page.getByRole("region", { name: "训练方案生成进度" });
        let captured = false;
        await page.route(report, async (route) => {
          const response = await route.fetch();
          captured = true;
          await snapshot.promise;
          return route.fulfill({ response });
        });
        holdOutline = outline.promise;
        try {
          await page.getByLabel("回复会员上课反馈或调整建议").fill("下一节先复核站姿。");
          await page.getByRole("button", { name: "发布回复" }).click();
          await expect.poll(() => captured).toBe(true);
          await total.fill("12");
          await page.getByRole("button", { name: "重新生成方案", exact: true }).click();
          await expect(progress).toContainText("正在生成四阶段大纲", { timeout: 15_000 });
          snapshot.release();
          await expect(page.getByText("回复已发送。", { exact: true })).toBeVisible();
          await page.unroute(report);
          await expect(progress).toContainText("12 节方案");
          await expect(total).toBeDisabled();
          outline.release();
          await expect(page.getByText("已按 12 节生成并保存详细方案。", { exact: true })).toBeVisible({ timeout: 25_000 });
          return savedCycle(teacherB, studentB.id, await cycleStatus(teacherB, resB.plan.id));
        } finally {
          snapshot.release();
          outline.release();
          holdOutline = undefined;
        }
      }));
    await success(await teacherB.post(`/api/plans/${shortened.id}/publish`, { data: { revision: shortened.revision } }));
    const dirB = await success<typeof dirA>(await teacherB.get("/api/students"));
    expect(dirB.students.find(({ id }) => id === studentB.id)?.progress).toEqual({ total_sessions: 12, completed_sessions: 12 });

    // 5. Cross-student share isolation + 429 PIN rate limiting
    const { share: shareA } = await success<{ share: { token: string } }>(
      await teacherA.post(`/api/students/${studentA.id}/share`, { data: { code: "112233", expires_at: null } }),
    );
    const { share: shareB } = await success<{ share: { token: string } }>(
      await teacherB.post(`/api/students/${studentB.id}/share`, { data: { code: "445566", expires_at: null } }),
    );
    await success(await studentACtx.post(`/api/share/${shareA.token}/verify`, { data: { code: "112233", remember_me: true } }));
    expect((await studentACtx.get(`/api/share/${shareA.token}`)).status()).toBe(200);
    expect((await studentACtx.get(`/api/photos/${resA.photoId}`)).status()).toBe(200);
    // Cross-student blocked:
    expect((await studentACtx.get(`/api/share/${shareB.token}`)).status()).toBe(401);
    expect((await studentACtx.get(`/api/photos/${resB.photoId}`)).status()).toBe(404);
    expect((await studentACtx.post(`/api/share/${shareA.token}/comments`, {
      data: { target_type: "plan", target_id: shortened.id, body: "cross-tenant" },
    })).status()).toBe(404);

    // Each verified link keeps its own report and photo access on the same browser.
    await success(await studentACtx.post(`/api/share/${shareB.token}/verify`, { data: { code: "445566", remember_me: true } }));
    expect((await studentACtx.get(`/api/share/${shareA.token}`)).status()).toBe(200);
    expect((await studentACtx.get(`/api/photos/${resA.photoId}`)).status()).toBe(200);
    expect((await studentACtx.get(`/api/share/${shareB.token}`)).status()).toBe(200);
    expect((await studentACtx.get(`/api/photos/${resB.photoId}`)).status()).toBe(200);
    await success(await teacherA.delete(`/api/students/${studentA.id}/share`));
    expect((await studentACtx.get(`/api/share/${shareA.token}`)).status()).toBe(410);
    expect((await studentACtx.get(`/api/photos/${resA.photoId}`)).status()).toBe(404);
    expect((await studentACtx.get(`/api/share/${shareB.token}`)).status()).toBe(200);
    expect((await studentACtx.get(`/api/photos/${resB.photoId}`)).status()).toBe(200);

    // Brute-force PIN lockout (8 fails -> 401, 9th -> 429)
    for (let i = 0; i < 8; i++) {
      expect((await guestCtx.post(`/api/share/${shareB.token}/verify`, { data: { code: "000000" } })).status()).toBe(401);
    }
    expect((await guestCtx.post(`/api/share/${shareB.token}/verify`, { data: { code: "000000" } })).status()).toBe(429);

    // 6. Record a lesson through the directory, then verify fresh consent in the review form.
    const teacherBrowser = await browser.newContext({ storageState: await teacherA.storageState() });
    try {
      const page = await teacherBrowser.newPage();
      await page.goto("/workspace");
      await page.getByRole("button", { name: `更新甲会员 ${stamp}的课程进度`, exact: true }).click();
      const progressDialog = page.getByRole("dialog", { name: "更新课程进度", exact: true });
      const courseTotal = progressDialog.getByLabel("课程总节数", { exact: true });
      await expect(courseTotal).toHaveValue("36");
      await expect(courseTotal).not.toBeEditable();
      await progressDialog.getByLabel("已完成节数", { exact: true }).fill("13");
      const progressSaved = page.waitForResponse((response) =>
        response.url().endsWith(progressPath) && response.request().method() === "PATCH");
      await progressDialog.getByRole("button", { name: "保存进度", exact: true }).click();
      const progressResponse = await progressSaved;
      expect(progressResponse.request().postDataJSON()).toEqual({ plan_id: draftP2.id, completed_sessions: 13 });
      expect(progressResponse.ok()).toBe(true);
      await expect(progressDialog).toBeHidden();

      const { assessment: reviewAssessment } = await success<{ assessment: { id: string } }>(
        await teacherA.post(`/api/students/${studentA.id}/assessments`, { data: { kind: "review" } }),
      );
      await page.goto(`/workspace/students/${studentA.id}/intake/${reviewAssessment.id}`);
      await expect(page.getByRole("heading", { name: /阶段复测录入/ })).toBeVisible();
      const consent = page.getByRole("checkbox", { name: /学生已同意使用照片进行 AI 评估/ });
      await expect(consent).toBeDisabled();
      await expect(consent).toBeVisible();
      await expect(consent).not.toBeChecked();
    } finally {
      await teacherBrowser.close();
    }
  } finally {
    await Promise.all([
      admin.dispose(),
      teacherA.dispose(),
      teacherB.dispose(),
      studentACtx.dispose(),
      guestCtx.dispose(),
      new Promise<void>((resolve, reject) => mockOpenAI.close((err) => (err ? reject(err) : resolve()))),
    ]);
  }
});

test("server-side auth redirect, phone-preserving profile edit, and settings UI guard", async ({ playwright, browser, baseURL }) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || !baseURL) {
    throw new Error("Provide the isolated E2E environment");
  }

  const stamp = randomUUID().slice(0, 8);
  const password = `Pw-${randomUUID()}`;
  const teacherEmail = `ui-sec-${stamp}@example.test`;
  const admin = await playwright.request.newContext({ baseURL });
  const teacher = await playwright.request.newContext({ baseURL });

  try {
    await signIn(admin, adminEmail, adminPassword);
    await success(await admin.post("/api/teachers", { data: { email: teacherEmail, name: `资料教练 ${stamp}`, password } }));
    await signIn(teacher, teacherEmail, password);
    await success(await teacher.post("/api/students", { data: { name: `保留号 ${stamp}`, phone: "13800138999" } }));

    const unauthContext = await browser.newContext();
    try {
      const unauthPage = await unauthContext.newPage();
      await unauthPage.goto("/workspace/settings");
      await expect(unauthPage).toHaveURL(/\/login\?next=%2Fworkspace%2Fsettings/);
    } finally {
      await unauthContext.close();
    }

    const teacherBrowser = await browser.newContext({ storageState: await teacher.storageState() });
    try {
      const page = await teacherBrowser.newPage();
      await page.goto("/workspace");
      const row = page.getByRole("row").filter({ hasText: `保留号 ${stamp}` });
      await expect(row).toBeVisible();
      await expect(row.getByText("138****8999")).toBeVisible();

      // Edit name WITHOUT entering phone -> existing phone must NOT be wiped
      await row.getByRole("button", { name: `编辑保留号 ${stamp}资料`, exact: true }).click();
      const editDialog = page.getByRole("dialog", { name: "编辑会员资料", exact: true });
      await editDialog.getByLabel("会员姓名").fill(`已改名 ${stamp}`);
      await editDialog.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect(editDialog).toBeHidden();
      const renamedRow = page.getByRole("row").filter({ hasText: `已改名 ${stamp}` });
      await expect(renamedRow.getByText("138****8999")).toBeVisible();

      // Explicit checkbox clears phone
      await renamedRow.getByRole("button", { name: `编辑已改名 ${stamp}资料`, exact: true }).click();
      await editDialog.getByRole("checkbox", { name: "清除当前手机号" }).click();
      await editDialog.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect(renamedRow.getByText("138****8999")).toHaveCount(0);
    } finally {
      await teacherBrowser.close();
    }

    const adminBrowser = await browser.newContext({ storageState: await admin.storageState() });
    try {
      const adminPage = await adminBrowser.newPage();
      await adminPage.goto("/workspace/settings");
      await expect(adminPage.getByRole("heading", { name: "OpenAI 模型服务" })).toBeVisible();
      await expect(adminPage.getByRole("heading", { name: "RustFS 对象存储" })).toBeVisible();
      await adminPage.getByLabel("API Base URL", { exact: true }).fill("https://changed.example/v1");
      await adminPage.getByRole("button", { name: "保存", exact: true }).first().click();
      await expect(adminPage.getByText("更换 OpenAI 服务地址时须同时重新填写 API Key。")).toBeVisible();
    } finally {
      await adminBrowser.close();
    }
  } finally {
    await Promise.all([admin.dispose(), teacher.dispose()]);
  }
});
