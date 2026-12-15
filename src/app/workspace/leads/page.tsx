"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { LeadDirectoryView } from "@/components/staff/lead-directory-view";

function LeadsWithSearchKey() {
  const params = useSearchParams();
  return <LeadDirectoryView key={params.toString()} />;
}

export default function WorkspaceLeadsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted" role="status">正在加载客户跟踪…</div>}>
      <LeadsWithSearchKey />
    </Suspense>
  );
}
