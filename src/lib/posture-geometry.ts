import type { Landmark, PhotoView, PostureMetric } from "./contracts";

/** 照片宽高比（宽 / 高），用于把百分比坐标换算成等比例的平面坐标 */
export type PhotoAspects = Partial<Record<PhotoView, number>>;

type Point = { x: number; y: number; confidence: Landmark["confidence"] };

type AngleRule = {
  label: string;
  view: PhotoView;
  /** 工作参考上限（度），用于提示是否需要关注，不是临床诊断标准 */
  normal_max: number;
  measure: (points: (name: Landmark["name"]) => Point | undefined) => { value: number; used: Point[] } | undefined;
};

const MIN_SEGMENT = 0.03;
const MAX_PLAUSIBLE_DEG = 45;
const confidenceLabels = { high: "高", medium: "中" } as const;

const degrees = (radians: number) => radians * 180 / Math.PI;
const length = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** 线段与铅垂线的夹角 */
function fromVertical(a: Point | undefined, b: Point | undefined) {
  if (!a || !b || length(a, b) < MIN_SEGMENT) return undefined;
  return { value: degrees(Math.atan2(Math.abs(b.x - a.x), Math.abs(b.y - a.y))), used: [a, b] };
}

/** 线段与水平线的夹角 */
function fromHorizontal(a: Point | undefined, b: Point | undefined) {
  if (!a || !b || length(a, b) < MIN_SEGMENT) return undefined;
  return { value: degrees(Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x))), used: [a, b] };
}

/** 三点所成角与一条直线（180°）的偏离 */
function fromStraight(a: Point | undefined, joint: Point | undefined, c: Point | undefined) {
  if (!a || !joint || !c || length(a, joint) < MIN_SEGMENT || length(joint, c) < MIN_SEGMENT) return undefined;
  const first = Math.atan2(a.y - joint.y, a.x - joint.x);
  const second = Math.atan2(c.y - joint.y, c.x - joint.x);
  let angle = Math.abs(degrees(first - second));
  if (angle > 180) angle = 360 - angle;
  return { value: 180 - angle, used: [a, joint, c] };
}

const rules: AngleRule[] = [
  { label: "头部前移角", view: "side", normal_max: 10, measure: (p) => fromVertical(p("shoulder"), p("ear")) },
  { label: "躯干前后倾角", view: "side", normal_max: 5, measure: (p) => fromVertical(p("hip"), p("shoulder")) },
  { label: "膝部力线偏离", view: "side", normal_max: 5, measure: (p) => fromStraight(p("hip"), p("knee"), p("ankle")) },
  { label: "肩线倾斜角", view: "front", normal_max: 2, measure: (p) => fromHorizontal(p("image_left_shoulder"), p("image_right_shoulder")) },
  { label: "骨盆侧倾角", view: "front", normal_max: 2, measure: (p) => fromHorizontal(p("image_left_hip"), p("image_right_hip")) },
  { label: "躯干侧倾角", view: "back", normal_max: 2, measure: (p) => fromVertical(p("gluteal_cleft"), p("neck_base")) },
];

/**
 * 根据模型标出的照片标志点计算体态角度。只用中、高可信度的点；
 * 缺点、点距过近或角度明显不合理时跳过，不臆造读数。
 */
export function photoPostureMetrics(landmarks: Landmark[] | undefined, aspects: PhotoAspects): PostureMetric[] {
  if (!landmarks?.length) return [];
  const metrics: PostureMetric[] = [];
  for (const rule of rules) {
    const aspect = aspects[rule.view];
    if (!aspect || !Number.isFinite(aspect) || aspect <= 0) continue;
    const pick = (name: Landmark["name"]): Point | undefined => {
      const matches = landmarks.filter((item) => item.view === rule.view && item.name === name);
      const [mark] = matches;
      if (matches.length !== 1 || mark.confidence === "low") return undefined;
      return { x: mark.x / 100 * aspect, y: mark.y / 100, confidence: mark.confidence };
    };
    const result = rule.measure(pick);
    if (!result || !Number.isFinite(result.value) || result.value > MAX_PLAUSIBLE_DEG) continue;
    const value = Math.round(result.value * 10) / 10;
    const confidence = result.used.every((point) => point.confidence === "high") ? "high" : "medium";
    metrics.push({
      label: rule.label,
      value,
      unit: "°",
      normal_min: 0,
      normal_max: rule.normal_max,
      view: rule.view,
      note: `照片估测 · 可信度${confidenceLabels[confidence]} · 非临床测量`,
      target: value <= rule.normal_max ? "保持在参考范围内" : `复测时向 ${rule.normal_max}° 以内靠近`,
    });
  }
  return metrics;
}

/** 系统计算的读数优先，同名的模型读数不再重复 */
export function mergePostureMetrics(computed: PostureMetric[], reported: PostureMetric[] | undefined, limit = 10) {
  const labels = new Set(computed.map(({ label }) => label));
  return [...computed, ...(reported ?? []).filter(({ label }) => !labels.has(label))].slice(0, limit);
}
