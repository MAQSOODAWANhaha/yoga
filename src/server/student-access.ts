import { and, eq } from "drizzle-orm";
import type { StaffUser } from "@/lib/contracts";
import type { Transaction } from "./db";
import { fail } from "./http";
import { students, user } from "./schema";

export async function lockActiveTeacher(tx: Transaction, actor: Pick<StaffUser, "role" | "id">) {
  if (actor.role !== "teacher") fail(403, "由创建学生档案的老师操作");
  // Transfers and account changes take staff locks before touching students.
  const [teacher] = await tx.select({ banned: user.banned }).from(user)
    .where(and(eq(user.id, actor.id), eq(user.role, "user"))).for("share");
  if (!teacher || teacher.banned) fail(401, "请先登录");
}

export async function lockOwnedStudent(tx: Transaction, actor: Pick<StaffUser, "role" | "id">, studentId: string) {
  await lockActiveTeacher(tx, actor);
  const [student] = await tx.select().from(students)
    .where(and(eq(students.id, studentId), eq(students.owner_id, actor.id))).for("update");
  if (!student) fail(404, "学生档案不存在");
  return student;
}
