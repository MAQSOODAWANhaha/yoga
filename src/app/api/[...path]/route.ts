import { randomUUID } from "node:crypto";
import { desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { assessmentInputSchema, photoViews, planSchema, publicationSchema, scheduleRequestSchema } from "@/lib/contracts";
import { getStaffAuth, readStaff, requireAdmin, requireStaff, staffView } from "@/server/auth";
import { db } from "@/server/db";
import { fail, HttpError, idFrom, json, parseJson, verifyOrigin } from "@/server/http";
import {
  addPhoto, addStudent, generateAssessment, generatePlanSchedule, getStudent, newAssessment, planScheduleTask, publishAssessment,
  publishPlan, revisePlan, studentDetail, updateAssessment, updatePlan,
} from "@/server/records";
import { assessments, photos, user } from "@/server/schema";
import { getSettingsView, saveServiceSettings, SettingsError, testService } from "@/server/settings";
import { addComment, readShareSession, reportPreview, requireShare, revokeShare, setShare, sharedDetail, sharedPhotoAllowed, verifyShare } from "@/server/sharing";
import { loginStudio, staffAliasInput } from "@/server/staff-login";
import { MAX_PHOTO_BYTES, readPhoto, StorageError } from "@/server/storage";
import { listStudents, updateStudentArchive, updateStudentProgress } from "@/server/student-directory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const name = z.string().trim().min(1).max(100);
const phone = z.string().trim().max(32).transform((value) => value.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^(?:\+?\d{7,15})?$/, "请输入有效的电话号码"))
  .transform((value) => value || null).nullable().optional();
const revision = z.number().int().min(1);
const pin = z.string().regex(/^\d{6,12}$/);
const overrides = z.record(z.string().max(100), z.string().trim().max(4096).nullable());
const commentInput = z.object({
  targetType: z.enum(["plan", "assessment"]),
  targetId: z.uuid(),
  body: z.string().trim().min(1).max(2000),
});
const progressInput = z.object({
  planId: z.uuid(),
  total: z.number().int().min(1).max(120),
  completed: z.number().int().min(0),
}).refine(({ completed, total }) => completed <= total, {
  path: ["completed"], message: "已完成节数不能超过计划节数",
});

function staffAccountConflict(error: unknown) {
  const cause = error instanceof Error ? error.cause ?? error : error;
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === "23505";
}

