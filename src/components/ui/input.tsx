"use client";

import { Check, Eye, EyeOff } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useId, useState, type ComponentProps, type ReactNode } from "react";

export type AppInputProps = ComponentProps<"input"> & {
  leadingIcon?: ReactNode;
  trailing?: ReactNode;
  passwordToggle?: boolean;
  variant?: "default" | "pill";
  invalid?: boolean;
  containerClassName?: string;
};

export function AppInput({
  leadingIcon,
  trailing,
  passwordToggle = false,
  variant = "default",
  invalid,
  containerClassName = "",
  className = "",
  type = "text",
  ...props
}: AppInputProps) {
  const [visible, setVisible] = useState(false);
  const effectiveType = passwordToggle ? (visible ? "text" : "password") : type;
  const isInvalid = invalid ?? Boolean(props["aria-invalid"]);
  const baseInput =
    variant === "pill"
      ? "min-h-[2.375rem] w-full min-w-0 rounded-[var(--radius-pill)] border border-[var(--field-border)] bg-white py-1.5 text-sm text-ink placeholder:text-outline transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 focus:outline-none disabled:bg-surface-muted disabled:opacity-70"
      : "ui-input";

  const hasAdornment = Boolean(leadingIcon || trailing || passwordToggle);
  if (!hasAdornment) {
    return (
      <input
        {...props}
        type={effectiveType}
        aria-invalid={isInvalid || undefined}
        className={`${baseInput} ${variant === "pill" ? "px-3.5" : ""} ${isInvalid ? "border-error focus:border-error focus:ring-error/15" : ""} ${className}`}
      />
    );
  }

  return (
    <div className={`relative flex w-full min-w-0 items-center ${containerClassName}`}>
      {leadingIcon && (
        <span className="pointer-events-none absolute left-3 inline-flex items-center text-outline">
          {leadingIcon}
        </span>
      )}
      <input
        {...props}
        type={effectiveType}
        aria-invalid={isInvalid || undefined}
        className={`${baseInput} ${leadingIcon ? "pl-9" : variant === "pill" ? "pl-3.5" : "pl-3"} ${passwordToggle || trailing ? "pr-10" : variant === "pill" ? "pr-3.5" : "pr-3"} ${isInvalid ? "border-error focus:border-error focus:ring-error/15" : ""} ${className}`}
      />
      {passwordToggle ? (
        <button
          type="button"
          className="absolute right-2 inline-flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink"
          aria-label="显示或隐藏密码"
          aria-pressed={visible}
          onClick={() => setVisible((prev) => !prev)}
        >
          {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      ) : trailing ? (
        <span className="absolute right-2.5 inline-flex items-center">{trailing}</span>
      ) : null}
    </div>
  );
}

export function AppTextarea({ className = "", rows = 3, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      rows={rows}
      {...props}
      className={`ui-input min-h-[5.25rem] resize-y leading-6 ${className}`}
    />
  );
}

export function AppCheckbox({
  id,
  checked,
  onCheckedChange,
  disabled = false,
  required = false,
  ariaLabel,
  label,
  description,
  className = "",
  boxClassName = "",
}: {
  id?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  required?: boolean;
  ariaLabel?: string;
  label?: ReactNode;
  description?: ReactNode;
  className?: string;
  boxClassName?: string;
}) {
  const generatedId = useId();
  const resolvedId = id ?? generatedId;

  return (
    <div className={`flex items-start gap-2.5 ${className}`}>
      <Checkbox.Root
        id={resolvedId}
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        className={`mt-0.5 grid size-[1.125rem] shrink-0 place-items-center rounded-[0.375rem] border border-[var(--field-border)] bg-white text-white transition-colors focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-55 data-[state=checked]:border-primary data-[state=checked]:bg-primary ${boxClassName}`}
      >
        <Checkbox.Indicator className="grid place-items-center">
          <Check size={13} strokeWidth={2.75} aria-hidden="true" />
        </Checkbox.Indicator>
      </Checkbox.Root>
      {(label || description) && (
        <label
          htmlFor={resolvedId}
          className={`grid min-w-0 gap-0.5 select-none ${disabled ? "cursor-not-allowed opacity-65" : "cursor-pointer"}`}
        >
          {label && <span className="text-sm font-medium leading-5 text-ink">{label}</span>}
          {description && <span className="text-xs leading-5 text-muted">{description}</span>}
        </label>
      )}
    </div>
  );
}
