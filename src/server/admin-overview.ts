import { desc, eq, isNotNull } from "drizzle-orm";
import type { StaffUser } from "@/lib/contracts";
import { requireAdmin } from "./auth";
import { db } from "./db";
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

export type AdminOverview = {
  kpis: {
    totalStudents: number;
    newThisMonth: number;
    trainingCount: number;
    averageProgress: number | null;
    pendingFollowUp: number;
    pendingPlan: number;
    pendingCapture: number;
    reassessCount: number;
    archivedCount: number;
    activeTeachers: number;
    disabledTeachers: number;
  };
  teachers: {
    id: string;
    name: string;
    email: string;
    loginAlias: string | null;
    banned: boolean;
    studentCount: number;
    trainingCount: number;
    followUpCount: number;
    archivedCount: number;
  }[];
  recentAssessments: {
    id: string;
    studentId: string;
    studentName: string;
    teacherName: string;
    kind: "initial" | "review";
    stage: number;
    completed: boolean;
    createdAt: string;
  }[];
  services: {
    openaiConfigured: boolean;
    openaiModel: string | null;
    openaiSource: "manual" | "env" | "unset";
    rustfsConfigured: boolean;
    rustfsBucket: string | null;
    rustfsSource: "manual" | "env" | "unset";
  };
};

export async function getAdminOverview(actor: StaffUser): Promise<AdminOverview> {
  requireAdmin(actor);
  const [directory, teacherRows, recentRows, settings] = await Promise.all([
    listStudents(actor),
    db.select().from(user).where(eq(user.role, "user")).orderBy(desc(user.createdAt)),
    db.select({
      id: assessments.id,
      studentId: assessments.studentId,
      studentName: students.name,
      teacherName: user.name,
      kind: assessments.kind,
      completed: isNotNull(assessments.result),
      stage: assessments.stage,
      createdAt: assessments.createdAt,
    }).from(assessments)
      .innerJoin(students, eq(students.id, assessments.studentId))
      .innerJoin(user, eq(user.id, students.ownerId))
      .orderBy(desc(assessments.createdAt))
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

  const teacherStats = new Map<string, { studentCount: number; trainingCount: number; followUpCount: number; archivedCount: number }>();
  for (const entry of directory) {
    if (isSameShanghaiMonth(entry.createdAt, now)) newThisMonth++;
    if (entry.status === "training") {
      trainingCount++;
      if (entry.progress) rates.push(entry.progress.completed / entry.progress.total);
    } else if (entry.status === "pending-plan") {
      pendingPlan++;
    } else if (entry.status === "pending-capture") {
      pendingCapture++;
    } else if (entry.status === "reassess") {
      reassessCount++;
    } else if (entry.status === "archived") {
      archivedCount++;
    }

    const current = teacherStats.get(entry.teacherId) ?? { studentCount: 0, trainingCount: 0, followUpCount: 0, archivedCount: 0 };
    current.studentCount++;
    if (entry.status === "training") current.trainingCount++;
    if (entry.status === "pending-plan" || entry.status === "reassess") current.followUpCount++;
    if (entry.status === "archived") current.archivedCount++;
    teacherStats.set(entry.teacherId, current);
  }

  const averageProgress = rates.length
    ? Math.round(rates.reduce((sum, rate) => sum + rate, 0) * 100 / rates.length)
    : null;

  const teachers = teacherRows.map((row) => {
    const stat = teacherStats.get(row.id) ?? { studentCount: 0, trainingCount: 0, followUpCount: 0, archivedCount: 0 };
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      loginAlias: row.loginAlias,
      banned: Boolean(row.banned),
      ...stat,
    };
  });

  const activeTeachers = teachers.filter((t) => !t.banned).length;
  const disabledTeachers = teachers.length - activeTeachers;

  const openaiConfigured = Boolean(
    settings.OPENAI_BASE_URL?.value &&
    settings.OPENAI_MODEL?.value &&
    settings.OPENAI_API_KEY?.configured,
  );
  const rustfsConfigured = Boolean(
    settings.RUSTFS_ENDPOINT?.value &&
    settings.RUSTFS_BUCKET?.value &&
    settings.RUSTFS_ACCESS_KEY_ID?.configured &&
    settings.RUSTFS_SECRET_ACCESS_KEY?.configured,
  );

  return {
    kpis: {
      totalStudents: directory.length,
      newThisMonth,
      trainingCount,
      averageProgress,
      pendingFollowUp: pendingPlan + reassessCount,
      pendingPlan,
      pendingCapture,
      reassessCount,
      archivedCount,
      activeTeachers,
      disabledTeachers,
    },
    teachers,
    recentAssessments: recentRows.map((row) => ({
      ...row,
      completed: Boolean(row.completed),
      createdAt: row.createdAt.toISOString(),
    })),
    services: {
      openaiConfigured,
      openaiModel: settings.OPENAI_MODEL?.value ?? null,
      openaiSource: settings.OPENAI_MODEL?.source ?? "unset",
      rustfsConfigured,
      rustfsBucket: settings.RUSTFS_BUCKET?.value ?? null,
      rustfsSource: settings.RUSTFS_BUCKET?.source ?? "unset",
    },
  };
}
