import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type APIResponse, type Page, type TestInfo } from "@playwright/test";
import sharp from "sharp";
import { blankAssessment, photoLabels, photoViews, type Plan, type Publication, type Share, type StudentDetail } from "../src/lib/contracts";
import type { ShareView } from "../src/lib/report-contracts";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), "Staff login").toBeTruthy();
}

async function captureLayout(page: Page, testInfo: TestInfo, name: string) {
  if (process.env.YOGA_CAPTURE_LAYOUT !== "1") return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test("RustFS, durable evaluation, publishing and phone access are connected", async ({ playwright, browser, baseURL }, testInfo) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || !baseURL) throw new Error("Provide the isolated E2E environment");
  const seen = {
    evaluations: [] as { text: string; images: number; fingerprints: string[]; format: string; strict: boolean }[],
    schedules: [] as { text: string; images: number; strict: boolean }[],
    rejectProbe: false,
    rejectEvaluation: false,
  };
  const scheduledLessons = [
    {
      title: "建立舒适站立", focus: "感受双脚支撑与正常呼吸。",
      exercises: [{ name: "靠椅站立", dose: "2 轮，每轮 30 秒", cue: "保持自然呼吸。", alternative: "减小站立时间。" }],
    },
    {
      title: "练习稳定转向", focus: "在有支撑时尝试小幅移重。",
      exercises: [{ name: "扶椅小幅移重", dose: "每侧 2 组", cue: "尽量缓慢地换边。", alternative: "双手扶椅。" }],
    },
  ];
  const cycle = {
    recommendedMin: 36,
    recommendedMax: 48,
    weeklyLessons: 3,
    phases: [
      { title: "适应期", guidance: "在舒适站姿中观察双脚支撑。", target: "熟悉练习范围。", milestone: "老师复核站姿支撑。" },
      { title: "强化期", guidance: "在有支撑时练习轻缓的重心转移。", target: "增强稳定感。", milestone: "小幅转身时能稳住。" },
      { title: "整合期", guidance: "将可在支撑下完成的转向纳入日常练习。", target: "迁移已掌握的练习。", milestone: "课堂核对转向表现。" },
      { title: "巩固期", guidance: "保留可重复完成且感觉舒适的训练。", target: "巩固当前进展。", milestone: "同机位复拍观察变化。" },
    ],
  };
  const defaultCycleRanges = ["第1–9节", "第10–27节", "第28–42节", "第43–48节"];
  const defaultTimeline = {
    total: 48,
    weeklyLessons: 3,
    estimatedWeeks: 16,
    ticks: [1, 12, 24, 36, 48],
    segments: [
      { firstLesson: 1, lastLesson: 9, lessonCount: 9, startPercent: 0, widthPercent: 18.75, labelPercent: 19 },
      { firstLesson: 10, lastLesson: 27, lessonCount: 18, startPercent: 18.75, widthPercent: 37.5, labelPercent: 38 },
      { firstLesson: 28, lastLesson: 42, lessonCount: 15, startPercent: 56.25, widthPercent: 31.25, labelPercent: 31 },
      { firstLesson: 43, lastLesson: 48, lessonCount: 6, startPercent: 87.5, widthPercent: 12.5, labelPercent: 12 },
    ],
  };
  const recovery = {
    basis: "工作日作息较晚，优先尝试可坚持的睡前准备习惯。",
    steps: [
      { label: "起床", action: "在相近时间起床并打开窗帘。" },
      { label: "白天", action: "每次久坐后起来短时间走动。" },
      { label: "睡前", action: "提前调暗室内光线。" },
      { label: "练习后恢复", action: "和老师核对练习后的疲劳感。" },
    ],
    review: "阶段结束时回顾白天精力和训练后的恢复感受。",
  };
  const assessmentDetails = {
    status: "课堂转向练习时需要扶椅。",
    priority: "先核对有支撑时的小幅转向。",
    dailyImpact: "学生反馈练习中转向比较费力。",
    outlook: "如受支撑时可以舒适转向，可在复测时观察稳定性变化。",
    chain: [{ text: "转向前先观察双脚支撑和重心移动。", evidence: "老师记录学生转向时需要扶椅。" }],
    causes: [{ text: "转向时的重心控制有待动作复核。", evidence: "学生反馈单凭脚下支撑完成转向较难。" }],
    risks: [{ text: "现阶段独自练习时的转向稳定性可能不足。", evidence: "课堂记录中扶椅可提供额外支撑。" }],
  };
  const { chain, causes, risks, ...summaryDetails } = assessmentDetails;
  const service = createServer(async (request, response) => {
    try {
      const body: Buffer[] = [];
      for await (const chunk of request) body.push(Buffer.from(chunk));
      const input = JSON.parse(Buffer.concat(body).toString("utf8"));
      const items = input.input[0].content as { type: string; text?: string; image_url?: string }[];
      const images = items.filter((entry) => entry.type === "input_image");
      let value: unknown;
      if (input.text.format.name === "color_probe") {
        const bytes = Buffer.from(images[0].image_url!.split(",")[1], "base64");
        const [r, g, b] = await sharp(bytes).raw().toBuffer();
        value = { color: seen.rejectProbe ? "unexpected" : r > g && r > b ? "red" : g > b ? "green" : "blue" };
      } else if (input.text.format.name === "yoga_schedule_v1") {
        seen.schedules.push({
          images: images.length,
          text: items.map((entry) => entry.text ?? "").join("\n"),
          strict: input.text.format.strict,
        });
        value = { lessons: scheduledLessons };
      } else {
        seen.evaluations.push({
          images: images.length,
          fingerprints: images.map(({ image_url }) => createHash("sha256").update(image_url ?? "").digest("hex")),
          text: items.map((entry) => entry.text ?? "").join("\n"),
          format: input.text.format.name, strict: input.text.format.strict,
        });
        value = {
          result: {
            summary: "反馈提到转身时需要扶椅，可先关注转向时的稳定感。正面照片受机位影响，肩线待老师确认。",
            observations: [
              {
                title: "转身支撑", text: "课堂反馈提到转身时需要扶椅。", impact: "练习中转向时需要扶椅。",
                evidence: "老师录入的课堂反馈。", source: "reported", view: null, comparable: null,
              },
              {
                title: "肩线待核对", text: "本次照片中的肩线受机位影响，建议重拍。", impact: null,
                evidence: "本次评估正面照片，镜头略有倾斜。", source: "photo", view: "front", comparable: false,
              },
              {
                title: "未公开的合成观察", text: "这条背面观察留给老师核对。", impact: null,
                evidence: "本次评估背面照片。", source: "photo", view: "back", comparable: null,
              },
            ],
            highlights: ["老师已记录同侧站立表现。"],
            details: assessmentDetails,
            reviewNotes: [],
          },
          plan: {
            goals: ["体态调整"],
            expectedAt: null,
            rationale: "先建立稳固支撑，再练习重心转移，期末用相同机位复拍。",
            cycle,
            trainingDirections: [
              {
                title: "巩固足底支撑",
                ...(seen.rejectEvaluation ? {} : { target: "熟悉转向前的稳定站姿。" }),
                guidance: "在舒适站姿感受双脚分担重量，逐渐熟悉自然站立。",
              },
              {
                title: "改善转身稳定性", target: "提高小幅转向时的稳定感和安全感。",
                guidance: "先在有支撑时练习小幅重心转移，动作稳定且舒适时再扩大。",
              },
            ],
            nutrition: {
              basis: "结合记录中常吃豆制品的习惯，优先用熟悉的食材搭配正餐。",
              meals: [
                { label: "早餐", suggestion: "燕麦、酸奶和水果。", alternative: "全麦吐司、鸡蛋和水果。" },
                { label: "午餐", suggestion: "米饭、豆腐和蔬菜。", alternative: "杂粮饭、豆类和蔬菜。" },
                { label: "晚餐", suggestion: "红薯、蒸蛋和时蔬。", alternative: "杂粮饭、豆腐和时蔬。" },
              ],
              trainingDay: "练习前按需饮水，练习后照常安排正餐。",
            },
            recovery,
          },
        };
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ status: "completed", output: [{
        type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(value) }],
      }] }));
    } catch {
      response.writeHead(400).end();
    }
  });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  const gateway = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`;
  const admin = await playwright.request.newContext({ baseURL });
  const teacher = await playwright.request.newContext({ baseURL });
  const other = await playwright.request.newContext({ baseURL });
  const guest = await playwright.request.newContext({ baseURL });
  const code = "483267";
  const teacherPassword = randomUUID();
  const email = `test-${randomUUID()}@example.test`;
  const studentName = "手机验收样例";
  const reportName = new RegExp(`^(体态分析报告 — ${studentName}|${studentName} · 体态分析报告)$`);
  try {
    await signIn(admin, adminEmail, adminPassword);
    await success(await admin.post("/api/teachers", { data: { email, name: "模拟教练", password: teacherPassword } }));
    const otherEmail = `test-${randomUUID()}@example.test`;
    await success(await admin.post("/api/teachers", { data: { email: otherEmail, name: "其他教练", password: teacherPassword } }));
    await signIn(teacher, email, teacherPassword);
    await signIn(other, otherEmail, teacherPassword);

    expect((await teacher.get("/api/settings")).status()).toBe(403);
    expect((await teacher.post("/api/settings/test", { data: { service: "rustfs" } })).status()).toBe(403);
    const modelValues = {
      OPENAI_BASE_URL: gateway, OPENAI_MODEL: "synthetic-vision", OPENAI_API_KEY: "fixture-only-key", OPENAI_TIMEOUT_MS: "8000",
    };
    const settings = await success<{ settings: Record<string, { source: string; value: string | null }> }>(
      await admin.patch("/api/settings", { data: { values: modelValues } }),
    );
    expect(settings.settings.OPENAI_MODEL.source).toBe("manual");
    expect(settings.settings.OPENAI_API_KEY.value).toBeNull();
    expect(settings.settings.OPENAI_TIMEOUT_MS).toMatchObject({ source: "manual", value: "8000" });
    const fallback = await success<typeof settings>(await admin.patch("/api/settings", { data: { values: { OPENAI_TIMEOUT_MS: null } } }));
    expect(fallback.settings.OPENAI_TIMEOUT_MS.source).toBe("env");
    const storageTest = await success<{ result: { available: boolean } }>(
      await admin.post("/api/settings/test", { data: { service: "rustfs" } }),
    );
    expect(storageTest.result.available).toBe(true);
    const probe = () => admin.post("/api/settings/test", { data: { service: "openai" } });
    const { result: openAIProbe } = await success<{ result: { available: boolean; message: string } }>(await probe());
    expect(openAIProbe.available, openAIProbe.message).toBe(true);
    seen.rejectProbe = true;
    expect((await success<{ result: { connected: boolean; available: boolean } }>(await probe())).result)
      .toMatchObject({ connected: true, available: false });

    const { student } = await success<{ student: { id: string } }>(
      await teacher.post("/api/students", { data: { name: studentName } }),
    );
    const studentPath = `/api/students/${student.id}`;
    const studentWorkspace = `/workspace/students/${student.id}`;
    const detail = async () => success<StudentDetail>(await teacher.get(studentPath));
    const requestGeneration = (path: string, id = randomUUID()) => teacher.post(`${path}/generate`, { data: { requestId: id } });
    const waitForAssessment = async (id: string, status: "failed" | "succeeded") => {
      await expect.poll(async () => (await detail()).assessments.find((item) => item.id === id)?.task?.status,
        { timeout: 25_000, intervals: [400, 800, 1200] }).toBe(status);
    };
    expect((await other.get(studentPath)).status()).toBe(404);
    expect((await admin.get(studentPath)).status()).toBe(200);
    const createAssessment = async (kind: "initial" | "review") => {
      const data = await success<{ assessment: { id: string } }>(
        await teacher.post(`${studentPath}/assessments`, { data: { kind } }),
      );
      return `/api/assessments/${data.assessment.id}`;
    };
    const body = {
      ...blankAssessment, age: 33, gender: "female" as const, weightKg: 62, heightCm: 168, waistCm: 76,
      dietNotes: "合成饮食记录，较常吃豆制品。", sleepNotes: "合成作息记录，工作日常晚睡。",
      feedback: "练习中转向时需要扶椅。",
      consent: true, goals: ["体态调整", "测试自定义长目标".repeat(12)], professionalAdvice: "合成专业备注",
    };
    let initialId = "";
    const intakeBrowser = await browser.newContext({
      storageState: await teacher.storageState(), viewport: { width: 1280, height: 1024 },
    });
    try {
      const page = await intakeBrowser.newPage();
      const oldRoute = await page.goto(studentWorkspace);
      expect(oldRoute?.status()).toBe(404);
      await expect(page).toHaveURL(new URL(studentWorkspace, baseURL).href);
      await page.goto("/workspace");
      const directoryRow = page.getByRole("table").getByRole("row").filter({ hasText: studentName });
      const startIntake = directoryRow.getByRole("button", { name: "采集照片", exact: true });
      await startIntake.click();
      await expect(page).toHaveURL(new RegExp(`${studentWorkspace}/intake/[\\da-f-]+$`));
      initialId = new URL(page.url()).pathname.split("/").at(-1)!;
      const initial = `/api/assessments/${initialId}`;
      expect((await requestGeneration(initial)).status()).toBe(422);

      const measurements = page.getByRole("region", { name: "会员身体信息", exact: true });
      const photos = page.getByRole("region", { name: "三视角体态照片上传", exact: true });
      await expect(measurements).toBeVisible();
      await expect(photos).toBeVisible();
      await expect(measurements.getByLabel(/^(会员)?姓名$/)).toHaveValue(studentName);
      await measurements.getByLabel(/^年龄/).fill(String(body.age));
      await measurements.getByLabel(/^身高/).fill(String(body.heightCm));
      await measurements.getByLabel(/^体重/).fill(String(body.weightKg));
      await measurements.getByRole("radio", { name: "女性", exact: true }).check();
      await expect(measurements.getByLabel("BMI", { exact: true })).toHaveText("22.0");
      await measurements.getByLabel("评估备注与训练诉求", { exact: true }).fill(body.feedback);
      await measurements.getByRole("button", { name: "体态调整", exact: true }).click();
      await measurements.getByLabel("自定义训练目标").fill(body.goals[1]);
      await measurements.getByRole("button", { name: "添加目标", exact: true }).click();
      await measurements.getByText("训练背景、身体数据与作息", { exact: true }).click();
      await measurements.getByLabel(/^腰围/).fill(String(body.waistCm));
      await measurements.getByLabel("专业评估建议", { exact: true }).fill(body.professionalAdvice);
      await measurements.getByLabel("饮食记录", { exact: true }).fill(body.dietNotes);
      await measurements.getByLabel("睡眠与作息记录", { exact: true }).fill(body.sleepNotes);
      await page.getByLabel("学生已同意使用照片进行 AI 评估", { exact: true }).check();
      await page.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect.poll(async () => (await detail()).assessments[0].data).toMatchObject({
        age: body.age, heightCm: body.heightCm, weightKg: body.weightKg, gender: body.gender,
        goals: body.goals, consent: true, waistCm: body.waistCm, feedback: body.feedback,
        professionalAdvice: body.professionalAdvice, dietNotes: body.dietNotes, sleepNotes: body.sleepNotes,
      });
      expect((await requestGeneration(initial)).status()).toBe(422);
      expect(seen.evaluations).toHaveLength(0);

      await photos.getByLabel("所拍侧别").selectOption("left");
      const photoBuffer = await sharp({
        create: { width: 360, height: 520, channels: 3, background: "#dad0be" },
      }).png().toBuffer();
      for (const view of photoViews) {
        const upload = photos.getByLabel(`上传${photoLabels[view]}照片`, { exact: true });
        await expect(upload).toBeEnabled({ timeout: 20_000 });
        await upload.setInputFiles({
          name: `${view}.png`, mimeType: "image/png", buffer: photoBuffer,
        });
        await expect(photos.getByRole("img", { name: `${photoLabels[view]}照片`, exact: true })).toBeVisible({ timeout: 20_000 });
      }

      await page.goto("/workspace");
      await startIntake.click();
      await expect(page).toHaveURL(new URL(`${studentWorkspace}/intake/${initialId}`, baseURL).href);
      await expect(measurements.getByLabel(/^年龄/)).toHaveValue(String(body.age));
      await expect(photos.getByRole("img", { name: "侧面照片", exact: true })).toBeVisible();
      expect((await detail()).assessments.map(({ id }) => id)).toEqual([initialId]);

      for (const { width, height } of [{ width: 320, height: 760 }, { width: 390, height: 956 }, { width: 768, height: 1024 }, { width: 1280, height: 1024 }]) {
        await page.setViewportSize({ width, height });
        const formBox = (await measurements.boundingBox())!;
        const photosBox = (await photos.boundingBox())!;
        const cta = page.getByRole("button", { name: "开始AI体态分析", exact: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await expect(cta).toBeEnabled();
        if (width === 1280) {
          expect(formBox.x + formBox.width).toBeLessThanOrEqual(photosBox.x + 1);
          expect(Math.abs(formBox.y - photosBox.y)).toBeLessThan(2);
        } else {
          expect(photosBox.y).toBeGreaterThanOrEqual(formBox.y + formBox.height - 1);
          expect(Math.abs(formBox.x - photosBox.x)).toBeLessThan(2);
        }
        if (width === 390 || width === 1280) await captureLayout(page, testInfo, `assessment-intake-${width}`);
      }
      await page.setViewportSize({ width: 390, height: 956 });
      seen.rejectEvaluation = true;
      await page.getByRole("button", { name: "开始AI体态分析", exact: true }).click();
      await waitForAssessment(initialId, "failed");
      seen.rejectEvaluation = false;
    } finally {
      await intakeBrowser.close();
    }

    const initial = `/api/assessments/${initialId}`;
    const uploadViews = async (path: string, background: string, side: "left" | "right") => {
      const photoBytes = await sharp({
        create: { width: 360, height: 520, channels: 3, background },
      }).png().toBuffer();
      for (const view of photoViews) {
        await success(await teacher.post(`${path}/photos`, { multipart: {
          file: { name: `${view}.png`, mimeType: "image/png", buffer: photoBytes },
          view,
          ...(view === "side" ? { side } : {}),
        } }));
      }
    };
    const sharePath = `${studentPath}/share`;
    const { share } = await success<{ share: Share }>(await teacher.post(sharePath, { data: { code, expiresAt: null } }));
    const accessPath = `/api/share/${share.token}`;
    expect((await guest.get(accessPath)).status()).toBe(401);
    await success(await guest.post(`${accessPath}/verify`, { data: { code } }));
    const shared = async () => success<ShareView>(await guest.get(accessPath));
    expect(await shared()).toEqual({ version: 2, name: studentName, plans: [], assessments: [], comments: [] });
    const initialPhoto = (await detail()).assessments[0].photos[0].id;
    expect((await guest.get(`/api/photos/${initialPhoto}`)).status()).toBe(404);
    expect((await other.get(`/api/photos/${initialPhoto}`)).status()).toBe(404);
    const requestId = randomUUID();
    const generated = await success<{ task: { id: string } }>(await requestGeneration(initial, requestId));
    expect((await success<typeof generated>(await requestGeneration(initial, requestId))).task.id).toBe(generated.task.id);
    await waitForAssessment(initialId, "succeeded");
    const initialRequest = seen.evaluations.at(-1)!;
    expect(initialRequest).toMatchObject({ images: 3, format: "yoga_evaluation_v7", strict: true });
    expect(seen.evaluations.at(-1)?.text).toContain("合成专业备注");
    expect(seen.evaluations.at(-1)?.text).toContain('"腰围厘米":76');
    expect(seen.evaluations.at(-1)?.text).toContain(body.dietNotes);
    expect(seen.evaluations.at(-1)?.text).toContain(body.sleepNotes);
    expect(initialRequest.text).toContain('"成人BMI":{"数值":22');
    expect(initialRequest.text).toContain('"对照":null');
    expect(initialRequest.text).toContain('"反馈口径":"本次初评记录的评估备注与训练诉求"');
    const previewPath = `${studentPath}/report-preview`;
    expect((await other.get(previewPath)).status()).toBe(404);
    expect((await guest.get(previewPath)).status()).toBe(401);
    expect((await admin.get(previewPath)).status()).toBe(200);
    const preview = await success<ShareView>(await teacher.get(previewPath));
    expect(preview.version).toBe(2);
    expect(preview.plans[0].status).toBe("draft");
    expect(preview.plans[0].content.trainingDirections).toHaveLength(2);
    expect(preview.plans[0].content.trainingDirections?.[1].target).toBe("提高小幅转向时的稳定感和安全感。");
    expect(preview.plans[0].content).not.toHaveProperty("lessons");
    expect(preview.plans[0].content).not.toHaveProperty("metrics");
    expect(preview.plans[0].content.nutrition?.meals).toHaveLength(3);
    expect(preview.plans[0].content.recovery).toEqual(recovery);
    expect(preview.plans[0].content.cycle).toEqual(cycle);
    expect(preview.plans[0].timeline).toMatchObject(defaultTimeline);
    expect(preview.assessments[0].findings).toHaveLength(3);
    expect(preview.assessments[0].photos).toHaveLength(3);
    expect(preview.assessments[0].photoComparisons).toEqual([]);
    expect(preview.assessments[0].summary).toMatchObject({ text: expect.any(String), ...summaryDetails });
    expect(preview.assessments[0].analysis).toEqual({ chain, causes, risks });
    expect(preview.assessments[0].metrics).toMatchObject({
      age: body.age, gender: body.gender, heightCm: body.heightCm, weightKg: body.weightKg, waistCm: body.waistCm,
      bmi: { value: 22, category: "normal", referenceWeightKg: { min: 52.2, max: 67.7 } },
    });
    expect(preview.assessments[0].metrics?.bmi?.position).toBeGreaterThan(54.3);
    expect(preview.assessments[0].metrics?.bmi?.position).toBeLessThan(54.4);
    expect(preview.assessments[0]).not.toHaveProperty("body");
    const previewBrowser = await browser.newContext({
      storageState: await teacher.storageState(), viewport: { width: 1280, height: 1024 },
    });
    try {
      const page = await previewBrowser.newPage();
      await page.goto(`${studentWorkspace}/preview?assessment=${initialId}`);
      const reportHeading = page.getByRole("heading", { name: reportName });
      const total = page.getByRole("spinbutton", { name: "设定训练节数", exact: true });
      const replan = page.getByRole("button", { name: "重新规划方案", exact: true });
      const gantt = page.getByRole("figure", { name: "周期规划甘特图", exact: true });
      await expect(reportHeading).toBeVisible();
      await expect(page.getByRole("heading", { name: "训练方案建议与周期规划", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "周期规划甘特图与详细课表", exact: true })).toBeVisible();
      await expect(gantt).toBeVisible();
      await expect(total).toHaveValue("48");
      await expect(total).toHaveAttribute("min", "12");
      await expect(total).toHaveAttribute("max", "120");
      for (const count of [24, 36, 48, 60]) {
        await expect(page.getByRole("button", { name: `${count}节`, exact: true })).toBeEnabled();
      }
      for (const range of defaultCycleRanges) {
        await expect(gantt.getByText(range, { exact: true })).toBeVisible();
      }
      await page.getByRole("button", { name: "60节", exact: true }).click();
      await expect(total).toHaveValue("60");
      await expect(gantt.getByText(/^第\d+–60节$/)).toBeVisible();
      await total.fill("12");
      await replan.click();
      await expect(total).toHaveValue("12");
      for (const range of ["第1–2节", "第3–7节", "第8–10节", "第11–12节"]) {
        await expect(gantt.getByText(range, { exact: true })).toBeVisible();
      }
      expect((await success<ShareView>(await teacher.get(previewPath))).plans).toEqual(preview.plans);
      await page.reload();
      await expect(total).toHaveValue("48");
      await expect(gantt.getByText("第43–48节", { exact: true })).toBeVisible();

      for (const { width, height } of [{ width: 1280, height: 1024 }, { width: 390, height: 956 }]) {
        await page.setViewportSize({ width, height });
        if (width === 390) {
          await expect(page.getByRole("heading", { name: "训练方案与周期规划", exact: true })).toBeVisible();
          await expect(gantt).toBeVisible();
          for (const label of ["第1–9节 (19%)", "第10–27节 (38%)", "第28–42节 (31%)", "第43–48节 (12%)"]) {
            await expect(gantt.getByText(label, { exact: true })).toBeVisible();
          }
          await expect(page.getByText("阶段 1 适应期 · 练习方向", { exact: true })).toBeVisible();
          await expect(page.getByText("阶段 2–4 进阶重点", { exact: true })).toBeVisible();
          await expect(total).toHaveCount(0);
          await expect(replan).toHaveCount(0);
        }
        if (process.env.YOGA_CAPTURE_LAYOUT === "1") {
          const photos = page.getByRole("heading", { name: "采集体态原图", exact: true }).locator("xpath=ancestor::section[1]");
          await expect(photos.getByRole("img")).toHaveCount(3);
          await photos.scrollIntoViewIfNeeded();
          await expect.poll(() => photos.getByRole("img").evaluateAll((images) =>
            images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
          await captureLayout(page, testInfo, `staff-report-preview-${width}`);
        }
      }
      await page.setViewportSize({ width: 1280, height: 1024 });
      const editAssessmentPath = `${studentWorkspace}/intake/${initialId}?edit=1`;
      const reevaluate = page.getByRole("link", { name: "重新评估", exact: true });
      await expect(reevaluate).toHaveAttribute("href", editAssessmentPath);
      await reevaluate.click();
      await expect(page).toHaveURL(new URL(editAssessmentPath, baseURL).href);
      await expect(page.getByRole("heading", { name: "会员身体信息", exact: true })).toBeVisible();
      await expect(page.getByLabel(/^年龄/)).toHaveValue(String(body.age));
    } finally {
      await previewBrowser.close();
    }
    expect((await shared()).assessments).toHaveLength(0);
    expect((await guest.post(`${accessPath}/comments`, {
      data: { targetType: "plan", targetId: preview.plans[0].id, body: "草案暂未发布" },
    })).status()).toBe(404);

    const retestDate = "2030-04-18";
    const firstDirection = { title: "站立控制", target: "建立转向前的稳定站姿。", guidance: "阶段一审核内容" };
    const publish = async (assessmentId: string, change: string, publication?: Publication) => {
      const draft = (await detail()).plans.find((plan) => plan.assessmentId === assessmentId && plan.status === "draft")!;
      const content = {
        ...draft.content,
        trainingDirections: draft.content.trainingDirections.map((direction, i) => i === 0 ? { ...direction, guidance: change } : direction),
      };
      if (assessmentId === initialId) {
        content.trainingDirections = [firstDirection];
        delete content.rationale;
        delete content.nutrition;
        delete content.recovery;
        delete content.cycle;
      } else {
        content.expectedAt = retestDate;
      }
      const { plan } = await success<{ plan: Plan }>(
        await teacher.patch(`/api/plans/${draft.id}`, { data: { revision: draft.revision, content } }),
      );
      return (await success<{ plan: Plan }>(
        await teacher.post(`/api/plans/${draft.id}/publish`, { data: { revision: plan.revision, publication } }),
      )).plan;
    };
    const initialPublication: Publication = {
      summary: "初次评估已经老师核对。", metrics: true, photoViews: ["front", "side"], observations: [0, 1], highlights: true, details: true,
    };
    expect((await teacher.post(`/api/plans/${preview.plans[0].id}/publish`, {
      data: { revision: preview.plans[0].revision, publication: { ...initialPublication, observations: [3] } },
    })).status()).toBe(422);
    expect((await shared()).plans).toHaveLength(0);
    const firstPlan = await publish(initialId, firstDirection.guidance, initialPublication);
    expect(firstPlan.content).not.toHaveProperty("cycle");
    const initialView = (await shared()).assessments.find((entry) => entry.id === initialId);
    expect(initialView).toMatchObject({
      kind: "initial", summary: { text: initialPublication.summary, ...summaryDetails },
      metrics: { age: 33, gender: "female", bmi: { value: 22, category: "normal" }, heightCm: 168, weightKg: 62, waistCm: 76 },
      highlights: ["老师已记录同侧站立表现。"],
      analysis: { chain, causes, risks },
      photoComparisons: [],
    });
    expect(initialView?.findings.map((entry) => entry.title)).toEqual(["转身支撑", "肩线待核对"]);
    expect(initialView?.photos.map((photo) => photo.view).sort()).toEqual(["front", "side"]);
    const initialReportPlan = (await shared()).plans.find((entry) => entry.id === firstPlan.id);
    expect(initialReportPlan?.content.trainingDirections).toEqual([firstDirection]);
    expect(initialReportPlan?.content).not.toHaveProperty("schedule");
    expect(initialReportPlan).not.toHaveProperty("timeline");
    const initialBack = preview.assessments[0].photos.find((photo) => photo.view === "back")!;
    const initialFront = initialView!.photos.find((photo) => photo.view === "front")!;
    expect((await guest.get(`/api/photos/${initialBack.id}`)).status()).toBe(404);
    expect((await guest.get(`/api/photos/${initialFront.id}`)).status()).toBe(200);
    expect(initialView).not.toHaveProperty("data");
    const review = await createAssessment("review");
    const reviewId = review.split("/").at(-1)!;
    expect((await requestGeneration(review)).status()).toBe(422);
    await uploadViews(review, "#c4cdc4", "right");
    await success(await requestGeneration(review));
    await waitForAssessment(reviewId, "succeeded");
    const firstReviewRequest = seen.evaluations.at(-1)!;
    expect(firstReviewRequest).toMatchObject({ images: 6 });
    expect(firstReviewRequest.text).toContain("阶段一审核内容");
    expect(firstReviewRequest.text).toContain("基线初评");
    expect(firstReviewRequest.text).toContain("档案既有资料，复测未重新测量");
    const firstReviewContext = JSON.parse(firstReviewRequest.text.split("\n", 1)[0]);
    expect(firstReviewContext.照片依据.可核对的前后视角.sort()).toEqual([photoLabels.front, photoLabels.back].sort());
    expect(firstReviewContext.反馈口径).toBe("本次复测的阶段反馈");
    expect(firstReviewRequest.fingerprints.slice(0, 3)).toEqual(initialRequest.fingerprints);
    await success(await teacher.patch(`${review}/publication`, {
      data: { summary: "阶段复测已确认。", metrics: false, photoViews: [] },
    }));
    const summaryOnly = (await shared()).assessments.find((entry) => entry.id === reviewId);
    expect(summaryOnly).toMatchObject({ summary: { text: "阶段复测已确认。" }, photos: [], photoComparisons: [], findings: [], highlights: [] });
    expect(summaryOnly?.summary).toEqual({ text: "阶段复测已确认。" });
    expect(summaryOnly).not.toHaveProperty("metrics");
    expect(summaryOnly).not.toHaveProperty("analysis");
    const reviewPublication: Publication = { summary: "阶段复测已确认。", metrics: false, photoViews: ["front", "side"] };
    await success(await teacher.patch(`${review}/publication`, {
      data: { ...reviewPublication, summary: null },
    }));
    const photosOnly = (await shared()).assessments.find((entry) => entry.id === reviewId);
    expect(photosOnly?.summary).toEqual({ text: null });
    expect(photosOnly?.photos).toHaveLength(2);
    await success(await teacher.patch(`${review}/publication`, {
      data: reviewPublication,
    }));
    const secondPlan = await publish(reviewId, "阶段二审核内容");
    expect(secondPlan.stage).toBe(2);
    expect(secondPlan.content.cycle).toEqual(cycle);
    expect((await detail()).plans.filter((plan) => plan.status === "published")).toHaveLength(2);
    expect((await detail()).assessments.find((entry) => entry.id === reviewId))
      .toMatchObject({ sourcePlanId: firstPlan.id, comparisonId: initialId });
    const reviewBack = (await detail()).assessments.find((entry) => entry.id === reviewId)?.photos.find((item) => item.view === "back");
    expect((await guest.get(`/api/photos/${reviewBack!.id}`)).status()).toBe(404);
    const sharedAfterReview = await shared();
    const reviewView = sharedAfterReview.assessments.find((entry) => entry.id === reviewId);
    const reviewFront = reviewView!.photos.find((photo) => photo.view === "front")!;
    const reviewSide = reviewView!.photos.find((photo) => photo.view === "side")!;
    expect(reviewView?.comparisonId).toBe(initialId);
    expect(reviewView).not.toHaveProperty("metrics");
    expect(reviewView?.photos.map((photo) => photo.view).sort()).toEqual(["front", "side"]);
    expect(reviewSide.side).toBe("right");
    expect(reviewView?.photoComparisons).toEqual([{
      current: reviewFront, previous: initialFront, previousKind: "initial",
      currentDate: reviewView?.createdAt, previousDate: initialView?.createdAt,
    }]);
    expect(sharedAfterReview.plans.find((entry) => entry.id === secondPlan.id)?.timeline).toMatchObject(defaultTimeline);
    const staffReview = (await success<ShareView>(await teacher.get(previewPath))).assessments.find((entry) => entry.id === reviewId);
    expect(staffReview?.photoComparisons.map((pair) => pair.current.view).sort()).toEqual(["back", "front"]);
    const latestReview = await createAssessment("review");
    const latestReviewId = latestReview.split("/").at(-1)!;
    await uploadViews(latestReview, "#c4d4df", "right");
    await success(await requestGeneration(latestReview));
    await waitForAssessment(latestReviewId, "succeeded");
    const latestRequest = seen.evaluations.at(-1)!;
    expect(latestRequest).toMatchObject({ images: 6 });
    expect(latestRequest.text).toContain("阶段二审核内容");
    expect(latestRequest.text).toContain("上次复测");
    expect(latestRequest.text).not.toContain("基线初评");
    const latestContext = JSON.parse(latestRequest.text.split("\n", 1)[0]);
    expect(latestContext.照片依据.可核对的前后视角.sort()).toEqual(Object.values(photoLabels).sort());
    expect(latestRequest.fingerprints.slice(0, 3)).toEqual(firstReviewRequest.fingerprints.slice(3));
    expect(latestRequest.fingerprints.slice(3)).not.toEqual(latestRequest.fingerprints.slice(0, 3));
    expect((await detail()).assessments.find((entry) => entry.id === latestReviewId))
      .toMatchObject({ sourcePlanId: secondPlan.id, comparisonId: reviewId });
    expect((await shared()).plans).toHaveLength(2);
    expect((await shared()).assessments).toHaveLength(2);
    await success(await teacher.patch(`${latestReview}/publication`, {
      data: { summary: "本次照片复测已确认。", metrics: false, photoViews: ["front", "side"] },
    }));
    const latestView = (await shared()).assessments.find((entry) => entry.id === latestReviewId);
    expect(latestView).toMatchObject({ comparisonId: reviewId });
    expect(latestView).not.toHaveProperty("metrics");
    expect(latestView?.photoComparisons).toHaveLength(2);
    for (const previous of [reviewFront, reviewSide]) {
      expect(latestView?.photoComparisons.find((pair) => pair.current.view === previous.view)).toEqual({
        current: latestView?.photos.find((photo) => photo.view === previous.view), previous, previousKind: "review",
        currentDate: latestView?.createdAt, previousDate: reviewView?.createdAt,
      });
    }
    await success(await teacher.patch(`${review}/publication`, { data: { ...reviewPublication, photoViews: [] } }));
    const restrictedLatest = (await shared()).assessments.find((entry) => entry.id === latestReviewId);
    expect(restrictedLatest?.photos).toEqual(latestView?.photos);
    expect(restrictedLatest?.photoComparisons).toEqual([]);
    expect((await guest.get(`/api/photos/${reviewFront.id}`)).status()).toBe(404);
    await success(await teacher.patch(`${review}/publication`, { data: reviewPublication }));
    expect((await guest.get(`/api/photos/${reviewFront.id}`)).status()).toBe(200);

    for (const width of [320, 390, 768, 1280, 1440]) {
      const handheld = width <= 768;
      const display = await browser.newContext({ viewport: { width, height: 844 }, isMobile: handheld, hasTouch: handheld });
      try {
        const page = await display.newPage();
        await page.goto(`/s/${share.token}`);
        await page.getByLabel("访问码").fill(code);
        await page.getByRole("button", { name: /查看训练档案|查看身体评估报告/ }).click();
        const assessmentLink = page.getByRole("link", { name: "综合评估", exact: true });
        const trainingLink = page.getByRole("link", { name: "训练建议", exact: true });
        const assessmentPicker = page.getByLabel("评估记录", { exact: true });
        const planPicker = page.getByLabel("计划版本", { exact: true });
        const reportHeading = page.getByRole("heading", { name: reportName });
        const mast = reportHeading.locator("xpath=ancestor::header[1]");
        const summary = page.getByRole("heading", { name: "评估摘要", exact: true }).locator("xpath=ancestor::section[1]");
        const checkpoint = summary.locator(`time[datetime="${retestDate}"]`);
        const evidence = page.getByRole("heading", { name: "采集体态原图", exact: true }).locator("xpath=ancestor::section[1]");
        const comparison = evidence.locator("summary").filter({ hasText: /^正面照片$/ });
        const training = page.locator("#report-training");
        const gantt = page.getByRole("figure", { name: "周期规划甘特图", exact: true });
        const noOverflow = () => page.evaluate((pixels) => document.documentElement.scrollWidth <= pixels, width);
        await expect(assessmentLink).toHaveAttribute("href", "#report-assessment");
        await expect(trainingLink).toHaveAttribute("href", "#report-training");
        await expect(page.getByRole("link", { name: "详细排课", exact: true })).toHaveCount(0);
        await expect(reportHeading).toBeVisible();
        await expect(assessmentPicker).toHaveValue(latestReviewId);
        await expect(checkpoint).toHaveCount(0);
        await expect(page.getByText("本次照片复测已确认。")).toBeVisible();
        await expect(page.getByRole("heading", { name: "关键指标", exact: true })).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "根因分析", exact: true })).toHaveCount(0);
        await comparison.click();
        await expect(page.getByRole("button", { name: "放大上次正面照片" })).toBeVisible();
        await expect(page.getByRole("button", { name: "放大初评正面照片" })).toHaveCount(0);
        await page.getByRole("button", { name: "放大本次正面照片" }).click();
        const photoDialog = page.getByRole("dialog", { name: "本次正面照片" });
        await expect(photoDialog).toBeVisible();
        await expect.poll(() => photoDialog.getByRole("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        expect(await noOverflow()).toBe(true);
        await page.getByRole("button", { name: "关闭照片" }).click();
        await assessmentPicker.selectOption(reviewId);
        await expect(page.getByText("阶段复测已确认。")).toBeVisible();
        await expect(planPicker).toHaveValue(secondPlan.id);
        await expect(checkpoint).toBeVisible();
        await comparison.click();
        await expect(page.getByRole("button", { name: "放大初评正面照片" })).toBeVisible();
        await assessmentPicker.selectOption(initialId);
        await expect(planPicker).toHaveValue(firstPlan.id);
        await expect(checkpoint).toHaveCount(0);
        const problems = page.getByRole("heading", { name: "身体主要问题", exact: true });
        await expect(problems).toBeVisible();
        const findings = problems.locator("xpath=ancestor::section[1]");
        await expect(findings.getByRole("heading", { name: "转身支撑" })).toBeVisible();
        await expect(page.getByText("待核对", { exact: true })).toBeVisible();
        await expect(findings.getByText("练习中转向时需要扶椅。", { exact: true })).toBeVisible();
        const measurements = page.getByRole("heading", { name: "关键指标", exact: true }).locator("xpath=ancestor::section[1]");
        await expect(measurements.getByText(/^(成人 )?BMI$/)).toBeVisible();
        await expect(measurements.getByText(/62\s*kg/).first()).toBeVisible();
        await expect(page.getByRole("heading", { name: "身体亮点" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "优先改善方向" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "体态链路分析", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "根因分析", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "不改善的风险", exact: true })).toBeVisible();
        await expect(page.getByText(assessmentDetails.chain[0].text, { exact: true })).toBeVisible();
        await expect(page.getByText("未公开的合成观察", { exact: true })).toHaveCount(0);
        await expect(page.getByRole("img", { name: /背面照片/ })).toHaveCount(0);
        await expect(evidence.getByRole("button", { name: "放大正面照片", exact: true })).toBeVisible();
        const sidePhoto = evidence.getByRole("img", { name: /侧面照片/ });
        await expect(sidePhoto).toBeVisible();
        await sidePhoto.scrollIntoViewIfNeeded();
        await expect.poll(() => sidePhoto.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        await evidence.getByRole("button", { name: /放大侧面照片/ }).click();
        await expect(page.getByRole("dialog", { name: /侧面照片/ })).toBeVisible();
        await page.getByRole("button", { name: "关闭照片" }).click();
        expect(await noOverflow()).toBe(true);
        const reportBox = (await mast.boundingBox())!;
        expect(reportBox.width).toBeLessThanOrEqual(width);
        const findingsBox = (await findings.boundingBox())!;
        const photoBox = (await evidence.boundingBox())!;
        const measurementBox = (await measurements.boundingBox())!;
        const summaryBox = (await summary.boundingBox())!;
        const highlightsBox = (await page.getByRole("heading", { name: "身体亮点", exact: true }).locator("xpath=ancestor::section[1]").boundingBox())!;
        if (width >= 1280) {
          expect(measurementBox.x + measurementBox.width).toBeLessThanOrEqual(findingsBox.x + 1);
          expect(Math.abs(measurementBox.y - findingsBox.y)).toBeLessThan(2);
          expect(summaryBox.x + summaryBox.width).toBeLessThanOrEqual(highlightsBox.x + 1);
          expect(Math.abs(summaryBox.y - highlightsBox.y)).toBeLessThan(2);
          expect(Math.abs(measurementBox.x - photoBox.x)).toBeLessThan(2);
        }
        if (width <= 390) {
          const sections = [measurementBox, summaryBox, findingsBox, photoBox, highlightsBox];
          sections.slice(1).forEach((section, index) => {
            expect(Math.abs(section.x - measurementBox.x)).toBeLessThan(2);
            expect(section.y).toBeGreaterThanOrEqual(sections[index].y + sections[index].height - 1);
          });
          const analysisBox = (await page.getByRole("heading", { name: "体态链路分析", exact: true }).boundingBox())!;
          const trainingBox = (await training.boundingBox())!;
          expect(analysisBox.y).toBeGreaterThanOrEqual(trainingBox.y + trainingBox.height - 1);
        }
        await trainingLink.click();
        await expect(page).toHaveURL(/#report-training$/);
        const expectedTrainingHeading = width >= 1280 ? "训练方案建议与周期规划" : "第 1 阶段训练建议";
        await expect(training.getByRole("heading", { name: expectedTrainingHeading, exact: true })).toBeVisible();
        await expect(gantt).toHaveCount(0);
        await expect(training.getByRole("paragraph").filter({ hasText: "阶段一审核内容" }).first()).toBeVisible();
        await expect(training.getByRole("heading", { name: "站立控制", exact: true })).toBeVisible();
        await expect(page.getByText("这版计划暂无饮食与睡眠建议。")).toBeVisible();
        await planPicker.selectOption(secondPlan.id);
        await expect(assessmentPicker).toHaveValue(reviewId);
        await expect(checkpoint).toBeVisible();
        await expect(page.getByRole("spinbutton", { name: "设定训练节数", exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "重新规划方案", exact: true })).toHaveCount(0);
        await expect(gantt).toBeVisible();
        for (const range of defaultCycleRanges) {
          await expect(gantt.getByText(range, { exact: false })).toBeVisible();
        }
        if (width >= 1280) {
          await expect(page.getByRole("heading", { name: "周期规划甘特图与详细课表", exact: true })).toBeVisible();
        } else {
          await expect(page.getByRole("heading", { name: "训练方案与周期规划", exact: true })).toBeVisible();
          await expect(training.getByText("阶段 1 适应期 · 练习方向", { exact: true })).toBeVisible();
          await expect(training.getByText("阶段 2–4 进阶重点", { exact: true })).toBeVisible();
        }
        const diet = page.locator("#report-food");
        const rest = page.locator("#report-rest");
        await expect(diet.getByRole("heading", { name: "饮食计划" })).toBeVisible();
        await expect(rest.getByRole("heading", { name: "睡眠与恢复" })).toBeVisible();
        await expect(diet.getByText("全麦吐司、鸡蛋和水果。", { exact: false })).toBeVisible();
        await expect(rest.getByText(recovery.review, { exact: false })).toBeVisible();
        await page.getByRole("link", { name: "睡眠与恢复", exact: true }).click();
        await expect(page).toHaveURL(/#report-rest$/);
        const dietBox = (await diet.boundingBox())!;
        const restBox = (await rest.boundingBox())!;
        if (width >= 1280) {
          expect(dietBox.x + dietBox.width).toBeLessThanOrEqual(restBox.x + 1);
          expect(Math.abs(dietBox.y - restBox.y)).toBeLessThan(2);
        } else if (width <= 390) {
          expect(restBox.y).toBeGreaterThanOrEqual(dietBox.y + dietBox.height - 1);
          expect(Math.abs(restBox.x - dietBox.x)).toBeLessThan(2);
        }
        expect(await noOverflow()).toBe(true);

        if (width >= 1280) {
          await expect(training.getByRole("heading", { name: "2. 改善转身稳定性", exact: true })).toBeVisible();
          const phaseCards = training.getByRole("list", { name: "进阶周期", exact: true });
          await expect(phaseCards.getByText(cycle.phases[0].guidance, { exact: true })).toBeVisible();
          await expect(training.getByRole("paragraph").filter({ hasText: "提高小幅转向时的稳定感和安全感。" })).toBeVisible();
        } else {
          await expect(training.getByRole("paragraph").filter({ hasText: cycle.phases[0].guidance })).toBeVisible();
        }
        const retestHeading = page.getByRole("heading", { name: "照片复测", exact: true });
        await expect(retestHeading).toBeVisible();
        if (width >= 1280) {
          const directions = (await training.boundingBox())!;
          const retest = (await retestHeading.locator("..").boundingBox())!;
          expect(retest.y).toBeGreaterThan(directions.y + directions.height);
        }
        await expect(page.getByRole("img", { name: /行动思维导图/ })).toBeVisible();
        await expect(page.getByRole("button", { name: "下载 PNG" })).toHaveCount(0);
        expect(await noOverflow()).toBe(true);
        if (width === 390 || width === 1280) await captureLayout(page, testInfo, `student-report-${width}`);
        await page.getByRole("button", { name: "查看大图" }).click();
        await expect(page.getByRole("dialog", { name: "放大的行动思维导图" })).toBeVisible();
        expect(await noOverflow()).toBe(true);
        await page.getByRole("button", { name: "关闭大图" }).click();
        if (width === 390) {
          const planComments = page.getByRole("region", { name: "计划留言", exact: true });
          await planComments.getByLabel("写下你的问题或练习感受").fill("手机端合成学生留言");
          await planComments.getByRole("button", { name: "发送留言" }).click();
          await expect(planComments.getByText("手机端合成学生留言")).toBeVisible();
        }
      } finally {
        await display.close();
      }
    }
    await success(await guest.post(`${accessPath}/comments`, {
      data: { targetType: "plan", targetId: secondPlan.id, body: "合成学生留言" },
    }));
    expect((await detail()).comments.some((entry) => entry.body === "合成学生留言")).toBe(true);
    expect((await detail()).comments.some((entry) => entry.body === "手机端合成学生留言" && entry.targetId === secondPlan.id)).toBe(true);
    const staffBrowser = await browser.newContext({
      storageState: await teacher.storageState(), viewport: { width: 390, height: 844 },
    });
    let scheduledPlanId = "";
    try {
      const staffPage = await staffBrowser.newPage();
      const currentDraft = async () => (await detail()).plans.find((entry) => entry.assessmentId === latestReviewId && entry.status === "draft")!;
      const reviewDraft = await currentDraft();
      const latestReportPath = `${studentWorkspace}/preview?assessment=${latestReviewId}`;
      const planPath = `${studentWorkspace}/plan?plan=${reviewDraft.id}`;
      const planURL = new URL(planPath, baseURL).href;
      const shareTask = `${studentWorkspace}/share`;
      const publicationTask = `${studentWorkspace}/publication/${latestReviewId}`;
      await staffPage.goto(latestReportPath);
      await expect(staffPage.getByText("老师预览 · 训练建议草案")).toBeVisible();
      await expect(staffPage.getByRole("heading", { name: "未公开的合成观察" })).toBeVisible();
      const reportHeading = staffPage.getByRole("heading", { name: reportName });
      await expect(reportHeading).toBeVisible();
      expect(await staffPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await expect(staffPage.getByRole("button", { name: "发送留言" })).toHaveCount(0);
      await staffPage.setViewportSize({ width: 1280, height: 1024 });
      const navigation = staffPage.getByRole("navigation", { name: "主导航" });
      await expect(navigation.getByRole("link", { name: "训练方案", exact: true })).toHaveAttribute("href", new RegExp(`^${studentWorkspace}/plan(?:\\?plan=${reviewDraft.id})?$`));
      await expect(staffPage.getByRole("link", { name: "返回档案列表" })).toHaveAttribute("href", "/workspace");
      const shareReport = staffPage.getByRole("link", { name: "分享报告给会员", exact: true });
      await expect(shareReport).toHaveAttribute("href", shareTask);
      await staffPage.getByLabel("计划版本", { exact: true }).selectOption(firstPlan.id);
      await expect(staffPage.getByRole("figure", { name: "周期规划甘特图", exact: true })).toHaveCount(0);
      await expect(staffPage.getByRole("heading", { name: "站立控制", exact: true })).toBeVisible();
      await shareReport.click();
      await expect(staffPage).toHaveURL(new URL(shareTask, baseURL).href);
      await expect(staffPage.getByRole("heading", { name: "学生分享", exact: true, level: 1 })).toBeVisible();

      await staffPage.setViewportSize({ width: 390, height: 844 });
      await staffPage.goto(latestReportPath);
      const exitReport = staffPage.getByRole("link", { name: "关闭", exact: true });
      await expect(exitReport).toHaveAttribute("href", "/workspace");
      await exitReport.click();
      await expect(staffPage).toHaveURL(new URL("/workspace", baseURL).href);
      await expect(staffPage.getByRole("searchbox", { name: "搜索学生", exact: true })).toBeVisible();

      await staffPage.goto(latestReportPath);
      const openActions = staffPage.getByRole("button", { name: "档案操作", exact: true });
      const actions = staffPage.getByRole("dialog", { name: "档案操作", exact: true });
      await openActions.click();
      await expect(actions.getByRole("link", { name: "学生分享", exact: true })).toHaveAttribute("href", shareTask);
      await expect(actions.getByRole("link", { name: "重新评估", exact: true })).toHaveCount(0);
      const publication = actions.getByRole("link", { name: "发布范围与留言", exact: true });
      await expect(publication).toHaveAttribute("href", publicationTask);
      await publication.click();
      await expect(staffPage).toHaveURL(new URL(publicationTask, baseURL).href);
      await expect(staffPage.getByRole("heading", { name: "发布范围与留言", exact: true, level: 1 })).toBeVisible();

      await staffPage.goto(latestReportPath);
      await openActions.click();
      const trainingPlan = actions.getByRole("link", { name: "训练方案", exact: true });
      await expect(trainingPlan).toHaveAttribute("href", planPath);
      await trainingPlan.click();
      await expect(staffPage).toHaveURL(planURL);
      await expect(staffPage.getByRole("heading", { name: "训练方案", exact: true, level: 1 })).toBeVisible();
      expect(await staffPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      const mobileNavigation = staffPage.getByRole("navigation", { name: "手机端底部导航" });
      await expect(mobileNavigation).toHaveCount(1);
      await expect(mobileNavigation.getByRole("link", { name: "方案", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(staffPage.locator(`a[href^="${studentWorkspace}/preview"]:visible`).first()).toBeVisible();
      await expect(navigation).toHaveCount(0);
      await staffPage.setViewportSize({ width: 1280, height: 1024 });
      await expect(navigation).toHaveCount(1);
      await expect(mobileNavigation).toHaveCount(0);
      expect(await staffPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
      await staffPage.setViewportSize({ width: 390, height: 844 });
      const edit = staffPage.getByRole("button", { name: "编辑方案" });
      const direction = staffPage.getByRole("textbox", { name: "训练方向", exact: true }).first();
      await expect(staffPage.getByRole("heading", { name: "巩固足底支撑" })).toBeVisible();
      await expect(direction).toHaveCount(0);
      await edit.click();
      await direction.fill("老师修改后的训练方向");
      await expect(staffPage.getByText("复测指标", { exact: false })).toHaveCount(0);
      await expect(staffPage.getByText("课次与动作", { exact: false })).toHaveCount(0);
      await staffPage.getByRole("button", { name: "保存草案" }).click();
      await expect(staffPage.getByRole("heading", { name: "老师修改后的训练方向" })).toBeVisible();
      await expect(direction).toHaveCount(0);
      const draft = await currentDraft();
      scheduledPlanId = draft.id;
      const schedulePath = `/api/plans/${draft.id}/schedule`;
      const scheduleBefore = await success<{ task: null }>(await teacher.get(schedulePath));
      expect(scheduleBefore.task).toBeNull();
      expect((await other.get(schedulePath)).status()).toBe(404);
      expect((await guest.get(schedulePath)).status()).toBe(401);
      const assessmentBefore = (await detail()).assessments.find((record) => record.id === latestReviewId);
      const generateSchedule = async (plan: Plan) => {
        const payload = { revision: plan.revision, lessonCount: 2, requestId: randomUUID() };
        const started = await teacher.post(schedulePath, { data: payload });
        expect(started.status()).toBe(202);
        const { task } = await success<{ task: { id: string; lessonCount: number } }>(started);
        expect(task.lessonCount).toBe(2);
        await expect.poll(async () => (await success<{ task: { id: string; status: string } }>(
          await teacher.get(schedulePath),
        )).task, { timeout: 25_000 }).toMatchObject({ id: task.id, status: "succeeded" });
        const { task: repeated } = await success<{ task: { id: string } }>(await teacher.post(schedulePath, { data: payload }));
        expect(repeated.id).toBe(task.id);
        const updated = await currentDraft();
        expect(updated.revision).toBe(plan.revision + 1);
        expect(updated.content.schedule).toEqual(scheduledLessons);
        expect(updated.content.cycle).toEqual(cycle);
        return updated;
      };
      const scheduled = await generateSchedule(draft);
      expect(seen.schedules).toHaveLength(1);
      expect(seen.schedules[0]).toMatchObject({ images: 0, strict: true });
      expect(seen.schedules[0].text).toContain('"课次":2');
      expect(seen.schedules[0].text).toContain("老师修改后的训练方向");
      expect(seen.schedules[0].text).toContain('"recommendedMax":48');
      expect(seen.schedules[0].text).toContain(cycle.phases[0].milestone);
      expect((await shared()).plans.some((entry) => entry.id === draft.id || entry.content.schedule)).toBe(false);
      const { plan: reedited } = await success<{ plan: Plan }>(await teacher.patch(`/api/plans/${draft.id}`, {
        data: {
          revision: scheduled.revision,
          content: {
            ...scheduled.content,
            trainingDirections: scheduled.content.trainingDirections!.map((item, index) => index ? item : {
              ...item, guidance: "先确认自然站立时的呼吸，再尝试小幅调整双脚支撑。",
            }),
          },
        },
      }));
      expect(reedited.content.schedule).toBeUndefined();
      await staffPage.reload();
      await expect(staffPage).toHaveURL(planURL);
      await expect(mobileNavigation.getByRole("link", { name: "方案", exact: true })).toHaveAttribute("aria-current", "page");
      await staffPage.getByLabel("排课课次").fill("2");
      await staffPage.getByRole("button", { name: "生成详细排课", exact: true }).click();
      await expect(staffPage.getByText("建立舒适站立", { exact: true })).toBeVisible({ timeout: 25_000 });
      expect((await currentDraft()).content.schedule).toEqual(scheduledLessons);
      expect(seen.schedules).toHaveLength(2);
      expect((await detail()).assessments.find((record) => record.id === latestReviewId)).toEqual(assessmentBefore);
      await staffPage.reload();
      await expect(staffPage).toHaveURL(planURL);
      await expect(staffPage.getByRole("heading", { name: "老师修改后的训练方向" })).toBeVisible();
      const downloadButton = staffPage.getByRole("button", { name: "下载 PNG" }).first();
      await expect(downloadButton).toBeVisible();
      const pendingDownload = staffPage.waitForEvent("download");
      await downloadButton.click();
      const file = await (await pendingDownload).path();
      expect((await readFile(file)).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      await staffPage.getByRole("button", { name: "发布方案" }).click();
      await staffPage.getByRole("dialog", { name: "发布阶段计划" }).getByRole("button", { name: "确认发布" }).click();
      await expect(staffPage).toHaveURL(new URL(`${studentWorkspace}/plan?plan=${scheduledPlanId}`, baseURL).href);
      await expect(staffPage.getByText("计划已发布，学生可以查看此版本。")).toBeVisible();
      expect((await shared()).plans).toHaveLength(3);
      expect((await shared()).plans.find((entry) => entry.id === scheduledPlanId)?.content.schedule).toEqual(scheduledLessons);
      expect((await teacher.post(schedulePath, { data: { revision: scheduled.revision, lessonCount: 2, requestId: randomUUID() } })).status()).toBe(409);
    } finally {
      await staffBrowser.close();
    }
    const scheduledBrowser = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const page = await scheduledBrowser.newPage();
      await page.goto(`/s/${share.token}`);
      await page.getByLabel("访问码").fill(code);
      await page.getByRole("button", { name: /查看训练档案|查看身体评估报告/ }).click();
      await page.getByLabel("计划版本").selectOption(scheduledPlanId);
      await page.setViewportSize({ width: 320, height: 760 });
      await expect(page.getByRole("heading", { name: "阶段 1 适应期 · 单节结构", exact: true })).toBeVisible();
      await expect(page.getByRole("figure", { name: "周期规划甘特图", exact: true }).getByText("第43–48节 (12%)", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: "详细排课", exact: true }).click();
      await expect(page).toHaveURL(/#report-schedule$/);
      await expect(page.locator("#report-schedule").getByRole("heading", { name: "详细排课 · 共 2 节" })).toBeVisible();
      const firstCourse = page.getByText("建立舒适站立", { exact: true });
      await expect(firstCourse).toBeVisible();
      await expect(page.getByText("练习稳定转向", { exact: false }).first()).toBeVisible();
      const dose = page.getByText("2 轮，每轮 30 秒", { exact: true });
      await expect(dose).toBeHidden();
      await firstCourse.click();
      await expect(dose).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    } finally {
      await scheduledBrowser.close();
    }
    await success(await teacher.post(sharePath, { data: { code, expiresAt: new Date(Date.now() + 4000).toISOString() } }));
    await success(await guest.post(`${accessPath}/verify`, { data: { code } }));
    await expect.poll(async () => (await guest.get(accessPath)).status(), { timeout: 6500 }).toBe(410);
    await success(await teacher.post(sharePath, { data: { code: "927458", expiresAt: null } }));
    expect((await guest.get(accessPath)).status()).toBe(401);
    expect((await guest.post(`${accessPath}/verify`, { data: { code } })).status()).toBe(401);
    await success(await guest.post(`${accessPath}/verify`, { data: { code: "927458" } }));
    await success(await teacher.delete(sharePath));
    expect((await guest.get(accessPath)).status()).toBe(410);
  } finally {
    await admin.patch("/api/settings", { data: { values: {
      OPENAI_BASE_URL: null, OPENAI_MODEL: null, OPENAI_API_KEY: null,
    } } }).catch(() => undefined);
    await Promise.all([admin.dispose(), teacher.dispose(), other.dispose(), guest.dispose()]);
    service.closeAllConnections();
    await new Promise<void>((resolve) => service.close(() => resolve()));
  }
});
