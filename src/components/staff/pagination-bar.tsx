"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppSelect } from "@/components/staff/ui";
import styles from "./pagination-bar.module.css";

export const PAGE_SIZES = [10, 20, 50] as const;

function pageNumbers(current: number, total: number): (number | "ellipsis-left" | "ellipsis-right")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "ellipsis-right", total];
  if (current >= total - 3) return [1, "ellipsis-left", total - 4, total - 3, total - 2, total - 1, total];
  return [1, "ellipsis-left", current - 1, current, current + 1, "ellipsis-right", total];
}

/** 当前页不超过总页数；筛选或删除使条数变少时回到最后一页 */
export function pageSlice<T>(rows: T[], page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, totalPages);
  return { current, rows: rows.slice((current - 1) * pageSize, current * pageSize) };
}

export function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  className,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (next: number) => void;
  onPageSizeChange: (next: number) => void;
  className?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);
  return (
    <nav className={className ? `${styles.pagination} ${className}` : styles.pagination} aria-label="分页导航">
      <span className={styles.info}>显示第 {start}–{end} 条，共 {total} 条</span>
      <div className={styles.controls}>
        <AppSelect
          ariaLabel="每页显示条数"
          variant="pill"
          className={styles.pageSize}
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
          options={PAGE_SIZES.map((size) => ({ value: String(size), label: `每页 ${size} 条` }))}
        />
        <div className={styles.buttons}>
          <button type="button" className={styles.button} aria-label="上一页" disabled={current <= 1} onClick={() => onPageChange(current - 1)}>
            <ChevronLeft size={14} aria-hidden="true" />
            <span className={styles.label}>上一页</span>
          </button>
          {pageNumbers(current, totalPages).map((item) => (
            typeof item === "number" ? (
              <button
                key={item}
                type="button"
                className={styles.button}
                aria-label={`第 ${item} 页`}
                aria-current={item === current ? "page" : undefined}
                onClick={() => onPageChange(item)}
              >
                {item}
              </button>
            ) : (
              <span key={item} className={styles.ellipsis} aria-hidden="true">…</span>
            )
          ))}
          <button type="button" className={styles.button} aria-label="下一页" disabled={current >= totalPages} onClick={() => onPageChange(current + 1)}>
            <span className={styles.label}>下一页</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  );
}
