import type { BodyReportMetrics } from "./assessment-metrics";
import type { Assessment, AssessmentResult, Comment, CycleTask, Photo, PhotoMark, Plan, PlanContent, PostureMetric, postureGrades } from "./contracts";

export type PostureGrade = typeof postureGrades[number];
import type { CycleTimeline } from "./training-cycle";

export type ReportPhotoComparison = {
  current: Photo;
  previous: Photo;
  previous_kind: Assessment["kind"];
  current_date: string;
  previous_date: string;
};

/** 本次与上次已公开身体数据的对比（只列本次也有读数的项） */
export type ReportMetricsComparison = {
  previous_kind: Assessment["kind"];
  previous_date: string;
  weight_kg: number | null;
  waist_cm: number | null;
  bmi: number | null;
};

export type ReportAssessment = {
  id: string;
  kind: Assessment["kind"];
  stage: number;
  created_at: string;
  metrics?: BodyReportMetrics;
  summary: {
    text: string | null;
    grade?: PostureGrade;
    status?: string;
    priority?: string;
    daily_impact?: string;
    outlook?: string;
  };
  findings: AssessmentResult["observations"];
  highlights: string[];
  photos: Photo[];
  photo_comparisons: ReportPhotoComparison[];
  analysis?: Pick<NonNullable<AssessmentResult["details"]>, "chain" | "causes" | "risks" | "risk_advice" | "priorities">;
  /** v9：随分析详情发布的体态量化指标与照片标注 */
  posture_metrics?: PostureMetric[];
  photo_marks?: PhotoMark[];
  /** v17：逐区检查、肌肉平衡推测、首课测试与目标专项建议 */
  region_checks?: AssessmentResult["region_checks"];
  muscle_patterns?: AssessmentResult["muscle_patterns"];
  screening_tests?: AssessmentResult["screening_tests"];
  goal_advice?: AssessmentResult["goal_advice"];
  /** 仅工作台报告预览投影的待老师复核提醒，不对学生返回 */
  review_notes?: string[];
  comparison_id?: string;
  metrics_comparison?: ReportMetricsComparison;
  /** 上次已公开的同名体态指标读数（按 label 对应） */
  posture_comparison?: Record<string, number>;
};

export type ReportActionTone = "primary" | "secondary" | "tertiary" | "success";

export type ReportRetestNode = {
  title: string;
  detail: string;
  badge: string;
  tone: "primary" | "secondary" | "success";
};

export type ReportActionEntry = {
  heading: string;
  details: string[];
};

export type ReportActionBranch = {
  tone: ReportActionTone;
  title: string;
  summary: string;
  entries: ReportActionEntry[];
};

export type ReportActionMap = {
  goals_text: string;
  branches: ReportActionBranch[];
};

export type ReportPlanContent = Pick<
  PlanContent,
  "goals" | "rationale" | "training_directions" | "expected_at" | "nutrition" | "recovery" | "cycle_recommendation" | "cycle" | "focus" | "retests"
>;

export type ReportPlan = Pick<Plan, "id" | "assessment_id" | "stage" | "status" | "revision" | "created_at" | "published_at"> & {
  content: ReportPlanContent;
  needs_regeneration: boolean;
  /** 仅员工预览，阶段正文通过全部校验并保存后才进入方案。 */
  cycle_task?: CycleTask;
  timeline?: CycleTimeline;
  total_sessions?: number | null;
  /** 生效方案的累计已完成节数，草案为 null */
  completed_sessions?: number | null;
  retest_nodes: ReportRetestNode[];
  action_map: ReportActionMap;
};

export type ShareView = {
  version: 2;
  name: string;
  assessments: ReportAssessment[];
  plans: ReportPlan[];
  comments: Comment[];
};
