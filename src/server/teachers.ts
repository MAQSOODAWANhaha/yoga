import { and, count, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { StaffUser } from "@/lib/contracts";
import { getStaffAuth, staffView } from "./auth";
import { db } from "./db";
import { fail } from "./http";
import { pgErrorCode } from "./pg-error";
import { account as accountTable, customerLeads, cycleTasks, leadFollowUps, session as sessionTable, students, user } from "./schema";

type TeacherRecord = typeof user.$inferSelect;

function serializeTeacher(account: TeacherRecord, studentCount: number) {
  return {
    ...staffView(account),
    login_alias: account.login_alias,
    banned: Boolean(account.banned),
    student_count: studentCount,
    created_at: account.createdAt.toISOString(),
  };
}

export async function listTeachers() {
  const [rows, studentCounts] = await Promise.all([
    db.select().from(user).where(eq(user.role, "user")).orderBy(desc(user.createdAt)),
    db.select({ owner_id: students.owner_id, total: count() }).from(students).groupBy(students.owner_id),
  ]);
  const countMap = new Map(studentCounts.map((row) => [row.owner_id, Number(row.total)]));
  return rows.map((account) => serializeTeacher(account, countMap.get(account.id) ?? 0));
}

export async function createTeacher(
  headers: Headers,
  input: { name: string; email: string; password: string; login_alias?: string | null },
) {
  const email = input.email.toLowerCase();
  const loginAlias = input.login_alias ?? null;
  const existing = await db.select({ email: user.email }).from(user)
    .where(or(eq(user.email, email), loginAlias ? eq(user.login_alias, loginAlias) : undefined));
  if (existing.some((account) => account.email === email)) fail(409, "该邮箱已有账户");
  if (existing.length) fail(409, "该手机号或员工编号已有账户");

  try {
    const created = await getStaffAuth().api.createUser({
      headers,
      body: { name: input.name, email, password: input.password, role: "user", data: loginAlias ? { login_alias: loginAlias } : undefined },
    });
    return {
      ...staffView({ ...created.user, role: "user" }),
      login_alias: loginAlias,
      banned: false,
      student_count: 0,
      created_at: new Date().toISOString(),
    };
  } catch (error) {
    if (pgErrorCode(error) === "23505") fail(409, "该邮箱、手机号或员工编号已有账户");
    throw error;
  }
}

export async function updateTeacher(
  headers: Headers,
  id: string,
  input: { name?: string; email?: string; login_alias?: string | null; password?: string; banned?: boolean },
) {
  let updated: TeacherRecord;
  try {
    updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(user).set({
        name: input.name,
        email: input.email?.toLowerCase(),
        login_alias: input.login_alias,
        banned: input.banned,
        updatedAt: new Date(),
      }).where(and(eq(user.id, id), eq(user.role, "user"))).returning();
      if (!row) fail(404, "老师账户不存在");
      if (input.password) {
        await getStaffAuth(tx).api.setUserPassword({ headers, body: { userId: id, newPassword: input.password } });
      }
      if (input.banned === true) await tx.delete(cycleTasks).where(eq(cycleTasks.teacher_id, id));
      if (input.banned === true || input.password) await tx.delete(sessionTable).where(eq(sessionTable.userId, id));
      return row;
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") fail(409, "该邮箱、手机号或员工编号已有账户");
    throw error;
  }

  const [{ total }] = await db.select({ total: count() }).from(students).where(eq(students.owner_id, id));
  return serializeTeacher(updated, Number(total));
}

export async function deleteTeacher(id: string) {
  try {
    await db.transaction(async (tx) => {
      const [target] = await tx.select({ id: user.id }).from(user).where(and(eq(user.id, id), eq(user.role, "user"))).for("update");
      if (!target) fail(404, "老师账户不存在");
      const [{ total }] = await tx.select({ total: count() }).from(students).where(eq(students.owner_id, id));
      if (Number(total) > 0) {
        fail(409, "该老师名下仍有正式会员或潜客线索档案，为保护历史评估数据请改用「停用账号」或先移交档案");
      }
      await tx.delete(sessionTable).where(eq(sessionTable.userId, id));
      await tx.delete(accountTable).where(eq(accountTable.userId, id));
      await tx.delete(user).where(and(eq(user.id, id), eq(user.role, "user")));
    });
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      fail(409, "该老师名下仍有正式会员或潜客线索档案，为保护历史评估数据请改用「停用账号」或先移交档案");
    }
    throw error;
  }
}

export async function transferTeacherStudents(fromId: string, toId: string, actor?: Pick<StaffUser, "id" | "role">) {
  if (fromId === toId) fail(422, "请选择不同的目标老师");
  return db.transaction(async (tx) => {
    const locked = await tx.select({ id: user.id, name: user.name, banned: user.banned }).from(user)
      .where(and(inArray(user.id, [fromId, toId]), eq(user.role, "user"))).orderBy(user.id).for("update");
    const source = locked.find(({ id }) => id === fromId);
    if (!source) fail(404, "原老师账户不存在");
    const target = locked.find(({ id }) => id === toId);
    if (!target) fail(404, "目标老师账户不存在");
    if (target.banned) fail(409, "不能移交给已停用的老师账号");
    const moved = await tx.update(students).set({ owner_id: toId }).where(eq(students.owner_id, fromId)).returning({ id: students.id });
    await tx.delete(cycleTasks).where(eq(cycleTasks.teacher_id, fromId));
    if (moved.length) {
      const movedIds = moved.map(({ id }) => id);
      const activeLeads = await tx.select({
        id: customerLeads.id,
        status: customerLeads.status,
        intent_level: customerLeads.intent_level,
      }).from(customerLeads)
        .where(and(inArray(customerLeads.student_id, movedIds), ne(customerLeads.status, "converted"), ne(customerLeads.status, "lost")));
      if (activeLeads.length) {
        const now = new Date();
        await tx.update(customerLeads).set({ updated_at: now }).where(inArray(customerLeads.id, activeLeads.map((row) => row.id)));
        const authorId = actor?.id ?? toId;
        await tx.insert(leadFollowUps).values(activeLeads.map((lead) => ({
          lead_id: lead.id,
          author_id: authorId,
          channel: "reassigned" as const,
          content: `管理员将线索由「${source.name}」整批移交至「${target.name}」`,
          status_after: lead.status,
          intent_after: lead.intent_level,
          created_at: now,
        })));
      }
    }
    return { transferred_count: moved.length };
  });
}
