import { photoViews, type Assessment, type AssessmentInput, type Photo } from "./contracts";
import { bodyReportMetrics } from "./assessment-metrics";

const requiredMeasurements = ["age", "heightCm", "weightKg"] as const;
export const intakeMeasurementLabels = { age: "年龄", heightCm: "身高", weightKg: "体重" };

type IntakeInput = Pick<AssessmentInput, typeof requiredMeasurements[number] | "goals" | "consent">;
type IntakePhoto = Pick<Photo, "view" | "side">;

export function assessmentIntakeProgress(
  kind: Assessment["kind"],
  input: IntakeInput,
  photos: readonly IntakePhoto[],
) {
  const body = kind === "initial" ? bodyReportMetrics(input) : null;
  const missingMeasurements = body ? requiredMeasurements.filter((name) => body[name] === null) : [];
  const needsGoal = kind === "initial" && input.goals.length === 0;
  const needsConsent = !input.consent;
  const missingViews = photoViews.filter((view) =>
    !photos.some((photo) => photo.view === view && (view !== "side" || photo.side === "left" || photo.side === "right")));
  return {
    missingMeasurements,
    needsGoal,
    needsConsent,
    missingViews,
    uploadedCount: photoViews.length - missingViews.length,
    ready: !missingMeasurements.length && !needsGoal && !needsConsent && !missingViews.length,
  };
}
