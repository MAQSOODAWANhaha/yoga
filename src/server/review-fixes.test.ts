import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReportActionMap, buildReportRetestNodes } from "@/lib/action-map";
import { blankAssessment, planSchema } from "@/lib/contracts";
import { trainingCycleTimeline } from "@/lib/training-cycle";
import { isSameShanghaiMonth } from "@/server/admin-overview";
import { pgErrorCode } from "@/server/pg-error";
import { nutritionForAssessment, nutritionForPlanEdit } from "@/server/plan-nutrition";
import { shareCookieExpiry } from "@/server/sharing";

test("isSameShanghaiMonth uses Asia/Shanghai rather than UTC month boundaries", () => {
  // 2026-03-31 16:30 UTC is 2026-04-01 00:30 Asia/Shanghai
  const aprilStartUtc = "2026-03-31T16:30:00.000Z";
  // 2026-03-31 15:59:59 UTC is 2026-03-31 23:59:59 Asia/Shanghai
  const marchEndUtc = "2026-03-31T15:59:59.000Z";
  const shanghaiApril = new Date("2026-04-01T00:10:00+08:00");

  assert.equal(isSameShanghaiMonth(aprilStartUtc, shanghaiApril), true);
  assert.equal(isSameShanghaiMonth(marchEndUtc, shanghaiApril), false);
});

test("pgErrorCode unwraps direct, nested cause, and deep PG error codes", () => {
  assert.equal(pgErrorCode(Object.assign(new Error("unique"), { code: "23505" })), "23505");

  const level3 = Object.assign(new Error("fk"), { code: "23503" });
  const level2 = new Error("query failed", { cause: level3 });
  const level1 = new Error("drizzle wrapper", { cause: level2 });
  assert.equal(pgErrorCode(level1), "23503");

  assert.equal(pgErrorCode({ cause: { code: "23505" } }), "23505");
  assert.equal(pgErrorCode(null), undefined);
  assert.equal(pgErrorCode("plain error"), undefined);
});

test("shareCookieExpiry supports 7-day remembered cookie and browser session cookie", () => {
  const now = Date.UTC(2026, 11, 10, 8, 0, 0);
  const remembered = shareCookieExpiry(now, true, null);
  assert.equal(remembered.expires_at.getTime(), now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(remembered.cookie_expires?.getTime(), remembered.expires_at.getTime());

  const sessionOnly = shareCookieExpiry(now, false, null);
  assert.equal(sessionOnly.expires_at.getTime(), now + 24 * 60 * 60 * 1000);
  assert.equal(sessionOnly.cookie_expires, undefined);

  const soon = new Date(now + 3600_000);
  const cappedRemembered = shareCookieExpiry(now, true, soon);
  assert.equal(cappedRemembered.expires_at.getTime(), soon.getTime());
  assert.equal(cappedRemembered.cookie_expires?.getTime(), soon.getTime());
});

test("planSchema preserves optional v9 focus, retests, nutrition macros and recovery fields", () => {
  const parsed = planSchema.safeParse({
    goals: ["改善圆肩驼背"],
    rationale: "先恢复胸椎伸展，再建立核心稳定。",
    expected_at: "2026-08-01",
    focus: "稳腰骶 · 正力线",
    retests: [{ lesson: 12, views: "正面 + 侧面", focus: "观察头前引回缩幅度" }],
    training_directions: [{ title: "胸椎伸展", target: "减少圆肩代偿", guidance: "仰卧胸椎放松配合呼吸" }],
    cycle: {
      recommended_min: 24,
      recommended_max: 36,
      weekly_lessons: 3,
      phases: [
        { title: "适应期", guidance: "建立呼吸配合", target: "缓解代偿", milestone: "能保持中立坐姿", weekly_action: "每周 3 次", daily_action: "每天贴墙 3 分钟" },
        { title: "强化期", guidance: "激活中下斜方肌", target: "巩固肩带位置", milestone: "肩峰对齐耳垂" },
        { title: "整合期", guidance: "结合站姿支撑", target: "迁移日常体态", milestone: "站姿自然挺拔" },
        { title: "巩固期", guidance: "规律复拍跟踪", target: "长期维持", milestone: "同机位复拍对照" },
      ],
    },
    nutrition: {
      basis: "保证优质蛋白与蔬果摄入。",
      meals: [{ label: "午餐", suggestion: "杂粮饭配清蒸鱼", alternative: "藜麦配鸡胸肉" }],
      training_day: "训练后补充温水与适量蛋白。",
      daily_kcal: 1800,
      macros: [{ label: "蛋白质", percent: 30, note: "每餐保证掌心大小蛋白" }],
    },
    recovery: {
      basis: "保证规律作息",
      steps: [{ label: "睡前", action: "调暗灯光放松呼吸" }],
      review: "每周回顾晨起精力",
      sleep_hours: "7.5小时",
      positions: [{ title: "仰卧垫枕", text: "膝下垫枕放松腰骶。" }],
      routine: "睡前 10 分钟腹式呼吸",
    },
  });

  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.focus, "稳腰骶 · 正力线");
    assert.equal(parsed.data.retests?.[0]?.lesson, 12);
    assert.equal(parsed.data.nutrition?.daily_kcal, 1800);
    assert.equal(parsed.data.nutrition?.macros?.[0]?.percent, 30);
    assert.equal(parsed.data.recovery?.sleep_hours, "7.5小时");
  }
});

