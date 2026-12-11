"use client";

import { AlertTriangle, CalendarDays, MessageCircle, Star, Target } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { LotusMark } from "@/components/ui/lotus-mark";
import { PlanDiagram } from "@/components/plan-diagram";
import { AppSelect } from "@/components/ui/select";
import { postureGradeLabels } from "@/lib/contracts";
import type { Comment } from "@/lib/contracts";
import type { ReportAssessment, ReportPlan, ShareView } from "@/lib/report-contracts";
import {
  AssessmentSections,
  observationTitle,
  PhotoZoomDialog,
  type ReportPhoto,
  SeverityBadge,
} from "./assessment-pane";
import { type ReportChapter, ReportChapterNav } from "./report-chapter-nav";
import { type SendComment, UnifiedComments } from "./report-comments";
import { NutritionCard, RecoveryCard, retestBadge, RetestPlanCard } from "./report-companions";
import { CycleFeedback, CyclePublishDialog, MobileReportCycle, ReportCycle, useCyclePlanner } from "./report-cycle";
import { assessmentName, Chapter, dateText, isoDateText, metricFormatter } from "./report-format";
import L from "./report-layout.module.css";
import styles from "./report.module.css";

const REPORT_CHAPTERS: ReportChapter[] = [
  { id: "report-overview", label: "评估结论", only: "mobile", mobileOrder: 0 },
  { id: "report-highlights", label: "亮点与风险", mobileLabel: "亮点与根因", mobileOrder: 4 },
  { id: "report-metrics", label: "指标与数值对比", mobileLabel: "指标对比", mobileOrder: 2 },
  { id: "report-issues", label: "核心体态问题", mobileLabel: "体态问题", mobileOrder: 1 },
  { id: "report-photos", label: "三视角照片对比", mobileLabel: "三视角原图", mobileOrder: 3 },
  { id: "report-analysis", label: "体态链路与根因", only: "desktop" },
  { id: "report-lifestyle", label: "饮食与睡眠恢复", mobileLabel: "饮食与恢复", mobileOrder: 6 },
  { id: "report-retest", label: "照片复测计划", mobileLabel: "复测与导图", mobileOrder: 7 },
  { id: "report-mindmap", label: "行动思维导图", only: "desktop" },
  { id: "report-training", label: "训练方案与课表", mobileLabel: "训练规划", mobileOrder: 8 },
  { id: "report-comments", label: "教练评估留言", mobileLabel: "留言", mobileOrder: 9 },
];

function Section({ id, title, note, badge, hideHeaderOnMobile = false, className = "", children }: {
  id: string;
  title: string;
  note?: string;
  badge?: ReactNode;
  hideHeaderOnMobile?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} tabIndex={-1} aria-label={title} className={`${L.section} ${className}`}>
      <header className={`${L.sectionHead} ${hideHeaderOnMobile ? L.deskSectionHead : ""}`}>
        <div>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
        </div>
        {badge}
      </header>
      {children}
    </section>
  );
}

type TrainingProps = {
  plan: ReportPlan;
  source?: ReportAssessment;
  canPlan: boolean;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan) => Promise<void>;
  onEditPlan?: (plan: ReportPlan) => void;
  onRevisePlan?: (plan: ReportPlan) => Promise<string | void>;
};

function Training(props: TrainingProps) {
  return <TrainingBody key={props.plan.id} {...props} />;
}

