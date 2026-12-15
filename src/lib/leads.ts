import { z } from "zod";

export const customerStages = ["lead", "member"] as const;
export type CustomerStage = typeof customerStages[number];

export const leadStatuses = [
  "new",
  "contacted",
  "visited_assessed",
  "negotiating",
  "converted",
  "lost",
] as const;
export type LeadStatus = typeof leadStatuses[number];

export const leadStatusLabels: Record<LeadStatus, string> = {
  new: "新线索",
  contacted: "已联系 / 约到店",
  visited_assessed: "已到店 / 已评估",
  negotiating: "跟进促单中",
  converted: "已成交",
  lost: "已流失",
};

export const activeLeadStatuses = ["new", "contacted", "visited_assessed", "negotiating"] as const;

export const leadIntents = ["high", "medium", "low"] as const;
export type LeadIntent = typeof leadIntents[number];
export const leadIntentLabels: Record<LeadIntent, string> = {
  high: "高意向",
  medium: "中意向",
  low: "低意向",
};

export const leadSources = [
  "meituan_dianping",
  "xiaohongshu",
  "douyin",
  "referral",
  "walk_in",
  "other",
] as const;
export type LeadSource = typeof leadSources[number];
export const leadSourceLabels: Record<LeadSource, string> = {
  meituan_dianping: "美团 / 点评",
  xiaohongshu: "小红书",
  douyin: "抖音",
  referral: "老客转介绍",
  walk_in: "自然进店",
  other: "其他",
};

export const leadLostReasons = [
  "price",
  "schedule_distance",
  "not_ready",
  "chose_competitor",
  "no_response",
  "other",
] as const;
export type LeadLostReason = typeof leadLostReasons[number];
export const leadLostReasonLabels: Record<LeadLostReason, string> = {
  price: "价格顾虑",
  schedule_distance: "时间或距离不合适",
  not_ready: "暂不需要",
  chose_competitor: "选了别家",
  no_response: "长期失联",
  other: "其他",
};

export const leadFollowUpChannels = [
  "wechat",
  "phone",
  "in_store",
  "assessment_review",
  "reassigned",
  "other",
] as const;
export type LeadFollowUpChannel = typeof leadFollowUpChannels[number];
export const leadFollowUpChannelLabels: Record<LeadFollowUpChannel, string> = {
  wechat: "微信",
  phone: "电话",
  in_store: "到店沟通",
  assessment_review: "评估讲方案",
  reassigned: "线索移交",
  other: "其他",
};

export const teacherFollowUpChannels = [
  "wechat",
  "phone",
  "in_store",
  "assessment_review",
  "other",
] as const;
export type TeacherFollowUpChannel = typeof teacherFollowUpChannels[number];

export const leadReminderStates = [
  "high_overdue",
  "overdue",
  "due_today",
  "post_assessment_pending",
  "scheduled",
] as const;
export type LeadReminderState = typeof leadReminderStates[number];
export const leadReminderLabels: Record<LeadReminderState, string> = {
  high_overdue: "高意向逾期",
  overdue: "已逾期",
  due_today: "今日待跟进",
  post_assessment_pending: "评估后待回访",
  scheduled: "计划中",
};

export const overviewRanges = ["month", "30d", "all"] as const;
export type OverviewRange = typeof overviewRanges[number];
export const overviewRangeLabels: Record<OverviewRange, string> = {
  month: "本月",
  "30d": "近 30 天",
  all: "全部",
};

export const HIGH_INTENT_UNSCHEDULED_MS = 48 * 60 * 60 * 1000;
export const POST_ASSESSMENT_PENDING_MS = 24 * 60 * 60 * 1000;

const shanghaiDayFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function shanghaiDayKey(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return shanghaiDayFormatter.format(date);
}

export function normalizePhone(raw: string | null | undefined) {
  const cleaned = (raw ?? "").trim().replace(/[\s()-]/g, "");
  return cleaned || null;
}

export function normalizeWechat(raw: string | null | undefined) {
  const cleaned = (raw ?? "").trim().toLowerCase();
  return cleaned || null;
}

export function maskPhone(phone: string | null | undefined) {
  if (!phone) return { phone_last4: null, phone_display: null };
  const phoneLast4 = phone.slice(-4);
  const domestic = phone.startsWith("+86") ? phone.slice(3) : phone;
  const prefix = /^1\d{10}$/.test(domestic) ? domestic.slice(0, 3) : "";
  return { phone_last4: phoneLast4, phone_display: `${prefix}****${phoneLast4}` };
}

export function isLeadActiveStatus(status: LeadStatus) {
  return status !== "converted" && status !== "lost";
}

