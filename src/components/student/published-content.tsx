"use client";

import {
  Accessibility, Activity, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronDown,
  ClipboardList, GitCompare, MessageCircle, Moon, Ruler, Scale, Sparkles, Star, Target,
  TriangleAlert, Utensils, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { PlanDiagram } from "@/components/plan-diagram";
import { observationSeverityLabels, photoLabels, postureGradeLabels } from "@/lib/contracts";
import type { AssessmentResult, Comment, Photo } from "@/lib/contracts";
import type { ReportAssessment, ReportPlan, ShareView } from "@/lib/report-contracts";
import { ReportChapterNav, type ReportChapter } from "./report-chapter-nav";
import styles from "./report.module.css";
import { MobileReportCycle, ReportCycle } from "./report-cycle";

type SendComment = (targetType: Comment["targetType"], targetId: string, body: string) => Promise<string | undefined>;
type Observation = AssessmentResult["observations"][number];
type ReportPhoto = { photo: Photo; date: string; prefix?: string };

const dateFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });
const timestampFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const metricFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 });
const observationSources = { photo: "照片", metric: "测量数据", reported: "学生反馈", record: "评估记录" };

function dateText(value: string, includeTime = false) {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return (includeTime ? timestampFormatter : dateFormatter).format(date);
}

function isoDateText(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(date);
}

function assessmentName(assessment: ReportAssessment) {
  if (assessment.kind === "initial") return "初次评估";
  return assessment.stage ? `第 ${assessment.stage} 阶段复测` : "阶段复测";
}

