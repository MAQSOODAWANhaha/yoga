"use client";

import Image from "next/image";
import Link from "next/link";
import {
  AlertTriangle, ArrowLeft, Calendar, Camera, Check, CheckCircle2,
  ClipboardCheck, ShieldCheck, Sparkles,
} from "lucide-react";
import { useEffect, useRef, type FormEvent } from "react";
import type { assessmentIntakeProgress } from "@/lib/assessment-intake";
import { assessmentMeasurementBounds as bounds, bodyReportMetrics } from "@/lib/assessment-metrics";
import { photoLabels, photoViews, type Assessment, type AssessmentInput, type Photo, type PhotoView } from "@/lib/contracts";
import { AppCheckbox, AppDatePicker, AppInput, AppSelect, AppTextarea, DateText, Feedback, PhotoUploadField } from "./ui";
import styles from "./review-intake.module.css";
import { enterDelay } from "@/lib/motion";

const feelingChips = [
  "久站腰酸明显减轻",
  "单侧肩颈偶有紧绷",
  "膝内侧发沉",
  "站立与呼吸更轻松",
] as const;

const viewMeta: Record<PhotoView, { title: string; focus: string }> = {
  front: { title: "正面视角 · 肩线与下肢力线", focus: "正面" },
  back: { title: "背面视角 · 脊柱与肩胛对称", focus: "背面" },
  side: { title: "侧面视角 · 骨盆倾角与头前伸", focus: "侧面" },
};

type Side = NonNullable<Photo["side"]> | "";
type UpdateInput = <K extends keyof AssessmentInput>(key: K, value: AssessmentInput[K]) => void;
type Operation = "save" | "generate" | PhotoView;

const sideOptions = [
  { value: "", label: "侧别" },
  { value: "left", label: "左侧" },
  { value: "right", label: "右侧" },
] as const;

const numeric = (value: string) => value === "" ? null : Number(value);

