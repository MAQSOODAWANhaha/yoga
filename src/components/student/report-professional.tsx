import { ClipboardCheck, Dumbbell, Goal, ScanLine } from "lucide-react";
import type { ReactNode } from "react";
import { bodyRegionLabels, bodyRegions, photoLabels, photoViews, regionStatusLabels, regionStatuses } from "@/lib/contracts";
import type { BodyRegion } from "@/lib/contracts";
import { regionScores } from "@/lib/region-scores";
import type { ReportAssessment } from "@/lib/report-contracts";
import { FoldSection, FoldTitle } from "./report-fold";
import L from "./report-layout.module.css";
import P from "./report-professional.module.css";

function Head({ id, fold, icon, title, note, right }: { id: string; fold: string; icon: ReactNode; title: string; note?: string; right?: ReactNode }) {
  return (
    <header className={L.sectionHead}>
      <div>
        <h2 id={id} className={P.title}><FoldTitle id={fold}>{icon}{title}</FoldTitle></h2>
        {note && <p>{note}</p>}
      </div>
      {right}
    </header>
  );
}

export function RegionSection({ assessment }: { assessment: ReportAssessment }) {
  const checks = assessment.region_checks ?? [];
  if (!checks.length) return null;
  const scores = regionScores(checks);
  const views = photoViews.filter((view) => checks.some((check) => check.view === view));
  const sideOf = (view: typeof photoViews[number]) => {
    const side = assessment.photos.find((photo) => photo.view === view)?.side;
    return side === "left" ? "（左）" : side === "right" ? "（右）" : "";
  };
  return (
    <FoldSection id="report-regions" tabIndex={-1} aria-labelledby="report-regions-title" className={`${L.section} ${L.orderRegions}`}>
      <Head
        id="report-regions-title"
        fold="report-regions"
        icon={<ScanLine size={19} aria-hidden="true" />}
        title="三视角逐区体态检查"
        note="按头颈、肩带、脊柱躯干、骨盆、下肢逐区查看，遮挡部位由老师首课现场确认。"
      />
      <div className={P.regionGrid}>
        <article className={L.card} aria-label="分区体态评分">
          <div className={L.cardTop}>
            <h3>分区体态评分</h3>
            <span className={L.sectionAsideText}>5 分为理想排列</span>
          </div>
          <ul className={P.scoreList}>
            {scores.map(({ region, score, note }) => (
              <li key={region}>
                <strong>{bodyRegionLabels[region]}</strong>
                <span className={P.scoreTrack} aria-hidden="true">
                  <span className={P.scoreFill} data-level={score === null ? "unknown" : score >= 4.8 ? "good" : score >= 3 ? "mild" : "marked"} style={{ width: `${(score ?? 0) * 20}%` }} />
                </span>
                <span className={P.scoreValue}>{score === null ? "待测" : score.toFixed(1)}</span>
                <span className={P.scoreNote}>{note}</span>
              </li>
            ))}
          </ul>
        </article>
        <div className={P.viewGrid} data-count={views.length}>
          {views.map((view) => (
            <article key={view} className={`${L.card} ${P.viewCard}`}>
              <h3>{photoLabels[view]}{sideOf(view)}</h3>
              <ul className={P.checkRows}>
                {bodyRegions.flatMap((region: BodyRegion) => checks.filter((check) => check.view === view && check.region === region)).map((check) => (
                  <li key={check.region} data-status={check.status}>
                    <span className={P.regionName}>{bodyRegionLabels[check.region]}</span>
                    <span className={P.statusDot} aria-label={regionStatusLabels[check.status]} role="img" />
                    <span>{check.text}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
      <ul className={P.legend} aria-label="状态图例">
        {regionStatuses.map((status) => <li key={status} data-status={status}><span className={P.statusDot} aria-hidden="true" />{regionStatusLabels[status]}</li>)}
      </ul>
    </FoldSection>
  );
}

export function PatternsSection({ assessment }: { assessment: ReportAssessment }) {
  const patterns = assessment.muscle_patterns ?? [];
  const tests = assessment.screening_tests ?? [];
  const goals = assessment.goal_advice ?? [];
  if (!patterns.length && !tests.length && !goals.length) return null;
  return (
    <FoldSection id="report-patterns" tabIndex={-1} aria-labelledby="report-patterns-title" className={`${L.section} ${L.orderPatterns}`}>
      <Head
        id="report-patterns-title"
        fold="report-patterns"
        icon={<Dumbbell size={19} aria-hidden="true" />}
        title="肌肉平衡与首课测试"
        note="肌肉推测来自体态与反馈的常见关联，需要首课测试确认，测试结果作为复测基线。"
      />
      {(patterns.length > 0 || tests.length > 0) && (
        <div className={P.pairGrid} data-single={!patterns.length || !tests.length || undefined}>
          {patterns.length > 0 && (
            <article className={L.card} aria-label="肌肉平衡推测">
              <div className={L.cardTop}>
                <h3>肌肉平衡推测</h3>
                <span className={L.chip} data-tone="outline">常见关联 · 待现场测试</span>
              </div>
              <div className={P.patternList}>
                {patterns.map((pattern) => (
                  <div key={pattern.title} className={P.pattern}>
                    <strong>{pattern.title}</strong>
                    <div className={P.muscles}>
                      <p data-kind="tight"><span>可能偏紧</span>{pattern.likely_tight}</p>
                      <p data-kind="weak"><span>可能需加强</span>{pattern.likely_weak}</p>
                    </div>
                    <p className={P.meta}>依据：{pattern.basis}</p>
                    <p className={P.meta}>确认方法：{pattern.confirm_test}</p>
                  </div>
                ))}
              </div>
            </article>
          )}
          {tests.length > 0 && (
            <article className={L.card} aria-label="首课功能测试">
              <div className={L.cardTop}>
                <h3><ClipboardCheck size={16} aria-hidden="true" className={P.inlineIcon} />首课功能测试</h3>
                <span className={L.sectionAsideText}>老师现场记录</span>
              </div>
              <ol className={P.testList}>
                {tests.map((test, index) => (
                  <li key={test.name}>
                    <span className={P.testNo} aria-hidden="true">{index + 1}</span>
                    <div>
                      <strong>{test.name}</strong>
                      <p>{test.purpose}</p>
                      <p className={P.meta}>{test.observe}</p>
                    </div>
                    <span className={P.record}>{test.record}</span>
                  </li>
                ))}
              </ol>
            </article>
          )}
        </div>
      )}
      {goals.length > 0 && (
        <article className={L.card} aria-label="目标专项建议">
          <div className={L.cardTop}>
            <h3><Goal size={16} aria-hidden="true" className={P.inlineIcon} />目标专项建议</h3>
          </div>
          <ul className={P.goalGrid} data-count={goals.length}>
            {goals.map((item) => (
              <li key={`${item.goal}:${item.title}`}>
                <span className={P.goalTag}>{item.goal}</span>
                <strong>{item.title}</strong>
                <p>{item.text}</p>
              </li>
            ))}
          </ul>
        </article>
      )}
    </FoldSection>
  );
}
