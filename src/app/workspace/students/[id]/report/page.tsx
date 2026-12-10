"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

function RedirectToPreview() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const query = params.toString();

  useEffect(() => {
    router.replace(`/workspace/students/${id}/preview${query ? `?${query}` : ""}`);
  }, [id, query, router]);

  return <p role="status" className="p-6 text-sm text-muted">正在打开体态分析报告…</p>;
}

export default function StudentReportRedirectPage() {
  return <Suspense fallback={null}><RedirectToPreview /></Suspense>;
}
