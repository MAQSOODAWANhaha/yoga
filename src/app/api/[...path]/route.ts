import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { assessmentInputSchema, cycleLessonBounds, photoViews, planSchema } from "@/lib/contracts";
import { getAdminOverview } from "@/server/admin-overview";
import { readStaff, requireAdmin, requireStaff } from "@/server/auth";
import { db } from "@/server/db";
import { getCycleTask } from "@/server/cycle-task";
import { generatePlanCycle } from "@/server/cycle-planning";
import { fail, HttpError, idFrom, json, parseJson, verifyOrigin } from "@/server/http";
import { ModelError } from "@/server/model";
import { pgErrorCode } from "@/server/pg-error";
import {
  addPhoto, addStudent, generateAssessment, getStudent, newAssessment,
  publishPlan, studentDetail, updateAssessment, updatePlan, updateStudentProfile,
} from "@/server/records";
import { assessments, photos } from "@/server/schema";
import { getSettingsView, saveServiceSettings, SettingsError, testService } from "@/server/settings";
import { addComment, readShareSession, reportPreview, requireShare, revokeShare, setShare, sharedDetail, sharedPhotoAllowed, updateShareExpiry, verifyShare } from "@/server/sharing";
import { loginStudio, staffAliasInput } from "@/server/staff-login";
import { MAX_PHOTO_BYTES, readPhoto, StorageError } from "@/server/storage";
import { listStudents, updateStudentArchive, updateStudentProgress } from "@/server/student-directory";
import { createTeacher, deleteTeacher, listTeachers, transferTeacherStudents, updateTeacher } from "@/server/teachers";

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
  target_type: z.enum(["plan", "assessment"]),
  target_id: z.uuid(),
  body: z.string().trim().min(1).max(2000),
});
const progressInput = z.strictObject({
  plan_id: z.uuid(),
  completed_sessions: z.number().int().min(0),
});
const editablePlanInput = planSchema.pick({
  goals: true, rationale: true, training_directions: true, expected_at: true, nutrition: true, recovery: true,
});
const assessmentUpdateInput = assessmentInputSchema.extend({
  comparison_id: z.uuid().optional(),
  confirm_review_consent: z.boolean().optional(),
  review_consent_photo_ids: z.array(z.uuid()).length(photoViews.length).optional(),
});

