import { z } from "zod";
import { cycleLessonBounds, sampleClassSchema } from "./training-cycle";
export { cycleLessonBounds };
import { assessmentMeasurementBounds as bounds } from "./assessment-metrics";
import type { CustomerStage, LeadFunnelStats, LeadIntent, LeadReminderState, LeadSource, LeadSourceStat, LeadStatus, OverviewRange } from "./leads";
export type { CustomerStage };

export const photoViews = ["front", "back", "side"] as const;
export const photoLabels = { front: "正面", back: "背面", side: "侧面" } as const;
export const defaultGoals = ["减脂塑形", "体态调整", "康复理疗"] as const;
export type PhotoView = typeof photoViews[number];
export type Role = "admin" | "teacher";

export type StaffUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
};

const optionalText = z.string().trim().max(1600);
const goalsSchema = z.array(z.string().trim().min(1).max(100)).max(12);

export const assessmentInputSchema = z.object({
  age: z.number().int().min(bounds.age.min).max(bounds.age.max).nullable(),
  gender: z.enum(["female", "male"]).nullable().optional(),
  height_cm: z.number().min(bounds.height_cm.min).max(bounds.height_cm.max).nullable(),
  weight_kg: z.number().min(bounds.weight_kg.min).max(bounds.weight_kg.max).nullable(),
  waist_cm: z.number().min(bounds.waist_cm.min).max(bounds.waist_cm.max).nullable().optional(),
  /** 阶段复测时本次重新测量的体重与腰围（可选）；与沿用的档案身体信息分开保存，便于对比上次记录 */
  review_weight_kg: z.number().min(bounds.weight_kg.min).max(bounds.weight_kg.max).nullable().optional(),
  review_waist_cm: z.number().min(bounds.waist_cm.min).max(bounds.waist_cm.max).nullable().optional(),
  goals: goalsSchema,
  experience: optionalText,
  discomfort: optionalText,
  history: optionalText,
  professional_advice: optionalText,
  restrictions: optionalText,
  precautions: optionalText,
  diet_notes: optionalText.optional(),
  sleep_notes: optionalText.optional(),
  consent: z.boolean(),
  expected_at: z.iso.date().nullable(),
  feedback: optionalText,
});

export type AssessmentInput = z.infer<typeof assessmentInputSchema>;

export const blankAssessment: AssessmentInput = {
  age: null,
  gender: null,
  height_cm: null,
  weight_kg: null,
  waist_cm: null,
  goals: [],
  experience: "",
  discomfort: "",
  history: "",
  professional_advice: "",
  restrictions: "",
  precautions: "",
  diet_notes: "",
  sleep_notes: "",
  consent: false,
  expected_at: null,
  feedback: "",
};

const nutritionSchema = z.object({
  basis: z.string().trim().max(600),
  /** v9：每日参考热量（千卡），未成年人或资料不足时缺省 */
  daily_kcal: z.number().int().min(800).max(4000).nullable().optional(),
  /** v9：三大营养素供能占比（蛋白、碳水、脂肪） */
  macros: z.array(z.object({
    label: z.string().trim().min(1).max(20),
    percent: z.number().int().min(5).max(80),
    note: z.string().trim().max(60),
  })).max(3).optional(),
  hydration: z.string().trim().max(120).optional(),
  weight_goal: z.string().trim().max(60).nullable().optional(),
  meals: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    suggestion: z.string().trim().min(1).max(600),
    alternative: z.string().trim().max(400),
  })).min(1).max(8),
  training_day: z.string().trim().max(600),
});

const recoverySchema = z.object({
  basis: z.string().trim().max(600),
  /** v9：建议睡眠时长、推荐睡姿与睡前放松 */
  sleep_hours: z.string().trim().max(40).optional(),
  positions: z.array(z.object({
    title: z.string().trim().min(1).max(40),
    text: z.string().trim().min(1).max(200),
  })).max(3).optional(),
  routine: z.string().trim().max(200).optional(),
  steps: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    action: z.string().trim().min(1).max(600),
  })).min(1).max(8),
  review: z.string().trim().max(600),
});

