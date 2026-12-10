import type { AssessmentInput } from "./contracts";

type BodyInput = Pick<AssessmentInput, "age" | "gender" | "heightCm" | "weightKg" | "waistCm">;
type BmiCategory = "underweight" | "normal" | "overweight" | "obesity";

export type BodyReportMetrics = {
  age: number | null;
  gender: NonNullable<BodyInput["gender"]> | null;
  heightCm: number | null;
  weightKg: number | null;
  waistCm: number | null;
  bmi: {
    value: number;
    category: BmiCategory;
    position: number;
    referenceWeightKg: { min: number; max: number };
  } | null;
};

const normalMin = 18.5;
const normalUpperBound = 24;
const obesityMin = 28;

export const assessmentMeasurementBounds = {
  age: { min: 1, max: 120 },
  heightCm: { min: 30, max: 280 },
  weightKg: { min: 2, max: 650 },
  waistCm: { min: 25, max: 300 },
} as const;

function validMeasurement(field: keyof typeof assessmentMeasurementBounds, value: number | null | undefined) {
  const { min, max } = assessmentMeasurementBounds[field];
  return typeof value === "number" && value >= min && value <= max ? value : null;
}

function roundTenths(value: number) {
  return Math.round(value * 10) / 10;
}

function adultBmi(heightCm: number, weightKg: number): NonNullable<BodyReportMetrics["bmi"]> {
  const heightSquared = (heightCm / 100) ** 2;
  const value = roundTenths(weightKg / heightSquared);
  const referenceWeightKg = {
    min: roundTenths(normalMin * heightSquared),
    max: roundTenths(normalUpperBound * heightSquared),
  };
  if (value < normalMin) {
    return { value, category: "underweight", position: 6 + value / normalMin * 25, referenceWeightKg };
  }
  if (value < normalUpperBound) {
    const position = 34 + (value - normalMin) / (normalUpperBound - normalMin) * 32;
    return { value, category: "normal", position, referenceWeightKg };
  }
  const category = value < obesityMin ? "overweight" : "obesity";
  const position = 68 + Math.min((value - normalUpperBound) / 11, 1) * 25;
  return { value, category, position, referenceWeightKg };
}

export function bodyReportMetrics(input: Partial<BodyInput>): BodyReportMetrics {
  const age = Number.isInteger(input.age) ? validMeasurement("age", input.age) : null;
  const gender = input.gender === "female" || input.gender === "male" ? input.gender : null;
  const heightCm = validMeasurement("heightCm", input.heightCm);
  const weightKg = validMeasurement("weightKg", input.weightKg);
  const waistCm = validMeasurement("waistCm", input.waistCm);
  const bmi = age !== null && age >= 18 && heightCm !== null && weightKg !== null ? adultBmi(heightCm, weightKg) : null;
  return { age, gender, heightCm, weightKg, waistCm, bmi };
}

type AssessmentMetricInput = Partial<BodyInput> & Pick<Partial<AssessmentInput>, "reviewWeightKg" | "reviewWaistCm">;

/** 阶段复测是否录入了本次重新测量的体重或腰围 */
export function hasReviewMeasurements(input: AssessmentMetricInput) {
  return input.reviewWeightKg != null || input.reviewWaistCm != null;
}

/**
 * 报告中的身体数据：初评使用录入值；阶段复测只有录入了本次实测时才显示，
 * 身高、年龄、性别沿用档案，体重与腰围使用本次实测值（未测的项为空）。
 */
export function assessmentReportMetrics(kind: "initial" | "review", input: AssessmentMetricInput): BodyReportMetrics | undefined {
  if (kind === "initial") return bodyReportMetrics(input);
  if (!hasReviewMeasurements(input)) return undefined;
  return bodyReportMetrics({ ...input, weightKg: input.reviewWeightKg ?? null, waistCm: input.reviewWaistCm ?? null });
}
