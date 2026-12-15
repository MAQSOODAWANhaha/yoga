import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { Pool } from "pg";
import { blankAssessment } from "../src/lib/contracts";

const MOBILE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 320, height: 760 },
] as const;

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), `Staff sign-in returned ${response.status()}`).toBeTruthy();
}

async function assertNoOverflow(page: Page, width: number, label: string) {
  await page.addStyleTag({ content: "nextjs-portal { display: none }" });
  const metrics = await page.evaluate((maxWidth) => {
    const offenders: string[] = [];
    for (const el of document.querySelectorAll("*")) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > maxWidth + 1) {
        offenders.push(`${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(" ").slice(0, 2).join(".")}` : ""}(right=${Math.round(rect.right)})`);
        if (offenders.length >= 6) break;
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      offenders,
    };
  }, width);
  expect(
    metrics.scrollWidth,
    `${label} @ ${width}px overflowed (${metrics.scrollWidth} > ${width}): ${metrics.offenders.join(", ")}`,
  ).toBeLessThanOrEqual(width);
}

test("all workspace, lead tracking, and student share pages adapt cleanly on 390px and 320px mobile viewports", async ({ playwright, browser, baseURL }) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;
  if (!adminEmail || !adminPassword || !databaseUrl || !baseURL) {
    throw new Error("Provide the isolated E2E environment");
  }

  const stamp = randomUUID().slice(0, 8);
  const password = `Pw-${randomUUID()}`;
  const teacherEmail = `mobile-${stamp}@example.test`;
  const longTeacherName = `超长名称教练林诗雅${stamp}`;
  const shareCode = "246810";

  const adminApi = await playwright.request.newContext({ baseURL });
  const teacherApi = await playwright.request.newContext({ baseURL });
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    await signIn(adminApi, adminEmail, adminPassword);
    await success(
      await adminApi.post("/api/teachers", {
        data: { email: teacherEmail, name: longTeacherName, password },
      }),
    );

    await signIn(teacherApi, teacherEmail, password);

    // 1. Formal member with published report, share token, and open intake draft
    const memberName = `手机端正式会员_${stamp}`;
    const { student: member } = await success<{ student: { id: string } }>(
      await teacherApi.post("/api/students", {
        data: { name: memberName, phone: `138${String(Date.now()).slice(-8)}` },
      }),
    );
    const { assessment: publishedAssess } = await success<{ assessment: { id: string } }>(
      await teacherApi.post(`/api/students/${member.id}/assessments`, { data: { kind: "initial" } }),
    );
    const assessmentData = {
      ...blankAssessment,
      age: 29,
      gender: "female" as const,
      height_cm: 164,
      weight_kg: 55,
      goals: ["肩颈放松", "核心塑形"],
      consent: true,
    };
    const assessmentResult = {
      summary: "站姿整体平稳，左侧肩峰略高于右侧，建议通过呼吸打开胸椎并加强中下斜方肌。",
      observations: [
        {
          title: "肩带轻度不对称",
          text: "久坐办公容易引起肩颈前引。",
          view: "front" as const,
          evidence: "正面见左侧肩线微高。",
          comparable: true,
          impact: "抬臂易疲劳。",
          source: "photo" as const,
        },
      ],
      review_notes: [],
      highlights: ["下肢支撑对称"],
      details: {
        status: "站姿基本平衡，上背肌群偏紧。",
        priority: "优先放松上斜方肌并稳定肩胛。",
        daily_impact: "长期低头办公后颈背易酸紧。",
        outlook: "每周规律训练 2–3 次可改善。",
        chain: [],
        causes: [],
        risks: [],
      },
    };
    const planContent = {
      goals: ["肩颈放松"],
      focus: "胸椎延展 · 肩胛稳定",
      rationale: "先舒缓颈背浅层代偿，再激活核心与肩胛下沉稳定肌群。",
      training_directions: [
        { title: "胸椎激活", target: "恢复上背伸展活动度", guidance: "配合深呼吸慢速控制。" },
      ],
      expected_at: null,
      cycle: {
        recommended_min: 24,
        recommended_max: 36,
        weekly_lessons: 2,
        phases: [
          { title: "唤醒", guidance: "建立呼吸节律", target: "减轻酸紧", milestone: "舒适抬臂" },
          { title: "稳定", guidance: "激活肩胛控制", target: "稳定发力", milestone: "姿态更挺拔" },
          { title: "整合", guidance: "全身联动训练", target: "站立对线", milestone: "复拍比对" },
          { title: "巩固", guidance: "融入日常习惯", target: "保持状态", milestone: "结课评估" },
        ],
      },
      nutrition: {
        basis: "均衡三餐与训练补水",
        meals: [{ label: "午餐", suggestion: "杂粮饭配清蒸鱼和时蔬。", alternative: "鸡胸肉藜麦沙拉。" }],
        training_day: "课前 1 小时少量补碳水。",
      },
      recovery: {
        basis: "规律睡眠 7 小时以上",
        steps: [{ label: "睡前", action: "腹式呼吸放松 5 分钟。" }],
        review: "周期末复拍对比。",
      },
    };
    await pool.query(
      "UPDATE assessment SET input_data = $1::jsonb, analysis_result = $2::jsonb, published_at = CURRENT_TIMESTAMP WHERE id = $3",
      [JSON.stringify(assessmentData), JSON.stringify(assessmentResult), publishedAssess.id],
    );
    await pool.query(
      "INSERT INTO training_plan (student_id, assessment_id, stage, status, revision, content, published_at) VALUES ($1, $2, 1, 'published', 1, $3::jsonb, CURRENT_DATE)",
      [member.id, publishedAssess.id, JSON.stringify(planContent)],
    );
    const { share } = await success<{ share: { token: string } }>(
      await teacherApi.post(`/api/students/${member.id}/share`, { data: { code: shareCode, expires_at: null } }),
    );
    const { assessment: reviewIntake } = await success<{ assessment: { id: string } }>(
      await teacherApi.post(`/api/students/${member.id}/assessments`, { data: { kind: "review" } }),
    );

    // 2. Active lead with assessment draft (tests leadBanner on /preview + /leads cards + LeadDrawer)
    const { lead: activeLead } = await success<{ lead: { id: string; student_id: string } }>(
      await teacherApi.post("/api/leads", {
        data: {
          name: `手机端跟进潜客_${stamp}`,
          wechat_id: `wechat_long_handle_mobile_${stamp}`,
          source: "xiaohongshu",
          source_detail: "小红书体态评估体验预约私信来源备注测试长文本换行",
          intent_level: "high",
          interest_goals: ["体态调整", "肩颈放松"],
          next_follow_up_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
          note: "已经到店完成体态拍片，反馈很满意，约定周四晚再次确认 36 节私教方案细节。",
        },
      }),
    );
    const { assessment: leadAssess } = await success<{ assessment: { id: string } }>(
      await teacherApi.post(`/api/students/${activeLead.student_id}/assessments`, { data: { kind: "initial" } }),
    );
    await pool.query(
      "UPDATE assessment SET input_data = $1::jsonb, analysis_result = $2::jsonb WHERE id = $3",
      [JSON.stringify(assessmentData), JSON.stringify(assessmentResult), leadAssess.id],
    );
    await pool.query(
      "INSERT INTO training_plan (student_id, assessment_id, stage, status, revision, content) VALUES ($1, $2, 1, 'draft', 1, $3::jsonb)",
      [activeLead.student_id, leadAssess.id, JSON.stringify(planContent)],
    );

    // Check /login before signing in
    const guestContext = await browser.newContext({
      viewport: MOBILE_VIEWPORTS[0],
      isMobile: true,
      hasTouch: true,
    });
    try {
      const loginPage = await guestContext.newPage();
      for (const vp of MOBILE_VIEWPORTS) {
        await loginPage.setViewportSize(vp);
        await loginPage.goto("/login");
        await expect(loginPage.getByRole("button", { name: "登录工作台", exact: true })).toBeVisible();
        await assertNoOverflow(loginPage, vp.width, "/login");
      }

      // Check public student share page /s/[token]
      for (const vp of MOBILE_VIEWPORTS) {
        await loginPage.setViewportSize(vp);
        await loginPage.goto(`/s/${share.token}`);
        await expect(loginPage.getByRole("heading", { level: 1 })).toBeVisible();
        await assertNoOverflow(loginPage, vp.width, `/s/${share.token} (gate)`);
      }
      await loginPage.getByLabel("访问码").fill(shareCode);
      await loginPage.getByRole("button", { name: "查看身体评估报告", exact: true }).click();
      await expect(loginPage.getByRole("region", { name: "核心结论总览" })).toBeVisible();
      for (const vp of MOBILE_VIEWPORTS) {
        await loginPage.setViewportSize(vp);
        await assertNoOverflow(loginPage, vp.width, `/s/${share.token} (unlocked)`);
      }
    } finally {
      await guestContext.close();
    }

    // Teacher mobile audit across every teacher route + dialog/drawer/datepicker
    const teacherContext = await browser.newContext({
      storageState: await teacherApi.storageState(),
      viewport: MOBILE_VIEWPORTS[0],
      isMobile: true,
      hasTouch: true,
    });
    try {
      const page = await teacherContext.newPage();

      for (const vp of MOBILE_VIEWPORTS) {
        await page.setViewportSize(vp);

        await page.goto("/workspace");
        await expect(page.getByRole("navigation", { name: "手机端底部导航" })).toBeVisible();
        await expect(page.getByRole("article").filter({ hasText: memberName })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace (teacher)");

        await page.goto("/workspace/leads");
        await expect(page.getByRole("article").filter({ hasText: `手机端跟进潜客_${stamp}` })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/leads (teacher)");

        await page.goto("/workspace/assessment/new");
        await expect(page.getByRole("group", { name: "客户身份", exact: true })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/assessment/new");

        await page.goto(`/workspace/students/${member.id}/intake/${reviewIntake.id}`);
        await expect(page.getByRole("region", { name: "本阶段反馈与当前不适", exact: true })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/students/[id]/intake/[id]");

        await page.goto(`/workspace/students/${activeLead.student_id}/preview?assessment=${leadAssess.id}`);
        await expect(page.getByRole("complementary", { name: "潜客促单状态", exact: true })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/students/[lead]/preview");

        await page.goto(`/workspace/students/${member.id}/preview?assessment=${publishedAssess.id}`);
        await expect(page.getByRole("region", { name: "核心结论总览" })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/students/[member]/preview");

        await page.goto(`/workspace/students/${member.id}/share`);
        await expect(page.getByRole("heading", { name: "学生分享", exact: true, level: 1 })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/students/[member]/share");
      }

      // Check interactive modals & drawers at narrowest 320px viewport
      await page.setViewportSize(MOBILE_VIEWPORTS[1]);
      await page.goto("/workspace/leads");
      await page.addStyleTag({ content: "nextjs-portal { display: none }" });
      await page.getByRole("button", { name: "新建线索", exact: true }).click();
      const createDialog = page.getByRole("dialog");
      await expect(createDialog).toBeVisible();
      await assertNoOverflow(page, 320, "LeadCreateDialog");

      // Open DatePicker inside dialog and confirm it fits inside 320px viewport
      await createDialog.getByRole("button", { name: "下次跟进时间", exact: true }).click();
      const pickerHeading = page.getByRole("button", { name: "上个月", exact: true }).locator("xpath=ancestor::div[2]");
      await expect(pickerHeading).toBeVisible();
      const pickerBox = (await pickerHeading.boundingBox())!;
      expect(pickerBox.x).toBeGreaterThanOrEqual(0);
      expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(320);
      await page.keyboard.press("Escape");
      await createDialog.getByRole("button", { name: "取消", exact: true }).click();

      // Open LeadDrawer bottom sheet at 320px
      await page.getByRole("button", { name: "记跟进", exact: true }).first().click();
      const leadDrawer = page.getByRole("dialog");
      await expect(leadDrawer).toBeVisible();
      await expect(leadDrawer.getByText("跟进与促单时间轴", { exact: true })).toBeVisible();
      await assertNoOverflow(page, 320, "LeadDrawer");
    } finally {
      await teacherContext.close();
    }

    // Admin mobile audit across every admin route (overview cards, leads, teachers, students, settings)
    const adminContext = await browser.newContext({
      storageState: await adminApi.storageState(),
      viewport: MOBILE_VIEWPORTS[0],
      isMobile: true,
      hasTouch: true,
    });
    try {
      const page = await adminContext.newPage();
      for (const vp of MOBILE_VIEWPORTS) {
        await page.setViewportSize(vp);

        await page.goto("/workspace/overview");
        await expect(page.getByRole("heading", { name: "线索转化与来源", exact: true })).toBeVisible();
        await expect(page.getByRole("region", { name: "老师带教分布卡片列表", exact: true })).toBeVisible();
        await expect(page.getByRole("columnheader", { name: "正式会员", exact: true })).toBeHidden();
        const mobileNav = page.getByRole("navigation", { name: "手机端底部导航" });
        await expect(mobileNav.getByRole("link")).toHaveCount(5);
        await assertNoOverflow(page, vp.width, "/workspace/overview (admin)");

        await page.goto("/workspace/leads");
        await expect(page.getByRole("article").filter({ hasText: `手机端跟进潜客_${stamp}` })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/leads (admin)");

        await page.goto("/workspace/teachers");
        await expect(page.getByRole("region", { name: "老师账号卡片列表", exact: true })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/teachers (admin)");

        await page.goto("/workspace/students");
        await expect(page.getByRole("article").filter({ hasText: memberName })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/students (admin)");

        await page.goto("/workspace/settings");
        await expect(page.getByRole("heading", { name: "后台服务配置", exact: true })).toBeVisible();
        await assertNoOverflow(page, vp.width, "/workspace/settings (admin)");
      }
    } finally {
      await adminContext.close();
    }
  } finally {
    await adminApi.dispose();
    await teacherApi.dispose();
    await pool.end();
  }
});