function recentPhoto(assessment: Assessment | undefined, view: PhotoView) {
  return assessment?.photos.filter((photo) => photo.view === view).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

function isoDate(value?: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

function ComparisonCard({
  view, previousPhoto, previousDate, currentPhoto, side, setSide, disabled, uploading, upload,
}: {
  view: PhotoView;
  previousPhoto?: Photo;
  previousDate?: string;
  currentPhoto?: Photo;
  side: Side;
  setSide: (side: Side) => void;
  disabled: boolean;
  uploading: boolean;
  upload: (view: PhotoView, file: File) => void;
}) {
  const label = photoLabels[view];
  const { title, focus } = viewMeta[view];
  const previousSide = previousPhoto?.side;
  const currentSide = currentPhoto?.side ?? (side || null);
  const sideMismatch = view === "side" && Boolean(previousSide && currentSide && previousSide !== currentSide);
  const ready = Boolean(currentPhoto) && (view !== "side" || Boolean(currentPhoto?.side || side));
  const heading = view === "side" && (currentSide || previousSide)
    ? `侧面视角（${(currentSide ?? previousSide) === "left" ? "左侧" : "右侧"}）· 骨盆倾角与头前伸`
    : title;

  return (
    <article id={`photo-${view}`} tabIndex={-1} className={styles.card} data-reveal="">
      <div className={styles.cardHead}>
        <h3 className={styles.cardTitle}>
          <Camera size={17} aria-hidden="true" />
          {heading}
        </h3>
        {sideMismatch ? (
          <span className={styles.pill} data-tone="warning">拍摄条件差异较大 · 待复核</span>
        ) : ready ? (
          <span className={styles.pill} data-tone="success">
            <CheckCircle2 size={13} aria-hidden="true" />拍摄条件一致
          </span>
        ) : (
          <span className={styles.pill}>待上传</span>
        )}
      </div>

      {sideMismatch && (
        <div role="status" className={styles.warningBanner}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>所拍侧别与上次记录不同，模型将按视角差异处理，建议确认或重拍后再提交对比。</span>
        </div>
      )}

      <div className={styles.comparePair}>
        <div className={styles.slotBox}>
          <div className={styles.slotMeta}>
            <strong>上次基准照</strong>
            <span>
              {previousDate ? `${isoDate(previousDate)} · ` : ""}
              {previousPhoto?.side ? (previousPhoto.side === "left" ? "左侧" : "右侧") : focus}
            </span>
          </div>
          <div className={styles.photoFrame}>
            {previousPhoto ? (
              <Image fill unoptimized loading="lazy" sizes="(min-width: 1024px) 220px, 42vw" src={`/api/photos/${previousPhoto.id}`} alt={`上次 · ${label}照片`} />
            ) : (
              <span className={styles.emptySlot}><Camera size={20} strokeWidth={1.5} aria-hidden="true" />暂无上次照片</span>
            )}
          </div>
        </div>

        <div className={styles.slotBox}>
          <div className={styles.slotMeta}>
            <strong>本次复测上传位</strong>
            <span>
              {uploading ? "上传中…" : ready ? "已就绪" : currentPhoto ? "待确认侧别" : focus}
            </span>
          </div>
          <PhotoUploadField
            inputAriaLabel={`上传${label}照片`}
            src={currentPhoto ? `/api/photos/${currentPhoto.id}` : undefined}
            alt={`${label}照片`}
            emptyLabel={`点击或拖拽上传本次${label}照`}
            uploadLabel={currentPhoto ? (sideMismatch ? "重拍此视角" : "重新上传") : "上传"}
            ready={ready}
            uploading={uploading}
            disabled={disabled}
            onFileSelect={(file) => upload(view, file)}
            footerLeft={view === "side" ? (
              <AppSelect
                id="assessment-side"
                ariaLabel="所拍侧别"
                variant="compact"
                value={side}
                disabled={disabled}
                onValueChange={(value) => setSide(value as Side)}
                options={sideOptions}
              />
            ) : <span className={styles.chipsLabel}>{label}同机位对齐</span>}
          />
        </div>
      </div>
    </article>
  );
}

export function ReviewIntake({
  studentName, studentId, backToReport, assessment, previous, planStage, pendingPlanHref, data, photos,
  progress, side, setSide, update, save, upload, reset, disabled, working, busy, error, notice, reviewInputChanged,
}: {
  studentName: string;
  studentId: string;
  backToReport: boolean;
  assessment: Pick<Assessment, "id" | "kind" | "analysis_result" | "task">;
  previous?: Assessment;
  planStage?: number;
  pendingPlanHref?: string;
  data: AssessmentInput;
  photos: Photo[];
  progress: ReturnType<typeof assessmentIntakeProgress>;
  side: Side;
  setSide: (side: Side) => void;
  update: UpdateInput;
  save: (generate: boolean) => void;
  upload: (view: PhotoView, file: File) => void;
  reset: () => void;
  disabled: boolean;
  working: boolean;
  busy?: Operation;
  error: string;
  notice: string;
  reviewInputChanged: boolean;
}) {
  const feedbackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const returnId = backToReport ? assessment.id : previous?.id;
  const backHref = returnId ? `/workspace/students/${studentId}/preview?assessment=${returnId}` : "/workspace";
  const backLabel = !backToReport && previous?.kind === "initial" ? "返回初评报告" : returnId ? "返回评估报告" : "返回档案列表";
  const previousDateText = previous ? isoDate(previous.created_at) : "";
  const photosReady = progress.missing_views.length === 0;
  const feedbackFilled = Boolean(data.feedback.trim() || data.discomfort.trim() || data.review_weight_kg != null || data.review_waist_cm != null);
  const bmi = data.review_weight_kg != null ? bodyReportMetrics({ age: data.age, height_cm: data.height_cm, weight_kg: data.review_weight_kg }).bmi : null;
  const generateLabel = working
    ? assessment.task?.status === "queued" ? "等待分析" : "正在分析…"
    : busy === "generate" ? "正在提交…" : assessment.analysis_result || assessment.task?.status === "failed"
      ? "重新对比分析" : "提交复测分析";

  const steps = [
    { target: "review-step-consent", label: "计划与授权", hint: data.consent ? "已确认授权" : "待确认授权", done: data.consent },
    { target: "review-step-photos", label: "上次 vs 本次对照", hint: `${progress.uploaded_count}/3 视角已传`, done: photosReady },
    { target: "review-step-feedback", label: "学生反馈与不适", hint: feedbackFilled ? "已补录" : "可选补充", done: feedbackFilled },
    { target: "review-step-submit", label: "提交复测分析", hint: pendingPlanHref ? "待发布训练方案" : progress.ready ? "可提交对比" : "待完成必选项", done: false },
  ];
  const currentStep = steps.findIndex((item) => !item.done);

  function go(id: string) {
    document.getElementById(id)?.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  }

  function toggleFeeling(chip: string) {
    const items = data.discomfort.split("；").map((v) => v.trim()).filter(Boolean);
    const next = items.includes(chip) ? items.filter((v) => v !== chip) : [...items, chip];
    const joined = next.join("；");
    if (joined.length <= 1600) update("discomfort", joined);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const op = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-operation");
    save(op === "generate");
  }

  return (
    <div className={styles.wrap}>
      <header className={styles.mobileTop}>
        <Link href={backHref} className={styles.backBtn} aria-label={backLabel}><ArrowLeft size={16} aria-hidden="true" /></Link>
        <div className={styles.mobileTitle}>
          <h1>阶段复测 · {studentName}</h1>
          {previousDateText && <span>上次评估：{previousDateText}</span>}
        </div>
        <span aria-hidden="true" />
      </header>

      <main className={styles.main}>
        <div className={styles.desktopIntro}>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={backHref} className={styles.pill} data-tone="primary"><ArrowLeft size={14} aria-hidden="true" />{backLabel}</Link>
              <h1>阶段复测录入 · {studentName}</h1>
              {planStage && <span className={styles.pill} data-tone="primary">基于第 {planStage} 阶段方案</span>}
            </div>
            <p>上传本次三视角站姿照片，与上一次评估的同视角照片对比。复测后，老师可在报告中确认课次，生成下一阶段训练方案。</p>
          </div>
          {previous && (
            <span className={styles.pill} data-tone="secondary">
              <Calendar size={14} aria-hidden="true" />
              上次评估日期：<DateText value={previous.created_at} />
            </span>
          )}
        </div>

        <ol className={styles.steps} aria-label="录入步骤">
          {steps.map((step, index) => (
            <li key={step.target}>
              <button
                type="button"
                className={styles.stepBtn}
                data-state={step.done ? "done" : index === currentStep ? "current" : undefined}
                aria-current={index === currentStep ? "step" : undefined}
                onClick={() => go(step.target)}
              >
                <span className={styles.stepIndex} aria-hidden="true">{step.done ? <Check size={14} className="ui-check" /> : index + 1}</span>
                <span className={styles.stepCopy}>
                  <strong>{step.label}</strong>
                  <span>{step.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <form onSubmit={onSubmit} onReset={(event) => { event.preventDefault(); reset(); }}>
          <fieldset className={styles.layout} disabled={disabled}>
            <div className={styles.column}>
              <section id="review-step-consent" aria-labelledby="review-consent-heading" className={`${styles.card} enter-stagger`} style={enterDelay(1)}>
                <div className={styles.cardHead}>
                  <h2 id="review-consent-heading" className={styles.cardTitle}>
                    <ShieldCheck size={18} aria-hidden="true" />照片分析授权
                  </h2>
                  <span className={styles.pill} data-tone="warning">必填</span>
                </div>
                <div className="rounded-[var(--radius-sm)] border border-primary/20 bg-primary-soft/35 p-3.5">
                  <AppCheckbox
                    id="review-consent"
                    checked={data.consent}
                    disabled={disabled || !photosReady}
                    required
                    onCheckedChange={(checked) => update("consent", checked)}
                    label="学生已同意使用照片进行 AI 评估"
                    description={photosReady
                      ? `确认会员知晓本次复测照片将与${previousDateText ? ` ${previousDateText} ` : "上次"}基准照进行 AI 体态变化对比分析，并仅用于教学规划。`
                      : "请先上传完整三视角照片，再确认本次授权。"}
                  />
                </div>
              </section>

              <section id="review-step-feedback" aria-labelledby="review-feedback-heading" className={`${styles.card} enter-stagger`} style={enterDelay(2)}>
                <div className={styles.cardHead}>
                  <h2 id="review-feedback-heading" className={styles.cardTitle}>
                    <ClipboardCheck size={18} aria-hidden="true" />本阶段反馈与当前不适
                  </h2>
                  <span className={styles.pill}>步骤 3</span>
                </div>

                <div className={styles.chipsGroup}>
                  <span className={styles.chipsLabel}>当前身体感受（可多选）</span>
                  <div className="flex flex-wrap gap-2">
                    {feelingChips.map((chip) => {
                      const active = data.discomfort.split("；").map((v) => v.trim()).includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleFeeling(chip)}
                          className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                            active
                              ? "border-primary bg-secondary-soft/70 text-on-secondary-soft"
                              : "border-[var(--field-border)] bg-white text-muted hover:bg-surface-muted"
                          }`}
                        >
                          {active && <Check size={13} aria-hidden="true" />}
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className={styles.field}>
                  <label htmlFor="review-feedback-text">阶段反馈记录</label>
                  <AppTextarea
                    id="review-feedback-text"
                    rows={3}
                    maxLength={1600}
                    value={data.feedback}
                    placeholder="例如：本阶段练习后肩颈紧张明显改善，穿贴身衣服时站姿更对称…"
                    onChange={(event) => update("feedback", event.target.value)}
                  />
                </div>

                <div className={styles.measureGrid}>
                  <div className={styles.field}>
                    <label htmlFor="review-weight">本次体重（kg）</label>
                    <AppInput
                      id="review-weight"
                      type="number"
                      {...bounds.weight_kg}
                      step="any"
                      inputMode="decimal"
                      placeholder="选填"
                      value={data.review_weight_kg ?? ""}
                      onChange={(event) => update("review_weight_kg", numeric(event.target.value))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="review-waist">本次腰围（cm）</label>
                    <AppInput
                      id="review-waist"
                      type="number"
                      {...bounds.waist_cm}
                      step="any"
                      inputMode="decimal"
                      placeholder="选填"
                      value={data.review_waist_cm ?? ""}
                      onChange={(event) => update("review_waist_cm", numeric(event.target.value))}
                    />
                  </div>
                </div>

                {bmi && (
                  <div className={styles.bmiStrip}>
                    <span>实时复测 BMI</span>
                    <strong>{bmi.value.toFixed(1)}</strong>
                  </div>
                )}

                <div className={styles.field}>
                  <label htmlFor="review-expected-at">下一阶段预计复测日期</label>
                  <AppDatePicker
                    id="review-expected-at"
                    mode="date"
                    value={data.expected_at ?? ""}
                    placeholder="选填，点击选择日期"
                    onChange={(value) => update("expected_at", value || null)}
                  />
                </div>
              </section>
            </div>

            <section id="review-step-photos" aria-label="本次三视角照片上传" className={styles.column}>
              <div className={styles.tipBanner}>
                <Camera size={18} aria-hidden="true" />
                <span>尽量沿用上次机位、角度和站姿（赤脚自然直立，头顶至脚踝完整入镜），系统将保留原始比例进行同视角对齐对比。</span>
              </div>
              {photoViews.map((view) => (
                <ComparisonCard
                  key={view}
                  view={view}
                  previousPhoto={recentPhoto(previous, view)}
                  previousDate={previous?.created_at}
                  currentPhoto={photos.find((photo) => photo.view === view)}
                  side={side}
                  setSide={setSide}
                  disabled={disabled}
                  uploading={busy === view}
                  upload={upload}
                />
              ))}
            </section>
          </fieldset>

          <footer id="review-step-submit" className={styles.actionDock}>
            {error && <div ref={feedbackRef}><Feedback message={error} /></div>}
            <Feedback message={notice} tone="success" />
            {assessment.task?.status === "failed" && <Feedback message={assessment.task.error_message ?? "模型分析失败，请重试。"} />}
            {pendingPlanHref && (
              <p role="status" className="text-sm">
                本阶段有待发布的训练方案。请保存复测资料，<Link href={pendingPlanHref} className="text-primary underline">确认发布方案</Link>后再提交复测。
              </p>
            )}
            <div className={styles.dockRow}>
              <span className={styles.chipsLabel}>
                {pendingPlanHref ? "" : photosReady ? "三视角已上传，确认授权后即可发起复测。" : `已上传 ${progress.uploaded_count}/3 视角，请补全全部三视角照片。`}
              </span>
              <div className={styles.dockButtons}>
                <button type="reset" className={styles.secondaryBtn} disabled={disabled}>清空重填</button>
                {reviewInputChanged && (
                  <button type="submit" className={styles.secondaryBtn} formNoValidate disabled={disabled}>
                    {busy === "save" ? "正在保存…" : "保存草稿"}
                  </button>
                )}
                <button type="submit" data-operation="generate" className={styles.primaryBtn} disabled={disabled || Boolean(pendingPlanHref)}>
                  <Sparkles size={16} aria-hidden="true" />{generateLabel}
                </button>
              </div>
            </div>
          </footer>
        </form>
      </main>
    </div>
  );
}
