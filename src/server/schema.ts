import { sql } from "drizzle-orm";
import {
  boolean, check, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, index,
} from "drizzle-orm/pg-core";
import type {
  AssessmentResult, AssessmentTask, Comment, CustomerStage, CycleTask, PhotoView, PlanContent, PostureMetric,
} from "@/lib/contracts";
import type { LeadFollowUpChannel, LeadIntent, LeadLostReason, LeadSource, LeadStatus } from "@/lib/leads";
import type { CycleOutline, CyclePhaseDetail } from "./cycle-model";
import type { StoredAssessmentInput } from "./assessment-consent";

const date = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const created = () => date("created_at").defaultNow().notNull();
const updated = () => date("updated_at").defaultNow().notNull();

export const user = pgTable("staff_user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  login_alias: text().unique("staff_user_login_alias_unique"),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text(),
  role: text().default("user").notNull(),
  banned: boolean().default(false),
  banReason: text("ban_reason"),
  banExpires: date("ban_expires_at"),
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
  impersonatedBy: text("impersonator_id"),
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
  password: text("password_hash"),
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
  owner_id: text().notNull().references(() => user.id),
  phone: text(),
  customer_stage: text().$type<CustomerStage>().default("member").notNull(),
  converted_at: date("converted_at"),
  archived_at: date("archived_at"),
  created_at: created(),
}, (table) => [
  index("student_owner_idx").on(table.owner_id),
  index("student_owner_stage_idx").on(table.owner_id, table.customer_stage),
]);

export const customerLeads = pgTable("customer_lead", {
  id: uuid().primaryKey().defaultRandom(),
  student_id: uuid().notNull().references(() => students.id, { onDelete: "cascade" }).unique("customer_lead_student_unique"),
  wechat_id: text(),
  source: text().$type<LeadSource>(),
  source_detail: text(),
  status: text().$type<LeadStatus>().default("new").notNull(),
  intent_level: text().$type<LeadIntent>().default("medium").notNull(),
  interest_goals: jsonb().$type<string[]>().notNull().default([]),
  next_follow_up_at: date("next_follow_up_at"),
  last_follow_up_at: date("last_follow_up_at"),
  lost_reason: text().$type<LeadLostReason>(),
  lost_note: text(),
  converted_at: date("converted_at"),
  lost_at: date("lost_at"),
  created_at: created(),
  updated_at: updated(),
}, (table) => [
  index("customer_lead_status_next_idx").on(table.status, table.next_follow_up_at),
  index("customer_lead_source_idx").on(table.source),
]);

export const leadFollowUps = pgTable("lead_follow_up", {
  id: uuid().primaryKey().defaultRandom(),
  lead_id: uuid().notNull().references(() => customerLeads.id, { onDelete: "cascade" }),
  author_id: text().notNull().references(() => user.id),
  channel: text().$type<LeadFollowUpChannel>().notNull(),
  content: text().notNull(),
  status_after: text().$type<LeadStatus>(),
  intent_after: text().$type<LeadIntent>(),
  next_follow_up_at: date("next_follow_up_at"),
  created_at: created(),
}, (table) => [
  index("lead_follow_up_lead_created_idx").on(table.lead_id, table.created_at),
]);

export const assessments = pgTable("assessment", {
  id: uuid().primaryKey().defaultRandom(),
  student_id: uuid().notNull().references(() => students.id),
  kind: text().$type<"initial" | "review">().notNull(),
  stage: integer().notNull(),
  input_data: jsonb().$type<StoredAssessmentInput>().notNull(),
  analysis_result: jsonb().$type<AssessmentResult>(),
  latest_task_id: uuid(),
  source_plan_id: uuid(),
  published_at: date("published_at"),
  created_at: created(),
}, (table) => [
  index("assessment_student_idx").on(table.student_id, table.created_at),
  index("assessment_created_idx").on(table.created_at),
  uniqueIndex("assessment_initial_draft_unique").on(table.student_id).where(sql`${table.kind} = 'initial' and ${table.published_at} is null`),
  uniqueIndex("assessment_stage_review_unique").on(table.student_id, table.stage).where(sql`${table.kind} = 'review'`),
]);

export const storageLocations = pgTable("storage_location", {
  id: uuid().primaryKey().defaultRandom(),
  fingerprint: text().notNull().unique(),
  encrypted_config: text().notNull(),
  created_at: created(),
});

export const photos = pgTable("assessment_photo", {
  id: uuid().primaryKey().defaultRandom(),
  assessment_id: uuid().notNull().references(() => assessments.id),
  view: text().$type<PhotoView>().notNull(),
  side: text().$type<"left" | "right">(),
  storage_location_id: uuid().notNull().references(() => storageLocations.id),
  object_key: text().notNull(),
  content_type: text().notNull(),
  width_px: integer().notNull(),
  height_px: integer().notNull(),
  created_at: created(),
}, (table) => [index("photo_assessment_idx").on(table.assessment_id, table.created_at)]);

export type StoredPhoto = Pick<typeof photos.$inferSelect, "id" | "view" | "side" | "storage_location_id" | "object_key" | "content_type">;
export type EvaluationSnapshot = {
  kind?: "evaluation";
  input: StoredAssessmentInput;
  photo_groups: { label: "baseline" | "previous" | "current"; photos: StoredPhoto[] }[];
  source_plan?: PlanContent | null;
  previous_observations?: AssessmentResult["observations"];
  /** v9：上次已完成评估的体态量化指标，复测沿用相同指标名对比 */
  previous_metrics?: PostureMetric[];
  /** v17：上次已完成评估的逐区检查、肌肉平衡推测与首课测试，复测对照 */
  previous_region_checks?: AssessmentResult["region_checks"];
  previous_muscle_patterns?: AssessmentResult["muscle_patterns"];
  previous_screening_tests?: AssessmentResult["screening_tests"];
};

