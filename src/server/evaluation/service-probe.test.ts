import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import sharp from "sharp";
import { blankAssessment } from "@/lib/contracts";
import { generateEvaluation, ModelError, probeOpenAI } from "@/server/model";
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
    assert.equal(normalized.contentType, "image/jpeg");
    assert.equal(normalized.width, 12);
    assert.equal(normalized.height, 25);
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
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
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
      baseURL: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "test-local",
      model: "stub-vision",
      timeout: 4000,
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

test("generateEvaluation preserves posture details, highlights, and cycle even without professionalAdvice", async () => {
  const samplePayload = {
    result: {
      summary: "站姿显示画面右侧肩位略低，体重偏轻，可先建立对称支撑与核心稳定。",
      observations: [
        {
          title: "高低肩待核对",
          text: "正面站姿画面右侧肩峰略低于左侧。",
          source: "photo",
          view: "front",
          evidence: "本次评估 · 正面",
          impact: "久坐或单侧背包后，一侧肩颈可能更容易感到紧绷。",
          comparable: null,
          severity: "mild",
        },
        {
          title: "体重偏轻 · BMI偏低",
          text: "身高 175cm、体重 52kg，BMI 17.0 低于成人参考范围下限 18.5。",
          source: "metric",
          view: null,
          evidence: "初评实测身高 175cm、体重 52kg，推算 BMI 17.0。",
          impact: "肌肉支撑储备偏少，长时站立或练习后更容易感到疲劳。",
          comparable: null,
          severity: "moderate",
        },
      ],
      highlights: [
        "正面观头颈位于身体中线附近，未见明显前伸代偿。",
        "无既往关节损伤或手术史，可在轻负荷下逐步建立动作控制。",
      ],
      reviewNotes: ["建议先在同等光线与对称站姿下核对两侧肩峰高度。"],
      details: {
        grade: "B",
        status: "体态轻度不对称，体重与肌肉支撑偏低",
        priority: "先建立对称站姿感知与基础核心稳定",
        dailyImpact: "久坐或练习后易疲劳，单侧肩颈容易发紧",
        outlook: "系统训练可明显改善",
        chain: [{ text: "核心支撑偏弱时，站姿容易借力代偿，放大双肩高度差异。", evidence: "本次评估正面与侧面站姿及 BMI 17.0。" }],
        causes: [{ text: "体重偏轻伴肌肉力量储备不足，加上日常单侧习惯易形成肌力不均衡。", evidence: "实测体重 52kg 及正面肩线观察。" }],
        risks: [{ text: "若未调整单侧发力与核心稳定，久坐或疲劳时肩颈紧张可能反复出现。", evidence: "正面肩线观察与核心支撑基础评估。" }],
      },
    },
    plan: {
      goals: ["体态调整"],
      rationale: "先唤醒双脚接地与躯干对称控制，再逐步增加稳定性练习，期末按同等站姿复拍核对。",
      trainingDirections: [
        { title: "骨盆中立与核心唤醒", target: "建立轻松稳定的躯干支撑感。", guidance: "练习猫牛与死虫基础呼吸，注意动作幅度轻缓可控。" },
        { title: "双肩对称与胸廓舒展", target: "减轻单侧肩颈紧张与代偿。", guidance: "结合靠墙站立感受双肩平齐下沉，双侧交替伸展。" },
      ],
      nutrition: {
        basis: "未录入特殊饮食习惯，结合偏瘦指标提供均衡搭配参考。",
        meals: [
          { label: "早餐", suggestion: "牛奶或豆浆、水煮蛋与全麦面包。", alternative: "小米粥、豆腐干与坚果一小把。" },
          { label: "午餐", suggestion: "杂粮米饭、瘦肉或鱼类与时蔬。", alternative: "面条、煎蛋与焯拌绿叶菜。" },
          { label: "晚餐", suggestion: "薯类主食、豆制品与清炒时蔬。", alternative: "米饭、蒸鸡胸与菌菇汤。" },
        ],
        trainingDay: "练习前 1 小时保持清淡饱腹感，练习后正常补充蛋白质与主食并适量饮水。",
      },
      recovery: {
        basis: "未录入作息异常，提供常规日常恢复习惯参考。",
        steps: [
          { label: "起床", action: "固定起床后做 2 分钟轻柔伸展与深呼吸。" },
          { label: "白天", action: "每久坐 45 分钟起身活动肩颈并换侧挎包。" },
          { label: "睡前", action: "睡前减少屏幕时间，保持卧室暗光安静。" },
          { label: "练习后恢复", action: "练习后留意次日疲劳度，不适时向老师反馈调轻强度。" },
        ],
        review: "阶段末核对精力状态与肩颈放松感受。",
      },
      expectedAt: null,
      cycle: {
        recommendedMin: 36,
        recommendedMax: 48,
        weeklyLessons: 3,
        phases: [
          { title: "适应激活期", guidance: "以呼吸和核心唤醒为主，建立双脚与骨盆稳定。", target: "熟悉正确呼吸与站姿发力。", milestone: "初评建档" },
          { title: "力线矫正期", guidance: "加入对称伸展与轻负荷肩带控制，减少代偿。", target: "改善高低肩与躯干稳定。", milestone: "力线复查" },
          { title: "核心强化期", guidance: "循序提升核心耐力与全身协调稳定性。", target: "巩固对称姿态控制。", milestone: "阶段复测" },
          { title: "巩固保持期", guidance: "整合站坐走日常习惯，复拍三视图对比变化。", target: "形成稳定日常体态习惯。", milestone: "习惯巩固" },
        ],
      },
    },
  };
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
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
    const generated = await generateEvaluation({
      baseURL: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "test-local",
      model: "stub-vision",
      timeout: 4000,
    }, {
      kind: "evaluation",
      input: {
        ...blankAssessment,
        age: 26,
        heightCm: 175,
        weightKg: 52,
        consent: true,
        goals: ["体态调整"],
        professionalAdvice: "",
      },
      photoGroups: [],
      sourcePlan: null,
    });
    assert.equal(generated.result.highlights.length, 2);
    assert.equal(generated.result.details?.outlook, "系统训练可明显改善");
    assert.equal(generated.result.details?.grade, "B");
    assert.deepEqual(generated.result.observations.map((item) => item.severity), ["mild", "moderate"]);
    assert.equal(generated.result.details?.causes.length, 1);
    assert.equal(generated.result.details?.risks.length, 1);
    assert.equal(generated.plan.cycle?.phases.length, 4);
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
    reviewNotes: [],
    highlights: [],
    details: { status: "合成", priority: "合成", dailyImpact: "合成", outlook: "合成", chain: [], causes: [], risks: [] },
  });
  assert.equal(legacy.details?.grade, undefined);
  assert.equal(legacy.observations[0].severity, undefined);
});
