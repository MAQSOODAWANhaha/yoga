"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { StaffUser } from "@/lib/contracts";

export type WorkspaceBarAction = { node: ReactNode; primary?: boolean } | null;

export const AccountContext = createContext<StaffUser | null>(null);
export const ProfileMenuContext = createContext<(() => void) | null>(null);
export const WorkspaceBarActionContext = createContext<((action: WorkspaceBarAction) => void) | null>(null);

export function useStaffAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error("工作台会话尚未加载。");
  return account;
}

export function useOpenProfile() {
  return useContext(ProfileMenuContext);
}

export function useSetWorkspaceBarAction() {
  return useContext(WorkspaceBarActionContext);
}
