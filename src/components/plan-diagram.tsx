"use client";

import { Download, Maximize2, Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import { photoLabels, photoViews } from "@/lib/contracts";
import type { PlanContent } from "@/lib/contracts";
import styles from "./plan-diagram.module.css";

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const DISPLAY_FONT = '"Noto Serif CJK SC", "Songti SC", SimSun, Georgia, serif';
const PAPER = "#f3f1eb";
const CARD = "#fffdf8";
const GRAPH_LABEL = "行动思维导图，包含训练建议、照片复测和已录入的饮食与睡眠建议";
const COLORS = {
  training: { ink: "#193f35", tint: "#e7eedc", border: "#d1dcc8", line: "#6e8a71" },
  retest: { ink: "#385760", tint: "#eaf0f0", border: "#cedddd", line: "#76939a" },
  nutrition: { ink: "#864831", tint: "#f7eadd", border: "#e6d4c4", line: "#b27961" },
  recovery: { ink: "#5b4c67", tint: "#f0eaf2", border: "#e0d6e2", line: "#93809c" },
};

type Card = { title: string; notes: string[] };
type Branch = { color: keyof typeof COLORS; title: string; cards: Card[] };
type CardBox = { title: string[]; notes: string[][]; y: number; height: number };
type BranchBox = Omit<Branch, "cards"> & { y: number; cards: CardBox[] };
type DiagramPlan = Pick<PlanContent, "goals" | "expectedAt" | "nutrition" | "recovery" | "trainingDirections">;

function wrapText(value: string, width: number, size: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  let usedWidth = 0;
  for (const character of value.trim().replace(/\s+/gu, " ")) {
    const characterWidth = size * (character === " " ? 0.34 : /[A-Za-z0-9]/.test(character) ? 0.75 : 1.05);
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

function planBranches(plan: DiagramPlan): Branch[] {
  const { expectedAt, nutrition, recovery } = plan;
  const directions = plan.trainingDirections.map(({ title, target, guidance }) => ({
    title,
    notes: [...(target ? [`改善目标 · ${target}`] : []), guidance],
  }));
  const branches: Branch[] = [
    {
      color: "training",
      title: "训练建议",
      cards: directions,
    },
    {
      color: "retest",
      title: "照片复测",
      cards: [{
        title: photoViews.map((view) => photoLabels[view]).join(" · "),
        notes: ["同角度对照上次和本次照片。", ...(expectedAt ? [`预计复测 · ${expectedAt}`] : [])],
      }],
    },
  ];
  if (nutrition) {
    const cards = nutrition.meals.map(({ label, suggestion, alternative }) => ({
      title: label,
      notes: [suggestion, alternative ? `替换建议 · ${alternative}` : ""],
    }));
    if (nutrition.trainingDay) cards.push({ title: "训练日", notes: [nutrition.trainingDay] });
    if (cards.length) branches.push({ color: "nutrition", title: "饮食计划", cards });
  }
  if (recovery) {
    const cards = recovery.steps.map(({ label, action }) => ({ title: label, notes: [action] }));
    if (recovery.review) cards.push({ title: "阶段末回顾", notes: [recovery.review] });
    if (cards.length) branches.push({ color: "recovery", title: "睡眠与恢复", cards });
  }
  return branches;
}

function layoutColumn(branches: Branch[], x: number, width: number, top: number) {
  let y = top;
  const boxes = branches.map((branch): BranchBox => {
    const headY = y;
    y += 48;
    const cards = branch.cards.map((card): CardBox => {
      const title = wrapText(card.title, width - 56, 17, 3);
      const notes = card.notes.map((note) => wrapText(note, width - 56, 15, 4)).filter((lines) => lines.length > 0);
      const height = 22 + title.length * 22
        + notes.reduce((total, lines) => total + lines.length * 20 + 4, 0);
      const box = { title, notes, y, height };
      y += height + 9;
      return box;
    });
    y += 9;
    return { color: branch.color, title: branch.title, y: headY, cards };
  });
  return { x, width, boxes, bottom: y };
}

function layoutMap(plan: DiagramPlan, wide: boolean, overview = false) {
  const branches = planBranches(plan).map((branch) => overview ? {
    ...branch,
    cards: branch.cards.length ? [{
      title: branch.cards.slice(0, 3).map(({ title }) => title).join(" · "),
      notes: branch.cards.length > 3 ? [`共 ${branch.cards.length} 项`] : [],
    }] : [],
  } : branch);
  const width = wide ? 916 : overview ? 320 : 384;
  const center = width / 2;
  const rootWidth = wide ? 368 : width - 42;
  const goals = wrapText(plan.goals.join(" · "), rootWidth - 32, 15, 2);
  const rootHeight = 56 + goals.length * 20;
  const top = 20 + rootHeight + 36;
  const candidates = branches.slice(1).map((_, index) => {
    const split = index + 1;
    const left = layoutColumn(branches.slice(0, split), 22, 476, top);
    const right = layoutColumn(branches.slice(split), 522, 372, top);
    return { columns: [left, right], height: Math.max(left.bottom, right.bottom) };
  }).sort((a, b) => a.height - b.height);
  const groups = wide ? candidates[0].columns : [layoutColumn(branches, 20, width - 40, top)];
  return { width, height: Math.max(...groups.map(({ bottom }) => bottom)), center, rootWidth, rootHeight, goals, groups };
}

type DiagramLayout = ReturnType<typeof layoutMap>;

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
  const { width, height, center, rootWidth, rootHeight, goals, groups } = map;
  const joinY = 20 + rootHeight + 18;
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
      <rect width={width} height={height} fill={PAPER} />
      {groups.map(({ x, width, boxes }) => (
        <g key={x}>
          <path
            d={`M ${center} ${20 + rootHeight} C ${center} ${joinY + 6} ${x} ${joinY - 7} ${x} ${joinY + 11} V ${boxes[boxes.length - 1].y + 18}`}
            fill="none"
            stroke="#a2b4a6"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {boxes.map((branch) => <MapBranch key={branch.color} branch={branch} x={x} width={width} />)}
        </g>
      ))}
      <rect x={center - rootWidth / 2} y={20} width={rootWidth} height={rootHeight} rx="11" fill="#14362e" />
      <g fontFamily={DISPLAY_FONT}>
        <TextLines x={center} y={54} lines={["阶段行动建议"]} size={23} lineHeight={26} color={CARD} weight={680} centered />
      </g>
      <TextLines x={center} y={79} lines={goals} size={15} lineHeight={20} color="#d9ea9b" centered />
    </svg>
  );
}

function MapBranch({ branch, x, width }: { branch: BranchBox; x: number; width: number }) {
  const color = COLORS[branch.color];
  const cardX = x + 28;
  const cardWidth = width - 28;
  return (
    <g>
      <path d={`M ${x} ${branch.y + 18} H ${x + 12}`} stroke={color.line} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={x} cy={branch.y + 18} r="4" fill={color.ink} />
      <rect x={x + 12} y={branch.y} width={width - 12} height="36" rx="8" fill={color.tint} stroke={color.border} />
      <rect x={x + 22} y={branch.y + 10} width="3" height="16" rx="1.5" fill={color.line} />
      <TextLines x={x + 32} y={branch.y + 24} lines={[branch.title]} size={17} lineHeight={22} color={color.ink} weight={700} />
      {branch.cards.length > 0 && (
        <path
          d={`M ${x + 18} ${branch.y + 36} V ${branch.cards[branch.cards.length - 1].y + 22}`}
          stroke={color.line}
          strokeWidth="2"
        />
      )}
      {branch.cards.map((card) => {
        let contentY = card.y + 12 + card.title.length * 22;
        return (
          <g key={card.y}>
            <path d={`M ${x + 18} ${card.y + 22} H ${cardX}`} stroke={color.line} strokeWidth="2" />
            <rect x={cardX} y={card.y} width={cardWidth} height={card.height} rx="9" fill={CARD} stroke={color.border} />
            <TextLines x={cardX + 13} y={card.y + 27} lines={card.title} size={17} lineHeight={22} color={color.ink} weight={730} />
            {card.notes.map((lines) => {
              const y = contentY;
              contentY += lines.length * 20 + 4;
              return <TextLines key={y} x={cardX + 13} y={y + 14} lines={lines} size={15} lineHeight={20} color="#35453d" />;
            })}
          </g>
        );
      })}
    </g>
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

export function PlanDiagram({ plan, download = false }: { plan: DiagramPlan; download?: boolean }) {
  const maps = useMemo(() => {
    const wide = layoutMap(plan, true);
    return {
      wide,
      narrow: layoutMap(plan, false),
      widePreview: wide.height <= 760 ? wide : layoutMap(plan, true, true),
      narrowPreview: layoutMap(plan, false, true),
    };
  }, [plan]);
  const [widePreview, setWidePreview] = useState(false);
  const [expanded, setExpanded] = useState<"wide" | "narrow">();
  const [zoom, setZoom] = useState(100);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const exportSvg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!preview.current) return;
    const observer = new ResizeObserver(([entry]) => setWidePreview(entry.contentRect.width >= 700));
    observer.observe(preview.current);
    return () => observer.disconnect();
  }, []);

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
        <span>行动思维导图</span>
        <div>
          <button type="button" className={styles.button} aria-haspopup="dialog" onClick={openDiagram}>
            <Maximize2 size={16} aria-hidden="true" />查看大图
          </button>
          {download && (
            <button type="button" className={`${styles.button} ${styles.download}`} onClick={handleDownload} disabled={exporting}>
              <Download size={16} aria-hidden="true" />{exporting ? "正在导出" : "下载 PNG"}
            </button>
          )}
        </div>
      </figcaption>

      <div ref={preview} className={styles.preview}>
        <MindMap map={widePreview ? maps.widePreview : maps.narrowPreview} />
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