export const cycleRecommendationSchema = z.object({
  recommended_min: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  recommended_max: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  weekly_lessons: z.number().int().min(1).max(7),
}).refine(({ recommended_min, recommended_max }) => recommended_min <= recommended_max, {
  path: ["recommended_max"],
  message: "建议课次上限不能小于下限",
});

const trainingCycleSchema = z.object({
  recommended_min: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  recommended_max: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  weekly_lessons: z.number().int().min(1).max(7),
  phases: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    lessons: z.number().int().min(1).max(cycleLessonBounds.max),
    guidance: z.string().trim().min(1).max(600),
    target: z.string().trim().min(1).max(300),
    milestone: z.string().trim().min(1).max(200),
    /** v9：本阶段每周与每日的具体行动 */
    weekly_action: z.string().trim().min(1).max(200),
    daily_action: z.string().trim().min(1).max(200),
    sample_class: sampleClassSchema,
  })).length(4),
}).refine(({ recommended_min, recommended_max }) => recommended_min <= recommended_max, {
  path: ["recommended_max"],
  message: "建议课次上限不能小于下限",
});

export const planSchema = z.object({
  goals: goalsSchema.min(1),
  rationale: z.string().trim().max(1000).optional(),
  training_directions: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    target: z.string().trim().max(300).optional(),
    guidance: z.string().trim().min(1).max(600),
  })).min(1, "请至少填写一条训练建议").max(6),
  expected_at: z.iso.date().nullable(),
  cycle_recommendation: cycleRecommendationSchema.optional(),
  cycle: trainingCycleSchema.optional(),
  nutrition: nutritionSchema.optional(),
  recovery: recoverySchema.optional(),
  /** v9：本阶段一句话目标（如「稳腰骶 · 正力线 · BMI 回归 <24」） */
  focus: z.string().trim().max(60).optional(),
  /** 复测节点使用所选周期内的实际课次。 */
  retests: z.array(z.object({
    lesson: z.number().int().min(1).max(120),
    views: z.string().trim().min(1).max(20),
    focus: z.string().trim().min(1).max(200),
  })).length(3).optional(),
});

const assessmentDetailItemSchema = z.object({
  text: z.string().trim().min(1).max(600),
  evidence: z.string().trim().min(1).max(600),
});

export const postureGrades = ["A", "B", "C", "D"] as const;
export const postureGradeLabels = { A: "体态良好", B: "轻度失衡", C: "中度失衡", D: "明显失衡" } as const;
export const observationSeverities = ["mild", "moderate", "marked"] as const;
export const observationSeverityLabels = { mild: "轻度", moderate: "中度", marked: "明显" } as const;

const assessmentDetailsSchema = z.object({
  /** 整体体态等级（v8 起由模型给出，历史记录可能没有） */
  grade: z.enum(postureGrades).optional(),
  status: z.string().trim().max(300),
  priority: z.string().trim().max(300),
  daily_impact: z.string().trim().max(400),
  outlook: z.string().trim().max(300),
  chain: z.array(assessmentDetailItemSchema).max(6),
  causes: z.array(assessmentDetailItemSchema).max(6),
  risks: z.array(assessmentDetailItemSchema).max(6),
  /** v9：不改善风险的行动建议与优先改善顺序 */
  risk_advice: z.string().trim().max(200).optional(),
  priorities: z.array(z.object({
    title: z.string().trim().min(1).max(30),
    note: z.string().trim().max(60),
  })).max(5).optional(),
});

/** v9：照片估算或实测的体态量化指标（非医学测量） */
export const postureMetricSchema = z.object({
  label: z.string().trim().min(1).max(40),
  value: z.number().min(-360).max(360),
  unit: z.string().trim().max(8),
  normal_min: z.number().min(-360).max(360).nullable(),
  normal_max: z.number().min(-360).max(360).nullable(),
  view: z.enum(photoViews).nullable(),
  note: z.string().trim().max(80),
  target: z.string().trim().max(40),
});
export type PostureMetric = z.infer<typeof postureMetricSchema>;

