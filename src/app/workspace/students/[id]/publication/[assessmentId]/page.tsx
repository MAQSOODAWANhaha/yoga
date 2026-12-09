"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useStaffAccount } from "@/components/staff/account";
import { AssessmentPublication } from "@/components/staff/assessment-publication";
import { Comments } from "@/components/staff/comments";
import { useStudentDetail } from "@/components/staff/student-detail";
import { DateText, Empty, Feedback, PageHeading, Panel, buttonClass } from "@/components/staff/ui";

export default function Page() {
  const { id, assessmentId } = useParams<{ id: string; assessmentId: string }>();
  const account = useStaffAccount();
  const { detail, error, reload } = useStudentDetail(id);
  const assessment = detail?.assessments.find((record) => record.id === assessmentId);

  if (error) return <Feedback message={error} />;
  if (!detail) return <p role="status">正在加载评估发布范围…</p>;
  if (!assessment) return <Feedback message="评估记录不存在。" />;

  const editable = account.role === "teacher" && account.id === detail.student.ownerId;
  const hasComments = detail.comments.some((comment) => comment.targetType === "assessment" && comment.targetId === assessmentId);
  const reportHref = `/workspace/students/${id}/preview?assessment=${assessmentId}`;

  return (
    <>
      <PageHeading title="发布范围与留言" detail={<>{detail.student.name} · {assessment.kind === "review" ? "阶段复测" : "初评"} · <DateText value={assessment.createdAt} /></>}
        action={assessment.result ? <Link href={reportHref} className={buttonClass("secondary")}><ArrowLeft size={16} aria-hidden="true" />返回评估报告</Link> : undefined} />
      {assessment.result ? (
        <AssessmentPublication key={assessment.task?.id ?? assessment.id} assessment={{ ...assessment, result: assessment.result }} editable={editable} reload={reload} />
      ) : <Panel><Empty title="评估尚未完成" detail="评估完成后可以核对可向学生发布的内容。" /></Panel>}
      {(assessment.publication || hasComments) && <Comments
        key={assessmentId}
        comments={detail.comments}
        targetId={assessmentId}
        targetType="assessment"
        studentId={id}
        editable={editable && Boolean(assessment.publication)}
        reload={reload}
      />}
    </>
  );
}
