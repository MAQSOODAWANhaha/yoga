"use client";

import { Sparkles, Target } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import type { ReportPlan } from "@/lib/report-contracts";
import { cycleLessonBounds, trainingCycleTimeline, type CycleTimeline, type TrainingCycle } from "@/lib/training-cycle";
import styles from "./report.module.css";

const { min: minimum, max: maximum } = cycleLessonBounds;
const presets = [24, 36, 48, 60];

function TimelineChart({ phases, timeline, mobile = false }: { phases: TrainingCycle["phases"]; timeline: CycleTimeline; mobile?: boolean }) {
  const ticks = mobile ? timeline.ticks.filter((_, index) => index % 2 === 0) : timeline.ticks;
  return (
    <figure aria-label="周期规划甘特图" className={styles.gantt} data-mobile={mobile || undefined}>
      <div className={styles.timelineAxis} aria-hidden="true">
        {!mobile && <span>训练阶段 / 占比</span>}
        <div>{ticks.map((tick) => <span key={tick}>第 {tick} 节</span>)}</div>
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

export function MobileReportCycle({ content, timeline }: Pick<ReportPlan, "content" | "timeline">) {
  const cycle = content.cycle;
  if (!cycle || !timeline) return null;
  const firstLesson = content.schedule?.[0];

  return (
    <div className={styles.cycleMobile}>
      <header className={styles.mobileCycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={19} aria-hidden="true" />训练方案与周期规划</h2>
          <span className={styles.cycleBadge}>{timeline.total} 节 · {timeline.estimatedWeeks} 周</span>
        </div>
        <p className={styles.muted}>每周建议 {timeline.weeklyLessons} 节 · 共 4 个进阶周期</p>
        {content.rationale && <p>总体思路：{content.rationale}</p>}
      </header>
      <TimelineChart phases={cycle.phases} timeline={timeline} mobile />
      <div className={styles.mobilePhaseNotes}>
        <div>
          <h3>阶段 1 {cycle.phases[0].title}{firstLesson ? " · 单节结构" : " · 练习方向"}</h3>
          <p>{firstLesson ? firstLesson.exercises.map(({ name, dose }) => dose ? `${name} ${dose}` : name).join(" → ") : cycle.phases[0].guidance}</p>
        </div>
        <div>
          <h3>阶段 2–4 进阶重点</h3>
          <p>{cycle.phases.slice(1).map(({ target }) => target).join(" → ")}</p>
        </div>
      </div>
    </div>
  );
}

export function ReportCycle({ content, timeline, canPlan }: Pick<ReportPlan, "content" | "timeline"> & { canPlan: boolean }) {
  const cycle = content.cycle;
  const defaultTotal = timeline?.total ?? minimum;
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [input, setInput] = useState<string>();
  const directions = content.trainingDirections;
  const displayed = cycle && canPlan && previewTotal !== undefined && previewTotal !== defaultTotal
    ? trainingCycleTimeline(cycle, previewTotal)
    : timeline;
  const recommendation = cycle && (cycle.recommendedMin === cycle.recommendedMax
    ? `${cycle.recommendedMax} 节`
    : `${cycle.recommendedMin}–${cycle.recommendedMax} 节`);

  function choose(value: number) {
    setInput(String(value));
    setPreviewTotal(value);
  }

  function replan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input?.trim() ? Number(input) : defaultTotal;
    choose(Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, Math.round(value))) : defaultTotal);
  }

  return (
    <div className={styles.cycleDesktop}>
      <header className={styles.cycleHead}>
        <div className={styles.cardHead}>
          <h2><Target size={22} aria-hidden="true" />训练方案建议与周期规划</h2>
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
              <h3>周期规划甘特图与详细课表</h3>
              <p role={canPlan ? "status" : undefined}>
                当前规划：{displayed.total} 节课（约 {displayed.estimatedWeeks} 周 · 按每周 {displayed.weeklyLessons} 节）· 4 个进阶周期
              </p>
            </div>
            {canPlan && (
              <form className={styles.plannerForm} noValidate onSubmit={replan}>
                <label htmlFor="report-cycle-count">选择或输入课程节数：</label>
                <input
                  id="report-cycle-count"
                  aria-label="设定训练节数"
                  type="number"
                  inputMode="numeric"
                  min={minimum}
                  max={maximum}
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
                    <button key={preset} type="button" aria-pressed={preset === displayed.total} onClick={() => choose(preset)}>{preset}节</button>
                  ))}
                </div>
                <button type="submit" className={styles.replanButton}><Sparkles size={16} aria-hidden="true" />重新规划方案</button>
              </form>
            )}
          </div>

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
      ) : (
        <ul className={styles.directions}>
          {directions.map(({ title, guidance }, index) => <li key={index} className={styles.direction}><h3>{title}</h3><p>{guidance}</p></li>)}
        </ul>
      )}
    </div>
  );
}
