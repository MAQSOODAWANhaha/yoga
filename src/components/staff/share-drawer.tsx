"use client";

import { Eye, Link2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Assessment, Share } from "@/lib/contracts";
import { AssessmentPublication } from "./assessment-publication";
import { SharePanel } from "./share-panel";

export function ShareDrawer({
  open,
  onClose,
  studentId,
  studentName,
  share,
  assessment,
  editable,
  reload,
}: {
  open: boolean;
  onClose: () => void;
  studentId: string;
  studentName: string;
  share: Share | null;
  assessment?: Assessment;
  editable: boolean;
  reload: () => Promise<unknown>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"share" | "scope">("share");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="share-drawer-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-[34rem] border-l border-line bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/50 max-sm:mt-auto max-sm:h-auto max-sm:max-h-[90dvh] max-sm:rounded-t-2xl max-sm:border-l-0 max-sm:border-t"
    >
      <div className="flex h-full flex-col overflow-hidden">
        <header className="flex items-center justify-between gap-3 border-b border-line bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="share-drawer-title" className="text-base font-medium text-ink">
              分享报告与可见范围
            </h2>
            <p className="truncate text-xs text-muted">{studentName}</p>
          </div>
          <button
            type="button"
            aria-label="关闭分享设置"
            onClick={onClose}
            className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="flex gap-2 border-b border-[var(--divider)] bg-white px-5 py-2.5" role="tablist" aria-label="分享设置分页">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "share"}
            onClick={() => setTab("share")}
            className={"inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors " +
              (tab === "share" ? "bg-primary-soft text-primary" : "text-muted hover:bg-surface-muted hover:text-ink")}
          >
            <Link2 size={14} aria-hidden="true" />
            链接与访问码
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "scope"}
            onClick={() => setTab("scope")}
            className={"inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors " +
              (tab === "scope" ? "bg-primary-soft text-primary" : "text-muted hover:bg-surface-muted hover:text-ink")}
          >
            <Eye size={14} aria-hidden="true" />
            学生可见范围
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {tab === "share" ? (
            <SharePanel key={studentId} studentId={studentId} share={share} editable={editable} reload={reload} />
          ) : assessment?.result ? (
            <AssessmentPublication
              key={assessment.task?.id ?? assessment.id}
              assessment={{ ...assessment, result: assessment.result }}
              editable={editable}
              reload={reload}
            />
          ) : (
            <div className="rounded-2xl border border-line bg-white p-5 text-sm text-muted">
              当前评估尚未生成结果，完成 AI 体态评估后即可配置学生可见字段。
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