test("buildReportRetestNodes scales checkpoints and buildReportActionMap constructs 4 complete branches", () => {
  const cycle = {
    recommended_min: 24,
    recommended_max: 48,
    weekly_lessons: 3,
    phases: [
      { title: "适应期", guidance: "建立呼吸配合", target: "缓解代偿", milestone: "适应基线" },
      { title: "强化期", guidance: "激活核心肌群", target: "巩固肩带位置", milestone: "力量巩固" },
      { title: "整合期", guidance: "结合站姿支撑", target: "迁移日常体态", milestone: "整合对照" },
      { title: "巩固期", guidance: "规律复拍跟踪", target: "长期维持", milestone: "期末验收" },
    ],
  };
  const content = {
    goals: ["改善圆肩驼背"],
    rationale: "先恢复胸椎伸展，再建立核心稳定。",
    expected_at: null,
    focus: "稳腰骶 · 正力线",
    retests: [
      { lesson: 12, views: "正 / 侧", focus: "观察头前引回缩幅度" },
      { lesson: 24, views: "三视角", focus: "核对双肩与骨盆力线" },
      { lesson: 48, views: "全套对比", focus: "整体对称度巩固评估" },
    ],
    training_directions: [
      { title: "胸椎伸展", target: "减少圆肩代偿", guidance: "仰卧胸椎放松配合呼吸。" },
    ],
    cycle,
    nutrition: {
      basis: "保持均衡蛋白与蔬菜比例。",
      daily_kcal: 1800,
      hydration: "饮水 1,800 ml · 戒含糖饮料",
      weight_goal: null,
      meals: [{ label: "早餐", suggestion: "燕麦、鸡蛋与无糖豆浆。", alternative: "全麦馒头配蒸蛋。" }],
      training_day: "练前 1 小时清淡加餐，练后正餐补蛋白。",
    },
    recovery: {
      basis: "保持规律作息。",
      sleep_hours: "7.5–8 小时 / 晚",
      positions: [{ title: "仰卧 · 膝下垫薄枕", text: "放松腰背负荷。" }],
      steps: [{ label: "起床", action: "固定起床后做 3 分钟轻伸展。" }],
      review: "每周回顾晨起精力与肩颈舒适度。",
    },
  };
  const timeline = trainingCycleTimeline(cycle, 24);
  const retest_nodes = buildReportRetestNodes(content, timeline);
  assert.deepEqual(retest_nodes.map(({ title, badge, tone }) => ({ title, badge, tone })), [
    { title: "第 6 节 · 第 2 周", badge: "正 / 侧", tone: "primary" },
    { title: "第 12 节 · 第 4 周", badge: "三视角", tone: "secondary" },
    { title: "第 24 节 · 第 8 周", badge: "全套对比", tone: "success" },
  ]);
  const action_map = buildReportActionMap(content, retest_nodes);
  assert.equal(action_map.goals_text, "稳腰骶 · 正力线");
  assert.equal(action_map.branches.length, 4);
  assert.deepEqual(action_map.branches.map(({ title }) => title), [
    "1. 体态矫正主线",
    "2. 饮食与配合",
    "3. 睡眠与习惯",
    "4. 复测与闭环",
  ]);
  assert.equal(action_map.branches[0].entries[0].details.length, 1);
  assert.equal(action_map.branches[1].entries.length, 1);
  assert.equal(action_map.branches[2].entries.length, 1);
  assert.equal(action_map.branches[3].entries.length, 3);
  assert.equal(action_map.branches[3].entries[2].heading, "第 24 节 · 第 8 周（全套对比）");
});

