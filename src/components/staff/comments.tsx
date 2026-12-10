"use client";

import { useState, type FormEvent } from "react";
import type { Comment } from "@/lib/contracts";
import { errorMessage, send } from "./request";
import { Button, DateText, Feedback, Field, Panel, Textarea } from "./ui";

export function Comments({
  comments,
  targetId,
  targetType,
  studentId,
  editable,
  reload,
}: {
  comments: Comment[];
  targetId: string;
  targetType: Comment["targetType"];
  studentId: string;
  editable: boolean;
  reload: () => Promise<unknown>;
}) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const scoped = comments.filter((comment) => comment.targetId === targetId && comment.targetType === targetType)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  async function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) return;
    setSending(true);
    setError("");
    try {
      await send("/api/students/" + studentId + "/comments", "POST", { targetType, targetId, body: body.trim() });
      setBody("");
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel title="留言">
      <div className="grid min-w-0 gap-4 p-4 md:p-6">
        {scoped.length ? (
          <ul className="grid min-w-0 gap-2.5">
            {scoped.map((comment) => (
              <li key={comment.id} className="grid min-w-0 gap-1 rounded-xl border border-line bg-surface-muted p-3.5">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="rounded-full bg-secondary-soft px-2.5 py-0.5 font-medium text-on-secondary-soft">{comment.author === "teacher" ? "老师" : "学生"}</span>
                  <DateText value={comment.createdAt} />
                </p>
                <p className="max-w-[75ch] whitespace-pre-wrap text-sm leading-6 text-ink [overflow-wrap:anywhere]">{comment.body}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">这条记录暂无留言。</p>}
        {editable && (
          <form onSubmit={reply} className="grid min-w-0 gap-3 border-t border-line pt-4">
            <Field label="回复"><Textarea value={body} rows={2} maxLength={1000} required onChange={(event) => setBody(event.target.value)} /></Field>
            <Feedback message={error} />
            <div><Button type="submit" disabled={sending || !body.trim()}>{sending ? "正在发送…" : "发布回复"}</Button></div>
          </form>
        )}
      </div>
    </Panel>
  );
}
