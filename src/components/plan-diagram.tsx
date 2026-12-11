"use client";

import { Network, Waypoints } from "lucide-react";
import type { ReportActionMap } from "@/lib/report-contracts";
import styles from "./plan-diagram.module.css";

const GRAPH_LABEL = "行动思维导图，包含体态矫正主线、饮食与配合、睡眠与习惯、复测与闭环";

export function PlanDiagram({ actionMap, headless = false }: {
  actionMap: ReportActionMap;
  /** 章节标题由外层报告章节提供时隐藏内嵌标题 */
  headless?: boolean;
}) {
  const { goals_text: goalsText, branches } = actionMap;

  return (
    <figure className={styles.figure}>
      {!headless && (
        <figcaption className={styles.caption}>
          <div className={styles.titleWrap}>
            <span className={styles.iconBox}><Network size={16} aria-hidden="true" /></span>
            <h2>行动思维导图</h2>
          </div>
          <span className={styles.subtitle}>四维协同闭环执行</span>
        </figcaption>
      )}

      <figure className={styles.visualGrid} aria-label={GRAPH_LABEL}>
        <div className={styles.rootColumn}>
          <div className={styles.rootNode}>
            <Waypoints size={22} aria-hidden="true" />
            <strong>体态改善总目标</strong>
            <span>{goalsText}</span>
          </div>
        </div>

        <div className={styles.branchGrid}>
          {branches.map((branch) => (
            <article key={branch.title} className={styles.branchCard} data-tone={branch.tone}>
              <header className={styles.branchHead}>
                <strong>{branch.title}</strong>
                <span className={styles.branchCount}>{branch.entries.length} 项要点</span>
              </header>
              <ul className={styles.entryList}>
                {branch.entries.map((entry, index) => (
                  <li key={`${entry.heading}-${index}`} className={styles.entryItem}>
                    <strong className={styles.entryHeading}>{entry.heading}</strong>
                    {entry.details.map((line, lineIndex) => (
                      <p key={lineIndex} className={styles.entryDetail}>{line}</p>
                    ))}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </figure>
    </figure>
  );
}
