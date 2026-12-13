import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  assembleCyclePlan, CyclePhaseError, generateCycleOutline, generateCyclePhase,
  type CycleGenerationInput, type CycleOutline, type CyclePhaseDetail,
} from "./cycle-model";
import { modelTextOutput, sendModelStream } from "./evaluation/model-sse-fixture";
import { ModelError } from "./model";

test("a validated outline and four separately generated classes form one progressive cycle", async () => {
  function sampleClass(main: string) {
    return {
      duration_minutes: 60,
      blocks: [
        { title: "准备", minutes: 5, instruction: "坐姿自然呼吸。" },
        { title: "热身", minutes: 10, instruction: "坐姿侧伸展配合呼吸。" },
        { title: "组合练习", minutes: 20, instruction: main },
        { title: "串联", minutes: 15, instruction: "山式起始，连接侧伸展和回正。" },
        { title: "放松", minutes: 10, instruction: "仰卧放松，复看练后体感。" },
      ],
      simplification: "吃力时缩小幅度或改坐姿。",
      progression: "保持自然呼吸且能平稳回正后再增加难度。",
    };
  }
  const cyclePayload = {
    focus: "稳肩带 · 立核心 · 顺呼吸",
    retests: [
      { lesson: 12, views: "正 / 侧", focus: "复拍双肩水平度与骨盆中立位。" },
      { lesson: 24, views: "三视角", focus: "复测站姿对称性与核心耐力。" },
      { lesson: 36, views: "全套对比", focus: "阶段终评三视图总对比。" },
    ],
    cycle: {
      weekly_lessons: 3,
      phases: [
        { sample_class: sampleClass("仰卧交替滑腿，呼气滑出。"), title: "适应与呼吸唤醒", lessons: 6, guidance: "以腹式呼吸和仰卧骨盆时钟为主，确认无痛边界。", target: "建立轻松对称站姿与呼吸控制。", milestone: "舒适范围确认", weekly_action: "每周：3 次腹式呼吸与肩带释放", daily_action: "每日：睡前 5 分钟仰卧减压" },
        { sample_class: sampleClass("扶墙半下犬式配合普拉提站姿控制。"), title: "力线修正与肩带", lessons: 12, guidance: "加入靠墙天使与猫牛胸椎伸展，稳定肩胛下沉。", target: "减轻高低肩代偿与颈前引。", milestone: "第 12 节中段复拍", weekly_action: "每周：3 次胸椎伸展与靠墙对齐", daily_action: "每日：久坐 45 分钟起身伸展" },
        { sample_class: sampleClass("桥式结合垫上普拉提交替踏步。"), title: "核心耐力强化", lessons: 12, guidance: "在死虫与低幅臀桥中保持核心稳定与顺畅呼吸。", target: "巩固腰骶核心耐力与下肢支撑。", milestone: "第 24 节三视图复测", weekly_action: "每周：3 次核心耐力整合练习", daily_action: "每日：保持足底三点接地意识" },
        { sample_class: sampleClass("山式串联战士二式，自主放慢节奏。"), title: "巩固与日常迁移", lessons: 6, guidance: "将正位站姿与核心激活串联入日常站坐行走。", target: "形成稳定可维持的体态控制。", milestone: "第 36 节期末验收", weekly_action: "每周：2–3 次整合串联与复盘", daily_action: "每日：居家 10 分钟呼吸巩固" },
      ],
    },
  };
  const outlineResponse: CycleOutline = {
    focus: cyclePayload.focus,
    retests: cyclePayload.retests,
    phases: cyclePayload.cycle.phases.map(({ title, lessons, target, milestone, sample_class: sample }) => ({
      title, lessons, target, milestone, practice: sample.blocks[2].instruction,
    })),
  };
  const responses: CyclePhaseDetail[] = cyclePayload.cycle.phases.map(({ guidance, weekly_action, daily_action, sample_class }, i) => ({
    phase: i + 1, guidance, weekly_action, daily_action, sample_class,
  }));
  const requests: {
    format: string;
    strict: boolean;
    store: boolean;
    stream: boolean;
    instructions: string;
    payload: Record<string, unknown> & { assigned_phases?: number[] };
  }[] = [];
  let outputLimits: { minItems: number; maxItems: number; items: { properties: { views: { maxLength: number }; focus: { maxLength: number } } } } | undefined;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const { name: format, strict, schema } = body.text.format;
    const payload = JSON.parse(body.input[0].content[0].text);
    requests.push({ format, strict, stream: body.stream, store: body.store, instructions: body.instructions, payload });
    const phase = payload.assigned_phases?.[0];
    if (!phase) outputLimits = schema.properties.retests;
    sendModelStream(response, {
      id: phase ? `resp_phase_${phase}` : "resp_outline",
      output: modelTextOutput(phase ? { phases: [responses[phase - 1]] } : outlineResponse),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const config = {
      base_url: `http://127.0.0.1:${address.port}/v1`,
      api_key: "test-local",
      model_id: "stub-vision",
      timeout_ms: 4000,
    };
    const input: CycleGenerationInput = {
      assessment_summary: "站姿显示画面右侧肩位略低。",
      experience: "初次接触普拉提",
      feedback: "希望抬手晾衣时更轻松",
      discomfort: "腕部不适",
      precautions: "不适即停",
      professional_advice: "选择舒适活动范围",
      restrictions: "避免腕部负重",
      screening_tests: [{ name: "小幅抬手", purpose: "观察抬手舒适度", observe: "观察是否耸肩", record: "记录耸肩时点" }],
      history: "既往腕部受伤",
      observations: [{ title: "高低肩", text: "画面右肩略低", severity: "mild", source: "photo", view: "front", evidence: "正面站姿肩线", impact: null, comparable: null }],
      plan: {
        goals: ["体态调整"],
        rationale: "每节课 60 分钟，先建立呼吸与对称支撑，再逐步加强核心耐力。",
        training_directions: [
          { title: "骨盆中立与核心唤醒", target: "建立轻松稳定的躯干支撑感。", guidance: "练习猫牛与死虫基础呼吸。" },
        ],
        focus: "对称站姿 · 核心唤醒",
        cycle_recommendation: { recommended_min: 24, recommended_max: 36, weekly_lessons: 3 },
      },
      total_sessions: 36,
      weekly_lessons: 3,
    };
    const { outline, request_id: outlineId } = await generateCycleOutline(config, input);
    assert.deepEqual(outline, outlineResponse);
    assert.equal(outlineId, "resp_outline");
    const [outlineRequest] = requests;
    assert.equal(outlineRequest.format, "yoga_cycle_outline");
    assert.match(outlineRequest.instructions, /四段相加等于 36.*12、24、36/u);
    assert.match(outlineRequest.instructions, /紧邻的上次已完成评估/);
    assert.match(outlineRequest.instructions, /不要求另拍动作/);
    assert.equal(outputLimits?.minItems, 3);
    assert.equal(outputLimits?.maxItems, 3);
    assert.equal(outputLimits?.items.properties.views.maxLength, 20);
    assert.equal(outputLimits?.items.properties.focus.maxLength, 200);
    assert.deepEqual(outlineRequest.payload.observations, input.observations);
    assert.deepEqual(outlineRequest.payload.screening_tests, input.screening_tests);
    const details = await Promise.all([1, 2, 3, 4].map(async (phase) => {
      const part = await generateCyclePhase(config, input, outline, phase);
      assert.equal(part.request_id, `resp_phase_${phase}`);
      return part.detail;
    }));
    assert.equal(requests.length, 5);
    for (const { format, strict, store, stream, instructions, payload } of requests) {
      assert.ok(strict && stream && !store);
      assert.equal(payload.total_sessions, 36);
      assert.equal(payload.weekly_lessons, 3);
      assert.equal(payload.rationale, input.plan.rationale);
      assert.equal(payload.duration_minutes, 60);
      assert.match(instructions, /瑜伽体式与普拉提/);
      assert.match(instructions, /垫上或器械/);
      assert.match(instructions, /居家.*无需器械/);
      assert.deepEqual(payload.background, {
        experience: input.experience, feedback: input.feedback, history: input.history,
      });
      assert.deepEqual(payload.training_limits, {
        discomfort: input.discomfort, precautions: input.precautions,
        restrictions: input.restrictions, professional_advice: input.professional_advice,
      });
      if (payload.assigned_phases) {
        assert.equal(format, "yoga_cycle_expand_1");
        assert.equal(payload.assigned_phases.length, 1);
        assert.deepEqual(payload.outline, outline);
        assert.deepEqual(payload.screening_tests, payload.assigned_phases[0] === 1 ? input.screening_tests : undefined);
      }
    }
    const generated = assembleCyclePlan(input, outline, details);
    assert.equal(generated.cycle.recommended_min, 24);
    assert.equal(generated.cycle.recommended_max, 36);
    assert.equal(generated.cycle.weekly_lessons, 3);
    assert.deepEqual(generated.cycle.phases, cyclePayload.cycle.phases);
    assert.deepEqual(generated.retests, cyclePayload.retests);
    assert.equal(generated.focus, "稳肩带 · 立核心 · 顺呼吸");

    // The worker can identify the exact invalid checkpoints and reuse the rest.
    const failsAt = (...numbers: number[]) => (error: unknown) => {
      assert.ok(error instanceof CyclePhaseError);
      assert.deepEqual(error.phase_numbers, numbers);
      return true;
    };
    assert.throws(() => assembleCyclePlan(input, outline, details.slice(0, 3)), failsAt(4));
    const [one, two, three, four] = details;
    assert.throws(() => assembleCyclePlan(input, outline, [two, one, three, four]), failsAt(1, 2));
    assert.throws(() => assembleCyclePlan(input, outline, [one, one, three, four]), failsAt(2));
    assert.throws(() => assembleCyclePlan(input, outline, [...details, four]), ModelError);
    const repeated = [one, { ...two, sample_class: one.sample_class }, three, { ...four, sample_class: three.sample_class }];
    assert.throws(() => assembleCyclePlan(input, outline, repeated), failsAt(2, 4));
    const changedWarmup = structuredClone(one.sample_class);
    changedWarmup.blocks[1].instruction = "坐姿轻轻转肩。";
    assert.throws(() => assembleCyclePlan(input, outline, [one, { ...two, sample_class: changedWarmup }, three, four]), failsAt(2));
    const changedReps = [one, two].map((detail, index) => {
      const sample = structuredClone(one.sample_class);
      sample.blocks[2].instruction += index ? "6次" : "四次";
      return { ...detail, sample_class: sample };
    });
    assert.throws(() => assembleCyclePlan(input, outline, [...changedReps, three, four]), failsAt(2));
    const retry = await generateCyclePhase(config, input, outline, 2, undefined, [one, three, four]);
    assert.deepEqual(retry.detail, two);
    assert.equal(requests.at(-1)?.payload.rationale, input.plan.rationale);
    assert.equal(requests.at(-1)?.payload.duration_minutes, 60);
    assert.deepEqual(requests.at(-1)?.payload.completed_practices, [one, three, four].map((part) => ({
      phase: part.phase, blocks: part.sample_class.blocks.map(({ title }) => title),
    })));

    // The five blocks add up to 60, but the only explicit course length is in the edited rationale.
    const shortInput = { ...input, plan: { ...input.plan, rationale: "每节仅45分钟，前两个阶段不安排手腕支撑。" } };
    await assert.rejects(generateCyclePhase(config, shortInput, outline, 2), failsAt(2));
    assert.equal(requests.at(-1)?.payload.rationale, shortInput.plan.rationale);
    assert.equal(requests.at(-1)?.payload.duration_minutes, 45);
    const shortDetails = structuredClone(details);
    for (const { sample_class: lesson } of shortDetails) {
      lesson.duration_minutes = 45;
      lesson.blocks.forEach((block, i) => { block.minutes = [5, 5, 15, 15, 5][i]; });
    }
    const retained = shortDetails.filter((detail) => detail.phase !== 2);
    assert.throws(() => assembleCyclePlan(shortInput, outline, [shortDetails[0], two, ...shortDetails.slice(2)]), failsAt(2));
    await assert.rejects(generateCyclePhase(config, shortInput, outline, 2, undefined, retained), failsAt(2));
    responses[1] = shortDetails[1];
    const fixed = await generateCyclePhase(config, shortInput, outline, 2, undefined, retained);
    assert.equal(requests.at(-1)?.payload.rationale, shortInput.plan.rationale);
    assert.equal(requests.at(-1)?.payload.duration_minutes, 45);
    assert.deepEqual(fixed.detail, shortDetails[1]);
    assert.equal(assembleCyclePlan(shortInput, outline, shortDetails).cycle.phases[1].sample_class.duration_minutes, 45);

    const [first] = responses;
    const valid = first.sample_class;
    first.sample_class = four.sample_class;
    await assert.rejects(generateCyclePhase(config, input, outline, 1, undefined, [two, three, four]), failsAt(1));
    for (const invalid of [
      { ...valid, duration_minutes: 59 },
      { ...valid, simplification: " " },
      { ...valid, progression: "" },
      { ...valid, duration_minutes: 35, blocks: valid.blocks.slice(0, 3) },
      { ...valid, duration_minutes: 70, blocks: [...valid.blocks, valid.blocks[0], valid.blocks[0]] },
      { ...valid, blocks: valid.blocks.map((block, i) => ({ ...block, minutes: [0, 15, 20, 15, 10][i] })) },
      { ...valid, blocks: valid.blocks.map((block, i) => ({ ...block, minutes: [5.5, 9.5, 20, 15, 10][i] })) },
      { ...valid, blocks: valid.blocks.map((block) => ({ ...block, instruction: "同一主练反复出现。" })) },
    ]) {
      first.sample_class = invalid;
      await assert.rejects(generateCyclePhase(config, input, outline, 1), failsAt(1));
    }
    Reflect.deleteProperty(first, "sample_class");
    await assert.rejects(generateCyclePhase(config, input, outline, 1), failsAt(1));
    first.sample_class = valid;
    first.phase = 2;
    await assert.rejects(generateCyclePhase(config, input, outline, 1), failsAt(1));
    const validCount = requests.length;
    await assert.rejects(generateCyclePhase(config, input, outline, 0), ModelError);
    assert.equal(requests.length, validCount);
    await assert.rejects(generateCycleOutline(config, { ...input, total_sessions: 48 }), /四阶段合计 36 节，和选定的 48 节不符/u);
    for (const lessons of [[12, 12, 36], [12, 24, 35]]) {
      outlineResponse.retests = cyclePayload.retests.map((retest, index) => ({ ...retest, lesson: lessons[index] }));
      await assert.rejects(generateCycleOutline(config, input), /复测节点应逐次递增并在第 36 节结束/u);
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("the planner and storage require all four classes", async (t) => {
  if (process.env.NODE_ENV === "production") return t.skip("Development model disabled");
  const original = process.env.YOGA_MODEL_MODE;
  process.env.YOGA_MODEL_MODE = "mock";
  try {
    const plan = {
      goals: ["练习呼吸与动作配合"],
      rationale: "每节仅45分钟，先复核当日身体感受。",
      training_directions: [{ title: "站姿控制", guidance: "感受双脚支撑。" }],
      expected_at: null,
    };
    const config = { api_key: "", model_id: "", base_url: "", timeout_ms: 1000 };
    const input = { assessment_summary: "合成初评", observations: [], plan, total_sessions: 12, weekly_lessons: 2 };
    const { outline } = await generateCycleOutline(config, input);
    const parts = await Promise.all([1, 2, 3, 4].map((phase) => generateCyclePhase(config, input, outline, phase)));
    const result = assembleCyclePlan(input, outline, parts.map(({ detail }) => detail));
    const { planSchema } = await import("@/lib/contracts");
    const { completeCycleTotal } = await import("@/lib/training-cycle");
    const saved = planSchema.parse({ ...plan, ...result });
    const classes = saved.cycle!.phases.map((phase) => phase.sample_class);
    assert.ok(classes.every((sample) => sample?.blocks.length && sample.blocks.length >= 4));
    assert.ok(classes.every((sample) => sample.duration_minutes === 45));
    assert.equal(completeCycleTotal(saved.cycle, saved.retests), 12);
    Reflect.deleteProperty(saved.cycle!.phases[0], "sample_class");
    assert.equal(completeCycleTotal(saved.cycle, saved.retests), null);
    for (const phase of saved.cycle!.phases) Reflect.deleteProperty(phase, "sample_class");
    assert.equal(completeCycleTotal(saved.cycle, saved.retests), null);
    assert.equal(planSchema.safeParse(saved).success, false);
  } finally {
    if (original === undefined) delete process.env.YOGA_MODEL_MODE;
    else process.env.YOGA_MODEL_MODE = original;
  }
});
