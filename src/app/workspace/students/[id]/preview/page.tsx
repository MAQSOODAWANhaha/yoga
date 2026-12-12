"use client";

import { ArrowLeft, MessageCircle, RefreshCw, Share2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { PublishedContent } from "@/components/student/published-content";
import { useSetWorkspaceBarAction, useStaffAccount } from "@/components/staff/account";
import { PlanEditDrawer } from "@/components/staff/plan-edit-drawer";
import { ShareDrawer } from "@/components/staff/share-drawer";
import { stageReview, useStudentDetail } from "@/components/staff/student-detail";
import styles from "@/components/student/report.module.css";
import { hasReviewInput } from "@/lib/assessment-intake";
import { errorMessage, request, send } from "@/lib/request";
import { Feedback } from "@/components/staff/ui";
import type { Comment, StudentDetail } from "@/lib/contracts";
import type { ReportAssessment, ReportPlan, ShareView } from "@/lib/report-contracts";

function ReportContextActions({ studentId, dossier, assessment, detail, editable, commentCount }: {
  studentId: string;
  dossier: string;
  assessment?: ReportAssessment;
  detail?: StudentDetail;
  editable: boolean;
  commentCount: number;
}) {
  const router = useRouter();
  const [starting, setStarting] = useState<"initial" | "review">();
  const [reviewError, setReviewError] = useState("");
  const feedbackLink = (!editable || commentCount > 0) ? (
    <a href="#report-comments" className={styles.mastAction}>
      <MessageCircle size={15} aria-hidden="true" />上课反馈（{commentCount}）
    </a>
  ) : null;
  if (!editable || detail?.student.archived_at) return feedbackLink;

  const record = detail?.assessments.find(({ id }) => id === assessment?.id);
  const replacing = record?.published && detail?.plans.some((plan) => plan.status === "draft" && plan.assessment_id === record.id);
  const editHref = record && !record.published ? `${dossier}/intake/${record.id}?edit=1` : undefined;
  const stage = stageReview(detail, record?.id);
  const pendingInitial = detail?.assessments.find((item) => item.kind === "initial" && !item.published);
  const review = stage?.assessment;
  const reviewStarted = review && (review.photos.length || review.task || review.analysis_result
    || hasReviewInput(review.input_data, record?.input_data.discomfort));
  const canRestart = stage && record?.kind === "initial" && !replacing && !review?.analysis_result
    && review?.task?.status !== "queued" && review?.task?.status !== "running";
  const reviewHref = review
    ? (review.analysis_result ? `${dossier}/preview?assessment=${review.id}` : `${dossier}/intake/${review.id}`)
    : undefined;

  async function startAssessment(kind: "initial" | "review") {
    setStarting(kind);
    setReviewError("");
    try {
      const { assessment: created } = await send<{ assessment: { id: string } }>(`/api/students/${studentId}/assessments`, "POST",
        kind === "initial" ? { kind, restart_from_id: record?.id } : { kind });
      router.push(`${dossier}/intake/${created.id}`);
    } catch (cause) {
      setReviewError(errorMessage(cause));
    } finally {
      setStarting(undefined);
    }
  }

  return (
    <>
      {reviewError && <span role="alert" className="text-xs font-semibold text-error">{reviewError}</span>}
      {feedbackLink}
      {canRestart && (pendingInitial?.analysis_result ? (
        <Link href={`${dossier}/preview?assessment=${pendingInitial.id}`} className={styles.mastAction} data-intake="">查看初评草案</Link>
      ) : (
        <button type="button" className={styles.mastAction} data-intake="" disabled={!!starting} onClick={() => void startAssessment("initial")}>
          <RefreshCw size={15} aria-hidden="true" />{starting === "initial" ? "准备中…" : pendingInitial ? "继续初评" : "重新初评"}
        </button>
      ))}
      {editHref ? (
        <Link href={editHref} className={styles.mastAction} data-intake=""><RefreshCw size={15} aria-hidden="true" />重新评估</Link>
      ) : replacing ? (
        <a href="#report-training" className={styles.mastAction}>查看待发布方案</a>
      ) : reviewHref && reviewStarted ? (
        <Link href={reviewHref} className={styles.mastAction} data-intake=""><RefreshCw size={15} aria-hidden="true" />{review?.analysis_result ? "查看复测" : "继续复测"}</Link>
      ) : stage && !pendingInitial?.analysis_result && (
        <button type="button" className={styles.mastAction} data-intake="" disabled={!!starting} onClick={() => void startAssessment("review")}>
          <RefreshCw size={15} aria-hidden="true" />{starting === "review" ? "准备中…" : "发起复评"}
        </button>
      )}
    </>
  );
}

function ReportPreview() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const account = useStaffAccount();
  const { detail, error: detailError, reload } = useStudentDetail(id);
  const [viewState, setViewState] = useState<{ studentId: string; report: ShareView }>();
  const view = viewState?.studentId === id ? viewState.report : undefined;
  const [error, setError] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string>();

  const loadReport = useCallback(async (signal?: AbortSignal) => {
    const report = await request<ShareView>(`/api/students/${id}/report-preview`, { signal });
    if (!signal?.aborted) setViewState({ studentId: id, report });
    return report;
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void request<ShareView>(`/api/students/${id}/report-preview`, { signal: controller.signal })
      .then((report) => {
        if (!controller.signal.aborted) setViewState({ studentId: id, report });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [id]);

  const isAdmin = account.role === "admin";
  const backHref = isAdmin ? "/workspace/students" : "/workspace";
  const dossier = `/workspace/students/${id}`;
  const editable = account.role === "teacher" && detail?.student.owner_id === account.id;
  const canTrain = editable && !detail?.student.archived_at;
  const ready = Boolean(view && !error && (detail || detailError));
  const setBarAction = useSetWorkspaceBarAction();

  useEffect(() => {
    if (!setBarAction) return;
    if (!editable || !ready) {
      setBarAction(null);
      return;
    }
    setBarAction({
      primary: true,
      node: (
        <button type="button" onClick={() => setShareOpen(true)}>
          <Share2 size={16} aria-hidden="true" />分享报告给会员
        </button>
      ),
    });
    return () => setBarAction(null);
  }, [editable, ready, setBarAction]);

  async function savePlanTotal(plan: ReportPlan, total: number) {
    await send(`/api/plans/${plan.id}/cycle`, "POST", { revision: plan.revision, total_sessions: total });
    await Promise.all([loadReport(), reload()]);
  }

  async function publishReportPlan(plan: ReportPlan) {
    await send(`/api/plans/${plan.id}/publish`, "POST", { revision: plan.revision });
    await Promise.all([loadReport(), reload()]);
  }

  async function replyComment(targetType: Comment["target_type"], targetId: string, body: string) {
    try {
      await send(`/api/students/${id}/comments`, "POST", { target_type: targetType, target_id: targetId, body });
      await Promise.all([loadReport(), reload()]);
      return undefined;
    } catch (cause) {
      return errorMessage(cause);
    }
  }

  const editingPlan = editingPlanId
    ? view?.plans.find((item) => item.id === editingPlanId && item.status === "draft" && !item.needs_regeneration)
    : undefined;

  const back = (
    <Link href={backHref} className={styles.previewBack}>
      <ArrowLeft size={16} aria-hidden="true" />返回档案列表
    </Link>
  );

  if (ready && view) {
    const feedback = params.get("feedback") === "latest" ? view.comments.at(-1) : undefined;
    const requestedAssessment = params.get("assessment") ?? (feedback?.target_type === "plan"
      ? view.plans.find((plan) => plan.id === feedback.target_id)?.assessment_id
      : feedback?.target_id);
    return (
      <>
        <PublishedContent
          key={`${id}:${requestedAssessment ?? "current"}`}
          view={view}
          initialAssessmentId={requestedAssessment}
          canPlan={canTrain}
          readOnly={isAdmin}
          isPreview
          onSaveTotal={canTrain ? savePlanTotal : undefined}
          onPublishPlan={canTrain ? publishReportPlan : undefined}
          onEditPlan={canTrain ? (target) => setEditingPlanId(target.id) : undefined}
          onReplyComment={editable ? replyComment : undefined}
          canReplyTarget={(targetType, targetId) => targetType === "plan"
            ? detail?.plans.find((item) => item.id === targetId)?.status === "published"
            : Boolean(detail?.assessments.find((item) => item.id === targetId)?.published)}
          previewCloseLink={<Link href={backHref} className={styles.closeLink} aria-label="返回档案"><ArrowLeft size={19} aria-hidden="true" /></Link>}
          previewMobileBack={editable ? (
            <button type="button" className={styles.mobileBack} onClick={() => setShareOpen(true)}>
              <Share2 size={14} aria-hidden="true" />分享
            </button>
          ) : (
            <Link href={backHref} className={styles.mobileBack}><ArrowLeft size={14} aria-hidden="true" />档案</Link>
          )}
          previewDesktopBack={<Link href={backHref} className={styles.mastAction}><ArrowLeft size={15} aria-hidden="true" />返回档案列表</Link>}
          previewActions={(assessment, commentCount) => (
            <ReportContextActions
              studentId={id}
              dossier={dossier}
              assessment={assessment}
              detail={detail}
              editable={editable}
              commentCount={commentCount}
            />
          )}
        />
        {detail && editable && (
          <ShareDrawer
            open={shareOpen}
            onClose={() => setShareOpen(false)}
            studentId={id}
            studentName={detail.student.name}
            share={detail.share}
            editable={editable}
            reload={async () => {
              await Promise.all([loadReport(), reload()]);
            }}
          />
        )}
        {canTrain && (
          <PlanEditDrawer
            open={Boolean(editingPlan)}
            onClose={() => setEditingPlanId(undefined)}
            plan={editingPlan}
            editable={editable}
            onSaved={async () => {
              await Promise.all([loadReport(), reload()]);
            }}
          />
        )}
      </>
    );
  }
  return (
    <div className={styles.previewLoading}>
      <div className="flex flex-wrap items-center justify-between gap-2">{back}</div>
      {error ? (
        <Feedback message={error} />
      ) : (
        <div className="grid gap-4" role="status" aria-label="正在打开报告预览">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="h-64 rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] p-5 lg:col-span-6">
              <div className="h-5 w-24 ui-skeleton" />
              <div className="mt-4 h-12 ui-skeleton" />
              <div className="mt-3 h-12 ui-skeleton" />
            </div>
            <div className="h-64 rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] p-5 lg:col-span-6">
              <div className="h-5 w-32 ui-skeleton" />
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="h-24 ui-skeleton" />
                <div className="h-24 ui-skeleton" />
              </div>
            </div>
          </div>
          <p className="text-sm text-meta">正在打开报告预览…</p>
        </div>
      )}
    </div>
  );
}

export default function ReportPreviewPage() {
  return <Suspense fallback={<div className={styles.previewLoading}><p role="status">正在打开报告预览…</p></div>}><ReportPreview /></Suspense>;
}