/** v9：照片力线标注，点位为相对照片宽高的百分比 */
export const photoMarkSchema = z.object({
  view: z.enum(photoViews),
  caption: z.string().trim().max(60),
  line: z.boolean(),
  points: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).max(4),
});
export type PhotoMark = z.infer<typeof photoMarkSchema>;

/** v17：逐区体态检查的部位与状态 */
export const bodyRegions = ["head_neck", "shoulder", "trunk", "pelvis", "lower_limb"] as const;
export const bodyRegionLabels = { head_neck: "头颈", shoulder: "肩带", trunk: "脊柱躯干", pelvis: "骨盆", lower_limb: "下肢足部" } as const;
export const regionStatuses = ["aligned", "mild", "marked", "hidden"] as const;
export const regionStatusLabels = { aligned: "排列良好", mild: "轻度偏离", marked: "明显偏离", hidden: "遮挡待现场看" } as const;
export type BodyRegion = typeof bodyRegions[number];
export type RegionStatus = typeof regionStatuses[number];

export const regionCheckSchema = z.object({
  view: z.enum(photoViews),
  region: z.enum(bodyRegions),
  status: z.enum(regionStatuses),
  text: z.string().trim().min(1).max(160),
});
export type RegionCheck = z.infer<typeof regionCheckSchema>;

/**
 * v17：模型在照片上定位的解剖标志，坐标为相对原图左上角的百分比。
 * 正背面的左右按画面左右记录，不代表本人左右。
 */
export const landmarkNames = [
  "ear", "shoulder", "hip", "knee", "ankle",
  "image_left_shoulder", "image_right_shoulder", "image_left_hip", "image_right_hip",
  "neck_base", "gluteal_cleft",
] as const;
export const landmarkConfidences = ["high", "medium", "low"] as const;
export const landmarkSchema = z.object({
  view: z.enum(photoViews),
  name: z.enum(landmarkNames),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  confidence: z.enum(landmarkConfidences),
});
export type Landmark = z.infer<typeof landmarkSchema>;

/** v17：常见肌肉平衡模式的推测，须经现场测试确认 */
export const musclePatternSchema = z.object({
  title: z.string().trim().min(1).max(60),
  likely_tight: z.string().trim().min(1).max(160),
  likely_weak: z.string().trim().min(1).max(160),
  basis: z.string().trim().min(1).max(240),
  confirm_test: z.string().trim().min(1).max(240),
});

/** v17：首课现场功能测试，结果作为复测基线 */
export const screeningTestSchema = z.object({
  name: z.string().trim().min(1).max(40),
  purpose: z.string().trim().min(1).max(160),
  observe: z.string().trim().min(1).max(300),
  record: z.string().trim().min(1).max(160),
});

/** v17：按会员目标给出的专项建议 */
export const goalAdviceSchema = z.object({
  goal: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(400),
});

export const assessmentResultSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  observations: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(1000),
    view: z.enum(photoViews).nullable(),
    evidence: z.string().trim().max(1000),
    comparable: z.boolean().nullable(),
    impact: z.string().trim().max(600).nullable(),
    source: z.enum(["photo", "metric", "reported", "record"]),
    /** 该问题的程度（v8 起由模型给出，证据不足或历史记录为 null/缺省） */
    severity: z.enum(observationSeverities).nullable().optional(),
    /** v9：关键数值（如「14°」「BMI 25.4」）及参考说明 */
    measure: z.string().trim().max(40).nullable().optional(),
    reference: z.string().trim().max(80).nullable().optional(),
  })).max(20),
  review_notes: z.array(z.string().trim().max(600)).max(20),
  highlights: z.array(z.string().trim().min(1).max(600)).max(6),
  details: assessmentDetailsSchema.optional(),
  posture_metrics: z.array(postureMetricSchema).max(10).optional(),
  photo_marks: z.array(photoMarkSchema).max(3).optional(),
  region_checks: z.array(regionCheckSchema).max(15).optional(),
  landmarks: z.array(landmarkSchema).max(24).optional(),
  muscle_patterns: z.array(musclePatternSchema).max(3).optional(),
  screening_tests: z.array(screeningTestSchema).max(6).optional(),
  goal_advice: z.array(goalAdviceSchema).max(4).optional(),
});

