import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import sharp from "sharp";
import { blankAssessment } from "@/lib/contracts";
import { generateCyclePlan, generateEvaluation, ModelError, probeOpenAI, type CycleGenerationInput } from "@/server/model";
import type { EvaluationSnapshot } from "@/server/schema";
import { normalizePhoto, StorageError } from "@/server/storage";

test("photo normalization uses verified image data and strips metadata", async () => {
  for (const format of ["jpeg", "png", "webp"] as const) {
    const bytes = await sharp({ create: {
      width: 12,
      height: 25,
      channels: 3,
      background: "#245238",
    } }).toFormat(format).toBuffer();
    const normalized = await normalizePhoto(new Blob([new Uint8Array(bytes)]));
    assert.equal(normalized.content_type, "image/jpeg");
    assert.equal(normalized.width_px, 12);
    assert.equal(normalized.height_px, 25);
    const decoded = await sharp(normalized.bytes).metadata();
    assert.equal(decoded.format, "jpeg");
    assert.equal(decoded.exif, undefined);
  }
  await assert.rejects(normalizePhoto(new Blob(["<svg/>"])), StorageError);
});

test("OpenAI probe sends a synthetic image and rejects an incorrect structured result", async () => {
  let incorrect = false;
  let requestError: unknown;
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.url, "/v1/responses");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(body.store, false);
      assert.equal(body.text.format.type, "json_schema");
      assert.equal(body.text.format.strict, true);
      const item = body.input[0].content[1];
      assert.equal(item.type, "input_image");
      assert.match(item.image_url, /^data:image\/png;base64,/);
      const pixels = await sharp(Buffer.from(item.image_url.split(",")[1], "base64")).raw().toBuffer();
      const actual = pixels[0] === 255 ? "red" : pixels[1] === 255 ? "green" : "blue";
      const color = incorrect ? (actual === "red" ? "blue" : "red") : actual;
      response.writeHead(200, { "content-type": "application/json", "x-request-id": "resp_cycle_36" }).end(JSON.stringify({
        id: "resp_local",
        status: "completed",
        output: [{
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: JSON.stringify({ color }) }],
        }],
      }));
    } catch (error) {
      requestError = error;
      response.writeHead(500).end();
    }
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
    await probeOpenAI(config);
    incorrect = true;
    await assert.rejects(probeOpenAI(config), (error) => error instanceof ModelError && error.connected);
    assert.equal(requestError, undefined);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("generateEvaluation preserves assessment details and leaves detailed planning for the cycle request", async () => {
  const samplePayload = {
    mismatched_views: [] as string[],
    analysis_result: {
      summary: "站姿肩线略有高低，抬手到末段时会耸肩。先练舒适抬手，再和老师核对同一高度的动作。",
      observations: [
        {
          title: "肩线略有高低",
          text: "正面站姿画面右侧肩峰略低于左侧。",
          source: "photo",
          view: "front",
          evidence: "本次正面照可见画面右肩略低，背面照对应肩位也略低。",
          impact: "你反馈连续伏案后肩颈发紧。",
          comparable: null as boolean | null,
          severity: "mild",
          measure: null,
          reference: null,
        },
        {
          title: "体重偏轻 · BMI偏低",
          text: "身高 175cm、体重 52kg，BMI 17.0 低于成人参考范围下限 18.5。",
          source: "metric",
          view: null,
          evidence: "初评实测身高 175cm、体重 52kg，推算 BMI 17.0。",
          impact: null,
          comparable: null,
          severity: "moderate",
          measure: "BMI 17.0",
          reference: "参考下限 18.5",
        },
      ],
      highlights: [
        "正面观头颈位于身体中线附近。",
        "你已经找到一种缓解紧绷感的方法，起身走动后会轻松些。",
      ],
      review_notes: ["建议先在同等光线与对称站姿下核对两侧肩峰高度。"],
      details: {
        grade: "B" as string | null,
        status: "肩线略有高低，体重偏轻",
        priority: "先确认抬手的舒适范围",
        daily_impact: "连续伏案后肩颈发紧",
        outlook: "抬手舒适后可逐渐增加幅度",
        chain: [{ text: "抬手到末段时肩膀也会抬高，可一起练抬手与肩带控制。", evidence: "老师现场观察到上举末段耸肩。" }],
        causes: [{ text: "连续伏案的时间可能影响肩颈舒适度，留意走动前后的感受。", evidence: "本人反馈伏案后肩颈紧，走动后减轻。" }],
        risks: [{ text: "肩颈已经发紧时，应避免勉强保持高位抬手。", evidence: "本人反馈肩颈紧，老师观察到上举末段耸肩。" }],
        risk_advice: "先在舒适范围内抬手。",
        priorities: [
          { title: "舒适抬手", note: "找到轻松抬手的高度" },
          { title: "肩带控制", note: "减少抬手末段耸肩" },
          { title: "日常应用", note: "带回取放物品的动作" },
        ],
      },
      posture_metrics: [
        { label: "双肩高低差", value: 1.2, unit: "cm", normal_min: null, normal_max: null, view: "front", note: "老师现场实测双肩峰高度差", target: "同姿势复测" },
      ],
      photo_marks: [
        { view: "front", caption: "肩差 1.2cm", line: true, points: [{ x: 30, y: 27 }, { x: 70, y: 29 }] },
      ],
    },
    plan: {
      goals: ["体态调整"],
      rationale: "先在瑜伽山式中找舒适的抬手高度，再用垫上普拉提练肩带控制。",
      training_directions: [
        { title: "舒适抬手", target: "找到能轻松呼吸的抬手高度", guidance: "山式中缓慢抬手，肩颈发紧时停下，和老师核对抬手高度。" },
        { title: "肩带控制", target: "抬手时减少耸肩", guidance: "仰卧屈膝做垫上普拉提手臂画弧，出现不适即停，再观察站姿抬手时的肩位。" },
      ],
      focus: "舒适抬手 · 肩带控制",
      retests: [
        { lesson: 12, views: "正 / 侧", focus: "对比双肩水平线与站姿重心。" },
        { lesson: 24, views: "三视角", focus: "同机位核对肩线与躯干对称。" },
        { lesson: 48, views: "全套对比", focus: "全视角对称度与体重变化终评。" },
      ],
      nutrition: {
        basis: "未录入特殊饮食习惯，结合偏瘦指标提供均衡搭配参考。",
        daily_kcal: 1900,
        macros: [
          { label: "蛋白", percent: 25, note: "增肌护关节" },
          { label: "碳水", percent: 50, note: "稳定供能" },
          { label: "脂肪", percent: 25, note: "均衡营养" },
        ],
        hydration: "饮水 1,800–2,000 ml · 少喝含糖饮料",
        weight_goal: null,
        meals: [
          { label: "早餐", suggestion: "牛奶或豆浆、水煮蛋与全麦面包。", alternative: "小米粥、豆腐干与坚果一小把。" },
          { label: "午餐", suggestion: "杂粮米饭、瘦肉或鱼类与时蔬。", alternative: "面条、煎蛋与焯拌绿叶菜。" },
          { label: "晚餐", suggestion: "薯类主食、豆制品与清炒时蔬。", alternative: "米饭、蒸鸡胸与菌菇汤。" },
        ],
        training_day: "练习前 1 小时保持清淡饱腹感，练习后正常补充蛋白质与主食并适量饮水。",
      },
      recovery: {
        basis: "未录入作息异常，提供常规日常恢复习惯参考。",
        sleep_hours: "7.5–8 小时 / 晚",
        positions: [
          { title: "仰卧 · 膝下垫薄枕", text: "放松腰背，减少晨起僵硬。" },
          { title: "侧卧 · 双膝夹软枕", text: "保持骨盆中立，减少扭转。" },
        ],
        routine: "睡前放松：腹式呼吸 5′ + 猫牛式",
        steps: [
          { label: "起床", action: "固定起床后做 2 分钟轻柔伸展与深呼吸。" },
          { label: "白天", action: "每久坐 45 分钟起身活动肩颈并换侧挎包。" },
          { label: "睡前", action: "睡前减少屏幕时间，保持卧室暗光安静。" },
          { label: "练习后恢复", action: "练习后留意次日疲劳度，不适时向老师反馈调轻强度。" },
        ],
        review: "阶段末核对精力状态与肩颈放松感受。",
      },
      expected_at: null,
      cycle_recommendation: { recommended_min: 36, recommended_max: 48, weekly_lessons: 3 },
      cycle: {
        recommended_min: 36,
        recommended_max: 48,
        weekly_lessons: 3,
        phases: [
          { title: "适应激活期", guidance: "以呼吸和核心唤醒为主，建立双脚与骨盆稳定。", target: "熟悉正确呼吸与站姿发力。", milestone: "初评建档", weekly_action: "每周：3 次呼吸与死虫激活", daily_action: "每日：睡前 5′ 腹式呼吸" },
          { title: "力线矫正期", guidance: "加入对称伸展与轻负荷肩带控制，减少代偿。", target: "改善高低肩与躯干稳定。", milestone: "力线复查", weekly_action: "每周：3 次对称伸展与肩带控制", daily_action: "每日：久坐 45′ 起身活动" },
          { title: "核心强化期", guidance: "循序提升核心耐力与全身协调稳定性。", target: "巩固对称姿态控制。", milestone: "阶段复测", weekly_action: "每周：3 次核心耐力串联", daily_action: "每日：均衡三餐不节食" },
          { title: "巩固保持期", guidance: "整合站坐走日常习惯，复拍三视图对比变化。", target: "形成稳定日常体态习惯。", milestone: "习惯巩固", weekly_action: "每周：2–3 次站坐走整合", daily_action: "每日：居家 15′ 巩固" },
        ],
      },
    },
  };
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "resp_cycle_36" }).end(JSON.stringify({
      id: "resp_eval_local",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(samplePayload) }],
      }],
    }));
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
    const snapshot: EvaluationSnapshot = {
      kind: "evaluation",
      input: {
        ...blankAssessment,
        age: 26,
        gender: "female",
        height_cm: 175,
        weight_kg: 52,
        consent: true,
        goals: ["体态调整"],
        discomfort: "连续伏案后肩颈紧，走动后减轻。",
        feedback: "老师观察到上举末段耸肩，现场实测双肩峰高度差1.2cm。",
        professional_advice: "",
      },
      photo_groups: [],
      source_plan: null,
    };
    const generated = await generateEvaluation(config, snapshot);
    assert.equal(generated.analysis_result.highlights.length, 2);
    assert.equal(generated.analysis_result.details?.outlook, "抬手舒适后可逐渐增加幅度");
    assert.equal(generated.analysis_result.details?.grade, "B");
    assert.deepEqual(generated.analysis_result.observations.map((item) => item.severity), ["mild", "moderate"]);
    assert.deepEqual(generated.analysis_result.details?.chain, samplePayload.analysis_result.details.chain);
    assert.deepEqual(generated.analysis_result.details?.causes, samplePayload.analysis_result.details.causes);
    assert.equal(generated.analysis_result.details?.risks.length, 1);
    assert.deepEqual(generated.plan.cycle_recommendation, { recommended_min: 36, recommended_max: 48, weekly_lessons: 3 });
    assert.equal(generated.plan.cycle, undefined);
    assert.deepEqual(generated.analysis_result.posture_metrics?.map(({ label, value, unit }) => [label, value, unit]), [["双肩高低差", 1.2, "cm"]]);
    assert.equal(generated.analysis_result.photo_marks?.[0].points.length, 2);
    assert.equal(generated.analysis_result.observations[1].measure, "BMI 17.0");
    assert.equal(generated.analysis_result.details?.priorities?.length, 3);
    assert.equal(generated.plan.nutrition?.daily_kcal, 1900);
    assert.equal(generated.plan.nutrition?.macros?.reduce((sum, { percent }) => sum + percent, 0), 100);
    assert.equal(generated.plan.recovery?.positions?.length, 2);
    assert.equal(generated.plan.retests, undefined);
    assert.equal(generated.plan.focus, "舒适抬手 · 肩带控制");
    assert.deepEqual(generated.plan.training_directions, samplePayload.plan.training_directions);
    const youth = await generateEvaluation(config, {
      ...snapshot,
      input: { ...snapshot.input, age: 17 },
    });
    assert.equal(youth.plan.nutrition?.daily_kcal, null);
    assert.deepEqual(youth.plan.nutrition?.macros, []);
    assert.equal(youth.plan.nutrition?.meals.length, 3);

    samplePayload.mismatched_views = ["back", "side"];
    await assert.rejects(generateEvaluation(config, snapshot), /背面.*侧面.*视角/);
    samplePayload.mismatched_views = [];
    samplePayload.analysis_result.details.grade = null;
    samplePayload.analysis_result.details.chain = [];
    samplePayload.analysis_result.observations[0].comparable = false;
    const tentative = await generateEvaluation(config, snapshot);
    assert.equal(tentative.analysis_result.details?.grade, undefined);
    assert.deepEqual(tentative.analysis_result.details?.chain, []);
    assert.equal(tentative.analysis_result.details?.causes.length, 1);
    assert.equal(tentative.analysis_result.details?.outlook, samplePayload.analysis_result.details.outlook);
    assert.equal(tentative.analysis_result.observations[0].severity, null);

    samplePayload.analysis_result.details.causes = [];
    samplePayload.analysis_result.details.outlook = "";
    const limited = await generateEvaluation(config, snapshot);
    assert.equal(limited.analysis_result.details?.grade, undefined);
    assert.equal(limited.analysis_result.details?.outlook, "");
    assert.deepEqual(limited.analysis_result.details?.chain, []);
    assert.deepEqual(limited.analysis_result.details?.causes, []);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("assessment results saved before v8 (no grade or severity) still parse", async () => {
  const { assessmentResultSchema } = await import("@/lib/contracts");
  const legacy = assessmentResultSchema.parse({
    summary: "合成历史记录。",
    observations: [{
      title: "肩线待核对", text: "合成观察。", view: "front", evidence: "本次评估 · 正面",
      comparable: null, impact: null, source: "photo",
    }],
    review_notes: [],
    highlights: [],
    details: { status: "合成", priority: "合成", daily_impact: "合成", outlook: "合成", chain: [], causes: [], risks: [] },
  });
  assert.equal(legacy.details?.grade, undefined);
  assert.equal(legacy.observations[0].severity, undefined);
});

