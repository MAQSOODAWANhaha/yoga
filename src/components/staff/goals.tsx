"use client";

import { Check, Plus } from "lucide-react";
import { useState } from "react";
import { defaultGoals } from "@/lib/contracts";
import { Button, Input } from "./ui";

export function Goals({ value, onChange, disabled = false }: {
  value: string[];
  onChange?: (goals: string[]) => void;
  disabled?: boolean;
}) {
  const [custom, setCustom] = useState("");
  const choices = disabled ? value : Array.from(new Set([...defaultGoals, ...value]));

  function add() {
    const goal = custom.trim();
    if (goal && value.length < 12 && !value.includes(goal)) {
      onChange?.([...value, goal]);
      setCustom("");
    }
  }

  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-2">
      <legend className="text-xs font-medium leading-5 text-ink">训练目标{!disabled && "（可多选）"}</legend>
      <div className="flex flex-wrap gap-2">
        {choices.map((goal) => {
          const selected = value.includes(goal);
          return (
            <button
              type="button"
              key={goal}
              aria-pressed={selected}
              onClick={() => onChange?.(selected ? value.filter((item) => item !== goal) : [...value, goal])}
              disabled={disabled || (!selected && value.length >= 12)}
              className={"inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border px-3 py-1 text-left text-xs font-medium [overflow-wrap:anywhere] transition-colors focus-visible:outline-2 " +
                (selected ? "border-primary bg-secondary-soft/60 text-on-secondary-soft" : "border-border bg-white text-muted hover:bg-surface-muted")}
            >
              {selected && <Check size={14} aria-hidden="true" />}
              {goal}
            </button>
          );
        })}
        {disabled && choices.length === 0 && <span className="text-xs text-muted">未填写</span>}
      </div>
      {!disabled && (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Input
            aria-label="自定义训练目标"
            placeholder="输入自定义训练目标"
            maxLength={100}
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }}
          />
          <Button kind="secondary" onClick={add} disabled={!custom.trim() || value.includes(custom.trim()) || value.length >= 12}>
            <Plus size={16} aria-hidden="true" /> 添加目标
          </Button>
        </div>
      )}
    </fieldset>
  );
}
