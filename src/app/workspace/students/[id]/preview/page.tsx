"use client";

import { ArrowLeft, RefreshCw, Share2, X } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PublishedContent } from "@/components/student/published-content";
import { useStaffAccount } from "@/components/staff/account";
import { StudioWorkspaceBar } from "@/components/staff/studio-workspace-bar";
import styles from "@/components/student/report.module.css";
import { errorMessage, request } from "@/components/staff/request";
import { Feedback } from "@/components/staff/ui";
import type { ShareView } from "@/lib/report-contracts";

function ReportPreview() {
  const { id } = useParams<{ id: string }>();
  const requestedAssessment = useSearchParams().get("assessment") ?? undefined;
  const account = useStaffAccount();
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
  const back = (
    <Link href={dossier} className={styles.previewBack} aria-label="返回后台">
      <ArrowLeft size={16} aria-hidden="true" /> <span>返回后台</span><span className={styles.compactBack}>后台</span>
    </Link>
  );

  if (view && !error) return (
    <PublishedContent
      key={`${id}:${requestedAssessment ?? "current"}`}
      view={view}
      initialAssessmentId={requestedAssessment}
      canPlan={account.role === "teacher"}
      previewBackLink={back}
      previewCloseLink={<Link href={dossier} className={styles.closeLink} aria-label="关闭"><X size={19} aria-hidden="true" /></Link>}
      previewDesktopBack={<Link href="/workspace" className={styles.mastAction}><ArrowLeft size={15} aria-hidden="true" />返回档案列表</Link>}
      previewWorkspaceBar={
        <StudioWorkspaceBar account={account} current="plan" dossier={dossier} primary action={account.role === "teacher" && (
          <Link href={`${dossier}?section=share`}><Share2 size={16} aria-hidden="true" />分享报告给会员</Link>
        )} />
      }
      previewActions={account.role === "teacher" ? (assessment) => (
        <Link href={assessment ? `${dossier}?assessment=${encodeURIComponent(assessment.id)}#assessment-materials` : dossier} className={styles.mastAction}>
          <RefreshCw size={16} aria-hidden="true" />重新评估
        </Link>
      ) : undefined}
    />
  );
  return <div className={styles.previewLoading}>{back}{error ? <Feedback message={error} /> :
    <p role="status">正在打开报告预览…</p>}
  </div>;
}

export default function ReportPreviewPage() {
  return <Suspense fallback={<div className={styles.previewLoading}><p role="status">正在打开报告预览…</p></div>}><ReportPreview /></Suspense>;
}