export const assessmentTasks = pgTable("assessment_task", {
  id: uuid().primaryKey().defaultRandom(),
  assessment_id: uuid().notNull().references(() => assessments.id),
  request_id: text().notNull(),
  status: text().$type<AssessmentTask["status"]>().notNull().default("queued"),
  error_message: text(),
  input_snapshot: jsonb().$type<EvaluationSnapshot>().notNull(),
  openai_request_id: text(),
  model_id: text(),
  config_revision: text(),
  prompt_version: text(),
  created_at: created(),
  updated_at: updated(),
}, (table) => [
  uniqueIndex("task_request_unique").on(table.assessment_id, table.request_id),
  index("assessment_task_active_updated_idx").on(table.updated_at).where(sql`${table.status} in ('queued', 'running')`),
]);

export const plans = pgTable("training_plan", {
  id: uuid().primaryKey().defaultRandom(),
  student_id: uuid().notNull().references(() => students.id),
  assessment_id: uuid().notNull().references(() => assessments.id),
  stage: integer().notNull(),
  status: text().$type<"draft" | "published">().default("draft").notNull(),
  revision: integer().default(1).notNull(),
  content: jsonb().$type<PlanContent>().notNull(),
  created_at: created(),
  published_at: date("published_at"),
}, (table) => [
  index("plan_student_stage_idx").on(table.student_id, table.stage),
  index("plan_assessment_status_idx").on(table.assessment_id, table.status),
  uniqueIndex("plan_student_status_unique").on(table.student_id, table.status),
]);

// The source plan and assessment task identify immutable input. Keep only the
// latest attempt per student, and discard intermediate content on success.
export const cycleTasks = pgTable("cycle_task", {
  id: uuid().primaryKey().defaultRandom(),
  request_id: uuid().notNull().defaultRandom(),
  retry_task_id: uuid(),
  student_id: uuid().notNull().references(() => students.id),
  teacher_id: text().notNull().references(() => user.id, { onDelete: "cascade" }),
  plan_id: uuid().notNull().references(() => plans.id, { onDelete: "cascade" }),
  revision: integer().notNull(),
  assessment_task_id: uuid(),
  total_sessions: integer().notNull(),
  weekly_lessons: integer().notNull(),
  status: text().$type<CycleTask["status"]>().notNull().default("queued"),
  outline: jsonb().$type<CycleOutline>(),
  phase_details: jsonb().$type<CyclePhaseDetail[]>().notNull().default([]),
  running_phases: integer().array().notNull().default([]),
  failed_phases: integer().array().notNull().default([]),
  error_message: text(),
  result_plan_id: uuid().references(() => plans.id, { onDelete: "cascade" }),
  created_at: created(),
  updated_at: updated(),
}, (table) => [
  uniqueIndex("cycle_task_student_unique").on(table.student_id),
  index("cycle_task_running_idx").on(table.updated_at).where(sql`${table.status} = 'running'`),
  check("cycle_task_sessions_check", sql`${table.total_sessions} between 12 and 120 and ${table.weekly_lessons} between 1 and 7`),
]);

export const trainingProgress = pgTable("training_progress", {
  plan_id: uuid().primaryKey().references(() => plans.id),
  total_sessions: integer().notNull(),
  completed_sessions: integer().default(0).notNull(),
  updated_at: updated(),
}, (table) => [
  check("training_progress_total_sessions_check", sql`${table.total_sessions} between 1 and 120`),
  check("training_progress_completed_sessions_check", sql`${table.completed_sessions} between 0 and ${table.total_sessions}`),
]);

export const shares = pgTable("student_share", {
  id: uuid().primaryKey().defaultRandom(),
  student_id: uuid().notNull().references(() => students.id).unique(),
  token: text().notNull().unique(),
  access_code_hash: text().notNull(),
  access_version: integer().default(1).notNull(),
  expires_at: date("expires_at"),
  revoked_at: date("revoked_at"),
  created_at: created(),
});

export const shareSessions = pgTable("student_share_session", {
  id: text().primaryKey(),
  share_id: uuid().notNull().references(() => shares.id),
  access_version: integer().notNull(),
  expires_at: date("expires_at").notNull(),
  created_at: created(),
}, (table) => [
  index("share_session_expiry_idx").on(table.expires_at),
  index("share_session_share_expiry_idx").on(table.share_id, table.expires_at),
]);

export const shareAttempts = pgTable("student_share_attempt", {
  share_id: text().primaryKey(),
  attempt_count: integer().notNull(),
  resets_at: date("resets_at").notNull(),
});

export const comments = pgTable("record_comment", {
  id: uuid().primaryKey().defaultRandom(),
  student_id: uuid().notNull().references(() => students.id),
  target_type: text().$type<Comment["target_type"]>().notNull(),
  target_id: uuid().notNull(),
  author_role: text().$type<Comment["author_role"]>().notNull(),
  body: text().notNull(),
  created_at: created(),
}, (table) => [index("comment_student_idx").on(table.student_id, table.created_at)]);

export const serviceSettings = pgTable("service_setting", {
  key: text().primaryKey(),
  value: text().notNull(),
  updated_at: updated(),
});
