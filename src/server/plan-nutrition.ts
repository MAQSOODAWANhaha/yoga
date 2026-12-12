import { bodyReportMetrics } from "@/lib/assessment-metrics";
import type { AssessmentInput, PlanContent } from "@/lib/contracts";
import { fail } from "./http";

const nutritionTopic = "饮食|进食|膳食|营养|热量|能量摄入|减重|减肥|节食|限食|禁食";
const recordedRestriction = `(${nutritionTopic})(?:相关)?(?:医疗)?(?:限制|禁忌)`;
const eatingDisorders = /进食障碍|饮食障碍|神经性厌食|暴食障碍/u;
const negatedRestriction = new RegExp(
  `(?:无|没有|未记录|未发现|否认)\\s*(?:(?:任何|已知|相关|特殊|医疗)\\s*)*(?:${recordedRestriction}|${eatingDisorders.source})`,
  "gu",
);
const standaloneDirective = "(?:限食|禁食|(?:暂缓|暂停)(?:减重|减肥))";
const negatedDirective = new RegExp(
  `(?:无需|无须|不必|不再|不用|不需要)\\s*(?:继续|再)?\\s*(?:${standaloneDirective}|(?:限制|严格控制)(?:进食|饮食|热量|能量摄入))`,
  "gu",
);
const prescribedDiet = "(?:低盐|低钠|低糖|低脂|限盐|限钠|限糖|限脂|(?:全|半)?流质(?:饮食)?|流食)";
const clinician = /医嘱|医生|医师|营养师/u;
const clinicianLeadIn = /(?:医嘱(?:是|要求)?|(?:医生|医师|营养师)(?:明确|特别)?(?:要求|建议|交代|指示|强调))(?:如下)?\s*[:：]?$/u;
const recordedLimits = [
  new RegExp(recordedRestriction, "gu"),
  new RegExp(`^(${standaloneDirective})$`, "gu"),
  /(?:禁止|避免|不得|不要|不宜|不能|不应|不建议|暂(?:时)?不)\s*(?:自行|擅自|主动)?\s*(控制热量|限制进食|减重|减肥|节食|限食|禁食)/gu,
];
const medicalLimits = [
  new RegExp(`(?:限制|禁止|不得|不宜|不能|严格控制).{0,15}?(${nutritionTopic})`, "gu"),
  new RegExp(`(${prescribedDiet}|${standaloneDirective})`, "gu"),
];
const restrictionSubject = `(?:上述|原有)?\\s*(${nutritionTopic}|${prescribedDiet})?\\s*(?:限制|禁忌)`;
const confirmedRemoval = "(?:现(?:在)?|目前)?\\s*已(?:经)?\\s*(?:解除|取消)";
const confirmedRelease = new RegExp(`^(?:${confirmedRemoval}\\s*${restrictionSubject}|${restrictionSubject}\\s*${confirmedRemoval})$`, "u");
const weightGoalPattern = /^(?:(?:本)?阶段\s*)?(?:目标\s*)?(?:减重|减轻体重)(?:\s*目标)?\s*:?\s*[-−]?\s*(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)$/iu;
const macroNames = [/^(?:蛋白质?|protein)$/iu, /^(?:碳水(?:化合物)?|carbs?|carbohydrates?)$/iu, /^(?:脂肪|fat)$/iu];
const calorieTarget = /[\d一二两三四五六七八九十百千万]\s*(?:千卡|大卡|卡路里|kcal|千焦|kJ)/iu;
const weightTarget = /(?:体重|减重|减轻|减肥|增重|减脂).*?[\d一二两三四五六七八九十百千万]\s*(?:公斤|千克|斤|kg|%)/iu;
const macroTarget = /(?:蛋白|碳水|脂肪).*?\d\s*%|\d\s*%[^\d，,。；;]{0,8}(?:蛋白|碳水|脂肪)/u;

function nutritionClauses(note = "") {
  return note.normalize("NFKC").replace(negatedRestriction, " ").replace(negatedDirective, " ")
    .split(/[。；;！？!?\n]+/u)
    .flatMap((sentence) => {
      let previousClause = "";
      return sentence.split(/[，,、]+/u).map((text) => text.trim()).filter(Boolean).map((text) => {
        const medical = clinician.test(text) || clinicianLeadIn.test(previousClause);
        previousClause = text;
        return { text, medical };
      });
    });
}

function restrictionTopic(topic: string) {
  if (/(?:减重|减肥)$/u.test(topic)) return "减重";
  if (topic === "控制热量" || topic === "能量摄入") return "热量";
  if (topic === "限制进食") return "进食";
  return topic;
}

function restrictionTopics({ text, medical }: { text: string; medical: boolean }) {
  if (confirmedRelease.test(text)) return new Set<string>();
  const matchers = medical ? [...recordedLimits, ...medicalLimits] : recordedLimits;
  return new Set(matchers.flatMap((pattern) => Array.from(text.matchAll(pattern), (match) => restrictionTopic(match[1]))));
}

