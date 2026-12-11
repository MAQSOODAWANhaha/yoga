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

export function plannedCycleTotal(cycle?: TrainingCycle): number | null {
  if (cycle?.phases.length !== 4) return null;
  const lessons = cycle.phases.map((phase) => phase.lessons);
  if (!lessons.every((count): count is number => typeof count === "number" && Number.isInteger(count) && count > 0)) return null;
  const total = lessons.reduce((sum, count) => sum + count, 0);
  return total >= cycleLessonBounds.min && total <= cycleLessonBounds.max ? total : null;
}

export function completeCycleTotal(cycle?: TrainingCycle, retests?: PlanContent["retests"]): number | null {
  const total = plannedCycleTotal(cycle);
  if (!cycle || total === null || retests?.length !== 3 || retests[2].lesson !== total) return null;
  const hasText = (text?: string) => typeof text === "string" && text.trim().length > 0;
  if (!cycle.phases.every(({ title, guidance, target, milestone, weekly_action, daily_action }) =>
    [title, guidance, target, milestone, weekly_action, daily_action].every(hasText))) return null;
  if (!retests.every(({ lesson, views, focus }, index) =>
    Number.isInteger(lesson) && lesson > (retests[index - 1]?.lesson ?? 0) && hasText(views) && hasText(focus))) return null;
  return total;
}

export function trainingCycleTimeline(cycle: TrainingCycle, total = cycle.recommended_max): CycleTimeline {
  const ends = plannedCycleTotal(cycle) === total
    ? cycle.phases.reduce<number[]>((acc, phase) => [...acc, (acc.at(-1) ?? 0) + (phase.lessons ?? 0)], [])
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
