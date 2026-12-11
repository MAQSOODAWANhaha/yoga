"use client";

import { Check, CheckCircle2, FilePenLine, GitBranchPlus, RotateCcw, Send, Sparkles, Target } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage } from "@/lib/request";
import { AppDialog } from "@/components/ui/dialog";
import { AppInput } from "@/components/ui/input";
import type { ReportPlan } from "@/lib/report-contracts";
import { cycleLessonBounds, type CycleTimeline, type TrainingCycle } from "@/lib/training-cycle";
import styles from "./report-cycle.module.css";

const { min: minimum, max: maximum } = cycleLessonBounds;
const invalidSessionTotal = `请输入 ${minimum}–${maximum} 之间的整数课次。`;
const presets = [24, 36, 48, 60];
const tickPositions = ["0%", "25%", "50%", "75%", "100%"] as const;

export type PlanCycleControls = {
  plan: ReportPlan;
  canPlan: boolean;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan) => Promise<void>;
  onEditPlan?: (plan: ReportPlan) => void;
  onRevisePlan?: (plan: ReportPlan) => Promise<string | void>;
};

export type CyclePlannerState = ReturnType<typeof useCyclePlanner>;

function readSessionTotal(raw: string) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function formatShortDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

export function useCyclePlanner({ plan, canPlan, onSaveTotal, onPublishPlan, onRevisePlan }: PlanCycleControls) {
  const { content, timeline } = plan;
  const cycle = content.cycle;
  const recommendation = content.cycle_recommendation ?? cycle;
  const hasCycle = Boolean(cycle && timeline);
  const defaultTotal = plan.total_sessions ?? timeline?.total_sessions ?? recommendation?.recommended_max ?? 24;
  const [syncedDefault, setSyncedDefault] = useState(defaultTotal);
  const [input, setInput] = useState<string>(String(defaultTotal));
  if (syncedDefault !== defaultTotal) {
    setSyncedDefault(defaultTotal);
    setInput(String(defaultTotal));
  }
  const [replanning, setReplanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revising, setRevising] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");

  const showDetails = hasCycle && (!canPlan || !replanning);
  const selectedTotal = readSessionTotal(input);
  const hasPendingChange = Boolean(hasCycle && timeline && selectedTotal !== timeline.total_sessions);
  const busy = saving || publishing || revising;

  function choose(value: number) {
    handleInputChange(String(value));
  }

  function handleInputChange(value: string) {
    setInput(value);
    setNotice("");
    setError("");
  }

  function enterReplanMode() {
    setReplanning(true);
    setNotice("");
    setError("");
  }

  async function saveTotalNow() {
    if (!canPlan || !onSaveTotal) return;
    const total = selectedTotal;
    if (total === null) {
      setError(invalidSessionTotal);
      return;
    }
    choose(total);
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await onSaveTotal(plan, total);
      setReplanning(false);
      setNotice(`已按 ${total} 节生成并保存详细方案。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  function openPublish() {
    setDialogError("");
    setError("");
    setNotice("");
    setPublishOpen(true);
  }

  async function confirmPublish() {
    if (!onPublishPlan || hasPendingChange) return;
    setPublishing(true);
    setDialogError("");
    try {
      await onPublishPlan(plan);
      setPublishOpen(false);
      setReplanning(false);
      setNotice("方案与对应完整评估报告已发布，会员可通过分享链接查看。");
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setPublishing(false);
    }
  }

  async function triggerRevise() {
    if (!onRevisePlan || busy) return;
    setRevising(true);
    setError("");
    setNotice("");
    try {
      await onRevisePlan(plan);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRevising(false);
    }
  }

  return {
    cycle,
    recommendation,
    hasCycle,
    selectedTotal,
    hasPendingChange,
    displayed: timeline,
    showDetails,
    busy,
    saving,
    revising,
    publishing,
    publishOpen,
    setPublishOpen,
    input,
    notice,
    error,
    dialogError,
    choose,
    handleInputChange,
    enterReplanMode,
    saveTotalNow,
    openPublish,
    confirmPublish,
    triggerRevise,
  };
}

export function CycleFeedback({ planner }: { planner: CyclePlannerState }) {
  return (
    <>
      {planner.saving && (
        <div role="status" className={`${styles.planNotice} ui-feedback grid gap-2`}>
          <span>正在调用 AI 为 {planner.selectedTotal} 节定制四阶段训练方案，请稍候…</span>
          <span aria-hidden="true" className="grid gap-1.5">
            <span className="ui-skeleton block h-2 w-3/4" />
            <span className="ui-skeleton block h-2 w-1/2" />
          </span>
        </div>
      )}
      {planner.notice && (
        <p key={planner.notice} role="status" className={`${styles.planNotice} ui-feedback`}>
          <Check size={13} className="ui-check inline mr-1" aria-hidden="true" />
          {planner.notice}
        </p>
      )}
      {planner.error && <p role="alert" className={styles.planError}>{planner.error}</p>}
    </>
  );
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
        {timeline.segments.map(({ first_lesson: firstLesson, last_lesson: lastLesson, lesson_count: lessonCount, start_percent: startPercent, width_percent: widthPercent, label_percent: labelPercent }, index) => {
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
  open,
  onOpenChange,
  plan,
  total,
  timeline,
  publishing,
  dialogError,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: ReportPlan;
  total?: number;
  timeline?: CycleTimeline;
  publishing: boolean;
  dialogError: string;
  onConfirm: () => Promise<void>;
}) {
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`确认发布第 ${plan.stage} 阶段方案`}
      closeLabel="关闭发布确认"
      preventClose={publishing}
      maxWidthClass="max-w-[28rem]"
    >
      <form className={styles.publishDialogForm} onSubmit={(event) => { event.preventDefault(); void onConfirm(); }}>
        <p className={styles.publishDialogCopy}>
          {timeline && total
            ? `当前规划：${total} 节课（约 ${timeline.estimated_weeks} 周 · 按每周 ${timeline.weekly_lessons} 节）。发布后将同步保存课程总节数、将档案状态更新为「训练进行中」，并自动向会员开放本次完整体态评估报告与三视角照片（不含待老师复核提醒）。`
            : "发布后，会员可通过分享链接查看本阶段训练方案、饮食与恢复建议及本次完整体态评估报告（不含待老师复核提醒）。"}
        </p>
        {dialogError && <p role="alert" className={styles.planError}>{dialogError}</p>}
        <div className={styles.publishDialogActions}>
          <button type="button" className={styles.publishDialogCancel} disabled={publishing} onClick={() => onOpenChange(false)}>
            取消
          </button>
          <button type="submit" className={styles.publishDialogSubmit} disabled={publishing}>
            {publishing ? "正在发布…" : "确认发布"}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}

function PhaseCards({ phases, timeline, className }: { phases: TrainingCycle["phases"]; timeline: CycleTimeline; className: string }) {
  return (
    <ol className={className} aria-label="进阶周期">
      {phases.map(({ title, guidance, target }, index) => (
        <li key={index}>
          <div className={styles.phaseCount}><span>阶段 {index + 1}</span><span>{timeline.segments[index].lesson_count}节</span></div>
          <h4>{title}</h4>
          <p>{guidance}</p>
          <p className={styles.phaseTarget}>目标：{target}</p>
        </li>
      ))}
    </ol>
  );
}

function PublishStatusAction({ plan, busy, revising, iconSize, onOpenPublish, onEditPlan, onRevisePlan, pendingChanges }: {
  plan: ReportPlan;
  busy: boolean;
  revising: boolean;
  iconSize: number;
  onOpenPublish: () => void;
  onEditPlan?: (plan: ReportPlan) => void;
  onRevisePlan?: () => void;
  pendingChanges?: boolean;
}) {
  return plan.status === "draft" ? (
    <>
      {onEditPlan && (
        <button type="button" className={styles.replanSecondaryBtn} disabled={busy} onClick={() => onEditPlan(plan)}>
          <FilePenLine size={iconSize} aria-hidden="true" />编辑草案
        </button>
      )}
      <button type="button" className={styles.publishPlanButton} disabled={busy || pendingChanges} onClick={onOpenPublish}>
        <Send size={iconSize} aria-hidden="true" />确认发布方案
      </button>
    </>
  ) : (
    <>
      {onRevisePlan && (
        <button type="button" className={styles.replanSecondaryBtn} disabled={busy} onClick={onRevisePlan}>
          <GitBranchPlus size={iconSize} aria-hidden="true" />{revising ? "创建中…" : "修订方案"}
        </button>
      )}
      <span className={styles.publishedBadge}>
        <CheckCircle2 size={iconSize} aria-hidden="true" />已发布{plan.published_at ? ` · ${formatShortDate(plan.published_at)}` : ""}
      </span>
    </>
  );
}

export function MobileReportCycle(props: PlanCycleControls & { planner: CyclePlannerState }) {
  const { plan, canPlan, onSaveTotal, onPublishPlan, onEditPlan, onRevisePlan, planner } = props;
  const draft = plan.status === "draft";
  const rec = planner.recommendation;
  if (!planner.hasCycle && !rec && !canPlan) return null;

  return (
    <div className={styles.cycleMobile}>
      <header className={styles.mobileCycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={19} aria-hidden="true" />训练方向与周期规划</h2>
          {planner.displayed ? (
            <span className={styles.cycleBadge}>{planner.displayed.total_sessions} 节 · {planner.displayed.estimated_weeks} 周</span>
          ) : rec ? (
            <span className={styles.cycleBadge}>建议 {rec.recommended_min}–{rec.recommended_max} 节</span>
          ) : null}
        </div>
        {planner.displayed ? (
          <p className={styles.muted}>每周建议 {planner.displayed.weekly_lessons} 节 · 共 4 个进阶周期</p>
        ) : rec ? (
          <p className={styles.muted}>
            每周建议 {rec.weekly_lessons} 节{canPlan && draft ? " · 确认节数后 AI 生成 4 个进阶周期" : ""}
          </p>
        ) : null}
        {plan.content.rationale && <p>总体思路{plan.content.focus?.trim() ? `（${plan.content.focus.trim()}）` : ""}：{plan.content.rationale}</p>}
        <ol aria-label="训练方向" className={styles.mobileDirectionList}>
          {plan.content.training_directions.map(({ title, target, guidance }, index) => (
            <li key={index}>
              <strong>{index + 1}. {title}</strong>
              <span>{target || guidance}</span>
            </li>
          ))}
        </ol>
      </header>

      {canPlan && draft && (onSaveTotal || onPublishPlan) && (
        <form className={styles.mobilePlanner} noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void planner.saveTotalNow(); }}>
          <div className={styles.mobilePlannerPresets} role="group" aria-label="建议课次数">
            {presets.map((preset) => (
              <button key={preset} type="button" disabled={planner.busy} aria-pressed={preset === planner.selectedTotal} onClick={() => planner.choose(preset)}>
                {preset}节
              </button>
            ))}
          </div>
          <div className={styles.mobilePlannerRow}>
            <AppInput
              aria-label="设定训练节数"
              className="min-h-9 w-20 px-2.5 text-center font-semibold tabular-nums"
              type="number"
              inputMode="numeric"
              min={minimum}
              max={maximum}
              disabled={planner.busy}
              value={planner.input}
              onChange={(event) => planner.handleInputChange(event.target.value)}
            />
            {onSaveTotal && (
              <button type="submit" className={styles.mobileSaveButton} disabled={planner.busy}>
                <Sparkles size={14} aria-hidden="true" />{planner.saving ? "AI 生成中…" : "生成规划方案"}
              </button>
            )}
            {onSaveTotal && (
              <button type="button" className={styles.replanSecondaryBtn} disabled={!planner.showDetails || planner.busy} onClick={planner.enterReplanMode}>
                <RotateCcw size={14} aria-hidden="true" />重新规划方案
              </button>
            )}
            {!planner.showDetails && onEditPlan && (
              <button type="button" className={styles.mobileSaveButton} disabled={planner.busy} onClick={() => onEditPlan(plan)}>
                编辑草案
              </button>
            )}
            {planner.showDetails && onPublishPlan && (
              <PublishStatusAction
                plan={plan}
                busy={planner.busy}
                pendingChanges={planner.hasPendingChange}
                revising={planner.revising}
                iconSize={14}
                onOpenPublish={planner.openPublish}
                onEditPlan={onEditPlan}
                onRevisePlan={onRevisePlan ? () => void planner.triggerRevise() : undefined}
              />
            )}
          </div>
          {planner.showDetails && planner.hasPendingChange && (
            <p className={styles.muted} role="status">
              {planner.selectedTotal === null
                ? invalidSessionTotal
                : `已选中 ${planner.selectedTotal} 节，点击「生成规划方案」调用 AI 重新生成。`}
            </p>
          )}
        </form>
      )}

      {canPlan && !draft && (
        <div className={styles.mobilePlannerRow}>
          <PublishStatusAction
            plan={plan}
            busy={planner.busy}
            revising={planner.revising}
            iconSize={14}
            onOpenPublish={planner.openPublish}
            onEditPlan={onEditPlan}
            onRevisePlan={onRevisePlan ? () => void planner.triggerRevise() : undefined}
          />
        </div>
      )}

      {!planner.showDetails || !planner.cycle || !planner.displayed ? (
        canPlan && draft && (
          <div className={styles.pendingCyclePrompt}>
            <h3>请确认课程节数并生成详细方案</h3>
            <p>{planner.selectedTotal === null ? invalidSessionTotal : `已选择 ${planner.selectedTotal} 节，点击下方按钮调用 AI 定制四阶段周期、甘特图与复测节点。`}</p>
            <button type="button" className={styles.mobileSaveButton} disabled={planner.busy} onClick={() => void planner.saveTotalNow()}>
              <Sparkles size={15} aria-hidden="true" />{planner.saving ? "AI 生成中…" : "立即生成详细训练方案"}
            </button>
          </div>
        )
      ) : (
        <>
          <TimelineChart phases={planner.cycle.phases} timeline={planner.displayed} mobile />
          <PhaseCards phases={planner.cycle.phases} timeline={planner.displayed} className={styles.mobilePhaseCards} />
        </>
      )}
    </div>
  );
}

export function ReportCycle(props: PlanCycleControls & { planner: CyclePlannerState }) {
  const { plan, canPlan, onPublishPlan, onEditPlan, onRevisePlan, planner } = props;
  const inputId = useId();
  const draft = plan.status === "draft";
  const directions = plan.content.training_directions;
  const rec = planner.recommendation;
  const recommendation = rec && (rec.recommended_min === rec.recommended_max
    ? `${rec.recommended_max} 节`
    : `${rec.recommended_min}–${rec.recommended_max} 节`);

  return (
    <div className={styles.cycleDesktop}>
      <div className={styles.strategy}>
        <div>
          <strong>训练方向建议{plan.content.focus?.trim() ? `（${plan.content.focus.trim()}）` : ""}</strong>
          {plan.content.rationale && <p>{plan.content.rationale}</p>}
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

      {(planner.hasCycle || rec || canPlan) ? (
        <>
          {(canPlan || planner.showDetails) && (
            <div className={styles.cycleControls}>
              <div>
                <div className={styles.controlsHead}>
                  <h3>详细训练方案生成</h3>
                  {planner.showDetails && planner.displayed && (
                    <span className={styles.cycleBadge}>
                      已按 {planner.displayed.total_sessions} 节生成详细方案
                    </span>
                  )}
                </div>
                <p role={canPlan ? "status" : undefined}>
                  {planner.showDetails && planner.displayed
                    ? `当前详细方案：${planner.displayed.total_sessions} 节课（约 ${planner.displayed.estimated_weeks} 周 · 按每周 ${planner.displayed.weekly_lessons} 节）· 4 个进阶周期`
                    : rec && recommendation
                      ? `评估参考周期：${recommendation}（每周 ${rec.weekly_lessons} 节）`
                      : draft
                        ? "请选择课程总节数，由 AI 定制四阶段详细课程与复测节点"
                        : "当前已发布方案未包含周期规划，如需补充请点击「修订方案」生成。"}
                </p>
                {canPlan && planner.showDetails && planner.hasPendingChange && (
                  <p>
                    {planner.selectedTotal === null
                      ? invalidSessionTotal
                      : `已选中 ${planner.selectedTotal} 节，点击「生成规划方案」调用 AI 重新生成。`}
                  </p>
                )}
              </div>
              {canPlan && draft && (
                <form className={styles.plannerForm} noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void planner.saveTotalNow(); }}>
                  <label htmlFor={inputId}>输入节数：</label>
                  <AppInput
                    id={inputId}
                    aria-label="设定训练节数"
                    className="min-h-9 w-20 px-2.5 text-center text-sm font-semibold tabular-nums"
                    type="number"
                    inputMode="numeric"
                    min={minimum}
                    max={maximum}
                    disabled={planner.busy}
                    value={planner.input}
                    onChange={(event) => planner.handleInputChange(event.target.value)}
                  />
                  <div role="group" aria-label="建议课次数" className={styles.plannerPresets}>
                    {presets.map((preset) => (
                      <button key={preset} type="button" disabled={planner.busy} aria-pressed={preset === planner.selectedTotal} onClick={() => planner.choose(preset)}>
                        {preset}节
                      </button>
                    ))}
                  </div>
                  <button type="submit" className={styles.replanButton} disabled={planner.busy}>
                    <Sparkles size={16} aria-hidden="true" />{planner.saving ? "AI 生成中…" : "生成规划方案"}
                  </button>
                  <button type="button" className={styles.replanSecondaryBtn} disabled={!planner.showDetails || planner.busy} onClick={planner.enterReplanMode}>
                    <RotateCcw size={15} aria-hidden="true" />重新规划方案
                  </button>
                  {!planner.showDetails && onEditPlan && (
                    <button type="button" className={styles.replanSecondaryBtn} disabled={planner.busy} onClick={() => onEditPlan(plan)}>
                      <FilePenLine size={15} aria-hidden="true" />编辑草案
                    </button>
                  )}
                  {planner.showDetails && onPublishPlan && (
                    <PublishStatusAction
                      plan={plan}
                      busy={planner.busy}
                      pendingChanges={planner.hasPendingChange}
                      revising={planner.revising}
                      iconSize={15}
                      onOpenPublish={planner.openPublish}
                      onEditPlan={onEditPlan}
                      onRevisePlan={onRevisePlan ? () => void planner.triggerRevise() : undefined}
                    />
                  )}
                </form>
              )}
              {canPlan && !draft && (
                <div className="flex flex-wrap items-center gap-2">
                  <PublishStatusAction
                    plan={plan}
                    busy={planner.busy}
                    revising={planner.revising}
                    iconSize={15}
                    onOpenPublish={planner.openPublish}
                    onEditPlan={onEditPlan}
                    onRevisePlan={onRevisePlan ? () => void planner.triggerRevise() : undefined}
                  />
                </div>
              )}
            </div>
          )}

          {(!planner.showDetails || !planner.cycle || !planner.displayed) ? (
            canPlan && draft && (
              <div className={styles.pendingCyclePrompt}>
                <h3>请确认课程节数并生成详细方案</h3>
                <p>{planner.selectedTotal === null ? invalidSessionTotal : `已选择 ${planner.selectedTotal} 节，点击下方按钮将请求后端调用 AI 定制四阶段周期、甘特图与复测节点。`}</p>
                <button type="button" className={styles.replanButton} disabled={planner.busy} onClick={() => void planner.saveTotalNow()}>
                  <Sparkles size={15} aria-hidden="true" />{planner.saving ? "AI 生成中…" : "立即生成详细训练方案"}
                </button>
              </div>
            )
          ) : (
            <>
              <TimelineChart phases={planner.cycle.phases} timeline={planner.displayed} />
              <PhaseCards phases={planner.cycle.phases} timeline={planner.displayed} className={styles.phaseCards} />
            </>
          )}
        </>
      ) : (
        <ul className={styles.directions}>
          {directions.map(({ title, guidance }, index) => <li key={index} className={styles.direction}><h3>{title}</h3><p>{guidance}</p></li>)}
        </ul>
      )}
    </div>
  );
}

export function CyclePublishDialog({
  plan,
  canPlan,
  onPublishPlan,
  planner,
}: Pick<PlanCycleControls, "plan" | "canPlan" | "onPublishPlan"> & { planner: CyclePlannerState }) {
  if (!canPlan || !onPublishPlan) return null;
  return (
    <PublishPlanModal
      open={planner.publishOpen}
      onOpenChange={planner.setPublishOpen}
      plan={plan}
      total={planner.displayed?.total_sessions}
      timeline={planner.displayed}
      publishing={planner.publishing}
      dialogError={planner.dialogError}
      onConfirm={planner.confirmPublish}
    />
  );
}
