"use client";

import { MessageCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import { AppTextarea } from "@/components/ui/input";
import type { Comment } from "@/lib/contracts";
import { Chapter, dateText } from "./report-format";
import styles from "./report.module.css";

export type SendComment = (targetType: Comment["target_type"], targetId: string, body: string) => Promise<string | undefined>;

export function UnifiedComments({
  comments,
  assessmentId,
  planId,
  canCommentAssessment = false,
  canCommentPlan = false,
  send,
  mode,
}: {
  comments: Comment[];
  assessmentId?: string;
  planId?: string;
  canCommentAssessment?: boolean;
  canCommentPlan?: boolean;
  send?: SendComment;
  mode: "student" | "teacher" | "readonly";
}) {
  const [body, setBody] = useState("");
  const [preferredType, setPreferredType] = useState<Comment["target_type"]>("plan");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  const targets = [
    ...(planId && (mode === "student" || canCommentPlan) ? [{ type: "plan" as const, id: planId, label: "训练方案" }] : []),
    ...(assessmentId && (mode === "student" || canCommentAssessment) ? [{ type: "assessment" as const, id: assessmentId, label: "体态评估" }] : []),
  ];
  const activeTarget = targets.find((t) => t.type === preferredType) ?? targets[0];
  const showTargetBadge = Boolean(assessmentId && planId);

  const hasCurrentScope = Boolean(assessmentId || planId);
  const thread = (hasCurrentScope
    ? comments.filter((comment) =>
        (assessmentId && comment.target_type === "assessment" && comment.target_id === assessmentId)
        || (planId && comment.target_type === "plan" && comment.target_id === planId))
    : comments
  ).sort((a, b) => a.created_at.localeCompare(b.created_at));

  const fieldId = `comment-unified-${activeTarget?.id ?? "readonly"}`;
  const canSubmit = mode !== "readonly" && Boolean(send) && Boolean(activeTarget);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!send || !activeTarget || sending || !body.trim()) return;
    setSending(true);
    setMessage(undefined);
    try {
      const error = await send(activeTarget.type, activeTarget.id, body.trim());
      if (error) {
        setMessage({ text: error, error: true });
      } else {
        setBody("");
        setMessage({ text: mode === "teacher" ? "回复已发送。" : "留言已发送。", error: false });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Chapter label="上课反馈与建议" tone="blue" className={styles.comments}>
      <div className={styles.cardHead}>
        <h2><MessageCircle size={19} strokeWidth={1.7} aria-hidden="true" />上课反馈与建议</h2>
        <span className={styles.commentRoleTag}>
          {mode === "readonly" ? "管理员只读查看" : canSubmit ? (mode === "teacher" ? "教练可直接回复" : "给教练上课建议") : "发布后开放回复"}
        </span>
      </div>

      {thread.length > 0 ? (
        <ul className={styles.thread}>
          {thread.map((comment) => {
            const authorLabel = comment.author_role === "teacher"
              ? (mode === "teacher" ? "我（教练）" : "教练")
              : (mode === "student" ? "我" : "会员");
            return (
              <li key={comment.id} data-author={comment.author_role}>
                <div>
                  <span className="inline-flex items-center gap-1.5">
                    <strong>{authorLabel}</strong>
                    {showTargetBadge && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-muted">
                        {comment.target_type === "plan" ? "训练方案" : "体态评估"}
                      </span>
                    )}
                  </span>
                  <time dateTime={comment.created_at}>{dateText(comment.created_at, true)}</time>
                </div>
                <p>{comment.body}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.pending}>暂无上课反馈与留言记录。</p>
      )}

      {canSubmit ? (
        <form onSubmit={submit}>
          {targets.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pb-1" role="group" aria-label="反馈关联对象">
              <span className="text-xs font-medium text-muted">反馈针对：</span>
              {targets.map((target) => (
                <button
                  key={target.type}
                  type="button"
                  aria-pressed={activeTarget?.type === target.type}
                  onClick={() => setPreferredType(target.type)}
                  className={
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                    (activeTarget?.type === target.type
                      ? "bg-primary-soft text-primary"
                      : "bg-surface-muted text-muted hover:text-ink")
                  }
                >
                  {target.label}
                </button>
              ))}
            </div>
          )}
          <label htmlFor={fieldId}>{mode === "teacher" ? "回复会员上课反馈或调整建议" : "写下你的问题或练习感受"}</label>
          <AppTextarea
            id={fieldId}
            required
            rows={3}
            maxLength={1000}
            value={body}
            placeholder={mode === "teacher" ? "例如：收到，下节课先减少跪姿动作，增加臀中肌激活…" : "例如：这周练习后腰部轻松了一些，但下犬式手腕略酸…"}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className={styles.formActions}>
            <button type="submit" className={styles.primaryButton} disabled={sending || !body.trim()}>
              {sending ? "正在发送" : mode === "teacher" ? "发布回复" : "发送留言"}
            </button>
            {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
          </div>
        </form>
      ) : mode === "teacher" ? (
        <p className={styles.pending}>发布后可与会员互动回复。</p>
      ) : null}
    </Chapter>
  );
}
