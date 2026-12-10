import type { BodyReportMetrics } from "./assessment-metrics";
import type { Assessment, AssessmentResult, Comment, Photo, Plan, PlanContent, postureGrades } from "./contracts";

export type PostureGrade = typeof postureGrades[number];
import type { CycleTimeline } from "./training-cycle";

export type ReportPhotoComparison = {
  current: Photo;
  previous: Photo;
  previousKind: Assessment["kind"];
  currentDate: string;
  previousDate: string;
};

/** 本次与上次已公开身体数据的对比（只列本次也有读数的项） */
export type ReportMetricsComparison = {
  previousKind: Assessment["kind"];
  previousDate: string;
  weightKg: number | null;
  waistCm: number | null;
  bmi: number | null;
};

export type ReportAssessment = {
  id: string;
  kind: Assessment["kind"];
  stage: number;
  createdAt: string;
  metrics?: BodyReportMetrics;
  summary: {
    text: string | null;
    grade?: PostureGrade;
    status?: string;
    priority?: string;
    dailyImpact?: string;
    outlook?: string;
  };
  findings: AssessmentResult["observations"];
  highlights: string[];
  photos: Photo[];
  photoComparisons: ReportPhotoComparison[];
  analysis?: Pick<NonNullable<AssessmentResult["details"]>, "chain" | "causes" | "risks">;
  comparisonId?: string;
  metricsComparison?: ReportMetricsComparison;
};

export type ReportPlanContent = Pick<PlanContent, "goals" | "rationale" | "trainingDirections" | "expectedAt" | "nutrition" | "recovery" | "cycle" | "schedule">;

export type ReportPlan = Pick<Plan, "id" | "assessmentId" | "stage" | "status" | "revision" | "createdAt" | "publishedAt"> & {
  content: ReportPlanContent;
  timeline?: CycleTimeline;
  plannedSessions?: number | null;
};

export type ShareView = {
  version: 2;
  name: string;
  assessments: ReportAssessment[];
  plans: ReportPlan[];
  comments: Comment[];
};
