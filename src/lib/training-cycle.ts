import type { PlanContent } from "./contracts";

export const cycleLessonBounds = { min: 12, max: 120 } as const;

export type TrainingCycle = NonNullable<PlanContent["cycle"]>;

export type CycleTimeline = {
  total_sessions: number;
  weekly_lessons: number;
  estimated_weeks: number;
  ticks: number[];
  segments: {
    first_lesson: number;
    last_lesson: number;
    lesson_count: number;
    start_percent: number;
    width_percent: number;
    label_percent: number;
  }[];
};

export function trainingCycleTimeline(cycle: TrainingCycle, total = cycle.recommended_max): CycleTimeline {
  const aiLessons = cycle.phases.map((phase) => phase.lessons);
  const validAiSplit = aiLessons.every((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1)
    && aiLessons.reduce((sum, n) => sum + n, 0) === total;

  const ends = validAiSplit
    ? aiLessons.reduce<number[]>((acc, count) => [...acc, (acc.at(-1) ?? 0) + count], [])
    : [Math.round(total * 0.19), Math.round(total * 0.565), Math.min(total - 2, Math.round(total * 0.875)), total];

  const segments: CycleTimeline["segments"] = [];
  let labelTotal = 0;
  for (const [index, end] of ends.entries()) {
    const start = ends[index - 1] ?? 0;
    const lessonCount = end - start;
    const widthPercent = lessonCount / total * 100;
    const labelPercent = index === ends.length - 1 ? 100 - labelTotal : Math.round(widthPercent);
    labelTotal += labelPercent;
    segments.push({
      first_lesson: start + 1,
      last_lesson: end,
      lesson_count: lessonCount,
      start_percent: start / total * 100,
      width_percent: widthPercent,
      label_percent: labelPercent,
    });
  }
  return {
    total_sessions: total,
    weekly_lessons: cycle.weekly_lessons,
    estimated_weeks: Math.ceil(total / cycle.weekly_lessons),
    ticks: [1, Math.round(total / 4), Math.round(total / 2), Math.round(total * 0.75), total],
    segments,
  };
}