export function isLeadDueReminder(state: LeadReminderState | null | undefined) {
  return state !== null && state !== undefined && state !== "scheduled";
}

export function isLeadOverdueReminder(state: LeadReminderState | null | undefined) {
  return state === "high_overdue" || state === "overdue";
}

export type LeadReminderInput = {
  status: LeadStatus;
  intent_level: LeadIntent;
  next_follow_up_at: Date | string | null;
  last_follow_up_at: Date | string | null;
  latest_assessment_completed_at: Date | string | null;
  created_at: Date | string;
};

function toMillis(value: Date | string | null | undefined) {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function deriveLeadReminderState(input: LeadReminderInput, now = new Date()): LeadReminderState | null {
  if (!isLeadActiveStatus(input.status)) return null;
  const nowMs = now.getTime();
  const nextMs = toMillis(input.next_follow_up_at);
  const lastFollowUpMs = toMillis(input.last_follow_up_at);
  const assessmentCompletedMs = toMillis(input.latest_assessment_completed_at);
  const createdMs = toMillis(input.created_at) ?? nowMs;

  if (input.intent_level === "high") {
    if (nextMs !== null && nextMs <= nowMs) return "high_overdue";
    const anchorMs = lastFollowUpMs ?? assessmentCompletedMs ?? createdMs;
    if (nextMs === null && nowMs - anchorMs > HIGH_INTENT_UNSCHEDULED_MS) return "high_overdue";
  }

  if (nextMs !== null) {
    if (nextMs <= nowMs) return "overdue";
    if (shanghaiDayKey(new Date(nextMs)) === shanghaiDayKey(now)) return "due_today";
  }

  if (
    assessmentCompletedMs !== null
    && nowMs - assessmentCompletedMs > POST_ASSESSMENT_PENDING_MS
    && (lastFollowUpMs === null || lastFollowUpMs < assessmentCompletedMs)
  ) {
    return "post_assessment_pending";
  }

  return "scheduled";
}

const reminderPriority: Record<LeadReminderState, number> = {
  high_overdue: 0,
  overdue: 1,
  due_today: 2,
  post_assessment_pending: 3,
  scheduled: 4,
};

const intentPriority: Record<LeadIntent, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function compareLeadsForDirectory(
  a: { status: LeadStatus; reminder_state: LeadReminderState | null; intent_level: LeadIntent; updated_at: string },
  b: { status: LeadStatus; reminder_state: LeadReminderState | null; intent_level: LeadIntent; updated_at: string },
) {
  const activeA = isLeadActiveStatus(a.status);
  const activeB = isLeadActiveStatus(b.status);
  if (activeA !== activeB) return activeA ? -1 : 1;

  if (activeA && activeB) {
    const remA = a.reminder_state ? reminderPriority[a.reminder_state] : 99;
    const remB = b.reminder_state ? reminderPriority[b.reminder_state] : 99;
    if (remA !== remB) return remA - remB;

    const intentA = intentPriority[a.intent_level];
    const intentB = intentPriority[b.intent_level];
    if (intentA !== intentB) return intentA - intentB;
  }

  return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
}

export type LeadSummaryCounts = {
  active_count: number;
  due_count: number;
  high_overdue_count: number;
  visited_assessed_count: number;
  converted_this_month: number;
  conversion_rate: number | null;
};

export type LeadDirectoryEntry = {
  id: string;
  student_id: string;
  name: string;
  teacher_id: string;
  teacher_name: string;
  phone_last4: string | null;
  phone_display: string | null;
  wechat_id: string | null;
  source: LeadSource | null;
  source_detail: string | null;
  status: LeadStatus;
  intent_level: LeadIntent;
  interest_goals: string[];
  next_follow_up_at: string | null;
  last_follow_up_at: string | null;
  lost_reason: LeadLostReason | null;
  lost_note: string | null;
  converted_at: string | null;
  lost_at: string | null;
  created_at: string;
  updated_at: string;
  reminder_state: LeadReminderState | null;
  assessment_id: string | null;
  assessment_status: "none" | "capturing" | "analyzing" | "failed" | "draft" | "published";
  plan_status: "none" | "draft" | "published";
  latest_follow_up: {
    id: string;
    channel: LeadFollowUpChannel;
    content: string;
    created_at: string;
  } | null;
};

export type LeadListResponse = {
  leads: LeadDirectoryEntry[];
  summary: LeadSummaryCounts;
};

export type LeadFollowUpItem = {
  id: string;
  lead_id: string;
  author_id: string;
  author_name: string;
  channel: LeadFollowUpChannel;
  content: string;
  status_after: LeadStatus | null;
  intent_after: LeadIntent | null;
  next_follow_up_at: string | null;
  created_at: string;
};

export type LeadTimelineEvent = {
  id: string;
  kind: "follow_up" | "assessment_completed" | "plan_published" | "converted";
  title: string;
  detail: string | null;
  channel?: LeadFollowUpChannel;
  author_name?: string | null;
  created_at: string;
};

export type LeadDetailResponse = {
  lead: LeadDirectoryEntry & { phone: string | null };
  follow_ups: LeadFollowUpItem[];
  events: LeadTimelineEvent[];
};

export type LeadReminderSummary = {
  due_count: number;
  high_overdue_count: number;
};

export type LeadFunnelStageCount = {
  status: LeadStatus;
  label: string;
  count: number;
};

export type LeadFunnelStats = {
  total_leads: number;
  active_count: number;
  due_count: number;
  high_overdue_count: number;
  assessed_count: number;
  converted_count: number;
  lost_count: number;
  assessed_rate: number | null;
  conversion_rate: number | null;
  stages: LeadFunnelStageCount[];
};

export type LeadSourceStat = {
  source: LeadSource | "unset";
  label: string;
  total: number;
  converted: number;
  conversion_rate: number | null;
};

export type LeadOverviewInput = {
  status: LeadStatus;
  source: LeadSource | null;
  created_at: string;
  has_assessment: boolean;
  reminder_state: LeadReminderState | null;
};

export function aggregateLeadOverview(
  leads: LeadOverviewInput[],
  range: OverviewRange,
  now = new Date(),
): { lead_funnel: LeadFunnelStats; lead_sources: LeadSourceStat[] } {
  const currentMonth = shanghaiDayKey(now).slice(0, 7);
  const cutoff30d = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  const scoped = leads.filter((lead) => {
    if (range === "all") return true;
    if (range === "month") return shanghaiDayKey(lead.created_at).slice(0, 7) === currentMonth;
    const ms = new Date(lead.created_at).getTime();
    return !Number.isNaN(ms) && ms >= cutoff30d;
  });

  const stageCounts = new Map<LeadStatus, number>(leadStatuses.map((status) => [status, 0]));
  const sourceMap = new Map<LeadSource | "unset", { total: number; converted: number }>();

  let activeCount = 0;
  let dueCount = 0;
  let highOverdueCount = 0;
  for (const lead of leads) {
    if (isLeadActiveStatus(lead.status)) {
      activeCount++;
      if (isLeadDueReminder(lead.reminder_state)) dueCount++;
      if (lead.reminder_state === "high_overdue") highOverdueCount++;
    }
  }

  let assessedCount = 0;
  let convertedCount = 0;
  let lostCount = 0;

  for (const lead of scoped) {
    stageCounts.set(lead.status, (stageCounts.get(lead.status) ?? 0) + 1);
    if (lead.has_assessment || lead.status === "visited_assessed") assessedCount++;
    if (lead.status === "converted") convertedCount++;
    if (lead.status === "lost") lostCount++;

    const srcKey: LeadSource | "unset" = lead.source ?? "unset";
    const src = sourceMap.get(srcKey) ?? { total: 0, converted: 0 };
    src.total++;
    if (lead.status === "converted") src.converted++;
    sourceMap.set(srcKey, src);
  }

  const totalLeads = scoped.length;
  const assessedRate = totalLeads ? Math.round((assessedCount * 100) / totalLeads) : null;
  const conversionRate = totalLeads ? Math.round((convertedCount * 100) / totalLeads) : null;

  const leadSourcesList: LeadSourceStat[] = [...sourceMap.entries()]
    .map(([source, stat]) => ({
      source,
      label: source === "unset" ? "待补来源" : leadSourceLabels[source],
      total: stat.total,
      converted: stat.converted,
      conversion_rate: stat.total ? Math.round((stat.converted * 100) / stat.total) : null,
    }))
    .sort((a, b) => b.total - a.total || b.converted - a.converted);

  return {
    lead_funnel: {
      total_leads: totalLeads,
      active_count: activeCount,
      due_count: dueCount,
      high_overdue_count: highOverdueCount,
      assessed_count: assessedCount,
      converted_count: convertedCount,
      lost_count: lostCount,
      assessed_rate: assessedRate,
      conversion_rate: conversionRate,
      stages: leadStatuses.map((status) => ({
        status,
        label: leadStatusLabels[status],
        count: stageCounts.get(status) ?? 0,
      })),
    },
    lead_sources: leadSourcesList,
  };
}

export const wechatInputSchema = z.string().trim().max(64)
  .transform((value) => value || null)
  .nullable()
  .optional();

export const leadGoalsSchema = z.array(z.string().trim().min(1).max(60)).max(12);
