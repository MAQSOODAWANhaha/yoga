"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AssessmentEditor } from "@/components/staff/assessment-editor";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage } from "@/lib/request";
import { useStudentDetail } from "@/components/staff/student-detail";
import { Feedback } from "@/components/staff/ui";
import styles from "@/components/staff/assessment-intake.module.css";

function AssessmentRecordIntake({ id, assessmentId }: { id: string; assessmentId: string }) {
  const account = useStaffAccount();
  const router = useRouter();
  const query = useSearchParams();
  const { detail, error, reload } = useStudentDetail(id);
  const [submittedTaskId, setSubmittedTaskId] = useState<string>();
  const [pollError, setPollError] = useState("");
  const assessment = detail?.assessments.find((record) => record.id === assessmentId);
  const previous = detail?.assessments.find((record) => record.id === assessment?.comparison_id);
  const ownsRecord = account.role === "teacher" && detail?.student.owner_id === account.id;
  const locked = Boolean(assessment?.published || detail?.student.archived_at);
  const edit = query.get("edit") === "1";
  const fromReport = edit || query.get("from") === "report";
  const dossier = `/workspace/students/${id}`;
  const intake = `${dossier}/intake/${assessmentId}`;
  const reportHref = `${dossier}/preview?assessment=${assessmentId}`;
  const pendingSubmission = Boolean(submittedTaskId && assessment?.task?.id !== submittedTaskId);
  const working = pendingSubmission || assessment?.task?.status === "queued" || assessment?.task?.status === "running";
  const shouldOpenReport = Boolean(assessment?.analysis_result && !working && (!edit || locked || !ownsRecord || submittedTaskId));

  useEffect(() => {
    if (shouldOpenReport) router.replace(reportHref);
    else if (edit && working) router.replace(`${intake}?from=report`, { scroll: false });
  }, [edit, intake, reportHref, router, shouldOpenReport, working]);

  useEffect(() => {
    if (!working) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        await reload(controller.signal);
        if (!controller.signal.aborted) setPollError("");
      } catch (cause) {
        if (!controller.signal.aborted) setPollError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 2400);
      }
    }
    timer = setTimeout(poll, 1500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [reload, working]);

  if (!detail || !assessment || shouldOpenReport || !ownsRecord || locked) {
    const reason = error || (detail && !assessment ? "评估记录不存在。" :
      !shouldOpenReport && detail?.student.archived_at ? "请先恢复训练再操作评估或方案。" :
      !shouldOpenReport && assessment && (!ownsRecord || locked) ? "请由建档老师录入未发布的评估资料。" : "");
    return (
      <main className={styles.main}>
        <Link className="text-sm font-semibold text-primary" href={fromReport || shouldOpenReport ? reportHref : "/workspace"}>
          {fromReport || shouldOpenReport ? "返回评估报告" : "返回档案列表"}
        </Link>
        {reason ? <Feedback message={reason} /> : <p role="status">{shouldOpenReport ? "正在打开评估报告…" : "正在加载评估资料…"}</p>}
      </main>
    );
  }

  const published = detail.plans.find((plan) => plan.status === "published");
  const replacing = assessment.kind === "review" && detail.plans.find((plan) =>
    plan.status === "draft" && plan.stage === published?.stage);
  const pendingPlanHref = replacing ? `${dossier}/preview?assessment=${replacing.assessment_id}#report-training` : undefined;
  const restartFromId = assessment.kind === "initial" && published?.stage === 1 ? published.assessment_id : undefined;

  return (
    <AssessmentEditor key={assessment.comparison_id ?? assessment.id} assessment={assessment} previous={previous}
      planStage={published?.stage} pendingPlanHref={pendingPlanHref} restartFromId={restartFromId}
      student={detail.student} working={working}
      backToReport={fromReport} pollError={pollError} reload={reload} onQueued={(task) => setSubmittedTaskId(task.id)} />
  );
}

function IntakeRoute() {
  const { id, assessmentId } = useParams<{ id: string; assessmentId: string }>();
  return <AssessmentRecordIntake key={`${id}:${assessmentId}`} id={id} assessmentId={assessmentId} />;
}

export default function Page() {
  return <Suspense fallback={null}><IntakeRoute /></Suspense>;
}
