import { and, desc, eq, inArray } from "drizzle-orm";
import { buildReportActionMap, buildReportRetestNodes } from "@/lib/action-map";
import { assessmentReportMetrics } from "@/lib/assessment-metrics";
import { planSchema, type AssessmentInput, type Photo } from "@/lib/contracts";
import type { ReportAssessment, ReportMetricsComparison, ReportPhotoComparison, ReportPlan, ShareView } from "@/lib/report-contracts";
import { completeCycleTotal, cycleLessonBounds, trainingCycleTimeline } from "@/lib/training-cycle";
import { db } from "./db";
import { latestPhotos, previousCompletedAssessment } from "./records";
import { nutritionForAssessment } from "./plan-nutrition";
import { assessments, comments, photos, plans, students, trainingProgress } from "./schema";

type AssessmentRow = typeof assessments.$inferSelect;
type PhotoRow = typeof photos.$inferSelect;

function projectAssessment(
  assessment: AssessmentRow,
  photoRows: PhotoRow[],
  preview: boolean,
): ReportAssessment {
  const { id, kind, stage, created_at: createdAt, input_data: data, analysis_result: result } = assessment;
  const details = result?.details;
  return {
    id,
    kind,
    stage,
    created_at: createdAt.toISOString(),
    metrics: assessmentReportMetrics(kind, data),
    summary: {
      text: result?.summary ?? null,
      grade: details?.grade,
      status: details?.status,
      priority: details?.priority,
      daily_impact: details?.daily_impact,
      outlook: details?.outlook,
    },
    findings: (result?.observations ?? []).map((finding) => {
      const { title, text, view, evidence, comparable, impact, source, severity, measure, reference } = finding;
      return { title, text, view, evidence, comparable, impact, source, severity: severity ?? null, measure: measure || null, reference: reference || null };
    }),
    highlights: result?.highlights ?? [],
    photos: latestPhotos(photoRows)
      .map(({ id, view, side, created_at: createdAt }): Photo => ({ id, view, side, created_at: createdAt.toISOString() })),
    photo_comparisons: [],
    analysis: details ? {
      chain: details.chain, causes: details.causes, risks: details.risks, risk_advice: details.risk_advice, priorities: details.priorities,
    } : undefined,
    posture_metrics: result?.posture_metrics,
    photo_marks: result?.photo_marks,
    ...(preview && result?.review_notes?.length ? { review_notes: result.review_notes } : {}),
  };
}

function comparePosture(current: ReportAssessment, previous: ReportAssessment) {
  const before = new Map(previous.posture_metrics?.map(({ label, unit, value }) => [`${label}|${unit}`, value]));
  const pairs = current.posture_metrics?.flatMap(({ label, unit }) => {
    const value = before.get(`${label}|${unit}`);
    return value === undefined ? [] : [[label, value] as const];
  }) ?? [];
  return pairs.length ? Object.fromEntries(pairs) : undefined;
}

/** 上次与本次都公开了身体数据时，给出体重、腰围和 BMI 的上次读数，供报告画对比条 */
function compareMetrics(current: ReportAssessment, previous: ReportAssessment): ReportMetricsComparison | undefined {
  if (!current.metrics || !previous.metrics) return undefined;
  const comparison = {
    previous_kind: previous.kind,
    previous_date: previous.created_at,
    weight_kg: current.metrics.weight_kg != null ? previous.metrics.weight_kg : null,
    waist_cm: current.metrics.waist_cm != null ? previous.metrics.waist_cm : null,
    bmi: current.metrics.bmi ? previous.metrics.bmi?.value ?? null : null,
  };
  return comparison.weight_kg != null || comparison.waist_cm != null || comparison.bmi != null ? comparison : undefined;
}

function pairPhotos(currentAssessment: ReportAssessment, previousAssessment: ReportAssessment): ReportPhotoComparison[] {
  return currentAssessment.photos.flatMap((current) => {
    if (current.view === "side" && !current.side) return [];
    const previous = previousAssessment.photos.find((photo) => photo.view === current.view && photo.side === current.side);
    if (!previous) return [];
    return [{
      current,
      previous,
      previous_kind: previousAssessment.kind,
      current_date: currentAssessment.created_at,
      previous_date: previousAssessment.created_at,
    }];
  });
}

function projectPlan(plan: typeof plans.$inferSelect, plannedTotal: number | undefined, assessmentInput: AssessmentInput | undefined): ReportPlan {
  const { id, assessment_id: assessmentId, stage, status, revision, created_at: createdAt, published_at: publishedAt, content } = plan;
  const { goals, rationale, training_directions: trainingDirections, expected_at: expectedAt, nutrition, recovery, cycle_recommendation: cycleRecommendation, cycle, focus, retests } = content;
  const timelineTotal = plannedTotal !== undefined && plannedTotal >= cycleLessonBounds.min && plannedTotal <= cycleLessonBounds.max
    ? plannedTotal : undefined;
  const savedCycle = status === "published" || completeCycleTotal(cycle, retests) === timelineTotal ? cycle : undefined;
  const projectedContent = {
    goals, rationale, training_directions: trainingDirections, expected_at: expectedAt,
    nutrition: assessmentInput ? nutritionForAssessment(nutrition, assessmentInput) : undefined,
    recovery, cycle_recommendation: cycleRecommendation ?? (!savedCycle ? cycle : undefined),
    cycle: savedCycle, focus, retests: savedCycle ? retests : undefined,
  };
  const timeline = savedCycle ? trainingCycleTimeline(savedCycle, timelineTotal) : undefined;
  const retestNodes = buildReportRetestNodes(projectedContent, timeline);
  const actionMap = buildReportActionMap(projectedContent, retestNodes);
  return {
    id,
    assessment_id: assessmentId,
    stage,
    status,
    revision,
    created_at: createdAt.toISOString(),
    published_at: publishedAt?.toISOString() ?? null,
    content: projectedContent,
    timeline,
    total_sessions: savedCycle ? timelineTotal ?? null : null,
    retest_nodes: retestNodes,
    action_map: actionMap,
  };
}

