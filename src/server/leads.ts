import { and, desc, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { StaffUser } from "@/lib/contracts";
import {
  compareLeadsForDirectory,
  deriveLeadReminderState,
  isLeadActiveStatus,
  isLeadDueReminder,
  maskPhone,
  normalizePhone,
  normalizeWechat,
  shanghaiDayKey,
  type LeadDetailResponse,
  type LeadDirectoryEntry,
  type LeadFollowUpChannel,
  type LeadFollowUpItem,
  type LeadIntent,
  type LeadListResponse,
  type LeadLostReason,
  type LeadOverviewInput,
  type LeadReminderState,
  type LeadReminderSummary,
  type LeadSource,
  type LeadStatus,
  type LeadTimelineEvent,
} from "@/lib/leads";
import { requireAdmin } from "./auth";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import {
  assessments,
  assessmentTasks,
  cycleTasks,
  customerLeads,
  leadFollowUps,
  plans,
  students,
  trainingProgress,
  user,
} from "./schema";
import { lockActiveTeacher, lockOwnedStudent } from "./student-access";

export type LeadFilters = {
  owner_id?: string;
  status?: LeadStatus | "active" | "due";
  intent_level?: LeadIntent;
  source?: LeadSource;
  q?: string;
};

type RawLeadRow = {
  lead: typeof customerLeads.$inferSelect;
  student: typeof students.$inferSelect;
  teacher_name: string;
};

function assessmentStatusForLead(
  initial: Pick<typeof assessments.$inferSelect, "id" | "analysis_result" | "published_at" | "latest_task_id"> | undefined,
  taskStatus: string | null,
  planStatus: "draft" | "published" | undefined,
): LeadDirectoryEntry["assessment_status"] {
  if (!initial) return "none";
  if (initial.published_at || planStatus === "published") return "published";
  if (initial.analysis_result) return "draft";
  if (taskStatus === "queued" || taskStatus === "running") return "analyzing";
  if (taskStatus === "failed") return "failed";
  return "capturing";
}

async function hydrateLeadEntries(rows: RawLeadRow[], now = new Date()): Promise<LeadDirectoryEntry[]> {
  if (!rows.length) return [];
  const studentIds = rows.map((row) => row.student.id);
  const leadIds = rows.map((row) => row.lead.id);

  const [assessmentRows, planRows, followUpRows] = await Promise.all([
    db.selectDistinctOn([assessments.student_id], {
      id: assessments.id,
      student_id: assessments.student_id,
      kind: assessments.kind,
      analysis_result: assessments.analysis_result,
      published_at: assessments.published_at,
      latest_task_id: assessments.latest_task_id,
      created_at: assessments.created_at,
    }).from(assessments)
      .where(and(inArray(assessments.student_id, studentIds), eq(assessments.kind, "initial")))
      .orderBy(assessments.student_id, desc(assessments.created_at)),
    db.select({
      id: plans.id,
      student_id: plans.student_id,
      status: plans.status,
      created_at: plans.created_at,
    }).from(plans)
      .where(inArray(plans.student_id, studentIds))
      .orderBy(desc(plans.stage), plans.status, desc(plans.created_at)),
    db.selectDistinctOn([leadFollowUps.lead_id], {
      id: leadFollowUps.id,
      lead_id: leadFollowUps.lead_id,
      channel: leadFollowUps.channel,
      content: leadFollowUps.content,
      created_at: leadFollowUps.created_at,
    }).from(leadFollowUps)
      .where(inArray(leadFollowUps.lead_id, leadIds))
      .orderBy(leadFollowUps.lead_id, desc(leadFollowUps.created_at)),
  ]);

  const initialByStudent = new Map(assessmentRows.map((row) => [row.student_id, row]));

  const taskIds = [...initialByStudent.values()].flatMap((row) => row.latest_task_id ? [row.latest_task_id] : []);
  const taskRows = taskIds.length
    ? await db.select({
      id: assessmentTasks.id,
      status: assessmentTasks.status,
      updated_at: assessmentTasks.updated_at,
    }).from(assessmentTasks).where(inArray(assessmentTasks.id, taskIds))
    : [];
  const taskById = new Map(taskRows.map((row) => [row.id, row]));

  const planByStudent = new Map<string, (typeof planRows)[number]>();
  for (const row of planRows) {
    const existing = planByStudent.get(row.student_id);
    if (!existing || (existing.status !== "published" && row.status === "published")) {
      planByStudent.set(row.student_id, row);
    }
  }

  const latestFollowUpByLead = new Map(followUpRows.map((row) => [row.lead_id, row]));

  return rows.map(({ lead, student, teacher_name: teacherName }) => {
    const initial = initialByStudent.get(student.id);
    const task = initial?.latest_task_id ? taskById.get(initial.latest_task_id) : undefined;
    const plan = planByStudent.get(student.id);
    const latestFollowUp = latestFollowUpByLead.get(lead.id);
    const completedAt = initial?.analysis_result ? (task?.updated_at ?? initial.created_at) : null;

    const reminderState = deriveLeadReminderState({
      status: lead.status,
      intent_level: lead.intent_level,
      next_follow_up_at: lead.next_follow_up_at,
      last_follow_up_at: lead.last_follow_up_at,
      latest_assessment_completed_at: completedAt,
      created_at: lead.created_at,
    }, now);

    return {
      id: lead.id,
      student_id: student.id,
      name: student.name,
      teacher_id: student.owner_id,
      teacher_name: teacherName,
      ...maskPhone(student.phone),
      wechat_id: lead.wechat_id,
      source: lead.source,
      source_detail: lead.source_detail,
      status: lead.status,
      intent_level: lead.intent_level,
      interest_goals: lead.interest_goals,
      next_follow_up_at: lead.next_follow_up_at?.toISOString() ?? null,
      last_follow_up_at: lead.last_follow_up_at?.toISOString() ?? null,
      lost_reason: lead.lost_reason,
      lost_note: lead.lost_note,
      converted_at: lead.converted_at?.toISOString() ?? null,
      lost_at: lead.lost_at?.toISOString() ?? null,
      created_at: lead.created_at.toISOString(),
      updated_at: lead.updated_at.toISOString(),
      reminder_state: reminderState,
      assessment_id: initial?.id ?? null,
      assessment_status: assessmentStatusForLead(initial, task?.status ?? null, plan?.status),
      plan_status: plan?.status ?? "none",
      latest_follow_up: latestFollowUp ? {
        id: latestFollowUp.id,
        channel: latestFollowUp.channel,
        content: latestFollowUp.content,
        created_at: latestFollowUp.created_at.toISOString(),
      } : null,
    };
  });
}

async function fetchVisibleLeads(actor: StaffUser, ownerFilter?: string) {
  const ownerWhere = actor.role === "teacher"
    ? eq(students.owner_id, actor.id)
    : ownerFilter
      ? eq(students.owner_id, ownerFilter)
      : undefined;

  const rows = await db.select({
    lead: customerLeads,
    student: students,
    teacher_name: user.name,
  }).from(customerLeads)
    .innerJoin(students, eq(students.id, customerLeads.student_id))
    .innerJoin(user, eq(user.id, students.owner_id))
    .where(ownerWhere);

  return hydrateLeadEntries(rows);
}

export async function listLeads(actor: StaffUser, filters: LeadFilters = {}): Promise<LeadListResponse> {
  const all = await fetchVisibleLeads(actor, actor.role === "admin" ? filters.owner_id : undefined);
  const currentMonth = shanghaiDayKey(new Date()).slice(0, 7);

  let activeCount = 0;
  let dueCount = 0;
  let highOverdueCount = 0;
  let visitedAssessedCount = 0;
  let convertedThisMonth = 0;
  let convertedTotal = 0;

  for (const entry of all) {
    if (isLeadActiveStatus(entry.status)) {
      activeCount++;
      if (isLeadDueReminder(entry.reminder_state)) dueCount++;
      if (entry.reminder_state === "high_overdue") highOverdueCount++;
      if (entry.status === "visited_assessed" || entry.status === "negotiating") {
        if (entry.assessment_status === "draft" || entry.assessment_status === "published") {
          visitedAssessedCount++;
        }
      }
    }
    if (entry.status === "converted") {
      convertedTotal++;
      if (entry.converted_at && shanghaiDayKey(entry.converted_at).slice(0, 7) === currentMonth) {
        convertedThisMonth++;
      }
    }
  }

  const keyword = filters.q?.trim().toLowerCase() ?? "";
  const filtered = all.filter((entry) => {
    if (filters.status === "active" && !isLeadActiveStatus(entry.status)) return false;
    if (filters.status === "due" && !isLeadDueReminder(entry.reminder_state)) return false;
    if (filters.status && filters.status !== "active" && filters.status !== "due" && entry.status !== filters.status) {
      return false;
    }
    if (filters.intent_level && entry.intent_level !== filters.intent_level) return false;
    if (filters.source && entry.source !== filters.source) return false;
    if (keyword) {
      const haystacks = [
        entry.name.toLowerCase(),
        entry.phone_last4?.toLowerCase() ?? "",
        entry.wechat_id?.toLowerCase() ?? "",
        entry.teacher_name.toLowerCase(),
      ];
      if (!haystacks.some((item) => item.includes(keyword))) return false;
    }
    return true;
  }).sort(compareLeadsForDirectory);

  return {
    leads: filtered,
    summary: {
      active_count: activeCount,
      due_count: dueCount,
      high_overdue_count: highOverdueCount,
      visited_assessed_count: visitedAssessedCount,
      converted_this_month: convertedThisMonth,
      conversion_rate: all.length ? Math.round((convertedTotal * 100) / all.length) : null,
    },
  };
}

type LightweightLeadRow = LeadOverviewInput & {
  teacher_id: string;
};

async function fetchLightweightLeads(actor: StaffUser, activeOnly: boolean, now = new Date()): Promise<LightweightLeadRow[]> {
  const rows = await db.select({
    student_id: customerLeads.student_id,
    owner_id: students.owner_id,
    status: customerLeads.status,
    source: customerLeads.source,
    intent_level: customerLeads.intent_level,
    next_follow_up_at: customerLeads.next_follow_up_at,
    last_follow_up_at: customerLeads.last_follow_up_at,
    created_at: customerLeads.created_at,
  }).from(customerLeads)
    .innerJoin(students, eq(students.id, customerLeads.student_id))
    .where(and(
      actor.role === "teacher" ? eq(students.owner_id, actor.id) : undefined,
      activeOnly ? and(ne(customerLeads.status, "converted"), ne(customerLeads.status, "lost")) : undefined,
    ));

  if (!rows.length) return [];

  const studentIds = rows.map((row) => row.student_id);
  const completedRows = await db.selectDistinctOn([assessments.student_id], {
    student_id: assessments.student_id,
    latest_task_id: assessments.latest_task_id,
    created_at: assessments.created_at,
  }).from(assessments)
    .where(and(
      inArray(assessments.student_id, studentIds),
      eq(assessments.kind, "initial"),
      isNotNull(assessments.analysis_result),
    ))
    .orderBy(assessments.student_id, desc(assessments.created_at));

  const taskIds = completedRows.flatMap((row) => row.latest_task_id ? [row.latest_task_id] : []);
  const taskRows = taskIds.length
    ? await db.select({ id: assessmentTasks.id, updated_at: assessmentTasks.updated_at })
      .from(assessmentTasks).where(inArray(assessmentTasks.id, taskIds))
    : [];
  const taskUpdatedById = new Map(taskRows.map((row) => [row.id, row.updated_at]));
  const completedAtByStudent = new Map(
    completedRows.map((row) => [
      row.student_id,
      (row.latest_task_id ? taskUpdatedById.get(row.latest_task_id) : undefined) ?? row.created_at,
    ]),
  );

  return rows.map((row) => {
    const completedAt = completedAtByStudent.get(row.student_id) ?? null;
    const reminderState: LeadReminderState | null = deriveLeadReminderState({
      status: row.status,
      intent_level: row.intent_level,
      next_follow_up_at: row.next_follow_up_at,
      last_follow_up_at: row.last_follow_up_at,
      latest_assessment_completed_at: completedAt,
      created_at: row.created_at,
    }, now);
    return {
      teacher_id: row.owner_id,
      status: row.status,
      source: row.source,
      created_at: row.created_at.toISOString(),
      has_assessment: completedAt !== null,
      reminder_state: reminderState,
    };
  });
}

export async function listLeadOverviewRows(actor: StaffUser, now = new Date()): Promise<LightweightLeadRow[]> {
  requireAdmin(actor);
  return fetchLightweightLeads(actor, false, now);
}

export async function getLeadReminderSummary(actor: StaffUser): Promise<LeadReminderSummary> {
  const entries = await fetchLightweightLeads(actor, true);
  let dueCount = 0;
  let highOverdueCount = 0;
  for (const entry of entries) {
    if (isLeadDueReminder(entry.reminder_state)) dueCount++;
    if (entry.reminder_state === "high_overdue") highOverdueCount++;
  }
  return { due_count: dueCount, high_overdue_count: highOverdueCount };
}

async function lockLeadWithStudent(tx: Transaction, actor: Pick<StaffUser, "role" | "id">, leadId: string) {
  await lockActiveTeacher(tx, actor);
  const [row] = await tx.select({ lead: customerLeads, student: students }).from(customerLeads)
    .innerJoin(students, eq(students.id, customerLeads.student_id))
    .where(and(eq(customerLeads.id, leadId), eq(students.owner_id, actor.id)))
    .for("update");
  if (!row) fail(404, "潜客线索不存在");
  return row;
}

async function checkDuplicateContact(
  tx: Transaction,
  ownerId: string,
  phone: string | null,
  wechatId: string | null,
  excludeLeadId?: string,
) {
  if (!phone && !wechatId) return;
  const conditions = [];
  if (phone) conditions.push(eq(students.phone, phone));
  if (wechatId) conditions.push(eq(customerLeads.wechat_id, wechatId));
  const matches = await tx.select({
    id: customerLeads.id,
    name: students.name,
    status: customerLeads.status,
  }).from(customerLeads)
    .innerJoin(students, eq(students.id, customerLeads.student_id))
    .where(and(
      eq(students.owner_id, ownerId),
      ne(customerLeads.status, "lost"),
      or(...conditions),
    ));
  const conflict = matches.find((row) => row.id !== excludeLeadId);
  if (conflict) {
    fail(409, `该手机号或微信号已存在线索「${conflict.name}」，请勿重复建档`);
  }
}

export async function createLead(
  actor: StaffUser,
  input: {
    name: string;
    phone?: string | null;
    wechat_id?: string | null;
    source?: LeadSource | null;
    source_detail?: string | null;
    intent_level?: LeadIntent;
    interest_goals?: string[];
    next_follow_up_at?: Date | null;
    owner_id?: string;
    note?: string | null;
  },
) {
  const phone = normalizePhone(input.phone);
  const wechatId = normalizeWechat(input.wechat_id);
  if (!phone && !wechatId) {
    fail(422, "请至少填写手机号或微信号中的一项");
  }

  return db.transaction(async (tx) => {
    let targetOwnerId = actor.id;
    if (actor.role === "admin") {
      if (!input.owner_id) fail(422, "请选择负责跟进的老师");
      const [teacher] = await tx.select({ id: user.id, banned: user.banned }).from(user)
        .where(and(eq(user.id, input.owner_id), eq(user.role, "user"))).for("share");
      if (!teacher) fail(404, "指定的老师账户不存在");
      if (teacher.banned) fail(409, "不能指派给已停用的老师账号");
      targetOwnerId = teacher.id;
    } else {
      await lockActiveTeacher(tx, actor);
    }

    await checkDuplicateContact(tx, targetOwnerId, phone, wechatId);

    const now = new Date();
    const note = input.note?.trim() ?? "";
    const status: LeadStatus = note && actor.role === "teacher" ? "contacted" : "new";
    const intent = input.intent_level ?? "medium";

    const [student] = await tx.insert(students).values({
      name: input.name,
      phone,
      owner_id: targetOwnerId,
      customer_stage: "lead",
    }).returning();

    const [lead] = await tx.insert(customerLeads).values({
      student_id: student.id,
      wechat_id: wechatId,
      source: input.source ?? null,
      source_detail: input.source_detail?.trim() || null,
      status,
      intent_level: intent,
      interest_goals: input.interest_goals ?? [],
      next_follow_up_at: input.next_follow_up_at ?? null,
      last_follow_up_at: note && actor.role === "teacher" ? now : null,
      created_at: now,
      updated_at: now,
    }).returning();

    if (note && actor.role === "teacher") {
      await tx.insert(leadFollowUps).values({
        lead_id: lead.id,
        author_id: actor.id,
        channel: "other",
        content: note,
        status_after: status,
        intent_after: intent,
        next_follow_up_at: input.next_follow_up_at ?? null,
        created_at: now,
      });
    }

    return lead;
  });
}

export async function getLeadDetail(actor: StaffUser, leadId: string): Promise<LeadDetailResponse> {
  const [row] = await db.select({
    lead: customerLeads,
    student: students,
    teacher_name: user.name,
  }).from(customerLeads)
    .innerJoin(students, eq(students.id, customerLeads.student_id))
    .innerJoin(user, eq(user.id, students.owner_id))
    .where(eq(customerLeads.id, leadId));

  if (!row || (actor.role === "teacher" && row.student.owner_id !== actor.id)) {
    fail(404, "潜客线索不存在");
  }

  const [entry] = await hydrateLeadEntries([row]);
  const [followUpRows, assessmentRows, planRows] = await Promise.all([
    db.select({
      follow_up: leadFollowUps,
      author_name: user.name,
    }).from(leadFollowUps)
      .innerJoin(user, eq(user.id, leadFollowUps.author_id))
      .where(eq(leadFollowUps.lead_id, leadId))
      .orderBy(desc(leadFollowUps.created_at)),
    db.select({
      id: assessments.id,
      kind: assessments.kind,
      stage: assessments.stage,
      analysis_result: assessments.analysis_result,
      published_at: assessments.published_at,
      created_at: assessments.created_at,
    }).from(assessments)
      .where(eq(assessments.student_id, row.student.id))
      .orderBy(desc(assessments.created_at)),
    db.select({
      id: plans.id,
      stage: plans.stage,
      status: plans.status,
      published_at: plans.published_at,
      created_at: plans.created_at,
    }).from(plans)
      .where(eq(plans.student_id, row.student.id))
      .orderBy(desc(plans.created_at)),
  ]);

  const followUps: LeadFollowUpItem[] = followUpRows.map(({ follow_up: item, author_name: authorName }) => ({
    id: item.id,
    lead_id: item.lead_id,
    author_id: item.author_id,
    author_name: authorName,
    channel: item.channel,
    content: item.content,
    status_after: item.status_after,
    intent_after: item.intent_after,
    next_follow_up_at: item.next_follow_up_at?.toISOString() ?? null,
    created_at: item.created_at.toISOString(),
  }));

  const hasConvertedFollowUp = followUps.some((item) => item.status_after === "converted");
  const events: LeadTimelineEvent[] = [
    ...followUps.map((item) => ({
      id: `fu-${item.id}`,
      kind: item.status_after === "converted" ? ("converted" as const) : ("follow_up" as const),
      title: item.status_after === "converted"
        ? "确认成交，转为正式会员"
        : item.channel === "reassigned"
          ? "线索移交"
          : "跟进记录",
      detail: item.status_after === "converted" ? null : item.content,
      channel: item.channel,
      author_name: item.author_name,
      created_at: item.created_at,
    })),
    ...assessmentRows.filter((item) => Boolean(item.analysis_result)).map((item) => ({
      id: `assess-${item.id}`,
      kind: "assessment_completed" as const,
      title: item.kind === "initial" ? "完成 AI 体态初评" : `完成第 ${item.stage} 阶段复测`,
      detail: item.published_at ? "已随方案发布开放报告" : "已生成评估草案，可用于现场促单讲解",
      created_at: item.created_at.toISOString(),
    })),
    ...planRows.filter((item) => item.status === "published" && item.published_at).map((item) => ({
      id: `plan-${item.id}`,
      kind: "plan_published" as const,
      title: "发布训练方案（可分享促单）",
      detail: null,
      created_at: item.published_at!.toISOString(),
    })),
    ...(!hasConvertedFollowUp && row.lead.converted_at ? [{
      id: `conv-${row.lead.id}`,
      kind: "converted" as const,
      title: "确认成交，转为正式会员",
      detail: null,
      created_at: row.lead.converted_at.toISOString(),
    }] : []),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return {
    lead: { ...entry, phone: actor.role === "teacher" ? row.student.phone : null },
    follow_ups: followUps,
    events,
  };
}

export async function updateLead(
  actor: StaffUser,
  leadId: string,
  input: {
    name?: string;
    phone?: string | null;
    wechat_id?: string | null;
    source?: LeadSource | null;
    source_detail?: string | null;
    intent_level?: LeadIntent;
    interest_goals?: string[];
    next_follow_up_at?: Date | null;
    status?: Exclude<LeadStatus, "converted">;
    lost_reason?: LeadLostReason | null;
    lost_note?: string | null;
  },
) {
  await db.transaction(async (tx) => {
    const { lead, student } = await lockLeadWithStudent(tx, actor, leadId);
    if (lead.status === "converted") {
      fail(409, "该客户已成交转为正式会员，请前往学生档案管理");
    }

    const touchingContact = input.phone !== undefined || input.wechat_id !== undefined;
    const hadContact = Boolean(student.phone || lead.wechat_id);
    const nextPhone = input.phone !== undefined ? normalizePhone(input.phone) : student.phone;
    const nextWechat = input.wechat_id !== undefined ? normalizeWechat(input.wechat_id) : lead.wechat_id;
    if (touchingContact && hadContact && !nextPhone && !nextWechat) {
      fail(422, "手机号与微信号不能同时为空");
    }
    if (touchingContact) {
      await checkDuplicateContact(tx, student.owner_id, nextPhone, nextWechat, lead.id);
    }

    const nextStatus = input.status ?? lead.status;
    if (nextStatus === "lost") {
      const reason = input.lost_reason ?? lead.lost_reason;
      if (!reason) fail(422, "标记已流失时请选择流失原因");
    }

    if (input.name !== undefined || input.phone !== undefined) {
      await tx.update(students).set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: nextPhone } : {}),
      }).where(eq(students.id, student.id));
    }

    const now = new Date();
    const isReactivating = lead.status === "lost" && nextStatus !== "lost";
    await tx.update(customerLeads).set({
      ...(input.wechat_id !== undefined ? { wechat_id: nextWechat } : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      ...(input.source_detail !== undefined ? { source_detail: input.source_detail?.trim() || null } : {}),
      ...(input.intent_level !== undefined ? { intent_level: input.intent_level } : {}),
      ...(input.interest_goals !== undefined ? { interest_goals: input.interest_goals } : {}),
      ...(input.next_follow_up_at !== undefined ? { next_follow_up_at: input.next_follow_up_at } : {}),
      status: nextStatus,
      ...(nextStatus === "lost" ? {
        lost_reason: input.lost_reason ?? lead.lost_reason,
        lost_note: input.lost_note !== undefined ? (input.lost_note?.trim() || null) : lead.lost_note,
        lost_at: lead.lost_at ?? now,
      } : isReactivating ? {
        lost_reason: null,
        lost_note: null,
        lost_at: null,
      } : {}),
      updated_at: now,
    }).where(eq(customerLeads.id, lead.id));
  });

  return getLeadDetail(actor, leadId);
}

