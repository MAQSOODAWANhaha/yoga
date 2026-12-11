import { CheckCircle2, Moon, Utensils } from "lucide-react";
import type { ReactNode } from "react";
import type { ReportPlan } from "@/lib/report-contracts";
import { isoDateText } from "./report-format";
import L from "./report-layout.module.css";
import styles from "./report.module.css";

function CompanionHead({ icon, tone, title, pill, pillTone }: {
  icon: ReactNode;
  tone: string;
  title: string;
  pill?: string;
  pillTone?: string;
}) {
  return (
    <header className={styles.companionHead}>
      <div className={styles.companionTitle}>
        <span className={styles.companionIcon} data-tone={tone}>{icon}</span>
        <h3>{title}</h3>
      </div>
      {pill && <span className={styles.companionPill} data-tone={pillTone ?? tone}>{pill}</span>}
    </header>
  );
}

const kcalFormatter = new Intl.NumberFormat("en-US");
const macroTones = ["primary", "secondary", "tertiary"];

export function NutritionCard({ plan }: { plan: ReportPlan }) {
  const { nutrition } = plan.content;
  const icon = <Utensils size={17} aria-hidden="true" />;
  if (!nutrition) {
    return (
      <section id="report-food" tabIndex={-1} className={`${styles.card} ${styles.companionCard} ${L.dietCard} ${L.orderFood}`} data-reveal="">
        <CompanionHead icon={icon} tone="secondary" title="饮食计划" />
        <p className={styles.pending}>这版计划暂无饮食建议。</p>
      </section>
    );
  }
  const basisText = nutrition.basis?.trim() ?? "";
  const kcal = nutrition.daily_kcal;
  const macros = nutrition.macros ?? [];
  const hydration = nutrition.hydration?.trim();
  const weightGoal = nutrition.weight_goal?.trim();
  const pill = kcal ? `目标 ${kcalFormatter.format(kcal)} kcal / 天` : basisText && basisText.length <= 16 ? basisText : basisText ? "膳食搭配建议" : undefined;
  const fullBasis = !kcal && basisText.length > 16 ? basisText : "";
  const hasFoot = Boolean(hydration || weightGoal);
  return (
    <section id="report-food" tabIndex={-1} className={`${styles.card} ${styles.companionCard} ${L.dietCard} ${L.orderFood}`} data-reveal="">
      <div className={styles.companionTop}>
        <CompanionHead icon={icon} tone="secondary" title="饮食计划" pill={pill} pillTone={kcal ? "primary" : "secondary"} />
        {fullBasis && <p className={styles.companionBasis}>{fullBasis}</p>}
        {macros.length > 0 && (
          <ul className={L.macroGrid} aria-label="三大营养素供能占比">
            {macros.map(({ label, percent, note }, index) => (
              <li key={index}>
                <strong data-tone={macroTones[index % macroTones.length]}>{percent}% {label}</strong>
                <span>{note}</span>
              </li>
            ))}
          </ul>
        )}
        <ul className={styles.mealList}>
          {nutrition.meals.map((meal, index) => (
            <li key={index}>
              <span className={styles.mealTag}>{meal.label}</span>
              <div className={styles.mealCopy}>
                <span>{meal.suggestion}</span>
                {meal.alternative && <small>替换建议：{meal.alternative}</small>}
              </div>
            </li>
          ))}
          {hasFoot && nutrition.training_day && (
            <li>
              <span className={styles.mealTag}>训练日</span>
              <div className={styles.mealCopy}><span>{nutrition.training_day}</span></div>
            </li>
          )}
        </ul>
      </div>
      {hasFoot ? (
        <div className={L.companionFoot}>
          <span>{hydration}</span>
          {weightGoal && <strong>{weightGoal}</strong>}
        </div>
      ) : nutrition.training_day && (
        <div className={styles.companionCallout} data-tone="secondary">
          <span>{nutrition.training_day}</span>
          <strong>训练日配合</strong>
        </div>
      )}
    </section>
  );
}

