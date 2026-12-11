"use client";

import { FilePenLine, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { planSchema } from "@/lib/contracts";
import type { ReportPlan } from "@/lib/report-contracts";
import { Goals } from "./goals";
import { errorMessage, send } from "@/lib/request";
import { AppDatePicker, AppDrawer, AppInput, AppTextarea, Button, Feedback } from "./ui";

type DirectionDraft = {
  title: string;
  target: string;
  guidance: string;
};

type PlanDraft = {
  goals: string[];
  rationale: string;
  expected_at: string | null;
  training_directions: DirectionDraft[];
  nutrition?: NonNullable<ReportPlan["content"]["nutrition"]>;
  recovery?: NonNullable<ReportPlan["content"]["recovery"]>;
};

function buildDraft(plan: ReportPlan): PlanDraft {
  return {
    goals: [...plan.content.goals],
    rationale: plan.content.rationale ?? "",
    expected_at: plan.content.expected_at,
    training_directions: plan.content.training_directions.map((item) => ({
      title: item.title,
      target: item.target ?? "",
      guidance: item.guidance,
    })),
    nutrition: plan.content.nutrition
      ? {
          ...plan.content.nutrition,
          meals: plan.content.nutrition.meals.map((meal) => ({ ...meal })),
        }
      : undefined,
    recovery: plan.content.recovery
      ? {
          ...plan.content.recovery,
          steps: plan.content.recovery.steps.map((step) => ({ ...step })),
        }
      : undefined,
  };
}

export function PlanEditDrawer({
  open,
  onClose,
  plan,
  editable,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  plan?: ReportPlan;
  editable: boolean;
  onSaved: () => Promise<unknown>;
}) {
  return (
    <AppDrawer
      open={open && Boolean(plan)}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={plan ? `编辑第 ${plan.stage} 阶段方案草案` : "编辑训练方案草案"}
      subtitle={plan ? `当前修订版本号 r${plan.revision} · 修改训练方向、目标、饮食恢复与预计复测日期` : undefined}
      icon={<FilePenLine size={18} aria-hidden="true" />}
      maxWidthClass="sm:max-w-[42rem]"
    >
      {plan && (
        <PlanEditDrawerBody
          key={`${plan.id}:${plan.revision}`}
          plan={plan}
          editable={editable}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </AppDrawer>
  );
}

function PlanEditDrawerBody({
  plan,
  editable,
  onClose,
  onSaved,
}: {
  plan: ReportPlan;
  editable: boolean;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<PlanDraft>(() => buildDraft(plan));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function updateDirection(index: number, patch: Partial<DirectionDraft>) {
    setDraft((prev) => ({
      ...prev,
      training_directions: prev.training_directions.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    }));
    setError("");
  }

  function addDirection() {
    if (draft.training_directions.length >= 6) return;
    setDraft((prev) => ({
      ...prev,
      training_directions: [...prev.training_directions, { title: "", target: "", guidance: "" }],
    }));
  }

  function removeDirection(index: number) {
    if (draft.training_directions.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      training_directions: prev.training_directions.filter((_, idx) => idx !== index),
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || saving) return;
    setError("");

    const candidate = {
      ...plan.content,
      goals: draft.goals,
      rationale: draft.rationale.trim() || undefined,
      expected_at: draft.expected_at ? draft.expected_at : null,
      training_directions: draft.training_directions.map((item) => ({
        title: item.title.trim(),
        ...(item.target.trim() ? { target: item.target.trim() } : {}),
        guidance: item.guidance.trim(),
      })),
      ...(draft.nutrition ? {
        nutrition: {
          ...draft.nutrition,
          basis: draft.nutrition.basis.trim(),
          hydration: draft.nutrition.hydration?.trim() || undefined,
          weight_goal: draft.nutrition.weight_goal?.trim() || null,
          training_day: draft.nutrition.training_day.trim(),
          meals: draft.nutrition.meals.map((meal) => ({
            label: meal.label.trim(),
            suggestion: meal.suggestion.trim(),
            alternative: meal.alternative.trim(),
          })),
        },
      } : {}),
      ...(draft.recovery ? {
        recovery: {
          ...draft.recovery,
          basis: draft.recovery.basis.trim(),
          sleep_hours: draft.recovery.sleep_hours?.trim() || undefined,
          routine: draft.recovery.routine?.trim() || undefined,
          review: draft.recovery.review.trim(),
          steps: draft.recovery.steps.map((step) => ({
            label: step.label.trim(),
            action: step.action.trim(),
          })),
        },
      } : {}),
    };

    const parsed = planSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || "请核对必填字段与长度限制。");
      return;
    }

    setSaving(true);
    try {
      await send(`/api/plans/${plan.id}`, "PATCH", {
        revision: plan.revision,
        content: parsed.data,
      });
      await onSaved();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <section className="grid gap-4 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
        <Goals
          value={draft.goals}
          disabled={!editable || saving}
          onChange={(goals) => {
            setDraft((prev) => ({ ...prev, goals }));
            setError("");
          }}
        />

        <div className="grid gap-1.5">
          <label htmlFor="plan-draft-expected-at" className="text-xs font-medium text-ink">
            预计复测日期
          </label>
          <AppDatePicker
            id="plan-draft-expected-at"
            mode="date"
            disabled={!editable || saving}
            value={draft.expected_at ?? ""}
            placeholder="选填，点击选择日期"
            onChange={(next) => {
              setDraft((prev) => ({ ...prev, expected_at: next || null }));
              setError("");
            }}
          />
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="plan-draft-rationale" className="text-xs font-medium text-ink">
            方案总体思路
          </label>
          <AppTextarea
            id="plan-draft-rationale"
            rows={3}
            maxLength={1000}
            disabled={!editable || saving}
            value={draft.rationale}
            placeholder="说明本阶段的训练主线、优先处理方向和练习节奏"
            onChange={(event) => {
              setDraft((prev) => ({ ...prev, rationale: event.target.value }));
              setError("");
            }}
          />
        </div>
      </section>

      <section className="grid gap-3 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">训练方向建议（{draft.training_directions.length}/6）</h3>
          {editable && draft.training_directions.length < 6 && (
            <button
              type="button"
              disabled={saving}
              onClick={addDirection}
              className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary-soft px-3 text-xs font-medium text-primary hover:bg-primary hover:text-white"
            >
              <Plus size={13} aria-hidden="true" />新增方向
            </button>
          )}
        </div>
        <div className="grid gap-3">
          {draft.training_directions.map((dir, index) => (
            <div key={index} className="grid gap-2.5 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-muted/45 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-semibold text-primary">训练方向 {index + 1}</strong>
                {editable && draft.training_directions.length > 1 && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => removeDirection(index)}
                    aria-label={`移除训练方向 ${index + 1}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-error"
                  >
                    <Trash2 size={12} aria-hidden="true" />移除
                  </button>
                )}
              </div>
              <div className="grid gap-1">
                <label htmlFor={`dir-title-${index}`} className="text-xs font-medium text-ink">方向标题</label>
                <AppInput
                  id={`dir-title-${index}`}
                  required
                  maxLength={100}
                  disabled={!editable || saving}
                  value={dir.title}
                  onChange={(event) => updateDirection(index, { title: event.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor={`dir-target-${index}`} className="text-xs font-medium text-ink">改善目标（选填）</label>
                <AppInput
                  id={`dir-target-${index}`}
                  maxLength={300}
                  disabled={!editable || saving}
                  value={dir.target}
                  onChange={(event) => updateDirection(index, { target: event.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor={`dir-guidance-${index}`} className="text-xs font-medium text-ink">练习说明</label>
                <AppTextarea
                  id={`dir-guidance-${index}`}
                  required
                  rows={2}
                  maxLength={600}
                  disabled={!editable || saving}
                  value={dir.guidance}
                  onChange={(event) => updateDirection(index, { guidance: event.target.value })}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {draft.nutrition && (
        <section className="grid gap-3 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
          <h3 className="text-sm font-semibold text-ink">饮食计划建议</h3>
          <div className="grid gap-1">
            <label htmlFor="plan-nutrition-basis" className="text-xs font-medium text-ink">饮食建议依据</label>
            <AppInput
              id="plan-nutrition-basis"
              maxLength={600}
              disabled={!editable || saving}
              value={draft.nutrition.basis}
              onChange={(event) => setDraft((prev) => prev.nutrition ? ({ ...prev, nutrition: { ...prev.nutrition, basis: event.target.value } }) : prev)}
            />
          </div>
          {draft.nutrition.meals.map((meal, index) => (
            <div key={index} className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-muted/45 p-3">
              <strong className="text-xs font-semibold text-ink">{meal.label}</strong>
              <AppTextarea
                aria-label={`${meal.label}建议`}
                rows={2}
                required
                maxLength={600}
                disabled={!editable || saving}
                value={meal.suggestion}
                onChange={(event) => setDraft((prev) => prev.nutrition ? ({
                  ...prev,
                  nutrition: {
                    ...prev.nutrition,
                    meals: prev.nutrition.meals.map((m, idx) => idx === index ? { ...m, suggestion: event.target.value } : m),
                  },
                }) : prev)}
              />
              <AppInput
                aria-label={`${meal.label}替换建议`}
                maxLength={400}
                placeholder="替换建议（选填）"
                disabled={!editable || saving}
                value={meal.alternative}
                onChange={(event) => setDraft((prev) => prev.nutrition ? ({
                  ...prev,
                  nutrition: {
                    ...prev.nutrition,
                    meals: prev.nutrition.meals.map((m, idx) => idx === index ? { ...m, alternative: event.target.value } : m),
                  },
                }) : prev)}
              />
            </div>
          ))}
          <div className="grid gap-1">
            <label htmlFor="plan-nutrition-training-day" className="text-xs font-medium text-ink">训练日饮食与补水</label>
            <AppTextarea
              id="plan-nutrition-training-day"
              rows={2}
              maxLength={600}
              disabled={!editable || saving}
              value={draft.nutrition.training_day}
              onChange={(event) => setDraft((prev) => prev.nutrition ? ({ ...prev, nutrition: { ...prev.nutrition, training_day: event.target.value } }) : prev)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <label htmlFor="plan-nutrition-hydration" className="text-xs font-medium text-ink">每日饮水目标</label>
              <AppInput
                id="plan-nutrition-hydration"
                maxLength={120}
                disabled={!editable || saving}
                value={draft.nutrition.hydration ?? ""}
                onChange={(event) => setDraft((prev) => prev.nutrition ? ({ ...prev, nutrition: { ...prev.nutrition, hydration: event.target.value } }) : prev)}
              />
            </div>
            <div className="grid gap-1">
              <label htmlFor="plan-nutrition-weight-goal" className="text-xs font-medium text-ink">阶段体重目标</label>
              <AppInput
                id="plan-nutrition-weight-goal"
                maxLength={60}
                disabled={!editable || saving}
                value={draft.nutrition.weight_goal ?? ""}
                onChange={(event) => setDraft((prev) => prev.nutrition ? ({ ...prev, nutrition: { ...prev.nutrition, weight_goal: event.target.value || null } }) : prev)}
              />
            </div>
          </div>
        </section>
      )}

      {draft.recovery && (
        <section className="grid gap-3 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
          <h3 className="text-sm font-semibold text-ink">睡眠与恢复建议</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <label htmlFor="plan-recovery-hours" className="text-xs font-medium text-ink">建议睡眠时长</label>
              <AppInput
                id="plan-recovery-hours"
                maxLength={40}
                disabled={!editable || saving}
                value={draft.recovery.sleep_hours ?? ""}
                onChange={(event) => setDraft((prev) => prev.recovery ? ({ ...prev, recovery: { ...prev.recovery, sleep_hours: event.target.value } }) : prev)}
              />
            </div>
            <div className="grid gap-1">
              <label htmlFor="plan-recovery-basis" className="text-xs font-medium text-ink">恢复建议依据</label>
              <AppInput
                id="plan-recovery-basis"
                maxLength={600}
                disabled={!editable || saving}
                value={draft.recovery.basis}
                onChange={(event) => setDraft((prev) => prev.recovery ? ({ ...prev, recovery: { ...prev.recovery, basis: event.target.value } }) : prev)}
              />
            </div>
          </div>
          {draft.recovery.steps.map((step, index) => (
            <div key={index} className="grid gap-1">
              <label htmlFor={`plan-recovery-step-${index}`} className="text-xs font-medium text-ink">{step.label}</label>
              <AppTextarea
                id={`plan-recovery-step-${index}`}
                rows={2}
                required
                maxLength={600}
                disabled={!editable || saving}
                value={step.action}
                onChange={(event) => setDraft((prev) => prev.recovery ? ({
                  ...prev,
                  recovery: {
                    ...prev.recovery,
                    steps: prev.recovery.steps.map((s, idx) => idx === index ? { ...s, action: event.target.value } : s),
                  },
                }) : prev)}
              />
            </div>
          ))}
          <div className="grid gap-1">
            <label htmlFor="plan-recovery-routine" className="text-xs font-medium text-ink">睡前放松（每日必做）</label>
            <AppInput
              id="plan-recovery-routine"
              maxLength={200}
              disabled={!editable || saving}
              value={draft.recovery.routine ?? ""}
              onChange={(event) => setDraft((prev) => prev.recovery ? ({ ...prev, recovery: { ...prev.recovery, routine: event.target.value } }) : prev)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor="plan-recovery-review" className="text-xs font-medium text-ink">阶段末回顾方式</label>
            <AppTextarea
              id="plan-recovery-review"
              rows={2}
              maxLength={600}
              disabled={!editable || saving}
              value={draft.recovery.review}
              onChange={(event) => setDraft((prev) => prev.recovery ? ({ ...prev, recovery: { ...prev.recovery, review: event.target.value } }) : prev)}
            />
          </div>
        </section>
      )}

      <Feedback message={error} />

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--divider)] pt-4">
        <Button kind="secondary" disabled={saving} onClick={onClose}>取消</Button>
        {editable && (
          <Button type="submit" disabled={saving}>
            {saving ? "正在保存…" : "保存草案"}
          </Button>
        )}
      </div>
    </form>
  );
}