export type PlanContent = z.infer<typeof planSchema>;

export type AssessmentResult = z.infer<typeof assessmentResultSchema>;

export type Photo = { id: string; view: PhotoView; side: "left" | "right" | null; created_at: string };
export type CycleTask = {
  id: string;
  request_id: string;
  plan_id: string;
  revision: number;
  total_sessions: number;
  weekly_lessons: number;
  status: "queued" | "running" | "failed" | "succeeded";
  outline_ready: boolean;
  phases: {
    phase: number;
    title: string | null;
    status: "pending" | "running" | "succeeded" | "failed";
  }[];
  error_message: string | null;
  result_plan_id: string | null;
};

export type AssessmentTask = { id: string; status: "queued" | "running" | "succeeded" | "failed"; error_message: string | null };
export type Assessment = {
  id: string;
  kind: "initial" | "review";
  stage: number;
  input_data: AssessmentInput;
  photos: Photo[];
  task: AssessmentTask | null;
  analysis_result: AssessmentResult | null;
  source_plan_id: string | null;
  published: boolean;
  comparison_id: string | null;
  created_at: string;
};
export type Plan = {
  id: string;
  assessment_id: string;
  stage: number;
  status: "draft" | "published";
  revision: number;
  content: PlanContent;
  created_at: string;
  published_at: string | null;
};
export type Share = { token: string; expires_at: string | null; revoked_at: string | null };
export type Comment = {
  id: string;
  target_type: "plan" | "assessment";
  target_id: string;
  author_role: "teacher" | "student";
  body: string;
  created_at: string;
};
export type Student = {
  id: string;
  name: string;
  owner_id: string;
  customer_stage: CustomerStage;
  converted_at: string | null;
  created_at: string;
  archived_at: string | null;
};
export type StudentLeadSummary = {
  id: string;
  status: LeadStatus;
  intent_level: LeadIntent;
  source: LeadSource | null;
  next_follow_up_at: string | null;
  reminder_state: LeadReminderState | null;
};
export type StudentDetail = {
  student: Student;
  lead: StudentLeadSummary | null;
  can_convert_to_lead: boolean;
  assessments: Assessment[];
  plans: Plan[];
  share: Share | null;
  comments: Comment[];
};
export type SettingsField = { value: string | null; source: "manual" | "env" | "unset"; configured: boolean; secret: boolean };
export type SettingsView = Record<string, SettingsField>;
export type ServiceTest = { connected: boolean; available: boolean; elapsed_ms: number; message: string };
export type AdminOverview = {
  range: OverviewRange;
  kpis: {
    total_students: number;
    new_this_month: number;
    training_count: number;
    average_progress: number | null;
    pending_follow_up: number;
    pending_plan: number;
    pending_capture: number;
    reassess_count: number;
    archived_count: number;
    active_teachers: number;
    disabled_teachers: number;
  };
  lead_funnel: LeadFunnelStats;
  lead_sources: LeadSourceStat[];
  teachers: {
    id: string;
    name: string;
    email: string;
    login_alias: string | null;
    banned: boolean;
    student_count: number;
    training_count: number;
    follow_up_count: number;
    archived_count: number;
    active_lead_count: number;
    overdue_lead_count: number;
  }[];
  recent_assessments: {
    id: string;
    student_id: string;
    student_name: string;
    customer_stage: CustomerStage;
    teacher_name: string;
    kind: "initial" | "review";
    stage: number;
    completed: boolean;
    created_at: string;
  }[];
  services: {
    openai_configured: boolean;
    openai_model: string | null;
    openai_source: "manual" | "env" | "unset";
    rustfs_configured: boolean;
    rustfs_bucket: string | null;
    rustfs_source: "manual" | "env" | "unset";
  };
};
