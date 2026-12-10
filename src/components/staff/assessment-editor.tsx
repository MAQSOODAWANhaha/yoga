"use client";

import Image from "next/image";
import { Camera } from "lucide-react";
import { useState } from "react";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  assessmentInputSchema, blankAssessment, photoLabels, photoViews,
  type Assessment, type AssessmentInput, type AssessmentTask, type Photo, type PhotoView, type Student,
} from "@/lib/contracts";
import { AssessmentIntake } from "./assessment-intake";
import { errorMessage, request, send } from "./request";
import { DateText, Feedback, Panel } from "./ui";
import styles from "./assessment-record.module.css";

function recentPhoto(assessment: Assessment | undefined, view: PhotoView) {
  return assessment?.photos.filter((photo) => photo.view === view).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function PhotoFrame({ photo, alt }: { photo?: Photo; alt: string }) {
  return (
    <div className={styles.photoFrame}>
      {photo ? (
        <Image fill unoptimized loading="lazy" sizes="(min-width: 1280px) 26vw, 82vw" className="object-contain" src={"/api/photos/" + photo.id} alt={alt} />
      ) : (
        <span className={styles.photoPlaceholder}><Camera size={22} strokeWidth={1.4} aria-hidden="true" />暂无照片</span>
      )}
    </div>
  );
}

function ComparePhotos({ assessment, previous }: { assessment: Assessment; previous?: Assessment }) {
  const [view, setView] = useState<PhotoView>("front");
  const [period, setPeriod] = useState<"previous" | "current">("current");
  if (!previous) {
    return <Panel title="三视图对比"><p className="p-4 text-sm leading-6 text-muted md:p-5">暂无已完成的上次评估可供对比。</p></Panel>;
  }
  const periods = [
    { id: "previous", title: previous.kind === "initial" ? "上次 · 初评" : "上次 · 阶段复测", record: previous },
    { id: "current", title: "本次", record: assessment },
  ] as const;
  const previousSide = recentPhoto(previous, "side")?.side;
  const currentSide = recentPhoto(assessment, "side")?.side;
  return (
    <Panel title="三视图对比" className={styles.comparison}>
      <div className={styles.sectionBody}>
        <div className={styles.compareControls}>
          <div role="group" className={styles.choiceGroup} aria-label="对比视角">
            {photoViews.map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{photoLabels[item]}</button>)}
          </div>
          <div role="group" className={`${styles.choiceGroup} ${styles.periodChoices}`} aria-label="对比时间">
            {periods.map(({ id, title }) => <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}>{title}</button>)}
          </div>
        </div>
        <div className={styles.comparisonPair}>
          {periods.map(({ id, title, record }) => {
            const photo = recentPhoto(record, view);
            return (
              <figure key={id} data-selected={period === id || undefined}>
                <figcaption>
                  <strong>{title}</strong>
                  <DateText value={record.createdAt} />
                  {photo?.side && <span>{photo.side === "left" ? "左侧" : "右侧"}</span>}
                </figcaption>
                <PhotoFrame photo={photo} alt={title + " · " + photoLabels[view] + "照片"} />
              </figure>
            );
          })}
        </div>
        {view === "side" && previousSide && currentSide && previousSide !== currentSide &&
          <Feedback tone="notice" message="所拍侧别不同，侧面变化需要复核。" />}
      </div>
    </Panel>
  );
}

