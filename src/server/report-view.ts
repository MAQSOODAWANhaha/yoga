import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { buildReportActionMap, buildReportRetestNodes } from "@/lib/action-map";
import { assessmentReportMetrics } from "@/lib/assessment-metrics";
import type { AssessmentInput, Photo } from "@/lib/contracts";
import type { ReportAssessment, ReportMetricsComparison, ReportPhotoComparison, ReportPlan, ShareView } from "@/lib/report-contracts";
import { cycleLessonBounds, trainingCycleTimeline } from "@/lib/training-cycle";
import { cycleProgressFields, cycleTaskForPlan, cycleTaskSummary } from "./cycle-task";
import { db } from "./db";
import { latestPhotos, previousCompletedAssessment } from "./records";
import { storedPlan } from "./stored-plan";
import { assessments, comments, cycleTasks, photos, plans, students, trainingProgress } from "./schema";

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
    region_checks: result?.region_checks,
    muscle_patterns: result?.muscle_patterns,
    screening_tests: result?.screening_tests,
    goal_advice: result?.goal_advice,
    ...(preview && result?.review_notes?.length ? { review_notes: result.review_notes } : {}),
  };
}

function comparePosture(current: ReportAssessment, previous: ReportAssessment, photos: ReportPhotoComparison[]) {
  const pairs = current.posture_metrics?.flatMap(({ label, unit, view }) => {
    // The public response is keyed by label. Ambiguous readings cannot share one previous value.
    if (current.posture_metrics?.filter((metric) => metric.label === label).length !== 1) return [];
    if (view !== null) {
      if (!photos.some((pair) => pair.current.view === view)) return [];
      if ([current, previous].some((record) =>
        record.findings.some((finding) => finding.view === view && finding.comparable === false))) return [];
    }
    const before = previous.posture_metrics?.filter((metric) =>
      metric.label === label && metric.unit === unit && metric.view === view);
    return before?.length === 1 ? [[label, before[0].value] as const] : [];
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

function projectPlan(plan: typeof plans.$inferSelect, total: number | null, completed: number | null, input: AssessmentInput): ReportPlan {
  const { id, assessment_id: assessmentId, stage, status, revision, created_at: createdAt, published_at: publishedAt } = plan;
  const { content, needs_regeneration: needsRegeneration } = storedPlan(plan, input, total);
  const timeline = content.cycle ? trainingCycleTimeline(content.cycle) : undefined;
  const retestNodes = buildReportRetestNodes(content);
  return {
    id,
    assessment_id: assessmentId,
    stage,
    status,
    revision,
    created_at: createdAt.toISOString(),
    published_at: publishedAt?.toISOString() ?? null,
    content,
    needs_regeneration: needsRegeneration,
    timeline,
    total_sessions: total && total >= cycleLessonBounds.min && total <= cycleLessonBounds.max ? total : null,
    completed_sessions: status === "published" ? completed : null,
    retest_nodes: retestNodes,
    action_map: buildReportActionMap(content, retestNodes),
  };
}

// Callers check the student share session or the staff member's archive access before loading.
export async function loadReportView(studentId: string, access: { type: "share" } | { type: "preview"; name: string }): Promise<ShareView> {
  const preview = access.type === "preview";
  const [student, savedPlans, assessmentRows, commentRows] = await Promise.all([
    preview ? { name: access.name } : db.select({ name: students.name }).from(students)
      .where(eq(students.id, studentId)).then(([record]) => record),
    db.select({
      plan: plans, total: trainingProgress.total_sessions, completed: trainingProgress.completed_sessions,
      ...(preview ? { task: cycleProgressFields } : {}),
    }).from(plans)
      .leftJoin(cycleTasks, preview ? cycleTaskForPlan : sql`false`)
      .leftJoin(trainingProgress, eq(trainingProgress.plan_id, plans.id))
      .where(and(eq(plans.student_id, studentId), preview ? undefined : eq(plans.status, "published")))
      .orderBy(desc(plans.stage), plans.status),
    db.select().from(assessments).where(eq(assessments.student_id, studentId))
      .orderBy(desc(assessments.stage), desc(assessments.kind), desc(assessments.created_at)),
    db.select().from(comments).where(eq(comments.student_id, studentId)).orderBy(comments.created_at),
  ]);
  const visibleAssessments = assessmentRows.filter((record) => record.analysis_result && (preview || record.published_at));
  const assessmentInputs = new Map(visibleAssessments.map(({ id, input_data: input }) => [id, input]));
  const planRows = savedPlans.flatMap(({ plan, total, completed, task }) => {
    const input = assessmentInputs.get(plan.assessment_id);
    if (!input) return [];
    const report = projectPlan(plan, total, completed, input);
    if (preview && task && task.status !== "succeeded" && task.revision === plan.revision) {
      report.cycle_task = cycleTaskSummary(task);
    }
    return [report];
  });
  const photoIds = visibleAssessments.map((record) => record.id);
  const photoRows = photoIds.length ? await db.select().from(photos).where(inArray(photos.assessment_id, photoIds))
    .orderBy(desc(photos.created_at), desc(photos.id)) : [];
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
  const reportAssessments = projectedAssessments.map(({ record, current }) => {
    const previous = previousCompletedAssessment(record, assessmentRows);
    const visiblePrevious = previous && assessmentById.get(previous.id);
    const comparisons = visiblePrevious ? pairPhotos(current, visiblePrevious) : [];
    let metricsComparison: ReportMetricsComparison | undefined;
    if (record.kind === "review" && current.metrics) {
      for (const candidate of projectedAssessments) {
        if (candidate.record.kind !== "initial" && candidate.record.stage >= record.stage) continue;
        if (!candidate.record.published_at) continue;
        metricsComparison = compareMetrics(current, candidate.current);
        if (metricsComparison || candidate.record.kind === "initial") break;
      }
    }
    return {
      ...current,
      ...(visiblePrevious ? {
        comparison_id: visiblePrevious.id,
        photo_comparisons: comparisons,
        posture_comparison: comparePosture(current, visiblePrevious, comparisons),
      } : {}),
      metrics_comparison: metricsComparison,
    };
  });
  const planIds = new Set(planRows.map(({ id }) => id));
  return {
    version: 2,
    name: student?.name ?? "我的训练",
    assessments: reportAssessments,
    plans: planRows,
    comments: commentRows.flatMap(({ id, target_type: targetType, target_id: targetId, author_role: author, body, created_at: createdAt }) => {
      const allowed = targetType === "assessment" ? assessmentById.has(targetId) : targetType === "plan" && planIds.has(targetId);
      return allowed ? [{ id, target_type: targetType, target_id: targetId, author_role: author, body, created_at: createdAt.toISOString() }] : [];
    }),
  };
}