export async function addLeadFollowUp(
  actor: StaffUser,
  leadId: string,
  input: {
    channel: Exclude<LeadFollowUpChannel, "reassigned">;
    content: string;
    intent_level?: LeadIntent;
    status?: Exclude<LeadStatus, "converted" | "lost">;
    next_follow_up_at?: Date | null;
  },
) {
  await db.transaction(async (tx) => {
    const { lead } = await lockLeadWithStudent(tx, actor, leadId);
    if (lead.status === "converted") fail(409, "该客户已成交转为正式会员");
    if (lead.status === "lost") fail(409, "已流失线索请先重新激活后再记录跟进");

    const now = new Date();
    const nextStatus = input.status ?? (lead.status === "new" ? "contacted" : lead.status);
    const nextIntent = input.intent_level ?? lead.intent_level;
    const nextFollowUpAt = input.next_follow_up_at !== undefined ? input.next_follow_up_at : lead.next_follow_up_at;

    await tx.insert(leadFollowUps).values({
      lead_id: lead.id,
      author_id: actor.id,
      channel: input.channel,
      content: input.content.trim(),
      status_after: nextStatus,
      intent_after: nextIntent,
      next_follow_up_at: input.next_follow_up_at ?? null,
      created_at: now,
    });

    await tx.update(customerLeads).set({
      status: nextStatus,
      intent_level: nextIntent,
      next_follow_up_at: nextFollowUpAt,
      last_follow_up_at: now,
      updated_at: now,
    }).where(eq(customerLeads.id, lead.id));
  });

  return getLeadDetail(actor, leadId);
}

