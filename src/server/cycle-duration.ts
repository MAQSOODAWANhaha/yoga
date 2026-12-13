import type { CycleGenerationInput } from "./cycle-model";

// Match a whole clause. In particular, “每节课热身 10 分钟” and “每节 10 分钟热身”
// describe part of the class, and “每节 45 分钟左右” is only a preference.
const fixedDuration = /^(?:(?:每[节堂]课?|单[节堂]课?|单课|每课|每次课|课程)(?:总?时长)?|课长)(?:仅有?|统一为?|固定为?|为|是|:)?([1-9]\d{0,2})分钟$/u;
const limitedPeriod = /阶段|初期|前期|中期|后期|后续|首课|首节|[第前后头][一二两三四五六七八九十\d]+[节堂周月]/u;

/** Only enforce an unambiguous course-wide duration. Always send the original notes too. */
export function explicitClassMinutes(input: CycleGenerationInput) {
  let minutes: number | undefined;
  const notes = [input.plan.rationale, input.feedback, input.restrictions, input.precautions, input.professional_advice];
  for (const note of notes) {
    if (!note) continue;
    for (const sentence of note.normalize("NFKC").split(/[。;!?\n]/u)) {
      let limited = false;
      for (const clause of sentence.replace(/\s/gu, "").split(/[,、]/u)) {
        limited ||= limitedPeriod.test(clause);
        if (limited && /\d+分钟/u.test(clause)) return undefined;
        const match = fixedDuration.exec(clause);
        if (!match) continue;
        const value = Number(match[1]);
        if (minutes !== undefined && minutes !== value) return undefined;
        minutes = value;
      }
    }
  }
  return minutes;
}
