"use client";

import { ChevronDown } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import F from "./report-fold.module.css";

type FoldState = { enabled: boolean; openId: string | null; toggle: (id: string) => void };

const FoldContext = createContext<FoldState>({ enabled: false, openId: null, toggle: () => {} });

/**
 * 会员手机端把次要章节折叠成一行标题，一次只展开一个。
 * 未启用时（桌面、老师预览）章节照常完整显示。
 */
export function ReportFoldProvider({ enabled, initialOpen, children }: { enabled: boolean; initialOpen: string; children: ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(initialOpen);
  const toggle = useCallback((id: string) => {
    setOpenId((current) => {
      const next = current === id ? null : id;
      if (next) {
        // 上方章节收起后页面会跳动，展开后把当前章节标题带回视口顶部
        requestAnimationFrame(() => document.getElementById(next)?.scrollIntoView({
          block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        }));
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ enabled, openId, toggle }), [enabled, openId, toggle]);
  return <FoldContext.Provider value={value}>{children}</FoldContext.Provider>;
}

/** 章节容器的折叠属性：放到 section 上，收起时只显示标题 */
export function useFoldSection(id: string) {
  const { enabled, openId } = useContext(FoldContext);
  return { "data-fold": enabled ? (openId === id ? "open" : "closed") : undefined } as const;
}

/** 章节标题：启用折叠时变成展开按钮，否则原样输出 */
export function FoldTitle({ id, children }: { id: string; children: ReactNode }) {
  const { enabled, openId, toggle } = useContext(FoldContext);
  if (!enabled) return <>{children}</>;
  const open = openId === id;
  return (
    <button type="button" className={F.toggle} aria-expanded={open} aria-controls={id} onClick={() => toggle(id)}>
      <span className={F.label}>{children}</span>
      <ChevronDown size={18} aria-hidden="true" className={F.chevron} />
    </button>
  );
}

/** 可折叠的报告章节 */
export function FoldSection({ id, ...props }: ComponentProps<"section"> & { id: string }) {
  return <section id={id} {...props} {...useFoldSection(id)} />;
}

export function useFoldEnabled() {
  return useContext(FoldContext).enabled;
}
