import assert from "node:assert/strict";
import { test } from "node:test";
import { assessmentInputSchema, blankAssessment } from "@/lib/contracts";

test("assessment input retains snake_case measurement fields", () => {
  const input = assessmentInputSchema.parse({
    ...blankAssessment,
    height_cm: 165,
    review_weight_kg: 58,
  });

  assert.deepEqual(
    Object.fromEntries(Object.entries(input).filter(([key]) => /height|review.*weight/i.test(key))),
    { height_cm: 165, review_weight_kg: 58 },
  );
});
