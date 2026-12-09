"use client";

import { Accessibility, Activity, ArrowRight, CalendarDays, Check, ChevronDown, ClipboardList, Maximize2, MessageCircle, Ruler, Scale, Sparkles, Target, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { CourseLessons } from "@/components/course-lessons";
import { PlanDiagram } from "@/components/plan-diagram";
import { photoLabels } from "@/lib/contracts";
import type { AssessmentResult, Comment, Photo } from "@/lib/contracts";
import type { BodyReportMetrics } from "@/lib/assessment-metrics";
import type { ReportAssessment, ReportPlan, ShareView } from "@/lib/report-contracts";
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
  comments, targetType, targetId, send,
}: {
  comments: Comment[];
  targetType: Comment["targetType"];
  targetId: string;
  send: SendComment;
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const thread = comments
    .filter((comment) => comment.targetType === targetType && comment.targetId === targetId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const fieldId = `comment-${targetType}-${targetId}`;
  const title = targetType === "assessment" ? "评估留言" : "计划留言";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !body.trim()) return;
    setSending(true);
    setMessage(undefined);
    try {
      const error = await send(targetType, targetId, body.trim());
      if (error) {
        setMessage({ text: error, error: true });
      } else {
        setBody("");
        setMessage({ text: "留言已发送。", error: false });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Chapter label={title} tone="blue" className={styles.comments}>
      <h2><MessageCircle size={19} strokeWidth={1.7} aria-hidden="true" />{title}</h2>
      {thread.length > 0 && (
        <ul className={styles.thread}>
          {thread.map((comment) => (
            <li key={comment.id}>
              <div><strong>{comment.author === "teacher" ? "老师" : "你"}</strong><time dateTime={comment.createdAt}>{dateText(comment.createdAt, true)}</time></div>
              <p>{comment.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit}>
        <label htmlFor={fieldId}>写下你的问题或练习感受</label>
        <textarea id={fieldId} required maxLength={1000} value={body} onChange={(event) => setBody(event.target.value)} />
        <div className={styles.formActions}>
          <button type="submit" className={styles.primaryButton} disabled={sending || !body.trim()}>{sending ? "正在发送" : "发送留言"}</button>
          {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
        </div>
      </form>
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

function MetricRange({ bmi, context }: { bmi: NonNullable<BodyReportMetrics["bmi"]>; context: string }) {
  return (
    <>
      <div className={styles.range}>
        <div className={styles.rangeTrack} aria-hidden="true">
          <span className={styles.rangePointer} style={{ insetInlineStart: `${bmi.position}%` }} />
        </div>
        <div className={styles.rangeLegend} aria-hidden="true"><span>低</span><span>正常</span><span>高</span></div>
      </div>
      <span className={styles.rangeBadge} data-status={bmi.category === "normal" ? "good" : "warn"}>{bmiLabels[bmi.category]}</span>
      <p>{context}</p>
    </>
  );
}

function Measurements({ metrics }: Pick<ReportAssessment, "metrics">) {
  if (!metrics) return null;
  const { heightCm, weightKg, waistCm, bmi, age, gender } = metrics;
  const hasWeightOrHeight = weightKg !== null || heightCm !== null;
  if (bmi === null && !hasWeightOrHeight && waistCm === null && age == null && !gender) return null;
  const caption = [gender === "female" ? "女" : gender === "male" ? "男" : "", age != null ? `${age}岁` : ""].filter(Boolean).join(" · ");

  return (
    <section className={`${styles.card} ${styles.metrics}`}>
      <header className={styles.cardHead}><h2>关键指标</h2>{caption && <span className={styles.muted}>{caption}</span>}</header>
      {(bmi !== null || hasWeightOrHeight) && <div className={styles.metricGrid}>
        {bmi !== null && <div className={styles.metricTile}>
          <Scale size={22} aria-hidden="true" />
          <div className={styles.metricValue}><strong>{metricFormatter.format(bmi.value)}</strong><span>BMI</span></div>
          <MetricRange bmi={bmi} context="成人 BMI 参考范围 18.5 至低于 24" />
        </div>}
        {hasWeightOrHeight && <div className={styles.metricTile}>
          <ClipboardList size={22} aria-hidden="true" />
          <div className={styles.metricValue}>
            {weightKg !== null && <strong>{metricFormatter.format(weightKg)}<small>kg</small></strong>}
            {heightCm !== null && <span>身高 {metricFormatter.format(heightCm)} cm</span>}
          </div>
          {bmi && (
            <MetricRange bmi={bmi} context={`按身高换算的成人参考体重约 ${metricFormatter.format(bmi.referenceWeightKg.min)}–${metricFormatter.format(bmi.referenceWeightKg.max)} kg`} />
          )}
        </div>}
      </div>}
      {waistCm !== null && <p className={styles.metricExtra}>腰围 <strong>{metricFormatter.format(waistCm)}</strong> cm</p>}
    </section>
  );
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
          return (
            <li key={index} className={styles.finding}>
              <h3>{observation.title || observation.text}</h3>
              <div className={styles.findingFact}>
                <span role="img" aria-label="评估数据" title="评估数据"><Activity size={15} aria-hidden="true" /></span>
                <div>
                  {observation.title && observation.title !== observation.text && <p>{observation.text}</p>}
                  <div className={styles.findingSource}>
                    {photo ? <button type="button" aria-haspopup="dialog" onClick={(event) => onPhoto(photo, event.currentTarget)}>{label}</button> : <span>{label}</span>}
                    {observation.comparable === false && <span className={styles.caution}>待核对</span>}
                  </div>
                </div>
              </div>
              {observation.impact && (
                <div className={styles.findingFact} data-impact>
                  <span role="img" aria-label="日常影响" title="日常影响"><TriangleAlert size={15} aria-hidden="true" /></span>
                  <p>{observation.impact}</p>
                </div>
              )}
              {observation.evidence && observation.evidence !== observation.text && (
                <details className={styles.findingEvidence}>
                  <summary>查看依据<ChevronDown size={14} aria-hidden="true" /></summary>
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

function AssessmentSummary({ summary, expectedAt, showPending }: {
  summary: ReportAssessment["summary"];
  expectedAt?: string | null;
  showPending: boolean;
}) {
  const points = [
    { label: "现在的状态", value: summary.status, tone: "risk" },
    { label: "最需要解决的", value: summary.priority, tone: "warning" },
    { label: "日常影响", value: summary.dailyImpact || (showPending ? "待补充学生反馈" : undefined), tone: "green" },
  ].filter(({ value }) => value);
  if (!summary.text && !points.length && !summary.outlook && !expectedAt) return null;

  return (
    <section className={`${styles.card} ${styles.summaryCard}`}>
      <h2>评估摘要</h2>
      {summary.text && <p>{summary.text}</p>}
      {(points.length > 0 || summary.outlook) && (
        <dl className={styles.summaryPoints}>
          {points.map(({ label, value, tone }) => <div key={label}><dt data-tone={tone}>{label}</dt><dd>{value}</dd></div>)}
          {summary.outlook && <div className={styles.outlook}><dt>改善空间</dt><dd>{summary.outlook}</dd></div>}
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
  return (
    <section className={`${styles.card} ${styles.analysisCard}`} data-variant={variant}>
      <h2>{title}</h2>
      {items?.length ? <List className={styles.analysisItems}>
        {items.map(({ text, evidence }, index) => (
          <li key={index}>
            {variant === "chain" && <ArrowRight size={17} aria-hidden="true" />}
            <div><p>{text}</p><p className={styles.citation}>依据　{evidence}</p></div>
          </li>
        ))}
      </List> : <p className={styles.pending}>{pending}</p>}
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
      <span className={styles.photoFrame} data-guides={guides || undefined}>
        <PhotoImage photo={photo} prefix={prefix ?? ""} />
        <span className={styles.zoomIcon}><Maximize2 size={13} aria-hidden="true" /></span>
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
          <Ruler size={17} aria-hidden="true" />画面中线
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
        <Measurements metrics={assessment.metrics} />
        <Findings
          observations={findings}
          photos={assessment.photos}
          onPhoto={(photo, button) => openPhoto({ photo, date: assessment.createdAt }, button)}
          showPending={showPending}
        />
      </div>
      <div className={styles.reportRow}>
        <AssessmentSummary summary={assessment.summary} expectedAt={linkedPlan?.content.expectedAt} showPending={showPending} />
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

function Training({ plan, source, canPlan }: { plan: ReportPlan; source?: ReportAssessment; canPlan: boolean }) {
  const { goals, rationale, schedule, trainingDirections: directions } = plan.content;
  return (
    <section id="report-training" tabIndex={-1} className={styles.card}>
      <ReportCycle key={`${plan.id}:${plan.revision}`} content={plan.content} timeline={plan.timeline} canPlan={canPlan} />
      <div className={styles.trainingMobile}>
        {plan.content.cycle && plan.timeline ? <MobileReportCycle content={plan.content} timeline={plan.timeline} /> : (
          <>
            <header className={styles.trainingHead}>
              <div>
                <h2><Target size={20} aria-hidden="true" />训练方向{plan.stage === 1 ? " · 适应期" : ` · 第 ${plan.stage} 阶段`}</h2>
                <p className={styles.planSource}>
                  {source && <>关联评估　{assessmentName(source)} · <time dateTime={source.createdAt}>{dateText(source.createdAt)}</time></>}
                  {source && schedule?.length ? " · " : null}
                  {schedule?.length ? `共 ${schedule.length} 节课` : null}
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

function HabitsPane({ plan }: { plan: ReportPlan }) {
  const { nutrition, recovery } = plan.content;
  if (!nutrition && !recovery) {
    return <Chapter className={styles.empty}><p>这版计划暂无饮食与睡眠建议。</p></Chapter>;
  }

  return (
    <div className={styles.habitsLayout}>
      {nutrition ? (
        <Chapter id="report-food" title="饮食计划" tone="amber">
          {nutrition.basis && <p className={styles.chapterNote}>{nutrition.basis}</p>}
          <dl className={styles.habits}>
            {nutrition.meals.map((meal, index) => (
              <div key={index}>
                <dt>{meal.label}</dt>
                <dd>
                  <strong>{meal.suggestion}</strong>
                  {meal.alternative && <span>替换建议　{meal.alternative}</span>}
                </dd>
              </div>
            ))}
          </dl>
          {nutrition.trainingDay && <p className={styles.habitCallout}><strong>训练日</strong> {nutrition.trainingDay}</p>}
        </Chapter>
      ) : <Chapter title="饮食计划" tone="amber"><p className={styles.empty}>这版计划暂无饮食建议。</p></Chapter>}
      {recovery ? (
        <Chapter id="report-rest" title="睡眠与恢复" tone="lavender">
          {recovery.basis && <p className={styles.chapterNote}>{recovery.basis}</p>}
          <dl className={styles.habits}>
            {recovery.steps.map((step, index) => (
              <div key={index}><dt>{step.label}</dt><dd>{step.action}</dd></div>
            ))}
          </dl>
          {recovery.review && <p className={styles.habitCallout}><strong>阶段末回顾</strong> {recovery.review}</p>}
        </Chapter>
      ) : <Chapter title="睡眠与恢复" tone="lavender"><p className={styles.empty}>这版计划暂无睡眠与恢复建议。</p></Chapter>}
    </div>
  );
}

export function PublishedContent({ view, initialAssessmentId, onComment, previewCloseLink, previewDesktopBack, previewWorkspaceBar, previewActions, canPlan = false }: {
  view: ShareView;
  initialAssessmentId?: string;
  onComment?: SendComment;
  previewCloseLink?: ReactNode;
  previewDesktopBack?: ReactNode;
  previewWorkspaceBar?: ReactNode;
  previewActions?: (assessment?: ReportAssessment, plan?: ReportPlan) => ReactNode;
  canPlan?: boolean;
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
  const schedule = plan?.content.schedule;
  const preview = Boolean(previewWorkspaceBar);
  const send = preview ? undefined : onComment;
  const Report = preview ? "article" : "main";

  return (
    <Report className={styles.report} data-preview={preview || undefined}>
      {previewWorkspaceBar}
      <header id="report-assessment" tabIndex={-1} className={styles.mast}>
        <div className={styles.mastInner}>
          {preview && <div className={styles.mastClose}>{previewCloseLink}</div>}
          <div className={styles.mastLeading}>
            {previewDesktopBack && <div className={styles.desktopBack}>{previewDesktopBack}</div>}
            <div className={styles.reportIdentity}>
              <span className={styles.reportIcon}><Accessibility size={22} aria-hidden="true" /></span>
              <div>
                <h1>
                  {preview && <span className={styles.desktopTitle}>{view.name} · 体态分析报告</span>}
                  <span className={styles.standardTitle}>体态分析报告 — {view.name}</span>
                </h1>
                <p className={styles.mastMeta}>
                  {assessment && <time dateTime={assessment.createdAt}>评估日期：{dateText(assessment.createdAt)}</time>}
                  <span className={styles.mastKind}>{assessment?.kind === "review" ? assessmentName(assessment) : "综合体态评估"}</span>
                  {preview && <span className={styles.preview}>老师预览{plan?.status === "draft" ? " · 训练建议草案" : ""}</span>}
                </p>
              </div>
            </div>
          </div>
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

        {assessment ? (
          <AssessmentPane
            key={assessment.id}
            assessment={assessment}
            linkedPlan={linkedPlan}
            preview={preview}
          />
        ) : <Chapter className={styles.empty}><p>老师发布身体评估后，你可以在这里查看观察、指标和阶段进展。</p></Chapter>}

        {plan ? (
          <section aria-label="本阶段方案" className={styles.sectionStack}>
            <Training plan={plan} source={planSource} canPlan={canPlan} />
            {!preview && <nav aria-label="报告目录" className={styles.jump}>
              <a href="#report-assessment">综合评估</a>
              <a href="#report-training">训练建议</a>
              {plan.content.nutrition && <a href="#report-food">饮食</a>}
              {plan.content.recovery && <a href="#report-rest">睡眠与恢复</a>}
              {Boolean(schedule?.length) && <a href="#report-schedule">详细排课</a>}
            </nav>}
            <HabitsPane plan={plan} />
            {schedule && schedule.length > 0 && (
              <Chapter id="report-schedule" title={`详细排课 · 共 ${schedule.length} 节`} className={styles.schedule}>
                <CourseLessons lessons={schedule} />
              </Chapter>
            )}
            <Chapter title="照片复测" tone="blue" className={styles.retestStrip}>
              <div>
                <p>下次拍摄正面、背面和侧面，尽量沿用原机位和站姿，便于按视角对比。</p>
                {plan.content.expectedAt && (
                  <p className={styles.expected}>
                    <CalendarDays size={16} aria-hidden="true" /> 预计复测 <time dateTime={plan.content.expectedAt}>{dateText(plan.content.expectedAt)}</time>
                  </p>
                )}
              </div>
            </Chapter>
            <Chapter><PlanDiagram plan={plan.content} /></Chapter>
          </section>
        ) : (
          <Chapter className={`${styles.empty} ${styles.emptyPlan}`}>
            <p>{preview ? "当前评估还没有已保存的训练方案。" : "老师发布首份训练建议后，会在这里显示。"}</p>
          </Chapter>
        )}

        {send && (assessment || plan) && (
          <div id="report-comments" tabIndex={-1} className={`${styles.sectionStack} ${styles.commentArea}`}>
            {assessment && <Comments key={assessment.id} comments={view.comments} targetType="assessment" targetId={assessment.id} send={send} />}
            {plan && <Comments key={plan.id} comments={view.comments} targetType="plan" targetId={plan.id} send={send} />}
            <a href="#report-comments" aria-label="咨询教练" className={styles.consultation}><MessageCircle size={21} aria-hidden="true" /></a>
          </div>
        )}
      </div>
    </Report>
  );
}