test("generated checkpoints use absolute lesson numbers below the recommended upper bound", () => {
  const cycle = {
    recommended_min: 24,
    recommended_max: 60,
    weekly_lessons: 3,
    phases: [6, 12, 12, 6].map((lessons) => ({
      lessons, title: "合成阶段", guidance: "合成训练指导", target: "合成阶段目标", milestone: "合成核对点",
    })),
  };
  const retests = [12, 24, 36].map((lesson) => ({ lesson, views: "三视角", focus: "合成复测节点" }));
  const nodes = buildReportRetestNodes({ cycle, retests }, trainingCycleTimeline(cycle, 36));
  assert.deepEqual(nodes.map(({ title }) => title), [
    "第 12 节 · 第 4 周", "第 24 节 · 第 8 周", "第 36 节 · 第 12 周",
  ]);
});

test("historical checkpoints match the displayed total after an old directory update", () => {
  const cycle = {
    recommended_min: 36,
    recommended_max: 72,
    weekly_lessons: 3,
    phases: [12, 18, 18, 12].map((lessons) => ({
      lessons, title: "合成阶段", guidance: "合成训练指导", target: "合成阶段目标", milestone: "合成核对点",
    })),
  };
  const retests = [20, 40, 60].map((lesson) => ({ lesson, views: "三视角", focus: "合成复测节点" }));
  const timeline = trainingCycleTimeline(cycle, 36);
  const nodes = buildReportRetestNodes({ cycle, retests }, timeline);
  assert.deepEqual(nodes.map(({ title }) => title), [
    "第 12 节 · 第 4 周", "第 24 节 · 第 8 周", "第 36 节 · 第 12 周",
  ]);
});

