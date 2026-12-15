import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Comment, StaffUser } from "@/lib/contracts";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { getStudent, shareSummary } from "./records";
import { loadReportView } from "./report-view";
import { assessments, comments, customerLeads, photos, plans, shareAttempts, shares, shareSessions, students } from "./schema";
import { lockOwnedStudent } from "./student-access";

const derive = promisify(scrypt);
const sessionCookie = "yoga_share";
const shareCookieName = (studentId: string) => `${sessionCookie}_${studentId}`;
const rememberLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const sessionOnlyLifetimeMs = 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
type Grant = typeof shares.$inferSelect;

export function shareCookieExpiry(nowMs: number, rememberMe: boolean, shareExpiresAt?: Date | null) {
  const ttl = rememberMe ? rememberLifetimeMs : sessionOnlyLifetimeMs;
  const expiresAt = new Date(Math.min(nowMs + ttl, shareExpiresAt?.getTime() ?? Infinity));
  return {
    expires_at: expiresAt,
    cookie_expires: rememberMe ? expiresAt : undefined,
  };
}

function usable(share: Grant) {
  return !share.revoked_at && (!share.expires_at || share.expires_at.getTime() > Date.now());
}

async function hashCode(code: string, salt = randomBytes(16).toString("hex")) {
  const pepper = process.env.BETTER_AUTH_SECRET;
  if (!pepper) throw new Error("The application secret is missing");
  const digest = await derive(code + pepper, salt, 32) as Buffer;
  return `${salt}:${digest.toString("hex")}`;
}

export async function setShare(actor: StaffUser, studentId: string, code: string, expiresAt: Date | null) {
  await getStudent(actor, studentId, true);
  const codeHash = await hashCode(code);
  const token = randomBytes(24).toString("base64url");
  return db.transaction(async (tx) => {
    await lockOwnedStudent(tx, actor, studentId);
    if (expiresAt && expiresAt.getTime() <= Date.now()) fail(422, "分享有效期应晚于当前时间");
    const [share] = await tx.insert(shares).values({ student_id: studentId, access_code_hash: codeHash, expires_at: expiresAt, token })
      .onConflictDoUpdate({
        target: shares.student_id,
        set: {
          access_code_hash: codeHash, expires_at: expiresAt, revoked_at: null,
          token: sql`case when ${shares.revoked_at} is not null then ${token} else ${shares.token} end`,
          access_version: sql`${shares.access_version} + 1`,
        },
      }).returning();
    await tx.delete(shareAttempts).where(eq(shareAttempts.share_id, share.id));
    await tx.update(customerLeads).set({
      status: "negotiating",
      updated_at: new Date(),
    }).where(and(
      eq(customerLeads.student_id, studentId),
      inArray(customerLeads.status, ["new", "contacted", "visited_assessed"]),
    ));
    return shareSummary(share);
  });
}

export async function revokeShare(actor: StaffUser, studentId: string) {
  await db.transaction(async (tx) => {
    await lockOwnedStudent(tx, actor, studentId);
    const [revoked] = await tx.update(shares).set({ revoked_at: new Date(), access_version: sql`${shares.access_version} + 1` })
      .where(eq(shares.student_id, studentId)).returning({ id: shares.id });
    if (revoked) await tx.delete(shareSessions).where(eq(shareSessions.share_id, revoked.id));
  });
}

export async function updateShareExpiry(actor: StaffUser, studentId: string, expiresAt: Date | null) {
  return db.transaction(async (tx) => {
    await lockOwnedStudent(tx, actor, studentId);
    if (expiresAt && expiresAt.getTime() <= Date.now()) fail(422, "分享有效期应晚于当前时间");
    const [existing] = await tx.select().from(shares).where(eq(shares.student_id, studentId)).for("update");
    if (!existing || existing.revoked_at) fail(404, "尚未开通有效分享链接");
    const [updated] = await tx.update(shares).set({ expires_at: expiresAt }).where(eq(shares.id, existing.id)).returning();
    if (expiresAt) {
      await tx.update(shareSessions).set({ expires_at: expiresAt }).where(and(
        eq(shareSessions.share_id, existing.id),
        gt(shareSessions.expires_at, expiresAt),
      ));
    }
    return shareSummary(updated);
  });
}

async function getShare(token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) fail(410, "链接已失效，请联系老师");
  const [share] = await db.select().from(shares).where(eq(shares.token, token));
  if (!share || !usable(share)) fail(410, "链接已失效，请联系老师");
  return share;
}

function sessionToken(headers: Headers, studentId: string) {
  const cookies = headers.get("cookie")?.split(";").map((part) => part.trim()) ?? [];
  const value = (name: string) => cookies.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1);
  const token = value(shareCookieName(studentId)) ?? value(sessionCookie);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export async function readShareSession(headers: Headers, studentId: string) {
  const token = sessionToken(headers, studentId);
  if (!token) return null;
  const [row] = await db.select({ session: shareSessions, share: shares }).from(shareSessions)
    .innerJoin(shares, eq(shares.id, shareSessions.share_id))
    .where(and(eq(shareSessions.id, hashToken(token)), eq(shares.student_id, studentId)));
  if (!row || !usable(row.share) || row.session.expires_at.getTime() <= Date.now()
    || row.session.access_version !== row.share.access_version) return null;
  return row.share;
}

