"use client";

import {
  Camera,
  CheckCircle2,
  ChevronDown,
  Sparkles,
  X,
  ZoomIn,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { observationSeverityLabels, photoLabels } from "@/lib/contracts";
import type { AssessmentResult, Photo, PhotoMark } from "@/lib/contracts";
import type { ReportAssessment, ReportPlan } from "@/lib/report-contracts";
import { dateText, metricFormatter } from "./report-format";
import { FoldSection, FoldTitle } from "./report-fold";
import L from "./report-layout.module.css";
import styles from "./report.module.css";
import { CountUp } from "@/components/ui/motion";
import { PatternsSection, RegionSection } from "./report-professional";

type Observation = AssessmentResult["observations"][number];
export type ReportPhoto = { photo: Photo; date: string; prefix?: string };

const observationSources = { photo: "照片", metric: "测量数据", reported: "学生反馈", record: "评估记录" };
const photoGuideNames = { front: "正面力线图", side: "侧面垂线图", back: "背面水平线图" } as const;
const photoViewNames = { front: "正面观", back: "背面观", side: "侧面观" } as const;

export function SeverityBadge({ severity }: { severity: NonNullable<Observation["severity"]> }) {
  return <span className={L.chip} data-severity={severity}>{observationSeverityLabels[severity]}</span>;
}

/** 指标读数滚动：只对「数字 + 单位」形式的读数做计数，其余原样显示 */
function MetricNumber({ text }: { text: string }) {
  const match = /^(\d+(?:\.(\d+))?)(.*)$/.exec(text);
  if (!match) return <>{text}</>;
  return <CountUp value={Number(match[1])} decimals={match[2]?.length ?? 0} suffix={match[3]} />;
}

export function observationTitle(observation: Observation) {
  return (observation.title || observation.text).trim().replace(/^\[(.*)\]$/, "$1");
}

function photoText(photo: Photo) {
  const side = photo.side === "left" ? "（左）" : photo.side === "right" ? "（右）" : "";
  return `${photoLabels[photo.view]}照片${side}`;
}

function PhotoImage({ photo, prefix = "" }: { photo: Photo; prefix?: string }) {
  // Authorized photo requests use the existing application endpoint.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/photos/${encodeURIComponent(photo.id)}`} alt={`${prefix}${photoText(photo)}`} loading="eager" decoding="async" />;
}

type MarkBox = { left: number; top: number; width: number; height: number };

function PhotoMarkLayer({ mark }: { mark?: PhotoMark }) {
  const layer = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<MarkBox>();
  const points = mark?.points ?? [];
  useEffect(() => {
    const image = layer.current?.parentElement?.querySelector("img");
    if (!image || !points.length) return;
    const measure = () => {
      const { naturalWidth: nw, naturalHeight: nh, clientWidth: fw, clientHeight: fh } = image;
      if (!nw || !nh || !fw || !fh) return;
      const style = getComputedStyle(image);
      const scale = style.objectFit === "contain" ? Math.min(fw / nw, fh / nh) : Math.max(fw / nw, fh / nh);
      const width = nw * scale;
      const height = nh * scale;
      const [px = 50, py = 50] = style.objectPosition.split(" ").map((value) => Number.parseFloat(value));
      setBox({
        left: image.offsetLeft + ((fw - width) * px) / 100,
        top: image.offsetTop + ((fh - height) * py) / 100,
        width,
        height,
      });
    };
    measure();
    image.addEventListener("load", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(image);
    return () => { image.removeEventListener("load", measure); observer.disconnect(); };
  }, [points.length]);
  if (!points.length) return null;
  const [first, second] = points;
  let line: CSSProperties | undefined;
  if (mark?.line && first && second && box) {
    const dx = ((second.x - first.x) / 100) * box.width;
    const dy = ((second.y - first.y) / 100) * box.height;
    const length = Math.hypot(dx, dy);
    line = {
      left: `${(first.x + second.x) / 2}%`,
      top: `${(first.y + second.y) / 2}%`,
      width: `${length * 1.6}px`,
      transform: `translate(-50%, -50%) rotate(${Math.atan2(dy, dx)}rad)`,
    };
  }
  return (
    <span ref={layer} className={L.markLayer} aria-hidden="true" style={box ? { left: box.left, top: box.top, width: box.width, height: box.height } : { visibility: "hidden" }}>
      {line && <span className={L.markLine} style={line} />}
      {points.map(({ x, y }, index) => <span key={index} className={L.markDot} style={{ left: `${x}%`, top: `${y}%` }} />)}
    </span>
  );
}

function SectionHead({ title, note, right, fold }: { title: ReactNode; note?: string; right?: ReactNode; fold?: string }) {
  return (
    <header className={L.sectionHead}>
      <div>
        <h2>{fold ? <FoldTitle id={fold}>{title}</FoldTitle> : title}</h2>
        {note && <p>{note}</p>}
      </div>
      {right}
    </header>
  );
}

function EvidenceDetails({ items, summary = "查看评估依据" }: { items?: { evidence: string }[]; summary?: string }) {
  const evidence = items?.filter((item) => item.evidence.trim().length > 0) ?? [];
  if (!evidence.length) return null;
  return (
    <details className={L.evidence}>
      <summary><span>{summary}</span><ChevronDown size={14} aria-hidden="true" /></summary>
      <ul>{evidence.map(({ evidence: text }, index) => <li key={index}>{text}</li>)}</ul>
    </details>
  );
}

function rangeDistance(value: number, min: number, max: number) {
  return value < min ? min - value : value > max ? value - max : 0;
}

function rangeExcess(value: number, range: { min: number; max: number }) {
  const excess = value > range.max ? value - range.max : value < range.min ? range.min - value : 0;
  return Math.round(excess * 10) / 10;
}

function percentOf(value: number, scale: { min: number; max: number }) {
  return Math.max(2, Math.min(98, ((value - scale.min) / (scale.max - scale.min)) * 100));
}

function rangeText(value: number, range: { min: number; max: number }, unit: string) {
  const f = metricFormatter.format;
  if (range.min <= 0 || value > range.max) return `正常 <${f(range.max)}${unit}`;
  if (value < range.min) return `正常 ≥${f(range.min)}${unit}`;
  return `正常 ${f(range.min)}–${f(range.max)}${unit}`;
}

function postureScale(value: number, range: { min: number; max: number }) {
  const span = Math.max(range.max - range.min, Math.abs(range.max) * 0.2, 0.1);
  const min = range.min <= 0 ? 0 : Math.max(0, range.min - span * 0.6);
  const max = Math.max(range.max + span * 1.3, value * 1.25);
  return { min, max };
}

type MetricCardEntry = {
  key: string;
  label: ReactNode;
  valueText: string;
  referenceText?: string;
  zoneStart?: number;
  zoneEnd?: number;
  fill?: number;
  /** 颜色只表达是否在参考范围：success 范围内、attention 范围外、primary 无参考范围 */
  tone: "primary" | "success" | "attention";
  leftFoot: string;
  rightFoot: string;
  rightTone?: "better" | "worse" | "same" | "primary" | "success" | "attention";
};

function deltaSummary(previous: number, current: number, unit: string, range?: { min: number; max: number }) {
  const delta = Math.round((current - previous) * 10) / 10;
  let tone: "better" | "worse" | "same" = "same";
  let verdict = "持平";
  if (delta !== 0 && range) {
    const before = rangeDistance(previous, range.min, range.max);
    const after = rangeDistance(current, range.min, range.max);
    tone = after < before ? "better" : after > before ? "worse" : "same";
    verdict = tone === "better" ? "改善中" : tone === "worse" ? "需关注" : "参考范围内";
  } else if (delta !== 0) {
    verdict = delta < 0 ? "减少" : "增加";
  }
  return {
    text: delta === 0 ? "持平" : `${delta < 0 ? "↓" : "↑"} ${metricFormatter.format(Math.abs(delta))}${unit} · ${verdict}`,
    tone,
  };
}

function HighlightsSection({ assessment, showPending }: { assessment: ReportAssessment; showPending: boolean }) {
  const { highlights, analysis } = assessment;
  const risks = analysis?.risks ?? [];
  const riskAdvice = analysis?.risk_advice?.trim();
  const showRisks = risks.length > 0 || showPending;
  const showHighlights = highlights.length > 0 || showPending;
  if (!showRisks && !showHighlights) return null;

  return (
    <FoldSection id="report-highlights" tabIndex={-1} aria-label="身体亮点与潜在风险" className={`${L.section} ${L.orderHighlights}`}>
      <SectionHead fold="report-highlights"
        title="身体亮点与潜在风险"
      />
      <div className={L.highlightsGrid} data-single={!(showRisks && showHighlights) || undefined}>
        {showRisks && (
          <article className={`${L.card} ${L.riskCard}`} data-reveal="">
            <div className={L.cardBody}>
              <div className={L.cardTop}>
                <h3>不改善的风险</h3>
                <span className={L.chip} data-tone={risks.length ? "error" : "neutral"}>
                  {risks.length ? "练习提醒" : "待补充"}
                </span>
              </div>
              {risks.length > 0 ? (
                <ol className={L.riskList}>
                  {risks.map(({ text }, index) => (
                    <li key={index}>{index + 1}. {text}</li>
                  ))}
                </ol>
              ) : <p className={styles.pending}>待结合现场实测及学生反馈判断。</p>}
              <EvidenceDetails items={risks} />
            </div>
            {riskAdvice && <p className={L.cardFoot}>{riskAdvice}</p>}
          </article>
        )}

        {showHighlights && (
          <article className={`${L.card} ${L.highlightCard}`} data-reveal="">
            <div className={L.cardBody}>
              <div className={L.cardTop}>
                <h3>身体亮点</h3>
                <span className={L.chip} data-tone="primary">{highlights.length} 项优势</span>
              </div>
              {highlights.length > 0 ? (
                <ul className={L.highlightList}>
                  {highlights.map((item, index) => (
                    <li key={index}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <p>{item}</p>
                    </li>
                  ))}
                </ul>
              ) : <p className={styles.pending}>当前评估尚未列出明确的身体亮点。</p>}
            </div>
          </article>
        )}
      </div>
    </FoldSection>
  );
}

function MetricsSection({ assessment }: { assessment: ReportAssessment }) {
  const { metrics, metrics_comparison: comparison, kind, posture_metrics: posture = [], posture_comparison: postureComparison } = assessment;
  const { height_cm: heightCm = null, weight_kg: weightKg = null, waist_cm: waistCm = null, bmi = null, bmr_kcal: bmrKcal = null, waist_height_ratio: waistRatio = null } = metrics ?? {};
  const previousLabel = comparison ? (comparison.previous_kind === "initial" ? "初评" : "上次") : "";
  const items: MetricCardEntry[] = [];
  const f = metricFormatter.format;

  if (bmi) {
    const bmiScale = { min: 15, max: 30 };
    const bmiRange = { min: 18.5, max: 23.9 };
    const excess = rangeExcess(bmi.value, bmiRange);
    const tone = bmi.category === "normal" ? "success" : "attention";
    const delta = comparison?.bmi != null ? deltaSummary(comparison.bmi, bmi.value, "", bmiRange) : undefined;
    items.push({
      key: "bmi",
      label: <><span className={L.deskInline}>BMI 体质指数</span><span className={L.mobInline}>BMI 指数</span></>,
      valueText: f(bmi.value),
      referenceText: bmi.value > 23.9 ? "正常 <24.0" : "正常 18.5–23.9",
      zoneStart: percentOf(bmiRange.min, bmiScale),
      zoneEnd: percentOf(bmiRange.max, bmiScale),
      fill: Math.max(4, Math.min(96, bmi.position)),
      tone,
      leftFoot: comparison?.bmi != null
        ? `${previousLabel} ${f(comparison.bmi)} → 本次 ${f(bmi.value)}`
        : heightCm !== null
          ? `身高 ${f(heightCm)}cm · ${kind === "initial" ? "初评基准" : "本次实测"}`
          : "当前测算指数",
      rightFoot: delta ? delta.text : excess === 0 ? "处于正常区间" : bmi.value > 23.9 ? "高于参考区间" : "低于参考区间",
      rightTone: delta ? delta.tone : tone === "success" ? "success" : "primary",
    });
  }

  if (weightKg !== null) {
    const ref = bmi?.reference_weight_kg;
    const scale = ref
      ? { min: Math.max(30, Math.round(ref.min * 0.78)), max: Math.max(Math.round(ref.max * 1.25), Math.ceil(weightKg * 1.1)) }
      : undefined;
    const tone = !ref ? "primary" : weightKg >= ref.min && weightKg <= ref.max ? "success" : "attention";
    const delta = comparison?.weight_kg != null ? deltaSummary(comparison.weight_kg, weightKg, "kg", ref) : undefined;
    items.push({
      key: "weight",
      label: heightCm !== null ? `体重（身高 ${f(heightCm)}cm）` : "当前体重",
      valueText: `${f(weightKg)} kg`,
      referenceText: ref ? (weightKg > ref.max ? `上限 ${f(ref.max)} kg` : `正常 ${f(ref.min)}–${f(ref.max)} kg`) : undefined,
      zoneStart: ref && scale ? percentOf(ref.min, scale) : undefined,
      zoneEnd: ref && scale ? percentOf(ref.max, scale) : undefined,
      fill: scale ? percentOf(weightKg, scale) : undefined,
      tone,
      leftFoot: comparison?.weight_kg != null
        ? `${previousLabel} ${f(comparison.weight_kg)}kg → 本次 ${f(weightKg)}kg`
        : ref
          ? `健康参考 ${f(ref.min)}–${f(ref.max)} kg`
          : "本次实测体重记录",
      rightFoot: delta ? delta.text : !ref ? "实测记录" : weightKg > ref.max ? "高于参考区间" : weightKg < ref.min ? "低于参考区间" : "处于参考区间",
      rightTone: delta ? delta.tone : tone === "success" ? "success" : "primary",
    });
  }

  posture.forEach((metric, index) => {
    const unit = !metric.unit ? "" : metric.unit === "°" || metric.unit === "%" ? metric.unit : ` ${metric.unit}`;
    const range = metric.normal_max !== null ? { min: metric.normal_min ?? 0, max: metric.normal_max } : undefined;
    const scale = range ? postureScale(metric.value, range) : undefined;
    const inRange = range ? rangeExcess(metric.value, range) === 0 : undefined;
    const prev = postureComparison?.[metric.label];
    const tone = inRange === undefined ? "primary" : inRange ? "success" : "attention";
    const delta = prev != null ? deltaSummary(prev, metric.value, unit, range) : undefined;
    items.push({
      key: `posture-${index}`,
      label: metric.label,
      valueText: `${f(metric.value)}${unit}`,
      // 系统按照片标志点估算的角度标明来源，参考范围不称「正常」。
      referenceText: metric.note.startsWith("照片估测")
        ? `${range ? rangeText(metric.value, range, unit).replace("正常", "参考") : ""} · 照片估测`.replace(/^ · /, "")
        : range ? rangeText(metric.value, range, unit) : undefined,
      zoneStart: range && scale ? percentOf(range.min, scale) : undefined,
      zoneEnd: range && scale ? percentOf(range.max, scale) : undefined,
      fill: scale ? percentOf(metric.value, scale) : undefined,
      tone,
      leftFoot: prev != null
        ? `${previousLabel} ${f(prev)}${unit} → 本次 ${f(metric.value)}${unit}`
        : metric.note || (kind === "initial" ? "初评建档 · 基线参考" : "本次评估估算"),
      rightFoot: delta ? delta.text : metric.target || (inRange ? "处于参考范围" : "待阶段复核"),
      rightTone: delta ? delta.tone : tone === "success" ? "success" : tone === "attention" ? "attention" : "primary",
    });
  });

  if (waistCm !== null) {
    const delta = comparison?.waist_cm != null ? deltaSummary(comparison.waist_cm, waistCm, "cm") : undefined;
    const tone = waistRatio === null ? "primary" : waistRatio < 0.5 ? "success" : "attention";
    items.push({
      key: "waist",
      label: "腰围",
      valueText: `${f(waistCm)} cm`,
      referenceText: waistRatio !== null ? `腰高比 ${waistRatio.toFixed(2)}` : undefined,
      tone,
      leftFoot: comparison?.waist_cm != null
        ? `${previousLabel} ${f(comparison.waist_cm)}cm → 本次 ${f(waistCm)}cm`
        : waistRatio !== null ? "腰高比参考 < 0.50" : "核心围度基线记录",
      rightFoot: delta ? delta.text : waistRatio === null ? "阶段对比基准" : waistRatio < 0.5 ? "处于参考范围" : "高于参考范围",
      rightTone: delta ? delta.tone : tone === "success" ? "success" : tone === "attention" ? "attention" : "primary",
    });
  }

  if (bmrKcal !== null) {
    items.push({
      key: "bmr",
      label: "基础代谢估算",
      valueText: `${bmrKcal} kcal`,
      tone: "primary",
      leftFoot: "Mifflin-St Jeor 公式 · 静息每日消耗",
      rightFoot: "饮食热量参考的起点",
      rightTone: "primary",
    });
  }

  if (!items.length) return null;

  return (
    <FoldSection id="report-metrics" tabIndex={-1} aria-label="关键指标" className={`${L.section} ${L.orderMetrics}`}>
      <SectionHead fold="report-metrics"
        title={<><span className={L.deskInline}>关键指标与数值对比</span><span className={L.mobInline}>核心指标与正常范围对比</span></>}
        right={<span className={L.sectionAsideText}>绿色区间为正常参考范围</span>}
      />
      <div className={L.card}>
        <div className={L.metricGrid} data-single={items.length === 1 || undefined}>
          {items.map((item) => (
            <div key={item.key} className={L.metricRow} data-tone={item.tone} data-reveal="">
              <div className={L.metricTop}>
                <span className={L.metricLabel}>{item.label}</span>
                <div className={L.metricValue}>
                  <strong><MetricNumber text={item.valueText} /></strong>
                  {item.referenceText && <span>{item.referenceText}</span>}
                </div>
              </div>
              {item.zoneStart !== undefined && item.zoneEnd !== undefined && item.fill !== undefined && (
                <div
                  className={L.trackWrap}
                  aria-hidden="true"
                  style={{
                    "--zone-start": `${item.zoneStart}%`,
                    "--zone-end": `${item.zoneEnd}%`,
                    "--fill": `${item.fill}%`,
                  } as CSSProperties}
                >
                  <div className={L.track}>
                    <span className={L.trackZone} />
                    <span className={L.trackFill} />
                  </div>
                  <span className={L.trackMarker} />
                </div>
              )}
              <div className={L.metricFoot}>
                <span>{item.leftFoot}</span>
                <strong data-tone={item.rightTone ?? "primary"}>{item.rightFoot}</strong>
              </div>
            </div>
          ))}
        </div>
      </div>
    </FoldSection>
  );
}

function IssuesSection({ assessment, showPending, onZoom }: {
  assessment: ReportAssessment;
  showPending: boolean;
  onZoom: (item: ReportPhoto) => void;
}) {
  const { findings: observations, photos } = assessment;
  if (!observations.length && !showPending) return null;

  return (
    <FoldSection id="report-issues" tabIndex={-1} aria-label="身体主要问题" className={`${L.section} ${L.orderIssues}`}>
      <SectionHead fold="report-issues"
        title={<><span className={L.deskInline}>核心体态问题</span><span className={L.mobInline}>身体主要问题</span></>}
        right={<span className={L.chip} data-tone="primary">共 {observations.length} 项</span>}
      />
      {observations.length > 0 ? (
        <div className={L.issueGrid} data-single={observations.length === 1 || undefined}>
          {observations.map((observation, index) => {
            const source = observation.source ?? (observation.view ? "photo" : "record");
            const label = source === "photo" && observation.view ? `${photoLabels[observation.view]}照片` : observationSources[source];
            const photo = source === "photo" ? photos.find((item) => item.view === observation.view) : undefined;
            const title = observationTitle(observation);
            const hasDistinctText = Boolean(observation.text && observation.text.trim() !== title);
            const impact = observation.impact?.trim();
            const basis = observation.evidence !== observation.text ? observation.evidence.trim() : "";
            return (
              <article key={index} className={`${L.card} ${L.issueCard}`} data-reveal="">
                <div className={L.issueHead}>
                  <h3>{title}</h3>
                  {(observation.severity || observation.comparable === false) && (
                    <div className={L.badges}>
                      {observation.severity && <SeverityBadge severity={observation.severity} />}
                      {observation.comparable === false && <span className={L.chip} data-tone="outline">待核对</span>}
                    </div>
                  )}
                </div>
                {(observation.measure || observation.reference) && (
                  <div className={L.issueMeasure}>
                    {observation.measure && (
                      <strong data-severity={observation.severity === "marked" || observation.severity === "moderate" ? observation.severity : undefined}>
                        {observation.measure}
                      </strong>
                    )}
                    {observation.reference && <span>（{observation.reference}）</span>}
                  </div>
                )}
                {hasDistinctText && <p className={L.issueImpact}>{observation.text}</p>}
                {impact && impact !== observation.text && <p className={L.issueImpact}>{impact}</p>}
                {!hasDistinctText && !impact && <p className={L.issueImpact}>{label}</p>}
                {(basis || photo) && (
                  <details className={`${L.issueDrawer} ui-disclosure`}>
                    <summary>
                      <span>{photo ? "查看评估依据与关联照片" : "查看评估依据"}</span>
                      <ChevronDown size={15} aria-hidden="true" />
                    </summary>
                    <div>
                      {basis && <p>评估依据：{basis}</p>}
                      {photo && (
                        <button
                          type="button"
                          className={L.photoLink}
                          aria-haspopup="dialog"
                          onClick={() => onZoom({ photo, date: assessment.created_at })}
                        >
                          <Camera size={14} aria-hidden="true" />查看{photoGuideNames[photo.view]}
                        </button>
                      )}
                    </div>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className={L.card}><p className={styles.pending}>本次暂无已确认的身体问题。</p></div>
      )}
    </FoldSection>
  );
}

function PhotosSection({ assessment, onZoom }: {
  assessment: ReportAssessment;
  onZoom: (item: ReportPhoto) => void;
}) {
  const { photos, photo_comparisons: comparisons, photo_marks: photoMarks = [] } = assessment;
  const [showGuides, setShowGuides] = useState(true);
  if (!photos.length) return null;

  return (
    <FoldSection id="report-photos" tabIndex={-1} aria-label="三视角照片对比" className={`${L.section} ${L.orderPhotos}`}>
      <SectionHead fold="report-photos"
        title={<><span className={L.deskInline}>三视角照片对比</span><span className={L.mobInline}>三视角采集原图</span></>}
        right={
          <div className={L.photoTools}>
            <span className={L.guideLegend} aria-hidden="true">
              <span className={L.legendLine} />取景中线
              {photoMarks.some((mark) => mark.points.length > 0) && <><span className={L.legendDot} />观察标注点</>}
            </span>
            <button
              type="button"
              className={L.guideToggle}
              aria-pressed={showGuides}
              onClick={() => setShowGuides((value) => !value)}
            >
              <Sparkles size={14} aria-hidden="true" />力线标注
            </button>
          </div>
        }
      />
      <div className={L.card}>
        <div className={L.photoGrid} data-count={photos.length}>
          {photos.map((photo) => {
            const mark = photoMarks.find(({ view }) => view === photo.view);
            const sideText = photo.side === "left" ? "（左）" : photo.side === "right" ? "（右）" : "";
            return (
              <figure key={photo.id} className={L.photoTile}>
                <button
                  type="button"
                  className={L.photoBtn}
                  aria-haspopup="dialog"
                  aria-label={`放大${photoText(photo)}`}
                  onClick={() => onZoom({ photo, date: assessment.created_at })}
                >
                  <span
                    className={`${styles.photoFrame} ${L.photoFrame}`}
                    data-view={photo.view}
                    data-guides={showGuides || undefined}
                  >
                    <PhotoImage photo={photo} />
                    {showGuides && <PhotoMarkLayer key={photo.id} mark={mark} />}
                    <span className={L.photoZoomBadge} aria-hidden="true"><ZoomIn size={13} />放大</span>
                  </span>
                </button>
                <figcaption className={L.photoCaption}>
                  <strong>{photoViewNames[photo.view]}{sideText}</strong>
                  <span>{mark?.caption ?? dateText(assessment.created_at)}</span>
                </figcaption>
              </figure>
            );
          })}
        </div>

        {comparisons.length > 0 && (
          <div className={L.compareGroup}>
            <h3>历史同视角对比</h3>
            <div className={L.compareList}>
              {comparisons.map(({ current, previous, previous_kind: previousKind, previous_date: previousDate, current_date: currentDate }) => {
                const previousTag = previousKind === "initial" ? "初评" : "上次";
                return (
                  <details key={current.id} className={styles.comparison}>
                    <summary><span>{photoLabels[current.view]}照片</span><ChevronDown size={16} aria-hidden="true" /></summary>
                    <div className={L.comparePair}>
                      <button
                        type="button"
                        className={L.photoBtn}
                        aria-haspopup="dialog"
                        aria-label={`放大${previousTag}${photoText(previous)}`}
                        onClick={() => onZoom({ photo: previous, date: previousDate, prefix: `${previousTag} · ` })}
                      >
                        <span className={`${styles.photoFrame} ${L.photoFrame}`} data-view={previous.view}>
                          <PhotoImage photo={previous} prefix={`${previousTag} · `} />
                        </span>
                        <span className={L.compareLabel}>{previousTag} <time dateTime={previousDate}>{dateText(previousDate)}</time></span>
                      </button>
                      <button
                        type="button"
                        className={L.photoBtn}
                        aria-haspopup="dialog"
                        aria-label={`放大本次${photoText(current)}`}
                        onClick={() => onZoom({ photo: current, date: currentDate, prefix: "本次" })}
                      >
                        <span className={`${styles.photoFrame} ${L.photoFrame}`} data-view={current.view}>
                          <PhotoImage photo={current} prefix="本次 · " />
                        </span>
                        <span className={L.compareLabel}>本次 <time dateTime={currentDate}>{dateText(currentDate)}</time></span>
                      </button>
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </FoldSection>
  );
}

function AnalysisSection({ assessment, directions, showPending }: {
  assessment: ReportAssessment;
  directions: ReportPlan["content"]["training_directions"];
  showPending: boolean;
}) {
  const { analysis, findings, summary } = assessment;
  const chain = analysis?.chain ?? [];
  const causes = analysis?.causes ?? [];
  // Reuse only the visible evidence from this assessment. A photo or feedback
  // can suggest something to check, but cannot establish a causal relationship.
  const reliable = findings.filter((item) => item.comparable !== false && item.evidence.trim());
  const observations = reliable.filter((item) => item.source === "photo" || item.source === "record");
  const feedback = reliable.filter((item) => item.source === "reported");
  const context = summary.daily_impact?.trim();
  const showObservations = chain.length > 0 || observations.length > 0 || showPending;
  const showFactors = causes.length > 0 || feedback.length > 0 || Boolean(context) || showPending;
  const priorities = analysis?.priorities?.length
    ? analysis.priorities.map(({ title, note }) => ({ title, note }))
    : directions.map(({ title, target }) => ({ title, note: target }));

  const showPriorities = priorities.length > 0 || showPending;
  if (!showObservations && !showFactors && !showPriorities) return null;

  return (
    <FoldSection id="report-analysis" tabIndex={-1} aria-label="体态关联与可能影响因素" className={`${L.section} ${L.orderAnalysis}`}>
      <SectionHead fold="report-analysis"
        title="体态关联与可能影响因素"
      />
      {(showObservations || showFactors) && (
        <div className={L.analysisGrid} data-single={showObservations !== showFactors}>
          {showObservations && <article className={L.card} data-reveal="">
            <div className={L.cardTop}>
              <h3>体态关联</h3>
              {!chain.length && <span className={L.chip} data-tone="outline">关联待核对</span>}
            </div>
            {chain.length > 0 ? (
              <ol className={L.stepList}>
                {chain.map(({ text }, index) => (
                  <li key={index}>
                    <span className={L.stepBadge} aria-hidden="true">{index + 1}</span>
                    <span>{text}</span>
                  </li>
                ))}
              </ol>
            ) : observations.length ? (
              <ul className={L.checkList}>
                {observations.map((item, index) => (
                  <li key={index}>
                    <strong>{observationTitle(item)}</strong>
                    {item.text !== item.title && <p>{item.text}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className={styles.pending}>本次缺少可核对的体态观察，需结合清晰的站姿照片或现场动作记录。</p>}
            <EvidenceDetails items={chain.length ? chain : observations} />
          </article>}

          {showFactors && <article className={L.card} data-reveal="">
            <div className={L.cardTop}>
              <h3>可能影响因素</h3>
              {!causes.length && <span className={L.chip} data-tone="outline">情境待核对</span>}
            </div>
            {causes.length > 0 ? (
              <ul className={L.bulletList}>
                {causes.map(({ text }, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
            ) : context ? (
              <p className={L.context}>{context}</p>
            ) : feedback.length ? (
              <ul className={L.checkList}>
                {feedback.map((item, index) => (
                  <li key={index}>
                    <strong>{observationTitle(item)}</strong>
                    {item.impact && item.impact !== item.title && <p>{item.impact}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className={styles.pending}>可补充不适在什么活动中出现、持续多久，以及休息后是否缓解。</p>}
            <EvidenceDetails items={causes.length ? causes : feedback} />
          </article>}
        </div>
      )}

      {showPriorities && (
        <article className={L.card} data-reveal="">
          <h3>优先改善方向</h3>
          {priorities.length > 0 ? (
            <ol className={L.priorityTiles}>
              {priorities.map(({ title, note }, index) => (
                <li key={index}>
                  <strong>{String(index + 1).padStart(2, "0")} {title}</strong>
                  {note && <span>{note}</span>}
                </li>
              ))}
            </ol>
          ) : <p className={styles.pending}>当前评估还没有已保存的训练方向。</p>}
        </article>
      )}
    </FoldSection>
  );
}

export function AssessmentSections({ assessment, directions, showPending, onZoom }: {
  assessment: ReportAssessment;
  directions: ReportPlan["content"]["training_directions"];
  showPending: boolean;
  onZoom: (item: ReportPhoto) => void;
}) {
  return (
    <>
      <HighlightsSection key={`${assessment.id}:highlights`} assessment={assessment} showPending={showPending} />
      <MetricsSection key={`${assessment.id}:metrics`} assessment={assessment} />
      <IssuesSection key={`${assessment.id}:issues`} assessment={assessment} showPending={showPending} onZoom={onZoom} />
      <RegionSection key={`${assessment.id}:regions`} assessment={assessment} />
      <PhotosSection key={`${assessment.id}:photos`} assessment={assessment} onZoom={onZoom} />
      <AnalysisSection key={`${assessment.id}:analysis`} assessment={assessment} directions={directions} showPending={showPending} />
      <PatternsSection key={`${assessment.id}:patterns`} assessment={assessment} />
    </>
  );
}

export function PhotoZoomDialog({ assessment, zoom, onSelectPhoto, onClose }: {
  assessment?: ReportAssessment;
  zoom?: ReportPhoto;
  onSelectPhoto: (item: ReportPhoto) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const zoomAllowed = Boolean(zoom && assessment && (
    assessment.photos.some((photo) => photo.id === zoom.photo.id)
    || assessment.photo_comparisons.some(({ previous }) => previous.id === zoom.photo.id)
  ));

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (zoomAllowed && !element.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      element.showModal();
    }
    if (!zoomAllowed && element.open) element.close();
  }, [zoomAllowed]);

  const zoomMark = zoom && !zoom.prefix ? assessment?.photo_marks?.find(({ view }) => view === zoom.photo.view) : undefined;

  return (
    <dialog
      ref={dialog}
      className={styles.photoDialog}
      aria-labelledby="report-photo-title"
      onClose={() => { onClose(); opener.current?.focus(); }}
    >
      {zoom && zoomAllowed && assessment && (
        <>
          <header>
            <div>
              <h2 id="report-photo-title">{zoom.prefix}{photoText(zoom.photo)}</h2>
              {zoomMark?.caption ? <span>{zoomMark.caption}</span> : <time dateTime={zoom.date}>{dateText(zoom.date)}</time>}
            </div>
            <form method="dialog"><button type="submit" aria-label="关闭照片"><X size={20} aria-hidden="true" /></button></form>
          </header>
          <span className={L.zoomFrame} data-view={zoom.photo.view}>
            <PhotoImage photo={zoom.photo} prefix={zoom.prefix} />
            {!zoom.prefix && <PhotoMarkLayer key={zoom.photo.id} mark={zoomMark} />}
          </span>
          {!zoom.prefix && (
            <footer className={L.zoomFoot}>
              {assessment.photos.length > 1 && (
                <div role="group" aria-label="切换视角">
                  {assessment.photos.map((photo) => (
                    <button
                      key={photo.id}
                      type="button"
                      aria-pressed={photo.id === zoom.photo.id}
                      onClick={() => onSelectPhoto({ photo, date: assessment.created_at })}
                    >
                      {photoLabels[photo.view]}
                    </button>
                  ))}
                </div>
              )}
              {zoomMark?.points.length ? <span>标注仅供核对当次站姿</span> : null}
            </footer>
          )}
        </>
      )}
    </dialog>
  );
}
