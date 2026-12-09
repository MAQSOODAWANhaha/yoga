import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Comment, StaffUser } from "@/lib/contracts";
import { db } from "./db";
import { fail } from "./http";
import { getStudent, shareSummary } from "./records";
import { loadReportView } from "./report-view";
import { assessments, comments, photos, plans, shareAttempts, shares, shareSessions } from "./schema";

const derive = promisify(scrypt);
const sessionCookie = "yoga_share";
const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
type Grant = typeof shares.$inferSelect;

function usable(share: Grant) {
  return !share.revokedAt && (!share.expiresAt || share.expiresAt.getTime() > Date.now());
}

async function hashCode(code: string, salt = randomBytes(16).toString("hex")) {
  const pepper = process.env.BETTER_AUTH_SECRET;
  if (!pepper) throw new Error("The application secret is missing");
  const digest = await derive(code + pepper, salt, 32) as Buffer;
  return `${salt}:${digest.toString("hex")}`;
}

export async function setShare(actor: StaffUser, studentId: string, code: string, expiresAt: Date | null) {
  await getStudent(actor, studentId, true);
  if (expiresAt && expiresAt.getTime() <= Date.now()) fail(422, "分享有效期应晚于当前时间");
  const codeHash = await hashCode(code);
  const token = randomBytes(24).toString("base64url");
  const [share] = await db.insert(shares).values({ studentId, codeHash, expiresAt, token })
    .onConflictDoUpdate({
      target: shares.studentId,
      set: {
        codeHash, expiresAt, revokedAt: null,
        token: sql`case when ${shares.revokedAt} is not null then ${token} else ${shares.token} end`,
        accessVersion: sql`${shares.accessVersion} + 1`,
      },
    }).returning();
  await db.delete(shareAttempts).where(eq(shareAttempts.key, share.id));
  return shareSummary(share);
}

export async function revokeShare(actor: StaffUser, studentId: string) {
  await getStudent(actor, studentId, true);
  await db.update(shares).set({ revokedAt: new Date(), accessVersion: sql`${shares.accessVersion} + 1` })
    .where(eq(shares.studentId, studentId));
}

async function getShare(token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) fail(410, "链接已失效，请联系老师");
  const [share] = await db.select().from(shares).where(eq(shares.token, token));
  if (!share || !usable(share)) fail(410, "链接已失效，请联系老师");
  return share;
}

function sessionToken(headers: Headers) {
  const cookie = headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((entry) => entry.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
  return cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie) ? cookie : null;
}

export async function readShareSession(headers: Headers) {
  const token = sessionToken(headers);
  if (!token) return null;
  const [row] = await db.select({ session: shareSessions, share: shares }).from(shareSessions)
    .innerJoin(shares, eq(shares.id, shareSessions.shareId)).where(eq(shareSessions.id, hashToken(token)));
  if (!row || !usable(row.share) || row.session.expiresAt.getTime() <= Date.now()
    || row.session.accessVersion !== row.share.accessVersion) return null;
  return row.share;
}

export async function requireShare(headers: Headers, token: string) {
  const share = await getShare(token);
  const session = await readShareSession(headers);
  if (session?.id !== share.id || session.accessVersion !== share.accessVersion) fail(401, "请输入访问码");
  return share;
}

export async function verifyShare(token: string, code: string) {
  const share = await getShare(token);
  const now = new Date();
  const resetsAt = new Date(now.getTime() + 5 * 60 * 1000);
  const [attempt] = await db.insert(shareAttempts).values({ key: share.id, attempts: 1, resetsAt })
    .onConflictDoUpdate({
      target: shareAttempts.key,
      set: {
        attempts: sql`case when ${shareAttempts.resetsAt} <= ${now.toISOString()}::timestamptz then 1 else ${shareAttempts.attempts} + 1 end`,
        resetsAt: sql`case when ${shareAttempts.resetsAt} <= ${now.toISOString()}::timestamptz then ${resetsAt.toISOString()}::timestamptz else ${shareAttempts.resetsAt} end`,
      },
    }).returning();
  if (attempt.attempts > 8) fail(429, "尝试次数过多，请稍后再试");
  const [salt] = share.codeHash.split(":");
  const actual = Buffer.from(await hashCode(code, salt));
  const expected = Buffer.from(share.codeHash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail(401, "访问码不正确");
  const browserToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Math.min(Date.now() + sessionLifetimeMs, share.expiresAt?.getTime() ?? Infinity));
  await db.transaction(async (tx) => {
    await tx.insert(shareSessions).values({
      id: hashToken(browserToken), shareId: share.id, accessVersion: share.accessVersion, expiresAt,
    });
    await tx.delete(shareAttempts).where(eq(shareAttempts.key, share.id));
  });
  return {
    name: sessionCookie, value: browserToken, httpOnly: true, sameSite: "lax" as const,
    secure: process.env.APP_URL?.startsWith("https:") ?? false, path: "/", expires: expiresAt,
  };
}

export async function sharedDetail(share: Grant) {
  return loadReportView(share.studentId, { type: "share" });
}

export async function reportPreview(actor: StaffUser, studentId: string) {
  const student = await getStudent(actor, studentId);
  return loadReportView(studentId, { type: "preview", name: student.name });
}

export async function addComment(
  studentId: string,
  author: Comment["author"],
  targetType: Comment["targetType"],
  targetId: string,
  body: string,
) {
  if (targetType === "plan") {
    const [plan] = await db.select({ status: plans.status }).from(plans).where(and(
      eq(plans.id, targetId), eq(plans.studentId, studentId),
    ));
    if (plan?.status !== "published") fail(404, "已发布计划不存在");
  } else {
    const [record] = await db.select({ publication: assessments.publication }).from(assessments).where(and(
      eq(assessments.id, targetId), eq(assessments.studentId, studentId),
    ));
    if (!record?.publication) fail(404, "已发布评估不存在");
  }
  const [comment] = await db.insert(comments).values({ studentId, author, targetType, targetId, body }).returning();
  return comment;
}

export async function sharedPhotoAllowed(grant: Grant, record: typeof assessments.$inferSelect, photo: typeof photos.$inferSelect) {
  if (grant.studentId !== record.studentId || !record.publication?.photoViews.includes(photo.view)) return false;
  const [active] = await db.select({ id: photos.id }).from(photos)
    .where(and(eq(photos.assessmentId, record.id), eq(photos.view, photo.view)))
    .orderBy(desc(photos.createdAt), desc(photos.id)).limit(1);
  return active?.id === photo.id;
}
