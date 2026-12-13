import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import sharp from "sharp";

const live = parseEnv(readFileSync(".env", "utf8"));
const isolated = parseEnv(readFileSync(process.env.PLAYWRIGHT_ENV_FILE || ".env.e2e", "utf8"));
const app = new URL(isolated.APP_URL);
const openaiKeys = ["OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_TIMEOUT_MS"];
const model = Object.fromEntries(openaiKeys.flatMap((key) => live[key] ? [[key.toLowerCase(), live[key]]] : []));
if (!new URL(isolated.DATABASE_URL).pathname.endsWith("_e2e") || !isolated.RUSTFS_BUCKET?.includes("e2e")) {
  throw new Error("Use the isolated validation database and photo bucket");
}
if (!model.openai_api_key || !model.openai_model) throw new Error("OpenAI key and model must be configured in .env");

// Both queues allow up to 600 seconds for a job, independent of the SSE idle timeout.
const jobWaitMs = 660_000;

async function request(path, { method = "GET", data, cookie, form, timeoutMs = 65_000 } = {}) {
  const headers = { Origin: app.origin };
  if (cookie) headers.Cookie = cookie;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, app), {
    method, headers, body: form ?? (data === undefined ? undefined : JSON.stringify(data)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${path.replace(/[0-9a-f-]{36}/g, ":id")} ${response.status} ${value.error || value.code || "请求失败"}`);
  }
  return { response, value };
}

async function signIn(email, password) {
  const { response } = await request("/api/auth/sign-in/email", { method: "POST", data: { email, password } });
  const cookie = response.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  if (!cookie) throw new Error("No authenticated session");
  return cookie;
}

async function uploadViews(path, cookie, shift) {
  const photoIds = [];
  for (const view of ["front", "back", "side"]) {
    const offset = view === "back" ? -shift : shift;
    const side = view === "side";
    const face = view === "front"
      ? '<circle cx="-5" cy="0" r="1.6" fill="white"/><circle cx="5" cy="0" r="1.6" fill="white"/>'
      : side ? '<path d="M-12 -3l-6 5 6 1" fill="#556960"/><circle cx="-8" cy="-2" r="1.6" fill="white"/>' : '';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="470" viewBox="0 0 150 235">'
      + '<rect width="150" height="235" fill="#efeae1"/><path d="M10 220H140" stroke="#b3b6a8"/>'
      + `<g transform="translate(${75 + offset} 34)"><circle r="14" fill="#556960"/>${face}</g>`
      + '<ellipse cx="75" cy="97" rx="20" ry="46" fill="#556960"/>'
      + '<g fill="none" stroke="#556960" stroke-width="11" stroke-linecap="round">'
      + (side ? '<path d="M68 78l-2 35 3 24"/>' : '<path d="M54 70l-11 37-3 29m56-66 11 37 3 29"/>')
      + '<path d="M67 135l-5 48-2 32m24-80 4 48 3 32"/></g></svg>';
    const file = await sharp(Buffer.from(svg)).png().toBuffer();
    const form = new FormData();
    form.set("file", new Blob([file], { type: "image/png" }), `${view}.png`);
    form.set("view", view);
    if (side) form.set("side", "left");
    const { value: { photo } } = await request(`${path}/photos`, { method: "POST", cookie, form });
    photoIds.push(photo.id);
  }
  return photoIds;
}

async function assess(studentPath, cookie, kind, shift, data) {
  const { value: { assessment } } = await request(`${studentPath}/assessments`, { method: "POST", cookie, data: { kind } });
  const path = `/api/assessments/${assessment.id}`;
  const { value: detail } = await request(studentPath, { cookie });
  const created = detail.assessments.find((entry) => entry.id === assessment.id);
  if (!created) throw new Error("The synthetic assessment was not created.");
  if (kind === "review" && created.input_data.consent !== false) {
    throw new Error("The new synthetic reassessment did not require fresh photo authorization.");
  }
  const photoIds = await uploadViews(path, cookie, shift);
  await request(path, {
    method: "PATCH", cookie,
    data: {
      ...created.input_data,
      ...data,
      ...(kind === "review" ? { review_consent_photo_ids: photoIds } : {}),
    },
  });
  await request(`${path}/generate`, { method: "POST", cookie, data: { request_id: randomUUID() } });
  const started = Date.now();
  while (Date.now() - started < jobWaitMs) {
    const { value: detail } = await request(studentPath, { cookie });
    const state = detail.assessments.find((entry) => entry.id === assessment.id);
    if (state.task?.status === "failed") throw new Error(`${kind}: ${state.task.error_message}`);
    if (state.task?.status === "succeeded") {
      const draft = detail.plans.find((plan) => plan.assessment_id === assessment.id && plan.status === "draft");
      const content = draft?.content;
      const result = state.analysis_result;
      if (!content || !result?.summary || !content.rationale
        || !Array.isArray(content.training_directions) || content.training_directions.length < 2 || content.training_directions.length > 4
        || !content.training_directions.every(({ title, target, guidance }) => title && target && guidance)
        || content.schedule?.length || content.cycle || content.retests?.length
        || result.observations.length > 6
        || !result.observations.every((item) => item.title && item.evidence && item.source)
        || !Array.isArray(result.highlights) || !content.nutrition?.training_day || !content.recovery?.review
        || content.nutrition.meals.length < 3 || content.recovery.steps.length < 4) {
        throw new Error("Generated assessment report did not match the expected structure");
      }
      const analysis = result.details;
      if (analysis && ![analysis.chain, analysis.causes, analysis.risks].every((items) =>
        items.length <= 4 && items.every(({ text, evidence }) => text && evidence))) {
        throw new Error("Generated report analysis contains an item without evidence");
      }
      const recommendation = content.cycle_recommendation;
      if (recommendation && (recommendation.recommended_min < 12 || recommendation.recommended_max > 120
        || recommendation.recommended_max < recommendation.recommended_min
        || recommendation.weekly_lessons < 1 || recommendation.weekly_lessons > 7)) {
        throw new Error("Assessment returned an invalid recommended session range");
      }
      if (kind === "initial" && !recommendation) {
        throw new Error("The synthetic initial assessment did not return a recommended session range");
      }
      console.log(`第 ${draft.stage} 阶段草案：${Math.round((Date.now() - started) / 1000)} 秒，${content.training_directions.length} 条训练建议，${result.observations.length} 条观察，${result.highlights.length} 条亮点，${result.posture_metrics?.length ?? 0} 项体态指标，${result.photo_marks?.length ?? 0} 张标注，${content.nutrition.meals.length} 条饮食建议，${content.recovery.steps.length} 条恢复建议。`);
      console.log("合成样例摘要", result.summary);
      if (draft.stage === 1) {
        console.log("合成初评观察与指标", JSON.stringify({
          observations: result.observations.map(({ title, severity, measure, reference }) => ({ title, severity, measure, reference })),
          highlights: result.highlights,
          posture_metrics: result.posture_metrics,
          photo_marks: result.photo_marks,
        }));
        console.log("合成初评分析详情", JSON.stringify(analysis ?? null));
        console.log("合成初评建议课次", JSON.stringify(recommendation));
      }
      console.log("训练方向", content.training_directions.map(({ title }) => title).join("、"));
      if (draft.stage === 2) {
        console.log("合成复测人工核对", JSON.stringify({
          observations: result.observations,
          review_notes: result.review_notes,
          directions: content.training_directions,
          nutrition: content.nutrition,
          recovery: content.recovery,
        }, null, 2));
      }
      return { draft, state };
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`${kind}: exceeded the validation wait`);
}

async function generateCycle(studentPath, cookie, source, totalSessions) {
  const path = `/api/plans/${source.id}/cycle`;
  const started = Date.now();
  const { response, value: { task: queued } } = await request(path, {
    method: "POST", cookie, data: { revision: source.revision, total_sessions: totalSessions },
  });
  if (response.status !== 202 || !queued?.id || queued.plan_id !== source.id || queued.total_sessions !== totalSessions) {
    throw new Error("Expected a queued cycle task for the selected plan and session count");
  }
  let progress;
  while (Date.now() - started < jobWaitMs) {
    const { value: { task } } = await request(path, { cookie });
    if (task?.id !== queued.id) throw new Error("Cycle task changed during validation");
    if (task.status === "failed") throw new Error(`Cycle planning failed: ${task.error_message}`);
    const completed = task.phases.filter((phase) => phase.status === "succeeded").length;
    const state = task.outline_ready ? `代表课已完成 ${completed}/4` : task.status === "queued" ? "已排队" : "正在生成大纲";
    if (state !== progress) {
      progress = state;
      console.log(`${totalSessions} 节规划，${state}，已用时 ${Math.round((Date.now() - started) / 1000)} 秒`);
    }
    if (task.status === "succeeded") {
      const { value: detail } = await request(studentPath, { cookie });
      const draft = detail.plans.find((plan) => plan.id === task.result_plan_id);
      if (!task.outline_ready || completed !== 4 || draft?.status !== "draft" || draft.assessment_id !== source.assessment_id) {
        throw new Error("Completed cycle did not save a four-phase draft for the correct assessment");
      }
      return draft;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("Cycle planning exceeded the validation wait");
}

async function main() {
  const admin = await signIn(isolated.ADMIN_EMAIL, isolated.ADMIN_PASSWORD);
  const started = Date.now();
  const { value: { result } } = await request("/api/settings/test", {
    method: "POST", cookie: admin, data: { service: "openai", values: model },
  });
  console.log(`真实服务探针（${Math.round((Date.now() - started) / 1000)} 秒）：`, result);
  if (!result.available) throw new Error("The configured model failed the multimodal availability probe");

  await request("/api/settings", { method: "PATCH", cookie: admin, data: { values: model } });
  try {
    const caseId = randomUUID();
    const studentName = `排课合成验收 ${caseId.slice(0, 8)}`;
    const email = `live-check-${caseId}@example.test`;
    const password = randomUUID();
    await request("/api/teachers", { method: "POST", cookie: admin, data: { name: "合成联调教练", email, password } });
    const teacher = await signIn(email, password);
    const { value: { student } } = await request("/api/students", { method: "POST", cookie: teacher, data: { name: studentName } });
    console.log("合成档案", studentName);
    const studentPath = `/api/students/${student.id}`;
    const data = {
      age: 32, gender: "female", height_cm: 168, weight_kg: 61, waist_cm: 75, goals: ["体态调整", "观察站立控制"],
      experience: "合成样例：瑜伽入门", discomfort: "无", history: "无",
      professional_advice: "合成专业记录：重复三次转向测试时，学员能平稳完成双侧小幅转向，无疼痛或明显不稳。可在老师指导下练习，先巩固转向控制，再循序增加难度。",
      restrictions: "从低强度和舒适范围起步", precautions: "如有不适先暂停",
      diet_notes: "合成样例：工作日常备米饭、青菜和豆腐，习惯喝无糖豆浆。",
      sleep_notes: "合成样例：工作日起床时间固定，晚间练习后想建立稳定的睡前习惯。",
      consent: true, expected_at: null,
      feedback: "合成验收资料。老师记录未来可安排每周 3 节，先按 36–48 节估算，规划适应、动作控制、巩固与保持四阶段。每阶段以练习反馈和照片复测决定是否推进。",
    };
    const publish = (draft) => request(`/api/plans/${draft.id}/publish`, {
      method: "POST", cookie: teacher, data: { revision: draft.revision },
    });
    const planCycle = async (draft, totalSessions) => {
      const plan = await generateCycle(studentPath, teacher, draft, totalSessions);
      const { cycle, retests } = plan.content;
      if (cycle?.phases.length !== 4 || cycle.phases.reduce((total, phase) => total + phase.lessons, 0) !== totalSessions
        || cycle.phases.some(({ title, guidance, target }) => !title || !guidance || !target)
        || retests?.length !== 3 || retests[2].lesson !== totalSessions || retests.some(({ lesson }, index) => lesson < 1 || lesson > totalSessions
          || (index > 0 && lesson <= retests[index - 1].lesson))) {
        throw new Error("Generated cycle did not match the four-phase structure, retest checkpoints, or planned session total");
      }
      for (const { sample_class: sample } of cycle.phases) {
        if (!sample?.simplification || !sample.progression || sample.blocks.length < 4 || sample.blocks.length > 6
          || sample.blocks.some(({ minutes, title, instruction }) => !Number.isInteger(minutes) || minutes < 1 || !title || !instruction)
          || sample.blocks.reduce((sum, block) => sum + block.minutes, 0) !== sample.duration_minutes) {
          throw new Error("Generated sample class has invalid content or timing");
        }
      }
      return plan;
    };
    const first = await assess(studentPath, teacher, "initial", 3, data);
    const directoryEntry = async () => {
      const { value: { students } } = await request("/api/students", { cookie: teacher });
      return students.find((entry) => entry.id === student.id);
    };
    if ((await directoryEntry())?.status !== "pending-plan") throw new Error("Completed intake did not enter course planning");
    const totalSessions = 60;
    const firstPlan = await planCycle(first.draft, totalSessions);
    const { cycle, retests } = firstPlan.content;
    console.log("合成初评周期规划", JSON.stringify({ cycle, retests }));
    const { value: staffReport } = await request(`${studentPath}/report-preview`, { cookie: teacher });
    const savedPlan = staffReport.plans.find(({ id }) => id === firstPlan.id);
    if (staffReport.version !== 2 || savedPlan?.timeline?.total_sessions !== totalSessions
      || !savedPlan.content.cycle?.phases.every(({ sample_class: sample }) => sample?.blocks?.length)) {
      throw new Error("Saved training total was not reflected in the authorized report timeline");
    }
    const { value: { plan: published } } = await publish(firstPlan);
    const active = await directoryEntry();
    if (active?.status !== "training" || active.progress?.total_sessions !== totalSessions || active.progress.completed_sessions !== 0) {
      throw new Error("The published stage did not enter training with its saved progress");
    }
    await request(`${studentPath}/progress`, {
      method: "PATCH", cookie: teacher,
      data: { plan_id: firstPlan.id, completed_sessions: 8 },
    });
    const replacement = await planCycle(published, 36);
    const before = await directoryEntry();
    if (replacement.id === firstPlan.id || replacement.status !== "draft" || before?.plan_id !== firstPlan.id
      || before.progress?.total_sessions !== totalSessions || before.progress.completed_sessions !== 8) {
      throw new Error("Regeneration overwrote the active plan or progress before confirmation");
    }
    await publish(replacement);
    const after = await directoryEntry();
    if (after?.plan_id !== replacement.id || after.progress?.total_sessions !== 36 || after.progress.completed_sessions !== 8) {
      throw new Error("Replacement did not carry forward the completed sessions");
    }
    console.log("同轮重新生成通过，确认发布后从 60 节改为 36 节，已上 8 节保留。");
    await request(`${studentPath}/progress`, {
      method: "PATCH", cookie: teacher,
      data: { plan_id: replacement.id, completed_sessions: 36 },
    });
    if ((await directoryEntry())?.status !== "reassess") throw new Error("Completed stage did not become ready for reassessment");
    console.log("档案状态与周期：待设定节数、已保存课次、训练中和待复评均已核对。");
    const second = await assess(studentPath, teacher, "review", 1, { consent: true, confirm_review_consent: true });
    if (second.draft.stage !== 2 || second.state.source_plan_id !== replacement.id || second.state.comparison_id !== first.state.id) {
      throw new Error("The first reassessment did not reference the initial photos and first published plan.");
    }
    const secondPlan = await planCycle(second.draft, 48);
    await publish(secondPlan);
    const third = await assess(studentPath, teacher, "review", 0, { consent: true, confirm_review_consent: true });
    if (third.draft.stage !== 3 || third.state.source_plan_id !== second.draft.id || third.state.comparison_id !== second.state.id) {
      throw new Error("The second reassessment did not reference the immediately preceding photos and published plan.");
    }
    const { value: final } = await request(studentPath, { cookie: teacher });
    if (final.plans.length !== 2 || !final.plans.some((plan) => plan.status === "published" && plan.id === secondPlan.id)
      || final.assessments.filter((assessment) => assessment.published).length !== 2
      || final.assessments.find(({ id }) => id === second.state.id)?.source_plan_id !== replacement.id) {
      throw new Error("Superseded plan retained or original assessment references lost");
    }
    console.log("真实模型通过能力探针、三视图初评、重新生成、两轮方案发布和两次阶段照片复测。");
  } finally {
    await request("/api/settings", {
      method: "PATCH", cookie: admin, data: { values: Object.fromEntries(Object.keys(model).map((key) => [key, null])) },
    });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