// Callers check the student share session or the staff member's archive access before loading.
export async function loadReportView(studentId: string, access: { type: "share" } | { type: "preview"; name: string }): Promise<ShareView> {
  const preview = access.type === "preview";
  const [student, savedPlans, assessmentRows, commentRows] = await Promise.all([
    preview ? { name: access.name } : db.select({ name: students.name }).from(students)
      .where(eq(students.id, studentId)).then(([record]) => record),
    db.select().from(plans).where(and(eq(plans.student_id, studentId), preview ? undefined : eq(plans.status, "published")))
      .orderBy(desc(plans.stage), desc(plans.published_at), desc(plans.created_at), desc(plans.id)),
    db.select().from(assessments).where(eq(assessments.student_id, studentId)).orderBy(desc(assessments.created_at)),
    db.select().from(comments).where(eq(comments.student_id, studentId)).orderBy(comments.created_at),
  ]);
  const parsedPlans = savedPlans.flatMap((plan) => {
    const content = planSchema.safeParse(plan.content);
    if (!content.success) {
      console.warn("Skipped invalid plan in report view", {
        plan_id: plan.id,
        assessment_id: plan.assessment_id,
        issues: content.error.issues.map((issue) => issue.path.join(".")),
      });
      return [];
    }
    return [{ ...plan, content: content.data }];
  });

  const publishedAssessmentIds = new Set(
    parsedPlans.filter((plan) => plan.status === "published").map((plan) => plan.assessment_id),
  );
  const visibleAssessments = preview
    ? assessmentRows.filter((record) => Boolean(record.analysis_result))
    : assessmentRows.filter((record) => Boolean(record.analysis_result) && publishedAssessmentIds.has(record.id));
  const visibleAssessmentIds = new Set(visibleAssessments.map((record) => record.id));
  const planRows = parsedPlans.filter((plan) => plan.status === "published" || visibleAssessmentIds.has(plan.assessment_id));
  const photoIds = visibleAssessments.map((record) => record.id);
  const cyclePlanIds = planRows.filter(({ content }) => content.cycle).map(({ id }) => id);
  const [photoRows, progressRows] = await Promise.all([
    photoIds.length ? db.select().from(photos).where(inArray(photos.assessment_id, photoIds))
      .orderBy(desc(photos.created_at), desc(photos.id)) : [],
    cyclePlanIds.length ? db.select({ plan_id: trainingProgress.plan_id, total_sessions: trainingProgress.total_sessions }).from(trainingProgress)
      .where(inArray(trainingProgress.plan_id, cyclePlanIds)) : [],
  ]);
  const photosByAssessment = new Map<string, PhotoRow[]>();
  for (const photo of photoRows) {
    const existing = photosByAssessment.get(photo.assessment_id);
    if (existing) existing.push(photo);
    else photosByAssessment.set(photo.assessment_id, [photo]);
  }

  const projectedAssessments = visibleAssessments.map((record) => ({
    record,
    current: projectAssessment(record, photosByAssessment.get(record.id) ?? [], preview),
  }));
  const assessmentById = new Map(projectedAssessments.map(({ current }) => [current.id, current]));
  const assessmentInputs = new Map(assessmentRows.map(({ id, input_data: input }) => [id, input]));
  const reportAssessments = projectedAssessments.map(({ record, current }) => {
    const previous = previousCompletedAssessment(record, assessmentRows);
    const visiblePrevious = previous && assessmentById.get(previous.id);
    let metricsComparison: ReportMetricsComparison | undefined;
    if (record.kind === "review" && current.metrics) {
      for (const candidate of projectedAssessments) {
        if (candidate.record.kind !== "initial" && candidate.record.stage >= record.stage) continue;
        if (!publishedAssessmentIds.has(candidate.current.id)) continue;
        metricsComparison = compareMetrics(current, candidate.current);
        if (metricsComparison) break;
      }
    }
    return {
      ...current,
      ...(visiblePrevious ? {
        comparison_id: visiblePrevious.id,
        photo_comparisons: pairPhotos(current, visiblePrevious),
        posture_comparison: comparePosture(current, visiblePrevious),
      } : {}),
      metrics_comparison: metricsComparison,
    };
  });
  const planIds = new Set(planRows.map(({ id }) => id));
  const planTotals = new Map(progressRows.map(({ plan_id: planId, total_sessions: total }) => [planId, total]));
  return {
    version: 2,
    name: student?.name ?? "我的训练",
    assessments: reportAssessments,
    plans: planRows.map((plan) => projectPlan(plan, planTotals.get(plan.id), assessmentInputs.get(plan.assessment_id))),
    comments: commentRows.flatMap(({ id, target_type: targetType, target_id: targetId, author_role: author, body, created_at: createdAt }) => {
      const allowed = targetType === "assessment" ? assessmentById.has(targetId) : targetType === "plan" && planIds.has(targetId);
      return allowed ? [{ id, target_type: targetType, target_id: targetId, author_role: author, body, created_at: createdAt.toISOString() }] : [];
    }),
  };
}

