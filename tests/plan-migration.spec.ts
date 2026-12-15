import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

test("migrations retain history and allow one new baseline draft and one cycle task per student", async () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Provide the isolated E2E environment");
  const schema = `plan_migration_${randomUUID().replaceAll("-", "")}`;
  const client = new Client({ connectionString });
  const migrate = async (file: string) => {
    const sql = await readFile(new URL(`../drizzle/${file}.sql`, import.meta.url), "utf8");
    // The baseline contains schema-qualified foreign keys. Keep even these in the test schema.
    const isolated = sql.replaceAll('"public".', `"${schema}".`);
    expect(isolated).not.toMatch(/\bpublic"?\s*\./i);
    for (const statement of isolated.split("--> statement-breakpoint")) {
      if (statement.trim()) await client.query(statement);
    }
  };
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    await migrate("0000_initial");

    await client.query(`INSERT INTO staff_user (id, name, email) VALUES ('teacher', '测试老师', 'migration@example.test')`);
    const student = async (name: string) => {
      const id = randomUUID();
      await client.query("INSERT INTO student (id, name, owner_id) VALUES ($1, $2, 'teacher')", [id, name]);
      return id;
    };
    const assess = async (studentId: string, stage: number, source: string | null, complete = true) => {
      const id = randomUUID();
      await client.query(
        `INSERT INTO assessment (id, student_id, kind, stage, input_data, analysis_result, source_plan_id)
         VALUES ($1, $2, $3, $4, '{}', $5, $6)`,
        [id, studentId, source ? "review" : "initial", stage, complete ? { summary: "合成评估" } : null, source],
      );
      return { id, studentId, stage: source ? stage + 1 : stage };
    };
    const plan = async (assessment: Awaited<ReturnType<typeof assess>>, label: string, publishedAt?: string) => {
      const id = randomUUID();
      await client.query(
        `INSERT INTO training_plan (id, student_id, assessment_id, stage, status, content, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, assessment.studentId, assessment.id, assessment.stage, publishedAt ? "published" : "draft", { label }, publishedAt],
      );
      await client.query(
        "INSERT INTO training_progress (plan_id, total_sessions, completed_sessions) VALUES ($1, 36, $2)",
        [id, publishedAt ? 8 : 0],
      );
      return id;
    };
    const task = async (assessmentId: string, status: string, kind = "evaluation") => {
      const id = randomUUID();
      const input = { kind, input: { feedback: "课堂反馈" }, [kind === "schedule" ? "plan" : "source_plan"]: { goals: ["体态"] } };
      await client.query(
        "INSERT INTO assessment_task (id, assessment_id, request_id, status, input_snapshot) VALUES ($1, $2, $3, $4, $5)",
        [id, assessmentId, randomUUID(), status, input],
      );
      await client.query("UPDATE assessment SET latest_task_id = $1 WHERE id = $2", [id, assessmentId]);
    };

    const first = await student("多阶段与同阶段替换");
    const initial = await assess(first, 1, null);
    const old = await plan(initial, "旧阶段", "2026-01-01T00:00:00Z");
    await plan(initial, "旧阶段草案");
    const review = await assess(first, 1, old);
    const replaced = await plan(review, "同阶段被替换", "2026-02-01T00:00:00Z");
    const active = await plan(review, "生效", "2026-02-02T00:00:00Z");
    await plan(review, "同阶段草案");
    const next = await assess(first, 2, active);
    const proposed = await plan(next, "下一阶段草案");
    await task(review.id, "succeeded");
    await task(next.id, "failed");
    await task(initial.id, "queued", "schedule");
    await client.query(
      `INSERT INTO record_comment (student_id, target_type, target_id, author_role, body) VALUES
        ($1, 'plan', $2, 'student', 'A'), ($1, 'plan', $3, 'teacher', 'B'),
        ($1, 'plan', $4, 'student', 'C'), ($1, 'assessment', $5, 'teacher', 'D')`,
      [first, old, replaced, active, initial.id],
    );

    const second = await student("复测录入已变更");
    const base = await assess(second, 1, null);
    const live = await plan(base, "另一会员生效", "2026-03-01T00:00:00Z");
    const replacement = await plan(base, "可用同阶段草案");
    await plan(await assess(second, 1, live, false), "复测失效草案");

    const third = await student("复测分析中");
    const prior = await assess(third, 1, null);
    const previous = await plan(prior, "复测来源", "2026-04-01T00:00:00Z");
    await plan(prior, "与复测冲突的草案");
    const pending = await assess(third, 1, previous, false);
    await task(pending.id, "running");
    await migrate("0001_single_active_plan");
    await migrate("0002_restart_initial");
    await migrate("0003_cycle_task");

    const remaining = await client.query(
      `SELECT p.id, p.status, p.content->>'label' AS label, t.total_sessions, t.completed_sessions
       FROM training_plan p LEFT JOIN training_progress t ON t.plan_id = p.id`,
    );
    expect(remaining.rows).toHaveLength(5);
    expect(remaining.rows).toEqual(expect.arrayContaining([
      { id: active, status: "published", label: "生效", total_sessions: 36, completed_sessions: 8 },
      { id: proposed, status: "draft", label: "下一阶段草案", total_sessions: 36, completed_sessions: 0 },
      { id: live, status: "published", label: "另一会员生效", total_sessions: 36, completed_sessions: 8 },
      { id: replacement, status: "draft", label: "可用同阶段草案", total_sessions: 36, completed_sessions: 0 },
      { id: previous, status: "published", label: "复测来源", total_sessions: 36, completed_sessions: 8 },
    ]));
    const duplicates = await client.query(
      `INSERT INTO training_plan (student_id, assessment_id, stage, status, content)
       SELECT student_id, assessment_id, stage, status, content FROM training_plan
       ON CONFLICT (student_id, status) DO NOTHING`,
    );
    expect(duplicates.rowCount).toBe(0);
    const history = await client.query(
      `SELECT id, source_plan_id, published_at FROM assessment WHERE student_id = $1
       ORDER BY stage, kind`, [first],
    );
    expect(history.rows).toEqual([
      { id: initial.id, source_plan_id: null, published_at: new Date("2026-01-01T00:00:00Z") },
      { id: review.id, source_plan_id: old, published_at: new Date("2026-02-01T00:00:00Z") },
      { id: next.id, source_plan_id: active, published_at: null },
    ]);
    const comments = await client.query("SELECT body, target_type, target_id, author_role FROM record_comment ORDER BY body");
    expect(comments.rows).toEqual([
      { body: "A", target_type: "assessment", target_id: initial.id, author_role: "student" },
      { body: "B", target_type: "assessment", target_id: review.id, author_role: "teacher" },
      { body: "C", target_type: "plan", target_id: active, author_role: "student" },
      { body: "D", target_type: "assessment", target_id: initial.id, author_role: "teacher" },
    ]);
    const tasks = await client.query("SELECT assessment_id, status, input_snapshot FROM assessment_task");
    const retained = { kind: "evaluation", input: { feedback: "课堂反馈" } };
    expect(tasks.rows).toHaveLength(4);
    expect(tasks.rows).toEqual(expect.arrayContaining([
      { assessment_id: initial.id, status: "failed", input_snapshot: { ...retained, kind: "schedule" } },
      { assessment_id: review.id, status: "succeeded", input_snapshot: retained },
      { assessment_id: next.id, status: "failed", input_snapshot: retained },
      { assessment_id: pending.id, status: "running", input_snapshot: { ...retained, source_plan: { goals: ["体态"] } } },
    ]));
    const insertInitial = () => client.query(
      `INSERT INTO assessment (student_id, kind, stage, input_data) VALUES ($1, 'initial', 1, '{}')
       ON CONFLICT DO NOTHING RETURNING id`, [second],
    );
    expect((await insertInitial()).rowCount).toBe(1);
    expect((await insertInitial()).rowCount).toBe(0);

    const insertCycle = (planId: string) => client.query(
      `INSERT INTO cycle_task (student_id, teacher_id, plan_id, revision, total_sessions, weekly_lessons)
       VALUES ($1, 'teacher', $2, 1, 36, 2)
       ON CONFLICT (student_id) DO NOTHING RETURNING status, phase_details, running_phases, failed_phases`,
      [second, planId],
    );
    expect((await insertCycle(replacement)).rows).toEqual([{ status: "queued", phase_details: [], running_phases: [], failed_phases: [] }]);
    expect((await insertCycle(live)).rowCount).toBe(0);
    await client.query("DELETE FROM training_progress WHERE plan_id = $1", [replacement]);
    await client.query("DELETE FROM training_plan WHERE id = $1", [replacement]);
    expect((await client.query("SELECT id FROM cycle_task WHERE student_id = $1", [second])).rows).toEqual([]);
    expect((await insertCycle(live)).rowCount).toBe(1);

    await migrate("0004_customer_leads");
    const existingStage = await client.query<{ customer_stage: string }>("SELECT customer_stage FROM student WHERE id = $1", [first]);
    expect(existingStage.rows).toEqual([{ customer_stage: "member" }]);

    const leadStudentId = randomUUID();
    await client.query("INSERT INTO student (id, name, owner_id, customer_stage) VALUES ($1, '潜客迁移测试', 'teacher', 'lead')", [leadStudentId]);
    const insertedLead = await client.query<{ id: string }>(
      "INSERT INTO customer_lead (student_id, source, status, intent_level) VALUES ($1, 'xiaohongshu', 'visited_assessed', 'high') RETURNING id",
      [leadStudentId],
    );
    expect(insertedLead.rowCount).toBe(1);
    const dupLead = await client.query(
      "INSERT INTO customer_lead (student_id) VALUES ($1) ON CONFLICT (student_id) DO NOTHING",
      [leadStudentId],
    );
    expect(dupLead.rowCount).toBe(0);
    await client.query(
      "INSERT INTO lead_follow_up (lead_id, author_id, channel, content) VALUES ($1, 'teacher', 'wechat', '跟进备注')",
      [insertedLead.rows[0].id],
    );
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      await client.end();
    }
  }
});
