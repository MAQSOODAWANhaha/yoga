"use client";

import type {
  ButtonHTMLAttributes,
  ReactNode,
} from "react";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { Label } from "radix-ui";
import { AppDatePicker } from "@/components/ui/date-picker";
import { AppDialog, AppDrawer } from "@/components/ui/dialog";
import { AppCheckbox, AppInput, AppTextarea, type AppInputProps } from "@/components/ui/input";
import { PhotoUploadField } from "@/components/ui/photo-upload";
import { AppRadioGroup } from "@/components/ui/radio-group";
import { AppSelect } from "@/components/ui/select";

export { AppCheckbox, AppDatePicker, AppDialog, AppDrawer, AppInput, AppRadioGroup, AppSelect, AppTextarea, PhotoUploadField };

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

export function Input(props: AppInputProps) {
  return <AppInput {...props} />;
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <Label.Root className="grid content-start gap-1.5 text-sm font-medium">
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
    error: "border-error/25 bg-error-soft/50 text-on-error-soft",
    success: "border-success/25 bg-success-soft text-on-success-soft",
    notice: "border-warning/25 bg-warning-soft text-on-warning-soft",
  };
  const Icon = tone === "success" ? CircleCheck : tone === "error" ? CircleAlert : Info;
  return (
    <p key={message} role={tone === "error" ? "alert" : "status"} className={"ui-feedback flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm leading-6 " + styles[tone]}>
      <Icon size={16} aria-hidden="true" className={"mt-1 shrink-0" + (tone === "success" ? " ui-check" : "")} />
      <span className="min-w-0">{message}</span>
    </p>
  );
}

export function Status({ children, tone = "neutral" }: { children: ReactNode; tone?: "green" | "neutral" | "warm" }) {
  const colors = {
    neutral: "bg-line text-muted",
    green: "bg-success-soft text-on-success-soft",
    warm: "bg-warning-soft text-on-warning-soft",
  };
  return <span className={"inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs leading-4 font-medium " + colors[tone]}>{children}</span>;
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