test("numerical nutrition targets use the recorded measurements and dietary restrictions", () => {
  const completeInput = { ...blankAssessment, age: 35, gender: "male" as const, height_cm: 180, weight_kg: 90 };
  const nutrition = {
    basis: "合成膳食依据",
    daily_kcal: 2150,
    macros: [
      { label: "蛋白", percent: 30, note: "合成建议" },
      { label: "碳水", percent: 45, note: "合成建议" },
      { label: "脂肪", percent: 25, note: "合成建议" },
    ],
    weight_goal: "减重目标 -4kg",
    meals: [{ label: "早餐", suggestion: "合成餐次建议", alternative: "合成替换" }],
    training_day: "合成训练日饮食建议",
  };
  assert.deepEqual(nutritionForAssessment(nutrition, completeInput), nutrition);
  assert.deepEqual(nutritionForAssessment(nutrition, {
    ...completeInput,
    precautions: "训练后注意均衡饮食",
    professional_advice: "医生建议均衡膳食，工作日通常在家吃饭，偶尔选择低盐口味",
    restrictions: "没有已知医疗饮食限制",
  }), nutrition);

  const resolvedHistory = "去年术后不宜减重，现已解除限制";
  const resolvedInput = { ...completeInput, history: resolvedHistory };
  assert.deepEqual(nutritionForAssessment(nutrition, resolvedInput), nutrition);
  assert.deepEqual(nutritionForPlanEdit(nutrition, resolvedInput), nutrition);
  assert.deepEqual(nutritionForAssessment(nutrition, {
    ...completeInput, history: "去年术后有饮食限制。现已解除饮食限制。",
  }), nutrition);
  assert.deepEqual(nutritionForAssessment(nutrition, {
    ...completeInput, professional_advice: "医生确认无需继续限食",
  }), nutrition);

  for (const input of [
    { ...completeInput, age: 17 },
    { ...completeInput, gender: null },
    { ...completeInput, height_cm: null },
    { ...completeInput, diet_notes: "遵从医嘱限制热量摄入" },
    { ...completeInput, diet_notes: "按医嘱低盐饮食" },
    { ...completeInput, restrictions: "医生禁止自行节食" },
    { ...completeInput, professional_advice: "记录有进食障碍，咨询专科医生" },
    { ...completeInput, precautions: "本阶段有饮食禁忌" },
    { ...completeInput, diet_notes: "医生要求限食" },
    { ...completeInput, professional_advice: "医生要求暂缓减重" },
    { ...completeInput, professional_advice: "医生要求不要减重" },
    { ...completeInput, professional_advice: "医嘱暂不减重" },
    { ...completeInput, professional_advice: "医生要求术后两周流质饮食" },
    { ...completeInput, professional_advice: "医生要求，严格控制热量" },
    { ...completeInput, history: "去年术后医嘱限制热量且不宜减重，现已解除减重限制" },
    { ...completeInput, history: "去年术后医嘱限制热量且不宜减重，现已解除限制" },
    { ...completeInput, restrictions: "限食" },
    { ...resolvedInput, professional_advice: "医生要求暂缓减重" },
    { ...completeInput, history: `${resolvedHistory}，医生目前要求限食` },
    { ...completeInput, history: "有进食障碍史，现已解除限制" },
    { ...completeInput, history: "去年术后不宜减重，目前未解除限制" },
    { ...completeInput, history: "去年术后不宜减重，现已解除运动限制" },
    { ...completeInput, history: "去年术后不宜减重，现已解除进食限制" },
  ]) {
    assert.deepEqual(nutritionForAssessment(nutrition, input), { ...nutrition, daily_kcal: null, macros: [], weight_goal: null });
    assert.throws(() => nutritionForPlanEdit(nutrition, input), {
      status: 422, message: /超重成年人/u,
    });
  }

  const excessiveDeficit = nutritionForAssessment({ ...nutrition, daily_kcal: 1900 }, completeInput);
  assert.equal(excessiveDeficit?.daily_kcal, null);
  assert.deepEqual(excessiveDeficit?.macros, []);
  const belowAdultFloor = nutritionForAssessment({ ...nutrition, daily_kcal: 1499 }, {
    ...completeInput, age: 80, height_cm: 155, weight_kg: 55,
  });
  assert.equal(belowAdultFloor?.daily_kcal, null);
  const unbalanced = nutritionForAssessment({ ...nutrition, macros: nutrition.macros.map((macro) => ({ ...macro, percent: 33 })) }, completeInput);
  assert.equal(unbalanced?.daily_kcal, null);
  assert.deepEqual(unbalanced?.macros, []);
  const repeatedMacro = nutritionForAssessment({
    ...nutrition,
    macros: nutrition.macros.map((macro, index) => index === 1 ? { ...macro, label: "蛋白质" } : macro),
  }, completeInput);
  assert.equal(repeatedMacro?.daily_kcal, null);
  assert.deepEqual(repeatedMacro?.macros, []);
  assert.equal(nutritionForAssessment({ ...nutrition, weight_goal: "减重目标 -5kg" }, completeInput)?.weight_goal, null);
  assert.equal(nutritionForAssessment(nutrition, { ...completeInput, review_weight_kg: 72 })?.weight_goal, null);

  for (const goal of ["阶段减重 2 公斤", "减重目标 -2kg", "本阶段目标减轻体重：２．５ 千克"]) {
    const edited = { ...nutrition, weight_goal: goal };
    assert.equal(nutritionForPlanEdit(edited, completeInput)?.weight_goal, goal);
    assert.equal(nutritionForAssessment(edited, completeInput)?.weight_goal, goal);
  }
  assert.equal(nutritionForPlanEdit({ ...nutrition, weight_goal: null }, completeInput)?.weight_goal, null);
  assert.throws(() => nutritionForPlanEdit({ ...nutrition, weight_goal: "待定" }, completeInput), {
    status: 422, message: /例如「阶段减重 2 公斤」/u,
  });
  assert.throws(() => nutritionForPlanEdit({ ...nutrition, weight_goal: "阶段减重 5 公斤" }, completeInput), {
    status: 422, message: /不超过本次参考体重的 5%/u,
  });
});