test("generateEvaluation supports rich 5-observation v10 posture analysis and 4 highlights", async () => {
  const richPayload = {
    mismatched_views: [] as string[],
    analysis_result: {
      summary: "本次初评整体为 B 级轻度失衡，存在骨盆后倾、高低肩与头前伸倾向，系统训练可明显改善。建议先建立骨盆中立与核心稳定，再同步纠正肩颈与下肢力线并配合均衡营养。",
      observations: [
        { title: "骨盆后倾倾向", text: "侧面站姿骨盆略后倾，腰曲偏平。后侧腘绳肌可能偏紧，深层核心控制待加强。", source: "photo", view: "side", evidence: "本次评估 · 侧面（左侧）骨盆标志点", impact: "久坐或站姿久站时腰骶容易僵硬，下犬式易出现代偿拱背。", comparable: null, severity: "moderate", measure: "13.5°", reference: "正常范围 5°–10°" },
        { title: "双肩高低差", text: "正面站姿画面左侧肩峰略高。上斜方肌可能长期代偿紧绷，下斜方肌力量较弱。", source: "photo", view: "front", evidence: "本次评估 · 正面肩峰水平线", impact: "单侧背包或支撑类体式时更容易感到肩颈酸紧。", comparable: null, severity: "mild", measure: "1.4 cm", reference: "目标 ≤0.8 cm" },
        { title: "头前伸趋势", text: "侧面耳垂重心略超肩峰前缘。胸锁乳突肌及上颈段偏紧，深层颈屈肌激活不足。", source: "photo", view: "side", evidence: "本次评估 · 侧面（左侧）耳垂—肩峰垂线", impact: "伏案工作后颈后容易疲劳，仰卧开胸时头部容易悬空。", comparable: null, severity: "mild", measure: "2.6 cm", reference: "正常参考 ≤1.5 cm" },
        { title: "双膝微内扣趋势", text: "正面站立髌骨略向内聚，膝间距偏宽。臀中肌稳定性偏弱，足底内侧承受负荷偏多。", source: "photo", view: "front", evidence: "本次评估 · 正面双膝与踝关节力线", impact: "站姿平衡与弓步蹲时膝内侧容易借力发紧。", comparable: null, severity: "mild", measure: "2.4 cm", reference: "正常参考 <1.5 cm" },
        { title: "体重略超上限", text: "身高 162cm、体重 64kg，成人 BMI 24.4 略高于常规参考上限。下肢与腰骶支撑负荷稍增。", source: "metric", view: null, evidence: "初评实测身高 162cm、体重 64kg，推算 BMI 24.4。", impact: "久站与跳跃/承重支撑动作下肢疲劳感会来得更快。", comparable: null, severity: "mild", measure: "BMI 24.4", reference: "健康上限 63kg · 建议减重 1kg" },
      ],
      highlights: [
        "背面脊柱中线整体顺直，未见明显侧弯代偿。",
        "无既往关节损伤或手术史，循序介入条件良好。",
        "上肢伸展对称性尚可，双侧关节活动空间接近。",
        "现有失衡均处于轻至中度早期阶段，纠正效率高。",
      ],
      review_notes: [
        "正面与背面照片请老师现场确认画面左右对应的学生实际侧别。",
        "首节课前先复核久坐后腰骶与颈后耐受度。",
      ],
      details: {
        grade: "B",
        status: "轻度多节段代偿，处于早期易调整阶段",
        priority: "先稳定骨盆中立，再疏通肩颈与下肢力线",
        daily_impact: "久坐伏案后腰骶与颈肩容易累，站姿重心略偏",
        outlook: "系统训练可明显改善",
        chain: [
          { text: "骨盆中立位失稳带动胸椎代偿微驼与头部前伸。", evidence: "侧面（左侧）耳垂—肩峰—骨盆垂线对比。" },
          { text: "双肩高低差诱发单侧斜方肌持续张力并影响胸廓呼吸。", evidence: "正面双肩肩峰水平对照。" },
          { text: "臀中肌激活不足令下肢站立重心微内移，增加膝周负荷。", evidence: "正面膝间距与下肢力线及 BMI 24.4。" },
        ],
        causes: [
          { text: "日常久坐伏案伴低头看屏习惯易导致头前伸与骨盆后倾。", evidence: "侧面三节段姿态与档案日常描述。" },
          { text: "单侧承重或翘二郎腿习惯拉大双肩与骨盆左右差异。", evidence: "正面肩线与背面腰线对比。" },
          { text: "核心与臀中肌力量耐力偏弱，站立支撑容易借用上斜方肌和腰部代偿。", evidence: "全视角力线评估。" },
        ],
        risks: [
          { text: "若骨盆与肩颈长期未调整，伏案或久站后的腰背僵硬感会更频繁。", evidence: "侧面与正面多节段力线关联。" },
          { text: "膝内扣趋势在单腿站立与负重练习中可能放大膝内侧不适。", evidence: "正面下肢力线与 BMI 24.4。" },
        ],
        risk_advice: "建议在前 4 周激活期内先建立骨盆中立控制与双脚均衡支撑。",
        priorities: [
          { title: "稳定骨盆", note: "建立腰骶中立" },
          { title: "收紧下巴", note: "回正耳肩力线" },
          { title: "放松上斜方", note: "平衡双肩高度" },
          { title: "激活臀中肌", note: "改善膝内扣" },
        ],
      },
      posture_metrics: [
        { label: "骨盆后倾角", value: 13.5, unit: "°", normal_min: 5, normal_max: 10, view: "side", note: "侧面照片二维估算", target: "目标回归 ≤10°" },
        { label: "头前伸距离", value: 2.6, unit: "cm", normal_min: 0, normal_max: 1.5, view: "side", note: "耳垂相对肩峰前移量", target: "目标回归 ≤1.5cm" },
        { label: "双肩高低差", value: 1.4, unit: "cm", normal_min: 0, normal_max: 0.8, view: "front", note: "正面肩峰高度差", target: "目标双侧对称" },
        { label: "膝间距", value: 2.4, unit: "cm", normal_min: 0, normal_max: 1.5, view: "front", note: "自然站立双膝间隙", target: "目标回归 <1.5cm" },
      ],
      photo_marks: [
        { view: "front", caption: "肩差 1.4cm · 膝距 2.4cm", line: true, points: [{ x: 32, y: 26 }, { x: 68, y: 28 }, { x: 44, y: 66 }, { x: 56, y: 66 }] },
        { view: "side", caption: "骨盆后倾 13.5° · 头前伸 2.6cm", line: false, points: [{ x: 48, y: 18 }, { x: 52, y: 27 }, { x: 54, y: 52 }] },
        { view: "back", caption: "脊柱中线基本直立", line: true, points: [{ x: 34, y: 26 }, { x: 66, y: 27 }] },
      ],
      region_checks: [
        { view: "side", region: "head_neck", status: "mild", text: "耳屏在肩峰前方" },
        { view: "front", region: "pelvis", status: "hidden", text: "裤腰遮挡髂前上棘" },
      ],
      landmarks: [
        { view: "side", name: "ear", x: 48, y: 18, confidence: "high" },
        { view: "side", name: "shoulder", x: 52, y: 27, confidence: "high" },
      ],
      muscle_patterns: [
        { title: "头前引倾向", likely_tight: "胸小肌、上斜方肌", likely_weak: "深层颈屈肌", basis: "侧面耳屏在肩峰前方", confirm_test: "颈屈肌耐力测试" },
      ],
      screening_tests: [
        { name: "靠墙站立", purpose: "确认头颈位置", observe: "后脑能否轻松贴墙", record: "掌 / 拳" },
        { name: "单腿站立 30 秒", purpose: "比较左右支撑", observe: "骨盆是否下沉", record: "左 / 右秒数" },
        { name: "徒手深蹲", purpose: "观察下肢力线", observe: "膝盖方向", record: "正常 / 代偿点" },
      ],
      goal_advice: [{ goal: "体态调整", title: "日常姿势", text: "办公每 45 分钟起身做 3 次收下颌和扩胸。" }],
    },
    plan: {
      goals: ["体态调整"],
      rationale: "先以呼吸激活和骨盆中立稳定根基，再依次纠正头前伸与双肩对称性，并通过臀腿力量整合下肢力线。每次阶段复测坚持同机位三视图对照变化。",
      training_directions: [
        { title: "呼吸激活与骨盆中立", target: "建立腰骶稳定控制，减轻骨盆后倾。", guidance: "结合腹式呼吸、仰卧骨盆时钟与死虫式激活深层腹横肌；全程保持无痛舒适幅度。" },
        { title: "胸椎伸展与颈肩回位", target: "缓解头前伸与双肩高度不对称。", guidance: "练习靠墙天使、猫牛式胸椎段伸展及收下颌激活；出现耸肩即减幅。" },
        { title: "臀中肌激活与下肢正位", target: "稳固双膝髌骨朝向，分散膝周负荷。", guidance: "安排侧卧贝壳式、臀桥及靠墙静蹲配合膝外展感知，强调大脚球、小脚球与脚跟三点接地。" },
      ],
      focus: "稳骨盆 · 正颈肩 · 强臀腿",
      retests: [
        { lesson: 12, views: "正 / 侧", focus: "核对骨盆倾角与双肩高度改善。" },
        { lesson: 24, views: "三视角", focus: "检查头肩铅垂线与双膝对称性。" },
        { lesson: 48, views: "全套对比", focus: "综合评估全视角体态与体成分达标情况。" },
      ],
      nutrition: {
        basis: "未录入特殊饮食忌口，结合微超 BMI 参考提供温和热量管理与蛋白保障方案。",
        daily_kcal: 1550,
        macros: [
          { label: "蛋白", percent: 30, note: "保肌稳代谢" },
          { label: "碳水", percent: 45, note: "平稳供能" },
          { label: "脂肪", percent: 25, note: "必需脂酸" },
        ],
        hydration: "饮水 1,800–2,000 ml · 戒含糖饮料",
        weight_goal: "减重目标 -1kg",
        meals: [
          { label: "早餐", suggestion: "1 颗水煮蛋、1 杯无糖豆浆配 1 拳燕麦片和少量蓝莓。", alternative: "1 拳全麦馒头配蒸蛋羹 1 碗及凉拌黄瓜。" },
          { label: "午餐", suggestion: "1 拳糙米饭、1 掌心清蒸鸡胸肉配 2 拳清炒西兰花胡萝卜。", alternative: "1 拳荞麦面配 1 掌心卤牛肉与焯拌油麦菜。" },
          { label: "晚餐", suggestion: "半拳蒸红薯、1 掌心清蒸鱼片配 2 拳蒜蓉菠菜。", alternative: "1 块嫩豆腐菌菇汤配半拳玉米及凉拌生菜。" },
        ],
        training_day: "练习前 1–1.5 小时避免过饱，可加半根香蕉或无糖酸奶；练习后正常补充优质蛋白与主食并小口分次补水。",
      },
      recovery: {
        basis: "结合久坐低头与轻度骨盆后倾倾向，给出日间微活动与晚间减压建议。",
        sleep_hours: "7.5–8 小时 / 晚",
        positions: [
          { title: "仰卧 · 膝下垫薄枕", text: "自然放松腰骶压力，保持颈后曲线贴合低枕。" },
          { title: "侧卧 · 双膝夹软枕", text: "避免骨盆扭转拉扯腰窝，保持脊柱水平。" },
        ],
        routine: "睡前放松：腹式呼吸 5′ + 猫牛式松动",
        steps: [
          { label: "起床", action: "醒后先侧身起身，站立做 2 分钟扩胸伸展。" },
          { label: "白天", action: "每久坐 45 分钟起身走动 3 分钟并换侧背包。" },
          { label: "练习后", action: "课后进行 5 分钟慢呼吸平复心率并适度补水。" },
          { label: "睡前", action: "睡前 30 分钟放下手机，做 5 分钟腹式呼吸放松肩颈。" },
        ],
        review: "每周回顾入睡节律、清晨腰背轻松度与练习次日体力恢复感受。",
      },
      expected_at: null,
      cycle_recommendation: { recommended_min: 36, recommended_max: 48, weekly_lessons: 3 },
      cycle: {
        recommended_min: 36,
        recommended_max: 48,
        weekly_lessons: 3,
        phases: [
          { title: "适应激活期", guidance: "以呼吸与骨盆中立唤醒为主，建立三点接地感知。", target: "建立正确呼吸与骨盆控制。", milestone: "初评建档", weekly_action: "每周：3 次腹式呼吸与骨盆时钟", daily_action: "每日：久坐 45′ 起身活动 3 分钟" },
          { title: "力线矫正期", guidance: "融入胸椎伸展与肩带稳定练习，改善高低肩与头前伸。", target: "收窄肩差与耳肩前移距。", milestone: "力线复查", weekly_action: "每周：3 次靠墙天使与猫牛胸椎伸展", daily_action: "每日：靠墙站立保持 2 分钟" },
          { title: "核心强化期", guidance: "增加死虫与臀桥变式，联动核心与下肢稳定支撑。", target: "巩固膝踝力线与核心耐力。", milestone: "阶段复测", weekly_action: "每周：3 次臀桥与侧卧贝壳强化", daily_action: "每日：三餐控油减糖并足量饮水" },
          { title: "巩固保持期", guidance: "在串联体式与日常行坐中迁移体态习惯，完成期末复测。", target: "形成稳定日常体态控制。", milestone: "习惯巩固", weekly_action: "每周：2–3 次全身协调串联练习", daily_action: "每日：睡前 5′ 呼吸减压巩固" },
        ],
      },
    },
  };
  let capturedInstructions = "";
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { instructions?: string };
    capturedInstructions = body.instructions ?? "";
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "resp_cycle_36" }).end(JSON.stringify({
      id: "resp_eval_v10",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(richPayload) }],
      }],
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const generated = await generateEvaluation({
      base_url: `http://127.0.0.1:${address.port}/v1`,
      api_key: "test-local",
      model_id: "stub-vision",
      timeout_ms: 4000,
    }, {
      kind: "evaluation",
      input: {
        ...blankAssessment,
        age: 32,
        gender: "female",
        height_cm: 162,
        weight_kg: 64,
        consent: true,
        goals: ["体态调整"],
        professional_advice: "",
      },
      photo_groups: [],
      source_plan: null,
    });
    assert.match(capturedInstructions, /正面观（front）/);
    assert.match(capturedInstructions, /侧面观（side）/);
    assert.match(capturedInstructions, /背面观（back）/);
    assert.match(capturedInstructions, /瑜伽体式与普拉提/);
    assert.match(capturedInstructions, /垫上或器械/);
    assert.match(capturedInstructions, /复测时.*延续或调整/);
    assert.match(capturedInstructions, /summary.*两句.*首句.*次句/);
    assert.match(capturedInstructions, /outlook.*16字内.*无依据留空/);
    assert.match(capturedInstructions, /details\.grade.*站姿证据不足填 null/);
    assert.match(capturedInstructions, /chain 写.*常见关联.*待现场确认/);
    assert.match(capturedInstructions, /region_checks.*15项.*hidden/);
    assert.match(capturedInstructions, /landmarks.*百分比.*系统按这些点计算/);
    assert.match(capturedInstructions, /muscle_patterns.*现场确认方法/);
    assert.match(capturedInstructions, /screening_tests.*3–6项/);
    assert.match(capturedInstructions, /goal_advice.*量化/);
    assert.match(capturedInstructions, /causes 核对.*background\.discomfort.*feedback.*触发或缓解条件/);
    assert.match(capturedInstructions, /training_directions.*title.*4–8字.*target.*12字.*guidance.*停止条件/);
    assert.equal(generated.analysis_result.observations.length, 5);
    assert.equal(generated.analysis_result.highlights.length, 4);
    assert.equal(generated.analysis_result.posture_metrics?.length, 4);
    assert.equal(generated.analysis_result.photo_marks?.length, 3);
    assert.equal(generated.analysis_result.region_checks?.length, 2);
    assert.equal(generated.analysis_result.muscle_patterns?.[0].confirm_test, "颈屈肌耐力测试");
    assert.equal(generated.analysis_result.screening_tests?.length, 3);
    assert.equal(generated.analysis_result.goal_advice?.[0].goal, "体态调整");
    // 没有照片宽高比时不计算照片角度，保留模型的 4 项读数。
    assert.equal(generated.analysis_result.landmarks?.length, 2);
    assert.equal(generated.plan.training_directions.length, 3);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("generateCyclePlan validates four progressive sample classes, total sessions and retests", async () => {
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
  let capturedFormat = "";
  let capturedInput = "";
  let instructions = "";
  let outputLimits: { minItems: number; maxItems: number; items: { properties: { views: { maxLength: number }; focus: { maxLength: number } } } } | undefined;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as {
      text?: { format?: { name?: string; schema: { properties: { retests: typeof outputLimits } } } };
      instructions?: string;
      input?: Array<{ content?: Array<{ text?: string }> }>;
    };
    capturedFormat = body.text?.format?.name ?? "";
    instructions = body.instructions ?? "";
    outputLimits = body.text?.format?.schema.properties.retests;
    capturedInput = body.input?.[0]?.content?.[0]?.text ?? "";
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "resp_cycle_36" }).end(JSON.stringify({
      id: "resp_cycle_36",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(cyclePayload) }],
      }],
    }));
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
      history: "既往腕部受伤",
      observations: [{ title: "高低肩", text: "画面右肩略低", severity: "mild", source: "photo", view: "front", evidence: "正面站姿肩线", impact: null, comparable: null }],
      plan: {
        goals: ["体态调整"],
        rationale: "先建立呼吸与对称支撑，再逐步加强核心耐力。",
        training_directions: [
          { title: "骨盆中立与核心唤醒", target: "建立轻松稳定的躯干支撑感。", guidance: "练习猫牛与死虫基础呼吸。" },
        ],
        focus: "对称站姿 · 核心唤醒",
        cycle_recommendation: { recommended_min: 24, recommended_max: 36, weekly_lessons: 3 },
      },
      total_sessions: 36,
      weekly_lessons: 3,
    };
    const generated = await generateCyclePlan(config, input);
    assert.equal(capturedFormat, "yoga_cycle_plan_v2");
    assert.deepEqual(generated.cycle.phases[1].sample_class, cyclePayload.cycle.phases[1].sample_class);
    const [first, second] = cyclePayload.cycle.phases;
    const valid = first.sample_class;
    second.sample_class.blocks[2].instruction += "四次";
    const changedWarmup = structuredClone(second.sample_class);
    changedWarmup.blocks[1].instruction = "坐姿轻轻转肩。";
    const changedReps = structuredClone(second.sample_class);
    changedReps.blocks[2].instruction = changedReps.blocks[2].instruction.replace("四次", "6次");
    for (const invalid of [
      { ...valid, duration_minutes: 59 },
      { ...valid, simplification: " " },
      { ...valid, progression: "" },
      { ...valid, duration_minutes: 35, blocks: valid.blocks.slice(0, 3) },
      { ...valid, duration_minutes: 70, blocks: [...valid.blocks, valid.blocks[0], valid.blocks[0]] },
      { ...valid, blocks: valid.blocks.map((block, i) => ({ ...block, minutes: [0, 15, 20, 15, 10][i] })) },
      { ...valid, blocks: valid.blocks.map((block, i) => ({ ...block, minutes: [5.5, 9.5, 20, 15, 10][i] })) },
      second.sample_class,
      changedWarmup,
      changedReps,
    ]) {
      first.sample_class = invalid;
      await assert.rejects(generateCyclePlan(config, input), ModelError);
    }
    Reflect.deleteProperty(first, "sample_class");
    await assert.rejects(generateCyclePlan(config, input), ModelError);
    first.sample_class = valid;
    assert.match(instructions, /瑜伽体式与普拉提/);
    assert.match(instructions, /垫上或器械/);
    assert.match(instructions, /居家.*无需器械/);
    assert.deepEqual(JSON.parse(capturedInput).background, {
      experience: input.experience, feedback: input.feedback, history: input.history,
    });
    assert.match(instructions, /紧邻的上次已完成评估/);
    assert.match(instructions, /不要求另拍动作/);
    assert.equal(outputLimits?.minItems, 3);
    assert.equal(outputLimits?.maxItems, 3);
    assert.equal(outputLimits?.items.properties.views.maxLength, 20);
    assert.equal(outputLimits?.items.properties.focus.maxLength, 200);
    assert.match(capturedInput, /"total_sessions":36/);
    assert.equal(generated.request_id, "resp_cycle_36");
    assert.equal(generated.cycle.recommended_min, 24);
    assert.equal(generated.cycle.recommended_max, 36);
    assert.equal(generated.cycle.weekly_lessons, 3);
    assert.deepEqual(generated.cycle.phases.map((phase) => phase.lessons), [6, 12, 12, 6]);
    assert.equal(generated.retests.length, 3);
    assert.equal(generated.focus, "稳肩带 · 立核心 · 顺呼吸");
    for (const lessons of [[12, 12, 36], [12, 24, 35]]) {
      cyclePayload.retests = cyclePayload.retests.map((retest, index) => ({ ...retest, lesson: lessons[index] }));
      await assert.rejects(generateCyclePlan(config, input), /阶段课次或复测节点无效/u);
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
      training_directions: [{ title: "站姿控制", guidance: "感受双脚支撑。" }],
      expected_at: null,
    };
    const result = await generateCyclePlan({ api_key: "", model_id: "", base_url: "", timeout_ms: 1000 }, {
      assessment_summary: "合成初评", observations: [], plan, total_sessions: 12, weekly_lessons: 2,
    });
    const { planSchema } = await import("@/lib/contracts");
    const { completeCycleTotal } = await import("@/lib/training-cycle");
    const saved = planSchema.parse({ ...plan, ...result });
    const classes = saved.cycle!.phases.map((phase) => phase.sample_class);
    assert.ok(classes.every((sample) => sample?.blocks.length && sample.blocks.length >= 4));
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