export async function convertLeadToMember(actor: StaffUser, leadId: string) {
  await db.transaction(async (tx) => {
    const { lead, student } = await lockLeadWithStudent(tx, actor, leadId);
    if (student.customer_stage === "member" && lead.status === "converted") {
      return;
    }
    const now = new Date();
    await tx.update(students).set({
      customer_stage: "member",
      converted_at: student.converted_at ?? now,
    }).where(eq(students.id, student.id));

    await tx.update(customerLeads).set({
      status: "converted",
      converted_at: lead.converted_at ?? now,
      lost_at: null,
      lost_reason: null,
      lost_note: null,
      updated_at: now,
    }).where(eq(customerLeads.id, lead.id));

    await tx.insert(leadFollowUps).values({
      lead_id: lead.id,
      author_id: actor.id,
      channel: "in_store",
      content: "确认成交，已转为正式会员",
      status_after: "converted",
      intent_after: lead.intent_level,
      created_at: now,
    });
  });

  return getLeadDetail(actor, leadId);
}

export async function convertMemberToLead(
  actor: StaffUser,
  studentId: string,
  input: {
    source?: LeadSource | null;
    source_detail?: string | null;
    intent_level?: LeadIntent;
    wechat_id?: string | null;
    next_follow_up_at?: Date | null;
    note?: string | null;
  } = {},
) {
  return db.transaction(async (tx) => {
    const student = await lockOwnedStudent(tx, actor, studentId);
    if (student.archived_at) fail(409, "已归档会员不能转入客户跟踪");

    const existingAssessments = await tx.select({
      id: assessments.id,
      kind: assessments.kind,
      input_data: assessments.input_data,
    }).from(assessments).where(eq(assessments.student_id, student.id));

    if (existingAssessments.some((row) => row.kind === "review")) {
      fail(409, "已进入阶段复测的会员不能转回潜客线索");
    }

    const progressRows = await tx.select({ completed_sessions: trainingProgress.completed_sessions })
      .from(trainingProgress)
      .innerJoin(plans, eq(plans.id, trainingProgress.plan_id))
      .where(eq(plans.student_id, student.id));
    if (progressRows.some((row) => row.completed_sessions > 0)) {
      fail(409, "已有正式消课记录的会员不能转回潜客线索");
    }

    const [existingLead] = await tx.select().from(customerLeads).where(eq(customerLeads.student_id, student.id));
    if (student.customer_stage === "lead" && existingLead) {
      return existingLead;
    }

    const wechatId = normalizeWechat(input.wechat_id);
    if (wechatId || student.phone) {
      await checkDuplicateContact(tx, student.owner_id, student.phone, wechatId, existingLead?.id);
    }

    const now = new Date();
    const initialGoals = existingAssessments.find((row) => row.kind === "initial")?.input_data.goals ?? [];

    await tx.update(students).set({
      customer_stage: "lead",
      converted_at: null,
    }).where(eq(students.id, student.id));

    const note = input.note?.trim();
    const [lead] = existingLead
      ? await tx.update(customerLeads).set({
        status: "visited_assessed",
        ...(input.source !== undefined ? { source: input.source } : {}),
        ...(input.source_detail !== undefined ? { source_detail: input.source_detail?.trim() || null } : {}),
        ...(input.intent_level !== undefined ? { intent_level: input.intent_level } : {}),
        ...(input.wechat_id !== undefined ? { wechat_id: wechatId } : {}),
        ...(input.next_follow_up_at !== undefined ? { next_follow_up_at: input.next_follow_up_at } : {}),
        ...(note ? { last_follow_up_at: now } : {}),
        converted_at: null,
        lost_at: null,
        lost_reason: null,
        lost_note: null,
        updated_at: now,
      }).where(eq(customerLeads.id, existingLead.id)).returning()
      : await tx.insert(customerLeads).values({
        student_id: student.id,
        wechat_id: wechatId,
        source: input.source ?? null,
        source_detail: input.source_detail?.trim() || null,
        status: "visited_assessed",
        intent_level: input.intent_level ?? "medium",
        interest_goals: initialGoals,
        next_follow_up_at: input.next_follow_up_at ?? null,
        last_follow_up_at: note ? now : null,
        created_at: now,
        updated_at: now,
      }).returning();

    if (note) {
      await tx.insert(leadFollowUps).values({
        lead_id: lead.id,
        author_id: actor.id,
        channel: "assessment_review",
        content: note,
        status_after: "visited_assessed",
        intent_after: lead.intent_level,
        next_follow_up_at: input.next_follow_up_at ?? null,
        created_at: now,
      });
    }

    return lead;
  });
}

