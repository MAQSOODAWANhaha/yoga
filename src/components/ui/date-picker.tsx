"use client";

import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useMemo, useState } from "react";
import { AppSelect } from "./select";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"] as const;
const HOURS = Array.from({ length: 24 }, (_, idx) => {
  const val = String(idx).padStart(2, "0");
  return { value: val, label: `${val} 时` };
});
const MINUTES = ["00", "15", "30", "45", "59"].map((val) => ({ value: val, label: `${val} 分` }));

function pad2(num: number) {
  return String(num).padStart(2, "0");
}

function formatDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseParts(value: string, mode: "date" | "datetime") {
  const trimmed = value.trim();
  if (!trimmed) return { dateKey: "", hour: "23", minute: "59" };
  const datePart = trimmed.slice(0, 10);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : "";
  if (mode === "date") return { dateKey: validDate, hour: "00", minute: "00" };
  const timeMatch = /T(\d{2}):(\d{2})/.exec(trimmed);
  return {
    dateKey: validDate,
    hour: timeMatch ? timeMatch[1] : "23",
    minute: timeMatch ? timeMatch[2] : "59",
  };
}

function initialMonth(dateKey: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    const [y, m] = dateKey.split("-").map(Number);
    return new Date(y, m - 1, 1);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function monthGrid(monthStart: Date) {
  const year = monthStart.getFullYear();
  const month = monthStart.getMonth();
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<{ key: string; day: number; inMonth: boolean }> = [];

  for (let i = firstWeekday - 1; i >= 0; i--) {
    const d = new Date(year, month, -i);
    cells.push({ key: formatDateKey(d), day: d.getDate(), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    cells.push({ key: formatDateKey(d), day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    const extra = cells.length - (firstWeekday + daysInMonth) + 1;
    const d = new Date(year, month + 1, extra);
    cells.push({ key: formatDateKey(d), day: d.getDate(), inMonth: false });
  }
  return cells;
}

export function AppDatePicker({
  id,
  ariaLabel,
  value,
  onChange,
  mode = "date",
  placeholder,
  disabled = false,
  clearable = true,
  className = "",
}: {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  mode?: "date" | "datetime";
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { dateKey, hour, minute } = parseParts(value, mode);
  const [cursor, setCursor] = useState<Date>(() => initialMonth(dateKey));
  const todayKey = formatDateKey(new Date());
  const cells = useMemo(() => monthGrid(cursor), [cursor]);
  const minuteOptions = useMemo(() => {
    if (MINUTES.some((item) => item.value === minute)) return MINUTES;
    return [...MINUTES, { value: minute, label: `${minute} 分` }].sort((a, b) => a.value.localeCompare(b.value));
  }, [minute]);

  function commit(nextDateKey: string, nextHour = hour, nextMinute = minute) {
    if (!nextDateKey) {
      onChange("");
      return;
    }
    if (mode === "date") {
      onChange(nextDateKey);
      setOpen(false);
    } else {
      onChange(`${nextDateKey}T${nextHour}:${nextMinute}`);
    }
  }

  function pickOffsetDays(days: number) {
    const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const key = formatDateKey(target);
    setCursor(new Date(target.getFullYear(), target.getMonth(), 1));
    if (mode === "date") {
      onChange(key);
      setOpen(false);
    } else {
      onChange(`${key}T${pad2(target.getHours())}:${pad2(target.getMinutes())}`);
    }
  }

  const displayLabel = dateKey
    ? mode === "date"
      ? dateKey
      : `${dateKey} ${hour}:${minute}`
    : placeholder ?? (mode === "date" ? "选择日期" : "选择日期与时间");

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setCursor(initialMonth(dateKey));
      }}
    >
      <div className={`relative flex w-full min-w-0 items-center ${className}`}>
        <Popover.Trigger asChild>
          <button
            id={id}
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            className="flex min-h-[2.625rem] w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--field-border)] bg-white px-3 text-left transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-70"
          >
            <span className={`min-w-0 truncate tabular-nums ${dateKey ? "text-ink" : "text-outline"}`}>
              {displayLabel}
            </span>
            <Calendar size={15} className="shrink-0 text-outline" aria-hidden="true" />
          </button>
        </Popover.Trigger>
        {clearable && dateKey && !disabled && (
          <button
            type="button"
            aria-label="清除日期"
            onClick={() => onChange("")}
            className="absolute right-8 inline-flex size-6 items-center justify-center rounded-full text-outline hover:bg-surface-muted hover:text-ink"
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-[160] w-[min(18.5rem,calc(100vw-1.5rem))] rounded-[var(--radius-md)] border border-[var(--divider)] bg-white p-3 shadow-[var(--shadow-raised)] sm:p-3.5"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
              className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <strong className="font-[family-name:var(--display-font)] text-sm font-semibold text-ink tabular-nums">
              {cursor.getFullYear()} 年 {cursor.getMonth() + 1} 月
            </strong>
            <button
              type="button"
              aria-label="下个月"
              onClick={() => setCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
              className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-outline">
            {WEEKDAYS.map((day) => (
              <span key={day} className="py-1">{day}</span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const selected = cell.key === dateKey;
              const today = cell.key === todayKey;
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => commit(cell.key)}
                  className={`grid size-8 place-items-center rounded-[var(--radius-sm)] text-xs font-medium tabular-nums transition-colors sm:size-9 ${
                    selected
                      ? "bg-primary text-white"
                      : today
                        ? "bg-primary-soft text-primary"
                        : cell.inMonth
                          ? "text-ink hover:bg-surface-muted"
                          : "text-outline/55 hover:bg-surface-muted/60"
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {mode === "datetime" && (
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--divider)] pt-2.5">
              <AppSelect
                ariaLabel="小时"
                variant="compact"
                value={hour}
                options={HOURS}
                onValueChange={(nextHour) => commit(dateKey || todayKey, nextHour, minute)}
              />
              <AppSelect
                ariaLabel="分钟"
                variant="compact"
                value={minute}
                options={minuteOptions}
                onValueChange={(nextMinute) => commit(dateKey || todayKey, hour, nextMinute)}
              />
            </div>
          )}

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--divider)] pt-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => pickOffsetDays(mode === "datetime" ? 7 : 0)}
                className="rounded-full bg-surface-muted px-2.5 py-1 font-medium text-muted hover:bg-primary-soft hover:text-primary"
              >
                {mode === "datetime" ? "7 天后" : "今天"}
              </button>
              <button
                type="button"
                onClick={() => pickOffsetDays(30)}
                className="rounded-full bg-surface-muted px-2.5 py-1 font-medium text-muted hover:bg-primary-soft hover:text-primary"
              >
                30 天后
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {clearable && dateKey && (
                <button
                  type="button"
                  onClick={() => { onChange(""); setOpen(false); }}
                  className="rounded-full px-2 py-1 font-medium text-muted hover:text-error"
                >
                  清空
                </button>
              )}
              {mode === "datetime" && (
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-full bg-primary px-3 py-1 font-medium text-white hover:bg-primary-hover"
                >
                  确定
                </button>
              )}
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
