"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useStaffAccount } from "@/components/staff/account";
import { PlanEditor } from "@/components/staff/plan-editor";
import { SharePanel } from "@/components/staff/share-panel";
import { errorMessage, send } from "@/components/staff/request";
import { stageReview, useStudentDetail } from "@/components/staff/student-detail";
import { Button, Empty, Feedback, Panel, buttonClass, formatDate } from "@/components/staff/ui";

export function StudentTask({ task, planId }: { task: "plan" | "share"; planId?: string }) {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const account = useStaffAccount();
  const { detail, error, reload } = useStudentDetail(id);
  const [openingReview, setOpeningReview] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const base = `/workspace/students/${id}`;
  const title = task === "plan" ? "训练方案" : "学生分享";
  const activePlan = detail?.plans.find(({ id }) => id === planId) ?? detail?.plans[0];
  const reportHref = activePlan ? `${base}/preview?assessment=${activePlan.assessmentId}` : `${base}/preview`;
  const editable = account.role === "teacher" && detail?.student.ownerId === account.id;
  const review = task === "plan" && editable ? stageReview(detail) : undefined;
  const selectedStage = review && review.plan.id === activePlan?.id ? review : undefined;

  function openPlan(id: string) {
    router.replace(`${base}/plan?plan=${encodeURIComponent(id)}`, { scroll: false });
  }

  async function startReview() {
    setOpeningReview(true);
    setReviewError("");
    try {
      const { assessment } = await send<{ assessment: { id: string } }>(`/api/students/${id}/assessments`, "POST", { kind: "review" });
      router.push(`${base}/intake/${assessment.id}`);
    } catch (cause) {
      setReviewError(errorMessage(cause));
    } finally {
      setOpeningReview(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 break-words">
          <h1 className="text-2xl font-semibold text-[#181d1a]">{title}</h1>
          {detail && <p className="mt-1 text-sm text-[#3f4943]">{detail.student.name}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={reportHref} className={buttonClass("secondary")}><ArrowLeft size={16} aria-hidden="true" />返回体态分析报告</Link>
          {selectedStage && (selectedStage.assessment ? (
            <Link id="stage-review" className={buttonClass()} href={selectedStage.assessment.result
              ? `${base}/preview?assessment=${selectedStage.assessment.id}` : `${base}/intake/${selectedStage.assessment.id}`}>
              {selectedStage.assessment.result ? "查看本阶段复测" : "继续录入复测"}
            </Link>
          ) : <Button id="stage-review" onClick={() => void startReview()} disabled={openingReview}>
            {openingReview ? "正在准备复测…" : "开始阶段复测"}
          </Button>)}
        </div>
      </header>
      <Feedback message={error} />
      <Feedback message={reviewError} />
      {!detail && !error && <p role="status" className="text-sm">正在读取档案…</p>}
      {task === "share" && detail && <SharePanel key={id} studentId={id} share={detail.share} editable={editable} reload={reload} />}
      {task === "plan" && detail && (activePlan ? (
        <>
          {detail.plans.length > 1 && (
            <label className="flex min-w-0 flex-wrap items-center gap-2 justify-self-start text-sm font-semibold">
              <span>计划版本</span>
              <select className="min-h-11 min-w-0 max-w-full rounded-lg border border-[#bec9c2] bg-white px-3 text-base font-normal"
                value={activePlan.id} onChange={(event) => openPlan(event.target.value)}>
                {detail.plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>第 {plan.stage} 阶段 · {plan.status === "draft" ? "草案" : "已发布"} · {formatDate(plan.publishedAt ?? plan.createdAt)}</option>
                ))}
              </select>
            </label>
          )}
          <PlanEditor
            key={activePlan.id}
            plan={activePlan}
            assessment={detail.assessments.find(({ id }) => id === activePlan.assessmentId)}
            comments={detail.comments}
            editable={editable}
            reload={reload}
            onOpenPlan={openPlan}
            studentId={id}
          />
        </>
      ) : <Panel><Empty title="暂无训练方案" detail="完成一次评估后，生成的方案草案会出现在这里。" /></Panel>)}
    </div>
  );
}
