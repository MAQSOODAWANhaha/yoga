"use client";

import { useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";
import { useStaffAccount } from "@/components/staff/account";
import { StudentDirectoryView } from "@/components/staff/student-directory-view";

function WorkspaceHome() {
  const account = useStaffAccount();
  const router = useRouter();

  useEffect(() => {
    if (account.role === "admin") {
      router.replace("/workspace/teachers");
    }
  }, [account.role, router]);

  if (account.role === "admin") {
    return <p role="status" className="p-6 text-sm text-muted">正在前往老师列表…</p>;
  }

  return <StudentDirectoryView />;
}

export default function WorkspacePage() {
  return <Suspense fallback={null}><WorkspaceHome /></Suspense>;
}