async function photoResponse(request: Request, id: string) {
  const [row] = await db.select({ photo: photos, assessment: assessments }).from(photos)
    .innerJoin(assessments, eq(photos.assessmentId, assessments.id)).where(eq(photos.id, idFrom(id)));
  if (!row) fail(404, "照片不存在");
  const staff = await readStaff(request.headers);
  if (staff) {
    await getStudent(staff, row.assessment.studentId);
  } else {
    const grant = await readShareSession(request.headers);
    if (!grant || !await sharedPhotoAllowed(grant, row.assessment, row.photo)) fail(404, "照片不存在");
  }
  const bytes = await readPhoto(row.photo.storageId, row.photo.key);
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": row.photo.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

async function dispatch(request: Request, path: string[]) {
  const [resource, id, operation] = path;
  const method = request.method;
  if (method !== "GET") verifyOrigin(request);
  if (path.length > 3) fail(404, "接口不存在");

  if (resource === "login-studio" && !id && method === "GET") return json(loginStudio());
  if (resource === "photos" && id && !operation && method === "GET") return photoResponse(request, id);
  if (resource === "share" && id) {
    if (operation === "verify" && method === "POST") {
      const { code } = await parseJson(request, z.object({ code: pin }));
      const cookie = await verifyShare(id, code);
      const response = json({ verified: true });
      response.cookies.set(cookie);
      return response;
    }
    if (!operation && method === "GET") return json(await sharedDetail(await requireShare(request.headers, id)));
    if (operation === "comments" && method === "POST") {
      const share = await requireShare(request.headers, id);
      const input = await parseJson(request, commentInput);
      return json({ comment: await addComment(share.studentId, "student", input.targetType, input.targetId, input.body) }, 201);
    }
  }

  const actor = await requireStaff(request.headers);
  if (resource === "me" && !id && method === "GET") return json({ user: actor });

  if (resource === "teachers" && !id) {
    requireAdmin(actor);
    if (method === "GET") {
      const rows = await db.select().from(user).where(eq(user.role, "user")).orderBy(desc(user.createdAt));
      return json({ teachers: rows.map((account) => ({ ...staffView(account), loginAlias: account.loginAlias })) });
    }
    if (method === "POST") {
      const input = await parseJson(request, z.object({ name, email: z.email().max(254), password: z.string().min(12).max(128), loginAlias: staffAliasInput }));
      const email = input.email.toLowerCase();
      const loginAlias = input.loginAlias ?? null;
      const existing = await db.select({ email: user.email }).from(user)
        .where(or(eq(user.email, email), loginAlias ? eq(user.loginAlias, loginAlias) : undefined));
      if (existing.some((account) => account.email === email)) fail(409, "该邮箱已有账户");
      if (existing.length) fail(409, "该手机号或员工编号已有账户");
      try {
        const created = await getStaffAuth().api.createUser({
          headers: request.headers,
          body: { name: input.name, email, password: input.password, role: "user", data: loginAlias ? { loginAlias } : undefined },
        });
        return json({ user: { ...staffView({ ...created.user, role: "user" }), loginAlias } }, 201);
      } catch (error) {
        if (staffAccountConflict(error)) fail(409, "该邮箱、手机号或员工编号已有账户");
        throw error;
      }
    }
  }

  if (resource === "students") {
    if (!id && method === "GET") return json({ students: await listStudents(actor) });
    if (!id && method === "POST") {
      const input = await parseJson(request, z.object({ name, phone }));
      return json({ student: await addStudent(actor, input.name, input.phone) }, 201);
    }
    if (id) {
      const studentId = idFrom(id);
      if (!operation && method === "GET") return json(await studentDetail(actor, studentId));
      if (operation === "report-preview" && method === "GET") return json(await reportPreview(actor, studentId));
      if (operation === "progress" && method === "PATCH") {
        const input = await parseJson(request, progressInput);
        return json({ progress: await updateStudentProgress(actor, studentId, input) });
      }
      if (operation === "archive" && method === "PATCH") {
        const { archived } = await parseJson(request, z.object({ archived: z.boolean() }));
        return json({ archived: await updateStudentArchive(actor, studentId, archived) });
      }
      if (operation === "assessments" && method === "POST") {
        const { kind } = await parseJson(request, z.object({ kind: z.enum(["initial", "review"]) }));
        const assessment = await newAssessment(actor, studentId, kind);
        return json({ assessment: { id: assessment.id } }, 201);
      }
      if (operation === "share" && method === "POST") {
        const { code, expiresAt } = await parseJson(request, z.object({
          code: pin, expiresAt: z.iso.datetime({ offset: true }).nullable(),
        }));
        return json({ share: await setShare(actor, studentId, code, expiresAt ? new Date(expiresAt) : null) });
      }
      if (operation === "share" && method === "DELETE") {
        await revokeShare(actor, studentId);
        return json({ revoked: true });
      }
      if (operation === "comments" && method === "POST") {
        await getStudent(actor, studentId, true);
        const input = await parseJson(request, commentInput);
        return json({ comment: await addComment(studentId, "teacher", input.targetType, input.targetId, input.body) }, 201);
      }
    }
  }

  if (resource === "assessments" && id) {
    const assessmentId = idFrom(id);
    if (!operation && method === "PATCH") {
      const input = await parseJson(request, assessmentInputSchema);
      return json({ assessment: await updateAssessment(actor, assessmentId, input) });
    }
    if (operation === "photos" && method === "POST") {
      if (actor.role !== "teacher") fail(403, "由创建学生档案的老师上传照片");
      if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 64_000) fail(413, "照片文件过大");
      const form = await request.formData().catch(() => fail(400, "无法读取上传内容"));
      const file = form.get("file");
      if (!(file instanceof File)) fail(400, "请选择照片文件");
      const parsed = z.enum(photoViews).safeParse(form.get("view"));
      if (!parsed.success) fail(400, "请选择照片视角");
      const side = form.get("side");
      if (parsed.data === "side" && side !== "left" && side !== "right") fail(422, "请标注侧面照片的拍摄侧别");
      return json({ photo: await addPhoto(actor, assessmentId, parsed.data, parsed.data === "side" && (side === "left" || side === "right") ? side : null, file) }, 201);
    }
    if (operation === "generate" && method === "POST") {
      const input = await parseJson(request, z.object({ requestId: z.string().min(1).max(100).optional() }));
      return json({ task: await generateAssessment(actor, assessmentId, input.requestId ?? randomUUID()) }, 202);
    }
    if (operation === "publication" && method === "PATCH") {
      const publication = await parseJson(request, publicationSchema);
      return json({ publication: await publishAssessment(actor, assessmentId, publication) });
    }
  }

  if (resource === "plans" && id) {
    const planId = idFrom(id);
    if (operation === "schedule" && method === "GET") return json({ task: await planScheduleTask(actor, planId) });
    if (operation === "schedule" && method === "POST") {
      const input = await parseJson(request, scheduleRequestSchema);
      return json({ task: await generatePlanSchedule(actor, planId, input) }, 202);
    }
    if (!operation && method === "PATCH") {
      const input = await parseJson(request, z.object({ revision, content: planSchema }));
      return json({ plan: await updatePlan(actor, planId, input.revision, input.content) });
    }
    if (operation === "publish" && method === "POST") {
      const input = await parseJson(request, z.object({ revision, publication: publicationSchema.optional() }));
      return json({ plan: await publishPlan(actor, planId, input.revision, input.publication) });
    }
    if (operation === "revise" && method === "POST") return json({ plan: await revisePlan(actor, planId) }, 201);
  }

  if (resource === "settings" && !operation) {
    requireAdmin(actor);
    if (!id && method === "GET") return json({ settings: await getSettingsView() });
    if (!id && method === "PATCH") {
      const { values } = await parseJson(request, z.object({ values: overrides }));
      return json({ settings: await saveServiceSettings(values) });
    }
    if (id === "test" && method === "POST") {
      const input = await parseJson(request, z.object({ service: z.enum(["openai", "rustfs"]), values: overrides.optional() }));
      return json({ result: await testService(input.service, input.values) });
    }
  }
  fail(404, "接口不存在");
}

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context) {
  try {
    return await dispatch(request, (await context.params).path);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof SettingsError) return json({ error: error.message }, 400);
    if (error instanceof StorageError) return json({ error: error.message }, error.kind === "photo" ? 422 : 503);
    console.error("API request failed", request.method, error instanceof Error ? error.name : "UnknownError");
    return json({ error: "操作未完成，请稍后重试" }, 500);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