async function photoResponse(request: Request, id: string) {
  const [row] = await db.select({ photo: photos, assessment: assessments }).from(photos)
    .innerJoin(assessments, eq(photos.assessment_id, assessments.id)).where(eq(photos.id, idFrom(id)));
  if (!row) fail(404, "照片不存在");
  const staff = await readStaff(request.headers);
  if (staff) {
    await getStudent(staff, row.assessment.student_id);
  } else {
    const grant = await readShareSession(request.headers, row.assessment.student_id);
    if (!grant || !await sharedPhotoAllowed(grant, row.assessment, row.photo)) fail(404, "照片不存在");
  }
  const bytes = await readPhoto(row.photo.storage_location_id, row.photo.object_key);
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": row.photo.content_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

async function dispatch(request: Request, path: string[]) {
  const [resource, id, operation] = path;
  const method = request.method;
  if (method !== "GET") verifyOrigin(request);
  if (path.length > 3) fail(404, "接口不存在");

  if (resource === "health" && !id && method === "GET") return json({ ok: true });
  if (resource === "login-studio" && !id && method === "GET") return json(loginStudio());
  if (resource === "photos" && id && !operation && method === "GET") return photoResponse(request, id);
  if (resource === "share" && id) {
    if (operation === "verify" && method === "POST") {
      const { code, remember_me: rememberMe } = await parseJson(request, z.object({ code: pin, remember_me: z.boolean().default(true) }));
      const cookie = await verifyShare(id, code, rememberMe);
      const response = json({ verified: true });
      response.cookies.set(cookie);
      return response;
    }
    if (!operation && method === "GET") return json(await sharedDetail(await requireShare(request.headers, id)));
    if (operation === "comments" && method === "POST") {
      const share = await requireShare(request.headers, id);
      const input = await parseJson(request, commentInput);
      return json({ comment: await addComment(share.student_id, "student", input.target_type, input.target_id, input.body) }, 201);
    }
  }

  const actor = await requireStaff(request.headers);
  if (resource === "me" && !id && method === "GET") return json({ user: actor });

  if (resource === "admin" && id === "overview" && !operation && method === "GET") {
    return json(await getAdminOverview(actor));
  }

  if (resource === "teachers" && !id) {
    requireAdmin(actor);
    if (method === "GET") return json({ teachers: await listTeachers() });
    if (method === "POST") {
      const input = await parseJson(request, z.object({ name, email: z.email().max(254), password: z.string().min(12).max(128), login_alias: staffAliasInput }));
      return json({ user: await createTeacher(request.headers, input) }, 201);
    }
  }

  if (resource === "teachers" && id && !operation) {
    requireAdmin(actor);
    if (method === "PATCH") {
      const input = await parseJson(request, z.object({
        name: name.optional(),
        email: z.email().max(254).optional(),
        login_alias: staffAliasInput,
        password: z.string().min(12).max(128).optional(),
        banned: z.boolean().optional(),
      }));
      return json({ user: await updateTeacher(request.headers, id, input) });
    }
    if (method === "DELETE") {
      await deleteTeacher(id);
      return json({ deleted: true });
    }
  }

  if (resource === "teachers" && id && operation === "transfer" && method === "POST") {
    requireAdmin(actor);
    const input = await parseJson(request, z.object({ target_teacher_id: z.string().trim().min(1) }));
    return json(await transferTeacherStudents(id, input.target_teacher_id));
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
      if (!operation && method === "PATCH") {
        const input = await parseJson(request, z.object({ name: name.optional(), phone }).refine(
          (val) => val.name !== undefined || val.phone !== undefined,
          { message: "请提供需要修改的学生资料" },
        ));
        return json({ student: await updateStudentProfile(actor, studentId, input) });
      }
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
        const { kind, restart_from_id: restartFromId } = await parseJson(request, z.strictObject({
          kind: z.enum(["initial", "review"]), restart_from_id: z.uuid().optional(),
        }).refine(({ kind, restart_from_id }) => !restart_from_id || kind === "initial", { message: "仅初评可指定重评来源" }));
        const assessment = await newAssessment(actor, studentId, kind, restartFromId);
        return json({ assessment: { id: assessment.id } }, 201);
      }
      if (operation === "share" && method === "POST") {
        const { code, expires_at: expiresAt } = await parseJson(request, z.object({
          code: pin, expires_at: z.iso.datetime({ offset: true }).nullable(),
        }));
        return json({ share: await setShare(actor, studentId, code, expiresAt ? new Date(expiresAt) : null) });
      }
      if (operation === "share" && method === "PATCH") {
        const { expires_at: expiresAt } = await parseJson(request, z.object({
          expires_at: z.iso.datetime({ offset: true }).nullable(),
        }));
        return json({ share: await updateShareExpiry(actor, studentId, expiresAt ? new Date(expiresAt) : null) });
      }
      if (operation === "share" && method === "DELETE") {
        await revokeShare(actor, studentId);
        return json({ revoked: true });
      }
      if (operation === "comments" && method === "POST") {
        const input = await parseJson(request, commentInput);
        return json({ comment: await addComment(studentId, actor, input.target_type, input.target_id, input.body) }, 201);
      }
    }
  }

  if (resource === "assessments" && id) {
    const assessmentId = idFrom(id);
    if (!operation && method === "PATCH") {
      const { comparison_id: comparisonId, confirm_review_consent: confirmReviewConsent, review_consent_photo_ids: photoIds, ...input } =
        await parseJson(request, assessmentUpdateInput);
      return json({ assessment: await updateAssessment(actor, assessmentId, input, confirmReviewConsent ? photoIds ?? [] : undefined, comparisonId) });
    }
    if (operation === "photos" && method === "POST") {
      if (actor.role !== "teacher") fail(403, "由创建学生档案的老师上传照片");
      if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 64_000) fail(413, "照片文件过大");
      const [assessmentRow] = await db.select({ student_id: assessments.student_id }).from(assessments)
        .where(eq(assessments.id, assessmentId));
      if (!assessmentRow) fail(404, "评估记录不存在");
      await getStudent(actor, assessmentRow.student_id, true);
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
      const input = await parseJson(request, z.object({ request_id: z.string().min(1).max(100).optional() }));
      return json({ task: await generateAssessment(actor, assessmentId, input.request_id ?? randomUUID()) }, 202);
    }
  }

  if (resource === "plans" && id) {
    const planId = idFrom(id);
    if (!operation && method === "PATCH") {
      const input = await parseJson(request, z.object({ revision, content: editablePlanInput }));
      return json({ plan: await updatePlan(actor, planId, input.revision, input.content) });
    }
    if (operation === "publish" && method === "POST") {
      const input = await parseJson(request, z.object({
        revision,
        total_sessions: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max).optional(),
      }));
      return json({ plan: await publishPlan(actor, planId, input.revision, input.total_sessions) });
    }
    if (operation === "cycle" && method === "GET") return json({ task: await getCycleTask(actor, planId) });
    if (operation === "cycle" && method === "POST") {
      const input = await parseJson(request, z.object({
        request_id: z.uuid().optional(),
        revision,
        total_sessions: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
        weekly_lessons: z.number().int().min(1).max(7).optional(),
        retry_task_id: z.uuid().optional(),
      }));
      return json({ task: await generatePlanCycle(actor, planId, input) }, 202);
    }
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
    if (error instanceof ModelError) return json({ error: error.message }, error.connected ? 502 : 503);
    console.error("API request failed", {
      method: request.method,
      path: new URL(request.url).pathname,
      error_name: error instanceof Error ? error.name : "UnknownError",
      pg_code: pgErrorCode(error) ?? null,
    });
    return json({ error: "操作未完成，请稍后重试" }, 500);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
