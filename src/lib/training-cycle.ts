import type { PlanContent } from "./contracts";

export const cycleLessonBounds = { min: 12, max: 120 } as const;

export type TrainingCycle = NonNullable<PlanContent["cycle"]>;

export type CycleTimeline = {
  total: number;
  weeklyLessons: number;
  estimatedWeeks: number;
  ticks: number[];
  segments: {
    firstLesson: number;
    lastLesson: number;
    lessonCount: number;
    startPercent: number;
    widthPercent: number;
    labelPercent: number;
  }[];
};

export function trainingCycleTimeline(cycle: TrainingCycle, total = cycle.recommendedMax): CycleTimeline {
  const ends = [Math.round(total * 0.19), Math.round(total * 0.565), Math.min(total - 2, Math.round(total * 0.875)), total];
  const segments: CycleTimeline["segments"] = [];
  let labelTotal = 0;
  for (const [index, end] of ends.entries()) {
    const start = ends[index - 1] ?? 0;
    const lessonCount = end - start;
    const widthPercent = lessonCount / total * 100;
    const labelPercent = index === ends.length - 1 ? 100 - labelTotal : Math.round(widthPercent);
    labelTotal += labelPercent;
    segments.push({ firstLesson: start + 1, lastLesson: end, lessonCount, startPercent: start / total * 100, widthPercent, labelPercent });
  }
  return {
    total,
    weeklyLessons: cycle.weeklyLessons,
    estimatedWeeks: Math.ceil(total / cycle.weeklyLessons),
    ticks: [1, Math.round(total / 4), Math.round(total / 2), Math.round(total * 0.75), total],
    segments,
  };
}
