"use client";

import { RadioGroup } from "radix-ui";
import { useId } from "react";

export type RadioOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export function AppRadioGroup({
  ariaLabel,
  ariaLabelledBy,
  value,
  onValueChange,
  options,
  disabled = false,
  variant = "card",
  className = "",
}: {
  ariaLabel?: string;
  ariaLabelledBy?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<RadioOption>;
  disabled?: boolean;
  variant?: "card" | "pill";
  className?: string;
}) {
  const baseId = useId();

  return (
    <RadioGroup.Root
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={variant === "pill" ? `flex flex-wrap gap-2 ${className}` : `grid grid-cols-2 gap-2.5 ${className}`}
    >
      {options.map((option) => {
        const itemId = `${baseId}-${option.value}`;
        const selected = value === option.value;
        const itemDisabled = disabled || option.disabled;
        return (
          <label
            key={option.value}
            htmlFor={itemId}
            className={
              variant === "pill"
                ? `inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors select-none ${
                    itemDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${
                    selected
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-[var(--field-border)] bg-white text-muted hover:bg-surface-muted"
                  }`
                : `flex min-h-[2.625rem] items-center justify-center gap-2 rounded-[var(--radius-sm)] border px-3 py-2 text-sm font-medium transition-colors select-none ${
                    itemDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${
                    selected
                      ? "border-primary bg-primary-soft/55 text-ink"
                      : "border-[var(--field-border)] bg-white text-ink hover:bg-surface-muted/60"
                  }`
            }
          >
            <RadioGroup.Item
              id={itemId}
              value={option.value}
              disabled={itemDisabled}
              className="grid size-4 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-white transition-colors focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 data-[state=checked]:border-primary"
            >
              <RadioGroup.Indicator className="size-2 rounded-full bg-primary" />
            </RadioGroup.Item>
            <span>{option.label}</span>
          </label>
        );
      })}
    </RadioGroup.Root>
  );
}
