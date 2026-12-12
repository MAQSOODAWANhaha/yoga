import { cycleRecommendationSchema, planSchema, type AssessmentInput, type PlanContent } from "@/lib/contracts";
import { completeCycleTotal } from "@/lib/training-cycle";
import { nutritionForAssessment } from "./plan-nutrition";
import type { plans } from "./schema";

type StoredPlan = Pick<typeof plans.$inferSelect, "content" | "status">;

/** Only intact, current fields may be reused as inputs. Never reconstruct missing classes. */
export function planningContext(content: PlanContent, input: AssessmentInput): PlanContent {
  const fields = planSchema.shape;
  return {
    goals: fields.goals.safeParse(content?.goals).data ?? input.goals,
    training_directions: fields.training_directions.safeParse(content?.training_directions).data ?? [],
    rationale: fields.rationale.safeParse(content?.rationale).data,
    focus: fields.focus.safeParse(content?.focus).data,
    expected_at: fields.expected_at.safeParse(content?.expected_at).data ?? null,
    nutrition: nutritionForAssessment(fields.nutrition.safeParse(content?.nutrition).data, input),
    recovery: fields.recovery.safeParse(content?.recovery).data,
    cycle_recommendation: cycleRecommendationSchema.safeParse(content?.cycle_recommendation).data
      ?? cycleRecommendationSchema.safeParse(content?.cycle).data,
  };
}

export function storedPlan(plan: StoredPlan, input: AssessmentInput, total: number | null) {
  const parsed = planSchema.safeParse(plan.content);
  const content = parsed.data;
  if (content && total !== null && completeCycleTotal(content.cycle, content.retests) === total) {
    return {
      content: { ...content, nutrition: nutritionForAssessment(content.nutrition, input) },
      needs_regeneration: false,
    };
  }
  return {
    content: planningContext(plan.content, input),
    needs_regeneration: plan.status === "published" || !content || total !== null || !!(content.cycle || content.retests),
  };
}
