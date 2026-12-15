"use client";

import { AlertTriangle, CalendarDays, ChevronDown, MessageCircle } from "lucide-react";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { LotusMark } from "@/components/ui/lotus-mark";
import { PlanDiagram } from "@/components/plan-diagram";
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
import { type ReportChapter, ReportChapterNav, useDesktop } from "./report-chapter-nav";
import { FoldSection, FoldTitle, ReportFoldProvider, useFoldEnabled } from "./report-fold";
import { HistoryPicker, ProgressHero } from "./report-member";
import { type SendComment, UnifiedComments } from "./report-comments";
import { NutritionCard, RecoveryCard, retestBadge, RetestPlanCard } from "./report-companions";
import { ReportCycle, type CycleConfirmation } from "./report-cycle";
import { assessmentName, Chapter, isoDateText, metricFormatter } from "./report-format";
import L from "./report-layout.module.css";
import styles from "./report.module.css";

const REPORT_CHAPTERS: ReportChapter[] = [
  { id: "report-overview", label: "评估结论", only: "mobile", mobileOrder: 0 },
  { id: "report-highlights", label: "亮点与风险", mobileLabel: "亮点与提醒", mobileOrder: 5 },
  { id: "report-metrics", label: "指标与数值对比", mobileLabel: "指标对比", mobileOrder: 3 },
  { id: "report-issues", label: "核心体态问题", mobileLabel: "体态问题", mobileOrder: 1 },
  { id: "report-regions", label: "逐区体态检查", mobileLabel: "逐区检查", mobileOrder: 2 },
  { id: "report-photos", label: "三视角照片对比", mobileLabel: "三视角原图", mobileOrder: 4 },
  { id: "report-analysis", label: "体态关联与可能因素", only: "desktop" },
  { id: "report-patterns", label: "肌肉平衡与首课测试", mobileLabel: "肌肉与测试", mobileOrder: 6 },
  { id: "report-lifestyle", label: "饮食与睡眠恢复", mobileLabel: "饮食与恢复", mobileOrder: 7 },
  { id: "report-retest", label: "照片复测计划", mobileLabel: "复测与导图", mobileOrder: 8 },
  { id: "report-mindmap", label: "行动思维导图", only: "desktop" },
  { id: "report-training", label: "训练方案与课表", mobileLabel: "训练规划", mobileOrder: 9 },
  { id: "report-comments", label: "教练评估留言", mobileLabel: "留言", mobileOrder: 10 },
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
  const folding = useFoldEnabled();
  return (
    <FoldSection id={id} tabIndex={-1} aria-label={title} className={`${L.section} ${className}`}>
      <header className={`${L.sectionHead} ${hideHeaderOnMobile && !folding ? L.deskSectionHead : ""}`}>
        <div>
          <h2><FoldTitle id={id}>{title}</FoldTitle></h2>
          {note && <p>{note}</p>}
        </div>
        {badge}
      </header>
      {children}
    </FoldSection>
  );
}

function overviewCopy({ summary, analysis }: ReportAssessment, findings: ReportAssessment["findings"]) {
  const text = summary.text?.trim() ?? "";
  const [lead = "", ...rest] = text.split(/(?<=[。！？])\s*|\n+/u);
  const detail = rest.join("");
  // Older summaries often open with a long account of the photo session.
  // Keep complete finding titles and sentences rather than cutting off a qualification.
  const topics = findings.map(observationTitle).filter((title) => title.length <= 15).slice(0, 2);
  const shortLead = lead.length <= 32 && lead;
  const headline = shortLead || topics.join("、") || analysis?.priorities?.[0]?.title
    || (summary.status && summary.status.length <= 32 && summary.status) || "本次评估重点";
  const subcopy = [detail, summary.priority, analysis?.priorities?.[0]?.note, summary.daily_impact]
    .find((line) => line && line !== headline && line.length <= 48);
  const fullText = headline === lead && (!detail || subcopy === detail) ? "" : text;
  return { headline, subcopy, fullText };
}

