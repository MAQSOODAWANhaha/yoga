import { and, desc, eq, inArray } from "drizzle-orm";
import { assessmentReportMetrics } from "@/lib/assessment-metrics";
import { photoViews, planSchema, type Photo, type Publication } from "@/lib/contracts";
import type { ReportAssessment, ReportMetricsComparison, ReportPhotoComparison, ReportPlan, ShareView } from "@/lib/report-contracts";
import { cycleLessonBounds, trainingCycleTimeline } from "@/lib/training-cycle";
import { db } from "./db";
import { latestPhotos, previousCompletedAssessment } from "./records";
import { assessments, comments, photos, plans, students, trainingProgress } from "./schema";

type AssessmentRow = typeof assessments.$inferSelect;
type PhotoRow = typeof photos.$inferSelect;

function previewScope(assessment: AssessmentRow): Publication {
  return {
    summary: assessment.publication?.summary ?? assessment.result?.summary ?? null,
    metrics: true,
    photoViews: [...photoViews],
    observations: assessment.result?.observations.map((_, index) => index),
    highlights: true,
    details: true,
  };
}

function projectAssessment(assessment: AssessmentRow, scope: Publication, photoRows: PhotoRow[]): ReportAssessment {
  const { id, kind, stage, createdAt, data, result } = assessment;
  const details = scope.details ? result?.details : undefined;
  return {
    id,
    kind,
    stage,
    createdAt: createdAt.toISOString(),
    metrics: scope.metrics ? assessmentReportMetrics(kind, data) : undefined,
    summary: {
      text: scope.summary,
      grade: details?.grade,
      status: details?.status,
      priority: details?.priority,
      dailyImpact: details?.dailyImpact,
      outlook: details?.outlook,
    },
    findings: (scope.observations ?? []).flatMap((index) => {
      const finding = result?.observations[index];
      if (!finding) return [];
      const { title, text, view, evidence, comparable, impact, source, severity } = finding;
      return [{ title, text, view, evidence, comparable, impact, source, severity: severity ?? null }];
    }),
    highlights: scope.highlights ? result?.highlights ?? [] : [],
    photos: latestPhotos(photoRows).filter((photo) => scope.photoViews.includes(photo.view))
      .map(({ id, view, side, createdAt }): Photo => ({ id, view, side, createdAt: createdAt.toISOString() })),
    photoComparisons: [],
    analysis: details ? { chain: details.chain, causes: details.causes, risks: details.risks } : undefined,
  };
}

/** 上次与本次都公开了身体数据时，给出体重、腰围和 BMI 的上次读数，供报告画对比条 */
function compareMetrics(current: ReportAssessment, previous: ReportAssessment): ReportMetricsComparison | undefined {
  if (!current.metrics || !previous.metrics) return undefined;
  const comparison = {
    previousKind: previous.kind,
    previousDate: previous.createdAt,
    weightKg: current.metrics.weightKg != null ? previous.metrics.weightKg : null,
    waistCm: current.metrics.waistCm != null ? previous.metrics.waistCm : null,
    bmi: current.metrics.bmi ? previous.metrics.bmi?.value ?? null : null,
  };
  return comparison.weightKg != null || comparison.waistCm != null || comparison.bmi != null ? comparison : undefined;
}

function pairPhotos(currentAssessment: ReportAssessment, previousAssessment: ReportAssessment): ReportPhotoComparison[] {
  return currentAssessment.photos.flatMap((current) => {
    if (current.view === "side" && !current.side) return [];
    const previous = previousAssessment.photos.find((photo) => photo.view === current.view && photo.side === current.side);
    if (!previous) return [];
    return [{
      current,
      previous,
      previousKind: previousAssessment.kind,
      currentDate: currentAssessment.createdAt,
      previousDate: previousAssessment.createdAt,
    }];
  });
}

