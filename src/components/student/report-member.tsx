"use client";

import { Check, History } from "lucide-react";
import { useState } from "react";
import { AppDrawer } from "@/components/ui/dialog";
import type { ReportAssessment, ReportPlan } from "@/lib/report-contracts";
import { assessmentName, isoDateText } from "./report-format";
import M from "./report-member.module.css";

/** 会员首屏：本阶段练到第几节、下次什么时候复测、本阶段练什么 */
export function ProgressHero({ plan }: { plan: ReportPlan }) {
  const total = plan.timeline?.total_sessions ?? plan.total_sessions;
  const done = plan.completed_sessions;
  if (!total || done == null) return null;
  const percent = Math.min(100, Math.round(done / total * 100));
  const phases = plan.content.cycle?.phases ?? [];
  const segments = plan.timeline?.segments ?? [];
  const phaseIndex = Math.max(0, segments.findIndex((segment) => Math.min(done + 1, total) <= segment.last_lesson));
  const phase = phases[phaseIndex];
  const next = plan.content.retests?.find((retest) => retest.lesson > done);
  const focus = plan.content.focus?.trim() || phase?.target;
  const expectedAt = plan.needs_regeneration ? null : plan.content.expected_at;
  return (
    <section aria-label="训练进度" className={M.hero}>
      <div className={M.heroHead}>
        <span>本阶段已完成</span>
        {phase && <span className={M.heroPill}>阶段 {phaseIndex + 1} · {phase.title}</span>}
      </div>
      <p className={M.heroCount}><strong>{done}</strong><span>/ {total} 节</span></p>
      <span className={M.heroTrack} aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
      <div className={M.heroGrid}>
        <div>
          <span>下次复测</span>
          {next ? (
            <>
              <strong>第 {next.lesson} 节</strong>
              <small>还差 {next.lesson - done} 节 · {next.views}</small>
              {expectedAt && <small>预计 <time dateTime={expectedAt}>{isoDateText(expectedAt)}</time></small>}
            </>
          ) : (
            <>
              <strong>{done >= total ? "本阶段已结课" : "复测已完成"}</strong>
              <small>等待老师安排下一步</small>
            </>
          )}
        </div>
        {focus && (
          <div>
            <span>本阶段目标</span>
            <strong>{focus}</strong>
            {plan.timeline && <small>每周 {plan.timeline.weekly_lessons} 节 · 约 {plan.timeline.estimated_weeks} 周</small>}
          </div>
        )}
      </div>
    </section>
  );
}

/** 历史评估：顶部按钮打开抽屉选择；查看旧记录时显示返回当前的提示条 */
export function HistoryPicker({ assessments, selectedId, latestId, onSelect }: {
  assessments: ReportAssessment[];
  selectedId: string;
  latestId: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = assessments.find((record) => record.id === selectedId);
  const viewingOld = selected && selectedId !== latestId;
  return (
    <div className={M.history}>
      <button type="button" className={M.historyButton} onClick={() => setOpen(true)}>
        <History size={16} aria-hidden="true" />历史记录
        <span className={M.historyCurrent}>{selected ? `${assessmentName(selected)} · ${isoDateText(selected.created_at)}` : ""}</span>
      </button>
      {viewingOld && (
        <p className={M.viewing} role="status">
          正在查看 {isoDateText(selected.created_at)} {assessmentName(selected)}
          <button type="button" onClick={() => onSelect(latestId)}>返回当前</button>
        </p>
      )}
      <AppDrawer open={open} onOpenChange={setOpen} title="历史记录" subtitle="选择要查看的身体评估" icon={<History size={18} aria-hidden="true" />} maxWidthClass="sm:max-w-[26rem]">
        <ol className={M.historyList} aria-label="评估记录">
          {assessments.map((record) => {
            const current = record.id === selectedId;
            return (
              <li key={record.id}>
                <button type="button" aria-current={current || undefined} onClick={() => { onSelect(record.id); setOpen(false); }}>
                  <span className={M.historyDot} aria-hidden="true" />
                  <span className={M.historyText}>
                    <strong>{assessmentName(record)}</strong>
                    <small>{isoDateText(record.created_at)}{record.id === latestId ? " · 最新" : ""}</small>
                  </span>
                  {current && <Check size={16} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ol>
      </AppDrawer>
    </div>
  );
}
