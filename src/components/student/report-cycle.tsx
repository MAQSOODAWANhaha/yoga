"use client";

import { Check, CheckCircle2, ChevronDown, FilePenLine, Send, Sparkles, Target } from "lucide-react";
import { useId, useState } from "react";
import { errorMessage } from "@/lib/request";
import { AppDialog } from "@/components/ui/dialog";
import { AppInput } from "@/components/ui/input";
import type { ReportPlan } from "@/lib/report-contracts";
import { cycleLessonBounds, type CycleTimeline, type TrainingCycle } from "@/lib/training-cycle";
import styles from "./report-cycle.module.css";

const { min: minimum, max: maximum } = cycleLessonBounds;
const invalidSessionTotal = `请输入 ${minimum}–${maximum} 之间的整数课次。`;
const presets = [24, 36, 48, 60];

type PlanCycleControls = {
  plan: ReportPlan;
  canPlan: boolean;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan) => Promise<void>;
  onEditPlan?: (plan: ReportPlan) => void;
};

function readSessionTotal(raw: string) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function formatShortDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

function PublishPlanModal({
  open,
  onOpenChange,
  plan,
  timeline,
  publishing,
  dialogError,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: ReportPlan;
  timeline: CycleTimeline;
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
          当前规划为 {timeline.total_sessions} 节课（约 {timeline.estimated_weeks} 周 · 按每周 {timeline.weekly_lessons} 节）。
          发布后，会员可通过分享链接查看本次完整评估报告、三视角照片和训练方案。新方案会替换先前发布的方案，评估记录和留言保留。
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

function PracticeNotes({ phase }: { phase: TrainingCycle["phases"][number] }) {
  const sample = phase.sample_class;
  const weekly = phase.weekly_action.replace(/^每周\s*[：:]\s*/u, "");
  const daily = phase.daily_action.replace(/^每日\s*[：:]\s*/u, "");
  return (
    <dl className={styles.practiceNotes}>
      <div><dt>简化方法</dt><dd>{sample.simplification}</dd></div>
      <div><dt>进阶条件</dt><dd>{sample.progression}</dd></div>
      {weekly && <div><dt>每周安排</dt><dd>{weekly}</dd></div>}
      {daily && <div><dt>居家练习</dt><dd>{daily}</dd></div>}
    </dl>
  );
}

function CycleDetails({ phases, timeline }: { phases: TrainingCycle["phases"]; timeline: CycleTimeline }) {
  const contentId = useId();
  const [phaseIndex, selectPhase] = useState(0);
  const phase = phases[phaseIndex];
  const sample = phase.sample_class;
  const milestone = phase.milestone.trim();
  return (
    <section className={styles.sampleClass} aria-label="阶段代表课">
      <div className={styles.phaseChoices} role="group" aria-label="选择训练阶段">
        {phases.map(({ title }, index) => {
          const { first_lesson: first, last_lesson: last } = timeline.segments[index];
          const range = first === last ? `第 ${first} 节` : `第 ${first}–${last} 节`;
          return (
            <button
              type="button"
              key={index}
              aria-pressed={phaseIndex === index}
              aria-controls={contentId}
              onClick={() => selectPhase(index)}
            >
              <span>{range}</span>
              <strong>{title}</strong>
            </button>
          );
        })}
      </div>
      <div id={contentId} className={styles.classPanel}>
        <div className={styles.cardHead}>
          <h4 aria-live="polite" aria-atomic="true">第 {phaseIndex + 1} 阶段代表课 · {phase.title}</h4>
          <span className={styles.cycleBadge}>{sample.duration_minutes} 分钟</span>
        </div>
        <p className={styles.classTarget}>{phase.target}</p>
        <p className={styles.classGuidance}>{phase.guidance}</p>
        {milestone && !sample.progression.includes(milestone) && !phase.target.includes(milestone) && (
          <p className={styles.classMilestone}><CheckCircle2 size={15} aria-hidden="true" />阶段里程碑<span>{milestone}</span></p>
        )}
        <div className={styles.classBar} aria-hidden="true">
          {sample.blocks.map(({ minutes }, index) => <span key={index} style={{ flex: minutes }} />)}
        </div>
        <ol className={styles.classBlocks} aria-label="课堂环节">
          {sample.blocks.map(({ title, minutes, instruction }, index) => (
            <li key={index}>
              <span>{minutes} 分钟</span>
              <strong>{title}</strong>
              <p>{instruction}</p>
            </li>
          ))}
        </ol>
        <PracticeNotes phase={phase} />
      </div>
      <p className={styles.muted}>每阶段展示一堂代表课，老师会根据你当天的状态调整练习。出现疼痛、麻木或明显头晕时，请停止练习并告诉老师。</p>
    </section>
  );
}

function CyclePlanner({ plan, onSaveTotal, onPublishPlan, onEditPlan }: PlanCycleControls) {
  const inputId = useId();
  const { content, timeline, needs_regeneration: needsRegeneration } = plan;
  const draft = plan.status === "draft";
  const recommendation = content.cycle_recommendation;
  const defaultTotal = plan.total_sessions ?? timeline?.total_sessions ?? recommendation?.recommended_max ?? "";
  const generation = `${plan.id}:${plan.revision}`;
  const [selection, setSelection] = useState<{ generation: string; value: string }>();
  const input = selection?.generation === generation ? selection.value : String(defaultTotal);
  const selectedTotal = readSessionTotal(input);
  const hasPendingChange = timeline && selectedTotal !== timeline.total_sessions;
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const busy = saving || publishing;
  const regenerate = !draft || Boolean(timeline) || needsRegeneration;

  function choose(value: string) {
    setSelection({ generation, value });
    setNotice("");
    setError("");
  }

  async function saveTotal() {
    if (!onSaveTotal || busy) return;
    if (selectedTotal === null) {
      setError(invalidSessionTotal);
      return;
    }
    choose(String(selectedTotal));
    setSaving(true);
    try {
      await onSaveTotal(plan, selectedTotal);
      setNotice(`已按 ${selectedTotal} 节生成并保存详细方案。`);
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
    if (!onPublishPlan || !draft || !timeline || hasPendingChange || busy) return;
    setPublishing(true);
    setDialogError("");
    try {
      await onPublishPlan(plan);
      setPublishOpen(false);
      setNotice("方案与对应完整评估报告已发布，会员可通过分享链接查看。");
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <>
      <div className={styles.cycleControls}>
        <div>
          <div className={styles.controlsHead}>
            <h3>详细训练方案生成</h3>
            {timeline && <span className={styles.cycleBadge}>已按 {timeline.total_sessions} 节生成详细方案</span>}
            {!draft && (
              <span className={styles.publishedBadge}>
                <CheckCircle2 size={15} aria-hidden="true" />已发布{plan.published_at ? ` · ${formatShortDate(plan.published_at)}` : ""}
              </span>
            )}
          </div>
          {needsRegeneration ? (
            <p role="status">当前训练方案需要更新，请重新生成方案。</p>
          ) : timeline ? (
            <p>当前详细方案：{timeline.total_sessions} 节课（约 {timeline.estimated_weeks} 周 · 按每周 {timeline.weekly_lessons} 节）· 4 个进阶周期</p>
          ) : (
            <h4>请确认课程节数并生成详细方案</h4>
          )}
          {!draft && <p>重新生成后先保存为草案，确认发布后会员才能看到新方案。</p>}
        </div>
        <form className={styles.plannerForm} noValidate onSubmit={(event) => { event.preventDefault(); void saveTotal(); }}>
          <label htmlFor={inputId}>输入节数</label>
          <AppInput
            id={inputId}
            aria-label="设定训练节数"
            className="min-h-9 w-20 px-2.5 text-center text-sm font-semibold tabular-nums"
            type="number"
            inputMode="numeric"
            placeholder={`${minimum}–${maximum}`}
            min={minimum}
            max={maximum}
            disabled={busy}
            value={input}
            onChange={(event) => choose(event.target.value)}
          />
          <div role="group" aria-label="建议课次数" className={styles.plannerPresets}>
            {presets.map((preset) => (
              <button key={preset} type="button" disabled={busy} aria-pressed={preset === selectedTotal} onClick={() => choose(String(preset))}>
                {preset}节
              </button>
            ))}
          </div>
          {onSaveTotal && (
            <button type="submit" className={styles.replanButton} disabled={busy}>
              <Sparkles size={15} aria-hidden="true" />{saving ? "AI 生成中…" : regenerate ? "重新生成方案" : "生成规划方案"}
            </button>
          )}
          {draft && !needsRegeneration && onEditPlan && (
            <button type="button" className={styles.replanSecondaryBtn} disabled={busy} onClick={() => onEditPlan(plan)}>
              <FilePenLine size={15} aria-hidden="true" />编辑草案
            </button>
          )}
          {draft && timeline && onPublishPlan && (
            <button type="button" className={styles.publishPlanButton} disabled={busy || hasPendingChange} onClick={openPublish}>
              <Send size={15} aria-hidden="true" />确认发布方案
            </button>
          )}
        </form>
        {hasPendingChange && !saving && !error && (
          <p role="status">{selectedTotal === null ? invalidSessionTotal : `已选中 ${selectedTotal} 节，点击「重新生成方案」后更新下方课表。`}</p>
        )}
      </div>
      {saving && (
        <div role="status" className={`${styles.planNotice} ui-feedback grid gap-2`}>
          <span>正在调用 AI 为 {selectedTotal} 节定制四阶段训练方案，请稍候…</span>
          <span aria-hidden="true" className="grid gap-1.5">
            <span className="ui-skeleton block h-2 w-3/4" />
            <span className="ui-skeleton block h-2 w-1/2" />
          </span>
        </div>
      )}
      {notice && timeline && (
        <p key={notice} role="status" className={`${styles.planNotice} ui-feedback`}>
          <Check size={13} className="ui-check inline mr-1" aria-hidden="true" />
          {notice}
        </p>
      )}
      {error && <p role="alert" className={styles.planError}>{error}</p>}
      {draft && timeline && onPublishPlan && (
        <PublishPlanModal
          open={publishOpen}
          onOpenChange={setPublishOpen}
          plan={plan}
          timeline={timeline}
          publishing={publishing}
          dialogError={dialogError}
          onConfirm={confirmPublish}
        />
      )}
    </>
  );
}

function TrainingDirections({ content }: { content: ReportPlan["content"] }) {
  const { focus, rationale, training_directions: directions } = content;
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  if (!directions.length) return null;
  const intro = !expanded && rationale && rationale.length > 55
    ? rationale.match(/^[^。！？\n]+[。！？]/u)?.[0] ?? rationale
    : rationale;

  return (
    <div className={styles.strategy} data-expanded={expanded}>
      <div className={styles.strategyIntro}>
        <div className={styles.strategyHeader}>
          <strong>训练方向建议{focus?.trim() ? `（${focus.trim()}）` : ""}</strong>
          <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
            练习说明与注意事项<ChevronDown size={14} aria-hidden="true" />
          </button>
        </div>
        {intro && <p>{intro}</p>}
      </div>
      <ol id={listId} aria-label="训练方向" className={styles.strategyCards} data-columns={directions.length > 4 ? 3 : directions.length}>
        {directions.map(({ title, target, guidance }, index) => (
          <li key={index}>
            <h3>{index + 1}. {title}</h3>
            {target && <p>{target}</p>}
            {expanded && guidance !== target && <p>{guidance}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ReportCycle(props: PlanCycleControls) {
  const { plan, canPlan } = props;
  const { content, timeline } = plan;
  const { cycle } = content;
  const recommendation = content.cycle_recommendation;
  return (
    <>
      <header className={styles.mobileCycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={19} aria-hidden="true" />训练方向与周期规划</h2>
          {timeline ? (
            <span className={styles.cycleBadge}>{timeline.total_sessions} 节 · 约 {timeline.estimated_weeks} 周</span>
          ) : recommendation ? (
            <span className={styles.cycleBadge}>建议 {recommendation.recommended_min}–{recommendation.recommended_max} 节</span>
          ) : null}
        </div>
        {timeline ? (
          <p className={styles.muted}>每周建议 {timeline.weekly_lessons} 节 · 共 4 个进阶周期</p>
        ) : recommendation ? (
          <p className={styles.muted}>每周建议 {recommendation.weekly_lessons} 节</p>
        ) : null}
      </header>
      <TrainingDirections key={`directions:${plan.id}:${plan.revision}`} content={content} />
      {canPlan ? <CyclePlanner {...props} /> : plan.needs_regeneration && (
        <p role="status" className={styles.muted}>详细训练方案待老师更新。</p>
      )}
      {cycle && timeline && <CycleDetails key={`${plan.id}:${plan.revision}`} phases={cycle.phases} timeline={timeline} />}
    </>
  );
}
