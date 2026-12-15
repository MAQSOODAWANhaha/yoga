import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregateLeadOverview,
  compareLeadsForDirectory,
  deriveLeadReminderState,
  maskPhone,
  normalizePhone,
  normalizeWechat,
} from "@/lib/leads";

test("deriveLeadReminderState classifies all five reminder tiers and ignores closed leads", () => {
  const now = new Date("2026-12-14T15:00:00+08:00");

  assert.equal(deriveLeadReminderState({
    status: "converted",
    intent_level: "high",
    next_follow_up_at: "2026-12-10T10:00:00+08:00",
    last_follow_up_at: null,
    latest_assessment_completed_at: null,
    created_at: "2026-12-01T10:00:00+08:00",
  }, now), null);

  assert.equal(deriveLeadReminderState({
    status: "lost",
    intent_level: "high",
    next_follow_up_at: "2026-12-10T10:00:00+08:00",
    last_follow_up_at: null,
    latest_assessment_completed_at: null,
    created_at: "2026-12-01T10:00:00+08:00",
  }, now), null);

  // High intent with overdue scheduled timestamp
  assert.equal(deriveLeadReminderState({
    status: "negotiating",
    intent_level: "high",
    next_follow_up_at: "2026-12-14T14:59:00+08:00",
    last_follow_up_at: "2026-12-13T10:00:00+08:00",
    latest_assessment_completed_at: null,
    created_at: "2026-12-10T10:00:00+08:00",
  }, now), "high_overdue");

  // High intent without scheduled timestamp: exactly 48h is not overdue, 48h + 1ms is high_overdue
  assert.equal(deriveLeadReminderState({
    status: "visited_assessed",
    intent_level: "high",
    next_follow_up_at: null,
    last_follow_up_at: null,
    latest_assessment_completed_at: "2026-12-12T15:00:00+08:00",
    created_at: "2026-12-12T14:00:00+08:00",
  }, now), "post_assessment_pending");

  assert.equal(deriveLeadReminderState({
    status: "visited_assessed",
    intent_level: "high",
    next_follow_up_at: null,
    last_follow_up_at: null,
    latest_assessment_completed_at: "2026-12-12T14:59:59.999+08:00",
    created_at: "2026-12-12T13:00:00+08:00",
  }, now), "high_overdue");

  // High intent without scheduled timestamp, within 48h, >24h after assessment without follow-up -> post_assessment_pending
  assert.equal(deriveLeadReminderState({
    status: "visited_assessed",
    intent_level: "high",
    next_follow_up_at: null,
    last_follow_up_at: null,
    latest_assessment_completed_at: "2026-12-13T10:00:00+08:00",
    created_at: "2026-12-13T09:00:00+08:00",
  }, now), "post_assessment_pending");

  // Post-assessment follow-up after assessment completion clears post_assessment_pending
  assert.equal(deriveLeadReminderState({
    status: "visited_assessed",
    intent_level: "high",
    next_follow_up_at: null,
    last_follow_up_at: "2026-12-13T11:00:00+08:00",
    latest_assessment_completed_at: "2026-12-13T10:00:00+08:00",
    created_at: "2026-12-13T09:00:00+08:00",
  }, now), "scheduled");

  // Medium intent overdue
  assert.equal(deriveLeadReminderState({
    status: "contacted",
    intent_level: "medium",
    next_follow_up_at: "2026-12-14T12:00:00+08:00",
    last_follow_up_at: "2026-12-12T12:00:00+08:00",
    latest_assessment_completed_at: null,
    created_at: "2026-12-12T12:00:00+08:00",
  }, now), "overdue");

  // Scheduled later today in Asia/Shanghai
  assert.equal(deriveLeadReminderState({
    status: "contacted",
    intent_level: "high",
    next_follow_up_at: "2026-12-14T20:00:00+08:00",
    last_follow_up_at: "2026-12-13T18:00:00+08:00",
    latest_assessment_completed_at: null,
    created_at: "2026-12-13T18:00:00+08:00",
  }, now), "due_today");

  // Asia/Shanghai midnight boundary: 23:30+08:00 (15:30Z) and 00:10+08:00 (16:10Z) share UTC date, differ in Shanghai
  const shanghaiLateNight = new Date("2026-12-14T23:30:00+08:00");
  assert.equal(deriveLeadReminderState({
    status: "contacted",
    intent_level: "medium",
    next_follow_up_at: "2026-12-15T00:10:00+08:00",
    last_follow_up_at: "2026-12-14T20:00:00+08:00",
    latest_assessment_completed_at: null,
    created_at: "2026-12-14T20:00:00+08:00",
  }, shanghaiLateNight), "scheduled");

  // Future scheduled
  assert.equal(deriveLeadReminderState({
    status: "negotiating",
    intent_level: "medium",
    next_follow_up_at: "2026-12-16T18:00:00+08:00",
    last_follow_up_at: "2026-12-14T14:00:00+08:00",
    latest_assessment_completed_at: "2026-12-13T10:00:00+08:00",
    created_at: "2026-12-13T10:00:00+08:00",
  }, now), "scheduled");
});