function Chapter({
  title, tone = "green", className = "", id, label, children,
}: {
  title?: string;
  tone?: "green" | "blue" | "amber" | "lavender";
  className?: string;
  id?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={label} tabIndex={id ? -1 : undefined} data-tone={tone} className={`${styles.chapter} ${className}`}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

function Comments({
  comments, targetType, targetId, send, mode,
}: {
  comments: Comment[];
  targetType: Comment["targetType"];
  targetId: string;
  send?: SendComment;
  mode: "student" | "teacher" | "readonly";
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const thread = comments
    .filter((comment) => comment.targetType === targetType && comment.targetId === targetId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const fieldId = `comment-${targetType}-${targetId}`;
  const regionLabel = targetType === "assessment" ? "评估留言" : "计划留言";
  const displayTitle = targetType === "assessment" ? "评估与体态反馈" : "上课反馈与建议";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!send || sending || !body.trim()) return;
    setSending(true);
    setMessage(undefined);
    try {
      const error = await send(targetType, targetId, body.trim());
      if (error) {
        setMessage({ text: error, error: true });
      } else {
        setBody("");
        setMessage({ text: mode === "teacher" ? "回复已发送。" : "留言已发送。", error: false });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Chapter label={regionLabel} tone="blue" className={styles.comments}>
      <div className={styles.cardHead}>
        <h2><MessageCircle size={19} strokeWidth={1.7} aria-hidden="true" />{displayTitle}</h2>
        <span className={styles.commentRoleTag}>
          {mode === "readonly" ? "管理员只读查看" : mode === "teacher" ? "教练可直接回复" : "给教练上课建议"}
        </span>
      </div>
      {thread.length > 0 ? (
        <ul className={styles.thread}>
          {thread.map((comment) => {
            const authorLabel = comment.author === "teacher"
              ? (mode === "teacher" ? "我（教练）" : "教练")
              : (mode === "student" ? "我" : "会员");
            return (
              <li key={comment.id} data-author={comment.author}>
                <div><strong>{authorLabel}</strong><time dateTime={comment.createdAt}>{dateText(comment.createdAt, true)}</time></div>
                <p>{comment.body}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.pending}>暂无上课反馈与留言记录。</p>
      )}
      {mode !== "readonly" && send && (
        <form onSubmit={submit}>
          <label htmlFor={fieldId}>{mode === "teacher" ? "回复会员上课反馈或调整建议" : "写下你的问题或练习感受"}</label>
          <textarea
            id={fieldId}
            required
            maxLength={1000}
            value={body}
            placeholder={mode === "teacher" ? "例如：收到，下节课先减少跪姿动作，增加臀中肌激活…" : "例如：这周练习后腰部轻松了一些，但下犬式手腕略酸…"}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className={styles.formActions}>
            <button type="submit" className={styles.primaryButton} disabled={sending || !body.trim()}>
              {sending ? "正在发送" : mode === "teacher" ? "发布回复" : "发送留言"}
            </button>
            {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
          </div>
        </form>
      )}
    </Chapter>
  );
}

function photoText(photo: Photo) {
  const side = photo.side === "left" ? "（左）" : photo.side === "right" ? "（右）" : "";
  return `${photoLabels[photo.view]}照片${side}`;
}

function PhotoImage({ photo, prefix = "", large = false }: { photo: Photo; prefix?: string; large?: boolean }) {
  // Authorized photo requests use the existing application endpoint.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/photos/${encodeURIComponent(photo.id)}`} alt={`${prefix}${photoText(photo)}`} loading={large ? "eager" : "lazy"} decoding="async" />;
}

const bmiLabels = { underweight: "偏低", normal: "正常", overweight: "超重", obesity: "肥胖范围" };

function MetricRange({ position, status, statusLabel, context }: {
  position: number;
  status: "good" | "warn";
  statusLabel: string;
  context: string;
}) {
  return (
    <>
      <div className={styles.range}>
        <div className={styles.rangeTrackWrap}>
          <svg
            viewBox="0 0 10 6"
            className={styles.rangePointerSvg}
            style={{ insetInlineStart: `${position}%` }}
            aria-hidden="true"
          >
            <path d="M5 6L0 0h10z" fill="currentColor" />
          </svg>
          <div className={styles.rangeTrack} aria-hidden="true" />
        </div>
        <div className={styles.rangeLegend} aria-hidden="true"><span>低</span><span>正常</span><span>高</span></div>
      </div>
      <span className={styles.rangeBadge} data-status={status}>{statusLabel}</span>
      <p>{context}</p>
    </>
  );
}

function weightRangeSummary(weightKg: number, reference: { min: number; max: number }) {
  if (weightKg < reference.min) {
    const position = Math.max(6, Math.min(31, (weightKg / reference.min) * 31));
    return {
      position,
      status: "warn" as const,
      statusLabel: "偏轻",
      context: `健康体重下限约 ${metricFormatter.format(reference.min)} kg`,
    };
  }
  if (weightKg <= reference.max) {
    const span = Math.max(1, reference.max - reference.min);
    const position = 34 + ((weightKg - reference.min) / span) * 32;
    return {
      position,
      status: "good" as const,
      statusLabel: "正常",
      context: `按身高换算的成人参考体重约 ${metricFormatter.format(reference.min)}–${metricFormatter.format(reference.max)} kg`,
    };
  }
  const position = 68 + Math.min((weightKg - reference.max) / 20, 1) * 25;
  return {
    position,
    status: "warn" as const,
    statusLabel: "偏高",
    context: `健康体重上限约 ${metricFormatter.format(reference.max)} kg`,
  };
}

/** 与参考范围的距离，用来判断前后变化是靠近还是远离正常范围 */
function rangeDistance(value: number, min: number, max: number) {
  return value < min ? min - value : value > max ? value - max : 0;
}

/**
 * 上次 → 本次的对比行（精修版对比条）。range 提供时按是否更接近参考范围给出「改善中 / 需关注」，
 * 否则只描述增减方向，不做好坏判断。
 */
function MetricDelta({ previous, current, unit = "", range, previousLabel }: {
  previous: number;
  current: number;
  unit?: string;
  range?: { min: number; max: number };
  previousLabel: string;
}) {
  const delta = Math.round((current - previous) * 10) / 10;
  let tone: "better" | "worse" | "same" = "same";
  let verdict = "持平";
  if (delta !== 0 && range) {
    const before = rangeDistance(previous, range.min, range.max);
    const after = rangeDistance(current, range.min, range.max);
    tone = after < before ? "better" : after > before ? "worse" : "same";
    verdict = tone === "better" ? "改善中" : tone === "worse" ? "需关注" : "保持在参考范围内";
  } else if (delta !== 0) {
    verdict = delta < 0 ? "减少" : "增加";
  }
  return (
    <p className={styles.metricDelta} data-tone={tone}>
      <span>{previousLabel} {metricFormatter.format(previous)}{unit} → 本次 {metricFormatter.format(current)}{unit}</span>
      <strong>{delta === 0 ? "持平" : `${delta < 0 ? "↓" : "↑"} ${metricFormatter.format(Math.abs(delta))}${unit} ${verdict}`}</strong>
    </p>
  );
}

function Measurements({ metrics, comparison }: Pick<ReportAssessment, "metrics"> & { comparison?: ReportAssessment["metricsComparison"] }) {
  if (!metrics) return null;
  const { heightCm, weightKg, waistCm, bmi, age, gender } = metrics;
  const hasWeightOrHeight = weightKg !== null || heightCm !== null;
  if (bmi === null && !hasWeightOrHeight && waistCm === null && age == null && !gender) return null;
  const caption = [gender === "female" ? "女" : gender === "male" ? "男" : "", age != null ? `${age}岁` : ""].filter(Boolean).join(" · ");
  const weightRange = bmi && weightKg !== null ? weightRangeSummary(weightKg, bmi.referenceWeightKg) : null;
  const previousLabel = comparison ? (comparison.previousKind === "initial" ? "初评" : "上次") : "";

  return (
    <section className={`${styles.card} ${styles.metrics}`}>
      <header className={styles.cardHead}><h2>关键指标</h2>{caption && <span className={styles.muted}>{caption}</span>}</header>
      {(bmi !== null || hasWeightOrHeight) && <div className={styles.metricGrid}>
        {bmi !== null && <div className={styles.metricTile}>
          <Scale size={22} aria-hidden="true" />
          <div className={styles.metricValue}><strong>{metricFormatter.format(bmi.value)}</strong><span>BMI</span></div>
          <MetricRange
            position={bmi.position}
            status={bmi.category === "normal" ? "good" : "warn"}
            statusLabel={bmiLabels[bmi.category]}
            context="成人 BMI 参考范围 18.5 至低于 24"
          />
          {comparison?.bmi != null && <MetricDelta previous={comparison.bmi} current={bmi.value} range={{ min: 18.5, max: 23.9 }} previousLabel={previousLabel} />}
        </div>}
        {hasWeightOrHeight && <div className={styles.metricTile}>
          <ClipboardList size={22} aria-hidden="true" />
          <div className={styles.metricValue}>
            {weightKg !== null && <strong>{metricFormatter.format(weightKg)}kg</strong>}
            {heightCm !== null && <span>身高 {metricFormatter.format(heightCm)}cm</span>}
          </div>
          {weightRange && (
            <MetricRange
              position={weightRange.position}
              status={weightRange.status}
              statusLabel={weightRange.statusLabel}
              context={weightRange.context}
            />
          )}
          {comparison?.weightKg != null && weightKg !== null && (
            <MetricDelta previous={comparison.weightKg} current={weightKg} unit="kg" range={bmi?.referenceWeightKg} previousLabel={previousLabel} />
          )}
        </div>}
      </div>}
      {waistCm !== null && <p className={styles.metricExtra}>腰围 <strong>{metricFormatter.format(waistCm)}</strong> cm</p>}
      {waistCm !== null && comparison?.waistCm != null && <MetricDelta previous={comparison.waistCm} current={waistCm} unit="cm" previousLabel={`腰围 ${previousLabel}`} />}
    </section>
  );
}

function SeverityBadge({ severity }: { severity: NonNullable<Observation["severity"]> }) {
  return <span className={styles.severity} data-severity={severity}>{observationSeverityLabels[severity]}</span>;
}

function formatObservationTitle(title: string) {
  const trimmed = title.trim();
  return trimmed.startsWith("[") ? trimmed : `[${trimmed}]`;
}

function Findings({ observations, photos, onPhoto, showPending }: {
  observations: Observation[];
  photos: Photo[];
  onPhoto: (photo: Photo, button: HTMLButtonElement) => void;
  showPending: boolean;
}) {
  if (!observations.length && !showPending) return null;

  return (
    <section className={`${styles.card} ${styles.findingsCard}`}>
      <header className={styles.cardHead}><h2>身体主要问题</h2><span className={styles.count}>共 {observations.length} 项</span></header>
      {observations.length ? <ul className={styles.findings}>
        {observations.map((observation, index) => {
          const source = observation.source ?? (observation.view ? "photo" : "record");
          const label = source === "photo" && observation.view
            ? `${photoLabels[observation.view]}照片`
            : observationSources[source];
          const photo = source === "photo" ? photos.find((item) => item.view === observation.view) : undefined;
          const bodyText = observation.title && observation.title !== observation.text ? observation.text : label;
          return (
            <li key={index} className={styles.finding}>
              <div className={styles.findingHead}>
                <h3>{formatObservationTitle(observation.title || observation.text)}</h3>
                {(observation.comparable === false || photo || observation.severity) && (
                  <div className={styles.findingBadges}>
                    {observation.severity && <SeverityBadge severity={observation.severity} />}
                    {observation.comparable === false && <span className={styles.caution}>待核对</span>}
                    {photo && (
                      <button type="button" className={styles.findingPhotoLink} aria-haspopup="dialog" onClick={(event) => onPhoto(photo, event.currentTarget)}>
                        {label}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className={styles.findingFact}>
                <span role="img" aria-label="评估数据" title="评估数据"><Activity size={15} aria-hidden="true" /></span>
                <p>{bodyText}</p>
              </div>
              {observation.impact && (
                <div className={styles.findingFact} data-impact>
                  <span role="img" aria-label="日常影响" title="日常影响"><TriangleAlert size={15} aria-hidden="true" /></span>
                  <p>{observation.impact}</p>
                </div>
              )}
              {observation.evidence && observation.evidence !== observation.text && (
                <details className={styles.findingEvidence}>
                  <summary>查看依据<ChevronDown size={13} aria-hidden="true" /></summary>
                  <p>{observation.evidence}</p>
                </details>
              )}
            </li>
          );
        })}
      </ul> : <p className={styles.pending}>本次暂无已确认的身体问题。</p>}
    </section>
  );
}

function AssessmentSummary({ summary, findingsCount, expectedAt, showPending, inOverview }: {
  summary: ReportAssessment["summary"];
  findingsCount: number;
  expectedAt?: string | null;
  showPending: boolean;
  /** 状态和首要处理方向已在报告顶部结论总览中展示 */
  inOverview: boolean;
}) {
  const points = [
    { label: "现在的状态", value: inOverview ? undefined : summary.status, tone: "risk" },
    { label: "最需要解决的", value: inOverview ? undefined : summary.priority, tone: "warning" },
    { label: "日常影响", value: summary.dailyImpact || (showPending ? "待补充学生反馈" : undefined), tone: "green" },
  ].filter(({ value }) => value);
  if (!summary.text && !points.length && !summary.outlook && !expectedAt) return null;
  const starCount = findingsCount > 0 && findingsCount <= 2 ? 4 : 3;
  const longOutlook = Boolean(summary.outlook && summary.outlook.length > 14);

  return (
    <section className={`${styles.card} ${styles.summaryCard}`}>
      <h2>评估摘要</h2>
      {summary.text && <p>{summary.text}</p>}
      {(points.length > 0 || summary.outlook) && (
        <dl className={styles.summaryPoints}>
          {points.map(({ label, value, tone }) => <div key={label}><dt data-tone={tone}>{label}</dt><dd>{value}</dd></div>)}
          {summary.outlook && (
            <div className={styles.outlook} data-long={longOutlook || undefined}>
              <dt>改善空间</dt>
              <dd className={styles.outlookContent}>
                <span className={styles.stars} aria-label={`改善空间 5星中的${starCount}星`}>
                  {[1, 2, 3, 4, 5].map((index) => (
                    <Star
                      key={index}
                      size={14}
                      aria-hidden="true"
                      className={index <= starCount ? styles.starFilled : styles.starEmpty}
                      fill={index <= starCount ? "currentColor" : "none"}
                    />
                  ))}
                </span>
                <span className={styles.outlookText}>{summary.outlook}</span>
              </dd>
            </div>
          )}
        </dl>
      )}
      {expectedAt && <p className={styles.expected}><CalendarDays size={16} aria-hidden="true" />预计复测 <time dateTime={expectedAt}>{dateText(expectedAt)}</time></p>}
    </section>
  );
}

function AnalysisList({ items, title, variant = "cause", pending }: {
  items?: { text: string; evidence: string }[];
  title: string;
  variant?: "chain" | "cause" | "risk";
  pending?: string;
}) {
  if (!items?.length && !pending) return null;
  const List = variant === "chain" ? "ul" : "ol";
  const evidenceItems = items?.filter((item) => item.evidence.trim().length > 0) ?? [];
  return (
    <section className={`${styles.card} ${styles.analysisCard}`} data-variant={variant}>
      <h2>{title}</h2>
      {items?.length ? (
        <>
          <List className={styles.analysisItems}>
            {items.map(({ text }, index) => (
              <li key={index}>
                {variant === "chain" && <ArrowRight size={17} aria-hidden="true" />}
                <p>{text}</p>
              </li>
            ))}
          </List>
          {evidenceItems.length > 0 && (
            <details className={styles.analysisEvidence}>
              <summary>查看依据<ChevronDown size={13} aria-hidden="true" /></summary>
              <ul>
                {evidenceItems.map(({ evidence }, index) => <li key={index}>{evidence}</li>)}
              </ul>
            </details>
          )}
        </>
      ) : <p className={styles.pending}>{pending}</p>}
    </section>
  );
}

function Highlights({ items, showPending }: { items: string[]; showPending: boolean }) {
  if (!items.length && !showPending) return null;
  return (
    <section className={`${styles.card} ${styles.highlightsCard}`}>
      <h2><Sparkles size={22} aria-hidden="true" />身体亮点</h2>
      {items.length ? <ul>{items.map((text, index) => <li key={index}><Check size={18} aria-hidden="true" /><p>{text}</p></li>)}</ul> : (
        <p className={styles.pending}>本次暂无已确认的身体亮点。</p>
      )}
    </section>
  );
}

function PhotoThumbnail({ item, guides, onOpen }: {
  item: ReportPhoto;
  guides?: boolean;
  onOpen: (item: ReportPhoto, button: HTMLButtonElement) => void;
}) {
  const { photo, date, prefix } = item;
  const side = photo.side === "left" ? "（左）" : photo.side === "right" ? "（右）" : "";
  return (
    <button
      type="button"
      className={styles.photoButton}
      aria-haspopup="dialog"
      aria-label={`放大${prefix ?? ""}${photoText(photo)}`}
      onClick={(event) => onOpen(item, event.currentTarget)}
    >
      <span className={styles.photoFrame} data-guides={guides || undefined} data-view={photo.view}>
        <PhotoImage photo={photo} prefix={prefix ?? ""} />
      </span>
      <span className={styles.photoCaption}>
        <span>{prefix ?? `${photoLabels[photo.view]}${side}`}</span>
        {prefix && <time dateTime={date}>{dateText(date)}</time>}
      </span>
    </button>
  );
}

function AssessmentPhotos({ assessment, onOpen }: {
  assessment: ReportAssessment;
  onOpen: (item: ReportPhoto, button: HTMLButtonElement) => void;
}) {
  const [guides, setGuides] = useState(true);
  const { photos, photoComparisons } = assessment;
  if (!photos.length) return null;

  return (
    <section className={`${styles.card} ${styles.photoCard}`}>
      <header className={styles.cardHead}>
        <h2>采集体态原图</h2>
        <button type="button" className={styles.guideToggle} aria-pressed={guides} onClick={() => setGuides((value) => !value)}>
          <Ruler size={17} aria-hidden="true" />力线标注
        </button>
      </header>
      <div className={styles.thumbnails} data-count={photos.length}>
        {photos.map((photo) => <PhotoThumbnail key={photo.id} item={{ photo, date: assessment.createdAt }} guides={guides} onOpen={onOpen} />)}
      </div>
      {photoComparisons.length > 0 && (
        <div className={styles.comparisons}>
          <h3>复测照片对比</h3>
          {photoComparisons.map(({ current, previous, currentDate, previousDate, previousKind }) => (
            <details key={current.id} className={styles.comparison}>
              <summary>{photoText(current)}<ChevronDown size={17} aria-hidden="true" /></summary>
              <div className={styles.thumbnails} data-count="2">
                <PhotoThumbnail item={{ photo: previous, date: previousDate, prefix: previousKind === "initial" ? "初评" : "上次" }} onOpen={onOpen} />
                <PhotoThumbnail item={{ photo: current, date: currentDate, prefix: "本次" }} onOpen={onOpen} />
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function AssessmentPane({ assessment, linkedPlan, preview }: {
  assessment: ReportAssessment;
  linkedPlan?: ReportPlan;
  preview: boolean;
}) {
  const [zoom, setZoom] = useState<ReportPhoto>();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const { analysis, findings } = assessment;
  const priorities = linkedPlan?.content.trainingDirections ?? [];
  const showPending = preview && Boolean(assessment.summary.text || findings.length);
  const hasAnalysis = Boolean(analysis?.chain.length || analysis?.causes.length);
  const zoomAllowed = Boolean(zoom && (
    assessment.photos.some((photo) => photo.id === zoom.photo.id)
    || assessment.photoComparisons.some(({ previous }) => previous.id === zoom.photo.id)
  ));

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (zoomAllowed && !element.open) element.showModal();
    if (!zoomAllowed && element.open) element.close();
  }, [zoomAllowed]);

  function openPhoto(item: ReportPhoto, button: HTMLButtonElement) {
    opener.current = button;
    setZoom(item);
  }

  return (
    <div className={styles.assessmentGrid}>
      <div className={styles.reportRow}>
        <Measurements metrics={assessment.metrics} comparison={assessment.metricsComparison} />
        <Findings
          observations={findings}
          photos={assessment.photos}
          onPhoto={(photo, button) => openPhoto({ photo, date: assessment.createdAt }, button)}
          showPending={showPending}
        />
      </div>
      <div className={styles.reportRow}>
        <AssessmentSummary summary={assessment.summary} findingsCount={findings.length} expectedAt={linkedPlan?.content.expectedAt} showPending={showPending} inOverview={Boolean(assessment.summary.status || assessment.summary.priority)} />
        <Highlights items={assessment.highlights} showPending={showPending} />
      </div>
      <div className={styles.reportRow}>
        <AssessmentPhotos assessment={assessment} onOpen={openPhoto} />
        {(hasAnalysis || showPending) && (
          <div className={styles.analysisGrid} data-pending={!hasAnalysis || undefined}>
            <AnalysisList items={analysis?.chain} title="体态链路分析" variant="chain" pending={showPending ? "待结合完整照片与现场动作观察确认。" : undefined} />
            <AnalysisList items={analysis?.causes} title="根因分析" pending={showPending ? "本次暂无可确认的根因记录。" : undefined} />
          </div>
        )}
      </div>
      <div className={styles.reportRow}>
        <AnalysisList items={analysis?.risks} title="不改善的风险" variant="risk" pending={showPending ? "待结合现场实测及学生反馈判断。" : undefined} />
        {(priorities.length > 0 || showPending) && (
          <section className={`${styles.card} ${styles.priorityCard}`}>
            <h2>优先改善方向</h2>
            {priorities.length ? <ol>{priorities.map(({ title, target }, index) => <li key={index}>{target || title}</li>)}</ol> : (
              <p className={styles.pending}>当前评估还没有已保存的训练方向。</p>
            )}
          </section>
        )}
      </div>
      <dialog
        ref={dialog}
        className={styles.photoDialog}
        aria-labelledby="report-photo-title"
        onClose={() => { setZoom(undefined); opener.current?.focus(); }}
      >
        {zoom && zoomAllowed && (
          <>
            <header>
              <div>
                <h2 id="report-photo-title">{zoom.prefix}{photoText(zoom.photo)}</h2>
                <time dateTime={zoom.date}>{dateText(zoom.date)}</time>
              </div>
              <form method="dialog"><button type="submit" aria-label="关闭照片"><X size={20} aria-hidden="true" /></button></form>
            </header>
            <PhotoImage photo={zoom.photo} prefix={zoom.prefix} large />
          </>
        )}
      </dialog>
    </div>
  );
}

function NutritionCard({ plan }: { plan: ReportPlan }) {
  const { nutrition } = plan.content;
  if (!nutrition) {
    return (
      <section id="report-food" className={`${styles.card} ${styles.companionCard}`}>
        <header className={styles.companionHead}>
          <div className={styles.companionTitle}>
            <span className={styles.companionIcon} data-tone="secondary"><Utensils size={17} aria-hidden="true" /></span>
            <h2>饮食计划</h2>
          </div>
        </header>
        <p className={styles.pending}>这版计划暂无饮食建议。</p>
      </section>
    );
  }
  const basisText = nutrition.basis?.trim() ?? "";
  const shortBasis = basisText && basisText.length <= 16 ? basisText : "";
  const fullBasis = basisText.length > 16 ? basisText : "";
  return (
    <section id="report-food" className={`${styles.card} ${styles.companionCard}`}>
      <div className={styles.companionTop}>
        <header className={styles.companionHead}>
          <div className={styles.companionTitle}>
            <span className={styles.companionIcon} data-tone="secondary"><Utensils size={17} aria-hidden="true" /></span>
            <h2>饮食计划</h2>
          </div>
          {basisText && <span className={styles.companionPill} data-tone="secondary">{shortBasis || "膳食搭配建议"}</span>}
        </header>
        {fullBasis && <p className={styles.companionBasis}>{fullBasis}</p>}
        <ul className={styles.mealList}>
          {nutrition.meals.map((meal, index) => (
            <li key={index}>
              <span className={styles.mealTag}>{meal.label}</span>
              <div className={styles.mealCopy}>
                <span>{meal.suggestion}</span>
                {meal.alternative && <small>替换建议：{meal.alternative}</small>}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {nutrition.trainingDay && (
        <div className={styles.companionCallout} data-tone="secondary">
          <span>{nutrition.trainingDay}</span>
          <strong>训练日配合</strong>
        </div>
      )}
    </section>
  );
}

function RecoveryCard({ plan }: { plan: ReportPlan }) {
  const { recovery } = plan.content;
  if (!recovery) {
    return (
      <section id="report-rest" className={`${styles.card} ${styles.companionCard}`}>
        <header className={styles.companionHead}>
          <div className={styles.companionTitle}>
            <span className={styles.companionIcon} data-tone="primary"><Moon size={17} aria-hidden="true" /></span>
            <h2>睡眠与恢复</h2>
          </div>
        </header>
        <p className={styles.pending}>这版计划暂无睡眠与恢复建议。</p>
      </section>
    );
  }
  const primarySteps = recovery.steps.slice(0, 2);
  const extraSteps = recovery.steps.slice(2);
  const basisText = recovery.basis?.trim() ?? "";
  const shortBasis = basisText && basisText.length <= 16 ? basisText : "";
  const fullBasis = basisText.length > 16 ? basisText : "";
  return (
    <section id="report-rest" className={`${styles.card} ${styles.companionCard}`}>
      <div className={styles.companionTop}>
        <header className={styles.companionHead}>
          <div className={styles.companionTitle}>
            <span className={styles.companionIcon} data-tone="primary"><Moon size={17} aria-hidden="true" /></span>
            <h2>睡眠与恢复</h2>
          </div>
          {basisText && <span className={styles.companionPill} data-tone="neutral">{shortBasis || "作息恢复建议"}</span>}
        </header>
        {fullBasis && <p className={styles.companionBasis}>{fullBasis}</p>}
        {primarySteps.length > 0 && (
          <div className={styles.recoveryGrid}>
            {primarySteps.map((step, index) => (
              <div key={index} className={styles.recoveryBox}>
                <strong data-tone={index === 0 ? "primary" : "secondary"}>{step.label}</strong>
                <p>{step.action}</p>
              </div>
            ))}
          </div>
        )}
        {extraSteps.length > 0 && (
          <ul className={styles.recoveryChecklist}>
            {extraSteps.map((step, index) => (
              <li key={index}>
                <CheckCircle2 size={15} aria-hidden="true" />
                <span><strong>{step.label}：</strong>{step.action}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {recovery.review && (
        <div className={styles.companionCallout} data-tone="neutral">
          <span>{recovery.review}</span>
          <strong>阶段末回顾</strong>
        </div>
      )}
    </section>
  );
}

function planRetestNodes(plan: ReportPlan) {
  const { cycle } = plan.content;
  const segments = plan.timeline?.segments ?? [];
  const milestoneNodes = cycle?.phases.map((phase, index) => {
    const seg = segments[index];
    const lessonText = seg ? `第 ${seg.lastLesson} 节` : `阶段 ${index + 1}`;
    const viewBadge = index === 0 ? "正/侧" : index === cycle.phases.length - 1 ? "全套对比" : "三视角";
    const tone: "primary" | "secondary" | "success" =
      index === 0 ? "primary" : index === cycle.phases.length - 1 ? "success" : "secondary";
    return {
      title: `${lessonText} · ${phase.milestone || phase.title}`,
      detail: phase.target || "同机位复拍三视角照片并核对体态与习惯改善",
      badge: viewBadge,
      tone,
    };
  }) ?? [];
  return milestoneNodes.slice(0, 3);
}

function RetestPlanCard({ plan }: { plan: ReportPlan }) {
  const { expectedAt } = plan.content;
  const displayNodes = planRetestNodes(plan);

  return (
    <section id="report-retest" className={`${styles.card} ${styles.companionCard}`}>
      <header className={styles.companionHead}>
        <div className={styles.companionTitle}>
          <span className={styles.companionIcon} data-tone="secondary"><GitCompare size={17} aria-hidden="true" /></span>
          <h2>照片复测计划</h2>
        </div>
        <span className={styles.companionPill} data-tone="secondary">
          {expectedAt ? `预计 ${isoDateText(expectedAt)}` : displayNodes.length ? `共 ${displayNodes.length} 次节点` : "三视角复拍"}
        </span>
      </header>
      <div className={styles.retestList}>
        {displayNodes.length > 0 ? (
          displayNodes.map((node, index) => (
            <div key={index} className={styles.retestNode}>
              <div>
                <strong data-tone={node.tone}>{node.title}</strong>
                <p>{node.detail}</p>
              </div>
              <span className={styles.retestBadge} data-tone={node.tone}>{node.badge}</span>
            </div>
          ))
        ) : (
          <div className={styles.retestNode}>
            <div>
              <strong data-tone="primary">下阶段复拍安排</strong>
              <p>下次拍摄正面、背面和侧面站姿照，尽量沿用原机位和站姿，便于逐视角对比改善。</p>
            </div>
            <span className={styles.retestBadge} data-tone="secondary">三视角</span>
          </div>
        )}
      </div>
      <p className={styles.retestFoot}>拍摄标准：保持赤脚自然站姿、贴身瑜伽服及骨盆平齐机位，确保前后对比准确。</p>
    </section>
  );
}

function Training({ plan, source, canPlan, candidateSummary, onSaveTotal, onPublishPlan }: {
  plan: ReportPlan;
  source?: ReportAssessment;
  canPlan: boolean;
  candidateSummary?: string;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan, total: number | undefined, includeSummary: boolean) => Promise<void>;
}) {
  const { goals, rationale, trainingDirections: directions } = plan.content;
  const props = { plan, canPlan, candidateSummary, onSaveTotal, onPublishPlan };
  return (
    <section id="report-training" tabIndex={-1} className={`${styles.card} ${styles.trainingSection}`}>
      <ReportCycle key={`${plan.id}:${plan.revision}`} {...props} />
      <div className={styles.trainingMobile}>
        {plan.content.cycle && plan.timeline ? <MobileReportCycle {...props} /> : (
          <>
            <header className={styles.trainingHead}>
              <div>
                <h2><Target size={20} aria-hidden="true" />训练方向{plan.stage === 1 ? " · 适应期" : ` · 第 ${plan.stage} 阶段`}</h2>
                <p className={styles.planSource}>
                  {source && <>关联评估　{assessmentName(source)} · <time dateTime={source.createdAt}>{dateText(source.createdAt)}</time></>}
                </p>
              </div>
              <ul className={styles.goals} aria-label="训练目标">
                {goals.map((goal, index) => <li key={index}>{goal}</li>)}
              </ul>
            </header>
            <h3>第 {plan.stage} 阶段训练建议</h3>
            {rationale && <p className={styles.rationale}>{rationale}</p>}
            <ul className={styles.directions}>
              {directions.map(({ title, guidance, target }, index) => (
                <li key={index} className={styles.direction}>
                  <h4>{title}</h4>
                  <p>{guidance}</p>
                  {target && <p className={styles.directionTarget}><strong>改善目标</strong> {target}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * 报告顶部结论总览（精修版）：先给结论，再给本阶段训练周期和前三项首要问题，
 * 详细内容在下方各章节展开。只使用已发布或员工可读的真实记录，缺项时不显示对应部分。
 */
function ReportOverview({ assessment, plan }: { assessment: ReportAssessment; plan?: ReportPlan }) {
  const { summary, findings } = assessment;
  // 摘要正文、日常影响和改善空间留在「评估摘要」卡片，这里只放状态和首要处理方向，避免重复。
  const headline = summary.status || summary.priority;
  const detail = summary.status && summary.priority !== summary.status ? summary.priority : undefined;
  const topFindings = findings.slice(0, 3);
  const timeline = plan?.timeline;
  const cycle = plan?.content.cycle;
  const goals = plan?.content.goals.slice(0, 3) ?? [];
  // 只有周期没有结论时不单独显示总览：周期在「训练周期」章节已完整展示，避免顶部出现空白卡片。
  if (!headline && !topFindings.length) return null;

  return (
    <section aria-label="核心结论总览" className={`${styles.overview} enter-stagger`}>
      <div className={styles.overviewHead}>
        <div className={styles.overviewText}>
          <div className={styles.overviewTags}>
            {summary.grade && <span className={styles.overviewGrade} data-grade={summary.grade}>整体体态等级：{summary.grade} 级 · {postureGradeLabels[summary.grade]}</span>}
            <span className={styles.overviewKind}>{assessmentName(assessment)} · <time dateTime={assessment.createdAt}>{dateText(assessment.createdAt)}</time></span>
          </div>
          {headline && <p className={styles.overviewHeadline}>{headline}</p>}
          {detail && <p className={styles.overviewDetail}>{detail}</p>}
        </div>
        {(timeline || cycle) && (
          <div className={styles.overviewCycle}>
            <span>本阶段训练周期</span>
            <strong>
              {timeline
                ? `${timeline.total} 节 · 约 ${timeline.estimatedWeeks} 周（每周 ${timeline.weeklyLessons} 节）`
                : `建议 ${cycle!.recommendedMin}–${cycle!.recommendedMax} 节（每周 ${cycle!.weeklyLessons} 节）`}
            </strong>
            {goals.length > 0 && <span className={styles.overviewGoals}>{goals.join(" · ")}</span>}
          </div>
        )}
      </div>
      {topFindings.length > 0 && (
        <ol className={styles.overviewIssues} aria-label="首要问题">
          {topFindings.map((finding, index) => (
            <li key={index}>
              <div>
                <span>首要问题 {index + 1}</span>
                <strong>{(finding.title || finding.text).trim().replace(/^\[(.*)\]$/, "$1")}</strong>
              </div>
              {finding.severity && <SeverityBadge severity={finding.severity} />}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** 报告章节顺序（与精修版报告和学生端报告一致），页面缺少的章节自动不显示。 */
const REPORT_CHAPTERS: ReportChapter[] = [
  { id: "report-assessment", label: "综合评估" },
  { id: "report-food", label: "饮食计划" },
  { id: "report-rest", label: "睡眠与恢复" },
  { id: "report-retest", label: "照片复测" },
  { id: "report-mindmap", label: "行动导图" },
  { id: "report-training", label: "训练周期" },
  { id: "report-comments", label: "上课反馈" },
];

export function PublishedContent({
  view,
  initialAssessmentId,
  onComment,
  onReplyComment,
  readOnly = false,
  isPreview,
  previewCloseLink,
  previewMobileBack,
  previewDesktopBack,
  previewWorkspaceBar,
  previewActions,
  canPlan = false,
  candidateSummaryFor,
  onSaveTotal,
  onPublishPlan,
}: {
  view: ShareView;
  initialAssessmentId?: string;
  onComment?: SendComment;
  onReplyComment?: SendComment;
  readOnly?: boolean;
  isPreview?: boolean;
  previewCloseLink?: ReactNode;
  previewMobileBack?: ReactNode;
  previewDesktopBack?: ReactNode;
  previewWorkspaceBar?: ReactNode;
  previewActions?: (assessment?: ReportAssessment, plan?: ReportPlan) => ReactNode;
  canPlan?: boolean;
  candidateSummaryFor?: (assessmentId: string) => string | undefined;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan, total: number | undefined, includeSummary: boolean) => Promise<void>;
}) {
  const [selection, setSelection] = useState<{ assessmentId?: string; planId?: string }>({ assessmentId: initialAssessmentId });
  const plans = [...view.plans].sort((a, b) => (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt));
  const assessments = [...view.assessments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chosenPlan = plans.find((candidate) => candidate.id === selection.planId);
  const assessment = assessments.find((candidate) => candidate.id === (selection.assessmentId ?? chosenPlan?.assessmentId))
    ?? assessments[0];
  const plan = chosenPlan ?? plans.find((candidate) => candidate.assessmentId === assessment?.id) ?? plans[0];
  const planSource = assessments.find((candidate) => candidate.id === plan?.assessmentId);
  const linkedPlan = assessment && planSource?.id === assessment.id ? plan : undefined;
  const preview = Boolean(isPreview ?? previewWorkspaceBar);
  const Report = preview ? "article" : "main";
  const commentMode: "student" | "teacher" | "readonly" = onComment
    ? "student"
    : onReplyComment && !readOnly
      ? "teacher"
      : "readonly";
  const commentHandler = onComment ?? (!readOnly ? onReplyComment : undefined);
  const showComments = Boolean(onComment || onReplyComment || readOnly)
    && (Boolean(assessment || plan) || view.comments.length > 0);

  return (
    <Report className={styles.report} data-preview={preview || undefined} data-report-root="">
      {previewWorkspaceBar}
      <header className={styles.mast} data-report-mast="">
        <div className={styles.mastInner}>
          {preview && <div className={styles.mastClose}>{previewCloseLink}</div>}
          <div className={styles.mastLeading}>
            {previewDesktopBack && <div className={styles.desktopBack}>{previewDesktopBack}</div>}
            <div className={styles.reportIdentity}>
              <span className={styles.reportIcon}><Accessibility size={22} aria-hidden="true" /></span>
              <div>
                <h1>
                  {preview && <span className={styles.desktopTitle}>{view.name} · 体态分析报告</span>}
                  <span className={styles.standardTitle}>{preview ? `${view.name} · 评估与方案` : `体态分析报告 — ${view.name}`}</span>
                </h1>
                <p className={styles.mastMeta}>
                  {assessment && <time dateTime={assessment.createdAt}>评估日期：{isoDateText(assessment.createdAt)}</time>}
                  <span className={styles.mastKind}>{assessment?.kind === "review" ? assessmentName(assessment) : "综合体态评估"}</span>
                  {preview && (
                    <span className={styles.preview}>
                      {readOnly ? "管理员只读预览" : `老师预览${plan?.status === "draft" ? " · 训练建议草案" : ""}`}
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
          {preview && previewMobileBack && <div className={styles.mastMobileBack}>{previewMobileBack}</div>}
          {preview && <div className={styles.mastActions}>{previewActions?.(assessment, plan)}</div>}
        </div>
      </header>

      <div className={styles.reportBody}>
        {(assessments.length > 1 || plans.length > 1) && (
          <div className={styles.historyBar}>
            {assessment && assessments.length > 1 && (
              <label className={styles.history}>
                <span>评估记录</span>
                <select aria-label="评估记录" value={assessment.id} onChange={(event) => setSelection({ assessmentId: event.target.value })}>
                  {assessments.map((record) => (
                    <option key={record.id} value={record.id}>{assessmentName(record)} · {dateText(record.createdAt, true)}</option>
                  ))}
                </select>
              </label>
            )}
            {plan && plans.length > 1 && (
              <label className={styles.history}>
                <span>计划版本</span>
                <select aria-label="计划版本" value={plan.id} onChange={(event) => setSelection({ planId: event.target.value })}>
                  {plans.map((version, index) => (
                    <option key={version.id} value={version.id}>
                      第 {version.stage} 阶段 · {dateText(version.publishedAt ?? version.createdAt, true)}
                      {version.status === "draft" ? "（草案）" : index === 0 ? "（当前）" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        {assessment && <ReportOverview assessment={assessment} plan={linkedPlan} />}

        <ReportChapterNav chapters={REPORT_CHAPTERS} />

        {assessment ? (
          <>
            {/* 零高度章节锚点：不包裹评估卡片，以免打断手机端按 order 重排的卡片顺序 */}
            <span id="report-assessment" tabIndex={-1} className={styles.chapterAnchor} />
            <AssessmentPane
              key={assessment.id}
              assessment={assessment}
              linkedPlan={linkedPlan}
              preview={preview}
            />
          </>
        ) : <Chapter className={styles.empty}><p>{preview ? "该学员尚未完成体态评估，待负责教练采集并分析后可在此查看完整评估报告。" : "老师发布身体评估后，你可以在这里查看观察、指标和阶段进展。"}</p></Chapter>}

        {plan ? (
          <section aria-label="本阶段方案" className={styles.sectionStack}>
            {/* Row 5 (6:6): 饮食计划 + 睡眠与恢复 */}
            <div className={styles.companionPairRow}>
              <NutritionCard plan={plan} />
              <RecoveryCard plan={plan} />
            </div>

            {/* Row 6 (5:7): 照片复测计划 + 行动思维导图 */}
            <div className={styles.retestDiagramRow}>
              <RetestPlanCard plan={plan} />
              <section id="report-mindmap" className={`${styles.card} ${styles.companionCard}`}>
                <PlanDiagram
                  plan={plan.content}
                  download={canPlan}
                  retestNodes={planRetestNodes(plan)}
                  retestSummary={plan.content.expectedAt ? `预计 ${isoDateText(plan.content.expectedAt)} 同机位复测` : undefined}
                />
              </section>
            </div>

            {/* Row 7 (12 cols): 训练方向与周期规划 */}
            <Training
              plan={plan}
              source={planSource}
              canPlan={canPlan}
              candidateSummary={planSource ? candidateSummaryFor?.(planSource.id) : undefined}
              onSaveTotal={onSaveTotal}
              onPublishPlan={onPublishPlan}
            />
          </section>
        ) : (
          <Chapter className={`${styles.empty} ${styles.emptyPlan}`}>
            <p>{preview ? "当前评估还没有已保存的训练方案。" : "老师发布首份训练建议后，会在这里显示。"}</p>
          </Chapter>
        )}

        {showComments && (
          <div id="report-comments" tabIndex={-1} className={`${styles.sectionStack} ${styles.commentArea}`}>
            {assessment && (
              <Comments
                key={assessment.id}
                comments={view.comments}
                targetType="assessment"
                targetId={assessment.id}
                send={commentHandler}
                mode={commentMode}
              />
            )}
            {plan && (
              <Comments
                key={plan.id}
                comments={view.comments}
                targetType="plan"
                targetId={plan.id}
                send={commentHandler}
                mode={commentMode}
              />
            )}
            {!assessment && !plan && view.comments.length > 0 && (
              <Chapter label="历史反馈记录" tone="blue" className={styles.comments}>
                <div className={styles.cardHead}>
                  <h2><MessageCircle size={19} strokeWidth={1.7} aria-hidden="true" />历史反馈与留言</h2>
                </div>
                <ul className={styles.thread}>
                  {view.comments.map((comment) => (
                    <li key={comment.id} data-author={comment.author}>
                      <div>
                        <strong>{comment.author === "teacher" ? "教练" : "会员"}</strong>
                        <time dateTime={comment.createdAt}>{dateText(comment.createdAt, true)}</time>
                      </div>
                      <p>{comment.body}</p>
                    </li>
                  ))}
                </ul>
              </Chapter>
            )}
            {onComment && (
              <a href="#report-comments" aria-label="咨询教练" className={styles.consultation}>
                <MessageCircle size={21} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>
    </Report>
  );
}