export async function reassignLead(actor: StaffUser, leadId: string, targetTeacherId: string) {
  requireAdmin(actor);
  await db.transaction(async (tx) => {
    const [initial] = await tx.select({ owner_id: students.owner_id }).from(customerLeads)
      .innerJoin(students, eq(students.id, customerLeads.student_id))
      .where(eq(customerLeads.id, leadId));
    if (!initial) fail(404, "潜客线索不存在");
    if (initial.owner_id === targetTeacherId) fail(422, "请选择不同的目标老师");

    // Lock staff_user rows in sorted ID order before locking customer_lead/student (matches transferTeacherStudents).
    const staffIds = [...new Set([initial.owner_id, targetTeacherId])].sort();
    const lockedTeachers = await tx.select({ id: user.id, name: user.name, banned: user.banned }).from(user)
      .where(and(inArray(user.id, staffIds), eq(user.role, "user"))).orderBy(user.id).for("update");
    const target = lockedTeachers.find((item) => item.id === targetTeacherId);
    if (!target) fail(404, "目标老师账户不存在");
    if (target.banned) fail(409, "不能移交给已停用的老师账号");

    const [row] = await tx.select({ lead: customerLeads, student: students }).from(customerLeads)
      .innerJoin(students, eq(students.id, customerLeads.student_id))
      .where(eq(customerLeads.id, leadId)).for("update");
    if (!row) fail(404, "潜客线索不存在");
    if (row.lead.status === "converted" || row.student.customer_stage !== "lead") {
      fail(409, "已成交的正式会员请在「老师列表」中移交学生档案");
    }
    if (row.student.owner_id === targetTeacherId) fail(422, "请选择不同的目标老师");

    const previousTeacher = lockedTeachers.find((item) => item.id === row.student.owner_id);
    await tx.update(students).set({ owner_id: targetTeacherId }).where(eq(students.id, row.student.id));
    await tx.delete(cycleTasks).where(eq(cycleTasks.student_id, row.student.id));

    const now = new Date();
    await tx.update(customerLeads).set({ updated_at: now }).where(eq(customerLeads.id, row.lead.id));
    await tx.insert(leadFollowUps).values({
      lead_id: row.lead.id,
      author_id: actor.id,
      channel: "reassigned",
      content: `管理员将线索由「${previousTeacher?.name ?? "原老师"}」移交至「${target.name}」`,
      status_after: row.lead.status,
      intent_after: row.lead.intent_level,
      created_at: now,
    });
  });

  return getLeadDetail(actor, leadId);
}
