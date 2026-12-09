"use client";

import type {
  ButtonHTMLAttributes,
  ComponentProps,
  ReactNode,
} from "react";
import { Label } from "radix-ui";

export const inputClass = "ui-input";
type ButtonKind = "primary" | "secondary" | "plain";

export function buttonClass(kind: ButtonKind = "primary") {
  return `ui-button ui-button--${kind}`;
}

export function Button({
  kind = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind }) {
  return <button className={buttonClass(kind) + " " + className} type={type} {...props} />;
}

export function Input(props: ComponentProps<"input">) {
  return <input {...props} className={inputClass + " " + (props.className ?? "")} />;
}

export function Textarea(props: ComponentProps<"textarea">) {
  return <textarea rows={3} {...props} className={inputClass + " resize-y " + (props.className ?? "")} />;
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <Label.Root className="grid content-start gap-1.5 text-sm font-semibold">
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal leading-5 text-muted">{hint}</span>}
    </Label.Root>
  );
}

export function PageHeading({
  section,
  title,
  detail,
  action,
}: {
  section?: ReactNode;
  title: string;
  detail?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="ui-heading">
      {section && <div className="ui-heading__context">{section}</div>}
      <h1>{title}</h1>
      {detail && <div className="ui-heading__detail">{detail}</div>}
      {action && <div className="ui-heading__action">{action}</div>}
    </header>
  );
}

export function Panel({
  title,
  action,
  className = "",
  children,
}: {
  title?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`ui-panel ${className}`}>
      {(title || action) && (
        <header className="ui-panel__head">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Feedback({ message, tone = "error" }: { message?: string; tone?: "error" | "success" | "notice" }) {
  if (!message) return null;
  const styles = {
    error: "border-[#e3beb3] bg-[#fbefea] text-[#8d382b]",
    success: "border-line bg-pine-soft text-pine",
    notice: "border-[#e7cfc2] bg-accent-soft text-[#813d29]",
  };
  return <p role={tone === "error" ? "alert" : "status"} className={"rounded-md border px-3 py-2.5 text-sm leading-6 " + styles[tone]}>{message}</p>;
}

export function Status({ children, tone = "neutral" }: { children: ReactNode; tone?: "green" | "neutral" | "warm" }) {
  const colors = {
    neutral: "bg-[#eeeee6] text-muted",
    green: "bg-pine-soft text-pine",
    warm: "bg-accent-soft text-[#813d29]",
  };
  return <span className={"inline-flex whitespace-nowrap rounded-sm px-2 py-1 text-xs leading-4 font-semibold " + colors[tone]}>{children}</span>;
}

export function Empty({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="px-[var(--panel-pad)] py-8 md:py-10">
      <h2 className="text-base font-semibold text-pine">{title}</h2>
      {detail && <p className="mt-1.5 max-w-md text-sm leading-6 text-muted">{detail}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function DateText({ value }: { value: string | null | undefined }) {
  return value ? (
    <time className="tabular-nums" dateTime={value}>{formatDate(value)}</time>
  ) : <span>—</span>;
}

export function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T12:00:00") : date,
  );
}
