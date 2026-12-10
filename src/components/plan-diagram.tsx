"use client";

import { Download, Maximize2, Minus, Network, Plus, Waypoints, X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import { photoLabels, photoViews } from "@/lib/contracts";
import type { PlanContent } from "@/lib/contracts";
import styles from "./plan-diagram.module.css";

const FONT = '"Lato", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const DISPLAY_FONT = '"Poppins", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const PAPER = "#f8fafc";
const BOARD = "#f1f5f9";
const CARD = "#ffffff";
const BORDER = "#e2e8f0";
const GRAPH_LABEL = "行动思维导图，包含体态矫正主线、饮食与配合、睡眠与习惯、复测与闭环";

const TONES = {
  primary: { line: "#4338ca", ink: "#4338ca", tint: "#eef2ff", border: "#c7d2fe" },
  secondary: { line: "#0e7490", ink: "#0e7490", tint: "#e0f2fe", border: "#bae6fd" },
  tertiary: { line: "#c2410c", ink: "#c2410c", tint: "#ffedd5", border: "#fed7aa" },
  success: { line: "#15803d", ink: "#15803d", tint: "#dcfce7", border: "#bbf7d0" },
} as const;

type Tone = keyof typeof TONES;
export type RetestNode = { title: string; detail: string; badge?: string };
type DiagramPlan = Pick<PlanContent, "goals" | "expectedAt" | "nutrition" | "recovery" | "trainingDirections">;

type BranchEntry = {
  heading: string;
  details: string[];
};

type DiagramBranch = {
  tone: Tone;
  title: string;
  summary: string;
  entries: BranchEntry[];
};

type WrappedEntry = {
  heading: string[];
  details: string[][];
  y: number;
  height: number;
};

type CardBox = {
  tone: Tone;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  naturalHeight: number;
  entries: WrappedEntry[];
};

type DiagramLayout = {
  wide: boolean;
  width: number;
  height: number;
  root: { x: number; y: number; width: number; height: number; goals: string[] };
  cards: CardBox[];
};

function wrapText(value: string, width: number, size: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  let usedWidth = 0;
  for (const character of value.trim().replace(/\s+/gu, " ")) {
    const characterWidth = size * (character === " " ? 0.34 : /[A-Za-z0-9]/.test(character) ? 0.72 : 1.04);
    if (usedWidth + characterWidth > width && line) {
      lines.push(line.trimEnd());
      if (lines.length === maxLines) {
        lines[maxLines - 1] = Array.from(lines[maxLines - 1]).slice(0, -1).join("").trimEnd() + "…";
        return lines;
      }
      line = "";
      usedWidth = 0;
    }
    if (line || character !== " ") {
      line += character;
      usedWidth += characterWidth;
    }
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

function buildDiagramBranches(
  plan: DiagramPlan,
  retestNodes?: RetestNode[],
  retestSummary?: string,
): DiagramBranch[] {
  const directionSummary = plan.trainingDirections
    .map((item) => item.title.trim())
    .filter(Boolean)
    .join(" → ") || "按阶段协同改善体态";

  const directionEntries: BranchEntry[] = plan.trainingDirections.length
    ? plan.trainingDirections.map(({ title, target, guidance }) => ({
        heading: title,
        details: [target ? `改善目标：${target}` : "", guidance].filter(Boolean),
      }))
    : [{ heading: "按阶段协同改善体态", details: ["结合评估观察循序建立体态对称与控制。"] }];

  const nutritionSummary = plan.nutrition
    ? [
        plan.nutrition.meals.map((meal) => meal.label.trim()).filter(Boolean).join(" / "),
        plan.nutrition.trainingDay || plan.nutrition.basis,
      ].filter(Boolean).join(" · ")
    : "暂无饮食建议";

  const nutritionEntries: BranchEntry[] = plan.nutrition
    ? [
        ...plan.nutrition.meals.map(({ label, suggestion, alternative }) => ({
          heading: label,
          details: [suggestion, alternative ? `替换建议：${alternative}` : ""].filter(Boolean),
        })),
        ...(plan.nutrition.trainingDay ? [{ heading: "训练日配合", details: [plan.nutrition.trainingDay] }] : []),
      ]
    : [{ heading: "暂无饮食建议", details: ["当前版本未附加饮食搭配说明。"] }];

  const recoverySummary = plan.recovery
    ? [
        plan.recovery.steps.map((step) => step.label.trim()).filter(Boolean).join(" · "),
        plan.recovery.review || plan.recovery.basis,
      ].filter(Boolean).join(" · ")
    : "暂无睡眠与恢复建议";

  const recoveryEntries: BranchEntry[] = plan.recovery
    ? [
        ...plan.recovery.steps.map(({ label, action }) => ({
          heading: label,
          details: [action],
        })),
        ...(plan.recovery.review ? [{ heading: "阶段末回顾", details: [plan.recovery.review] }] : []),
      ]
    : [{ heading: "暂无睡眠与恢复建议", details: ["当前版本未附加睡眠与恢复说明。"] }];

  const retestText = retestNodes?.length
    ? retestNodes.map((node) => node.title).join(" / ")
    : retestSummary || (plan.expectedAt ? `预计 ${plan.expectedAt} 同机位复测对比` : "正/背/侧三视角同机位拍照对比");

  const retestEntries: BranchEntry[] = retestNodes?.length
    ? retestNodes.map((node) => ({
        heading: node.badge ? `${node.title}（${node.badge}）` : node.title,
        details: [node.detail],
      }))
    : [{
        heading: photoViews.map((view) => photoLabels[view]).join(" · "),
        details: [
          "同机位复拍三视角照片，对照上次与本次进展。",
          retestSummary || (plan.expectedAt ? `预计复测日期：${plan.expectedAt}` : ""),
        ].filter(Boolean),
      }];

  return [
    { tone: "primary", title: "1. 体态矫正主线", summary: directionSummary, entries: directionEntries },
    { tone: "secondary", title: "2. 饮食与配合", summary: nutritionSummary, entries: nutritionEntries },
    { tone: "tertiary", title: "3. 睡眠与习惯", summary: recoverySummary, entries: recoveryEntries },
    { tone: "success", title: "4. 复测与闭环", summary: retestText, entries: retestEntries },
  ];
}

function measureCard(branch: DiagramBranch, cardWidth: number): Omit<CardBox, "x" | "y" | "height"> {
  const innerWidth = cardWidth - 36;
  let offsetY = 58;
  const entries = branch.entries.map((entry): WrappedEntry => {
    const heading = wrapText(entry.heading, innerWidth, 14, 3);
    const details = entry.details
      .map((line) => wrapText(line, innerWidth, 13, 6))
      .filter((lines) => lines.length > 0);
    const entryHeight = heading.length * 20 + details.reduce((sum, lines) => sum + lines.length * 19 + 2, 0);
    const wrapped: WrappedEntry = { heading, details, y: offsetY, height: entryHeight };
    offsetY += entryHeight + 10;
    return wrapped;
  });
  return {
    tone: branch.tone,
    title: branch.title,
    width: cardWidth,
    naturalHeight: Math.max(108, offsetY + 8),
    entries,
  };
}

function layoutMap(branches: DiagramBranch[], goalsText: string, wide: boolean): DiagramLayout {
  if (wide) {
    const width = 1100;
    const rootW = 204;
    const rootX = 28;
    const goals = wrapText(goalsText, rootW - 32, 13.5, 4);
    const rootH = Math.max(176, 100 + goals.length * 20);

    const cardW = 394;
    const colX0 = 270;
    const colX1 = 684;

    const measured = branches.map((branch) => measureCard(branch, cardW));
    const row1Height = Math.max(measured[0].naturalHeight, measured[1].naturalHeight);
    const row2Height = Math.max(measured[2].naturalHeight, measured[3].naturalHeight);

    const row1Y = 24;
    const row2Y = row1Y + row1Height + 16;
    const height = Math.max(row2Y + row2Height + 24, rootH + 48);
    const rootY = Math.round((height - rootH) / 2);

    const cards: CardBox[] = [
      { ...measured[0], x: colX0, y: row1Y, height: row1Height },
      { ...measured[1], x: colX1, y: row1Y, height: row1Height },
      { ...measured[2], x: colX0, y: row2Y, height: row2Height },
      { ...measured[3], x: colX1, y: row2Y, height: row2Height },
    ];

    return {
      wide: true,
      width,
      height,
      root: { x: rootX, y: rootY, width: rootW, height: rootH, goals },
      cards,
    };
  }

  const width = 384;
  const rootX = 16;
  const rootY = 16;
  const rootW = 352;
  const goals = wrapText(goalsText, rootW - 36, 13.5, 4);
  const rootH = 92 + goals.length * 20;

  let y = rootY + rootH + 20;
  const cardX = 32;
  const cardW = width - cardX - 16;
  const cards: CardBox[] = branches.map((branch) => {
    const measured = measureCard(branch, cardW);
    const box: CardBox = {
      ...measured,
      x: cardX,
      y,
      height: measured.naturalHeight,
    };
    y += measured.naturalHeight + 12;
    return box;
  });

  return {
    wide: false,
    width,
    height: y + 8,
    root: { x: rootX, y: rootY, width: rootW, height: rootH, goals },
    cards,
  };
}

function TextLines({
  x, y, lines, size, lineHeight, color, weight = 500, centered = false,
}: {
  x: number;
  y: number;
  lines: string[];
  size: number;
  lineHeight: number;
  color: string;
  weight?: number;
  centered?: boolean;
}) {
  return (
    <text x={x} y={y} fill={color} fontSize={size} fontWeight={weight} textAnchor={centered ? "middle" : "start"}>
      {lines.map((line, index) => <tspan key={index} x={x} dy={index ? lineHeight : 0}>{line}</tspan>)}
    </text>
  );
}

function MindMap({ map, svgRef }: { map: DiagramLayout; svgRef?: Ref<SVGSVGElement> }) {
  const clipPrefix = useId().replace(/:/gu, "");
  const { wide, width, height, root, cards } = map;
  const rootCenterX = root.x + root.width / 2;
  const rootRightX = root.x + root.width;
  const rootCenterY = root.y + root.height / 2;
  const iconCenterY = root.y + 34;

  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={GRAPH_LABEL}
      fontFamily={FONT}
      className={styles.graphic}
    >
      <defs>
        {cards.map((card) => (
          <clipPath key={card.tone} id={`${clipPrefix}-${card.tone}`}>
            <rect x={card.x} y={card.y} width={card.width} height={card.height} rx="12" />
          </clipPath>
        ))}
      </defs>

      <rect width={width} height={height} fill={PAPER} />
      <rect
        x={wide ? 12 : 8}
        y={wide ? 10 : 8}
        width={width - (wide ? 24 : 16)}
        height={height - (wide ? 20 : 16)}
        rx="16"
        fill={BOARD}
        stroke={BORDER}
      />

      {wide ? (
        <g fill="none" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round">
          <path d={`M ${rootRightX} ${rootCenterY} C ${rootRightX + 20} ${rootCenterY} ${cards[0].x - 20} ${cards[0].y + 28} ${cards[0].x} ${cards[0].y + 28}`} />
          <path d={`M ${rootRightX} ${rootCenterY} C ${rootRightX + 20} ${rootCenterY} ${cards[2].x - 20} ${cards[2].y + 28} ${cards[2].x} ${cards[2].y + 28}`} />
          <path d={`M ${cards[0].x + cards[0].width} ${cards[0].y + 28} H ${cards[1].x}`} />
          <path d={`M ${cards[2].x + cards[2].width} ${cards[2].y + 28} H ${cards[3].x}`} />
        </g>
      ) : (
        <g fill="none" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round">
          <path d={`M 22 ${root.y + root.height} V ${cards[cards.length - 1].y + 26}`} />
          {cards.map((card) => (
            <path key={card.tone} d={`M 22 ${card.y + 26} H ${card.x}`} />
          ))}
        </g>
      )}

      {/* Root Node */}
      <rect x={root.x} y={root.y} width={root.width} height={root.height} rx="14" fill="#4338ca" />
      <g fill="none" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx={rootCenterX - 7} cy={iconCenterY - 6} r="2.5" />
        <circle cx={rootCenterX + 7} cy={iconCenterY - 6} r="2.5" />
        <circle cx={rootCenterX - 7} cy={iconCenterY + 6} r="2.5" />
        <circle cx={rootCenterX + 7} cy={iconCenterY + 6} r="2.5" />
        <path d={`M ${rootCenterX - 4.5} ${iconCenterY - 6} H ${rootCenterX + 4.5} M ${rootCenterX - 4.5} ${iconCenterY + 6} H ${rootCenterX + 4.5} M ${rootCenterX} ${iconCenterY - 6} V ${iconCenterY + 6}`} />
      </g>
      <g fontFamily={DISPLAY_FONT}>
        <TextLines x={rootCenterX} y={root.y + 66} lines={["体态改善总目标"]} size={17} lineHeight={22} color="#ffffff" weight={700} centered />
      </g>
      <TextLines x={rootCenterX} y={root.y + 92} lines={root.goals} size={13.5} lineHeight={20} color="#e0e7ff" centered />

      {/* 4 Branch Cards */}
      {cards.map((card) => {
        const tone = TONES[card.tone];
        const contentX = card.x + 18;
        return (
          <g key={card.tone}>
            <rect x={card.x} y={card.y} width={card.width} height={card.height} rx="12" fill={CARD} stroke={BORDER} />
            <g clipPath={`url(#${clipPrefix}-${card.tone})`}>
              <rect x={card.x} y={card.y} width="4.5" height={card.height} fill={tone.line} />
            </g>
            <circle cx={card.x} cy={card.y + (wide ? 28 : 26)} r="3.5" fill={tone.line} />
            <g fontFamily={DISPLAY_FONT}>
              <TextLines x={contentX} y={card.y + 28} lines={[card.title]} size={15} lineHeight={20} color={tone.ink} weight={700} />
            </g>
            <line x1={contentX} y1={card.y + 40} x2={card.x + card.width - 14} y2={card.y + 40} stroke="#f1f5f9" strokeWidth="1" />

            {card.entries.map((entry, idx) => {
              let detailY = card.y + entry.y + entry.heading.length * 20;
              return (
                <g key={idx}>
                  <TextLines
                    x={contentX}
                    y={card.y + entry.y}
                    lines={entry.heading}
                    size={14}
                    lineHeight={20}
                    color="#0f172a"
                    weight={700}
                  />
                  {entry.details.map((lines, dIdx) => {
                    const currentY = detailY;
                    detailY += lines.length * 19 + 2;
                    return (
                      <TextLines
                        key={dIdx}
                        x={contentX}
                        y={currentY}
                        lines={lines}
                        size={13}
                        lineHeight={19}
                        color="#475569"
                        weight={400}
                      />
                    );
                  })}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

async function downloadPng(svg: SVGSVGElement, { width, height }: DiagramLayout) {
  const markup = new XMLSerializer().serializeToString(svg);
  const svgUrl = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = svgUrl;
    await image.decode();

    const scale = Math.min(2, 8192 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = PAPER;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("PNG encoding failed");
    const url = URL.createObjectURL(png);
    const link = document.createElement("a");
    link.href = url;
    link.download = "阶段行动思维导图.png";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export function PlanDiagram({ plan, download = false, retestNodes, retestSummary }: {
  plan: DiagramPlan;
  download?: boolean;
  retestNodes?: RetestNode[];
  retestSummary?: string;
}) {
  const branches = useMemo(
    () => buildDiagramBranches(plan, retestNodes, retestSummary),
    [plan, retestNodes, retestSummary],
  );
  const goalsText = plan.goals.join(" · ") || "体态协同改善";
  const maps = useMemo(() => ({
    wide: layoutMap(branches, goalsText, true),
    narrow: layoutMap(branches, goalsText, false),
  }), [branches, goalsText]);

  const [expanded, setExpanded] = useState<"wide" | "narrow">();
  const [zoom, setZoom] = useState(100);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const exportSvg = useRef<SVGSVGElement>(null);

  function openDiagram() {
    const availableWidth = window.innerWidth - 34;
    const mode = availableWidth >= 800 ? "wide" : "narrow";
    setExpanded(mode);
    setZoom(Math.min(100, Math.floor(availableWidth / maps[mode].width * 100)));
    dialog.current?.showModal();
  }

  async function handleDownload() {
    if (!exportSvg.current) return;
    setExporting(true);
    setExportError(false);
    try {
      await downloadPng(exportSvg.current, maps.wide);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>
        <div className={styles.titleWrap}>
          <span className={styles.iconBox}><Network size={16} aria-hidden="true" /></span>
          <h2>行动思维导图</h2>
        </div>
        <div className={styles.captionRight}>
          <span className={styles.subtitle}>四维协同闭环执行</span>
          <button type="button" className={styles.button} aria-haspopup="dialog" onClick={openDiagram}>
            <Maximize2 size={15} aria-hidden="true" />查看大图
          </button>
          {download && (
            <button type="button" className={`${styles.button} ${styles.download}`} onClick={handleDownload} disabled={exporting}>
              <Download size={15} aria-hidden="true" />{exporting ? "正在导出" : "下载 PNG"}
            </button>
          )}
        </div>
      </figcaption>

      <div className={styles.visualGrid} role="img" aria-label={GRAPH_LABEL}>
        <div className={styles.rootNode}>
          <Waypoints size={22} aria-hidden="true" />
          <strong>体态改善总目标</strong>
          <span>{goalsText}</span>
        </div>
        <div className={styles.branchGrid}>
          {branches.map((branch) => (
            <div key={branch.title} className={styles.branchCard} data-tone={branch.tone}>
              <strong>{branch.title}</strong>
              <p>{branch.summary}</p>
            </div>
          ))}
        </div>
      </div>
      {exportError && <p className={styles.error} role="alert">暂时无法导出 PNG，请重试。</p>}
      {download && <div hidden><MindMap map={maps.wide} svgRef={exportSvg} /></div>}

      <dialog ref={dialog} aria-label="放大的行动思维导图" className={styles.dialog} onClose={() => setExpanded(undefined)}>
        <header className={styles.toolbar}>
          <p>行动思维导图</p>
          <div>
            <button type="button" className={styles.iconButton} aria-label="缩小导图" disabled={zoom <= 50} onClick={() => setZoom((value) => Math.max(50, value - 25))}><Minus size={18} aria-hidden="true" /></button>
            <output aria-label="缩放比例">{zoom}%</output>
            <button type="button" className={styles.iconButton} aria-label="放大导图" disabled={zoom >= 200} onClick={() => setZoom((value) => Math.min(200, value + 25))}><Plus size={18} aria-hidden="true" /></button>
            <form method="dialog">
              <button type="submit" aria-label="关闭大图" className={styles.iconButton}><X size={20} aria-hidden="true" /></button>
            </form>
          </div>
        </header>
        <div className={styles.viewport} tabIndex={0} aria-label="可滚动的放大导图">
          {expanded && <div style={{ width: Math.round(maps[expanded].width * zoom / 100) }}><MindMap map={maps[expanded]} /></div>}
        </div>
      </dialog>
    </figure>
  );
}
