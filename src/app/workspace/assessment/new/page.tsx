"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  assessmentInputSchema, blankAssessment, photoLabels, photoViews,
  type AssessmentInput, type AssessmentTask, type CustomerStage, type Photo, type PhotoView, type Student,
} from "@/lib/contracts";
import type { LeadIntent, LeadSource } from "@/lib/leads";
import { useStaffAccount } from "@/components/staff/account";
import { AssessmentIntake } from "@/components/staff/assessment-intake";
import { errorMessage, request, send } from "@/lib/request";
import { Feedback } from "@/components/staff/ui";
import styles from "@/components/staff/assessment-intake.module.css";

type Side = NonNullable<Photo["side"]> | "";

export default function NewAssessmentPage() {
  const account = useStaffAccount();
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerStage, setCustomerStage] = useState<CustomerStage>("lead");
  const [leadSource, setLeadSource] = useState<LeadSource | "">("");
  const [leadIntent, setLeadIntent] = useState<LeadIntent>("medium");
  const [data, setData] = useState<AssessmentInput>({ ...blankAssessment });
  const [side, setSide] = useState<Side>("");
  const [files, setFiles] = useState<Partial<Record<PhotoView, File>>>({});
  const [previews, setPreviews] = useState<Partial<Record<PhotoView, string>>>({});
  const [busy, setBusy] = useState<"save" | "generate">();
  const [createdStudentId, setCreatedStudentId] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const previewsRef = useRef<Partial<Record<PhotoView, string>>>({});

  useEffect(() => {
    previewsRef.current = previews;
  }, [previews]);

  useEffect(() => {
    return () => {
      Object.values(previewsRef.current).forEach((url) => { if (url) URL.revokeObjectURL(url); });
    };
  }, []);

  if (account.role !== "teacher") {
    return (
      <div className={styles.intake}>
        <main className={styles.main}>
          <Feedback message="管理员账号仅支持只读查看全馆档案与系统配置，新建体态评估需由老师账号发起。" />
          <div>
            <Link className={styles.secondary} href="/workspace/students">返回全馆学生档案</Link>
          </div>
        </main>
      </div>
    );
  }

  const virtualPhotos: Photo[] = photoViews.flatMap((view) => {
    if (!files[view]) return [];
    return [{
      id: `local-${view}`,
      view,
      side: view === "side" ? (side || null) : null,
      created_at: new Date().toISOString(),
    }];
  });
  const progress = assessmentIntakeProgress("initial", data, virtualPhotos);

  function update<K extends keyof AssessmentInput>(field: K, value: AssessmentInput[K]) {
    setData((prev) => ({ ...prev, [field]: value }));
    setNotice("");
  }

  function handleUpload(view: PhotoView, file: File) {
    setError("");
    setNotice("");
    setFiles((prev) => ({ ...prev, [view]: file }));
    setPreviews((prev) => {
      if (prev[view]) URL.revokeObjectURL(prev[view]);
      return { ...prev, [view]: URL.createObjectURL(file) };
    });
  }

  function handleRemoveLocalPhoto(view: PhotoView) {
    setError("");
    setNotice("");
    setFiles((prev) => {
      const next = { ...prev };
      delete next[view];
      return next;
    });
    setPreviews((prev) => {
      if (prev[view]) URL.revokeObjectURL(prev[view]);
      const next = { ...prev };
      delete next[view];
      return next;
    });
  }

  function reset() {
    setName("");
    setPhone("");
    setCustomerStage("lead");
    setLeadSource("");
    setLeadIntent("medium");
    setData({ ...blankAssessment });
    setSide("");
    Object.values(previews).forEach((url) => { if (url) URL.revokeObjectURL(url); });
    setFiles({});
    setPreviews({});
    setError("");
    setNotice("已清空录入表单，请重新填写或选择照片。");
  }

  async function save(generate: boolean) {
    if (busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("请填写会员姓名。");
      return;
    }

    if (generate && !progress.ready) {
      if (progress.missing_measurements.length) {
        setError("请填写" + progress.missing_measurements.map((field) => intakeMeasurementLabels[field]).join("、") + "。");
        return;
      }
      if (progress.needs_goal) {
        setError("请选至少一个训练目标。");
        document.querySelector<HTMLButtonElement>("#assessment-goals button")?.focus();
        return;
      }
      if (progress.needs_consent) {
        setError("请确认学生已同意照片用于 AI 评估。");
        return;
      }
      const [missing] = progress.missing_views;
      if (missing) {
        setError(missing === "side" && files.side && !side
          ? "上传侧面照片前，请选择所拍侧别。"
          : `请上传${photoLabels[missing]}照片。`);
        document.querySelector<HTMLInputElement>("#photo-" + missing + " input")?.focus();
        return;
      }
    }

    if (files.side && !side) {
      setError("已选择侧面照片，请先选择所拍侧别。");
      return;
    }

    const validation = assessmentInputSchema.safeParse(data);
    if (!validation.success) {
      const issue = validation.error.issues[0];
      const names: Partial<Record<keyof AssessmentInput, string>> = {
        ...intakeMeasurementLabels, waist_cm: "腰围", goals: "训练目标",
        diet_notes: "饮食记录", sleep_notes: "睡眠与作息记录",
        feedback: "评估备注", expected_at: "预计复测日期",
      };
      setError("请检查" + (names[issue.path[0] as keyof AssessmentInput] ?? "录入资料") + "。");
      return;
    }

    setBusy(generate ? "generate" : "save");
    setError("");
    setNotice("");

    let studentId = createdStudentId;
    let assessmentId: string | undefined;

    try {
      if (!studentId) {
        const trimmedPhone = phone.trim();
        const { student } = await send<{ student: Student }>("/api/students", "POST", {
          name: trimmedName,
          ...(trimmedPhone ? { phone: trimmedPhone } : {}),
          customer_stage: customerStage,
          ...(customerStage === "lead" ? {
            source: leadSource || null,
            intent_level: leadIntent,
          } : {}),
        });
        studentId = student.id;
        setCreatedStudentId(studentId);
        if (customerStage === "lead") {
          window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
        }
      }

      const { assessment } = await send<{ assessment: { id: string } }>(`/api/students/${studentId}/assessments`, "POST", {
        kind: "initial",
      });
      assessmentId = assessment.id;

      await send(`/api/assessments/${assessmentId}`, "PATCH", validation.data);

      for (const view of photoViews) {
        const file = files[view];
        if (!file) continue;
        const form = new FormData();
        form.append("file", file);
        form.append("view", view);
        if (view === "side") form.append("side", side);
        await request(`/api/assessments/${assessmentId}/photos`, { method: "POST", body: form });
      }

      if (generate) {
        await send<{ task: AssessmentTask }>(`/api/assessments/${assessmentId}/generate`, "POST", {
          request_id: crypto.randomUUID(),
        });
      }

      router.push(`/workspace/students/${studentId}/intake/${assessmentId}`);
    } catch (cause) {
      if (studentId && assessmentId) {
        setError(`${errorMessage(cause)}（已为您创建档案，正在跳转继续处理…）`);
        router.push(`/workspace/students/${studentId}/intake/${assessmentId}`);
      } else {
        setError(errorMessage(cause));
      }
      setBusy(undefined);
    }
  }

  return (
    <AssessmentIntake
      studentName={name}
      editableName
      onNameChange={setName}
      phone={phone}
      onPhoneChange={setPhone}
      customerStage={customerStage}
      onCustomerStageChange={setCustomerStage}
      leadSource={leadSource}
      onLeadSourceChange={setLeadSource}
      leadIntent={leadIntent}
      onLeadIntentChange={setLeadIntent}
      defaultBackHref={customerStage === "lead" ? "/workspace/leads" : "/workspace"}
      defaultBackLabel={customerStage === "lead" ? "返回客户跟踪" : "返回档案列表"}
      backToReport={false}
      assessment={{ id: "new", analysis_result: null, task: null }}
      data={data}
      photos={[]}
      localPreviews={previews}
      progress={progress}
      side={side}
      setSide={setSide}
      update={update}
      save={(generate) => void save(generate)}
      upload={handleUpload}
      onRemoveLocalPhoto={handleRemoveLocalPhoto}
      reset={reset}
      disabled={Boolean(busy)}
      working={false}
      busy={busy}
      error={error}
      notice={notice}
    />
  );
}
