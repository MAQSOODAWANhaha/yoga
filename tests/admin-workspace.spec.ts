import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { Pool } from "pg";
import { blankAssessment } from "../src/lib/contracts";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), `Staff sign-in returned ${response.status()}`).toBeTruthy();
}

test("admin 5-item navigation, teacher CRUD and read-only evaluation & feedback flow work end-to-end", async ({ playwright, browser, baseURL }) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;
  if (!adminEmail || !adminPassword || !databaseUrl || !baseURL) {
    throw new Error("Provide the isolated E2E environment");
  }

  const stamp = randomUUID().slice(0, 8);
  const password = `Pw-${randomUUID()}`;
  const emptyTeacherEmail = `empty-${stamp}@example.test`;
  const activeTeacherEmail = `active-${stamp}@example.test`;
  const transferTeacherEmail = `transfer-${stamp}@example.test`;
  const activeTeacherName = `在职教练 ${stamp}`;
  const transferTeacherName = `接手教练 ${stamp}`;
  const editedTeacherName = `高级教练 ${stamp}`;
  const student_name = `管理员核查学员 ${stamp}`;
  const feedbackText = `学生课堂反馈 ${stamp}`;

  const adminApi = await playwright.request.newContext({ baseURL });
  let teacherApi = await playwright.request.newContext({ baseURL });
  const guestApi = await playwright.request.newContext({ baseURL });
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    await signIn(adminApi, adminEmail, adminPassword);
    const { user: emptyTeacher } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: emptyTeacherEmail, name: `待删教练 ${stamp}`, password } }),
    );
    let resetApi = await playwright.request.newContext({ baseURL });
    try {
      await signIn(resetApi, emptyTeacherEmail, password);
      const newName = `已重置教练 ${stamp}`;
      const newPassword = `Pw-${randomUUID()}`;
      const teacherPath = `/api/teachers/${emptyTeacher.id}`;
      await pool.query("ALTER TABLE staff_account ADD CONSTRAINT e2e_reject_password_update CHECK (password_hash IS NULL) NOT VALID");
      try {
        expect((await adminApi.patch(teacherPath, { data: { name: newName, password: newPassword } })).status()).toBe(500);
        expect((await pool.query("SELECT name FROM staff_user WHERE id = $1", [emptyTeacher.id])).rows[0].name).toBe(`待删教练 ${stamp}`);
        expect((await resetApi.get("/api/me")).status()).toBe(200);
      } finally {
        await pool.query("ALTER TABLE staff_account DROP CONSTRAINT e2e_reject_password_update");
      }
      await success(await adminApi.patch(teacherPath, { data: { name: newName, password: newPassword } }));
      expect((await resetApi.get("/api/me")).status()).toBe(401);
      await resetApi.dispose();
      resetApi = await playwright.request.newContext({ baseURL });
      await signIn(resetApi, emptyTeacherEmail, newPassword);
    } finally {
      await resetApi.dispose();
    }
    await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: transferTeacherEmail, name: transferTeacherName, password } }),
    );
    const { user: activeTeacher } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: activeTeacherEmail, name: activeTeacherName, password } }),
    );

    await signIn(teacherApi, activeTeacherEmail, password);
    const { student } = await success<{ student: { id: string } }>(
      await teacherApi.post("/api/students", { data: { name: student_name } }),
    );
    const { assessment } = await success<{ assessment: { id: string } }>(
      await teacherApi.post(`/api/students/${student.id}/assessments`, { data: { kind: "initial" } }),
    );

    const assessmentData = {
      ...blankAssessment,
      age: 30,
      gender: "female" as const,
      height_cm: 165,
      weight_kg: 58,
      goals: ["体态调整", "骨盆中立位稳定"],
      consent: true,
    };
    const assessmentResult = {
      summary: "本次站姿观察中，你的正面与背面照片都能看到比较完整的身体轮廓，可作为后续对比的基础。结合课堂记录和反馈，先在有支撑的姿势下探索胸背活动的舒适范围，再尝试将练习中学到的控制运用到平时的工作中。复测时使用相同的拍摄位置。",
      observations: [
        {
          title: "伏案后肩颈发紧",
          text: "留意连续伏案的时长。",
          view: null, evidence: "本人反馈伏案后肩颈发紧。", comparable: null,
          impact: "起身走动后有变化吗？", source: "reported" as const,
        },
        {
          title: "肩部略向前",
          text: "抬手时可一起观察肩部和上背的配合。",
          view: "side" as const,
          evidence: "侧面照片可见肩峰略微前移。",
          comparable: true,
          impact: null,
          source: "photo" as const,
        },
        {
          title: "腰线待核对", text: "机位偏斜，请重拍。",
          view: "front" as const, evidence: "取景倾斜。", comparable: false, impact: null, source: "photo" as const,
        },
      ],
      review_notes: [],
      highlights: ["下肢支撑对称稳定"],
      details: {
        status: "正面机位偏斜，整体姿态留待现场复核。",
        priority: "先建立胸椎伸展与肩胛下沉控制。",
        daily_impact: "长时间伏案后肩颈容易酸紧。",
        outlook: "保持每周规律练习可逐步舒缓肩颈负荷。",
        chain: [],
        causes: [],
        risks: [{ text: "持续代偿可能加重肩颈紧张。", evidence: "动作控制尚在建立中。" }],
      },
    };
    const planContent = {
      goals: ["体态调整", "骨盆中立位稳定"],
      focus: "舒适呼吸 · 肩带控制 · 站姿支撑",
      rationale: "从坐姿呼吸和上背转动开始，练习在抬手时保持肩颈放松。再从坐姿转入站姿，尝试在不同支撑条件下保持呼吸，课堂结束后记录动作中的舒适度和第二天的反应。",
      training_directions: [
        { title: "上背活动与抬手控制", target: "抬手时保持呼吸顺畅，观察肩颈能否保持舒适。", guidance: "在老师指导下轻柔活动上背，控制抬手范围。如果不适加重，停下并告诉老师。" },
        { title: "躯干稳定", target: "轻松呼吸下控制躯干", guidance: "呼吸配合腹部温和激活。" },
        { title: "站姿支撑", target: "保持站姿平稳", guidance: "双脚自然站立，在老师指导下练习。" },
        { title: "日常应用", target: "坐站转换更轻松", guidance: "在有支撑的条件下小幅起坐。" },
      ],
      expected_at: null,
      cycle: {
        recommended_min: 24,
        recommended_max: 36,
        weekly_lessons: 2,
        phases: [
          { title: "适应唤醒", guidance: "建立呼吸与肩胛感知。", target: "减轻肩颈紧绷感。", milestone: "呼吸节奏稳定" },
          { title: "胸椎延展", guidance: "加入支撑开肩训练。", target: "提升胸椎活动度。", milestone: "开肩不耸肩" },
          { title: "整合协同", guidance: "串联站姿控制练习。", target: "改善站立对线。", milestone: "三视角复拍对比" },
          { title: "巩固维持", guidance: "保持日常正确体态发力。", target: "形成动作记忆。", milestone: "阶段结课核对" },
        ],
      },
      nutrition: {
        basis: "常规均衡膳食配合训练日加餐",
        meals: [{ label: "早餐", suggestion: "全麦面包配水煮蛋和牛奶。", alternative: "豆浆配蒸红薯。" }],
        training_day: "课前 1 小时补充少量温和碳水。",
      },
      recovery: {
        basis: "保持规律睡眠节律",
        steps: [{ label: "睡前", action: "睡前放慢呼吸 5 分钟，减少刷屏。" }],
        review: "阶段末核对肩颈轻松程度。",
      },
    };

    await pool.query(
      `UPDATE assessment SET input_data = $1::jsonb, analysis_result = $2::jsonb, published_at = CURRENT_TIMESTAMP WHERE id = $3`,
      [JSON.stringify(assessmentData), JSON.stringify(assessmentResult), assessment.id],
    );
    await pool.query(
      `INSERT INTO training_plan (student_id, assessment_id, stage, status, revision, content, published_at)
       VALUES ($1, $2, 1, 'published', 1, $3::jsonb, CURRENT_DATE)`,
      [student.id, assessment.id, JSON.stringify(planContent)],
    );

    await success(await teacherApi.post(`/api/students/${student.id}/comments`, {
      data: { target_type: "assessment", target_id: assessment.id, body: feedbackText },
    }));

    // The most recent assessment has no comments. The feedback link must reach the earlier one.
    await pool.query(
      `INSERT INTO assessment (student_id, kind, stage, input_data, analysis_result, source_plan_id)
       SELECT student_id, 'review', 1, $2::jsonb, $3::jsonb, id FROM training_plan WHERE student_id = $1`,
      [student.id, JSON.stringify(assessmentData), JSON.stringify({ ...assessmentResult, summary: "新评估暂无反馈" })],
    );

    // Teacher with student records cannot be physically deleted (409).
    const deleteWithStudent = await adminApi.delete(`/api/teachers/${activeTeacher.id}`);
    expect(deleteWithStudent.status()).toBe(409);

    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 1024 } });
    try {
      const page = await adminContext.newPage();
      await page.goto("/login");
      await page.getByLabel("手机号 / 教练工号", { exact: true }).fill(adminEmail);
      await page.getByLabel("登录密码", { exact: true }).fill(adminPassword);
      await page.getByRole("button", { name: "登录工作台", exact: true }).click();

      await expect(page).toHaveURL(new URL("/workspace/overview", baseURL).href);
      await expect(page.getByRole("heading", { name: "全馆数据概览", exact: true })).toBeVisible();

      const desktopNav = page.getByRole("navigation", { name: "主导航" });
      await expect(desktopNav.getByRole("link")).toHaveCount(5);
      await expect(desktopNav.getByRole("link", { name: "数据概览", exact: true })).toHaveAttribute("href", "/workspace/overview");
      await expect(desktopNav.getByRole("link", { name: /客户跟踪/ })).toHaveAttribute("href", "/workspace/leads");
      await expect(desktopNav.getByRole("link", { name: "老师列表", exact: true })).toHaveAttribute("href", "/workspace/teachers");
      await expect(desktopNav.getByRole("link", { name: "学生档案", exact: true })).toHaveAttribute("href", "/workspace/students");
      await expect(desktopNav.getByRole("link", { name: "服务配置", exact: true })).toHaveAttribute("href", "/workspace/settings");

      await desktopNav.getByRole("link", { name: "老师列表", exact: true }).click();
      await expect(page).toHaveURL(new URL("/workspace/teachers", baseURL).href);
      await expect(page.getByRole("heading", { name: "老师列表", exact: true })).toBeVisible();

      // Mobile viewport also renders exact 5-item bottom navigation & responsive teacher cards.
      await page.setViewportSize({ width: 390, height: 844 });
      const mobileNav = page.getByRole("navigation", { name: "手机端底部导航" });
      await expect(mobileNav.getByRole("link")).toHaveCount(5);
      for (const label of ["数据概览", "老师列表", "学生档案", "服务配置"]) {
        await expect(mobileNav.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      await expect(mobileNav.getByRole("link", { name: /客户跟踪/ })).toBeVisible();
      await expect(page.getByRole("region", { name: "老师账号卡片列表", exact: true }).getByRole("article").first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await page.setViewportSize({ width: 1280, height: 1024 });

      // Edit activeTeacher name and verify update.
      const activeRow = page.getByRole("row").filter({ hasText: activeTeacherEmail });
      await activeRow.getByRole("button", { name: "编辑", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("老师姓名", { exact: true }).fill(editedTeacherName);
      await dialog.getByRole("button", { name: "保存修改", exact: true }).click();
      await expect(page.getByRole("row").filter({ hasText: editedTeacherName })).toBeVisible();

      // Ban activeTeacher -> existing teacher session immediately fails with 401; re-enable restores access.
      const editedRow = page.getByRole("row").filter({ hasText: editedTeacherName });
      await editedRow.getByRole("button", { name: "停用", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认停用", exact: true }).click();
      await expect(editedRow.getByText("已停用", { exact: true })).toBeVisible();
      expect((await teacherApi.get("/api/me")).status()).toBe(401);
      expect((await guestApi.post("/api/auth/sign-in/staff", {
        data: { identifier: activeTeacherEmail, password, remember_me: false },
      })).status()).toBe(403);

      await editedRow.getByRole("button", { name: "启用", exact: true }).click();
      const enabled = page.waitForResponse((response) =>
        response.url().endsWith(`/api/teachers/${activeTeacher.id}`) && response.request().method() === "PATCH");
      await page.getByRole("dialog").getByRole("button", { name: "确认启用", exact: true }).click();
      expect((await enabled).status()).toBe(200);
      await expect(editedRow.getByRole("button", { name: "停用", exact: true })).toBeVisible();
      expect((await teacherApi.get("/api/me")).status()).toBe(401);
      await teacherApi.dispose();
      teacherApi = await playwright.request.newContext({ baseURL });
      await signIn(teacherApi, activeTeacherEmail, password);

      // UI delete warning when student_count > 0; physical delete works when student_count === 0.
      await editedRow.getByRole("button", { name: "删除（需先移交档案）", exact: true }).click();
      await expect(page.getByRole("dialog").getByText(/请改用「停用账号」/)).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();

      const emptyRow = page.getByRole("row").filter({ hasText: emptyTeacherEmail });
      await emptyRow.getByRole("button", { name: "删除", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认删除", exact: true }).click();
      await expect(page.getByRole("row").filter({ hasText: emptyTeacherEmail })).toHaveCount(0);

      // Click student count link on editedRow -> lands on /workspace/students filtered to that teacher.
      await editedRow.getByRole("link", { name: "1 名", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/students\\?teacher=${activeTeacher.id}$`));
      const studentRow = page.getByRole("table").getByRole("row").filter({ hasText: student_name });
      await expect(studentRow).toBeVisible();
      await expect(studentRow.getByRole("link", { name: "查看报告", exact: true })).toBeVisible();
      await expect(studentRow.getByRole("link", { name: "1 条反馈", exact: true })).toBeVisible();

      // Old plans without sample classes still expose the assessment and feedback to an admin.
      await studentRow.getByRole("link", { name: "1 条反馈", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/students/${student.id}/preview\\?feedback=latest#report-comments$`));
      await expect(page.getByText("管理员只读预览", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "上课反馈（1）", exact: true })).toBeVisible();
      await expect(page.getByText(feedbackText, { exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "上课反馈与建议", exact: true }).getByText("管理员只读查看", { exact: true })).toBeVisible();
      const overview = page.locator("#report-overview");
      await expect(overview.getByRole("heading", { name: "伏案后肩颈发紧、肩部略向前", exact: true })).toBeVisible();
      await expect(overview.getByText(assessmentResult.details.priority, { exact: true })).toBeVisible();
      await expect(overview.getByText(/整体体态等级/)).toHaveCount(0);
      await expect(overview.getByText(assessmentResult.details.outlook)).toBeHidden();
      const more = overview.getByRole("button", { name: "改善展望与解读" });
      await more.click();
      await expect(overview.getByText(assessmentResult.details.outlook)).toBeVisible();
      await expect(overview.getByText(assessmentResult.summary)).toBeVisible();
      await more.click();
      const analysis = page.locator("#report-analysis");
      await expect(analysis.getByText("关联待核对")).toBeVisible();
      await expect(analysis.getByText("肩部略向前")).toBeVisible();
      await expect(analysis.getByText(assessmentResult.details.daily_impact)).toBeVisible();
      await expect(analysis.getByText("腰线待核对")).toHaveCount(0);
      const training = page.locator("#report-training");
      const cards = training.getByRole("list", { name: "训练方向" }).getByRole("listitem");
      await expect(cards).toHaveCount(4);
      await expect(training.getByText(planContent.training_directions[0].guidance)).toHaveCount(0);
      for (const width of [1280, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await training.scrollIntoViewIfNeeded();
        const rects = await cards.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
        if (width >= 1024) {
          expect(rects.every((r) => Math.abs(r.y - rects[0].y) < 1)).toBe(true);
          expect(rects[0].height).toBeLessThan(120);
        } else {
          expect(rects.slice(1).every((r, i) => r.y >= rects[i].bottom)).toBe(true);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (process.env.YOGA_CAPTURE_LAYOUT === "1") {
          await page.evaluate(async () => {
            await document.fonts.ready;
            for (let top = 0; top < document.body.scrollHeight; top += window.innerHeight * 0.7) {
              window.scrollTo({ top, behavior: "instant" });
              await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            }
            window.scrollTo({ top: 0, behavior: "instant" });
          });
          await page.screenshot({ path: test.info().outputPath(`report-summary-${width}.png`), fullPage: true, animations: "disabled" });
        }
      }
      await page.setViewportSize({ width: 1280, height: 1024 });
      await expect(page.getByText("详细训练方案待老师更新。", { exact: true })).toBeVisible();
      await expect(page.locator("#report-retest, #report-mindmap")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "重新生成方案", exact: true })).toHaveCount(0);
      await expect(page.getByRole("spinbutton", { name: "设定训练节数", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "查看大图", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "下载 PNG", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "分享报告给会员", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "发送留言", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "发布回复", exact: true })).toHaveCount(0);

      // Transfer student records from editedRow to transferTeacherName, then physically delete editedRow.
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "老师列表", exact: true }).click();
      await expect(page).toHaveURL(new RegExp("/workspace/teachers$"));
      await editedRow.getByRole("button", { name: "移交档案", exact: true }).click();
      const transferDialog = page.getByRole("dialog");
      await transferDialog.getByRole("combobox", { name: "接收档案的目标老师" }).click();
      await page.getByRole("option", { name: new RegExp(transferTeacherName) }).first().click();
      await transferDialog.getByRole("button", { name: "确认移交", exact: true }).click();
      await expect(editedRow.getByText("0 名", { exact: true })).toBeVisible();
      const sharePath = `/api/students/${student.id}/share`;
      const shareInput = { code: "472609", expires_at: null };
      expect((await teacherApi.post(sharePath, { data: shareInput })).status()).toBe(404);
      await signIn(guestApi, transferTeacherEmail, password);
      await success(await guestApi.post(sharePath, { data: shareInput }));

      await editedRow.getByRole("button", { name: "停用", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认停用", exact: true }).click();
      await expect(editedRow.getByText("已停用", { exact: true })).toBeVisible();
      await editedRow.getByRole("button", { name: "删除", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认删除", exact: true }).click();
      await expect(page.getByRole("row").filter({ hasText: editedTeacherName })).toHaveCount(0);
    } finally {
      await adminContext.close();
    }
  } finally {
    await pool.end();
    await Promise.all([adminApi.dispose(), teacherApi.dispose(), guestApi.dispose()]);
  }
});