export async function requireShare(headers: Headers, token: string) {
  const share = await getShare(token);
  const session = await readShareSession(headers, share.student_id);
  if (session?.id !== share.id || session.access_version !== share.access_version) fail(401, "请输入访问码");
  return share;
}

export async function verifyShare(token: string, code: string, rememberMe = true) {
  const share = await getShare(token);
  const now = new Date();
  const resetsAt = new Date(now.getTime() + 5 * 60 * 1000);
  const [attempt] = await db.insert(shareAttempts).values({ share_id: share.id, attempt_count: 1, resets_at: resetsAt })
    .onConflictDoUpdate({
      target: shareAttempts.share_id,
      set: {
        attempt_count: sql`case when ${shareAttempts.resets_at} <= ${now.toISOString()}::timestamptz then 1 else ${shareAttempts.attempt_count} + 1 end`,
        resets_at: sql`case when ${shareAttempts.resets_at} <= ${now.toISOString()}::timestamptz then ${resetsAt.toISOString()}::timestamptz else ${shareAttempts.resets_at} end`,
      },
    }).returning();
  if (attempt.attempt_count > 8) fail(429, "尝试次数过多，请稍后再试");
  const [salt] = share.access_code_hash.split(":");
  const actual = Buffer.from(await hashCode(code, salt));
  const expected = Buffer.from(share.access_code_hash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail(401, "访问码不正确");
  const browserToken = randomBytes(32).toString("base64url");
  const { expires_at: expiresAt, cookie_expires: cookieExpires } = shareCookieExpiry(now.getTime(), rememberMe, share.expires_at);
  await db.transaction(async (tx) => {
    await tx.delete(shareSessions).where(lt(shareSessions.expires_at, now));
    await tx.insert(shareSessions).values({
      id: hashToken(browserToken), share_id: share.id, access_version: share.access_version, expires_at: expiresAt,
    });
    await tx.delete(shareAttempts).where(eq(shareAttempts.share_id, share.id));
  });
  return {
    name: shareCookieName(share.student_id), value: browserToken, httpOnly: true, sameSite: "lax" as const,
    secure: process.env.APP_URL?.startsWith("https:") ?? false, path: "/api",
    ...(cookieExpires ? { expires: cookieExpires } : {}),
  };
}

export async function sharedDetail(share: Grant) {
  return loadReportView(share.student_id, { type: "share" });
}

export async function reportPreview(actor: StaffUser, studentId: string) {
  const student = await getStudent(actor, studentId);
  return loadReportView(studentId, { type: "preview", name: student.name });
}

export async function addComment(
  studentId: string,
  author: "student" | StaffUser,
  targetType: Comment["target_type"],
  targetId: string,
  body: string,
) {
  return db.transaction(async (tx) => {
    if (author === "student") {
      // A replacement moves all existing feedback before deleting the old plan.
      await tx.select({ id: students.id }).from(students).where(eq(students.id, studentId)).for("share");
      return insertComment(tx, studentId, "student", targetType, targetId, body);
    }
    await lockOwnedStudent(tx, author, studentId);
    return insertComment(tx, studentId, "teacher", targetType, targetId, body);
  });
}

async function insertComment(
  conn: Transaction,
  studentId: string,
  author: Comment["author_role"],
  targetType: Comment["target_type"],
  targetId: string,
  body: string,
) {
  if (targetType === "plan") {
    const [plan] = await conn.select({ status: plans.status }).from(plans).where(and(
      eq(plans.id, targetId), eq(plans.student_id, studentId),
    ));
    if (plan?.status !== "published") fail(404, "已发布计划不存在");
  } else {
    const [record] = await conn.select({ published_at: assessments.published_at, analysis_result: assessments.analysis_result }).from(assessments).where(and(
      eq(assessments.id, targetId), eq(assessments.student_id, studentId),
    ));
    if (!record?.analysis_result || !record.published_at) {
      fail(404, "已发布评估不存在");
    }
  }
  const [comment] = await conn.insert(comments).values({ student_id: studentId, author_role: author, target_type: targetType, target_id: targetId, body }).returning();
  return comment;
}

export async function sharedPhotoAllowed(grant: Grant, record: typeof assessments.$inferSelect, photo: typeof photos.$inferSelect) {
  if (grant.student_id !== record.student_id || !record.analysis_result) return false;
  if (!record.published_at) return false;
  const [active] = await db.select({ id: photos.id }).from(photos)
    .where(and(eq(photos.assessment_id, record.id), eq(photos.view, photo.view)))
    .orderBy(desc(photos.created_at), desc(photos.id)).limit(1);
  return active?.id === photo.id;
}
