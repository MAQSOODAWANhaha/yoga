import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { WorkspaceShell } from "@/components/staff/workspace-shell";
import { readStaff } from "@/server/auth";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const headerStore = await headers();
  const account = await readStaff(headerStore);
  if (!account) {
    const requested = headerStore.get("x-yoga-next") ?? "";
    const target = requested && requested !== "/workspace" && requested.startsWith("/workspace")
      ? `/login?next=${encodeURIComponent(requested)}`
      : "/login";
    redirect(target);
  }
  return <WorkspaceShell account={account}>{children}</WorkspaceShell>;
}