function ReportOverview({ assessment, plan, showGoal = true, showTopIssues = true }: {
  assessment: ReportAssessment; plan?: ReportPlan; showGoal?: boolean; showTopIssues?: boolean;
}) {
  const { summary, findings } = assessment;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const topThree = findings.filter((item) => item.comparable !== false).slice(0, 3);
  if (!summary.text && !summary.status && !summary.priority && !topThree.length && !summary.grade) return null;
  const { headline, subcopy, fullText } = overviewCopy(assessment, topThree);

  const expectedAt = plan?.needs_regeneration ? undefined : plan?.content.expected_at;
  const timeline = plan?.timeline;
  const recommendation = plan?.content.cycle_recommendation ?? plan?.content.cycle;
  const focus = plan?.content.focus?.trim() || plan?.content.goals.join(" · ");
  const outlook = summary.outlook?.trim();
  const longOutlook = outlook && outlook.length > 16;
  const detailRows = [
    { label: "评估摘要", text: fullText },
    { label: "站姿观察", text: summary.status },
    { label: "优先方向", text: summary.priority },
    { label: "改善展望", text: longOutlook ? outlook : undefined },
  ].filter(({ text }) => text && text !== headline && text !== subcopy);

  return (
    <section id="report-overview" tabIndex={-1} aria-label="核心结论总览" className={`${L.card} ${L.overview}`}>
      <div className={L.overviewMain}>
        <div className={L.overviewPills}>
          <span className={L.gradeTag} data-grade={summary.grade}>
            <span className={L.gradeDot} aria-hidden="true" />
            {summary.grade ? (
              <span>整体体态等级：<span>{summary.grade} 级</span> · {postureGradeLabels[summary.grade]}</span>
            ) : (
              <span>{assessmentName(assessment)}</span>
            )}
          </span>
          {outlook && !longOutlook && <span className={L.outlookPill}>{outlook}</span>}
          {detailRows.length > 0 && (
            <button type="button" className={longOutlook ? L.outlookPill : L.overviewToggle}
              aria-controls={detailsId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {longOutlook ? "改善展望与解读" : "评估解读"}<ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <h2 className={L.overviewHeadline}>{headline}</h2>
        {subcopy && <p className={L.overviewSub}>{subcopy}</p>}
        {detailRows.length > 0 && (
          <dl id={detailsId} className={L.overviewDetails} hidden={!expanded}>
            {detailRows.map(({ label, text }) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
          </dl>
        )}
      </div>

      {showTopIssues && topThree.length > 0 && (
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
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      )}

      {showGoal && (timeline || recommendation || focus || expectedAt) && (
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
  previewBanner,
  previewActions,
  canPlan = false,
  onGenerateCycle,
  cycleConfirmation,
  failedPollTaskId,
  onPublishPlan,
  onEditPlan,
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
  previewBanner?: ReactNode;
  previewActions?: (assessment: ReportAssessment | undefined, commentCount: number) => ReactNode;
  canPlan?: boolean;
  onGenerateCycle?: (plan: ReportPlan, total: number, retryTaskId?: string) => Promise<void>;
  cycleConfirmation?: CycleConfirmation;
  failedPollTaskId?: string;
  onPublishPlan?: (plan: ReportPlan) => Promise<void>;
  onEditPlan?: (plan: ReportPlan) => void;
}) {
  const [assessmentId, setAssessmentId] = useState(initialAssessmentId);
  const [zoom, setZoom] = useState<ReportPhoto>();
  const assessments = view.assessments;
  const draft = view.plans.find((candidate) => candidate.status === "draft");
  const published = view.plans.find((candidate) => candidate.status === "published");
  const latestId = [draft?.assessment_id, published?.assessment_id]
    .find((id) => id && assessments.some((candidate) => candidate.id === id)) ?? assessments[0]?.id;
  const selectedId = assessmentId ?? latestId;
  const assessment = assessments.find((candidate) => candidate.id === selectedId) ?? assessments[0];
  const livePlan = published?.assessment_id === assessment?.id ? published : undefined;
  const plan = draft && draft.assessment_id === assessment?.id ? draft : livePlan;
  const canManagePlan = canPlan && (!draft || draft.assessment_id === assessment?.id);
  const preview = Boolean(isPreview);
  const Report = preview ? "article" : "main";
  // 会员在手机上看报告时，次要章节折叠成一行，一次展开一个
  const desktop = useDesktop();
  const folding = desktop === false;
  const heroPlan = !preview && published && assessment?.id === published.assessment_id
    && published.completed_sessions != null ? published : undefined;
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
  const comments = view.comments
    .filter((comment) => comment.target_type === "assessment"
      ? comment.target_id === assessment?.id
      : comment.target_id === livePlan?.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const showComments = Boolean(assessment && (onComment || onReplyComment || readOnly));
  const showPending = Boolean(assessment && preview && (assessment.summary.text || assessment.findings.length));
  const directions = plan?.content.training_directions ?? [];
  const recSource = plan?.content.cycle_recommendation ?? plan?.content.cycle;
  const recommendation = recSource
    ? recSource.recommended_min === recSource.recommended_max
      ? `${recSource.recommended_max} 节`
      : `${recSource.recommended_min}–${recSource.recommended_max} 节`
    : undefined;
  const studentRetestPending = Boolean(plan && !preview && !plan.retest_nodes.length && !plan.content.expected_at);

  return (
    <ReportFoldProvider key={assessment?.id ?? "none"} enabled={folding} initialOpen={preview && plan ? "report-training" : "report-issues"}>
    <Report className={styles.report} data-preview={preview || undefined} data-member-fold={folding && !preview ? true : undefined} data-report-root="">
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
                    <span className={styles.preview} data-tone={readOnly ? undefined : plan?.status}>
                      {readOnly ? "管理员只读预览" : plan?.status === "draft" ? "方案草案 · 未发布" : plan?.status === "published" ? "方案已发布" : "老师预览"}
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
          {preview && <div className={styles.mastActions}>{previewActions?.(assessment, comments.length)}</div>}
        </div>
      </header>

      <div className={styles.reportBody}>
        {preview && previewBanner}
        {assessment && assessments.length > 1 && latestId && (
          <HistoryPicker assessments={assessments} selectedId={assessment.id} latestId={latestId} onSelect={setAssessmentId} />
        )}

        {heroPlan && <ProgressHero plan={heroPlan} />}
        {/* 进度卡已给出周期与目标时总览不再重复；会员折叠视图下「主要问题」默认展开在总览正下方，总览不再列出 */}
        {assessment && <ReportOverview key={assessment.id} assessment={assessment} plan={plan} showGoal={!heroPlan} showTopIssues={!(folding && !preview)} />}
        {/* 老师发布前需要先处理的内部提醒放在报告顶部 */}
        {preview && assessment?.review_notes && assessment.review_notes.length > 0 && (
          <aside className={L.reviewAlert} role="note" aria-label="待老师复核提醒">
            <div className={L.reviewAlertHead}>
              <span><AlertTriangle size={16} aria-hidden="true" />待老师复核提醒</span>
              <span className={L.reviewAlertNote}>仅内部可见</span>
            </div>
            <ul>
              {assessment.review_notes.map((note, index) => <li key={index}>{note}</li>)}
            </ul>
          </aside>
        )}
        {!folding && <ReportChapterNav key={`${assessment?.id}:${Boolean(plan)}:${Boolean(plan?.needs_regeneration)}`} chapters={REPORT_CHAPTERS} />}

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

              {!plan.needs_regeneration && (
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
              )}

              <Section
                id="report-training"
                title="训练建议与周期规划"
                badge={plan.timeline ? (
                  <span className={L.chip} data-tone="primary">
                    {plan.timeline.total_sessions} 节 · 约 {plan.timeline.estimated_weeks} 周 · 每周 {plan.timeline.weekly_lessons} 节
                  </span>
                ) : recSource && recommendation ? (
                  <span className={L.chip} data-tone="primary">
                    建议周期：{recommendation} · 每周 {recSource.weekly_lessons} 节
                  </span>
                ) : undefined}
                hideHeaderOnMobile
                className={L.orderTraining}
              >
                <article className={`${styles.card} ${L.trainingSection}`} data-reveal="">
                  <ReportCycle
                    key={plan.assessment_id}
                    plan={plan}
                    canPlan={canManagePlan}
                    onGenerateCycle={onGenerateCycle}
                    checkingSubmission={cycleConfirmation?.planId === plan.id ? cycleConfirmation : undefined}
                    cyclePollIssue={Boolean(failedPollTaskId && failedPollTaskId === plan.cycle_task?.id)}
                    onPublishPlan={onPublishPlan}
                    onEditPlan={onEditPlan}
                  />
                </article>
              </Section>
            </>
          ) : !published && !draft && (
            <Chapter className={`${styles.empty} ${styles.emptyPlan}`}>
              <p>{preview ? "当前评估还没有已保存的训练方案。" : "老师发布首份训练建议后，会在这里显示。"}</p>
            </Chapter>
          )}


          {showComments && (
            <section id="report-comments" tabIndex={-1} className={`${L.commentsSection} ${L.orderComments}`}>
              <div className={L.commentGrid}>
                <UnifiedComments
                  key={`${assessment?.id ?? "none"}:${livePlan?.id ?? "none"}`}
                  comments={comments}
                  assessmentId={assessment?.id}
                  planId={livePlan?.id}
                  canCommentAssessment={assessment ? (canReplyTarget?.("assessment", assessment.id) ?? true) : false}
                  canCommentPlan={livePlan ? (canReplyTarget?.("plan", livePlan.id) ?? true) : false}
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
    </ReportFoldProvider>
  );
}
