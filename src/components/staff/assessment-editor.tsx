"use client";

import { useState } from "react";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  assessmentInputSchema, blankAssessment, photoLabels, photoViews,
  type Assessment, type AssessmentInput, type AssessmentTask, type Photo, type PhotoView, type Student,
} from "@/lib/contracts";
import { AssessmentIntake } from "./assessment-intake";
import { errorMessage, request, send } from "@/lib/request";
import { ReviewIntake } from "./review-intake";

function recentPhoto(assessment: Assessment | undefined, view: PhotoView) {
  return assessment?.photos.filter((photo) => photo.view === view).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

export function AssessmentEditor({ assessment, previous, planStage, pendingPlanHref, restartFromId, student, working, backToReport, pollError, reload, onQueued }: {
  assessment: Assessment;
  previous?: Assessment;
  planStage?: number;
  pendingPlanHref?: string;
  restartFromId?: string;
  student: Pick<Student, "id" | "name" | "customer_stage">;
  working: boolean;
  backToReport: boolean;
  pollError: string;
  reload: () => Promise<unknown>;
  onQueued: (task: AssessmentTask) => void;
}) {
  const [data, setData] = useState<AssessmentInput>(assessment.input_data);
  const [side, setSide] = useState<NonNullable<Photo["side"]> | "">(recentPhoto(assessment, "side")?.side ?? "");
  const [busy, setBusy] = useState<"save" | "generate" | PhotoView>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const review = assessment.kind === "review";
  const [reviewConsentPhotoIds, setReviewConsentPhotoIds] = useState<string[]>();
  const disabled = working || Boolean(busy);
  const endpoint = "/api/assessments/" + assessment.id;
  const reviewInputChanged = data.feedback !== assessment.input_data.feedback
    || data.discomfort !== assessment.input_data.discomfort
    || data.expected_at !== assessment.input_data.expected_at
    || data.consent !== assessment.input_data.consent
    || (data.review_weight_kg ?? null) !== (assessment.input_data.review_weight_kg ?? null)
    || (data.review_waist_cm ?? null) !== (assessment.input_data.review_waist_cm ?? null);
  const storedPhotos = photoViews.flatMap((view) => {
    const photo = recentPhoto(assessment, view);
    return photo ? [photo] : [];
  });
  const progress = assessmentIntakeProgress(assessment.kind, data, storedPhotos);

  function update<K extends keyof AssessmentInput>(field: K, value: AssessmentInput[K]) {
    setData((previous) => ({ ...previous, [field]: value }));
    if (review && field === "consent") {
      setReviewConsentPhotoIds(value === true ? storedPhotos.map(({ id }) => id) : undefined);
    }
    setNotice("");
  }

  function reset() {
    setData(review ? { ...assessment.input_data, feedback: "", expected_at: null, consent: false, review_weight_kg: null, review_waist_cm: null } : { ...blankAssessment });
    setReviewConsentPhotoIds(undefined);
    setSide(recentPhoto(assessment, "side")?.side ?? "");
    setError("");
    setNotice("已清空表单，已保存的照片仍可使用。");
  }

  async function save(generate: boolean) {
    if (disabled) return;
    if (generate && !progress.ready) {
      if (progress.missing_measurements.length) {
        return setError("请填写" + progress.missing_measurements.map((name) => intakeMeasurementLabels[name]).join("、") + "。");
      }
      if (progress.needs_goal) {
        setError("请选至少一个训练目标。");
        document.querySelector<HTMLButtonElement>("#assessment-goals button")?.focus();
        return;
      }
      if (progress.needs_consent && (!review || !progress.missing_views.length)) {
        return setError("请确认学生已同意照片用于 AI 评估。");
      }
      const [missing] = progress.missing_views;
      if (missing) {
        setError("请上传" + photoLabels[missing] + "照片。");
        document.querySelector<HTMLInputElement>("#photo-" + missing + " input")?.focus();
        return;
      }
    }
    const shouldSaveInput = !review || !generate || reviewInputChanged || Boolean(reviewConsentPhotoIds);
    const validation = shouldSaveInput ? assessmentInputSchema.safeParse(data) : null;
    if (validation?.success === false) {
      const issue = validation.error.issues[0];
      const names: Partial<Record<keyof AssessmentInput, string>> = {
        ...intakeMeasurementLabels, waist_cm: "腰围", goals: "训练目标",
        diet_notes: "饮食记录", sleep_notes: "睡眠与作息记录",
        feedback: "阶段反馈", expected_at: "预计复测日期",
        review_weight_kg: "本次体重", review_waist_cm: "本次腰围",
      };
      setError("请检查" + (names[issue.path[0] as keyof AssessmentInput] ?? "录入资料") + "。");
      return;
    }
    setBusy(generate ? "generate" : "save");
    setError("");
    setNotice("");
    try {
      if (validation) {
        await send(endpoint, "PATCH", {
          ...validation.data,
          ...(review && assessment.comparison_id ? { comparison_id: assessment.comparison_id } : {}),
          ...(reviewConsentPhotoIds && validation.data.consent ? {
            confirm_review_consent: true,
            review_consent_photo_ids: reviewConsentPhotoIds,
          } : {}),
        });
        setReviewConsentPhotoIds(undefined);
      }
      if (generate) {
        const { task } = await send<{ task: AssessmentTask }>(endpoint + "/generate", "POST", { request_id: crypto.randomUUID() });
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
      if (review) {
        setData((previous) => ({ ...previous, consent: false }));
        setReviewConsentPhotoIds(undefined);
      }
      await reload();
      setNotice(photoLabels[view] + "照片已上传。" + (review && data.consent ? "请重新确认本次照片分析授权。" : ""));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  const editorError = error || (pollError ? "暂时无法刷新分析进度，正在重试。" : "");

  if (review) {
    return (
      <ReviewIntake
        studentName={student.name}
        studentId={student.id}
        backToReport={backToReport}
        assessment={assessment}
        previous={previous}
        planStage={planStage}
        pendingPlanHref={pendingPlanHref}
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
        error={editorError}
        notice={notice}
        reviewInputChanged={reviewInputChanged}
      />
    );
  }

  return (
    <AssessmentIntake
      studentName={student.name}
      studentId={student.id}
      restartFromId={restartFromId}
      backToReport={backToReport}
      defaultBackHref={student.customer_stage === "lead" ? "/workspace/leads" : "/workspace"}
      defaultBackLabel={student.customer_stage === "lead" ? "返回客户跟踪" : "返回档案列表"}
      assessment={assessment}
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
      error={editorError}
      notice={notice}
    />
  );
}