export function AssessmentEditor({ assessment, previous, student, working, backToReport, pollError, reload, onQueued }: {
  assessment: Assessment;
  previous?: Assessment;
  student: Pick<Student, "id" | "name">;
  working: boolean;
  backToReport: boolean;
  pollError: string;
  reload: () => Promise<unknown>;
  onQueued: (task: AssessmentTask) => void;
}) {
  const [data, setData] = useState<AssessmentInput>(assessment.data);
  const [side, setSide] = useState<NonNullable<Photo["side"]> | "">(recentPhoto(assessment, "side")?.side ?? "");
  const [busy, setBusy] = useState<"save" | "generate" | PhotoView>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const review = assessment.kind === "review";
  const disabled = working || Boolean(busy);
  const endpoint = "/api/assessments/" + assessment.id;
  const reviewInputChanged = data.feedback !== assessment.data.feedback
    || data.expectedAt !== assessment.data.expectedAt
    || data.consent !== assessment.data.consent
    || (data.reviewWeightKg ?? null) !== (assessment.data.reviewWeightKg ?? null)
    || (data.reviewWaistCm ?? null) !== (assessment.data.reviewWaistCm ?? null);
  const storedPhotos = photoViews.flatMap((view) => {
    const photo = recentPhoto(assessment, view);
    return photo ? [photo] : [];
  });
  const progress = assessmentIntakeProgress(assessment.kind, data, storedPhotos);

  function update<K extends keyof AssessmentInput>(field: K, value: AssessmentInput[K]) {
    setData((previous) => ({ ...previous, [field]: value }));
    setNotice("");
  }

  function reset() {
    setData(review ? { ...assessment.data, feedback: "", expectedAt: null, consent: false, reviewWeightKg: null, reviewWaistCm: null } : { ...blankAssessment });
    setSide(recentPhoto(assessment, "side")?.side ?? "");
    setError("");
    setNotice("已清空表单，已保存的照片仍可使用。");
  }

  async function save(generate: boolean) {
    if (disabled) return;
    if (generate && !progress.ready) {
      if (progress.missingMeasurements.length) {
        return setError("请填写" + progress.missingMeasurements.map((name) => intakeMeasurementLabels[name]).join("、") + "。");
      }
      if (progress.needsGoal) {
        setError("请选至少一个训练目标。");
        document.querySelector<HTMLButtonElement>("#assessment-goals button")?.focus();
        return;
      }
      if (progress.needsConsent) return setError("请确认学生已同意照片用于 AI 评估。");
      const [missing] = progress.missingViews;
      if (missing) {
        setError("请上传" + photoLabels[missing] + "照片。");
        document.querySelector<HTMLInputElement>("#photo-" + missing + " input")?.focus();
        return;
      }
    }
    const shouldSaveInput = !review || !generate || reviewInputChanged;
    const validation = shouldSaveInput ? assessmentInputSchema.safeParse(data) : null;
    if (validation?.success === false) {
      const issue = validation.error.issues[0];
      const names: Partial<Record<keyof AssessmentInput, string>> = {
        ...intakeMeasurementLabels, waistCm: "腰围", goals: "训练目标",
        dietNotes: "饮食记录", sleepNotes: "睡眠与作息记录",
        feedback: "阶段反馈", expectedAt: "预计复测日期",
        reviewWeightKg: "本次体重", reviewWaistCm: "本次腰围",
      };
      setError("请检查" + (names[issue.path[0] as keyof AssessmentInput] ?? "录入资料") + "。");
      return;
    }
    setBusy(generate ? "generate" : "save");
    setError("");
    setNotice("");
    try {
      if (validation) await send(endpoint, "PATCH", validation.data);
      if (generate) {
        const { task } = await send<{ task: AssessmentTask }>(endpoint + "/generate", "POST", { requestId: crypto.randomUUID() });
        onQueued(task);
      }
      await reload();
      setNotice(generate ? "评估任务已提交。" : "资料已保存。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  async function upload(view: PhotoView, file: File) {
    if (disabled) return;
    if (view === "side" && !side) {
      setError("上传侧面照片前，请选择所拍侧别。");
      return;
    }
    setBusy(view);
    setError("");
    setNotice("");
    const form = new FormData();
    form.append("file", file);
    form.append("view", view);
    if (view === "side") form.append("side", side);
    try {
      await request(endpoint + "/photos", { method: "POST", body: form });
      await reload();
      setNotice(photoLabels[view] + "照片已上传。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <AssessmentIntake
      studentName={student.name}
      studentId={student.id}
      backToReport={backToReport}
      assessment={assessment}
      previous={previous}
      data={data}
      photos={storedPhotos}
      progress={progress}
      side={side}
      setSide={setSide}
      update={update}
      save={save}
      upload={upload}
      reset={reset}
      disabled={disabled}
      working={working}
      busy={busy}
      error={error || (pollError ? "暂时无法刷新分析进度，正在重试。" : "")}
      notice={notice}
      reviewInputChanged={reviewInputChanged}
    >
      {review && storedPhotos.length > 0 && <ComparePhotos assessment={assessment} previous={previous} />}
    </AssessmentIntake>
  );
}