test("compareLeadsForDirectory places high_overdue first and closed leads last", () => {
  const ordered = [
    { id: "closed", status: "lost" as const, reminder_state: null, intent_level: "high" as const, updated_at: "2026-12-14T15:00:00Z" },
    { id: "sched", status: "contacted" as const, reminder_state: "scheduled" as const, intent_level: "high" as const, updated_at: "2026-12-14T14:00:00Z" },
    { id: "today-low", status: "contacted" as const, reminder_state: "due_today" as const, intent_level: "low" as const, updated_at: "2026-12-14T15:00:00Z" },
    { id: "today-high", status: "contacted" as const, reminder_state: "due_today" as const, intent_level: "high" as const, updated_at: "2026-12-14T10:00:00Z" },
    { id: "high-overdue", status: "negotiating" as const, reminder_state: "high_overdue" as const, intent_level: "high" as const, updated_at: "2026-12-12T10:00:00Z" },
  ].sort(compareLeadsForDirectory);

  assert.deepEqual(ordered.map((x) => x.id), ["high-overdue", "today-high", "today-low", "sched", "closed"]);
});

test("aggregateLeadOverview computes global active backlog and range-scoped funnel/channels", () => {
  const now = new Date("2026-12-14T15:00:00+08:00");
  const sample = [
    { status: "converted" as const, source: "meituan_dianping" as const, created_at: "2026-12-05T10:00:00+08:00", has_assessment: true, reminder_state: null },
    { status: "visited_assessed" as const, source: "meituan_dianping" as const, created_at: "2026-12-10T10:00:00+08:00", has_assessment: true, reminder_state: "high_overdue" as const },
    { status: "new" as const, source: "xiaohongshu" as const, created_at: "2026-12-12T10:00:00+08:00", has_assessment: false, reminder_state: "due_today" as const },
    // Cross-month active overdue lead stays counted in active/due/high_overdue even in month view
    { status: "negotiating" as const, source: "referral" as const, created_at: "2026-11-20T10:00:00+08:00", has_assessment: true, reminder_state: "high_overdue" as const },
    { status: "converted" as const, source: "referral" as const, created_at: "2026-10-05T10:00:00+08:00", has_assessment: true, reminder_state: null },
  ];

  const month = aggregateLeadOverview(sample, "month", now);
  assert.equal(month.lead_funnel.total_leads, 3);
  assert.equal(month.lead_funnel.active_count, 3);
  assert.equal(month.lead_funnel.due_count, 3);
  assert.equal(month.lead_funnel.high_overdue_count, 2);
  assert.equal(month.lead_funnel.assessed_rate, 67);
  assert.equal(month.lead_funnel.conversion_rate, 33);
  assert.equal(month.lead_sources[0]?.source, "meituan_dianping");
  assert.equal(month.lead_sources[0]?.conversion_rate, 50);

  const last30d = aggregateLeadOverview(sample, "30d", now);
  assert.equal(last30d.lead_funnel.total_leads, 4);

  const all = aggregateLeadOverview(sample, "all", now);
  assert.equal(all.lead_funnel.total_leads, 5);
  assert.equal(all.lead_funnel.conversion_rate, 40);
});

test("phone and wechat normalization helpers mask and clean inputs consistently", () => {
  assert.equal(normalizePhone(" 138-0013 8000 "), "13800138000");
  assert.equal(normalizePhone("   "), null);
  assert.equal(normalizeWechat(" Yoga_Lin "), "yoga_lin");
  assert.equal(normalizeWechat(""), null);
  assert.deepEqual(maskPhone("13800138000"), { phone_last4: "8000", phone_display: "138****8000" });
  assert.deepEqual(maskPhone(null), { phone_last4: null, phone_display: null });
});
