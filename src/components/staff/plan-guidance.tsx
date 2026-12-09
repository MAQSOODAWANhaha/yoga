"use client";

import { ChevronDown, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import type { PlanContent } from "@/lib/contracts";
import { Button, Field, Input, Panel, Textarea } from "./ui";
import styles from "./plan-editor.module.css";

type Nutrition = NonNullable<PlanContent["nutrition"]>;
type Meal = Nutrition["meals"][number];
type Recovery = NonNullable<PlanContent["recovery"]>;
type RecoveryStep = Recovery["steps"][number];
type Guidance = Pick<PlanContent, "nutrition" | "recovery">;

const mealTemplate: Meal = { label: "", suggestion: "", alternative: "" };
const recoveryTemplate: RecoveryStep = { label: "", action: "" };

function GuideDetails({ title, tone, children }: {
  title: string;
  tone: "nutrition" | "recovery";
  children: ReactNode;
}) {
  return (
    <details className={`${styles.guideEditor} ${tone === "recovery" ? styles.recovery : ""}`}>
      <summary><span>{title}</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <div className={styles.guideEditorBody}>{children}</div>
    </details>
  );
}

function NutritionEditor({ value, onChange }: { value?: Nutrition; onChange: (value: Nutrition | undefined) => void }) {
  if (!value) {
    return (
      <div>
        <Button kind="secondary" onClick={() => onChange({ basis: "", meals: [mealTemplate], trainingDay: "" })}>
          <Plus size={16} aria-hidden="true" /> 添加饮食建议
        </Button>
      </div>
    );
  }

  const nutrition = value;
  function updateMeal(index: number, patch: Partial<Meal>) {
    onChange({ ...nutrition, meals: nutrition.meals.map((meal, position) => position === index ? { ...meal, ...patch } : meal) });
  }

  return (
    <>
      <Field label="饮食建议依据">
        <Textarea rows={2} maxLength={600} value={nutrition.basis} onChange={(event) => onChange({ ...nutrition, basis: event.target.value })} />
      </Field>
      {nutrition.meals.map((meal, index) => (
        <fieldset key={index} className={styles.editCard}>
          <legend>餐次建议 {index + 1}</legend>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label="餐次名称">
                <Input required maxLength={60} value={meal.label} placeholder="例如早餐或课后加餐" onChange={(event) => updateMeal(index, { label: event.target.value })} />
              </Field>
            </div>
            {nutrition.meals.length > 1 && (
              <Button
                kind="plain"
                className="min-w-11 px-1"
                aria-label={`移除餐次建议 ${index + 1}`}
                onClick={() => onChange({ ...nutrition, meals: nutrition.meals.filter((_, position) => position !== index) })}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            )}
          </div>
          <Field label="搭配建议">
            <Textarea required rows={2} maxLength={600} value={meal.suggestion} onChange={(event) => updateMeal(index, { suggestion: event.target.value })} />
          </Field>
          <Field label="可替换选项">
            <Textarea rows={2} maxLength={400} value={meal.alternative} onChange={(event) => updateMeal(index, { alternative: event.target.value })} />
          </Field>
        </fieldset>
      ))}
      <div>
        <Button kind="secondary" disabled={nutrition.meals.length >= 8} onClick={() => onChange({ ...nutrition, meals: [...nutrition.meals, mealTemplate] })}>
          <Plus size={16} aria-hidden="true" /> 添加餐次建议
        </Button>
      </div>
      <Field label="训练日饮食与补水">
        <Textarea rows={2} maxLength={600} value={nutrition.trainingDay} onChange={(event) => onChange({ ...nutrition, trainingDay: event.target.value })} />
      </Field>
      <div><Button kind="plain" onClick={() => onChange(undefined)}>移除整组饮食建议</Button></div>
    </>
  );
}

function RecoveryEditor({ value, onChange }: { value?: Recovery; onChange: (value: Recovery | undefined) => void }) {
  if (!value) {
    return (
      <div>
        <Button kind="secondary" onClick={() => onChange({ basis: "", steps: [recoveryTemplate], review: "" })}>
          <Plus size={16} aria-hidden="true" /> 添加睡眠与恢复建议
        </Button>
      </div>
    );
  }

  const recovery = value;
  function updateStep(index: number, patch: Partial<RecoveryStep>) {
    onChange({ ...recovery, steps: recovery.steps.map((step, position) => position === index ? { ...step, ...patch } : step) });
  }

  return (
    <>
      <Field label="睡眠与恢复建议依据">
        <Textarea rows={2} maxLength={600} value={recovery.basis} onChange={(event) => onChange({ ...recovery, basis: event.target.value })} />
      </Field>
      {recovery.steps.map((step, index) => (
        <fieldset key={index} className={styles.editCard}>
          <legend>恢复建议 {index + 1}</legend>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label="作息或恢复重点">
                <Input required maxLength={60} value={step.label} placeholder="例如起床、睡前或练习后" onChange={(event) => updateStep(index, { label: event.target.value })} />
              </Field>
            </div>
            {recovery.steps.length > 1 && (
              <Button
                kind="plain"
                className="min-w-11 px-1"
                aria-label={`移除恢复建议 ${index + 1}`}
                onClick={() => onChange({ ...recovery, steps: recovery.steps.filter((_, position) => position !== index) })}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            )}
          </div>
          <Field label="具体做法">
            <Textarea required rows={2} maxLength={600} value={step.action} onChange={(event) => updateStep(index, { action: event.target.value })} />
          </Field>
        </fieldset>
      ))}
      <div>
        <Button kind="secondary" disabled={recovery.steps.length >= 8} onClick={() => onChange({ ...recovery, steps: [...recovery.steps, recoveryTemplate] })}>
          <Plus size={16} aria-hidden="true" /> 添加恢复建议
        </Button>
      </div>
      <Field label="如何回顾睡眠与恢复">
        <Textarea rows={2} maxLength={600} value={recovery.review} onChange={(event) => onChange({ ...recovery, review: event.target.value })} />
      </Field>
      <div><Button kind="plain" onClick={() => onChange(undefined)}>移除整组睡眠与恢复建议</Button></div>
    </>
  );
}

function GuidanceDescription({ label, text, highlight = false }: { label: string; text: string; highlight?: boolean }) {
  if (!text) return null;
  return (
    <div className={highlight ? styles.guideCallout : styles.guideRow}>
      <dt>{label}</dt>
      <dd className={styles.copy}>{text}</dd>
    </div>
  );
}

function ReadableGuidance({ nutrition, recovery }: Guidance) {
  if (!nutrition && !recovery) {
    return <Panel className={styles.folio} title="饮食与睡眠建议"><p className={styles.summary}>这版计划暂无饮食与睡眠建议。</p></Panel>;
  }

  return (
    <div className={styles.column}>
      {nutrition && (
        <section className={styles.guide}>
          <header className={styles.guideHeader}>
            <h2>饮食计划</h2>
            {nutrition.basis && <p className={styles.copy}>{nutrition.basis}</p>}
          </header>
          <dl className={styles.guideRows}>
            {nutrition.meals.map((meal, index) => (
              <div key={index} className={styles.guideRow}>
                <dt>{meal.label}</dt>
                <dd>
                  <p className={styles.copy}>{meal.suggestion}</p>
                  {meal.alternative && <p className={`${styles.guideNote} ${styles.copy}`}>可替换为 {meal.alternative}</p>}
                </dd>
              </div>
            ))}
            <GuidanceDescription label="训练日饮食与补水" text={nutrition.trainingDay} highlight />
          </dl>
        </section>
      )}
      {recovery && (
        <section className={`${styles.guide} ${styles.recovery}`}>
          <header className={styles.guideHeader}>
            <h2>睡眠与恢复</h2>
            {recovery.basis && <p className={styles.copy}>{recovery.basis}</p>}
          </header>
          <dl className={styles.guideRows}>
            {recovery.steps.map((step, index) => <GuidanceDescription key={index} label={step.label} text={step.action} />)}
            <GuidanceDescription label="阶段末回顾" text={recovery.review} highlight />
          </dl>
        </section>
      )}
    </div>
  );
}

export function PlanGuidance({ content, onChange, busy }: {
  content: Guidance;
  onChange?: (patch: Partial<Guidance>) => void;
  busy: boolean;
}) {
  const { nutrition, recovery } = content;
  if (!onChange) return <ReadableGuidance nutrition={nutrition} recovery={recovery} />;

  return (
    <Panel className={styles.folio} title="饮食与睡眠建议">
      <fieldset disabled={busy} className={styles.editBody}>
        <GuideDetails title="饮食计划与替换选项" tone="nutrition">
          <NutritionEditor value={nutrition} onChange={(value) => onChange({ nutrition: value })} />
        </GuideDetails>
        <GuideDetails title="睡眠作息与练习恢复" tone="recovery">
          <RecoveryEditor value={recovery} onChange={(value) => onChange({ recovery: value })} />
        </GuideDetails>
      </fieldset>
    </Panel>
  );
}
