import assert from "node:assert/strict";
import { test } from "node:test";
import { reusableCyclePhases } from "./cycle-failure";
import type { CyclePhaseDetail } from "./cycle-model";

function checkpoint(phase: number, practice: string): CyclePhaseDetail {
  return {
    phase, guidance: "保持呼吸", weekly_action: "每周复核", daily_action: "每日温习",
    sample_class: {
      duration_minutes: 40,
      blocks: ["自然呼吸", practice, "垫上交替滑腿", "放松"].map((instruction) => ({
        title: instruction, minutes: 10, instruction,
      })),
      simplification: "减小幅度", progression: "呼吸顺畅后再增加次数",
    },
  };
}

test("an interruption after four replies keeps only the earliest phase of a repeated practice", () => {
  const first = checkpoint(1, "山式抬臂三次");
  const second = checkpoint(2, "山式抬臂5次");
  const third = checkpoint(3, "浅椅子式");
  const fourth = checkpoint(4, "战士二式");
  assert.deepEqual(reusableCyclePhases([second, fourth, third, first]), {
    phase_details: [first, third, fourth], failed_phases: [2],
  });
});

test("retry uses phase numbers even with gaps and a rejected checkpoint", () => {
  const second = checkpoint(2, "浅椅子式");
  const fourth = checkpoint(4, "浅椅子式");
  assert.deepEqual(reusableCyclePhases([fourth, second]), { phase_details: [second], failed_phases: [1, 3, 4] });
  assert.deepEqual(reusableCyclePhases([fourth, second], [2]), { phase_details: [fourth], failed_phases: [1, 2, 3] });
});

test("a failed save can reuse all four valid classes without calling the model again", () => {
  const details = ["山式", "浅椅子式", "战士二式", "树式"].map((practice, i) => checkpoint(i + 1, practice));
  assert.deepEqual(reusableCyclePhases([...details].reverse()), { phase_details: details, failed_phases: [] });
});
