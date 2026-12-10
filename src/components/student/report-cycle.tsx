"use client";

import { Check, CheckCircle2, RotateCcw, Send, Sparkles, Target, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage } from "@/components/staff/request";
import type { ReportPlan } from "@/lib/report-contracts";
import { cycleLessonBounds, trainingCycleTimeline, type CycleTimeline, type TrainingCycle } from "@/lib/training-cycle";
import styles from "./report.module.css";

const { min: minimum, max: maximum } = cycleLessonBounds;
const presets = [24, 36, 48, 60];

const tickPositions = ["0%", "25%", "50%", "75%", "100%"] as const;

export type PlanCycleControls = {
  plan: ReportPlan;
  canPlan: boolean;
  candidateSummary?: string;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan, total: number | undefined, includeSummary: boolean) => Promise<void>;
};

function clampSessions(raw: string | undefined, fallback: number) {
  const value = raw?.trim() ? Number(raw) : fallback;
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, Math.round(value))) : fallback;
}

function formatShortDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

function TimelineChart({ phases, timeline, mobile = false }: { phases: TrainingCycle["phases"]; timeline: CycleTimeline; mobile?: boolean }) {
  const ticks = mobile ? timeline.ticks.filter((_, index) => index % 2 === 0) : timeline.ticks;
  return (
    <figure aria-label="周期规划甘特图" className={styles.gantt} data-mobile={mobile || undefined}>
      <div className={styles.timelineAxis} aria-hidden="true">
        {!mobile && <span>训练阶段 / 占比</span>}
        <div>
          {ticks.map((tick, index) => (
            <span
              key={tick}
              style={mobile ? undefined : { insetInlineStart: tickPositions[index] }}
              data-edge={mobile ? undefined : index === 0 ? "start" : index === ticks.length - 1 ? "end" : "mid"}
            >
              第 {tick} 节
            </span>
          ))}
        </div>
      </div>
      <ol className={styles.timelineRows}>
        {timeline.segments.map(({ firstLesson, lastLesson, lessonCount, startPercent, widthPercent, labelPercent }, index) => {
          const range = `第${firstLesson}–${lastLesson}节`;
          return (
            <li className={styles.timelineRow} key={index}>
              <div className={styles.phaseLabel}>
                <strong>阶段 {index + 1} · {phases[index].title}</strong>
                <span>{mobile ? range : `${lessonCount}节`} ({labelPercent}%)</span>
              </div>
              <div className={styles.track} aria-hidden={mobile || undefined}>
                <div className={styles.trackBar} data-phase={index + 1} style={{ insetInlineStart: `${startPercent}%`, width: `${widthPercent}%` }}>
                  {!mobile && <span>{range}</span>}
                  {!mobile && phases[index].milestone && <span className={styles.milestone}>{phases[index].milestone}</span>}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

function PublishPlanModal({
  dialogRef,
  titleId,
  plan,
  total,
  timeline,
  candidateSummary,
  publishing,
  includeSummary,
  setIncludeSummary,
  dialogError,
  onConfirm,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  titleId: string;
  plan: ReportPlan;
  total?: number;
  timeline?: CycleTimeline;
  candidateSummary?: string;
  publishing: boolean;
  includeSummary: boolean;
  setIncludeSummary: (checked: boolean) => void;
  dialogError: string;
  onConfirm: () => Promise<void>;
}) {
  return (
    <dialog
      ref={dialogRef}
      className={styles.publishDialog}
      aria-labelledby={titleId}
      onCancel={(event) => { if (publishing) event.preventDefault(); }}
    >
      <div className={styles.publishDialogHeader}>
        <h3 id={titleId}>确认发布第 {plan.stage} 阶段方案</h3>
        <button
          type="button"
          className={styles.publishDialogClose}
          aria-label="关闭发布确认"
          disabled={publishing}
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form className={styles.publishDialogForm} onSubmit={(event) => { event.preventDefault(); void onConfirm(); }}>
        <p className={styles.publishDialogCopy}>
          {timeline && total
            ? `当前规划：${total} 节课（约 ${timeline.estimatedWeeks} 周 · 按每周 ${timeline.weeklyLessons} 节）。发布后将同步保存课程总节数并将档案状态更新为「训练进行中」，学生可通过分享链接查看此版方案。`
            : "发布后，学生可通过分享链接查看本阶段训练、饮食和恢复建议。"}
        </p>
        {candidateSummary && (
          <div className={styles.publishSummaryBox}>
            <label className={styles.publishSummaryCheck}>
              <input
                type="checkbox"
                checked={includeSummary}
                disabled={publishing}
                onChange={(event) => setIncludeSummary(event.target.checked)}
              />
              同时发布本次评估摘要（仅摘要）
            </label>
            {includeSummary && <p className={styles.publishSummaryPreview}>{candidateSummary}</p>}
          </div>
        )}
        {dialogError && <p role="alert" className={styles.planError}>{dialogError}</p>}
        <div className={styles.publishDialogActions}>
          <button type="button" className={styles.publishDialogCancel} disabled={publishing} onClick={() => dialogRef.current?.close()}>
            取消
          </button>
          <button type="submit" className={styles.publishDialogSubmit} disabled={publishing}>
            {publishing ? "正在发布…" : "确认发布"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function MobileReportCycle({ plan, canPlan, candidateSummary, onSaveTotal, onPublishPlan }: PlanCycleControls) {
  const { content, timeline } = plan;
  const cycle = content.cycle;
  const initialSaved = plan.plannedSessions != null || plan.status === "published";
  const defaultTotal = plan.plannedSessions ?? timeline?.total ?? minimum;
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [input, setInput] = useState<string>();
  const [generated, setGenerated] = useState(initialSaved);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const publishDialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  if (!cycle || !timeline) return null;

  const displayed = previewTotal !== undefined && previewTotal !== defaultTotal
    ? trainingCycleTimeline(cycle, previewTotal)
    : timeline;
  const showDetails = !canPlan || generated;

  function choose(value: number) {
    setInput(String(value));
    setPreviewTotal(value);
    setNotice("");
    setError("");
  }

  async function saveTotalNow() {
    const total = clampSessions(input, defaultTotal);
    choose(total);
    if (!canPlan || !onSaveTotal) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await onSaveTotal(plan, total);
      setGenerated(true);
      setNotice(`已按 ${total} 节保存详细规划。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  function openPublish() {
    setIncludeSummary(false);
    setDialogError("");
    setError("");
    setNotice("");
    publishDialog.current?.showModal();
  }

  async function confirmPublish() {
    if (!onPublishPlan) return;
    setPublishing(true);
    setDialogError("");
    try {
      await onPublishPlan(plan, displayed.total, includeSummary);
      publishDialog.current?.close();
      setGenerated(true);
      setNotice("方案已发布，学生可查看此版本，档案状态已更新为训练进行中。");
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setPublishing(false);
    }
  }

  const busy = saving || publishing;

  return (
    <div className={styles.cycleMobile}>
      <header className={styles.mobileCycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={19} aria-hidden="true" />训练方向与周期规划</h2>
          <span className={styles.cycleBadge}>{displayed.total} 节 · {displayed.estimatedWeeks} 周</span>
        </div>
        <p className={styles.muted}>每周建议 {displayed.weeklyLessons} 节 · 共 4 个进阶周期</p>
        {content.rationale && <p>总体思路：{content.rationale}</p>}
        <ol aria-label="训练方向" className={styles.mobileDirectionList}>
          {content.trainingDirections.map(({ title, target, guidance }, index) => (
            <li key={index}>
              <strong>{index + 1}. {title}</strong>
              <span>{target || guidance}</span>
            </li>
          ))}
        </ol>
      </header>

      {canPlan && (onSaveTotal || onPublishPlan) && (
        <form className={styles.mobilePlanner} noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void saveTotalNow(); }}>
          <div className={styles.mobilePlannerPresets} role="group" aria-label="建议课次数">
            {presets.map((preset) => (
              <button key={preset} type="button" disabled={busy} aria-pressed={preset === displayed.total} onClick={() => choose(preset)}>
                {preset}节
              </button>
            ))}
          </div>
          <div className={styles.mobilePlannerRow}>
            <input
              aria-label="设定训练节数"
              className={styles.mobilePlannerInput}
              type="number"
              inputMode="numeric"
              min={minimum}
              max={maximum}
              disabled={busy}
              value={input ?? String(defaultTotal)}
              onChange={(event) => {
                const value = event.target.value;
                setInput(value);
                const count = Number(value);
                if (Number.isInteger(count) && count >= minimum && count <= maximum) setPreviewTotal(count);
              }}
            />
            {onSaveTotal && (
              <button type="submit" className={styles.mobileSaveButton} disabled={busy}>
                <Sparkles size={14} aria-hidden="true" />{saving ? "保存中…" : "生成规划方案"}
              </button>
            )}
            {onSaveTotal && (
              <button type="button" className={styles.replanSecondaryBtn} disabled={!showDetails || busy} onClick={() => { setGenerated(false); setNotice(""); setError(""); }}>
                <RotateCcw size={14} aria-hidden="true" />重新规划方案
              </button>
            )}
            {showDetails && onPublishPlan && (plan.status === "draft" ? (
              <button type="button" className={styles.publishPlanButton} disabled={busy} onClick={openPublish}>
                <Send size={14} aria-hidden="true" />确认发布方案
              </button>
            ) : (
              <span className={styles.publishedBadge}>
                <CheckCircle2 size={14} aria-hidden="true" />已发布{plan.publishedAt ? ` · ${formatShortDate(plan.publishedAt)}` : ""}
              </span>
            ))}
          </div>
          {notice && <p role="status" className={styles.planNotice}>{notice}</p>}
          {error && <p role="alert" className={styles.planError}>{error}</p>}
        </form>
      )}

      {!showDetails ? (
        <div className={styles.pendingCyclePrompt}>
          <h3>请确认课程节数并生成详细方案</h3>
          <p>请先在上方确认总训练节数，点击按钮生成对应的四阶段周期安排与甘特图。</p>
          <button type="button" className={styles.replanButton} disabled={busy} onClick={() => void saveTotalNow()}>
            <Sparkles size={15} aria-hidden="true" />{saving ? "生成中…" : "立即生成详细训练方案"}
          </button>
        </div>
      ) : (
        <>
          <TimelineChart phases={cycle.phases} timeline={displayed} mobile />
          <ol className={styles.mobilePhaseCards} aria-label="进阶周期">
            {cycle.phases.map(({ title, guidance, target }, index) => (
              <li key={index}>
                <div className={styles.phaseCount}><span>阶段 {index + 1}</span><span>{displayed.segments[index].lessonCount}节</span></div>
                <h4>{title}</h4>
                <p>{guidance}</p>
                <p className={styles.phaseTarget}>目标：{target}</p>
              </li>
            ))}
          </ol>
        </>
      )}

      {canPlan && onPublishPlan && (
        <PublishPlanModal
          dialogRef={publishDialog}
          titleId={titleId}
          plan={plan}
          total={displayed.total}
          timeline={displayed}
          candidateSummary={candidateSummary}
          publishing={publishing}
          includeSummary={includeSummary}
          setIncludeSummary={setIncludeSummary}
          dialogError={dialogError}
          onConfirm={confirmPublish}
        />
      )}
    </div>
  );
}

export function ReportCycle({ plan, canPlan, candidateSummary, onSaveTotal, onPublishPlan }: PlanCycleControls) {
  const { content, timeline } = plan;
  const cycle = content.cycle;
  const initialSaved = plan.plannedSessions != null || plan.status === "published";
  const defaultTotal = plan.plannedSessions ?? timeline?.total ?? minimum;
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [input, setInput] = useState<string>();
  const [generated, setGenerated] = useState(initialSaved);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const publishDialog = useRef<HTMLDialogElement>(null);
  const inputId = useId();
  const titleId = useId();

  const directions = content.trainingDirections;
  const displayed = cycle && previewTotal !== undefined && previewTotal !== defaultTotal
    ? trainingCycleTimeline(cycle, previewTotal)
    : timeline;
  const showDetails = !canPlan || generated;
  const recommendation = cycle && (cycle.recommendedMin === cycle.recommendedMax
    ? `${cycle.recommendedMax} 节`
    : `${cycle.recommendedMin}–${cycle.recommendedMax} 节`);

  function choose(value: number) {
    setInput(String(value));
    setPreviewTotal(value);
    setNotice("");
    setError("");
  }

  async function saveTotalNow() {
    const total = clampSessions(input, defaultTotal);
    choose(total);
    if (!canPlan || !onSaveTotal) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await onSaveTotal(plan, total);
      setGenerated(true);
      setNotice(`已按 ${total} 节保存详细规划。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  function openPublish() {
    setIncludeSummary(false);
    setDialogError("");
    setError("");
    setNotice("");
    publishDialog.current?.showModal();
  }

  async function confirmPublish() {
    if (!onPublishPlan) return;
    setPublishing(true);
    setDialogError("");
    try {
      await onPublishPlan(plan, displayed?.total, includeSummary);
      publishDialog.current?.close();
      setGenerated(true);
      setNotice("方案已发布，学生可查看此版本，档案状态已更新为训练进行中。");
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setPublishing(false);
    }
  }

  const busy = saving || publishing;

  return (
    <div className={styles.cycleDesktop}>
      <header className={styles.cycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={22} aria-hidden="true" />训练方向与周期规划</h2>
          {cycle && <span className={styles.cycleBadge}>评估建议周期：{recommendation} · 每周 {cycle.weeklyLessons} 节</span>}
        </div>
        <div className={styles.strategy}>
          <div>
            <strong>总体方案思路</strong>
            {content.rationale && <p>{content.rationale}</p>}
          </div>
          <ol aria-label="训练方向" className={styles.strategyCards}>
            {directions.map(({ title, target, guidance }, index) => (
              <li key={index}>
                <h3>{index + 1}. {title}</h3>
                <p>{target || guidance}</p>
              </li>
            ))}
          </ol>
        </div>
      </header>

      {cycle && displayed ? (
        <>
          <div className={styles.cycleControls}>
            <div>
              <h3>详细训练方案生成</h3>
              <p role={canPlan ? "status" : undefined}>
                {showDetails
                  ? `当前详细方案：${displayed.total} 节课（约 ${displayed.estimatedWeeks} 周 · 按每周 ${displayed.weeklyLessons} 节）· 4 个进阶周期`
                  : `评估参考周期：${recommendation}（约 ${displayed.estimatedWeeks} 周 · 每周 ${displayed.weeklyLessons} 节）`}
              </p>
              {notice && <p role="status" className={styles.planNotice}><Check size={13} className="inline mr-1" aria-hidden="true" />{notice}</p>}
              {error && <p role="alert" className={styles.planError}>{error}</p>}
            </div>
            {canPlan && (
              <form className={styles.plannerForm} noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void saveTotalNow(); }}>
                <label htmlFor={inputId}>选择或输入课程节数：</label>
                <input
                  id={inputId}
                  aria-label="设定训练节数"
                  type="number"
                  inputMode="numeric"
                  min={minimum}
                  max={maximum}
                  disabled={busy}
                  value={input ?? String(defaultTotal)}
                  onChange={(event) => {
                    const value = event.target.value;
                    setInput(value);
                    const count = Number(value);
                    if (Number.isInteger(count) && count >= minimum && count <= maximum) setPreviewTotal(count);
                  }}
                />
                <div role="group" aria-label="建议课次数" className={styles.plannerPresets}>
                  {presets.map((preset) => (
                    <button key={preset} type="button" disabled={busy} aria-pressed={preset === displayed.total} onClick={() => choose(preset)}>
                      {preset}节
                    </button>
                  ))}
                </div>
                <button type="submit" className={styles.replanButton} disabled={busy}>
                  <Sparkles size={16} aria-hidden="true" />{saving ? "保存中…" : "生成规划方案"}
                </button>
                <button type="button" className={styles.replanSecondaryBtn} disabled={!showDetails || busy} onClick={() => { setGenerated(false); setNotice(""); setError(""); }}>
                  <RotateCcw size={15} aria-hidden="true" />重新规划方案
                </button>
                {showDetails && onPublishPlan && (plan.status === "draft" ? (
                  <button type="button" className={styles.publishPlanButton} disabled={busy} onClick={openPublish}>
                    <Send size={15} aria-hidden="true" />确认发布方案
                  </button>
                ) : (
                  <span className={styles.publishedBadge}>
                    <CheckCircle2 size={15} aria-hidden="true" />已发布{plan.publishedAt ? ` · ${formatShortDate(plan.publishedAt)}` : ""}
                  </span>
                ))}
              </form>
            )}
          </div>

          {!showDetails ? (
            <div className={styles.pendingCyclePrompt}>
              <h3>请确认课程节数并生成详细方案</h3>
              <p>请结合会员课次安排选择或输入总节数（12–120 节），生成对应的四阶段周期甘特图与详细阶段目标。</p>
              <button type="button" className={styles.replanButton} disabled={busy} onClick={() => void saveTotalNow()}>
                <Sparkles size={15} aria-hidden="true" />{saving ? "保存中…" : "立即生成详细训练方案"}
              </button>
            </div>
          ) : (
            <>
              <TimelineChart phases={cycle.phases} timeline={displayed} />

              <ol className={styles.phaseCards} aria-label="进阶周期">
                {cycle.phases.map(({ title, guidance, target }, index) => (
                  <li key={index}>
                    <div className={styles.phaseCount}><span>阶段 {index + 1}</span><span>{displayed.segments[index].lessonCount}节</span></div>
                    <h4>{title}</h4>
                    <p>{guidance}</p>
                    <p className={styles.phaseTarget}>目标：{target}</p>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      ) : (
        <>
          <ul className={styles.directions}>
            {directions.map(({ title, guidance }, index) => <li key={index} className={styles.direction}><h3>{title}</h3><p>{guidance}</p></li>)}
          </ul>
          {canPlan && onPublishPlan && (
            <div className={styles.cycleControls}>
              <div>
                {notice && <p role="status" className={styles.planNotice}>{notice}</p>}
                {error && <p role="alert" className={styles.planError}>{error}</p>}
              </div>
              {plan.status === "draft" ? (
                <button type="button" className={styles.publishPlanButton} disabled={busy} onClick={openPublish}>
                  <Send size={15} aria-hidden="true" />确认发布方案
                </button>
              ) : (
                <span className={styles.publishedBadge}>
                  <CheckCircle2 size={15} aria-hidden="true" />已发布{plan.publishedAt ? ` · ${formatShortDate(plan.publishedAt)}` : ""}
                </span>
              )}
            </div>
          )}
        </>
      )}

      {canPlan && onPublishPlan && (
        <PublishPlanModal
          dialogRef={publishDialog}
          titleId={titleId}
          plan={plan}
          total={displayed?.total}
          timeline={displayed}
          candidateSummary={candidateSummary}
          publishing={publishing}
          includeSummary={includeSummary}
          setIncludeSummary={setIncludeSummary}
          dialogError={dialogError}
          onConfirm={confirmPublish}
        />
      )}
    </div>
  );
}
