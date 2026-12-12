import { z } from "zod";
import type { PlanContent } from "./contracts";

export const cycleLessonBounds = { min: 12, max: 120 } as const;

export const sampleClassSchema = z.strictObject({
  duration_minutes: z.number().int().positive(),
  blocks: z.array(z.strictObject({
    title: z.string().trim().min(1).max(40),
    minutes: z.number().int().positive(),
    instruction: z.string().trim().min(1).max(240),
  })).min(4).max(6),
  simplification: z.string().trim().min(1).max(240),
  progression: z.string().trim().min(1).max(240),
}).refine(
  ({ duration_minutes, blocks }) => blocks.reduce((minutes, block) => minutes + block.minutes, 0) === duration_minutes,
  { message: "代表课各环节时长合计须等于单课时长" },
);

export type TrainingCycle = NonNullable<PlanContent["cycle"]>;

export type CycleTimeline = {
  total_sessions: number;
  weekly_lessons: number;
  estimated_weeks: number;
  segments: {
    first_lesson: number;
    last_lesson: number;
    lesson_count: number;
  }[];
};

export function plannedCycleTotal(cycle?: TrainingCycle): number | null {
  if (cycle?.phases.length !== 4) return null;
  const lessons = cycle.phases.map((phase) => phase.lessons);
  if (!lessons.every((count): count is number => typeof count === "number" && Number.isInteger(count) && count > 0)) return null;
  const total = lessons.reduce((sum, count) => sum + count, 0);
  return total >= cycleLessonBounds.min && total <= cycleLessonBounds.max ? total : null;
}

/** Each phase must have its own practice sequence. */
export function validSampleClasses(phases: TrainingCycle["phases"]) {
  const combinations = new Set<string>();
  for (const phase of phases) {
    const lesson = sampleClassSchema.safeParse(phase.sample_class);
    if (!lesson.success) return false;
    // Compare the practice blocks, excluding preparation, separate warm-up and cool-down.
    const { blocks } = lesson.data;
    const main = blocks.slice(blocks.length >= 5 ? 2 : 1, -1).map(({ instruction }) =>
      instruction.normalize("NFKC").replace(/\s/g, "")
        .replace(/[\d一二两三四五六七八九十百]+(?:[×xX*至到~～—–-][\d一二两三四五六七八九十百]+)+/gu, "#")
        .replace(/[\d一二两三四五六七八九十百]+(?=次|组|轮|秒|分钟|拍|个|遍|趟|回|呼吸|步)/gu, "#"));
    if (new Set(main).size === 1) return false;
    combinations.add(JSON.stringify(main));
  }
  return combinations.size === phases.length;
}

export function completeCycleTotal(cycle?: TrainingCycle, retests?: PlanContent["retests"]): number | null {
  const total = plannedCycleTotal(cycle);
  if (!cycle || total === null || retests?.length !== 3 || retests[2].lesson !== total) return null;
  const hasText = (text?: string) => typeof text === "string" && text.trim().length > 0;
  if (!cycle.phases.every(({ title, guidance, target, milestone, weekly_action, daily_action }) =>
    [title, guidance, target, milestone, weekly_action, daily_action].every(hasText))) return null;
  if (!validSampleClasses(cycle.phases)) return null;
  if (!retests.every(({ lesson, views, focus }, index) =>
    Number.isInteger(lesson) && lesson > (retests[index - 1]?.lesson ?? 0) && hasText(views) && hasText(focus))) return null;
  return total;
}

export function trainingCycleTimeline(cycle: TrainingCycle): CycleTimeline {
  let total = 0;
  const segments = cycle.phases.map(({ lessons }) => {
    const first = total + 1;
    total += lessons;
    return { first_lesson: first, last_lesson: total, lesson_count: lessons };
  });
  return {
    total_sessions: total,
    weekly_lessons: cycle.weekly_lessons,
    estimated_weeks: Math.ceil(total / cycle.weekly_lessons),
    segments,
  };
}
