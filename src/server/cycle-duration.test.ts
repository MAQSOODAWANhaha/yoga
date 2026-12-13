import assert from "node:assert/strict";
import { test } from "node:test";
import { explicitClassMinutes } from "./cycle-duration";
import type { CycleGenerationInput } from "./cycle-model";

const input: CycleGenerationInput = {
  assessment_summary: "合成评估",
  observations: [],
  total_sessions: 36,
  weekly_lessons: 2,
  plan: { goals: ["体态调整"], training_directions: [] },
};

test("a fixed class duration can be specified in the plan or in current assessment notes", () => {
  for (const rationale of [
    "每节仅45分钟，前两个阶段不安排手腕支撑。",
    "先练站姿。每周 2 节，每节课 ４５ 分钟，热身 8 分钟。",
    "单课时长为 45 分钟",
    "课长：45分钟；每堂课固定45分钟。",
  ]) {
    assert.equal(explicitClassMinutes({ ...input, plan: { ...input.plan, rationale } }), 45, rationale);
  }
  for (const key of ["feedback", "professional_advice", "restrictions", "precautions"]) {
    assert.equal(explicitClassMinutes({ ...input, [key]: "每节课 50 分钟" }), 50, key);
  }
});

test("a local exercise, a limited period or an uncertain duration cannot set a global class length", () => {
  for (const rationale of [
    "每节课热身 10 分钟，主练 20 分钟，放松 5 分钟。",
    "每节10分钟热身，久坐每45分钟起身。",
    "每周 3 节，居家每次练 20 分钟。",
    "第一阶段每节课45分钟。",
    "前两周，每节45分钟。",
    "每节45分钟，后续延长至60分钟。",
    "每节45分钟或60分钟。",
    "每堂课 45–60 分钟。",
    "每节45分钟左右。",
    "每节课不超过45分钟。",
  ]) {
    assert.equal(explicitClassMinutes({ ...input, plan: { ...input.plan, rationale } }), undefined, rationale);
  }
  assert.equal(explicitClassMinutes({ ...input, history: "每节课45分钟" }), undefined);
  assert.equal(explicitClassMinutes({ ...input, feedback: "每节60分钟", restrictions: "每节45分钟" }), undefined);
});
