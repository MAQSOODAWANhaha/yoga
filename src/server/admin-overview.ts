import { desc, eq, isNotNull } from "drizzle-orm";
import type { AdminOverview, StaffUser } from "@/lib/contracts";
import { aggregateLeadOverview, isLeadActiveStatus, isLeadOverdueReminder, type OverviewRange } from "@/lib/leads";
import { requireAdmin } from "./auth";
import { db } from "./db";
import { listLeadOverviewRows } from "./leads";
import { assessments, students, user } from "./schema";
import { getSettingsView } from "./settings";
import { listStudents } from "./student-directory";

const monthFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
});

export function isSameShanghaiMonth(isoDate: string, now = new Date()) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return false;
  return monthFormatter.format(date) === monthFormatter.format(now);
}

export type { AdminOverview };

export async function getAdminOverview(actor: StaffUser, range: OverviewRange = "month"): Promise<AdminOverview> {
  requireAdmin(actor);
  const [directory, leadRows, teacherRows, recentRows, settings] = await Promise.all([
    listStudents(actor),
    listLeadOverviewRows(actor),
    db.select().from(user).where(eq(user.role, "user")).orderBy(desc(user.createdAt)),
    db.select({
      id: assessments.id,
      student_id: assessments.student_id,
      student_name: students.name,
      customer_stage: students.customer_stage,
      teacher_name: user.name,
      kind: assessments.kind,
      completed: isNotNull(assessments.analysis_result),
      stage: assessments.stage,
      created_at: assessments.created_at,
    }).from(assessments)
      .innerJoin(students, eq(students.id, assessments.student_id))
      .innerJoin(user, eq(user.id, students.owner_id))
      .orderBy(desc(assessments.created_at))
      .limit(8),
    getSettingsView(),
  ]);

  const now = new Date();
  let newThisMonth = 0;
  let trainingCount = 0;
  let pendingPlan = 0;
  let pendingCapture = 0;
  let reassessCount = 0;
  let archivedCount = 0;
  const rates: number[] = [];

  const teacherStats = new Map<string, {
    student_count: number;
    training_count: number;
    follow_up_count: number;
    archived_count: number;
    active_lead_count: number;
    overdue_lead_count: number;
  }>();
  for (const entry of directory) {
    if (isSameShanghaiMonth(entry.created_at, now)) newThisMonth++;
    if (entry.status === "training") {
      trainingCount++;
      if (entry.progress) rates.push(entry.progress.completed_sessions / entry.progress.total_sessions);
    } else if (entry.status === "pending-plan") {
      pendingPlan++;
    } else if (entry.status === "pending-capture") {
      pendingCapture++;
    } else if (entry.status === "reassess") {
      reassessCount++;
    } else if (entry.status === "archived") {
      archivedCount++;
    }

    const current = teacherStats.get(entry.teacher_id) ?? {
      student_count: 0, training_count: 0, follow_up_count: 0, archived_count: 0, active_lead_count: 0, overdue_lead_count: 0,
    };
    current.student_count++;
    if (entry.status === "training") current.training_count++;
    if (entry.status === "pending-plan" || entry.status === "reassess") current.follow_up_count++;
    if (entry.status === "archived") current.archived_count++;
    teacherStats.set(entry.teacher_id, current);
  }

  for (const lead of leadRows) {
    if (!isLeadActiveStatus(lead.status)) continue;
    const current = teacherStats.get(lead.teacher_id) ?? {
      student_count: 0, training_count: 0, follow_up_count: 0, archived_count: 0, active_lead_count: 0, overdue_lead_count: 0,
    };
    current.active_lead_count++;
    if (isLeadOverdueReminder(lead.reminder_state)) current.overdue_lead_count++;
    teacherStats.set(lead.teacher_id, current);
  }

  const { lead_funnel: leadFunnel, lead_sources: leadSources } = aggregateLeadOverview(leadRows, range, now);

  const averageProgress = rates.length
    ? Math.round(rates.reduce((sum, rate) => sum + rate, 0) * 100 / rates.length)
    : null;

  const teachers = teacherRows.map((row) => {
    const stat = teacherStats.get(row.id) ?? {
      student_count: 0, training_count: 0, follow_up_count: 0, archived_count: 0, active_lead_count: 0, overdue_lead_count: 0,
    };
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      login_alias: row.login_alias,
      banned: Boolean(row.banned),
      ...stat,
    };
  });

  const activeTeachers = teachers.filter((t) => !t.banned).length;
  const disabledTeachers = teachers.length - activeTeachers;

  const openaiConfigured = Boolean(
    settings.openai_base_url?.value &&
    settings.openai_model?.value &&
    settings.openai_api_key?.configured,
  );
  const rustfsConfigured = Boolean(
    settings.rustfs_endpoint?.value &&
    settings.rustfs_bucket?.value &&
    settings.rustfs_access_key_id?.configured &&
    settings.rustfs_secret_access_key?.configured,
  );

  return {
    range,
    kpis: {
      total_students: directory.length,
      new_this_month: newThisMonth,
      training_count: trainingCount,
      average_progress: averageProgress,
      pending_follow_up: pendingPlan + reassessCount,
      pending_plan: pendingPlan,
      pending_capture: pendingCapture,
      reassess_count: reassessCount,
      archived_count: archivedCount,
      active_teachers: activeTeachers,
      disabled_teachers: disabledTeachers,
    },
    lead_funnel: leadFunnel,
    lead_sources: leadSources,
    teachers,
    recent_assessments: recentRows.map((row) => ({
      ...row,
      completed: Boolean(row.completed),
      created_at: row.created_at.toISOString(),
    })),
    services: {
      openai_configured: openaiConfigured,
      openai_model: settings.openai_model?.value ?? null,
      openai_source: settings.openai_model?.source ?? "unset",
      rustfs_configured: rustfsConfigured,
      rustfs_bucket: settings.rustfs_bucket?.value ?? null,
      rustfs_source: settings.rustfs_bucket?.source ?? "unset",
    },
  };
}
