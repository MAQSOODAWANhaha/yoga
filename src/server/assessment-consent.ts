import type { AssessmentInput } from "@/lib/contracts";

export type StoredAssessmentInput = AssessmentInput & { review_consent_confirmed_at?: string };

export const reviewConsentRequiredMessage = "请先确认学生已同意照片用于本次复测的 AI 分析";

export function hasConfirmedReviewConsent(input: StoredAssessmentInput) {
  return input.consent === true && typeof input.review_consent_confirmed_at === "string"
    && Number.isFinite(Date.parse(input.review_consent_confirmed_at));
}
