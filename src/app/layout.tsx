import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MotionProvider } from "@/components/ui/motion";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "瑜伽训练档案", template: "%s · 瑜伽训练档案" },
  description: "记录瑜伽初评、阶段训练计划和复测进展。",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        {children}
        <MotionProvider />
      </body>
    </html>
  );
}
