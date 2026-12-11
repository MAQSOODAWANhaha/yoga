import type { ReactNode } from "react";
import type { ReportAssessment } from "@/lib/report-contracts";
import styles from "./report.module.css";

const dateFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });
const timestampFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
export const metricFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 });

export function dateText(value: string, includeTime = false) {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return (includeTime ? timestampFormatter : dateFormatter).format(date);
}

export function isoDateText(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(date);
}

export function assessmentName(assessment: ReportAssessment) {
  if (assessment.kind === "initial") return "初次评估";
  return assessment.stage ? `第 ${assessment.stage} 阶段复测` : "阶段复测";
}

export function Chapter({
  title, tone = "green", className = "", id, label, children,
}: {
  title?: string;
  tone?: "green" | "blue" | "amber" | "lavender";
  className?: string;
  id?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={label} tabIndex={id ? -1 : undefined} data-tone={tone} className={`${styles.chapter} ${className}`}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}
