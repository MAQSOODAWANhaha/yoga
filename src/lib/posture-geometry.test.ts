import assert from "node:assert/strict";
import { test } from "node:test";
import { bodyReportMetrics } from "@/lib/assessment-metrics";
import type { Landmark } from "@/lib/contracts";
import { mergePostureMetrics, photoPostureMetrics } from "@/lib/posture-geometry";
import { regionScores } from "@/lib/region-scores";

const mark = (view: Landmark["view"], name: Landmark["name"], x: number, y: number, confidence: Landmark["confidence"] = "high"): Landmark =>
  ({ view, name, x, y, confidence });

test("computes side forward-head angle in true image proportions", () => {
  // 宽高比 0.5：横向 10% 只相当于纵向 5%，耳肩连线偏离铅垂约 26.6° 而不是 45°。
  const metrics = photoPostureMetrics([mark("side", "shoulder", 40, 30), mark("side", "ear", 50, 20)], { side: 0.5 });
  const [head] = metrics;
  assert.equal(head.label, "头部前移角");
  assert.equal(head.value, 26.6);
  assert.equal(head.view, "side");
  assert.equal(head.normal_max, 10);
  assert.match(head.note, /照片估测.*可信度高.*非临床/);
  assert.equal(head.target, "复测时向 10° 以内靠近");
});

test("computes level and tilt metrics on the front and back views", () => {
  const metrics = photoPostureMetrics([
    mark("front", "image_left_shoulder", 30, 25),
    mark("front", "image_right_shoulder", 70, 25, "medium"),
    mark("back", "neck_base", 50, 20),
    mark("back", "gluteal_cleft", 50, 55),
  ], { front: 0.75, back: 0.75 });
  assert.deepEqual(metrics.map(({ label, value }) => [label, value]), [["肩线倾斜角", 0], ["躯干侧倾角", 0]]);
  assert.match(metrics[0].note, /可信度中/);
  assert.equal(metrics[0].target, "保持在参考范围内");
});

test("skips readings from low-confidence, duplicate, missing-aspect or implausible landmarks", () => {
  assert.deepEqual(photoPostureMetrics([mark("side", "shoulder", 40, 30), mark("side", "ear", 42, 20, "low")], { side: 0.75 }), []);
  assert.deepEqual(photoPostureMetrics([mark("side", "shoulder", 40, 30), mark("side", "ear", 42, 20)], {}), []);
  assert.deepEqual(photoPostureMetrics([
    mark("side", "shoulder", 40, 30), mark("side", "ear", 42, 20), mark("side", "ear", 44, 21),
  ], { side: 0.75 }), []);
  // 点距过近或角度超过 45° 视为标注错误，不出读数。
  assert.deepEqual(photoPostureMetrics([mark("side", "shoulder", 40, 30), mark("side", "ear", 40.5, 30.5)], { side: 0.75 }), []);
  assert.deepEqual(photoPostureMetrics([mark("side", "shoulder", 20, 30), mark("side", "ear", 80, 28)], { side: 0.75 }), []);
});

test("knee deviation measures the bend away from a straight hip-knee-ankle line", () => {
  const [knee] = photoPostureMetrics([
    mark("side", "hip", 50, 50), mark("side", "knee", 50, 70), mark("side", "ankle", 50, 90),
  ], { side: 0.6 });
  assert.equal(knee.label, "膝部力线偏离");
  assert.equal(knee.value, 0);
});

test("computed photo readings replace model readings with the same label", () => {
  const computed = photoPostureMetrics([mark("side", "shoulder", 40, 30), mark("side", "ear", 41, 20)], { side: 0.75 });
  const merged = mergePostureMetrics(computed, [
    { label: "头部前移角", value: 30, unit: "°", normal_min: 0, normal_max: 10, view: "side", note: "", target: "" },
    { label: "单腿站立", value: 25, unit: "秒", normal_min: null, normal_max: null, view: null, note: "老师记录", target: "" },
  ]);
  assert.deepEqual(merged.map(({ label, value }) => [label, value]), [["头部前移角", computed[0].value], ["单腿站立", 25]]);
});

test("body metrics add basal metabolic rate and waist-to-height ratio for adults", () => {
  const metrics = bodyReportMetrics({ age: 32, gender: "female", height_cm: 158, weight_kg: 53, waist_cm: 70 });
  assert.equal(metrics.bmr_kcal, 1197);
  assert.equal(metrics.waist_height_ratio, 0.44);
  assert.equal(bodyReportMetrics({ age: 32, gender: null, height_cm: 158, weight_kg: 53 }).bmr_kcal, null);
  assert.equal(bodyReportMetrics({ age: 15, gender: "female", height_cm: 158, weight_kg: 53, waist_cm: 70 }).waist_height_ratio, null);
});

test("region scores average visible checks and leave fully hidden regions unscored", () => {
  const scores = regionScores([
    { view: "front", region: "head_neck", status: "aligned", text: "头颈居中" },
    { view: "side", region: "head_neck", status: "mild", text: "耳屏在肩峰前方" },
    { view: "front", region: "pelvis", status: "hidden", text: "裤腰遮挡" },
  ]);
  const byRegion = Object.fromEntries(scores.map((item) => [item.region, item]));
  assert.equal(byRegion.head_neck.score, 4.3);
  assert.equal(byRegion.head_neck.note, "耳屏在肩峰前方");
  assert.equal(byRegion.pelvis.score, null);
  assert.equal(byRegion.pelvis.note, "照片遮挡，首课现场确认");
  assert.equal(byRegion.trunk.note, "本次未检查");
});
