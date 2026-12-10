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
  expect(response.ok(), "Staff sign-in").toBeTruthy();
}

test("admin 3-item navigation, teacher CRUD and read-only evaluation & feedback flow work end-to-end", async ({ playwright, browser, baseURL }) => {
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
  const activeTeacherName = `在职教练 ${stamp}`;
  const editedTeacherName = `高级教练 ${stamp}`;
  const studentName = `管理员核查学员 ${stamp}`;
  const feedbackText = `学生课堂反馈 ${stamp}`;

  const adminApi = await playwright.request.newContext({ baseURL });
  const teacherApi = await playwright.request.newContext({ baseURL });
  const guestApi = await playwright.request.newContext({ baseURL });
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    await signIn(adminApi, adminEmail, adminPassword);
    await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: emptyTeacherEmail, name: `待删教练 ${stamp}`, password } }),
    );
    const { user: activeTeacher } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: activeTeacherEmail, name: activeTeacherName, password } }),
    );

    await signIn(teacherApi, activeTeacherEmail, password);
    const { student } = await success<{ student: { id: string } }>(
      await teacherApi.post("/api/students", { data: { name: studentName } }),
    );
    const { assessment } = await success<{ assessment: { id: string } }>(
      await teacherApi.post(`/api/students/${student.id}/assessments`, { data: { kind: "initial" } }),
    );

    const assessmentData = {
      ...blankAssessment,
      age: 30,
      gender: "female" as const,
      heightCm: 165,
      weightKg: 58,
      goals: ["体态调整", "骨盆中立位稳定"],
      consent: true,
    };
    const assessmentResult = {
      summary: "整体核心稳定良好，重点改善胸椎伸展与骨盆控制。",
      observations: [
        {
          title: "胸椎前倾",
          text: "侧面站姿显示上背部轻微圆肩。",
          view: "side" as const,
          evidence: "侧面照片可见肩峰略微前移。",
          comparable: true,
          impact: "久坐后肩颈易发紧。",
          source: "photo" as const,
        },
      ],
      reviewNotes: [],
      highlights: ["下肢支撑对称稳定"],
      details: {
        status: "站姿轮廓整体均衡，上背有轻度代偿。",
        priority: "先建立胸椎伸展与肩胛下沉控制。",
        dailyImpact: "长时间伏案后肩颈容易酸紧。",
        outlook: "保持每周规律练习可逐步舒缓肩颈负荷。",
        chain: [{ text: "胸椎活动度受限带动肩带前引。", evidence: "侧面照片显示肩线略微前倾。" }],
        causes: [{ text: "久坐伏案导致胸小肌偏紧。", evidence: "结合日常习惯和站姿观察。" }],
        risks: [{ text: "持续代偿可能加重肩颈紧张。", evidence: "动作控制尚在建立中。" }],
      },
    };
    const publication = {
      summary: assessmentResult.summary,
      metrics: true,
      photoViews: [],
      observations: [0],
      highlights: true,
      details: true,
    };
    const planContent = {
      goals: ["体态调整", "骨盆中立位稳定"],
      rationale: "优先松解肩胸前侧紧张肌群，再循序建立背部与核心支撑。",
      trainingDirections: [
        { title: "胸椎灵活伸展", target: "改善上背微驼", guidance: "采用猫牛式与温和后弯唤醒胸椎伸展。" },
        { title: "核心稳定建立", target: "稳定骨盆中立位", guidance: "呼吸配合腹横肌温和激活。" },
      ],
      expectedAt: null,
      cycle: {
        recommendedMin: 24,
        recommendedMax: 36,
        weeklyLessons: 2,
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
        trainingDay: "课前 1 小时补充少量温和碳水。",
      },
      recovery: {
        basis: "保持规律睡眠节律",
        steps: [{ label: "睡前", action: "睡前放慢呼吸 5 分钟，减少刷屏。" }],
        review: "阶段末核对肩颈轻松程度。",
      },
    };

    await pool.query(
      `UPDATE assessment SET data = $1::jsonb, result = $2::jsonb, publication = $3::jsonb WHERE id = $4`,
      [JSON.stringify(assessmentData), JSON.stringify(assessmentResult), JSON.stringify(publication), assessment.id],
    );
    await pool.query(
      `INSERT INTO training_plan (student_id, assessment_id, stage, status, revision, content, published_at)
       VALUES ($1, $2, 1, 'published', 1, $3::jsonb, CURRENT_DATE)`,
      [student.id, assessment.id, JSON.stringify(planContent)],
    );

    await success(await teacherApi.post(`/api/students/${student.id}/comments`, {
      data: { targetType: "assessment", targetId: assessment.id, body: feedbackText },
    }));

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

      await expect(page).toHaveURL(new URL("/workspace/teachers", baseURL).href);
      await expect(page.getByRole("heading", { name: "老师列表", exact: true })).toBeVisible();

      const desktopNav = page.getByRole("navigation", { name: "主导航" });
      await expect(desktopNav.getByRole("link")).toHaveCount(3);
      await expect(desktopNav.getByRole("link", { name: "老师列表", exact: true })).toHaveAttribute("href", "/workspace/teachers");
      await expect(desktopNav.getByRole("link", { name: "学生档案", exact: true })).toHaveAttribute("href", "/workspace/students");
      await expect(desktopNav.getByRole("link", { name: "服务配置", exact: true })).toHaveAttribute("href", "/workspace/settings");

      // Mobile viewport also renders exact 3-item bottom navigation.
      await page.setViewportSize({ width: 390, height: 844 });
      const mobileNav = page.getByRole("navigation", { name: "手机端底部导航" });
      await expect(mobileNav.getByRole("link")).toHaveCount(3);
      for (const label of ["老师列表", "学生档案", "服务配置"]) {
        await expect(mobileNav.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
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
        data: { identifier: activeTeacherEmail, password, rememberMe: false },
      })).status()).toBe(403);

      await editedRow.getByRole("button", { name: "启用", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认启用", exact: true }).click();
      await expect(editedRow.getByText("正常", { exact: true })).toBeVisible();

      // UI delete warning when studentCount > 0; physical delete works when studentCount === 0.
      await editedRow.getByRole("button", { name: "删除", exact: true }).click();
      await expect(page.getByRole("dialog").getByText(/请改用「停用账号」/)).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();

      const emptyRow = page.getByRole("row").filter({ hasText: emptyTeacherEmail });
      await emptyRow.getByRole("button", { name: "删除", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "确认删除", exact: true }).click();
      await expect(page.getByRole("row").filter({ hasText: emptyTeacherEmail })).toHaveCount(0);

      // Click student count link on editedRow -> lands on /workspace/students filtered to that teacher.
      await editedRow.getByRole("link", { name: "1 名", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/students\\?teacher=${activeTeacher.id}$`));
      const studentRow = page.getByRole("table").getByRole("row").filter({ hasText: studentName });
      await expect(studentRow).toBeVisible();
      await expect(studentRow.getByRole("link", { name: "评估与反馈", exact: true })).toBeVisible();
      await expect(studentRow.getByRole("link", { name: "1 条反馈", exact: true })).toBeVisible();

      // Open student report & inspect evaluation, unified MindMap modal, and read-only feedback section.
      await studentRow.getByRole("link", { name: "1 条反馈", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/students/${student.id}/preview(?:\\?assessment=[^#]+)?#report-comments$`));
      await expect(page.getByText("管理员只读预览", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "上课反馈（1）", exact: true })).toBeVisible();
      await expect(page.getByText(feedbackText, { exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "评估留言", exact: true }).getByText("管理员只读查看", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "胸椎前倾" })).toBeVisible();
      await expect(page.getByRole("button", { name: "分享报告给会员", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "发送留言", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "发布回复", exact: true })).toHaveCount(0);

      await page.getByRole("button", { name: "查看大图", exact: true }).click();
      const mapDialog = page.getByRole("dialog", { name: "放大的行动思维导图", exact: true });
      await expect(mapDialog).toBeVisible();
      for (const title of ["体态改善总目标", "1. 体态矫正主线", "2. 饮食与配合", "3. 睡眠与习惯", "4. 复测与闭环"]) {
        await expect(mapDialog.getByText(title, { exact: true })).toBeVisible();
      }
      await page.getByRole("button", { name: "关闭大图", exact: true }).click();
    } finally {
      await adminContext.close();
    }
  } finally {
    await pool.end();
    await Promise.all([adminApi.dispose(), teacherApi.dispose(), guestApi.dispose()]);
  }
});
