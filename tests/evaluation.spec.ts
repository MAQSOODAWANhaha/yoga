import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { modelTextOutput, sendModelStream } from "../src/server/evaluation/model-sse-fixture";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type APIResponse, type Locator, type Page, type TestInfo } from "@playwright/test";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import sharp from "sharp";
import { blankAssessment, photoLabels, photoViews, type Photo, type PhotoView, type Plan, type Share, type StudentDetail } from "../src/lib/contracts";
import type { ShareView } from "../src/lib/report-contracts";
import { acceptedCycle, cycleGate, cycleOutline, cyclePhase, cycleStatus, finishCycle, generateCycle } from "./cycle-fixture";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), "Staff login").toBeTruthy();
}

async function chooseSelectOption(page: Page, trigger: Locator, optionText: string | RegExp) {
  await trigger.click();
  await page.getByRole("option", { name: optionText }).first().click();
}

/** 报告顶部「历史记录」抽屉里切换评估 */
async function chooseHistory(page: Page, name: RegExp) {
  await page.getByRole("button", { name: /^历史记录/ }).click();
  await page.getByRole("dialog", { name: "历史记录" }).getByRole("button", { name }).click();
}

/** 会员手机端章节折叠成一行，一次只展开一个；桌面不折叠时不做任何事 */
async function openChapter(page: Page, id: string) {
  const section = page.locator(`#${id}`);
  if (await section.getAttribute("data-fold") !== "closed") return;
  await section.locator("header button[aria-expanded]").first().click();
  await expect(section).toHaveAttribute("data-fold", "open");
  // 展开后页面会平滑滚到该章节，等滚动停下再量位置
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const start = scrollY;
    setTimeout(() => resolve(scrollY === start), 120);
  }))).toBe(true);
}

function sampleClass(yoga: string, pilates: string, transfer: string, simplification: string, progression: string) {
  return {
    duration_minutes: 60,
    blocks: [
      { title: "呼吸准备", minutes: 5, instruction: "坐稳后做四轮轻松呼吸，确认今天的舒适范围。" },
      { title: "瑜伽体式", minutes: 10, instruction: yoga },
      { title: "普拉提主练", minutes: 20, instruction: pilates },
      { title: "动作串联", minutes: 15, instruction: transfer },
      { title: "放松与回顾", minutes: 10, instruction: "仰卧屈膝休息，缓慢起身，回顾当天的支撑感受。" },
    ],
    simplification,
    progression,
  };
}

