"use client";

import { useEffect, useState, type FormEvent } from "react";
import { CourseLessons } from "@/components/course-lessons";
import type { Plan, ScheduleTask } from "@/lib/contracts";
import { errorMessage, request, RequestError, send } from "./request";
import { Button, Feedback, Field, Input, Panel, Status } from "./ui";
import styles from "./plan-editor.module.css";

function isPending(task: ScheduleTask | null | undefined) {
  return task?.status === "queued" || task?.status === "running";
}

export function CourseSchedule({ plan, writable, editing, busy, reload, onGeneratedRevision }: {
  plan: Plan;
  writable: boolean;
  editing: boolean;
  busy: boolean;
  reload: () => Promise<unknown>;
  onGeneratedRevision: (revision: number) => void;
}) {
  const [countInput, setCountInput] = useState<string>();
  const [task, setTask] = useState<ScheduleTask | null>();
  const [submitting, setSubmitting] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const endpoint = `/api/plans/${plan.id}/schedule`;
  const lessons = plan.content.schedule ?? [];
  const lessonCount = countInput ?? String(task?.lessonCount ?? (lessons.length || 4));
  const awaitingResult = task?.status === "succeeded" && task.planRevision >= plan.revision;
  const disabled = editing || busy || submitting || task === undefined || isPending(task) || awaitingResult;

  useEffect(() => {
    if (!writable) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      try {
        const { task: latest } = await request<{ task: ScheduleTask | null }>(endpoint, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setTask(latest);
        setStatusError("");
        if (latest?.status === "succeeded") {
          onGeneratedRevision(latest.planRevision + 1);
          if (latest.planRevision >= plan.revision) await reload();
        }
        if (!controller.signal.aborted && isPending(latest)) timer = setTimeout(check, 2000);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setStatusError(errorMessage(cause));
        const retryable = !(cause instanceof RequestError) || cause.status === 429 || cause.status >= 500;
        if (retryable) timer = setTimeout(check, 3000);
      }
    }

    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, writable, plan.revision, reload, onGeneratedRevision, refreshAttempt]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!writable || disabled) return;
    const count = Number(lessonCount);
    if (!Number.isInteger(count) || count < 1 || count > 24) {
      setRequestError("请输入 1–24 节课。");
      return;
    }
    setSubmitting(true);
    setRequestError("");
    try {
      const { task: requested } = await send<{ task: ScheduleTask }>(endpoint, "POST", {
        revision: plan.revision,
        lessonCount: count,
        requestId: crypto.randomUUID(),
      });
      setTask(requested);
    } catch (cause) {
      setRequestError(errorMessage(cause));
      if (cause instanceof RequestError && cause.status === 409) {
        try {
          await reload();
        } catch (refreshError) {
          setStatusError(errorMessage(refreshError));
        }
      }
    } finally {
      setSubmitting(false);
      setRefreshAttempt((current) => current + 1);
    }
  }

  if (!writable && !lessons.length) return null;

  const progress = task === undefined && !statusError ? "正在读取排课状态…"
    : task?.status === "queued" ? "排课任务已排队"
    : task?.status === "running" ? `正在安排 ${task.lessonCount} 节课…`
      : awaitingResult ? "正在读取生成的排课…" : "";
  const failure = !submitting && task?.status === "failed" ? task.error ?? "排课生成失败，请重试。" : "";

  return (
    <Panel
      className={styles.schedulePanel}
      title="详细排课"
      action={lessons.length > 0 ? <Status tone="green">共 {lessons.length} 节课</Status> : <Status>可选</Status>}
    >
      <div className={styles.scheduleBody}>
        {writable && (
          <form className={styles.scheduleForm} onSubmit={generate}>
            <div className={styles.schedulePrompt}>
              <p>{editing ? "保存草案后，可按更新后的建议生成排课。" : "确认训练、饮食与作息建议后，选择课次，生成每节的动作、训练量与替换练习。"}</p>
              {!editing && (
                <div className={styles.scheduleControls}>
                  <div className={styles.scheduleCount}>
                    <Field label="排课课次">
                      <Input type="number" inputMode="numeric" min={1} max={24} step={1} required disabled={disabled} value={lessonCount}
                        onChange={(event) => setCountInput(event.target.value)} />
                    </Field>
                  </div>
                  <Button type="submit" disabled={disabled}>
                    {submitting ? "正在提交…" : lessons.length || failure ? "重新生成详细排课" : "生成详细排课"}
                  </Button>
                </div>
              )}
            </div>
            {progress && <p role="status" className={styles.scheduleStatus}>{progress}</p>}
            {task?.status === "succeeded" && !awaitingResult && lessons.length > 0 && (
              <p role="status" className="sr-only">详细排课已生成，共 {lessons.length} 节课。</p>
            )}
            <Feedback message={requestError || statusError || failure} />
            {statusError && <div><Button kind="secondary" onClick={() => setRefreshAttempt((current) => current + 1)}>刷新排课状态</Button></div>}
          </form>
        )}
        {lessons.length > 0 && <CourseLessons lessons={lessons} />}
      </div>
    </Panel>
  );
}
