"use client";

import { Check, ChevronDown } from "lucide-react";
import { Select } from "radix-ui";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

const EMPTY_VALUE = "__empty__";

const encode = (value: string) => (value === "" ? EMPTY_VALUE : value);
const decode = (value: string) => (value === EMPTY_VALUE ? "" : value);

// default 用于表单，不设字号，与继承字号的输入框保持一致
const triggerVariants = {
  default:
    "min-h-[2.625rem] w-full rounded-[var(--radius-sm)] border border-[var(--field-border)] bg-white px-3 text-ink",
  pill:
    "min-h-[2.375rem] rounded-[var(--radius-pill)] border border-[var(--field-border)] bg-white px-3.5 text-xs font-medium text-ink",
  compact:
    "min-h-[2.125rem] rounded-[var(--radius-sm)] border border-[var(--field-border)] bg-white px-2.5 text-xs font-medium text-ink",
} as const;

export function AppSelect({
  id,
  ariaLabel,
  ariaLabelledBy,
  value,
  onValueChange,
  options,
  placeholder = "请选择",
  disabled = false,
  variant = "default",
  portal = true,
  className = "",
}: {
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
  placeholder?: string;
  disabled?: boolean;
  variant?: keyof typeof triggerVariants;
  portal?: boolean;
  className?: string;
}) {
  const encodedValue = value === "" && !options.some((opt) => opt.value === "") ? undefined : encode(value);

  const content = (
    <Select.Content
      position="popper"
      sideOffset={6}
      className="z-[180] max-h-72 min-w-[var(--radix-select-trigger-width)] max-w-[min(92vw,24rem)] overflow-hidden rounded-[var(--radius-md)] border border-[var(--divider)] bg-white p-1 shadow-[var(--shadow-raised)]"
    >
      <Select.Viewport className="grid gap-0.5 p-0.5">
        {options.map((option) => (
          <Select.Item
            key={option.value || EMPTY_VALUE}
            value={encode(option.value)}
            disabled={option.disabled}
            className="relative flex min-h-9 cursor-pointer select-none items-center justify-between gap-2 rounded-[var(--radius-sm)] py-1.5 pl-3 pr-8 text-xs font-medium text-ink outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-primary-soft/75 data-[state=checked]:bg-primary-soft data-[state=checked]:text-primary"
          >
            <Select.ItemText>{option.label}</Select.ItemText>
            <Select.ItemIndicator className="absolute right-2.5 inline-flex items-center text-primary">
              <Check size={14} aria-hidden="true" />
            </Select.ItemIndicator>
          </Select.Item>
        ))}
      </Select.Viewport>
    </Select.Content>
  );

  return (
    <Select.Root
      value={encodedValue}
      onValueChange={(next) => onValueChange(decode(next))}
      disabled={disabled}
    >
      <Select.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={`inline-flex items-center justify-between gap-2 transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-70 data-[placeholder]:text-outline ${triggerVariants[variant]} ${className}`}
      >
        <span className="min-w-0 truncate text-left">
          <Select.Value placeholder={placeholder} />
        </span>
        <Select.Icon className="shrink-0 text-outline">
          <ChevronDown size={15} aria-hidden="true" />
        </Select.Icon>
      </Select.Trigger>
      {portal ? <Select.Portal>{content}</Select.Portal> : content}
    </Select.Root>
  );
}