async function captureLayout(page: Page, testInfo: TestInfo, name: string) {
  if (process.env.YOGA_CAPTURE_LAYOUT !== "1") return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Trigger the normal scroll reveal before capturing the whole report.
    for (let top = 0; top < document.body.scrollHeight; top += window.innerHeight * 0.7) {
      window.scrollTo({ top, behavior: "instant" });
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test("RustFS, durable evaluation, publishing and phone access are connected", async ({ playwright, browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;
  if (!adminEmail || !adminPassword || !baseURL || !databaseUrl) throw new Error("Provide the isolated E2E environment");
  let phaseGate: { all: Promise<void>; third: Promise<void> } | undefined;
  const seen = {
    phases: [] as number[],
    evaluations: [] as { text: string; images: number; fingerprints: string[]; format: string; strict: boolean }[],
    cyclePlans: [] as { text: string; format: string; strict: boolean }[],
    rejectProbe: false,
    rejectEvaluation: false,
    repeatClass: false,
  };
  const cycle = {
    recommended_min: 36,
    recommended_max: 48,
    weekly_lessons: 3,
    phases: [
      {
        title: "适应期", guidance: "在舒适站姿中观察双脚支撑。", target: "熟悉练习范围。", milestone: "老师复核站姿支撑。",
        weekly_action: "每周：老师协助找到舒适站距。", daily_action: "每日：坐姿感受双脚踩地，保持三轮呼吸。",
        sample_class: sampleClass(
          "坐姿猫牛式，配合自然呼吸重复四次。",
          "仰卧屈膝，呼气交替滑动脚跟，每侧三次，组间休息。",
          "坐姿踩地后扶椅起身，回到山式，重复三次。",
          "起身费力时只练坐姿踩地。", "能扶椅平稳起身并放松呼吸后练习移重。",
        ),
      },
      {
        title: "强化期", guidance: "在有支撑时练习轻缓的重心转移。", target: "增强稳定感。", milestone: "小幅转身时能稳住。",
        weekly_action: "每周：逐渐增加可控的移重范围。", daily_action: "每日：在稳固支撑旁练习三次小幅移重。",
        sample_class: sampleClass(
          "扶椅山式站稳，左右移重各三次，保持呼吸。",
          "由老师指导做核心床足部推蹬，呼气推开，慢慢回程，两轮各四次，轮间休息。",
          "回到站姿，借助支撑交替移重和回正，每侧两次。",
          "器械练习可改成仰卧屈膝踩垫。", "能平稳移重并回到中间后加入小步转向。",
        ),
      },
      {
        title: "整合期", guidance: "将可在支撑下完成的转向纳入日常练习。", target: "迁移已掌握的练习。", milestone: "课堂核对转向表现。",
        weekly_action: "每周：把分解练习连成移步与回正。", daily_action: "每日：坐姿小幅转动上背，每侧两次。",
        sample_class: sampleClass(
          "坐姿脊柱扭转，呼气小幅转动，吸气回正，每侧三次。",
          "侧卧开书式交替练习胸廓转动，每侧四次，换侧前休息。",
          "老师看护下扶椅移步转向，停稳后回到山式，左右各两次。",
          "转向不稳时先分解为移重和停稳。", "能在支撑下完成转向并停稳后尝试自主控制节奏。",
        ),
      },
      {
        title: "巩固期", guidance: "保留可重复完成且感觉舒适的训练。", target: "巩固当前进展。", milestone: "同机位复拍观察变化。",
        weekly_action: "每周：根据稳定感自主选择熟悉的支撑版本。", daily_action: "每日：做一轮学过的呼吸与站姿组合。",
        sample_class: sampleClass(
          "山式接扶椅微屈膝，呼气起身，连续练习三次。",
          "仰卧交替抬脚，慢慢落回地面，保持呼吸，每侧三次，轮间休息。",
          "自主安排起身、扶椅移步和回正的节奏，两轮之间检查稳定感。",
          "疲劳时坐下休息，再选最熟悉的分解动作。", "能自主选用适宜支撑且转向稳定时，与老师复核下一步。",
        ),
      },
    ],
  };
  const defaultTimeline = {
    total_sessions: 48,
    weekly_lessons: 3,
    estimated_weeks: 16,
    segments: [
      { first_lesson: 1, last_lesson: 9, lesson_count: 9 },
      { first_lesson: 10, last_lesson: 27, lesson_count: 18 },
      { first_lesson: 28, last_lesson: 42, lesson_count: 15 },
      { first_lesson: 43, last_lesson: 48, lesson_count: 6 },
    ],
  };
  const phaseRanges = {
    36: ["1–7", "8–21", "22–32", "33–36"],
    48: defaultTimeline.segments.map(({ first_lesson, last_lesson }) => `${first_lesson}–${last_lesson}`),
    60: ["1–11", "12–34", "35–53", "54–60"],
  };
  const expectClassPlan = async (page: Page, total: keyof typeof phaseRanges) => {
    const lesson = page.getByRole("region", { name: "阶段代表课", exact: true });
    await expect(lesson).toBeVisible();
    await expect(page.locator('figure[aria-label="周期规划甘特图"]')).toHaveCount(0);
    const choices = lesson.getByRole("group", { name: "选择训练阶段", exact: true });
    const buttons = choices.getByRole("button");
    await expect(buttons).toHaveCount(4);
    await expect(buttons).toContainText(phaseRanges[total].map((range) => `第 ${range} 节`));
    await expect(buttons).toContainText(cycle.phases.map(({ title }) => title));
    await expect(choices).not.toContainText("%");
  };
  const expectSampleClass = async (training: Locator, index: number) => {
    const phase = cycle.phases[index];
    const lesson = training.getByRole("region", { name: "阶段代表课", exact: true });
    const button = lesson.getByRole("group", { name: "选择训练阶段", exact: true }).getByRole("button").nth(index);
    if (index > 0) await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(lesson.getByRole("heading", { name: `第 ${index + 1} 阶段代表课 · ${phase.title}` })).toBeVisible();
    await expect(lesson.getByText(phase.guidance, { exact: true })).toBeVisible();
    await expect(lesson).toContainText(phase.target);
    await expect(lesson).toContainText(phase.milestone);
    await expect(lesson).toContainText(/60\s*分钟/);
    const blocks = lesson.getByRole("list", { name: "课堂环节" }).getByRole("listitem");
    await expect(blocks).toHaveCount(phase.sample_class.blocks.length);
    await expect(blocks).toContainText(phase.sample_class.blocks.map(({ minutes }) => `${minutes} 分钟`));
    await expect(blocks).toContainText(phase.sample_class.blocks.map(({ title }) => title));
    await expect(blocks).toContainText(phase.sample_class.blocks.map(({ instruction }) => instruction));
    await expect(lesson).toContainText(phase.sample_class.simplification);
    await expect(lesson).toContainText(phase.sample_class.progression);
    await expect(lesson.getByText(phase.weekly_action.replace(/^每周：/, ""), { exact: true })).toBeVisible();
    await expect(lesson.getByText(phase.daily_action.replace(/^每日：/, ""), { exact: true })).toBeVisible();
  };
  const sleepHours = "每晚建议睡7–9小时，可先沿用平时约8小时的安排。";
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
    grade: "B" as const,
    status: "课堂转向练习时需要扶椅。",
    priority: "先核对有支撑时的小幅转向。",
    daily_impact: "学生反馈练习中转向比较费力。",
    outlook: "",
    chain: [{ text: "转向前先观察双脚支撑和重心移动。", evidence: "老师记录学生转向时需要扶椅。" }],
    causes: [{ text: "转向时的重心控制有待动作复核。", evidence: "学生反馈单凭脚下支撑完成转向较难。" }],
    risks: [{ text: "现阶段独自练习时的转向稳定性可能不足。", evidence: "课堂记录中扶椅可提供额外支撑。" }],
    risk_advice: "建议在 4 周适应期内先建立稳固足底支撑。",
    priorities: [
      { title: "稳固足底", note: "先建立舒适站姿支撑" },
      { title: "控制重心", note: "小幅转向先有支撑" },
      { title: "肩线复核", note: "下次同机位确认" },
    ],
  };
  const { chain, causes, risks, risk_advice, priorities, ...summaryDetails } = assessmentDetails;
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
      } else if (input.text.format.name === "yoga_cycle_outline") {
        if (images.length) throw new Error("Planning must never send assessment photos");
        const promptText = items.map((entry) => entry.text ?? "").join("\n");
        seen.cyclePlans.push({
          text: promptText,
          format: input.text.format.name,
          strict: input.text.format.strict,
        });
        const { total_sessions: total } = JSON.parse(promptText) as { total_sessions: number };
        if (!Number.isInteger(total)) throw new Error("Cycle prompt omitted total_sessions");
        const c1 = Math.max(1, Math.round(total * 0.1875));
        const c2 = Math.max(1, Math.round(total * 0.375));
        const c3 = Math.max(1, Math.round(total * 0.3125));
        const counts = [c1, c2, c3, Math.max(1, total - c1 - c2 - c3)];
        value = cycleOutline("稳支撑 · 控重心", cycle.phases.map((phase, idx) => ({ ...phase, lessons: counts[idx] })), [
          { lesson: Math.max(1, Math.round(total * 0.25)), views: "正/侧", focus: "核对双脚对称站姿与转身控制" },
          { lesson: Math.max(2, Math.round(total * 0.5)), views: "三视角", focus: "全面复测站姿稳定性" },
          { lesson: total, views: "三视角", focus: "核对阶段目标是否达到" },
        ]);
      } else if (input.text.format.name === "yoga_cycle_expand_1") {
        const { assigned_phases: assigned, outline } = JSON.parse(items[0].text!);
        if (images.length || !input.text.format.strict || outline.phases.length !== 4 || assigned.length !== 1) {
          throw new Error("Expected one text-only phase expansion with the complete outline");
        }
        const number = assigned[0];
        seen.phases.push(number);
        const gate = phaseGate;
        if (gate) await gate.all;
        const phase = cycle.phases[number - 1];
        let sample = seen.repeatClass ? cycle.phases[0].sample_class : phase.sample_class;
        if (gate && number === 3) {
          await gate.third;
          sample = { ...sample, duration_minutes: 59 };
        }
        value = cyclePhase(number, { ...phase, sample_class: sample });
      } else {
        seen.evaluations.push({
          images: images.length,
          fingerprints: images.map(({ image_url }) => createHash("sha256").update(image_url ?? "").digest("hex")),
          text: items.map((entry) => entry.text ?? "").join("\n"),
          format: input.text.format.name, strict: input.text.format.strict,
        });
        value = {
          mismatched_views: [],
          analysis_result: {
            summary: "反馈提到转身时需要扶椅，可先关注转向时的稳定感。正面照片受机位影响，肩线待老师确认。",
            observations: [
              {
                title: "转身支撑", text: "课堂反馈提到转身时需要扶椅。", impact: "练习中转向时需要扶椅。",
                evidence: "老师录入的课堂反馈。", source: "reported", view: null, comparable: null, severity: "mild", measure: "轻度受限", reference: "转向需扶椅辅助",
              },
              {
                title: "肩线待核对", text: "本次照片中的肩线受机位影响，建议重拍。", impact: null,
                evidence: "本次评估正面照片，镜头略有倾斜。", source: "photo", view: "front", comparable: false, severity: null, measure: null, reference: null,
              },
              {
                title: "未公开的合成观察", text: "这条背面观察留给老师核对。", impact: null,
                evidence: "本次评估背面照片。", source: "photo", view: "back", comparable: null, severity: "moderate", measure: null, reference: null,
              },
            ],
            highlights: ["老师已记录同侧站立表现。"],
            details: assessmentDetails,
            review_notes: ["正面镜头略有倾斜，建议下次复拍核对水平机位。"],
            posture_metrics: [
              { label: "骨盆后倾角", value: 14, unit: "°", normal_min: 5, normal_max: 10, view: "side", note: "站姿骨盆略后倾", target: "目标回归 5°–10°" },
            ],
            photo_marks: [
              { view: "front", caption: "肩线轻度倾斜", points: [{ x: 35, y: 28 }, { x: 65, y: 30 }], line: true },
            ],
            region_checks: [
              { view: "front", region: "shoulder", status: "mild", text: "合成肩线略有倾斜" },
              { view: "side", region: "head_neck", status: "mild", text: "合成耳屏略在肩峰前方" },
              { view: "back", region: "pelvis", status: "hidden", text: "合成衣物遮挡腰髋" },
            ],
            landmarks: [
              { view: "side", name: "ear", x: 52, y: 16, confidence: "high" },
              { view: "side", name: "shoulder", x: 50, y: 26, confidence: "high" },
              { view: "front", name: "image_left_hip", x: 40, y: 50, confidence: "low" },
            ],
            muscle_patterns: [
              { title: "合成头前引倾向", likely_tight: "胸小肌、上斜方肌", likely_weak: "深层颈屈肌", basis: "合成侧面所见", confirm_test: "合成颈屈肌耐力测试" },
            ],
            screening_tests: [
              { name: "合成靠墙站立", purpose: "确认头颈位置", observe: "后脑能否轻松贴墙", record: "掌 / 拳" },
              { name: "合成单腿站立", purpose: "比较左右支撑", observe: "骨盆是否下沉", record: "左 / 右秒数" },
              { name: "合成徒手深蹲", purpose: "观察下肢力线", observe: "膝盖方向", record: "正常 / 代偿点" },
            ],
            goal_advice: [{ goal: "体态调整", title: "合成日常姿势", text: "合成专项建议：办公每 45 分钟起身活动。" }],
          },
          plan: {
            goals: ["体态调整"],
            expected_at: null,
            rationale: "先建立稳固支撑，再练习重心转移，期末用相同机位复拍。",
            focus: "稳支撑 · 控重心",
            cycle_recommendation: {
              recommended_min: cycle.recommended_min,
              recommended_max: cycle.recommended_max,
              weekly_lessons: cycle.weekly_lessons,
            },
            training_directions: [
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
              training_day: "练习前按需饮水，练习后照常安排正餐。",
              daily_kcal: 1850,
              macros: [
                { label: "蛋白", percent: 30, note: "护肌防流失" },
                { label: "碳水", percent: 45, note: "稳血糖供能" },
                { label: "脂肪", percent: 25, note: "抗炎护关节" },
              ],
              hydration: "每日饮水 1,800 ml · 少含糖饮料",
              weight_goal: null,
            },
            recovery: {
              ...recovery,
              sleep_hours: sleepHours,
              positions: [{ title: "仰卧 · 膝下垫薄枕", text: "帮助放松腰骶与腿后侧。" }],
              routine: "睡前放松：腹式呼吸 5 分钟",
            },
          },
        };
      }
      sendModelStream(response, { output: modelTextOutput(value) });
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
  const student_name = "手机验收样例";
  const reportName = new RegExp(`^(体态分析报告 — ${student_name}|${student_name} · (?:体态分析报告|评估与方案))$`);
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
      openai_base_url: gateway, openai_model: "synthetic-vision", openai_api_key: "fixture-only-key", openai_timeout_ms: "8000",
    };
    const settings = await success<{ settings: Record<string, { source: string; value: string | null }> }>(
      await admin.patch("/api/settings", { data: { values: modelValues } }),
    );
    expect(settings.settings.openai_model.source).toBe("manual");
    expect(settings.settings.openai_api_key.value).toBeNull();
    expect(settings.settings.openai_timeout_ms).toMatchObject({ source: "manual", value: "8000" });
    const fallback = await success<typeof settings>(await admin.patch("/api/settings", { data: { values: { openai_timeout_ms: null } } }));
    expect(fallback.settings.openai_timeout_ms.source).toBe("env");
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
      await teacher.post("/api/students", { data: { name: student_name } }),
    );
    const studentPath = `/api/students/${student.id}`;
    const studentWorkspace = `/workspace/students/${student.id}`;
    const detail = async () => success<StudentDetail>(await teacher.get(studentPath));
    const requestGeneration = (path: string, id = randomUUID()) => teacher.post(`${path}/generate`, { data: { request_id: id } });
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
      ...blankAssessment, age: 33, gender: "female" as const, weight_kg: 62, height_cm: 168, waist_cm: 76,
      diet_notes: "合成饮食记录，较常吃豆制品。", sleep_notes: "合成作息记录，工作日常晚睡。",
      feedback: "练习中转向时需要扶椅。", experience: "有垫上普拉提经验", history: "曾有腕部不适",
      consent: true, goals: ["体态调整", "测试自定义长目标".repeat(12)], professional_advice: "合成专业备注",
    };
    let initialId = "";
    const intakeBrowser = await browser.newContext({
      storageState: await teacher.storageState(), viewport: { width: 1280, height: 1024 },
    });
    try {
      const page = await intakeBrowser.newPage();
      const intakeViewport = page.viewportSize()!;
      await page.goto("/workspace/assessment/new");
      const sideCard = page.locator("#photo-side");
      await sideCard.getByLabel("上传侧面照片", { exact: true }).setInputFiles({
        name: "side-preview.png", mimeType: "image/png",
        buffer: await sharp({ create: { width: 32, height: 48, channels: 3, background: "#dad0be" } }).png().toBuffer(),
      });
      await expect(sideCard.getByRole("img", { name: "侧面照片", exact: true })).toHaveAttribute("src", /^blob:/);
      const controls = [
        { name: "所拍侧别", locator: sideCard.getByRole("combobox", { name: "所拍侧别", exact: true }) },
        { name: "重拍", locator: sideCard.getByRole("button", { name: "重拍", exact: true }) },
        { name: "删除侧面照片", locator: sideCard.getByRole("button", { name: "删除侧面照片", exact: true }) },
      ];
      for (const { width, height } of [{ width: 320, height: 760 }, { width: 390, height: 956 }, { width: 1024, height: 900 }, intakeViewport]) {
        await page.setViewportSize({ width, height });
        const card = (await sideCard.boundingBox())!;
        const bounds = await Promise.all(controls.map(async ({ name, locator }) => {
          await expect(locator).toBeVisible();
          return { name, ...(await locator.boundingBox())! };
        }));
        for (const [index, box] of bounds.entries()) {
          const { name } = box;
          expect(box.x, `${width}px ${name} left edge`).toBeGreaterThanOrEqual(card.x - 1);
          expect(box.x + box.width, `${width}px ${name} right edge`).toBeLessThanOrEqual(card.x + card.width + 1);
          expect(box.y, `${width}px ${name} top edge`).toBeGreaterThanOrEqual(card.y - 1);
          expect(box.y + box.height, `${width}px ${name} bottom edge`).toBeLessThanOrEqual(card.y + card.height + 1);
          for (const previous of bounds.slice(0, index)) {
            const gap = Math.max(
              box.x - previous.x - previous.width, previous.x - box.x - box.width,
              box.y - previous.y - previous.height, previous.y - box.y - box.height,
            );
            expect(gap, `${width}px ${previous.name} and ${name} focus clearance`).toBeGreaterThanOrEqual(4);
          }
        }
      }
      await page.setViewportSize(intakeViewport);

      const oldRoute = await page.goto(studentWorkspace);
      expect(oldRoute?.status()).toBe(404);
      await expect(page).toHaveURL(new URL(studentWorkspace, baseURL).href);
      await page.goto("/workspace");
      const directoryRow = page.getByRole("table").getByRole("row").filter({ hasText: student_name });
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
      await expect(measurements.getByLabel(/^(会员)?姓名$/)).toHaveValue(student_name);
      await measurements.getByLabel(/^年龄/).fill(String(body.age));
      await measurements.getByLabel(/^身高/).fill(String(body.height_cm));
      await measurements.getByLabel(/^体重/).fill(String(body.weight_kg));
      await measurements.getByRole("radio", { name: "女性", exact: true }).check();
      await expect(measurements.getByLabel("BMI", { exact: true })).toHaveText("22.0");
      await measurements.getByLabel("评估备注与训练诉求", { exact: true }).fill(body.feedback);
      await measurements.getByRole("button", { name: "体态调整", exact: true }).click();
      await measurements.getByLabel("自定义训练目标").fill(body.goals[1]);
      await measurements.getByRole("button", { name: "添加目标", exact: true }).click();
      await measurements.getByText("补充资料与注意事项", { exact: true }).click();
      await measurements.getByLabel(/^腰围/).fill(String(body.waist_cm));
      await measurements.getByLabel("训练经验", { exact: true }).fill(body.experience);
      await measurements.getByLabel("既往伤病或手术", { exact: true }).fill(body.history);
      await measurements.getByLabel("专业评估建议", { exact: true }).fill(body.professional_advice);
      await measurements.getByLabel("饮食记录", { exact: true }).fill(body.diet_notes);
      await measurements.getByLabel("睡眠与作息记录", { exact: true }).fill(body.sleep_notes);
      await page.getByLabel("学生已同意使用照片进行 AI 评估", { exact: true }).check();
      await page.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect.poll(async () => (await detail()).assessments[0].input_data).toMatchObject({
        age: body.age, height_cm: body.height_cm, weight_kg: body.weight_kg, gender: body.gender,
        goals: body.goals, consent: true, waist_cm: body.waist_cm, feedback: body.feedback,
        professional_advice: body.professional_advice, diet_notes: body.diet_notes, sleep_notes: body.sleep_notes,
      });
      expect((await requestGeneration(initial)).status()).toBe(422);
      expect(seen.evaluations).toHaveLength(0);

      await chooseSelectOption(page, photos.getByLabel("所拍侧别"), "左侧");
      for (const view of photoViews) {
        const photoBuffer = await sharp({
          create: { width: 360 + photoViews.indexOf(view), height: 520, channels: 3, background: "#dad0be" },
        }).png().toBuffer();
        const upload = photos.getByLabel(`上传${photoLabels[view]}照片`, { exact: true });
        await expect(upload).toBeEnabled({ timeout: 20_000 });
        await upload.setInputFiles({
          name: `${view}.png`, mimeType: "image/png", buffer: photoBuffer,
        });
        await expect(photos.getByRole("img", { name: `${photoLabels[view]}照片`, exact: true })).toBeVisible({ timeout: 20_000 });
      }

      await page.goto("/workspace");
      await expect(directoryRow.getByText("待生成评估", { exact: true })).toBeVisible();
      await directoryRow.getByRole("button", { name: "继续评估", exact: true }).click();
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
      const failedDirectory = await success<{ students: Array<{ id: string; status: string; pending_assessment: { id: string; kind: string; photo_count: number; task_status: string | null } | null }> }>(
        await teacher.get("/api/students"),
      );
      expect(failedDirectory.students.find((entry) => entry.id === student.id)?.pending_assessment).toEqual({
        id: initialId, kind: "initial", photo_count: 3, task_status: "failed",
      });
      await page.goto("/workspace");
      await expect(page.getByRole("article").filter({ hasText: student_name }).getByText("分析失败", { exact: true })).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 1024 });
      await expect(page.getByRole("row").filter({ hasText: student_name }).getByText("分析失败", { exact: true })).toBeVisible();
      seen.rejectEvaluation = false;
    } finally {
      await intakeBrowser.close();
    }

    const initial = `/api/assessments/${initialId}`;
    const uploadViews = async (path: string, background: string, side: "left" | "right", views: readonly PhotoView[] = photoViews) => {
      const photoIds = [];
      for (const view of views) {
        const photoBytes = await sharp({
          create: { width: 360 + photoViews.indexOf(view), height: 520, channels: 3, background },
        }).png().toBuffer();
        const { photo } = await success<{ photo: Photo }>(await teacher.post(`${path}/photos`, { multipart: {
          file: { name: `${view}.png`, mimeType: "image/png", buffer: photoBytes },
          view,
          ...(view === "side" ? { side } : {}),
        } }));
        photoIds.push(photo.id);
      }
      return photoIds;
    };
    // Different storage records with identical picture content must stop before a model request.
    const repeated = await sharp({ create: { width: 360, height: 520, channels: 3, background: "#decfad" } }).png().toBuffer();
    for (const view of ["back", "side"]) {
      await success(await teacher.post(`${initial}/photos`, { multipart: {
        view, ...(view === "side" ? { side: "left" } : {}),
        file: { name: `${view}.png`, mimeType: "image/png", buffer: repeated },
      } }));
    }
    const callsBeforeDuplicate = seen.evaluations.length;
    await success(await requestGeneration(initial));
    await expect.poll(async () => (await detail()).assessments[0].task?.status).not.toMatch(/queued|running/);
    expect(seen.evaluations).toHaveLength(callsBeforeDuplicate);
    expect((await detail()).assessments[0].task?.error_message).toMatch(/背面.*侧面.*重复/);
    await uploadViews(initial, "#dad0be", "left", ["side"]);
    const sharePath = `${studentPath}/share`;
    const { share } = await success<{ share: Share }>(await teacher.post(sharePath, { data: { code, expires_at: null } }));
    const accessPath = `/api/share/${share.token}`;
    expect((await guest.get(accessPath)).status()).toBe(401);
    await success(await guest.post(`${accessPath}/verify`, { data: { code } }));
    const shared = async () => success<ShareView>(await guest.get(accessPath));
    expect(await shared()).toEqual({ version: 2, name: student_name, plans: [], assessments: [], comments: [] });
    const initialPhoto = (await detail()).assessments[0].photos[0].id;
    expect((await guest.get(`/api/photos/${initialPhoto}`)).status()).toBe(404);
    expect((await other.get(`/api/photos/${initialPhoto}`)).status()).toBe(404);
    const request_id = randomUUID();
    const generated = await success<{ task: { id: string } }>(await requestGeneration(initial, request_id));
    expect((await success<typeof generated>(await requestGeneration(initial, request_id))).task.id).toBe(generated.task.id);
    await waitForAssessment(initialId, "succeeded");
    const completedDirectory = await success<{ students: Array<{ id: string; status: string; pending_assessment: unknown }> }>(
      await teacher.get("/api/students"),
    );
    expect(completedDirectory.students.find((entry) => entry.id === student.id)).toMatchObject({
      status: "pending-plan", pending_assessment: null,
    });
    const initialRequest = seen.evaluations.at(-1)!;
    expect(initialRequest).toMatchObject({ images: 3, format: "yoga_evaluation_v17", strict: true });
    expect(seen.evaluations.at(-1)?.text).toContain("合成专业备注");
    const initialContext = JSON.parse(initialRequest.text.split("\n", 1)[0]);
    expect(initialContext.body_metrics).toMatchObject({ waist_cm: 76, adult_bmi: { value: 22 } });
    expect(initialContext.body_metrics.healthy_weight_kg).toEqual(expect.objectContaining({ min: expect.any(Number), max: expect.any(Number) }));
    expect(seen.evaluations.at(-1)?.text).toContain(body.diet_notes);
    expect(seen.evaluations.at(-1)?.text).toContain(body.sleep_notes);
    expect(initialContext.photo_evidence.previous).toBeNull();
    expect(initialContext.feedback_source).toBe("本次初评记录的评估备注与训练诉求");
    const previewPath = `${studentPath}/report-preview`;
    expect((await other.get(previewPath)).status()).toBe(404);
    expect((await guest.get(previewPath)).status()).toBe(401);
    expect((await admin.get(previewPath)).status()).toBe(200);
    const preview = await success<ShareView>(await teacher.get(previewPath));
    expect(preview.version).toBe(2);
    expect(preview.plans[0].status).toBe("draft");
    expect(preview.plans[0].content.training_directions).toHaveLength(2);
    expect(preview.plans[0].content.training_directions?.[1].target).toBe("提高小幅转向时的稳定感和安全感。");
    expect(preview.plans[0].content).not.toHaveProperty("lessons");
    expect(preview.plans[0].content).not.toHaveProperty("metrics");
    expect(preview.plans[0].content).not.toHaveProperty("schedule");
    expect(preview.plans[0].action_map.branches.map(({ title }) => title)).toEqual([
      "1. 体态矫正主线",
      "2. 饮食与配合",
      "3. 睡眠与习惯",
      "4. 复测与闭环",
    ]);
    expect(preview.plans[0].action_map.branches.every(({ entries }) => entries.length > 0)).toBe(true);
    expect(Array.isArray(preview.plans[0].retest_nodes)).toBe(true);
    expect(preview.plans[0].content.nutrition?.meals).toHaveLength(3);
    expect(preview.plans[0].content.recovery).toEqual({
      ...recovery,
      sleep_hours: sleepHours,
      positions: [{ title: "仰卧 · 膝下垫薄枕", text: "帮助放松腰骶与腿后侧。" }],
      routine: "睡前放松：腹式呼吸 5 分钟",
    });
    expect(preview.plans[0].content.cycle_recommendation).toEqual({
      recommended_min: cycle.recommended_min,
      recommended_max: cycle.recommended_max,
      weekly_lessons: cycle.weekly_lessons,
    });
    expect(preview.plans[0].content.cycle).toBeUndefined();
    expect(preview.plans[0].timeline).toBeUndefined();
    expect(preview.assessments[0].findings).toHaveLength(3);
    expect(preview.assessments[0].photos).toHaveLength(3);
    expect(preview.assessments[0].photo_comparisons).toEqual([]);
    expect(preview.assessments[0].summary).toMatchObject({ text: expect.any(String), ...summaryDetails });
    expect(preview.assessments[0].analysis).toEqual({ chain, causes, risks, risk_advice, priorities });
    expect(preview.assessments[0].metrics).toMatchObject({
      age: body.age, gender: body.gender, height_cm: body.height_cm, weight_kg: body.weight_kg, waist_cm: body.waist_cm,
      bmi: { value: 22, category: "normal", reference_weight_kg: { min: 52.2, max: 67.7 } },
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
      const generate = page.getByRole("button", { name: "生成规划方案", exact: true });
      const replan = page.getByRole("button", { name: "重新生成方案", exact: true });
      const lesson = page.getByRole("region", { name: "阶段代表课", exact: true });
      await expect(reportHeading).toBeVisible();
      await expect(page.getByRole("navigation", { name: "报告章节" })).toBeVisible();
      const plainBack = page.locator('#report-photos [data-guides][data-view="back"]');
      await expect(plainBack).toBeVisible();
      expect(await plainBack.evaluate((element) => getComputedStyle(element, "::before").content)).toBe("none");
      await expect(page.getByRole("heading", { name: "训练建议与周期规划", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "详细训练方案生成", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "请确认课程节数并生成详细方案", exact: true })).toBeVisible();
      await expect(lesson).toHaveCount(0);
      await expect(page.locator('figure[aria-label="周期规划甘特图"]')).toHaveCount(0);
      await expect(replan).toHaveCount(0);
      await expect(total).toHaveValue("48");
      await expect(total).toHaveAttribute("min", "12");
      await expect(total).toHaveAttribute("max", "120");
      for (const count of [24, 36, 48, 60]) {
        await expect(page.getByRole("button", { name: `${count}节`, exact: true })).toBeEnabled();
      }
      await page.getByRole("button", { name: "60节", exact: true }).click();
      await expect(total).toHaveValue("60");
      // Lose the 202 after the server commits, and fail the first status read too.
      const cycleRoute = "**/api/plans/*/cycle";
      const submissions: number[] = [];
      let statusReads = 0;
      await page.route(cycleRoute, async (route) => {
        if (route.request().method() === "POST") {
          submissions.push((await route.fetch()).status());
          return route.abort();
        }
        if (++statusReads === 1) return route.abort();
        return route.continue();
      });
      await generate.click();
      await expect(page.getByText("连接中断，正在确认任务是否已提交。无需重复提交。")).toBeVisible();
      await expect(total).toBeDisabled();
      await expect(lesson).toBeVisible({ timeout: 25_000 });
      await page.unroute(cycleRoute);
      expect(submissions).toEqual([202]);
      expect(statusReads).toBeGreaterThanOrEqual(2);
      await expect(page.getByText("已按 60 节生成并保存详细方案。", { exact: true })).toBeVisible();
      await expectClassPlan(page, 60);
      const cycleInput = JSON.parse(seen.cyclePlans.at(-1)!.text);
      expect(seen.cyclePlans.at(-1)).toMatchObject({ format: "yoga_cycle_outline", strict: true });
      expect(cycleInput.background).toEqual({ experience: body.experience, feedback: body.feedback, history: body.history });
      expect(cycleInput.observations[0]).toMatchObject({ source: "reported", evidence: "老师录入的课堂反馈。", impact: "练习中转向时需要扶椅。" });
      expect(cycleInput.observations.some((item: { comparable: boolean | null }) => item.comparable === false)).toBe(false);
      await expect(replan).toBeEnabled();
      await total.fill("48");
      await expectClassPlan(page, 60);

      // Hold all replies until four requests are in flight. Finish phase 3 last with a bad duration.
      const oldDraft = (await detail()).plans[0];
      const planPath = `/api/plans/${oldDraft.id}`;
      const cyclePath = `${planPath}/cycle`;
      const calls = seen.phases.length;
      const outlines = seen.cyclePlans.length;
      const gate = cycleGate();
      const third = cycleGate();
      const progress = page.getByRole("region", { name: "训练方案生成进度", exact: true });
      const retry = progress.getByRole("button", { name: "重试失败阶段", exact: true });
      const settings = { revision: oldDraft.revision, total_sessions: 48 };
      phaseGate = { all: gate.promise, third: third.promise };
      try {
        await replan.click();
        await expect.poll(() => seen.phases.slice(calls).sort(), { timeout: 20_000 }).toEqual([1, 2, 3, 4]);
        expect(seen.cyclePlans).toHaveLength(outlines + 1);
        expect((await teacher.post(cyclePath, { data: { ...settings, retry_task_id: randomUUID() } })).status()).toBe(409);
        expect((await teacher.post(cyclePath, { data: { ...settings, total_sessions: 36 } })).status()).toBe(409);
        expect((await teacher.patch(planPath, { data: { revision: oldDraft.revision, content: oldDraft.content } })).status()).toBe(409);
        expect((await teacher.post(`${planPath}/publish`, { data: { revision: oldDraft.revision } })).status()).toBe(409);
        expect((await other.get(cyclePath)).status()).toBe(404);
        expect((await guest.get(cyclePath)).status()).toBe(401);

        gate.release();
        await expect(progress).toContainText("已完成 3 / 4 个阶段", { timeout: 15_000 });
        const active = await cycleStatus(teacher, oldDraft.id);
        expect(active).toMatchObject({ status: "running", outline_ready: true, ...settings });
        expect(active.phases.map(({ status }) => status)).toEqual(["succeeded", "succeeded", "running", "succeeded"]);
        expect(active).not.toHaveProperty("outline");
        expect(active).not.toHaveProperty("phase_details");
        expect(await cycleStatus(admin, oldDraft.id)).toEqual(active);
        const partial = await success<ShareView>(await teacher.get(previewPath));
        expect(partial.plans[0].cycle_task).toEqual(active);
        expect(partial.plans[0].total_sessions).toBe(60);
        expect((await shared()).plans).toEqual([]);

        await page.reload();
        await expect(progress).toContainText("已完成 3 / 4 个阶段");
        await expect(progress.getByRole("listitem").nth(2)).toContainText("生成中");
        await expect(total).toHaveValue("48");
        await expect(total).toBeDisabled();
        await expect(page.getByRole("button", { name: "编辑草案", exact: true })).toBeDisabled();
        await expect(page.getByRole("button", { name: "确认发布方案", exact: true })).toBeDisabled();
        await expectClassPlan(page, 60);
      } finally {
        phaseGate = undefined;
        gate.release();
        third.release();
      }
      await expect(retry).toBeVisible({ timeout: 15_000 });
      await page.setViewportSize({ width: 320, height: 760 });
      await page.reload();
      await expect(retry).toBeVisible();
      await expect(progress.getByRole("listitem").nth(2)).toContainText("生成失败");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      const failed = await cycleStatus(teacher, oldDraft.id);
      expect(failed).toMatchObject({ status: "failed", outline_ready: true, result_plan_id: null });
      expect(failed.phases.map(({ status }) => status)).toEqual(["succeeded", "succeeded", "failed", "succeeded"]);
      expect((await detail()).plans[0]).toEqual(oldDraft);
      // Replaying a lost acknowledgement must not restart a failed paid job.
      const replay = await teacher.post(cyclePath, { data: { ...settings, request_id: failed.request_id } });
      expect(replay.status()).toBe(202);
      expect(await replay.json()).toEqual({ task: failed });
      expect((await teacher.post(cyclePath, {
        data: { ...settings, request_id: failed.request_id, total_sessions: 60 },
      })).status()).toBe(409);
      expect((await teacher.post(cyclePath, {
        data: { ...settings, total_sessions: 60, retry_task_id: failed.id },
      })).status()).toBe(409);
      const retried = page.waitForResponse((response) => response.url().endsWith(cyclePath) && response.request().method() === "POST");
      await retry.click();
      const response = await retried;
      expect(response.status()).toBe(202);
      const retryBody = response.request().postDataJSON();
      expect(retryBody).toEqual({ ...settings, request_id: expect.any(String), retry_task_id: failed.id });
      expect(retryBody.request_id).not.toBe(failed.request_id);
      const accepted = (await response.json()).task;
      expect(accepted.id).not.toBe(failed.id);
      expect(accepted.request_id).toBe(retryBody.request_id);
      await expect(page.getByText("已按 48 节生成并保存详细方案。", { exact: true })).toBeVisible({ timeout: 25_000 });
      await expect(progress).toHaveCount(0);
      const savedReplay = await teacher.post(cyclePath, { data: retryBody });
      expect(savedReplay.status()).toBe(202);
      expect(await savedReplay.json()).toMatchObject({ task: { id: accepted.id, status: "succeeded", result_plan_id: oldDraft.id } });
      expect(seen.phases.slice(calls + 4)).toEqual([3]);
      expect(seen.cyclePlans).toHaveLength(outlines + 1);
      await page.setViewportSize({ width: 1280, height: 1024 });
      await expect(total).toHaveValue("48");
      await expectClassPlan(page, 48);
      await page.reload();
      await expect(total).toHaveValue("48");
      await expectClassPlan(page, 48);
      await expectSampleClass(page.locator("#report-training"), 0);

      for (const { width, height } of [{ width: 1280, height: 1024 }, { width: 390, height: 956 }]) {
        await page.setViewportSize({ width, height });
        if (width === 390) {
          // 老师手机预览同样折叠，有方案时默认展开训练规划
          await expect(page.locator("#report-training")).toHaveAttribute("data-fold", "open");
          await expect(page.locator("#report-photos")).toHaveAttribute("data-fold", "closed");
          await expect(page.getByText("方案草案 · 未发布", { exact: true })).toBeVisible();
          await expect(page.getByRole("heading", { name: "训练方向与周期规划", exact: true })).toBeVisible();
          await expectClassPlan(page, 48);
          await expectSampleClass(page.locator("#report-training"), 0);
          await expect(page.getByRole("heading", { name: "行动思维导图", exact: true })).toBeVisible();
          const publish = page.getByRole("button", { name: "确认发布方案", exact: true });
          await total.fill("");
          await expect(publish).toBeDisabled();
          await expect(page.getByRole("status").filter({ hasText: "请输入 12–120 之间的整数课次。" })).toBeVisible();
          await total.fill("48");
          await expect(publish).toBeEnabled();
        }
        if (process.env.YOGA_CAPTURE_LAYOUT === "1") {
          const photos = page.locator("#report-photos");
          await openChapter(page, "report-photos");
          await expect(photos.getByRole("img")).toHaveCount(3);
          await photos.scrollIntoViewIfNeeded();
          await expect.poll(() => photos.getByRole("img").evaluateAll((images) =>
            images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
          await captureLayout(page, testInfo, `staff-report-preview-${width}`);
        }
      }
      await page.setViewportSize({ width: 1280, height: 1024 });
      await expect(page.getByRole("note", { name: "待老师复核提醒" }).getByText("正面镜头略有倾斜，建议下次复拍核对水平机位。")).toBeVisible();
      await page.getByRole("button", { name: "编辑草案", exact: true }).click();
      const planDrawer = page.getByRole("dialog", { name: "编辑第 1 阶段方案草案", exact: true });
      await expect(planDrawer).toBeVisible();
      await planDrawer.getByLabel("方案总体思路", { exact: true }).fill("已由老师复核的阶段训练思路");
      await planDrawer.getByRole("button", { name: "保存草案", exact: true }).click();
      await expect(planDrawer).toBeHidden();
      await expect(page.getByText("已由老师复核的阶段训练思路", { exact: true })).toBeVisible();
      await expect(lesson).toHaveCount(0);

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
    expect((await teacher.patch(`${initial}/publication`, { data: {} })).status()).toBe(404);
    expect((await guest.post(`${accessPath}/comments`, {
      data: { target_type: "plan", target_id: preview.plans[0].id, body: "草案暂未发布" },
    })).status()).toBe(404);
    expect((await guest.post(`${accessPath}/comments`, {
      data: { target_type: "assessment", target_id: initialId, body: "评估尚未随方案发布" },
    })).status()).toBe(404);

    const retestDate = "2030-04-18";
    const firstDirection = { title: "站立控制", target: "建立转向前的稳定站姿。", guidance: "阶段一审核内容" };
    const publish = async (assessment_id: string, change: string) => {
      const draft = (await detail()).plans.find((plan) => plan.assessment_id === assessment_id && plan.status === "draft")!;
      const initialPlan = assessment_id === initialId;
      const { goals, rationale, nutrition, recovery, training_directions: directions } = draft.content;
      const content = {
        goals,
        training_directions: initialPlan ? [firstDirection] : directions.map((direction, index) =>
          index === 0 ? { ...direction, guidance: change } : direction),
        expected_at: initialPlan ? null : retestDate,
        ...(initialPlan ? {} : { rationale, nutrition, recovery }),
      };
      const { plan: edited } = await success<{ plan: Plan }>(
        await teacher.patch(`/api/plans/${draft.id}`, { data: { revision: draft.revision, content } }),
      );
      const planned = await generateCycle(teacher, student.id, edited, 48);
      return (await success<{ plan: Plan }>(
        await teacher.post(`/api/plans/${draft.id}/publish`, { data: { revision: planned.revision } }),
      )).plan;
    };
    expect((await shared()).plans).toHaveLength(0);
    const firstPlan = await publish(initialId, firstDirection.guidance);
    const initialView = (await shared()).assessments.find((entry) => entry.id === initialId);
    expect(initialView).toMatchObject({
      kind: "initial",
      summary: { text: "反馈提到转身时需要扶椅，可先关注转向时的稳定感。正面照片受机位影响，肩线待老师确认。", ...summaryDetails },
      metrics: { age: 33, gender: "female", bmi: { value: 22, category: "normal" }, height_cm: 168, weight_kg: 62, waist_cm: 76 },
      highlights: ["老师已记录同侧站立表现。"],
      analysis: { chain, causes, risks },
      photo_comparisons: [],
    });
    expect(initialView?.findings.map((entry) => entry.title)).toEqual(["转身支撑", "肩线待核对", "未公开的合成观察"]);
    expect(initialView?.photos.map((photo) => photo.view).sort()).toEqual(["back", "front", "side"]);
    const initialReportPlan = (await shared()).plans.find((entry) => entry.id === firstPlan.id);
    expect(initialReportPlan?.content.training_directions).toEqual([firstDirection]);
    expect(initialReportPlan?.content.cycle?.phases.map((phase) => phase.sample_class))
      .toEqual(cycle.phases.map((phase) => phase.sample_class));
    expect(initialReportPlan?.content).not.toHaveProperty("schedule");
    expect(initialReportPlan?.timeline).toMatchObject(defaultTimeline);
    seen.repeatClass = true;
    const repeatedTask = await acceptedCycle(await teacher.post(`/api/plans/${firstPlan.id}/cycle`, {
      data: { revision: firstPlan.revision, total_sessions: 36 },
    }));
    const rejectedCycle = await finishCycle(teacher, repeatedTask);
    seen.repeatClass = false;
    expect(rejectedCycle).toMatchObject({ status: "failed", error_message: expect.stringContaining("重复"), result_plan_id: null });
    expect(rejectedCycle.phases.map((phase) => phase.status)).toEqual(["succeeded", "failed", "failed", "failed"]);
    expect((await detail()).plans).toMatchObject([{ id: firstPlan.id, status: "published" }]);
    expect((await shared()).plans).toEqual([initialReportPlan]);
    const initialBack = initialView!.photos.find((photo) => photo.view === "back")!;
    const initialFront = initialView!.photos.find((photo) => photo.view === "front")!;
    expect((await guest.get(`/api/photos/${initialBack.id}`)).status()).toBe(200);
    expect((await guest.get(`/api/photos/${initialFront.id}`)).status()).toBe(200);
    expect(initialView).not.toHaveProperty("input_data");
    const review = await createAssessment("review");
    const reviewId = review.split("/").at(-1)!;
    expect((await requestGeneration(review)).status()).toBe(422);
    const reviewInput = (await detail()).assessments.find((entry) => entry.id === reviewId)!.input_data;
    expect(reviewInput).toMatchObject({ weight_kg: 62, review_weight_kg: null, review_waist_cm: null, consent: false });
    await success(await teacher.patch(review, { data: { ...reviewInput, review_weight_kg: 60, review_waist_cm: 74 } }));
    const earlyConfirmation = await teacher.patch(review, {
      data: { ...reviewInput, consent: true, confirm_review_consent: true },
    });
    expect(earlyConfirmation.status()).toBe(422);
    expect(await earlyConfirmation.json()).toMatchObject({ error: expect.stringContaining("完整三视角照片") });
    const originalReviewPhotoIds = await uploadViews(review, "#c4cdc4", "right");
    const callsBeforeConsent = seen.evaluations.length;
    const consentFixture = new Pool({ connectionString: databaseUrl });
    const legacyQueue = new PgBoss({ connectionString: databaseUrl, schema: "pgboss" });
    try {
      // Older reviews copied the initial boolean without storing a fresh confirmation.
      const { rowCount } = await consentFixture.query(
        "UPDATE assessment SET input_data = jsonb_set(input_data, '{consent}', 'true') WHERE id = $1",
        [reviewId],
      );
      expect(rowCount).toBe(1);
      expect(await createAssessment("review")).toBe(review);
      expect((await detail()).assessments.find(({ id }) => id === reviewId)?.input_data.consent).toBe(false);
      const staleSave = await teacher.patch(review, {
        data: { ...reviewInput, consent: true, feedback: "旧表单的阶段备注" },
      });
      expect(staleSave.status()).toBe(422);
      const missingConsent = await requestGeneration(review);
      expect(missingConsent.status()).toBe(422);
      expect(await missingConsent.json()).toMatchObject({ error: expect.stringContaining("同意") });

      const legacyTaskId = randomUUID();
      const snapshot = {
        kind: "evaluation",
        input: { ...reviewInput, consent: true },
        photo_groups: [{ label: "current", photos: [] }],
        source_plan: firstPlan.content,
      };
      await consentFixture.query(
        "INSERT INTO assessment_task (id, assessment_id, request_id, input_snapshot) VALUES ($1, $2, $3, $4::jsonb)",
        [legacyTaskId, reviewId, randomUUID(), JSON.stringify(snapshot)],
      );
      await consentFixture.query("UPDATE assessment SET latest_task_id = $1 WHERE id = $2", [legacyTaskId, reviewId]);
      await legacyQueue.start();
      expect(await legacyQueue.send("yoga-evaluation", { task_id: legacyTaskId }, { id: legacyTaskId })).toBe(legacyTaskId);
      await waitForAssessment(reviewId, "failed");
      expect((await detail()).assessments.find(({ id }) => id === reviewId)?.task?.error_message).toContain("本次复测");
      expect(seen.evaluations).toHaveLength(callsBeforeConsent);
    } finally {
      await Promise.all([consentFixture.end(), legacyQueue.stop()]);
    }
    const originalConfirmation = {
      ...reviewInput,
      review_weight_kg: 60,
      review_waist_cm: 74,
      precautions: "训练后注意均衡饮食",
      history: "去年术后不宜减重，现已解除限制",
      consent: true,
      confirm_review_consent: true,
      review_consent_photo_ids: originalReviewPhotoIds,
    };
    await success(await teacher.patch(review, { data: originalConfirmation }));
    await uploadViews(review, "#c7d1c7", "right", ["front"]);
    const replacedAssessment = (await detail()).assessments.find(({ id }) => id === reviewId)!;
    expect(replacedAssessment.input_data.consent).toBe(false);
    expect((await requestGeneration(review)).status()).toBe(422);
    const outdatedConfirmation = await teacher.patch(review, { data: originalConfirmation });
    expect(outdatedConfirmation.status()).toBe(409);
    expect(await outdatedConfirmation.json()).toMatchObject({ error: expect.stringContaining("照片已变化") });
    const reviewConfirmation = {
      ...originalConfirmation, review_consent_photo_ids: replacedAssessment.photos.map(({ id }) => id),
    };
    await success(await teacher.patch(review, { data: reviewConfirmation }));
    await success(await requestGeneration(review));
    await waitForAssessment(reviewId, "succeeded");
    expect(seen.evaluations).toHaveLength(callsBeforeConsent + 1);
    const firstReviewRequest = seen.evaluations.at(-1)!;
    expect(firstReviewRequest).toMatchObject({ images: 6 });
    expect(firstReviewRequest.text).toContain("阶段一审核内容");
    expect(firstReviewRequest.text).toContain("基线初评");
    expect(firstReviewRequest.text).toContain("档案既有资料，复测未重新测量");
    const firstReviewContext = JSON.parse(firstReviewRequest.text.split("\n", 1)[0]);
    expect(firstReviewContext.photo_evidence.comparable_views.sort()).toEqual([photoLabels.front, photoLabels.back].sort());
    expect(firstReviewContext.previous_observations[0]).toMatchObject({ title: "转身支撑", source: "reported", evidence: "老师录入的课堂反馈。" });
    expect(firstReviewContext.previous_metrics ?? []).toEqual([]);
    expect(firstReviewContext.source_plan.retests).toHaveLength(3);
    expect(firstReviewContext.feedback_source).toBe("本次复测的阶段反馈");
    expect(firstReviewContext.review_measurements).toEqual({ weight_kg: 60, waist_cm: 74, adult_bmi: 21.3 });
    expect(firstReviewRequest.fingerprints.slice(0, 3)).toEqual(initialRequest.fingerprints);
    const reviewDraftPhoto = (await detail()).assessments.find((entry) => entry.id === reviewId)!.photos[0];
    expect((await shared()).assessments).toHaveLength(1);
    expect((await guest.get(`/api/photos/${reviewDraftPhoto.id}`)).status()).toBe(404);
    const draftWithNutrition = (await detail()).plans.find((plan) => plan.assessment_id === reviewId && plan.status === "draft")!;
    expect(draftWithNutrition.content.nutrition?.daily_kcal).toBe(1850);
    const callsWithDraft = seen.cyclePlans.length;
    expect((await teacher.post(`/api/plans/${firstPlan.id}/cycle`, {
      data: { revision: firstPlan.revision, total_sessions: 36 },
    })).status()).toBe(409);
    expect(seen.cyclePlans).toHaveLength(callsWithDraft);
    const invalidWeightGoal = await teacher.patch(`/api/plans/${draftWithNutrition.id}`, {
      data: {
        revision: draftWithNutrition.revision,
        content: {
          ...draftWithNutrition.content,
          nutrition: { ...draftWithNutrition.content.nutrition, weight_goal: "下个阶段再确定" },
        },
      },
    });
    expect(invalidWeightGoal.status()).toBe(422);
    expect(await invalidWeightGoal.json()).toMatchObject({ error: expect.stringContaining("体重目标") });
    expect((await detail()).plans.find(({ id }) => id === draftWithNutrition.id)).toMatchObject({
      revision: draftWithNutrition.revision,
      content: { nutrition: { daily_kcal: 1850, weight_goal: null } },
    });
    const draftPath = `/api/plans/${draftWithNutrition.id}`;
    const plannedReview = await generateCycle(teacher, student.id, draftWithNutrition, 48);
    const legacyAnalysis = new Pool({ connectionString: databaseUrl });
    try {
      const { rowCount } = await legacyAnalysis.query(
        "UPDATE assessment SET input_data = input_data - 'review_consent_confirmed_at' WHERE id = $1",
        [reviewId],
      );
      expect(rowCount).toBe(1);
      const cycleCalls = seen.cyclePlans.length;
      const deniedCycle = await teacher.post(`${draftPath}/cycle`, { data: { revision: plannedReview.revision, total_sessions: 48 } });
      expect(deniedCycle.status()).toBe(409);
      expect(await deniedCycle.json()).toMatchObject({ error: expect.stringContaining("重新确认") });
      expect(seen.cyclePlans).toHaveLength(cycleCalls);
      const deniedPublish = await teacher.post(`${draftPath}/publish`, { data: { revision: plannedReview.revision } });
      expect(deniedPublish.status()).toBe(409);
      expect(await deniedPublish.json()).toMatchObject({ error: expect.stringContaining("重新确认") });
      expect((await shared()).assessments).toHaveLength(1);
    } finally {
      await legacyAnalysis.end();
    }
    await success(await teacher.patch(review, { data: reviewConfirmation }));
    expect((await detail()).assessments.find(({ id }) => id === reviewId)?.analysis_result).toBeNull();
    expect((await detail()).plans).toMatchObject([{ id: firstPlan.id, status: "published" }]);
    expect((await teacher.post(`${draftPath}/publish`, { data: { revision: plannedReview.revision } })).status()).toBe(404);
    // 发起复测后重新生成并发布同阶段方案，复测分析应对照此时生效的方案。
    const replacement = await generateCycle(teacher, student.id, firstPlan, 36);
    const callsBeforeBlockedReview = seen.evaluations.length;
    expect((await requestGeneration(review)).status()).toBe(409);
    expect(seen.evaluations).toHaveLength(callsBeforeBlockedReview);
    const revisedGuidance = "阶段一重新生成后的内容";
    const { plan: edited } = await success<{ plan: Plan }>(await teacher.patch(`/api/plans/${replacement.id}`, {
      data: {
        revision: replacement.revision,
        content: {
          goals: ["转向时保持平稳"],
          training_directions: [{ ...firstDirection, guidance: revisedGuidance }],
          expected_at: null,
        },
      },
    }));
    const planned = await generateCycle(teacher, student.id, edited, 48);
    expect((await shared()).plans).toEqual([initialReportPlan]);
    const revisedFirstPlan = (await success<{ plan: Plan }>(await teacher.post(`/api/plans/${replacement.id}/publish`, {
      data: { revision: planned.revision },
    }))).plan;
    expect(revisedFirstPlan).toMatchObject({ stage: 1, status: "published" });
    expect((await shared()).plans).toMatchObject([{ id: revisedFirstPlan.id, status: "published" }]);
    const evaluationsBeforeReview = seen.evaluations.length;
    await success(await requestGeneration(review));
    await waitForAssessment(reviewId, "succeeded");
    expect(seen.evaluations.slice(evaluationsBeforeReview).some(({ text }) => text.includes(revisedGuidance))).toBe(true);
    const secondPlan = await publish(reviewId, "阶段二审核内容");
    expect(secondPlan.stage).toBe(2);
    expect(secondPlan.content.goals).toEqual(["转向时保持平稳"]);
    expect((await detail()).assessments.find((row) => row.id === reviewId)?.input_data.goals)
      .toEqual(secondPlan.content.goals);
    expect(seen.cyclePlans.length).toBeGreaterThanOrEqual(1);
    expect(secondPlan.content.cycle).toEqual({
      ...cycle,
      phases: cycle.phases.map((phase, idx) => ({
        ...phase,
        lessons: [9, 18, 15, 6][idx],
      })),
    });
    expect((await detail()).plans).toMatchObject([{ id: secondPlan.id, status: "published" }]);
    expect((await detail()).assessments.find((entry) => entry.id === reviewId))
      .toMatchObject({ source_plan_id: revisedFirstPlan.id, comparison_id: initialId });
    const sharedAfterReview = await shared();
    expect(sharedAfterReview.plans).toMatchObject([{ id: secondPlan.id, status: "published" }]);
    expect(sharedAfterReview.assessments).toHaveLength(2);
    expect((await guest.get(`/api/photos/${initialBack.id}`)).status()).toBe(200);
    expect((await guest.get(`/api/photos/${initialFront.id}`)).status()).toBe(200);
    expect((await teacher.patch(initial, { data: { ...body, feedback: "尝试修改已发布的历史评估" } })).status()).toBe(409);
    const reviewView = sharedAfterReview.assessments.find((entry) => entry.id === reviewId);
    const reviewBack = reviewView!.photos.find((photo) => photo.view === "back")!;
    const reviewFront = reviewView!.photos.find((photo) => photo.view === "front")!;
    const reviewSide = reviewView!.photos.find((photo) => photo.view === "side")!;
    expect((await guest.get(`/api/photos/${reviewBack.id}`)).status()).toBe(200);
    expect((await guest.get(`/api/photos/${reviewFront.id}`)).status()).toBe(200);
    expect(reviewView?.comparison_id).toBe(initialId);
    expect(reviewView?.metrics).toMatchObject({ height_cm: 168, weight_kg: 60, waist_cm: 74, bmi: { value: 21.3 } });
    expect(reviewView?.metrics_comparison).toMatchObject({ previous_kind: "initial", weight_kg: 62, waist_cm: 76, bmi: 22 });
    expect(reviewView?.photos.map((photo) => photo.view).sort()).toEqual(["back", "front", "side"]);
    expect(reviewView?.posture_comparison).toBeUndefined();
    expect(reviewSide.side).toBe("right");
    expect(reviewView?.photo_comparisons).toEqual([
      { current: reviewFront, previous: initialFront, previous_kind: "initial", current_date: reviewView?.created_at, previous_date: initialView?.created_at },
      { current: reviewBack, previous: initialBack, previous_kind: "initial", current_date: reviewView?.created_at, previous_date: initialView?.created_at },
    ]);
    expect(sharedAfterReview.plans.find((entry) => entry.id === secondPlan.id)?.timeline).toMatchObject(defaultTimeline);
    const staffReview = (await success<ShareView>(await teacher.get(previewPath))).assessments.find((entry) => entry.id === reviewId);
    expect(staffReview?.photo_comparisons.map((pair) => pair.current.view).sort()).toEqual(["back", "front"]);
    const latestReview = await createAssessment("review");
    const latestReviewId = latestReview.split("/").at(-1)!;
    await success(await teacher.patch(`${studentPath}/progress`, {
      data: { plan_id: secondPlan.id, completed_sessions: 8 },
    }));
    const latestInput = (await detail()).assessments.find((entry) => entry.id === latestReviewId)!.input_data;
    expect(latestInput).toMatchObject({ weight_kg: 60, review_weight_kg: null, review_waist_cm: null, consent: false });
    const latestReviewPhotoIds = await uploadViews(latestReview, "#c4d4df", "right");
    expect((await requestGeneration(latestReview)).status()).toBe(422);
    await success(await teacher.patch(latestReview, {
      data: {
        ...latestInput, professional_advice: "医生要求，严格控制热量", consent: true,
        confirm_review_consent: true, review_consent_photo_ids: latestReviewPhotoIds,
      },
    }));
    await success(await requestGeneration(latestReview));
    await waitForAssessment(latestReviewId, "succeeded");
    const latestRequest = seen.evaluations.at(-1)!;
    expect(latestRequest).toMatchObject({ images: 6 });
    expect(latestRequest.text).toContain("阶段二审核内容");
    expect(latestRequest.text).toContain("上次复测");
    expect(latestRequest.text).not.toContain("基线初评");
    const latestContext = JSON.parse(latestRequest.text.split("\n", 1)[0]);
    expect(latestContext.source_plan.recovery.review).toBe(recovery.review);
    expect(latestContext.source_plan.nutrition.basis).toContain("豆制品");
    expect(latestContext.previous_metrics[0].view).toBe("side");
    expect(latestContext.photo_evidence.comparable_views.sort()).toEqual(Object.values(photoLabels).sort());
    expect(latestRequest.fingerprints.slice(0, 3)).toEqual(firstReviewRequest.fingerprints.slice(3));
    expect(latestRequest.fingerprints.slice(3)).not.toEqual(latestRequest.fingerprints.slice(0, 3));
    expect((await detail()).assessments.find((entry) => entry.id === latestReviewId))
      .toMatchObject({ source_plan_id: secondPlan.id, comparison_id: reviewId });
    // 复测草稿不改变已开放方案；期间记过课，只有累计节数不同
    const withoutProgress = (plans: ShareView["plans"]) => plans.map((plan) => ({ ...plan, completed_sessions: undefined }));
    expect(withoutProgress((await shared()).plans)).toEqual(withoutProgress(sharedAfterReview.plans));
    expect((await shared()).assessments).toHaveLength(2);

    for (const width of [320, 390, 768, 1280, 1440]) {
      const handheld = width <= 768;
      const display = await browser.newContext({ viewport: { width, height: 844 }, isMobile: handheld, hasTouch: handheld });
      try {
        const page = await display.newPage();
        await page.goto(`/s/${share.token}`);
        await page.getByLabel("访问码").fill(code);
        await page.getByRole("button", { name: /查看训练档案|查看身体评估报告/ }).click();
        const desktop = width >= 1024;
        const assessmentPicker = page.getByRole("button", { name: /^历史记录/ });
        const reportHeading = page.getByRole("heading", { name: reportName });
        const mast = reportHeading.locator("xpath=ancestor::header[1]");
        const overview = page.getByRole("region", { name: "核心结论总览", exact: true });
        // 有训练进度时，预计复测日期显示在进度卡里
        const checkpoint = page.getByRole("region", { name: "训练进度" }).locator(`time[datetime="${retestDate}"]`);
        const evidence = page.locator("#report-photos");
        const comparison = evidence.locator("summary").filter({ hasText: /^正面照片$/ });
        const training = page.locator("#report-training");
        const noOverflow = () => page.evaluate((pixels) => document.documentElement.scrollWidth <= pixels, width);
        // 手机端由折叠章节代替章节标签栏
        await expect(page.getByRole("navigation", { name: "报告章节" })).toHaveCount(desktop ? 1 : 0);
        await expect(page.getByRole("link", { name: "详细排课", exact: true })).toHaveCount(0);
        await expect(reportHeading).toBeVisible();
        await expect(page.getByLabel("计划版本", { exact: true })).toHaveCount(0);
        await expect(assessmentPicker).toContainText(/第 1 阶段复测/);
        await expect(page.getByRole("note", { name: "待老师复核提醒" })).toHaveCount(0);
        expect((await shared()).assessments.every((entry) => !("review_notes" in entry))).toBe(true);
        await expect(checkpoint).toBeVisible();
        if (!desktop) await expect(page.getByRole("region", { name: "训练进度" })).toContainText("8/ 48 节");
        await openChapter(page, "report-photos");
        await comparison.click();
        await expect(page.getByRole("button", { name: "放大初评正面照片" })).toBeVisible();
        await page.getByRole("button", { name: "放大本次正面照片" }).click();
        const photoDialog = page.getByRole("dialog", { name: "本次正面照片" });
        await expect(photoDialog).toBeVisible();
        await expect.poll(() => photoDialog.getByRole("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        expect(await noOverflow()).toBe(true);
        await page.getByRole("button", { name: "关闭照片" }).click();
        await chooseHistory(page, /^初次评估/);
        await expect(assessmentPicker).toContainText(/初次评估/);
        await expect(page.getByRole("status").filter({ hasText: "正在查看" })).toContainText("初次评估");
        await expect(page.getByRole("region", { name: "训练进度" })).toHaveCount(0);
        await expect(checkpoint).toHaveCount(0);
        await expect(training).toHaveCount(0);
        await expect(page.locator("#report-lifestyle, #report-retest, #report-mindmap")).toHaveCount(0);
        await expect(page.getByRole("region", { name: "上课反馈与建议", exact: true })).toBeVisible();
        const findings = page.locator("#report-issues");
        await expect(findings.getByRole("heading", { name: desktop ? "核心体态问题" : "身体主要问题", exact: true })).toBeVisible();
        await expect(findings.getByRole("heading", { name: "转身支撑" })).toBeVisible();
        await expect(findings.getByText("轻度", { exact: true })).toBeVisible();
        if (desktop) await expect(overview.getByText("整体体态等级：B 级 · 轻度失衡", { exact: true })).toBeVisible();
        else await expect(overview.getByText("B 级", { exact: true })).toBeVisible();
        await expect(overview.getByText("肩线待核对")).toHaveCount(0);
        await expect(overview.getByText("系统训练可明显改善")).toHaveCount(0);
        await expect(overview.getByText("改善空间")).toHaveCount(0);
        await expect(findings.getByText("待核对", { exact: true })).toBeVisible();
        await expect(findings.getByText("练习中转向时需要扶椅。", { exact: true })).toBeVisible();
        await expect(findings.getByRole("heading", { name: "未公开的合成观察" })).toBeVisible();
        const measurements = page.locator("#report-metrics");
        await openChapter(page, "report-metrics");
        await expect(measurements.getByText(desktop ? "BMI 体质指数" : "BMI 指数", { exact: true })).toBeVisible();
        await expect(measurements.getByText(/62\s*kg/).first()).toBeVisible();
        // 照片角度由系统按标志点计算，低可信度的点不参与。
        await expect(measurements.getByText("头部前移角", { exact: true })).toBeVisible();
        await expect(measurements.getByText("骨盆侧倾角", { exact: true })).toHaveCount(0);
        await openChapter(page, "report-highlights");
        await expect(page.getByRole("heading", { name: "身体亮点", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "不改善的风险", exact: true })).toBeVisible();
        await openChapter(page, "report-analysis");
        await expect(page.getByRole("heading", { name: "优先改善方向", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "体态关联", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "可能影响因素", exact: true })).toBeVisible();
        await expect(page.getByText(assessmentDetails.chain[0].text, { exact: true })).toBeVisible();
        const regions = page.locator("#report-regions");
        await openChapter(page, "report-regions");
        await expect(regions.getByRole("heading", { name: "三视角逐区体态检查" })).toBeVisible();
        await expect(regions.getByText("合成耳屏略在肩峰前方").first()).toBeVisible();
        // 未检查和全部遮挡的部位不计分：躯干、骨盆、下肢均为「待测」，骨盆提示首课现场确认。
        await expect(regions.getByText("待测", { exact: true })).toHaveCount(3);
        await expect(regions.getByText("照片遮挡，首课现场确认", { exact: true })).toBeVisible();
        const patterns = page.locator("#report-patterns");
        await openChapter(page, "report-patterns");
        await expect(patterns.getByText("合成头前引倾向", { exact: true })).toBeVisible();
        await expect(patterns.getByText("常见关联 · 待现场测试", { exact: true })).toBeVisible();
        await expect(patterns.getByText("合成徒手深蹲", { exact: true })).toBeVisible();
        await expect(patterns.getByText("合成日常姿势", { exact: true })).toBeVisible();
        await openChapter(page, "report-photos");
        await expect(evidence.getByRole("img", { name: /背面照片/ })).toBeVisible();
        await expect(evidence.getByRole("button", { name: "放大正面照片", exact: true })).toBeVisible();
        const sidePhoto = evidence.getByRole("img", { name: /侧面照片/ });
        await expect(sidePhoto).toBeVisible();
        await sidePhoto.scrollIntoViewIfNeeded();
        await expect.poll(() => sidePhoto.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        await evidence.getByRole("button", { name: /放大侧面照片/ }).click();
        await expect(page.getByRole("dialog", { name: /侧面照片/ })).toBeVisible();
        await page.getByRole("button", { name: "关闭照片" }).click();
        expect(await noOverflow()).toBe(true);
        await page.getByRole("status").filter({ hasText: "正在查看" }).getByRole("button", { name: "返回当前" }).click();
        await expect(assessmentPicker).toContainText(/第 1 阶段复测/);
        await expect(checkpoint).toBeVisible();
        await openChapter(page, "report-training");
        await expectClassPlan(page, 48);
        await openChapter(page, "report-highlights");
        const reportBox = (await mast.boundingBox())!;
        expect(reportBox.width).toBeLessThanOrEqual(width);
        const findingsBox = (await findings.boundingBox())!;
        const photoBox = (await evidence.boundingBox())!;
        const measurementBox = (await measurements.boundingBox())!;
        const overviewBox = (await overview.boundingBox())!;
        const highlights = page.locator("#report-highlights");
        const highlightsBox = (await highlights.boundingBox())!;
        const analysisBox = (await page.locator("#report-analysis").boundingBox())!;
        const riskBox = (await highlights.getByRole("heading", { name: "不改善的风险" }).locator("xpath=ancestor::article[1]").boundingBox())!;
        const highlightCardBox = (await highlights.getByRole("heading", { name: "身体亮点" }).locator("xpath=ancestor::article[1]").boundingBox())!;
        const trainingBox = (await training.boundingBox())!;
        if (desktop) {
          // 桌面 Refine 流式顺序：总览 → 亮点与风险(4:8 左风险右亮点) → 指标 → 问题 → 原图 → 链路与优先方向 → 训练
          expect(Math.abs(riskBox.y - highlightCardBox.y)).toBeLessThan(2);
          expect(riskBox.x).toBeLessThan(highlightCardBox.x);
          const desktopOrder = [overviewBox, highlightsBox, measurementBox, findingsBox, photoBox, analysisBox, trainingBox];
          desktopOrder.slice(1).forEach((section, index) => {
            expect(section.y).toBeGreaterThanOrEqual(desktopOrder[index].y + desktopOrder[index].height - 2);
          });
        } else {
          // 手机 Refine 顺序：总览 → 问题 → 指标 → 原图 → 亮点与风险(上亮点下风险) → 链路 → 训练
          expect(riskBox.y).toBeGreaterThanOrEqual(highlightCardBox.y + highlightCardBox.height - 1);
          const mobileOrder = [overviewBox, findingsBox, measurementBox, photoBox, highlightsBox, analysisBox, trainingBox];
          mobileOrder.slice(1).forEach((section, index) => {
            expect(Math.abs(section.x - mobileOrder[0].x)).toBeLessThan(2);
            expect(section.y).toBeGreaterThanOrEqual(mobileOrder[index].y + mobileOrder[index].height - 1);
          });
        }
        await openChapter(page, "report-training");
        await training.scrollIntoViewIfNeeded();
        const expectedTrainingHeading = desktop ? "训练建议与周期规划" : "训练方向与周期规划";
        await expect(training.getByRole("heading", { name: expectedTrainingHeading, exact: true })).toBeVisible();
        await expect(training.getByRole("heading", { name: "详细训练方案生成" })).toHaveCount(0);
        if (desktop) await expect(training.getByText("48 节 · 约 16 周 · 每周 3 节", { exact: true })).toBeVisible();
        const directionList = training.getByRole("list", { name: "训练方向", exact: true });
        const guidanceToggle = training.getByRole("button", { name: "练习说明与注意事项" });
        await expect(guidanceToggle).toHaveAttribute("aria-expanded", "false");
        await expect(directionList).not.toContainText("阶段二审核内容");
        await expect(directionList.getByText("熟悉转向前的稳定站姿。")).toBeVisible();
        await guidanceToggle.click();
        await expect(directionList).toContainText("阶段二审核内容");
        await expect(directionList.getByText("先在有支撑时练习小幅重心转移，动作稳定且舒适时再扩大。")).toBeVisible();
        await guidanceToggle.click();
        await expect(directionList).not.toContainText("阶段二审核内容");
        await expect(page.getByRole("spinbutton", { name: "设定训练节数", exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "重新生成方案", exact: true })).toHaveCount(0);
        const diet = page.locator("#report-food");
        const rest = page.locator("#report-rest");
        await openChapter(page, "report-lifestyle");
        await expect(diet.getByRole("heading", { name: "饮食计划" })).toBeVisible();
        await expect(rest.getByRole("heading", { name: "睡眠与恢复" })).toBeVisible();
        await expect(diet.getByText("结合记录中常吃豆制品的习惯，优先用熟悉的食材搭配正餐。")).toBeVisible();
        await expect(rest.getByText(recovery.basis)).toBeVisible();
        await expect(rest.getByText(sleepHours, { exact: true })).toBeVisible();
        await expect(diet.getByText("参考 1,850 kcal / 天", { exact: true })).toBeVisible();
        await expect(diet.getByText("全麦吐司、鸡蛋和水果。", { exact: false })).toBeVisible();
        await expect(rest.getByText(recovery.review, { exact: false })).toBeVisible();
        await diet.scrollIntoViewIfNeeded();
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
          await expect(training.getByRole("paragraph").filter({ hasText: "提高小幅转向时的稳定感和安全感。" })).toBeVisible();
        }
        await openChapter(page, "report-training");
        await expectSampleClass(training, 0);
        if (width === 320 || width === 1280) {
          for (const index of [1, 2, 3]) {
            await expectSampleClass(training, index);
            expect(await noOverflow()).toBe(true);
          }
        }
        const retestHeading = page.getByRole("heading", { name: "照片复测计划", exact: true });
        await expect(retestHeading).toBeVisible();
        if (width >= 1280) {
          const directions = (await training.boundingBox())!;
          const retest = (await retestHeading.locator("xpath=ancestor::section[1]").boundingBox())!;
          expect(directions.y).toBeGreaterThan(retest.y + retest.height - 2);
        }
        const mindmap = page.getByRole("figure", { name: /行动思维导图/ });
        await openChapter(page, "report-mindmap");
        await expect(mindmap).toBeVisible();
        await expect(page.getByRole("button", { name: "下载 PNG" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "查看大图" })).toHaveCount(0);
        await expect(mindmap.getByText("体态改善总目标", { exact: true })).toBeVisible();
        await expect(mindmap.getByText("1. 体态矫正主线", { exact: true })).toBeVisible();
        await expect(mindmap.getByText("2. 饮食与配合", { exact: true })).toBeVisible();
        await expect(mindmap.getByText("3. 睡眠与习惯", { exact: true })).toBeVisible();
        await expect(mindmap.getByText("4. 复测与闭环", { exact: true })).toBeVisible();
        expect(await noOverflow()).toBe(true);
        if (width === 390 || width === 1280) await captureLayout(page, testInfo, `student-report-${width}`);
        if (width === 390) {
          const unifiedComments = page.getByRole("region", { name: "上课反馈与建议", exact: true });
          await unifiedComments.getByLabel("写下你的问题或练习感受").fill("手机端合成学生留言");
          await unifiedComments.getByRole("button", { name: "发送留言" }).click();
          await expect(unifiedComments.getByText("留言已发送。", { exact: true })).toBeVisible();
          await expect(unifiedComments.getByRole("list").getByText("手机端合成学生留言")).toBeVisible();
        }
      } finally {
        await display.close();
      }
    }
    await success(await guest.post(`${accessPath}/comments`, {
      data: { target_type: "plan", target_id: secondPlan.id, body: "合成学生留言" },
    }));
    expect((await detail()).comments.some((entry) => entry.body === "合成学生留言")).toBe(true);
    expect((await detail()).comments.some((entry) => entry.body === "手机端合成学生留言" && entry.target_id === secondPlan.id)).toBe(true);
    const staffBrowser = await browser.newContext({
      storageState: await teacher.storageState(), viewport: { width: 390, height: 844 },
    });
    try {
      const staffPage = await staffBrowser.newPage();
      const currentDraft = async () => (await detail()).plans.find((entry) => entry.assessment_id === latestReviewId && entry.status === "draft")!;
      const reviewDraft = await currentDraft();
      const latestReportPath = `${studentWorkspace}/preview?assessment=${latestReviewId}`;
      const shareTask = `${studentWorkspace}/share`;
      const publicationTask = `${studentWorkspace}/publication/${latestReviewId}`;
      expect((await staffPage.request.get(`${studentWorkspace}/plan?plan=${reviewDraft.id}`)).status()).toBe(404);
      expect((await teacher.post(`/api/plans/${reviewDraft.id}/schedule`, {
        data: { revision: reviewDraft.revision, lesson_count: 2, request_id: randomUUID() },
      })).status()).toBe(404);

      await staffPage.goto("/workspace");
      const pendingPlanCard = staffPage.getByRole("article").filter({ hasText: student_name });
      await expect(pendingPlanCard.getByRole("link", { name: "设定节数", exact: true }))
        .toHaveAttribute("href", `${latestReportPath}#report-training`);
      await pendingPlanCard.getByRole("button", { name: `更新${student_name}的课程进度`, exact: true }).click();
      const precedingPlanProgress = staffPage.getByRole("dialog", { name: "更新课程进度", exact: true });
      await expect(precedingPlanProgress.getByLabel("课程总节数")).toHaveValue(String(defaultTimeline.total_sessions));
      await expect(precedingPlanProgress.getByLabel("课程总节数")).not.toBeEditable();
      await precedingPlanProgress.getByRole("button", { name: "关闭", exact: true }).click();

      await staffPage.goto(latestReportPath);
      await expect(staffPage.getByText("方案草案 · 未发布", { exact: true })).toBeVisible();
      await openChapter(staffPage, "report-issues");
      await expect(staffPage.getByRole("heading", { name: "未公开的合成观察" })).toBeVisible();
      const reportHeading = staffPage.getByRole("heading", { name: reportName });
      await expect(reportHeading).toBeVisible();
      expect(await staffPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await expect(staffPage.getByRole("button", { name: "发送留言" })).toHaveCount(0);
      await staffPage.setViewportSize({ width: 1280, height: 1024 });
      const navigation = staffPage.getByRole("navigation", { name: "主导航" });
      await expect(navigation.getByRole("link", { name: "体态评估", exact: true })).toHaveAttribute("href", "/workspace/assessment/new");
      await expect(staffPage.getByRole("link", { name: "返回档案列表" })).toHaveAttribute("href", "/workspace");
      const shareReport = staffPage.getByRole("button", { name: "分享报告给会员", exact: true });
      await expect(shareReport).toBeVisible();
      await expect(staffPage.getByLabel("计划版本", { exact: true })).toHaveCount(0);
      await chooseHistory(staffPage, /^初次评估/);
      await expect(staffPage.locator("#report-training, #report-mindmap")).toHaveCount(0);
      await expect(staffPage.getByRole("heading", { name: "转身支撑", exact: true })).toBeVisible();
      await chooseHistory(staffPage, /^第 1 阶段复测/);
      await expectClassPlan(staffPage, 48);
      await expect(staffPage.getByRole("button", { name: "重新生成方案", exact: true })).toHaveCount(0);
      await expect(staffPage.getByText("手机端合成学生留言", { exact: true })).toBeVisible();
      await shareReport.click();
      const shareDrawer = staffPage.getByRole("dialog", { name: "分享报告给会员", exact: true });
      await expect(shareDrawer).toBeVisible();
      await expect(shareDrawer.getByRole("heading", { name: "专属分享链接与访问控制", exact: true })).toBeVisible();
      await expect(shareDrawer.getByRole("heading", { name: "2. 发布范围设置", exact: true })).toHaveCount(0);
      await expect(shareDrawer.getByRole("button", { name: "保存发布范围", exact: true })).toHaveCount(0);
      await captureLayout(staffPage, testInfo, "share-drawer-1280");
      await shareDrawer.getByRole("button", { name: "关闭分享设置", exact: true }).click();
      await expect(shareDrawer).toBeHidden();

      await staffPage.setViewportSize({ width: 390, height: 844 });
      await staffPage.goto(latestReportPath);
      await staffPage.getByRole("button", { name: "分享", exact: true }).click();
      await expect(shareDrawer).toBeVisible();
      await captureLayout(staffPage, testInfo, "share-drawer-390");
      await shareDrawer.getByRole("button", { name: "关闭分享设置", exact: true }).click();
      const exitReport = staffPage.getByRole("link", { name: "返回档案", exact: true });
      await expect(exitReport).toHaveAttribute("href", "/workspace");
      await exitReport.click();
      await expect(staffPage).toHaveURL(new URL("/workspace", baseURL).href);
      await expect(staffPage.getByRole("searchbox", { name: "搜索学生", exact: true })).toBeVisible();

      await staffPage.goto(shareTask);
      await expect(staffPage.getByRole("heading", { name: "学生分享", exact: true, level: 1 })).toBeVisible();
      const removedPublicationPage = await staffPage.goto(publicationTask);
      expect(removedPublicationPage?.status()).toBe(404);

      await staffPage.setViewportSize({ width: 1280, height: 1024 });
      await staffPage.goto(latestReportPath);
      expect(await staffPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
      await expect(staffPage.getByRole("heading", { name: "请确认课程节数并生成详细方案", exact: true })).toBeVisible();
      await staffPage.getByRole("button", { name: "36节", exact: true }).click();
      const cycleApiResponse = staffPage.waitForResponse(
        (res) => res.url().includes("/api/plans/") && res.url().endsWith("/cycle") && res.request().method() === "POST",
      );
      await staffPage.getByRole("button", { name: "生成规划方案", exact: true }).click();
      expect((await cycleApiResponse).status()).toBe(202);
      await expect(staffPage.getByText("已按 36 节生成并保存详细方案。", { exact: true })).toBeVisible({ timeout: 25_000 });
      await staffPage.reload();
      await expect(staffPage.getByText("当前详细方案：36 节课（约 12 周 · 按每周 3 节）· 4 个进阶周期")).toBeVisible();
      await expectClassPlan(staffPage, 36);

      await expect(staffPage.getByRole("button", { name: "下载 PNG" })).toHaveCount(0);
      await expect(staffPage.getByRole("button", { name: "查看大图" })).toHaveCount(0);
      const staffMindmap = staffPage.getByRole("figure", { name: /行动思维导图/ });
      await expect(staffMindmap).toBeVisible();
      await expect(staffMindmap.getByText("1. 体态矫正主线", { exact: true })).toBeVisible();

      const publishPlan = staffPage.getByRole("button", { name: "确认发布方案", exact: true });
      const courseTotal = staffPage.getByRole("spinbutton", { name: "设定训练节数", exact: true });
      const replanButton = staffPage.getByRole("button", { name: "重新生成方案", exact: true });
      await expect(publishPlan).toBeEnabled();
      for (const input of ["", "121", "36.5", "48"]) {
        await courseTotal.fill(input);
        await expect(publishPlan).toBeDisabled();
      }
      await courseTotal.fill("121");
      await replanButton.click();
      await expect(staffPage.getByRole("alert").filter({ hasText: "请输入 12–120 之间的整数课次。" })).toBeVisible();
      await courseTotal.fill("36");
      await publishPlan.click();
      const confirmDialog = staffPage.getByRole("dialog", { name: /确认发布第 \d+ 阶段方案/ });
      const confirmPublish = confirmDialog.getByRole("button", { name: "确认发布", exact: true });
      await staffPage.mouse.move(0, 0);
      await expect(confirmPublish).toHaveCSS("background-color", "rgb(67, 56, 202)");
      await confirmPublish.click();
      await expect(staffPage.getByText("方案与对应完整评估报告已发布，会员可通过分享链接查看。")).toBeVisible();
      await expect(staffPage.getByText(/^已发布 · \d{4}-\d{2}-\d{2}$/).first()).toBeVisible();
      const publishedShare = await shared();
      expect(publishedShare.plans).toMatchObject([{ id: reviewDraft.id, total_sessions: 36, status: "published" }]);
      expect(publishedShare.assessments).toHaveLength(3);
      expect(publishedShare.comments).toEqual(expect.arrayContaining([
        expect.objectContaining({ target_type: "assessment", target_id: reviewId, body: "手机端合成学生留言" }),
        expect.objectContaining({ target_type: "assessment", target_id: reviewId, body: "合成学生留言" }),
      ]));
      expect((await guest.post(`${accessPath}/comments`, {
        data: { target_type: "plan", target_id: secondPlan.id, body: "已替换的方案不能再留言" },
      })).status()).toBe(404);
      expect(publishedShare.assessments.find(({ id }) => id === latestReviewId)?.posture_comparison)
        // 系统按标志点算出的照片角度同样按同名读数与上次对比。
        .toEqual({ 骨盆后倾角: 14, 头部前移角: expect.any(Number) });
      const publishedPlan = publishedShare.plans.find(({ id }) => id === reviewDraft.id);
      expect(publishedPlan?.content).not.toHaveProperty("schedule");
      expect(publishedPlan?.content.nutrition).toMatchObject({ daily_kcal: null, macros: [], weight_goal: null });
      const retestTitles = ["第 9 节 · 第 3 周", "第 18 节 · 第 6 周", "第 36 节 · 第 12 周"];
      expect(publishedPlan?.retest_nodes.map(({ title }) => title)).toEqual(retestTitles);
      expect(publishedPlan?.action_map.branches).toHaveLength(4);
      expect(publishedPlan?.action_map.branches.every(({ entries }) => entries.length > 0)).toBe(true);
      expect(publishedPlan?.action_map.branches[3].entries.map(({ heading }) => heading.split("（")[0])).toEqual(retestTitles);
      await expect(staffPage.getByRole("button", { name: "修订方案", exact: true })).toHaveCount(0);
      await expect(replanButton).toBeEnabled();
      const directoryAfterPublish = await success<{ students: { id: string; status: string; progress: { total_sessions: number; completed_sessions: number } | null }[] }>(
        await teacher.get("/api/students"),
      );
      expect(directoryAfterPublish.students.find((entry) => entry.id === student.id)).toMatchObject({
        status: "training",
        progress: { total_sessions: 36, completed_sessions: 0 },
      });

      // 模拟在线上尚无代表课的周期。重用已有评估，不重新分析照片。
      const legacy = new Pool({ connectionString: databaseUrl });
      try {
        const remaining = await legacy.query(
          "SELECT id, status, assessment_id FROM training_plan WHERE student_id = $1", [student.id],
        );
        expect(remaining.rows).toEqual([{ id: reviewDraft.id, status: "published", assessment_id: latestReviewId }]);
        const completedTasks = await legacy.query(
          `SELECT t.id FROM assessment_task t JOIN assessment a ON a.id = t.assessment_id
           WHERE a.student_id = $1 AND t.status IN ('succeeded', 'failed') AND t.input_snapshot ? 'source_plan'`, [student.id],
        );
        expect(completedTasks.rows).toEqual([]);
        const historical = await legacy.query(
          "SELECT source_plan_id FROM assessment WHERE id = $1 AND published_at IS NOT NULL", [latestReviewId],
        );
        expect(historical.rows).toEqual([{ source_plan_id: secondPlan.id }]);
        const { rowCount } = await legacy.query(
          `UPDATE training_plan SET content = content
             #- '{cycle,phases,0,sample_class}' #- '{cycle,phases,1,sample_class}'
             #- '{cycle,phases,2,sample_class}' #- '{cycle,phases,3,sample_class}'
           WHERE id = $1`, [reviewDraft.id],
        );
        expect(rowCount).toBe(1);
      } finally {
        await legacy.end();
      }
      const oldShare = await shared();
      expect(oldShare.plans).toMatchObject([{ id: reviewDraft.id, total_sessions: 36, needs_regeneration: true }]);
      expect(oldShare.plans[0].content.cycle).toBeUndefined();
      expect(oldShare.plans[0].timeline).toBeUndefined();
      await staffPage.reload();
      await expect(staffPage.getByText("当前训练方案需要更新，请重新生成方案。", { exact: true })).toBeVisible();
      await expect(courseTotal).toHaveValue("36");
      await expect(staffPage.getByRole("region", { name: "阶段代表课", exact: true })).toHaveCount(0);
      await expect(staffPage.locator('figure[aria-label="周期规划甘特图"]')).toHaveCount(0);
      const priorAnalyses = seen.evaluations.length;
      await staffPage.getByRole("button", { name: "48节", exact: true }).click();
      const replanCycleApiResponse = staffPage.waitForResponse(
        (res) => res.url().endsWith(`/api/plans/${reviewDraft.id}/cycle`) && res.request().method() === "POST",
      );
      await replanButton.click();
      expect((await replanCycleApiResponse).status()).toBe(202);
      await expect(staffPage.getByText("已按 48 节生成并保存详细方案。", { exact: true })).toBeVisible({ timeout: 25_000 });
      expect(seen.evaluations).toHaveLength(priorAnalyses);
      const pending = await currentDraft();
      expect(pending.id).not.toBe(reviewDraft.id);
      expect((await shared()).plans).toEqual(oldShare.plans);
      await staffPage.reload();
      await expect(staffPage.getByText("当前详细方案：48 节课（约 16 周 · 按每周 3 节）· 4 个进阶周期")).toBeVisible();
      await expectClassPlan(staffPage, 48);
      await staffPage.getByRole("button", { name: "确认发布方案", exact: true }).click();
      const republishDialog = staffPage.getByRole("dialog", { name: /确认发布第 \d+ 阶段方案/ });
      await republishDialog.getByRole("button", { name: "确认发布", exact: true }).click();
      await expect(staffPage.getByText("方案与对应完整评估报告已发布，会员可通过分享链接查看。")).toBeVisible();
      expect((await shared()).plans).toMatchObject([{ id: pending.id, total_sessions: 48, status: "published" }]);
      expect((await detail()).plans).toMatchObject([{ id: pending.id, status: "published" }]);
    } finally {
      await staffBrowser.close();
    }
    const scheduledBrowser = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const page = await scheduledBrowser.newPage();
      await page.goto(`/s/${share.token}`);
      await page.getByLabel("访问码").fill(code);
      await page.getByRole("button", { name: /查看训练档案|查看身体评估报告/ }).click();
      const assessmentPicker = page.getByRole("button", { name: /^历史记录/ });
      await expect(assessmentPicker).toContainText(/第 2 阶段复测/);
      await page.setViewportSize({ width: 320, height: 760 });
      await openChapter(page, "report-training");
      await expectClassPlan(page, 48);
      await expectSampleClass(page.locator("#report-training"), 3);
      await chooseHistory(page, /^第 1 阶段复测/);
      await expect(page.locator("#report-training, #report-mindmap")).toHaveCount(0);
      await expect(page.getByText("手机端合成学生留言", { exact: true })).toBeVisible();
      await expect(page.getByText("合成学生留言", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    } finally {
      await scheduledBrowser.close();
    }
    const unmeasuredReview = (await shared()).assessments.find(({ id }) => id === latestReviewId);
    expect(unmeasuredReview).not.toHaveProperty("metrics");
    const measuredReview = await createAssessment("review");
    const measuredId = measuredReview.split("/").at(-1)!;
    const measuredInput = (await detail()).assessments.find(({ id }) => id === measuredId)!.input_data;
    const measuredReviewPhotoIds = await uploadViews(measuredReview, "#d0dae4", "right");
    await success(await teacher.patch(measuredReview, {
      data: {
        ...measuredInput, consent: true, confirm_review_consent: true, review_consent_photo_ids: measuredReviewPhotoIds,
        review_weight_kg: 59, review_waist_cm: 73,
      },
    }));
    await success(await requestGeneration(measuredReview));
    await waitForAssessment(measuredId, "succeeded");
    const latestPlan = await publish(measuredId, "阶段四审核内容");
    const measuredReport = (await shared()).assessments.find(({ id }) => id === measuredId);
    expect(measuredReport).toMatchObject({
      comparison_id: latestReviewId,
      metrics_comparison: { previous_kind: "review", weight_kg: 60, waist_cm: 74 },
    });
    // Even when all reusable plan fields are missing the assessment remains available.
    const invalidPlan = new Pool({ connectionString: databaseUrl });
    try {
      await invalidPlan.query("UPDATE training_plan SET content = '{}'::jsonb WHERE id = $1", [latestPlan.id]);
    } finally {
      await invalidPlan.end();
    }
    const unavailable = (await shared()).plans[0];
    expect(unavailable).toMatchObject({
      needs_regeneration: true, total_sessions: 48, content: { goals: latestPlan.content.goals, training_directions: [] },
    });
    const evaluationCount = seen.evaluations.length;
    const repaired = await generateCycle(teacher, student.id, latestPlan, 36);
    expect(seen.evaluations).toHaveLength(evaluationCount);
    expect(repaired.content.training_directions).toEqual(
      repaired.content.cycle!.phases.map(({ title, target, guidance }) => ({ title, target, guidance })),
    );
    expect((await shared()).plans).toEqual([unavailable]);
    await success(await teacher.post(`/api/plans/${repaired.id}/publish`, { data: { revision: repaired.revision } }));
    expect((await shared()).plans).toMatchObject([{ id: repaired.id, needs_regeneration: false, total_sessions: 36 }]);
    await success(await teacher.post(sharePath, { data: { code, expires_at: new Date(Date.now() + 30_000).toISOString() } }));
    await success(await guest.post(`${accessPath}/verify`, { data: { code } }));
    const updatedExpiry = new Date(Date.now() + 60_000).toISOString();
    await success(await teacher.patch(sharePath, { data: { expires_at: updatedExpiry } }));
    expect((await guest.get(accessPath)).status()).toBe(200);
    await success(await teacher.patch(sharePath, { data: { expires_at: new Date(Date.now() + 3500).toISOString() } }));
    await expect.poll(async () => (await guest.get(accessPath)).status(), { timeout: 6500 }).toBe(410);
    await success(await teacher.post(sharePath, { data: { code: "927458", expires_at: null } }));
    expect((await guest.get(accessPath)).status()).toBe(401);
    expect((await guest.post(`${accessPath}/verify`, { data: { code } })).status()).toBe(401);
    await success(await guest.post(`${accessPath}/verify`, { data: { code: "927458" } }));
    await success(await teacher.delete(sharePath));
    expect((await guest.get(accessPath)).status()).toBe(410);
    await success(await teacher.patch(`/api/students/${student.id}`, { data: { name: `${student_name}-已更新` } }));
    const directoryAfterProfileEdit = await success<{ students: { id: string; name: string }[] }>(await teacher.get("/api/students"));
    expect(directoryAfterProfileEdit.students.find((entry) => entry.id === student.id)?.name).toBe(`${student_name}-已更新`);
  } finally {
    await admin.patch("/api/settings", { data: { values: {
      openai_base_url: null, openai_model: null, openai_api_key: null,
    } } }).catch(() => undefined);
    await Promise.all([admin.dispose(), teacher.dispose(), other.dispose(), guest.dispose()]);
    service.closeAllConnections();
    await new Promise<void>((resolve) => service.close(() => resolve()));
  }
});