function projectPlan(plan: typeof plans.$inferSelect, plannedTotal: number | undefined): ReportPlan {
  const { id, assessmentId, stage, status, revision, createdAt, publishedAt, content } = plan;
  const { goals, rationale, trainingDirections, expectedAt, nutrition, recovery, cycle, schedule } = content;
  const timelineTotal = plannedTotal !== undefined && plannedTotal >= cycleLessonBounds.min && plannedTotal <= cycleLessonBounds.max
    ? plannedTotal : undefined;
  return {
    id,
    assessmentId,
    stage,
    status,
    revision,
    createdAt: createdAt.toISOString(),
    publishedAt: publishedAt?.toISOString() ?? null,
    content: { goals, rationale, trainingDirections, expectedAt, nutrition, recovery, cycle, schedule },
    timeline: cycle ? trainingCycleTimeline(cycle, timelineTotal) : undefined,
    plannedSessions: timelineTotal ?? null,
  };
}

// Callers check the student share session or the staff member's archive access before loading.
export async function loadReportView(studentId: string, access: { type: "share" } | { type: "preview"; name: string }): Promise<ShareView> {
  const preview = access.type === "preview";
  const [student, savedPlans, assessmentRows, commentRows] = await Promise.all([
    preview ? { name: access.name } : db.select({ name: students.name }).from(students)
      .where(eq(students.id, studentId)).then(([record]) => record),
    db.select().from(plans).where(and(eq(plans.studentId, studentId), preview ? undefined : eq(plans.status, "published")))
      .orderBy(desc(plans.stage), desc(plans.publishedAt), desc(plans.createdAt)),
    db.select().from(assessments).where(eq(assessments.studentId, studentId)).orderBy(desc(assessments.createdAt)),
    db.select().from(comments).where(eq(comments.studentId, studentId)).orderBy(comments.createdAt),
  ]);
  const planRows = savedPlans.flatMap((plan) => {
    const content = planSchema.safeParse(plan.content);
    return content.success ? [{ ...plan, content: content.data }] : [];
  });

  const visibleAssessments = assessmentRows.flatMap((record) => {
    const scope = preview ? previewScope(record) : record.publication;
    return scope ? [{ record, scope }] : [];
  });
  const photoIds = visibleAssessments.filter(({ scope }) => scope.photoViews.length).map(({ record }) => record.id);
  const cyclePlanIds = planRows.filter(({ content }) => content.cycle).map(({ id }) => id);
  const [photoRows, progressRows] = await Promise.all([
    photoIds.length ? db.select().from(photos).where(inArray(photos.assessmentId, photoIds))
      .orderBy(desc(photos.createdAt), desc(photos.id)) : [],
    cyclePlanIds.length ? db.select({ planId: trainingProgress.planId, total: trainingProgress.total }).from(trainingProgress)
      .where(inArray(trainingProgress.planId, cyclePlanIds)) : [],
  ]);
  const photosByAssessment = new Map<string, PhotoRow[]>();
  for (const photo of photoRows) {
    const existing = photosByAssessment.get(photo.assessmentId);
    if (existing) existing.push(photo);
    else photosByAssessment.set(photo.assessmentId, [photo]);
  }

  const projectedAssessments = visibleAssessments.map(({ record, scope }) => ({
    record,
    current: projectAssessment(record, scope, photosByAssessment.get(record.id) ?? []),
  }));
  const assessmentById = new Map(projectedAssessments.map(({ current }) => [current.id, current]));
  const reportAssessments = projectedAssessments.map(({ record, current }) => {
    const previous = previousCompletedAssessment(record, assessmentRows);
    const visiblePrevious = previous && assessmentById.get(previous.id);
    if (!visiblePrevious) return current;
    return {
      ...current,
      comparisonId: visiblePrevious.id,
      photoComparisons: pairPhotos(current, visiblePrevious),
      metricsComparison: compareMetrics(current, visiblePrevious),
    };
  });
  const planIds = new Set(planRows.map(({ id }) => id));
  const planTotals = new Map(progressRows.map(({ planId, total }) => [planId, total]));
  return {
    version: 2,
    name: student?.name ?? "我的训练",
    assessments: reportAssessments,
    plans: planRows.map((plan) => projectPlan(plan, planTotals.get(plan.id))),
    comments: commentRows.flatMap(({ id, targetType, targetId, author, body, createdAt }) => {
      const allowed = targetType === "assessment" ? assessmentById.has(targetId) : targetType === "plan" && planIds.has(targetId);
      return allowed ? [{ id, targetType, targetId, author, body, createdAt: createdAt.toISOString() }] : [];
    }),
  };
}

