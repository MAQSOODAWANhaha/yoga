import { sql } from "drizzle-orm";
import {
  boolean, check, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, index,
} from "drizzle-orm/pg-core";
import type {
  AssessmentInput, AssessmentResult, AssessmentTask, Comment, PhotoView, PlanContent, Publication,
} from "@/lib/contracts";

const date = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const created = () => date("created_at").defaultNow().notNull();
const updated = () => date("updated_at").defaultNow().notNull();

export const user = pgTable("staff_user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  loginAlias: text("login_alias").unique("staff_user_login_alias_unique"),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text(),
  role: text().default("user").notNull(),
  banned: boolean().default(false),
  banReason: text("ban_reason"),
  banExpires: date("ban_expires"),
  createdAt: created(),
  updatedAt: updated(),
});

export const session = pgTable("staff_session", {
  id: text().primaryKey(),
  token: text().notNull().unique(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  expiresAt: date("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  impersonatedBy: text("impersonated_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [index("staff_session_user_idx").on(table.userId)]);

export const account = pgTable("staff_account", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: date("access_token_expires_at"),
  refreshTokenExpiresAt: date("refresh_token_expires_at"),
  scope: text(),
  password: text(),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [index("staff_account_user_idx").on(table.userId)]);

export const verification = pgTable("staff_verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: date("expires_at").notNull(),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [index("staff_verification_identifier_idx").on(table.identifier)]);

export const students = pgTable("student", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  ownerId: text("owner_id").notNull().references(() => user.id),
  phone: text(),
  archivedAt: date("archived_at"),
  createdAt: created(),
}, (table) => [index("student_owner_idx").on(table.ownerId)]);

export const assessments = pgTable("assessment", {
  id: uuid().primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => students.id),
  kind: text().$type<"initial" | "review">().notNull(),
  stage: integer().notNull(),
  data: jsonb().$type<AssessmentInput>().notNull(),
  result: jsonb().$type<AssessmentResult>(),
  latestTaskId: uuid("latest_task_id"),
  sourcePlanId: uuid("source_plan_id"),
  publication: jsonb().$type<Publication>(),
  createdAt: created(),
}, (table) => [
  index("assessment_student_idx").on(table.studentId, table.createdAt),
  uniqueIndex("assessment_initial_unique").on(table.studentId).where(sql`${table.kind} = 'initial'`),
  uniqueIndex("assessment_stage_review_unique").on(table.studentId, table.stage).where(sql`${table.kind} = 'review'`),
]);

export const storageLocations = pgTable("storage_location", {
  id: uuid().primaryKey().defaultRandom(),
  fingerprint: text().notNull().unique(),
  config: text().notNull(),
  createdAt: created(),
});

export const photos = pgTable("assessment_photo", {
  id: uuid().primaryKey().defaultRandom(),
  assessmentId: uuid("assessment_id").notNull().references(() => assessments.id),
  view: text().$type<PhotoView>().notNull(),
  side: text().$type<"left" | "right">(),
  storageId: uuid("storage_id").notNull().references(() => storageLocations.id),
  key: text("object_key").notNull(),
  contentType: text("content_type").notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  createdAt: created(),
}, (table) => [index("photo_assessment_idx").on(table.assessmentId, table.createdAt)]);

export type StoredPhoto = Pick<typeof photos.$inferSelect, "id" | "view" | "side" | "storageId" | "key" | "contentType">;
export type EvaluationSnapshot = {
  kind?: "evaluation";
  input: AssessmentInput;
  photoGroups: { label: "baseline" | "previous" | "current"; photos: StoredPhoto[] }[];
  sourcePlan: PlanContent | null;
};

export type ScheduleSnapshot = {
  kind: "schedule";
  planId: string;
  planRevision: number;
  assessmentVersion: string | null;
  lessonCount: number;
  input: AssessmentInput;
  result: AssessmentResult;
  plan: Pick<PlanContent, "goals" | "rationale" | "trainingDirections" | "nutrition" | "recovery" | "expectedAt" | "cycle">;
};

export const assessmentTasks = pgTable("assessment_task", {
  id: uuid().primaryKey().defaultRandom(),
  assessmentId: uuid("assessment_id").notNull().references(() => assessments.id),
  requestId: text("request_id").notNull(),
  status: text().$type<AssessmentTask["status"]>().notNull().default("queued"),
  error: text(),
  snapshot: jsonb().$type<EvaluationSnapshot | ScheduleSnapshot>().notNull(),
  openaiRequestId: text("openai_request_id"),
  model: text(),
  configRevision: text("config_revision"),
  promptVersion: text("prompt_version"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [uniqueIndex("task_request_unique").on(table.assessmentId, table.requestId)]);

export const plans = pgTable("training_plan", {
  id: uuid().primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => students.id),
  assessmentId: uuid("assessment_id").notNull().references(() => assessments.id),
  stage: integer().notNull(),
  status: text().$type<"draft" | "published">().default("draft").notNull(),
  revision: integer().default(1).notNull(),
  content: jsonb().$type<PlanContent>().notNull(),
  createdAt: created(),
  publishedAt: date("published_at"),
}, (table) => [
  index("plan_student_stage_idx").on(table.studentId, table.stage),
  uniqueIndex("plan_draft_per_assessment").on(table.assessmentId).where(sql`${table.status} = 'draft'`),
]);

export const trainingProgress = pgTable("training_progress", {
  planId: uuid("plan_id").primaryKey().references(() => plans.id),
  total: integer().notNull(),
  completed: integer().default(0).notNull(),
  updatedAt: updated(),
}, (table) => [
  check("training_progress_total_check", sql`${table.total} between 1 and 120`),
  check("training_progress_completed_check", sql`${table.completed} between 0 and ${table.total}`),
]);

export const shares = pgTable("student_share", {
  id: uuid().primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => students.id).unique(),
  token: text().notNull().unique(),
  codeHash: text("code_hash").notNull(),
  accessVersion: integer("access_version").default(1).notNull(),
  expiresAt: date("expires_at"),
  revokedAt: date("revoked_at"),
  createdAt: created(),
});

export const shareSessions = pgTable("student_share_session", {
  id: text().primaryKey(),
  shareId: uuid("share_id").notNull().references(() => shares.id),
  accessVersion: integer("access_version").notNull(),
  expiresAt: date("expires_at").notNull(),
  createdAt: created(),
}, (table) => [index("share_session_expiry_idx").on(table.expiresAt)]);

export const shareAttempts = pgTable("student_share_attempt", {
  key: text().primaryKey(),
  attempts: integer().notNull(),
  resetsAt: date("resets_at").notNull(),
});

export const comments = pgTable("record_comment", {
  id: uuid().primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => students.id),
  targetType: text("target_type").$type<Comment["targetType"]>().notNull(),
  targetId: uuid("target_id").notNull(),
  author: text().$type<Comment["author"]>().notNull(),
  body: text().notNull(),
  createdAt: created(),
}, (table) => [index("comment_student_idx").on(table.studentId, table.createdAt)]);

export const serviceSettings = pgTable("service_setting", {
  key: text().primaryKey(),
  value: text().notNull(),
  updatedAt: updated(),
});
