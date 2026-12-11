import { photoLabels, photoViews } from "./contracts";
import type {
  ReportActionBranch,
  ReportActionEntry,
  ReportActionMap,
  ReportPlanContent,
  ReportRetestNode,
} from "./report-contracts";
import { plannedCycleTotal, type CycleTimeline } from "./training-cycle";

const RETEST_TONES = ["primary", "secondary", "success"] as const;

export function buildReportRetestNodes(
  content: Pick<ReportPlanContent, "cycle" | "retests">,
  timeline?: CycleTimeline,
): ReportRetestNode[] {
  const { cycle, retests } = content;
  const segments = timeline?.segments ?? [];
  if (retests?.length && cycle) {
    const sourceTotal = plannedCycleTotal(cycle) ?? cycle.recommended_max;
    const total = timeline?.total_sessions ?? sourceTotal;
    const weekly = timeline?.weekly_lessons ?? cycle.weekly_lessons;
    return retests.slice(0, 3).map(({ lesson, views, focus }, index, list) => {
      const lessonNumber = Math.max(1, Math.min(total, Math.round((lesson * total) / sourceTotal)));
      return {
        title: `第 ${lessonNumber} 节 · 第 ${Math.max(1, Math.ceil(lessonNumber / weekly))} 周`,
        detail: focus,
        badge: views,
        tone: index === list.length - 1 ? "success" : RETEST_TONES[index % 2],
      };
    });
  }
  const milestoneNodes = cycle?.phases.map((phase, index) => {
    const seg = segments[index];
    const lessonText = seg ? `第 ${seg.last_lesson} 节` : `阶段 ${index + 1}`;
    const viewBadge = index === 0 ? "正/侧" : index === cycle.phases.length - 1 ? "全套对比" : "三视角";
    const tone: "primary" | "secondary" | "success" =
      index === 0 ? "primary" : index === cycle.phases.length - 1 ? "success" : "secondary";
    return {
      title: `${lessonText} · ${phase.milestone || phase.title}`,
      detail: phase.target || "同机位复拍三视角照片并核对体态与习惯改善",
      badge: viewBadge,
      tone,
    };
  }) ?? [];
  return milestoneNodes.slice(0, 3);
}

export function buildReportActionMap(
  content: Pick<ReportPlanContent, "goals" | "expected_at" | "nutrition" | "recovery" | "training_directions" | "focus">,
  retestNodes: ReportRetestNode[],
): ReportActionMap {
  const goalsText = content.focus?.trim() || content.goals.join(" · ") || "体态协同改善";
  const retestSummary = content.expected_at ? `预计 ${content.expected_at} 同机位复测` : undefined;

  const directionSummary = content.training_directions
    .map((item) => item.title.trim())
    .filter(Boolean)
    .join(" → ") || "按阶段协同改善体态";

  const directionEntries: ReportActionEntry[] = content.training_directions.length
    ? content.training_directions.map(({ title, target, guidance }) => ({
        heading: title,
        details: [target || guidance].filter(Boolean),
      }))
    : [{ heading: "按阶段协同改善体态", details: ["结合评估观察循序建立体态对称与控制。"] }];

  const kcal = content.nutrition?.daily_kcal;
  const nutritionSummary = content.nutrition && kcal
    ? [
        `${kcal.toLocaleString("en-US")} kcal 均衡饮食${content.nutrition.hydration ? ` · ${content.nutrition.hydration.split(" · ").pop()}` : ""}`,
        content.nutrition.weight_goal,
      ].filter(Boolean).join(" · ")
    : content.nutrition
    ? [
        content.nutrition.meals.map((meal) => meal.label.trim()).filter(Boolean).join(" / "),
        content.nutrition.training_day || content.nutrition.basis,
      ].filter(Boolean).join(" · ")
    : "暂无饮食建议";

  const nutritionEntries: ReportActionEntry[] = content.nutrition
    ? content.nutrition.meals.map(({ label, suggestion }) => ({
        heading: label,
        details: [suggestion],
      }))
    : [{ heading: "暂无饮食建议", details: ["当前版本未附加饮食搭配说明。"] }];

  const positions = content.recovery?.positions ?? [];
  const recoverySummary = content.recovery && positions.length
    ? [positions.map(({ title }) => title).join(" / "), content.recovery.sleep_hours].filter(Boolean).join(" · ")
    : content.recovery
    ? [
        content.recovery.steps.map((step) => step.label.trim()).filter(Boolean).join(" · "),
        content.recovery.review || content.recovery.basis,
      ].filter(Boolean).join(" · ")
    : "暂无睡眠与恢复建议";

  const recoveryEntries: ReportActionEntry[] = content.recovery
    ? content.recovery.steps.slice(0, 4).map(({ label, action }) => ({
        heading: label,
        details: [action],
      }))
    : [{ heading: "暂无睡眠与恢复建议", details: ["当前版本未附加睡眠与恢复说明。"] }];

  const retestLessons = retestNodes.map((node) => /第 (\d+) 节/.exec(node.title)?.[1]).filter(Boolean);
  const retestText = retestNodes.length && retestLessons.length === retestNodes.length
    ? `第 ${retestLessons.join(" / ")} 节拍照对比，动态调优方案`
    : retestNodes.length
    ? retestNodes.map((node) => node.title).join(" / ")
    : retestSummary || (content.expected_at ? `预计 ${content.expected_at} 同机位复测对比` : "正/背/侧三视角同机位拍照对比");

  const retestEntries: ReportActionEntry[] = retestNodes.length
    ? retestNodes.map((node) => ({
        heading: node.badge ? `${node.title}（${node.badge}）` : node.title,
        details: [node.detail],
      }))
    : [{
        heading: photoViews.map((view) => photoLabels[view]).join(" · "),
        details: [
          "同机位复拍三视角照片，对照上次与本次进展。",
          retestSummary || (content.expected_at ? `预计复测日期：${content.expected_at}` : ""),
        ].filter(Boolean),
      }];

  const branches: ReportActionBranch[] = [
    { tone: "primary", title: "1. 体态矫正主线", summary: directionSummary, entries: directionEntries },
    { tone: "secondary", title: content.nutrition?.weight_goal ? "2. 饮食与减重" : "2. 饮食与配合", summary: nutritionSummary, entries: nutritionEntries },
    { tone: "tertiary", title: "3. 睡眠与习惯", summary: recoverySummary, entries: recoveryEntries },
    { tone: "success", title: "4. 复测与闭环", summary: retestText, entries: retestEntries },
  ];

  return { goals_text: goalsText, branches };
}
