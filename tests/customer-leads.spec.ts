import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { Pool } from "pg";

async function success<T = unknown>(response: APIResponse): Promise<T> {
  expect(response.status(), `${response.url()} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), `Staff sign-in returned ${response.status()}`).toBeTruthy();
}

test("customer lead tracking, dual-entry assessment conversion, reminders, and overview analytics (AC-37, AC-38)", async ({
  playwright,
  browser,
  baseURL,
}) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;
  if (!adminEmail || !adminPassword || !databaseUrl || !baseURL) {
    throw new Error("Provide the isolated E2E environment");
  }

  const stamp = randomUUID().slice(0, 8);
  const password = `Pw-${randomUUID()}`;
  const teacherAEmail = `lead-a-${stamp}@example.test`;
  const teacherBEmail = `lead-b-${stamp}@example.test`;
  const teacherAName = `跟进教练A ${stamp}`;
  const teacherBName = `跟进教练B ${stamp}`;

  const adminApi = await playwright.request.newContext({ baseURL });
  const teacherAApi = await playwright.request.newContext({ baseURL });
  const teacherBApi = await playwright.request.newContext({ baseURL });
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    await signIn(adminApi, adminEmail, adminPassword);
    const { user: teacherA } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: teacherAEmail, name: teacherAName, password } }),
    );
    const { user: teacherB } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: teacherBEmail, name: teacherBName, password } }),
    );

    await signIn(teacherAApi, teacherAEmail, password);
    await signIn(teacherBApi, teacherBEmail, password);

    // 1. Validation & duplicate detection on POST /api/leads
    const missingContact = await teacherAApi.post("/api/leads", { data: { name: `无联系方式 ${stamp}` } });
    expect(missingContact.status()).toBe(422);

    const uniquePhone = `139${String(Date.now()).slice(-8)}`;
    const { lead: firstLead } = await success<{ lead: { id: string; student_id: string } }>(
      await teacherAApi.post("/api/leads", {
        data: {
          name: `高意向潜客 ${stamp}`,
          phone: uniquePhone,
          wechat_id: `wx_${stamp}`,
          source: "meituan_dianping",
          intent_level: "high",
          interest_goals: ["体态调整"],
        },
      }),
    );

    const duplicatePhone = await teacherAApi.post("/api/leads", {
      data: { name: `重复潜客 ${stamp}`, phone: uniquePhone, intent_level: "medium" },
    });
    expect(duplicatePhone.status()).toBe(409);

    // 2. Make firstLead overdue (>48h without next_follow_up_at) and verify reminder summary + directory isolation
    await pool.query(
      "UPDATE customer_lead SET created_at = NOW() - INTERVAL '72 hours', updated_at = NOW() - INTERVAL '72 hours' WHERE id = $1",
      [firstLead.id],
    );

    const { students: memberListBefore } = await success<{ students: { id: string }[] }>(
      await teacherAApi.get("/api/students"),
    );
    expect(memberListBefore.some((s) => s.id === firstLead.student_id)).toBe(false);

    const reminder = await success<{ due_count: number; high_overdue_count: number }>(
      await teacherAApi.get("/api/leads/reminder-summary"),
    );
    expect(reminder.due_count).toBeGreaterThanOrEqual(1);
    expect(reminder.high_overdue_count).toBeGreaterThanOrEqual(1);

    // 3. Follow-up advances status new -> contacted and clears overdue when scheduled in future
    const futureIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    await success(await teacherAApi.post(`/api/leads/${firstLead.id}/follow-ups`, {
      data: { channel: "wechat", content: "客户询问36节私教方案，约周六到店体验", next_follow_up_at: futureIso },
    }));

    const { leads: afterFollowUp } = await success<{ leads: { id: string; status: string; reminder_state: string }[] }>(
      await teacherAApi.get("/api/leads"),
    );
    const updatedLead = afterFollowUp.find((item) => item.id === firstLead.id);
    expect(updatedLead?.status).toBe("contacted");
    expect(updatedLead?.reminder_state).toBe("scheduled");

    // 4. Mark lost requires lost_reason, reactivate works
    const lostWithoutReason = await teacherAApi.patch(`/api/leads/${firstLead.id}`, { data: { status: "lost" } });
    expect(lostWithoutReason.status()).toBe(422);

    await success(await teacherAApi.patch(`/api/leads/${firstLead.id}`, {
      data: { status: "lost", lost_reason: "price", lost_note: "暂时预算不足" },
    }));
    await success(await teacherAApi.patch(`/api/leads/${firstLead.id}`, { data: { status: "contacted" } }));

    // 5. Admin cannot write teacher follow-ups, sees masked phone (phone: null), can create/assign and reassign active leads (not converted)
    const adminWriteFollowUp = await adminApi.post(`/api/leads/${firstLead.id}/follow-ups`, {
      data: { channel: "phone", content: "管理员代写" },
    });
    expect(adminWriteFollowUp.status()).toBe(403);

    const adminDetail = await success<{ lead: { phone: string | null; phone_display: string | null } }>(
      await adminApi.get(`/api/leads/${firstLead.id}`),
    );
    expect(adminDetail.lead.phone).toBeNull();
    expect(adminDetail.lead.phone_display).toContain("****");

    // Create a lead-only teacher and confirm DELETE /api/teachers/{id} is blocked with 409
    const leadOnlyEmail = `lead-only-${stamp}@example.test`;
    const { user: leadOnlyTeacher } = await success<{ user: { id: string } }>(
      await adminApi.post("/api/teachers", { data: { email: leadOnlyEmail, name: `潜客专员 ${stamp}`, password } }),
    );
    await success(await adminApi.post("/api/leads", {
      data: { name: `独占潜客 ${stamp}`, wechat_id: `only_${stamp}`, owner_id: leadOnlyTeacher.id },
    }));
    const deleteLeadTeacher = await adminApi.delete(`/api/teachers/${leadOnlyTeacher.id}`);
    expect(deleteLeadTeacher.status()).toBe(409);

    const { lead: assignedLead } = await success<{ lead: { id: string; student_id: string } }>(
      await adminApi.post("/api/leads", {
        data: {
          name: `指派潜客 ${stamp}`,
          wechat_id: `assign_${stamp}`,
          source: "xiaohongshu",
          intent_level: "high",
          owner_id: teacherA.id,
        },
      }),
    );

    const reassigned = await success<{ follow_ups: { channel: string }[] }>(
      await adminApi.post(`/api/leads/${assignedLead.id}/reassign`, { data: { target_teacher_id: teacherB.id } }),
    );
    expect(reassigned.follow_ups[0]?.channel).toBe("reassigned");

    const { leads: teacherBLeads } = await success<{ leads: { id: string }[] }>(await teacherBApi.get("/api/leads"));
    expect(teacherBLeads.some((item) => item.id === assignedLead.id)).toBe(true);

    // 6. Browser check: /workspace/assessment/new defaults to 潜在客户, allows PATCH without contact, and converts cleanly
    const teacherContext = await browser.newContext({ baseURL });
    const page = await teacherContext.newPage();
    try {
      await page.goto("/login");
      await page.getByLabel("手机号 / 教练工号", { exact: true }).fill(teacherAEmail);
      await page.getByLabel("登录密码", { exact: true }).fill(password);
      await page.getByRole("button", { name: "登录工作台", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace$/);

      const desktopNav = page.getByRole("navigation", { name: "主导航" });
      await expect(desktopNav.getByRole("link", { name: /客户跟踪/ })).toBeVisible();

      await desktopNav.getByRole("link", { name: "体态评估", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/assessment\/new$/);

      const leadToggle = page.getByRole("group", { name: "客户身份", exact: true }).getByRole("button", { name: /潜在客户/ });
      await expect(leadToggle).toHaveAttribute("aria-pressed", "true");

      const walkInLeadName = `到店先评潜客 ${stamp}`;
      await page.getByLabel("会员姓名", { exact: true }).fill(walkInLeadName);
      await page.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/students\/[\da-f-]+\/intake\/[\da-f-]+$/);

      // Should appear in 客户跟踪 and NOT in 学生档案
      await page.goto("/workspace");
      await expect(page.getByText(walkInLeadName)).toHaveCount(0);

      await page.goto("/workspace/leads");
      await expect(page.getByRole("row").filter({ hasText: walkInLeadName })).toBeVisible();

      // Verify walk-in lead without phone/wechat can switch intent_level and update source via PATCH
      const { leads: walkInLeads } = await success<{ leads: { id: string; name: string }[] }>(await teacherAApi.get("/api/leads"));
      const walkInLead = walkInLeads.find((item) => item.name === walkInLeadName)!;
      await success(await teacherAApi.patch(`/api/leads/${walkInLead.id}`, {
        data: { intent_level: "high", source: "walk_in" },
      }));

      // Convert firstLead to formal member via UI button & confirm dialog
      const firstRow = page.getByRole("row").filter({ hasText: `高意向潜客 ${stamp}` });
      await firstRow.getByRole("button", { name: "成交", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "确认转为正式会员", exact: true }).click();

      // Converted lead now appears in 学生档案, timeline has single converted event, and reassign is rejected (409)
      await page.goto("/workspace");
      await expect(page.getByRole("row").filter({ hasText: `高意向潜客 ${stamp}` })).toBeVisible();
    } finally {
      await teacherContext.close();
    }

    const convertedDetail = await success<{ events: { kind: string }[] }>(await teacherAApi.get(`/api/leads/${firstLead.id}`));
    expect(convertedDetail.events.filter((e) => e.kind === "converted")).toHaveLength(1);
    const reassignConverted = await adminApi.post(`/api/leads/${firstLead.id}/reassign`, {
      data: { target_teacher_id: teacherB.id },
    });
    expect(reassignConverted.status()).toBe(409);

    // Formal member with 0 completed sessions can convert to lead and back, while session-completed member is blocked (409)
    const { student: freshMember } = await success<{ student: { id: string } }>(
      await teacherAApi.post("/api/students", { data: { name: `未消课转潜客 ${stamp}`, phone: `137${String(Date.now()).slice(-8)}` } }),
    );
    await success(await teacherAApi.post(`/api/students/${freshMember.id}/to-lead`, {
      data: { source: "walk_in", intent_level: "high", note: "离店考虑下周报课" },
    }));
    const { students: afterToLead } = await success<{ students: { id: string }[] }>(await teacherAApi.get("/api/students"));
    expect(afterToLead.some((s) => s.id === freshMember.id)).toBe(false);

    // Lead cannot update formal session progress (409)
    const { assessment: freshAssess } = await success<{ assessment: { id: string } }>(
      await teacherAApi.post(`/api/students/${freshMember.id}/assessments`, { data: { kind: "initial" } }),
    );
    const { rows: [fakePlan] } = await pool.query<{ id: string }>(
      `INSERT INTO training_plan (student_id, assessment_id, stage, status, content, published_at)
       VALUES ($1, $2, 1, 'published', '{}'::jsonb, NOW()) RETURNING id`,
      [freshMember.id, freshAssess.id],
    );
    await pool.query(
      "INSERT INTO training_progress (plan_id, total_sessions, completed_sessions) VALUES ($1, 24, 0)",
      [fakePlan.id],
    );
    const leadProgress = await teacherAApi.patch(`/api/students/${freshMember.id}/progress`, {
      data: { plan_id: fakePlan.id, completed_sessions: 1 },
    });
    expect(leadProgress.status()).toBe(409);

    // Convert freshMember back to member, record 1 session, then to-lead must reject with 409
    const { leads: freshLeads } = await success<{ leads: { id: string; student_id: string }[] }>(await teacherAApi.get("/api/leads"));
    const freshLead = freshLeads.find((l) => l.student_id === freshMember.id)!;
    await success(await teacherAApi.post(`/api/leads/${freshLead.id}/convert`, { data: {} }));
    await success(await teacherAApi.patch(`/api/students/${freshMember.id}/progress`, {
      data: { plan_id: fakePlan.id, completed_sessions: 1 },
    }));
    const blockedToLead = await teacherAApi.post(`/api/students/${freshMember.id}/to-lead`, { data: {} });
    expect(blockedToLead.status()).toBe(409);

    // 7. Admin overview API + UI checks (AC-38)
    const overview = await success<{
      kpis: { total_students: number };
      lead_funnel: { total_leads: number; converted_count: number };
      lead_sources: { source: string; total: number }[];
      teachers: { id: string; active_lead_count: number }[];
      recent_assessments: { student_name: string; customer_stage: string }[];
    }>(await adminApi.get("/api/admin/overview?range=month"));
    expect(overview.lead_funnel.total_leads).toBeGreaterThanOrEqual(3);
    expect(overview.lead_funnel.converted_count).toBeGreaterThanOrEqual(1);
    expect(overview.lead_sources.length).toBeGreaterThanOrEqual(1);
    expect(overview.teachers.find((t) => t.id === teacherB.id)?.active_lead_count).toBeGreaterThanOrEqual(1);
    expect(overview.recent_assessments.some((a) => a.student_name === `到店先评潜客 ${stamp}` && a.customer_stage === "lead")).toBe(true);

    const adminContext = await browser.newContext({ baseURL });
    const adminPage = await adminContext.newPage();
    try {
      await adminPage.goto("/login");
      await adminPage.getByLabel("手机号 / 教练工号", { exact: true }).fill(adminEmail);
      await adminPage.getByLabel("登录密码", { exact: true }).fill(adminPassword);
      await adminPage.getByRole("button", { name: "登录工作台", exact: true }).click();
      await expect(adminPage).toHaveURL(/\/workspace\/overview$/);

      await expect(adminPage.getByRole("heading", { name: "线索转化与来源", exact: true })).toBeVisible();
      await expect(adminPage.getByRole("heading", { name: "线索来源渠道排行", exact: true })).toBeVisible();
      await expect(adminPage.getByRole("columnheader", { name: "跟进潜客", exact: true })).toBeVisible();
      await expect(adminPage.getByRole("columnheader", { name: "逾期未跟进", exact: true })).toBeVisible();
    } finally {
      await adminContext.close();
    }
  } finally {
    await adminApi.dispose();
    await teacherAApi.dispose();
    await teacherBApi.dispose();
    await pool.end();
  }
});
