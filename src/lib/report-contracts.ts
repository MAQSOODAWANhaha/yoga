import type { BodyReportMetrics } from "./assessment-metrics";
import type { Assessment, AssessmentResult, Comment, Photo, Plan, PlanContent } from "./contracts";
import type { CycleTimeline } from "./training-cycle";

export type ReportPhotoComparison = {
  current: Photo;
  previous: Photo;
  previousKind: Assessment["kind"];
  currentDate: string;
  previousDate: string;
};

export type ReportAssessment = {
  id: string;
  kind: Assessment["kind"];
  stage: number;
  createdAt: string;
  metrics?: BodyReportMetrics;
  summary: {
    text: string | null;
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
};

export type ReportPlanContent = Pick<PlanContent, "goals" | "rationale" | "trainingDirections" | "expectedAt" | "nutrition" | "recovery" | "cycle" | "schedule">;

export type ReportPlan = Pick<Plan, "id" | "assessmentId" | "stage" | "status" | "revision" | "createdAt" | "publishedAt"> & {
  content: ReportPlanContent;
  timeline?: CycleTimeline;
};

export type ShareView = {
  version: 2;
  name: string;
  assessments: ReportAssessment[];
  plans: ReportPlan[];
  comments: Comment[];
};