export function RecoveryCard({ plan }: { plan: ReportPlan }) {
  const { recovery } = plan.content;
  const icon = <Moon size={17} aria-hidden="true" />;
  if (!recovery) {
    return (
      <section id="report-rest" tabIndex={-1} className={`${styles.card} ${styles.companionCard} ${L.recoveryCard} ${L.orderRest}`} data-reveal="">
        <CompanionHead icon={icon} tone="primary" title="睡眠与恢复" />
        <p className={styles.pending}>这版计划暂无睡眠与恢复建议。</p>
      </section>
    );
  }
  const positions = recovery.positions ?? [];
  const tiles = positions.length
    ? positions.map(({ title, text }) => ({ title, text }))
    : recovery.steps.slice(0, 2).map(({ label, action }) => ({ title: label, text: action }));
  const checklist = positions.length ? recovery.steps : recovery.steps.slice(2);
  const routine = recovery.routine?.trim();
  const sleepHours = recovery.sleep_hours?.trim();
  const basisText = recovery.basis?.trim() ?? "";
  const pill = sleepHours ? `建议 ${sleepHours}` : basisText && basisText.length <= 16 ? basisText : basisText ? "作息恢复建议" : undefined;
  const fullBasis = !sleepHours && basisText.length > 16 ? basisText : "";
  return (
    <section id="report-rest" tabIndex={-1} className={`${styles.card} ${styles.companionCard} ${L.recoveryCard} ${L.orderRest}`} data-reveal="">
      <div className={styles.companionTop}>
        <CompanionHead icon={icon} tone="primary" title="睡眠与恢复" pill={pill} pillTone="neutral" />
        {fullBasis && <p className={styles.companionBasis}>{fullBasis}</p>}
        {tiles.length > 0 && (
          <div className={styles.recoveryGrid}>
            {tiles.map((tile, index) => (
              <div key={index} className={styles.recoveryBox}>
                <strong data-tone={index === 0 ? "primary" : "secondary"}>{tile.title}</strong>
                <p>{tile.text}</p>
              </div>
            ))}
          </div>
        )}
        {(checklist.length > 0 || (routine && recovery.review)) && (
          <ul className={styles.recoveryChecklist}>
            {checklist.map((step, index) => (
              <li key={index}>
                <CheckCircle2 size={15} aria-hidden="true" />
                <span><strong>{step.label}：</strong>{step.action}</span>
              </li>
            ))}
            {routine && recovery.review && (
              <li>
                <CheckCircle2 size={15} aria-hidden="true" />
                <span><strong>阶段末回顾：</strong>{recovery.review}</span>
              </li>
            )}
          </ul>
        )}
      </div>
      {routine ? (
        <div className={L.companionFoot}>
          <span>{routine}</span>
          <strong>每日必做</strong>
        </div>
      ) : recovery.review && (
        <div className={styles.companionCallout} data-tone="neutral">
          <span>{recovery.review}</span>
          <strong>阶段末回顾</strong>
        </div>
      )}
    </section>
  );
}

export function retestBadge(plan: ReportPlan, studentPending = false) {
  if (studentPending) return "未发布";
  const count = plan.retest_nodes.length;
  if (plan.content.expected_at) return `预计 ${isoDateText(plan.content.expected_at)}`;
  return count ? `共 ${count} 次` : "三视角复拍";
}

export function RetestPlanCard({ plan, preview }: { plan: ReportPlan; preview: boolean }) {
  const displayNodes = plan.retest_nodes;
  const studentPending = !preview && !displayNodes.length && !plan.content.expected_at;
  if (studentPending) {
    return (
      <div className={`${styles.card} ${L.retestCard}`}>
        <div className={styles.retestNode}>
          <div>
            <strong data-tone="primary">等待老师发布复测计划</strong>
            <p>该章节暂未确定阶段复测课次，教练确认复测节点后将自动同步展示。</p>
          </div>
          <span className={styles.retestBadge} data-tone="primary">未发布</span>
        </div>
      </div>
    );
  }
  return (
    <div className={`${styles.card} ${L.retestCard}`}>
      <div className={styles.retestList} data-count={Math.max(1, displayNodes.length)}>
        {displayNodes.length > 0 ? (
          displayNodes.map((node, index) => (
            <div key={index} className={styles.retestNode}>
              <div>
                <strong data-tone={node.tone}>{node.title}</strong>
                <p>{node.detail}</p>
              </div>
              <span className={styles.retestBadge} data-tone={node.tone}>{node.badge}</span>
            </div>
          ))
        ) : (
          <div className={styles.retestNode}>
            <div>
              <strong data-tone="primary">下阶段复拍安排</strong>
              <p>下次拍摄正面、背面和侧面站姿照，尽量沿用原机位和站姿，便于逐视角对比改善。</p>
            </div>
            <span className={styles.retestBadge} data-tone="secondary">三视角</span>
          </div>
        )}
      </div>
    </div>
  );
}
