"use client";

import { createContext, useContext } from "react";
import type { StaffUser } from "@/lib/contracts";

export const AccountContext = createContext<StaffUser | null>(null);

export function useStaffAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error("工作台会话尚未加载。");
  return account;
}