function TrainingBody({ plan, source, canPlan, onSaveTotal, onPublishPlan, onEditPlan, onRevisePlan }: TrainingProps) {
  const { goals, rationale, training_directions: directions } = plan.content;
  const controls = { plan, canPlan, onSaveTotal, onPublishPlan, onEditPlan, onRevisePlan };
  const planner = useCyclePlanner(controls);
  return (
    <div className={styles.trainingSection}>
      <ReportCycle {...controls} planner={planner} />
      <div className={styles.trainingMobile}>
        {(plan.content.cycle || plan.content.cycle_recommendation || canPlan) ? <MobileReportCycle {...controls} planner={planner} /> : (
          <>
            <header className={styles.trainingHead}>
              <div>
                <h2><Target size={20} aria-hidden="true" />训练方向{plan.stage === 1 ? " · 适应期" : ` · 第 ${plan.stage} 阶段`}</h2>
                <p className={styles.planSource}>
                  {source && <>关联评估　{assessmentName(source)} · <time dateTime={source.created_at}>{dateText(source.created_at)}</time></>}
                </p>
              </div>
              <ul className={styles.goals} aria-label="训练目标">
                {goals.map((goal, index) => <li key={index}>{goal}</li>)}
              </ul>
            </header>
            <h3>第 {plan.stage} 阶段训练建议</h3>
            {rationale && <p className={styles.rationale}>{rationale}</p>}
            <ul className={styles.directions}>
              {directions.map(({ title, guidance, target }, index) => (
                <li key={index} className={styles.direction}>
                  <h4>{title}</h4>
                  <p>{guidance}</p>
                  {target && <p className={styles.directionTarget}><strong>改善目标</strong> {target}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <CycleFeedback planner={planner} />
      <CyclePublishDialog plan={plan} canPlan={canPlan} onPublishPlan={onPublishPlan} planner={planner} />
    </div>
  );
}

function splitSummary(text: string | null | undefined) {
  const trimmed = text?.trim() ?? "";
  if (!trimmed) return { lead: "", detail: "" };
  const match = /^(.+?[。！？])\s*(.+)$/.exec(trimmed);
  if (!match) return { lead: trimmed, detail: "" };
  return { lead: match[1].trim(), detail: match[2].trim() };
}

function ReportOverview({ assessment, plan }: { assessment: ReportAssessment; plan?: ReportPlan }) {
  const { summary, findings } = assessment;
  const { lead, detail } = splitSummary(summary.text);
  const headline = lead || summary.status || summary.priority;
  const topThree = findings.slice(0, 3);
  if (!headline && !topThree.length && !summary.grade) return null;

  const expectedAt = plan?.content.expected_at;
  const timeline = plan?.timeline;
  const recommendation = plan?.content.cycle_recommendation ?? plan?.content.cycle;
  const focus = plan?.content.focus?.trim() || plan?.content.goals.join(" · ");
  const subcopy = detail || summary.priority || summary.daily_impact || summary.status;
  const shortOutlook = summary.outlook && summary.outlook.length <= 16 ? summary.outlook : undefined;
  const starCount = findings.length > 0 && findings.length <= 2 ? 4 : 3;

  return (
    <section id="report-overview" tabIndex={-1} aria-label="核心结论总览" className={`${L.card} ${L.overview}`}>
      <div className={L.overviewMain}>
        {(summary.grade || shortOutlook) && (
          <div className={L.overviewPills}>
            {summary.grade && (
              <span className={L.gradeTag} data-grade={summary.grade}>
                <span className={L.gradeDot} aria-hidden="true" />
                <span>整体体态等级：{summary.grade} 级 · {postureGradeLabels[summary.grade]}</span>
              </span>
            )}
            <span className={L.outlookPill}>{shortOutlook ?? "系统训练可明显改善"}</span>
          </div>
        )}
        {!summary.grade && shortOutlook && (
          <div className={L.mobileOutlookRow}>
            <span className={L.outlookPill}>{shortOutlook}</span>
          </div>
        )}
        {summary.grade && (
          <div className={L.mobileGradeRow}>
            <div className={L.mobileGradeBox}>
              <span>整体体态评级</span>
              <div>
                <strong>{summary.grade} 级</strong>
                <span className={L.chip} data-tone="primary">{postureGradeLabels[summary.grade]}</span>
              </div>
            </div>
            <div className={L.mobileStarsBox}>
              <span>改善空间</span>
              <span className={L.stars} aria-label={`改善空间 ${starCount}星`}>
                {Array.from({ length: 5 }, (_, index) => (
                  <Star
                    key={index}
                    size={15}
                    data-filled={index < starCount || undefined}
                    fill={index < starCount ? "currentColor" : "none"}
                    aria-hidden="true"
                  />
                ))}
              </span>
            </div>
          </div>
        )}
        {headline && <p className={L.overviewHeadline}>{headline}</p>}
        {subcopy && subcopy !== headline && <p className={L.overviewSub}>{subcopy}</p>}
      </div>

      {topThree.length > 0 && (
        <div className={L.topIssuesWrap}>
          <span className={L.topIssuesLabel}>核心待改善问题</span>
          <ol className={L.topIssuesGrid}>
            {topThree.map((item, index) => (
              <li key={index}>
                <span className={L.topIssueRank} aria-hidden="true">{index + 1}</span>
                <strong className={L.topIssueName}>{observationTitle(item)}</strong>
                {item.measure?.startsWith("BMI") ? (
                  <span className={L.chip} data-severity={item.severity ?? undefined} data-tone={item.severity ? undefined : "outline"}>{item.measure}</span>
                ) : item.severity ? (
                  <SeverityBadge severity={item.severity} />
                ) : item.comparable === false ? (
                  <span className={L.chip} data-tone="outline">待核对</span>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      )}

      {(timeline || recommendation || focus || expectedAt) && (
        <div className={L.overviewGoalBox}>
          <span className={L.goalEyebrow}>本阶段训练目标与周期</span>
          {timeline ? (
            <strong>{timeline.total_sessions} 节 · 约 {timeline.estimated_weeks} 周（每周 {timeline.weekly_lessons} 节）</strong>
          ) : recommendation ? (
            <strong>建议 {recommendation.recommended_min}–{recommendation.recommended_max} 节（每周 {recommendation.weekly_lessons} 节）</strong>
          ) : plan ? (
            <strong>第 {plan.stage} 阶段 · 个性化训练推进</strong>
          ) : null}
          {focus && <span className={L.goalFocus}>{focus}</span>}
          {expectedAt && (
            <span className={L.checkpoint}>
              <CalendarDays size={13} aria-hidden="true" />
              预计复测：<time dateTime={expectedAt}>{isoDateText(expectedAt)}</time>
            </span>
          )}
        </div>
      )}
    </section>
  );
}

export function PublishedContent({
  view,
  initialAssessmentId,
  onComment,
  onReplyComment,
  canReplyTarget,
  readOnly = false,
  isPreview,
  previewCloseLink,
  previewMobileBack,
  previewDesktopBack,
  previewActions,
  canPlan = false,
  onSaveTotal,
  onPublishPlan,
  onEditPlan,
  onRevisePlan,
}: {
  view: ShareView;
  initialAssessmentId?: string;
  onComment?: SendComment;
  onReplyComment?: SendComment;
  canReplyTarget?: (targetType: Comment["target_type"], targetId: string) => boolean;
  readOnly?: boolean;
  isPreview?: boolean;
  previewCloseLink?: ReactNode;
  previewMobileBack?: ReactNode;
  previewDesktopBack?: ReactNode;
  previewActions?: (assessment?: ReportAssessment, plan?: ReportPlan) => ReactNode;
  canPlan?: boolean;
  onSaveTotal?: (plan: ReportPlan, total: number) => Promise<void>;
  onPublishPlan?: (plan: ReportPlan) => Promise<void>;
  onEditPlan?: (plan: ReportPlan) => void;
  onRevisePlan?: (plan: ReportPlan) => Promise<string | void>;
}) {
  const [selection, setSelection] = useState<{ assessmentId?: string; planId?: string }>({ assessmentId: initialAssessmentId });
  const [zoom, setZoom] = useState<ReportPhoto>();
  const plans = [...view.plans].sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at));
  const assessments = [...view.assessments].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const chosenPlan = plans.find((candidate) => candidate.id === selection.planId);
  const assessment = assessments.find((candidate) => candidate.id === (selection.assessmentId ?? chosenPlan?.assessment_id))
    ?? assessments[0];
  const plan = chosenPlan ?? plans.find((candidate) => candidate.assessment_id === assessment?.id) ?? plans[0];
  const activePlanId = view.plans.find(({ status }) => status === "published")?.id;
  const planSource = assessments.find((candidate) => candidate.id === plan?.assessment_id);
  const linkedPlan = assessment && planSource?.id === assessment.id ? plan : undefined;
  const preview = Boolean(isPreview);
  const Report = preview ? "article" : "main";
  const commentMode: "student" | "teacher" | "readonly" = onComment
    ? "student"
    : onReplyComment && !readOnly
      ? "teacher"
      : "readonly";
  const commentHandler = onComment ?? (!readOnly ? onReplyComment : undefined);
  const bodyMetrics = assessment?.metrics;
  const bodyLine = bodyMetrics ? [
    bodyMetrics.gender === "female" ? "女" : bodyMetrics.gender === "male" ? "男" : "",
    bodyMetrics.age != null ? `${bodyMetrics.age}岁` : "",
    bodyMetrics.height_cm !== null ? `${metricFormatter.format(bodyMetrics.height_cm)}cm` : "",
    bodyMetrics.weight_kg !== null ? `${metricFormatter.format(bodyMetrics.weight_kg)}kg` : "",
  ].filter(Boolean).join(" · ") : "";
  const showComments = Boolean(onComment || onReplyComment || readOnly)
    && (Boolean(assessment || plan) || view.comments.length > 0);
  const showPending = Boolean(assessment && preview && (assessment.summary.text || assessment.findings.length));
  const directions = linkedPlan?.content.training_directions ?? [];
  const recSource = plan?.content.cycle_recommendation ?? plan?.content.cycle;
  const recommendation = recSource
    ? recSource.recommended_min === recSource.recommended_max
      ? `${recSource.recommended_max} 节`
      : `${recSource.recommended_min}–${recSource.recommended_max} 节`
    : undefined;
  const studentRetestPending = Boolean(plan && !preview && !plan.retest_nodes.length && !plan.content.expected_at);

  return (
    <Report className={styles.report} data-preview={preview || undefined} data-report-root="">
      <header className={styles.mast} data-report-mast="">
        <div className={styles.mastInner}>
          {preview && <div className={styles.mastClose}>{previewCloseLink}</div>}
          <div className={styles.mastLeading}>
            {previewDesktopBack && <div className={styles.desktopBack}>{previewDesktopBack}</div>}
            <div className={styles.reportIdentity}>
              <span className={styles.reportIcon}><LotusMark size={22} /></span>
              <div>
                <h1>
                  {preview && <span className={`${styles.desktopTitle} ${L.mastTitle}`}>{view.name} · 体态分析报告</span>}
                  <span className={styles.standardTitle}>{preview ? `${view.name} · 评估与方案` : `体态分析报告 — ${view.name}`}</span>
                </h1>
                <p className={styles.mastMeta}>
                  {bodyLine && <span className={L.mastBody}>{bodyLine}</span>}
                  {assessment && <time dateTime={assessment.created_at}>评估日期：{isoDateText(assessment.created_at)}</time>}
                  <span className={styles.mastKind}>{assessment?.kind === "review" ? assessmentName(assessment) : "综合体态评估"}</span>
                  {preview && (
                    <span className={styles.preview}>
                      {readOnly ? "管理员只读预览" : `老师预览${plan?.status === "draft" ? " · 训练建议草案" : ""}`}
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
          {!preview && (
            <div className={styles.studentMastPill}>
              <span aria-hidden="true">{Array.from(view.name.trim())[0]}</span>
              <span>{view.name}</span>
            </div>
          )}
          {preview && previewMobileBack && <div className={styles.mastMobileBack}>{previewMobileBack}</div>}
          {preview && <div className={styles.mastActions}>{previewActions?.(assessment, plan)}</div>}
        </div>
      </header>

      <div className={styles.reportBody}>
        {(assessments.length > 1 || plans.length > 1) && (
          <div className={styles.historyBar}>
            {assessment && assessments.length > 1 && (
              <div className={styles.history}>
                <span>评估记录</span>
                <AppSelect
                  ariaLabel="评估记录"
                  variant="compact"
                  value={assessment.id}
                  onValueChange={(value) => setSelection({ assessmentId: value })}
                  options={assessments.map((record) => ({
                    value: record.id,
                    label: `${assessmentName(record)} · ${dateText(record.created_at, true)}`,
                  }))}
                />
              </div>
            )}
            {plan && plans.length > 1 && (
              <div className={styles.history}>
                <span>计划版本</span>
                <AppSelect
                  ariaLabel="计划版本"
                  variant="compact"
                  value={plan.id}
                  onValueChange={(value) => setSelection({ planId: value })}
                  options={plans.map((version, index) => ({
                    value: version.id,
                    label: `第 ${version.stage} 阶段 · ${dateText(version.published_at ?? version.created_at, true)}${version.status === "draft" ? "（草案）" : index === 0 ? "（当前）" : ""}`,
                  }))}
                />
              </div>
            )}
          </div>
        )}

        {assessment && <ReportOverview key={`${assessment.id}:overview`} assessment={assessment} plan={linkedPlan} />}
        <ReportChapterNav chapters={REPORT_CHAPTERS} />

        <div className={L.flow}>
          {assessment ? (
            <AssessmentSections
              assessment={assessment}
              directions={directions}
              showPending={showPending}
              onZoom={setZoom}
            />
          ) : (
            <Chapter className={styles.empty}>
              <p>{preview ? "该学员尚未完成体态评估，待负责教练采集并分析后可在此查看完整评估报告。" : "老师发布身体评估后，你可以在这里查看观察、指标和阶段进展。"}</p>
            </Chapter>
          )}

          {plan ? (
            <>
              <Section
                id="report-lifestyle"
                title="饮食计划与睡眠恢复"
                className={L.orderLifestyle}
              >
                <div className={L.lifestyleGrid}>
                  <NutritionCard plan={plan} />
                  <RecoveryCard plan={plan} />
                </div>
              </Section>

              <div className={`${L.pairRow} ${L.orderPair}`}>
                <Section
                  id="report-retest"
                  title="照片复测计划"
                  badge={<span className={L.sectionPill}>{retestBadge(plan, studentRetestPending)}</span>}
                >
                  <RetestPlanCard plan={plan} preview={preview} />
                </Section>

                <Section
                  id="report-mindmap"
                  title="行动思维导图"
                >
                  <div className={`${styles.card} ${L.mindmapCard}`}>
                    <PlanDiagram actionMap={plan.action_map} headless />
                  </div>
                </Section>
              </div>

              <Section
                id="report-training"
                title="训练建议与周期规划"
                badge={recSource && recommendation ? (
                  <span className={L.chip} data-tone="primary">
                    建议周期：{recommendation} · 每周 {recSource.weekly_lessons} 节
                  </span>
                ) : undefined}
                hideHeaderOnMobile
                className={L.orderTraining}
              >
                <article className={`${styles.card} ${L.trainingSection}`} data-reveal="">
                  <Training
                    plan={plan}
                    source={planSource}
                    canPlan={canPlan}
                    onSaveTotal={onSaveTotal}
                    onPublishPlan={onPublishPlan}
                    onEditPlan={onEditPlan}
                    onRevisePlan={onRevisePlan && plan.id === activePlanId ? async (target) => {
                      const nextId = await onRevisePlan(target);
                      if (typeof nextId === "string" && nextId) {
                        setSelection({ assessmentId: target.assessment_id, planId: nextId });
                      }
                    } : undefined}
                  />
                </article>
              </Section>
            </>
          ) : (
            <Chapter className={`${styles.empty} ${styles.emptyPlan}`}>
              <p>{preview ? "当前评估还没有已保存的训练方案。" : "老师发布首份训练建议后，会在这里显示。"}</p>
            </Chapter>
          )}

          {preview && assessment?.review_notes && assessment.review_notes.length > 0 && (
            <aside className={`${L.reviewAlert} ${L.orderReviewNotes}`} role="note" aria-label="待老师复核提醒">
              <div className={L.reviewAlertHead}>
                <span><AlertTriangle size={16} aria-hidden="true" />待老师复核提醒</span>
                <span className={L.reviewAlertNote}>仅内部可见</span>
              </div>
              <ul>
                {assessment.review_notes.map((note, index) => <li key={index}>{note}</li>)}
              </ul>
            </aside>
          )}

          {showComments && (
            <section id="report-comments" tabIndex={-1} className={`${L.commentsSection} ${L.orderComments}`}>
              <div className={L.commentGrid}>
                <UnifiedComments
                  key={`${assessment?.id ?? "none"}:${plan?.id ?? "none"}`}
                  comments={view.comments}
                  assessmentId={assessment?.id}
                  planId={plan?.id}
                  canCommentAssessment={assessment ? (canReplyTarget ? canReplyTarget("assessment", assessment.id) : true) : false}
                  canCommentPlan={plan ? (canReplyTarget ? canReplyTarget("plan", plan.id) : plan.status === "published") : false}
                  send={commentHandler}
                  mode={commentMode}
                />
                {onComment && (
                  <a href="#report-comments" aria-label="咨询教练" className={styles.consultation}>
                    <MessageCircle size={21} aria-hidden="true" />
                  </a>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      <PhotoZoomDialog
        assessment={assessment}
        zoom={zoom}
        onSelectPhoto={setZoom}
        onClose={() => setZoom(undefined)}
      />
    </Report>
  );
}
