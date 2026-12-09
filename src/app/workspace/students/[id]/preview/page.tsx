"use client";

import { ArrowLeft, RefreshCw, Settings2, Share2, X } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { PublishedContent } from "@/components/student/published-content";
import { useStaffAccount } from "@/components/staff/account";
import { StudioWorkspaceBar } from "@/components/staff/studio-workspace-bar";
import { stageReview, useStudentDetail } from "@/components/staff/student-detail";
import styles from "@/components/student/report.module.css";
import { errorMessage, request } from "@/components/staff/request";
import { Feedback } from "@/components/staff/ui";
import type { StudentDetail } from "@/lib/contracts";
import type { ReportAssessment, ReportPlan, ShareView } from "@/lib/report-contracts";

function ReportActions({ dossier, assessment, plan, detail, editable }: {
  dossier: string;
  assessment?: ReportAssessment;
  plan?: ReportPlan;
  detail?: StudentDetail;
  editable: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const record = detail?.assessments.find(({ id }) => id === assessment?.id);
  const locked = record?.publication || detail?.plans.some(({ assessmentId, status }) =>
    assessmentId === record?.id && status === "published");
  const editHref = editable && record && !locked ? `${dossier}/intake/${record.id}?edit=1` : undefined;
  const stage = editable ? stageReview(detail) : undefined;
  const review = stage?.assessment;
  const reviewHref = editable && stage && (review
    ? (review.result ? `${dossier}/preview?assessment=${review.id}` : `${dossier}/intake/${review.id}`)
    : `${dossier}/plan?plan=${stage.plan.id}#stage-review`);
  const planHref = plan ? `${dossier}/plan?plan=${plan.id}` : `${dossier}/plan`;
  const close = () => dialog.current?.close();

  return (
    <>
      {editHref && <Link href={editHref} className={styles.mastAction}><RefreshCw size={16} aria-hidden="true" />重新评估</Link>}
      <button type="button" className={styles.previewBack} aria-label="档案操作" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <Settings2 size={16} aria-hidden="true" /><span>档案操作</span><span className={styles.compactBack}>后台</span>
      </button>
      <dialog ref={dialog} className={`${styles.photoDialog} ${styles.staffDialog}`} aria-labelledby="report-actions-title">
        <header>
          <h2 id="report-actions-title">档案操作</h2>
          <form method="dialog"><button type="submit" aria-label="关闭档案操作"><X size={20} aria-hidden="true" /></button></form>
        </header>
        <div className={styles.staffDialogList}>
          <Link href={planHref} onClick={close}>训练方案</Link>
          <Link href={`${dossier}/share`} onClick={close}>学生分享</Link>
          {record?.result && <Link href={`${dossier}/publication/${record.id}`} onClick={close}>发布范围与留言</Link>}
          {editHref && <Link href={editHref} onClick={close}>重新评估</Link>}
          {reviewHref && <Link href={reviewHref} onClick={close}>{review?.result ? "查看本阶段复测" : review ? "继续录入复测" : "发起阶段复测"}</Link>}
          <Link href="/workspace" onClick={close}>返回档案列表</Link>
        </div>
      </dialog>
    </>
  );
}

function ReportPreview() {
  const { id } = useParams<{ id: string }>();
  const requestedAssessment = useSearchParams().get("assessment") ?? undefined;
  const account = useStaffAccount();
  const { detail } = useStudentDetail(id);
  const [view, setView] = useState<ShareView>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void request<ShareView>(`/api/students/${id}/report-preview`, { signal: controller.signal })
      .then((report) => { if (!controller.signal.aborted) setView(report); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [id]);

  const dossier = `/workspace/students/${id}`;
  const editable = account.role === "teacher" && detail?.student.ownerId === account.id;
  const back = (
    <Link href="/workspace" className={styles.previewBack}>
      <ArrowLeft size={16} aria-hidden="true" />返回档案列表
    </Link>
  );

  if (view && !error) return (
    <PublishedContent
      key={`${id}:${requestedAssessment ?? "current"}`}
      view={view}
      initialAssessmentId={requestedAssessment}
      canPlan={account.role === "teacher"}
      previewCloseLink={<Link href="/workspace" className={styles.closeLink} aria-label="关闭"><X size={19} aria-hidden="true" /></Link>}
      previewDesktopBack={<Link href="/workspace" className={styles.mastAction}><ArrowLeft size={15} aria-hidden="true" />返回档案列表</Link>}
      previewWorkspaceBar={
        <StudioWorkspaceBar account={account} current="plan" dossier={dossier} primary action={account.role === "teacher" && (
          <Link href={`${dossier}/share`}><Share2 size={16} aria-hidden="true" />分享报告给会员</Link>
        )} />
      }
      previewActions={(assessment, plan) => <ReportActions dossier={dossier} assessment={assessment} plan={plan} detail={detail} editable={editable} />}
    />
  );
  return <div className={styles.previewLoading}>{back}{error ? <Feedback message={error} /> :
    <p role="status">正在打开报告预览…</p>}
  </div>;
}

export default function ReportPreviewPage() {
  return <Suspense fallback={<div className={styles.previewLoading}><p role="status">正在打开报告预览…</p></div>}><ReportPreview /></Suspense>;
}
