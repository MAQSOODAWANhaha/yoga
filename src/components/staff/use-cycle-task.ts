"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CycleTask } from "@/lib/contracts";
import type { ReportPlan, ShareView } from "@/lib/report-contracts";
import { errorMessage, request, RequestError, send } from "@/lib/request";

type Submission = {
  planId: string;
  previousTaskId?: string;
  body: { request_id: string; revision: number; total_sessions: number; retry_task_id?: string };
};

type Options = {
  studentId: string;
  view?: ShareView;
  refreshReport: (signal?: AbortSignal, completed?: CycleTask) => Promise<ShareView | undefined>;
  updateTask: (task: CycleTask) => void;
  onError: (message: string) => void;
};

function cyclePath(planId: string) {
  return `/api/plans/${planId}/cycle`;
}

// Track the submission even before its acknowledgement arrives. A single
// report-level poll survives chapter switches and never initiates model calls.
export function useCycleTask({ studentId, view, refreshReport, updateTask, onError }: Options) {
  const [checking, setChecking] = useState<Submission>();
  const [resendId, setResendId] = useState<string>();
  const [pollIssue, setPollIssue] = useState<string>();
  const lifetime = useRef<AbortSignal | undefined>(undefined);
  const activePlan = view?.plans.find(({ cycle_task: task }) => task?.status === "queued" || task?.status === "running");
  const pending = checking && view?.plans.some((plan) => plan.id === checking.planId && plan.revision === checking.body.revision)
    ? checking : undefined;
  const planId = activePlan?.id ?? pending?.planId;
  const taskId = activePlan?.cycle_task?.id;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    return () => controller.abort();
  }, [studentId]);

  const accept = useCallback(async (task: CycleTask, signal?: AbortSignal) => {
    if (task.status === "succeeded") await refreshReport(signal, task);
    else updateTask(task);
    if (!signal?.aborted) {
      setChecking(undefined);
      setResendId(undefined);
      setPollIssue(undefined);
    }
  }, [refreshReport, updateTask]);

  useEffect(() => {
    if (!planId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let misses = 0;
    async function poll(path: string) {
      try {
        const { task } = await request<{ task: CycleTask | null }>(path, { signal });
        if (signal.aborted) return;
        if (taskId) {
          if (task?.id === taskId) await accept(task, signal);
          else await refreshReport(signal);
        } else if (pending) {
          // The first reads can predate the POST transaction. An older failed
          // attempt must not be interpreted as the outcome of this submission.
          if (task?.request_id === pending.body.request_id) {
            await accept(task, signal);
          } else if (task && task.id !== pending.previousTaskId && task.revision === pending.body.revision) {
            // Another tab won the race, possibly with different parameters.
            await refreshReport(signal);
            if (!signal.aborted) setChecking(undefined);
          } else if (++misses === 6) {
            // Keep checking. Only the teacher can resend, using the same id.
            setResendId(pending.body.request_id);
          }
        }
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof RequestError && [401, 403, 404].includes(cause.status)) {
          try {
            await refreshReport(signal);
            if (!signal.aborted) setChecking(undefined);
          } catch (refreshError) {
            if (!signal.aborted) onError(errorMessage(refreshError));
          }
          return;
        }
        setPollIssue(taskId);
      }
      if (!signal.aborted) timer = setTimeout(() => void poll(path), misses >= 6 ? 5000 : 1500);
    }
    timer = setTimeout(() => void poll(cyclePath(planId)), 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [planId, taskId, pending, refreshReport, accept, onError]);

  async function generateCycle(plan: ReportPlan, total: number, retryTaskId?: string) {
    const signal = lifetime.current;
    const submission = pending ?? {
      planId: plan.id, previousTaskId: plan.cycle_task?.id,
      body: { request_id: crypto.randomUUID(), revision: plan.revision, total_sessions: total, retry_task_id: retryTaskId },
    };
    if (submission.planId !== plan.id || (pending && resendId !== pending.body.request_id)) return;
    if (pending) {
      setChecking(undefined);
      setResendId(undefined);
    }
    try {
      const { task } = await send<{ task: CycleTask }>(cyclePath(plan.id), "POST", submission.body);
      if (!signal?.aborted) await accept(task, signal);
    } catch (cause) {
      if (signal?.aborted) return;
      if (cause instanceof RequestError && cause.status < 500) {
        if (cause.status === 409) {
          const report = await refreshReport(signal);
          const current = report?.plans.find((item) => item.id === plan.id);
          if (current?.cycle_task && current.cycle_task.id !== submission.previousTaskId) return;
        }
        throw cause;
      }
      setChecking(submission);
    }
  }

  const confirmation = pending && {
    planId: pending.planId,
    total: pending.body.total_sessions,
    canResend: pending.body.request_id === resendId,
  };
  return { activePlan, confirmation, pollIssue, generateCycle };
}
