"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useStaffAccount } from "@/components/staff/account";
import { SharePanel } from "@/components/staff/share-panel";
import { useStudentDetail } from "@/components/staff/student-detail";
import { Feedback, buttonClass } from "@/components/staff/ui";

export function StudentTask({ task: _task = "share" }: { task?: "share" }) {
  const { id } = useParams<{ id: string }>();
  const account = useStaffAccount();
  const { detail, error, reload } = useStudentDetail(id);
  const base = `/workspace/students/${id}`;
  const activePlan = detail?.plans[0];
  const reportHref = activePlan ? `${base}/preview?assessment=${activePlan.assessmentId}` : `${base}/preview`;
  const editable = account.role === "teacher" && detail?.student.ownerId === account.id;
  void _task;

  return (
    <div className="grid min-w-0 gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 break-words">
          <h1 className="text-2xl font-semibold text-ink">学生分享</h1>
          {detail && <p className="mt-1 text-sm text-muted">{detail.student.name}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={reportHref} className={buttonClass("secondary")}><ArrowLeft size={16} aria-hidden="true" />返回体态分析报告</Link>
        </div>
      </header>
      <Feedback message={error} />
      {!detail && !error && <p role="status" className="text-sm">正在读取档案…</p>}
      {detail && <SharePanel key={id} studentId={id} share={detail.share} editable={editable} reload={reload} />}
    </div>
  );
}