function containsUnreleasedRestriction(clause: { text: string; medical: boolean }, nextClause = "") {
  if (eatingDisorders.test(clause.text)) return true;
  const topics = restrictionTopics(clause);
  const release = nextClause.match(confirmedRelease);
  if (release) {
    const topic = release[1] ?? release[2];
    if (topic) topics.delete(restrictionTopic(topic));
    else if (topics.size === 1) topics.clear();
  }
  return topics.size > 0;
}

function hasRecordedNutritionLimit(input: AssessmentInput) {
  const currentNotes = [input.restrictions, input.precautions, input.professional_advice, input.diet_notes];
  if (currentNotes.some((note) => nutritionClauses(note).some((clause) => containsUnreleasedRestriction(clause)))) return true;
  const history = nutritionClauses(input.history);
  return history.some((clause, index) => containsUnreleasedRestriction(clause, history[index + 1]?.text));
}

function weightGoalKg(value?: string | null) {
  const amount = value?.normalize("NFKC").trim().match(weightGoalPattern)?.[1];
  return amount === undefined ? null : Number(amount);
}

function omitNumericTargets(text: string) {
  return text.split(/(?<=[。；;！？!?\n])/u).filter((sentence) => {
    const normalized = sentence.normalize("NFKC");
    return !calorieTarget.test(normalized) && !weightTarget.test(normalized) && !macroTarget.test(normalized);
  }).join("").trim();
}

export function nutritionReference(input: AssessmentInput) {
  const { age, gender, height_cm: height, weight_kg: weight, bmi } = bodyReportMetrics({
    ...input,
    weight_kg: input.review_weight_kg ?? input.weight_kg,
  });
  if (age === null || gender === null || height === null || weight === null || !bmi || hasRecordedNutritionLimit(input)) return null;
  const restingEnergy = 10 * weight + 6.25 * height - 5 * age + (gender === "female" ? -161 : 5);
  const maintenance = Math.round(restingEnergy * 1.375 / 50) * 50;
  const aboveRange = bmi.category === "overweight" || bmi.category === "obesity";
  const floor = gender === "female" ? 1200 : 1500;
  return {
    maintenance_kcal: Math.max(floor, maintenance),
    minimum_kcal: Math.max(floor, maintenance - (aboveRange ? 500 : 0)),
    max_weight_loss_kg: aboveRange ? weight * 0.05 : 0,
  };
}

/** Retain general meal guidance even when the recorded inputs cannot support numerical targets. */
export function nutritionForAssessment(nutrition: PlanContent["nutrition"], input: AssessmentInput): PlanContent["nutrition"] {
  if (!nutrition) return undefined;
  const reference = nutritionReference(input);
  if (!reference) {
    return {
      ...nutrition,
      daily_kcal: null,
      macros: [],
      weight_goal: null,
      basis: omitNumericTargets(nutrition.basis),
      ...(nutrition.hydration === undefined ? {} : { hydration: omitNumericTargets(nutrition.hydration) }),
      training_day: omitNumericTargets(nutrition.training_day),
      meals: nutrition.meals.map(({ label, suggestion, alternative }) => ({
        label: omitNumericTargets(label) || "餐次建议",
        suggestion: omitNumericTargets(suggestion) || "按已确认的饮食安排执行。",
        alternative: omitNumericTargets(alternative),
      })),
    };
  }

  const kcal = nutrition.daily_kcal;
  const macros = nutrition.macros;
  const validMacros = macros?.length === 3
    && macroNames.every((name) => macros.some(({ label }) => name.test(label.normalize("NFKC").trim())))
    && macros.reduce((sum, { percent }) => sum + percent, 0) === 100;
  const dailyKcal = typeof kcal === "number" && kcal >= reference.minimum_kcal && validMacros ? kcal : null;
  const goalKg = weightGoalKg(nutrition.weight_goal);
  const validWeightGoal = goalKg !== null && goalKg > 0 && goalKg <= reference.max_weight_loss_kg;
  return {
    ...nutrition,
    daily_kcal: dailyKcal,
    macros: dailyKcal !== null ? macros : [],
    weight_goal: validWeightGoal ? nutrition.weight_goal : null,
  };
}

export function nutritionForPlanEdit(nutrition: PlanContent["nutrition"], input: AssessmentInput): PlanContent["nutrition"] {
  const weightGoal = nutrition?.weight_goal?.trim();
  if (weightGoal && weightGoalKg(weightGoal) === null) {
    fail(422, "阶段体重目标请填写明确的减重目标，例如「阶段减重 2 公斤」。");
  }
  const checked = nutritionForAssessment(nutrition, input);
  if (weightGoal && !checked?.weight_goal) {
    fail(422, "阶段体重目标仅适用于身体资料完整且无相关饮食限制的超重成年人，减重幅度须大于零且不超过本次参考体重的 5%。");
  }
  return checked;
}
