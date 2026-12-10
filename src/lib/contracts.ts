import { z } from "zod";
import { cycleLessonBounds } from "./training-cycle";
import { assessmentMeasurementBounds as bounds } from "./assessment-metrics";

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
  heightCm: z.number().min(bounds.heightCm.min).max(bounds.heightCm.max).nullable(),
  weightKg: z.number().min(bounds.weightKg.min).max(bounds.weightKg.max).nullable(),
  waistCm: z.number().min(bounds.waistCm.min).max(bounds.waistCm.max).nullable().optional(),
  /** 阶段复测时本次重新测量的体重与腰围（可选）；与沿用的档案身体信息分开保存，便于对比上次记录 */
  reviewWeightKg: z.number().min(bounds.weightKg.min).max(bounds.weightKg.max).nullable().optional(),
  reviewWaistCm: z.number().min(bounds.waistCm.min).max(bounds.waistCm.max).nullable().optional(),
  goals: goalsSchema,
  experience: optionalText,
  discomfort: optionalText,
  history: optionalText,
  professionalAdvice: optionalText,
  restrictions: optionalText,
  precautions: optionalText,
  dietNotes: optionalText.optional(),
  sleepNotes: optionalText.optional(),
  consent: z.boolean(),
  expectedAt: z.iso.date().nullable(),
  feedback: optionalText,
});

export type AssessmentInput = z.infer<typeof assessmentInputSchema>;

export const blankAssessment: AssessmentInput = {
  age: null,
  gender: null,
  heightCm: null,
  weightKg: null,
  waistCm: null,
  goals: [],
  experience: "",
  discomfort: "",
  history: "",
  professionalAdvice: "",
  restrictions: "",
  precautions: "",
  dietNotes: "",
  sleepNotes: "",
  consent: false,
  expectedAt: null,
  feedback: "",
};

const nutritionSchema = z.object({
  basis: z.string().trim().max(600),
  meals: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    suggestion: z.string().trim().min(1).max(600),
    alternative: z.string().trim().max(400),
  })).min(1).max(8),
  trainingDay: z.string().trim().max(600),
});

const recoverySchema = z.object({
  basis: z.string().trim().max(600),
  steps: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    action: z.string().trim().min(1).max(600),
  })).min(1).max(8),
  review: z.string().trim().max(600),
});

const scheduleLessonSchema = z.object({
  title: z.string().trim().min(1).max(100),
  focus: z.string().trim().min(1).max(600),
  exercises: z.array(z.object({
    name: z.string().trim().min(1).max(150),
    dose: z.string().trim().max(120),
    cue: z.string().trim().max(600),
    alternative: z.string().trim().max(400),
  })).min(1).max(30),
});

export type ScheduleLesson = z.infer<typeof scheduleLessonSchema>;
export const scheduleSchema = z.array(scheduleLessonSchema).min(1).max(24);
export const scheduleRequestSchema = z.object({
  revision: z.number().int().min(1),
  lessonCount: z.number().int().min(1).max(24),
  requestId: z.string().trim().min(1).max(100),
});
export type ScheduleRequest = z.infer<typeof scheduleRequestSchema>;

const trainingCycleSchema = z.object({
  recommendedMin: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  recommendedMax: z.number().int().min(cycleLessonBounds.min).max(cycleLessonBounds.max),
  weeklyLessons: z.number().int().min(1).max(7),
  phases: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    guidance: z.string().trim().min(1).max(600),
    target: z.string().trim().min(1).max(300),
    milestone: z.string().trim().max(200).default(""),
  })).length(4),
}).refine(({ recommendedMin, recommendedMax }) => recommendedMin <= recommendedMax, {
  path: ["recommendedMax"],
  message: "建议课次上限不能小于下限",
});

export const planSchema = z.object({
  goals: goalsSchema.min(1),
  rationale: z.string().trim().max(1000).optional(),
  trainingDirections: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    target: z.string().trim().max(300).optional(),
    guidance: z.string().trim().min(1).max(600),
  })).min(1, "请至少填写一条训练建议").max(6),
  schedule: scheduleSchema.optional(),
  expectedAt: z.iso.date().nullable(),
  cycle: trainingCycleSchema.optional(),
  nutrition: nutritionSchema.optional(),
  recovery: recoverySchema.optional(),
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
  dailyImpact: z.string().trim().max(400),
  outlook: z.string().trim().max(300),
  chain: z.array(assessmentDetailItemSchema).max(6),
  causes: z.array(assessmentDetailItemSchema).max(6),
  risks: z.array(assessmentDetailItemSchema).max(6),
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
  })).max(20),
  reviewNotes: z.array(z.string().trim().max(600)).max(20),
  highlights: z.array(z.string().trim().min(1).max(600)).max(6),
  details: assessmentDetailsSchema.optional(),
});

export type PlanContent = z.infer<typeof planSchema>;

export function courseTitle(title: string) {
  return title.replace(/^第\s*[\d一二三四五六七八九十]+\s*(?:节课|节|课)[\s·•:：|｜、.\-－—]*/u, "").trim();
}

export type AssessmentResult = z.infer<typeof assessmentResultSchema>;

export type Photo = { id: string; view: PhotoView; side: "left" | "right" | null; createdAt: string };
export type AssessmentTask = { id: string; status: "queued" | "running" | "succeeded" | "failed"; error: string | null };
export type ScheduleTask = AssessmentTask & { lessonCount: number; planRevision: number };
export const publicationSchema = z.object({
  summary: z.string().trim().max(4000).nullable(),
  metrics: z.boolean(),
  photoViews: z.array(z.enum(photoViews)).max(3),
  observations: z.array(z.number().int().min(0).max(19)).max(20).optional(),
  highlights: z.boolean().optional(),
  details: z.boolean().optional(),
});
export type Publication = z.infer<typeof publicationSchema>;
export type Assessment = {
  id: string;
  kind: "initial" | "review";
  stage: number;
  data: AssessmentInput;
  photos: Photo[];
  task: AssessmentTask | null;
  result: AssessmentResult | null;
  sourcePlanId: string | null;
  comparisonId: string | null;
  publication: Publication | null;
  createdAt: string;
};
export type Plan = {
  id: string;
  assessmentId: string;
  stage: number;
  status: "draft" | "published";
  revision: number;
  content: PlanContent;
  createdAt: string;
  publishedAt: string | null;
};
export type Share = { token: string; expiresAt: string | null; revokedAt: string | null };
export type Comment = {
  id: string;
  targetType: "plan" | "assessment";
  targetId: string;
  author: "teacher" | "student";
  body: string;
  createdAt: string;
};
export type Student = { id: string; name: string; ownerId: string; createdAt: string };
export type StudentDetail = {
  student: Student;
  assessments: Assessment[];
  plans: Plan[];
  share: Share | null;
  comments: Comment[];
};
export type SettingsField = { value: string | null; source: "manual" | "env" | "unset"; configured: boolean; secret: boolean };
export type SettingsView = Record<string, SettingsField>;
export type ServiceTest = { connected: boolean; available: boolean; elapsedMs: number; message: string };
