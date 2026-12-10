"use client";

import { hasReviewMeasurements } from "@/lib/assessment-metrics";
import { useState, type FormEvent } from "react";
import { photoLabels, photoViews, type Assessment, type PhotoView } from "@/lib/contracts";
import { errorMessage, send } from "./request";
import { Button, Feedback, Field, Panel, Status, Textarea } from "./ui";
import styles from "./assessment-record.module.css";

export function AssessmentPublication({ assessment, editable, reload }: { assessment: Assessment & { result: NonNullable<Assessment["result"]> }; editable: boolean; reload: () => Promise<unknown> }) {
  const [summary, setSummary] = useState(assessment.publication?.summary ?? assessment.result.summary);
  const [showSummary, setShowSummary] = useState(Boolean(assessment.publication?.summary));
  const [metrics, setMetrics] = useState(assessment.publication?.metrics ?? false);
  const [views, setViews] = useState<PhotoView[]>(assessment.publication?.photoViews ?? []);
  const [observations, setObservations] = useState<number[]>(assessment.publication?.observations ?? []);
  const [highlights, setHighlights] = useState(assessment.publication?.highlights ?? false);
  const [details, setDetails] = useState(assessment.publication?.details ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const review = assessment.kind === "review";
  // 阶段复测只有录入了本次重新测量值时才可发布身体数据（与后端校验一致）
  const metricsAvailable = !review || hasReviewMeasurements(assessment.data);
  const label = review ? "复测" : "初评";
  const canShareHighlights = Boolean(assessment.result.highlights?.length);
  const canShareDetails = Boolean(assessment.result.details);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    setError("");
    setNotice("");
    const publishedSummary = summary.trim();
    if (showSummary && !publishedSummary) {
      setError(`请填写要发布的${label}摘要。`);
      return;
    }
    setBusy(true);
    try {
      const { publication } = await send<{ publication: Assessment["publication"] }>("/api/assessments/" + assessment.id + "/publication", "PATCH", {
        summary: showSummary ? publishedSummary : null,
        metrics: metricsAvailable && metrics,
        photoViews: views,
        observations,
        highlights: canShareHighlights && highlights,
        details: canShareDetails && details,
      });
      await reload();
      setNotice(publication ? `${label}可见范围已更新。` : `学生端已隐藏此份${label}。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={`发布${label}`} className={styles.publication} action={assessment.publication ? <Status tone="green">已设置可见范围</Status> : <Status>未向学生发布</Status>}>
      <form className={styles.sectionBody} onSubmit={submit}>
        <p className={styles.helper}>{editable ? "选中的内容会出现在学生的专属页面。取消全部勾选并保存，可隐藏这份评估。" : "勾选项为这份评估目前向学生发布的内容。"}</p>
        <fieldset disabled={busy || !editable} className={styles.publicationGrid}>
          <div className={styles.scopeChoices}>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={showSummary} onChange={(event) => setShowSummary(event.target.checked)} />
              发布{label}摘要
            </label>
            {showSummary && <div className="pb-2"><Field label={`${label}摘要`}><Textarea required maxLength={4000} rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} /></Field></div>}
            {metricsAvailable && <label className="flex min-h-11 items-center gap-2 border-t border-[var(--divider)] text-sm font-medium">
              <input type="checkbox" className="size-4 shrink-0 accent-primary" aria-label="发布身体数据" aria-describedby="assessment-metric-scope" checked={metrics} onChange={(event) => setMetrics(event.target.checked)} />
              发布身体数据
              <span id="assessment-metric-scope" className="text-xs font-normal text-muted">{review ? "含本次重新测量的体重、腰围及与上次的对比" : "含已录入的年龄、性别和测量值"}</span>
            </label>}
            {canShareHighlights && <label className="flex min-h-11 items-center gap-2 border-t border-[var(--divider)] text-sm font-medium">
              <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={highlights} onChange={(event) => setHighlights(event.target.checked)} />
              发布身体优势
            </label>}
            {canShareDetails && <label className="flex min-h-11 items-center gap-2 border-t border-[var(--divider)] text-sm font-medium">
              <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={details} onChange={(event) => setDetails(event.target.checked)} />
              发布评估分析详情
            </label>}
          </div>
          <div className={styles.publishEvidence}>
            {assessment.result.observations.length > 0 && <fieldset className={styles.publishGroup}>
              <legend>选择发布的观察</legend>
              {assessment.result.observations.map((item, index) => (
                <label key={index} className="flex min-h-11 items-center gap-2 border-b border-[var(--divider)] py-1.5 text-sm leading-6 last:border-b-0">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={observations.includes(index)}
                    onChange={(event) => setObservations((current) => event.target.checked ? [...current, index] : current.filter((item) => item !== index))}
                  />
                  <span className="min-w-0 break-words">{item.title || item.text}</span>
                </label>
              ))}
            </fieldset>}
            <fieldset className={styles.publishGroup}>
              <legend>{review ? "发布本次照片" : "发布初评照片"}</legend>
              <div className="flex flex-wrap gap-x-4">
                {photoViews.map((view) => (
                  <label key={view} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={views.includes(view)}
                      disabled={!assessment.photos.some((photo) => photo.view === view)}
                      onChange={(event) => setViews((current) => event.target.checked ? [...current, view] : current.filter((item) => item !== view))}
                    />
                    发布{photoLabels[view]}照片
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </fieldset>
        <Feedback message={error} />
        <Feedback tone="success" message={notice} />
        {editable && <div className={styles.formActions}><Button type="submit" disabled={busy}>{busy ? "正在保存…" : "保存发布范围"}</Button></div>}
      </form>
    </Panel>
  );
}
