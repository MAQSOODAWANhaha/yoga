"use client";

import { useCallback, useEffect, useState } from "react";
import type { StudentDetail } from "@/lib/contracts";
import { errorMessage, request } from "./request";

export function stageReview(detail?: StudentDetail) {
  if (!detail) return undefined;
  const plan = detail.plans.filter(({ status }) => status === "published").sort((a, b) =>
    b.stage - a.stage || (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt))[0];
  if (!plan) return undefined;
  return { plan, assessment: detail.assessments.find(({ kind, stage }) => kind === "review" && stage === plan.stage) };
}

export function useStudentDetail(id: string) {
  const [detail, setDetail] = useState<StudentDetail>();
  const [error, setError] = useState("");

  const reload = useCallback(async (signal?: AbortSignal) => {
    const result = await request<StudentDetail>(`/api/students/${id}`, { signal });
    if (!signal?.aborted) setDetail(result);
    return result;
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void request<StudentDetail>(`/api/students/${id}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setDetail(result); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [id]);

  return { detail: detail?.student.id === id ? detail : undefined, error, reload };
}