test("restricted nutrition keeps meal guidance without numeric targets written in free text", () => {
  const nutrition = {
    basis: "参考已录入的饮食记录。每天 1,900 千卡。",
    hydration: "按需饮水 1,500 ml。",
    meals: [{
      label: "早餐",
      suggestion: "1 碗燕麦和水果。碳水供能占比 40%。",
      alternative: "蒸蛋配时蔬。阶段减重 2 公斤。",
    }],
    training_day: "维持规律餐次。日摄入 1900 kcal，阶段减重 2 公斤。",
  };
  const adult = { ...blankAssessment, age: 35, gender: "male" as const, height_cm: 180, weight_kg: 90 };
  for (const input of [{ ...adult, age: 17 }, { ...adult, professional_advice: "医嘱暂不减重" }]) {
    assert.deepEqual(nutritionForAssessment(nutrition, input), {
      basis: "参考已录入的饮食记录。",
      hydration: "按需饮水 1,500 ml。",
      meals: [{ label: "早餐", suggestion: "1 碗燕麦和水果。", alternative: "蒸蛋配时蔬。" }],
      training_day: "维持规律餐次。",
      daily_kcal: null,
      macros: [],
      weight_goal: null,
    });
  }
});

test("trainingCycleTimeline prefers AI-specified phase lessons when summing to total and falls back to ratios", () => {
  const aiAllocatedCycle = {
    recommended_min: 24,
    recommended_max: 36,
    weekly_lessons: 3,
    phases: [
      { title: "适应期", lessons: 6, guidance: "呼吸与基线", target: "建立感知", milestone: "初测" },
      { title: "修正期", lessons: 12, guidance: "胸椎与肩带", target: "对称度提升", milestone: "中测" },
      { title: "强化期", lessons: 10, guidance: "核心稳定", target: "提高耐力", milestone: "强化复测" },
      { title: "巩固期", lessons: 8, guidance: "日常迁移", target: "稳定维持", milestone: "终评" },
    ],
  };
  const customTimeline = trainingCycleTimeline(aiAllocatedCycle, 36);
  assert.deepEqual(
    customTimeline.segments.map((segment) => [segment.first_lesson, segment.last_lesson, segment.lesson_count]),
    [
      [1, 6, 6],
      [7, 18, 12],
      [19, 28, 10],
      [29, 36, 8],
    ],
  );
  // If user edits or passes a different total not matching stored sum, falls back cleanly to proportional allocation.
  const scaledTimeline = trainingCycleTimeline(aiAllocatedCycle, 48);
  assert.deepEqual(
    scaledTimeline.segments.map((segment) => segment.lesson_count),
    [9, 18, 15, 6],
  );
});
