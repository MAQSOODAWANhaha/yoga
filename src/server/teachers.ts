import { and, count, desc, eq, ne, or } from "drizzle-orm";
import { getStaffAuth, staffView } from "./auth";
import { db } from "./db";
import { fail } from "./http";
import { pgErrorCode } from "./pg-error";
import { account as accountTable, session as sessionTable, students, user } from "./schema";

type TeacherRecord = typeof user.$inferSelect;

function serializeTeacher(account: TeacherRecord, studentCount: number) {
  return {
    ...staffView(account),
    loginAlias: account.loginAlias,
    banned: Boolean(account.banned),
    studentCount,
    createdAt: account.createdAt.toISOString(),
  };
}

export async function listTeachers() {
  const [rows, studentCounts] = await Promise.all([
    db.select().from(user).where(eq(user.role, "user")).orderBy(desc(user.createdAt)),
    db.select({ ownerId: students.ownerId, total: count() }).from(students).groupBy(students.ownerId),
  ]);
  const countMap = new Map(studentCounts.map((row) => [row.ownerId, Number(row.total)]));
  return rows.map((account) => serializeTeacher(account, countMap.get(account.id) ?? 0));
}

export async function createTeacher(
  headers: Headers,
  input: { name: string; email: string; password: string; loginAlias?: string | null },
) {
  const email = input.email.toLowerCase();
  const loginAlias = input.loginAlias ?? null;
  const existing = await db.select({ email: user.email }).from(user)
    .where(or(eq(user.email, email), loginAlias ? eq(user.loginAlias, loginAlias) : undefined));
  if (existing.some((account) => account.email === email)) fail(409, "该邮箱已有账户");
  if (existing.length) fail(409, "该手机号或员工编号已有账户");

  try {
    const created = await getStaffAuth().api.createUser({
      headers,
      body: { name: input.name, email, password: input.password, role: "user", data: loginAlias ? { loginAlias } : undefined },
    });
    return {
      ...staffView({ ...created.user, role: "user" }),
      loginAlias,
      banned: false,
      studentCount: 0,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    if (pgErrorCode(error) === "23505") fail(409, "该邮箱、手机号或员工编号已有账户");
    throw error;
  }
}

export async function updateTeacher(
  headers: Headers,
  id: string,
  input: { name?: string; email?: string; loginAlias?: string | null; password?: string; banned?: boolean },
) {
  const [target] = await db.select().from(user).where(and(eq(user.id, id), eq(user.role, "user")));
  if (!target) fail(404, "老师账户不存在");

  const nextEmail = input.email ? input.email.toLowerCase() : target.email;
  const nextAlias = input.loginAlias === undefined ? target.loginAlias : input.loginAlias;
  const conflictChecks = [
    input.email ? eq(user.email, nextEmail) : undefined,
    nextAlias ? eq(user.loginAlias, nextAlias) : undefined,
  ].filter((cond): cond is NonNullable<typeof cond> => Boolean(cond));

  if (conflictChecks.length) {
    const conflicts = await db.select({ id: user.id, email: user.email, loginAlias: user.loginAlias })
      .from(user)
      .where(and(ne(user.id, id), or(...conflictChecks)));
    if (conflicts.some((c) => c.email === nextEmail)) fail(409, "该邮箱已有账户");
    if (nextAlias && conflicts.some((c) => c.loginAlias === nextAlias)) fail(409, "该手机号或员工编号已有账户");
  }

  let updated: TeacherRecord;
  try {
    const nextBanned = input.banned !== undefined ? input.banned : Boolean(target.banned);
    const [row] = await db.update(user).set({
      name: input.name ?? target.name,
      email: nextEmail,
      loginAlias: nextAlias,
      banned: nextBanned,
      updatedAt: new Date(),
    }).where(eq(user.id, id)).returning();
    if (!row) fail(404, "老师账户不存在");
    updated = row;
  } catch (error) {
    if (pgErrorCode(error) === "23505") fail(409, "该邮箱、手机号或员工编号已有账户");
    throw error;
  }

  if (input.password) {
    await getStaffAuth().api.setUserPassword({
      headers,
      body: { userId: id, newPassword: input.password },
    });
  }
  if (input.banned === true || Boolean(input.password)) {
    await db.delete(sessionTable).where(eq(sessionTable.userId, id));
  }

  const [{ total }] = await db.select({ total: count() }).from(students).where(eq(students.ownerId, id));
  return serializeTeacher(updated, Number(total));
}

export async function deleteTeacher(id: string) {
  const [target] = await db.select({ id: user.id }).from(user).where(and(eq(user.id, id), eq(user.role, "user")));
  if (!target) fail(404, "老师账户不存在");

  try {
    await db.transaction(async (tx) => {
      const [{ total }] = await tx.select({ total: count() }).from(students).where(eq(students.ownerId, id));
      if (Number(total) > 0) {
        fail(409, "该老师名下仍有学生档案，为保护历史评估数据请改用「停用账号」");
      }
      await tx.delete(sessionTable).where(eq(sessionTable.userId, id));
      await tx.delete(accountTable).where(eq(accountTable.userId, id));
      await tx.delete(user).where(and(eq(user.id, id), eq(user.role, "user")));
    });
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      fail(409, "该老师名下仍有学生档案，为保护历史评估数据请改用「停用账号」");
    }
    throw error;
  }
}
