"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import styles from "./report-chapter-nav.module.css";

export type ReportChapter = { id: string; label: string };

/**
 * 报告吸顶横向章节标签栏：滚动时高亮当前章节（scroll-spy），点击平滑跳转，
 * 当前标签自动滚入可见区域。只渲染页面上实际存在的章节，缺项时自动隐藏对应标签。
 */
export function ReportChapterNav({ chapters }: { chapters: ReportChapter[] }) {
  const barRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState<ReportChapter[]>([]);
  const [active, setActive] = useState<string>();
  const chapterKey = chapters.map((chapter) => chapter.id).join("|");

  // 吸顶位置跟随页面上方的报告页头，跳转时为页头和标签栏预留高度。
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const mast = bar.closest("[data-report-root]")?.querySelector<HTMLElement>("[data-report-mast]");
    const update = () => {
      const top = mast && getComputedStyle(mast).position === "sticky" ? mast.offsetHeight : 0;
      bar.style.setProperty("--chapter-nav-top", `${top}px`);
      document.documentElement.style.setProperty("--report-scroll-offset", `${top + bar.offsetHeight + 12}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    if (mast) observer.observe(mast);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const found = chapters.filter((chapter) => document.getElementById(chapter.id));
    // 章节在首次渲染后才挂载到页面上，下一帧再同步标签列表。
    const frame = requestAnimationFrame(() => {
      setPresent(found);
      if (found.length) setActive((current) => current ?? found[0].id);
    });
    if (!found.length) return () => cancelAnimationFrame(frame);
    // 按位置判断当前章节：取顶部已越过标签栏下沿的最后一个章节（锚点可以是零高度标记）。
    let scheduled = 0;
    const spy = () => {
      scheduled = 0;
      const line = (barRef.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let current = found[0].id;
      for (const chapter of found) {
        const element = document.getElementById(chapter.id);
        if (element && element.getBoundingClientRect().top <= line) current = chapter.id;
      }
      setActive(current);
    };
    const onScroll = () => { if (!scheduled) scheduled = requestAnimationFrame(spy); };
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scheduled);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
    // chapterKey 已覆盖 chapters 的变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterKey]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const tab = active ? scroller?.querySelector<HTMLElement>(`[data-chapter="${active}"]`) : null;
    if (!scroller || !tab) return;
    const left = tab.offsetLeft - (scroller.clientWidth - tab.offsetWidth) / 2;
    scroller.scrollTo({ left, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [active]);

  if (present.length < 2) return null;

  function jump(event: MouseEvent<HTMLAnchorElement>, id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    setActive(id);
    target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
  }

  return (
    <nav ref={barRef} aria-label="报告章节" className={styles.bar}>
      <div ref={scrollerRef} className={styles.scroller}>
        {present.map((chapter) => (
          <a
            key={chapter.id}
            href={`#${chapter.id}`}
            data-chapter={chapter.id}
            className={styles.tab}
            aria-current={active === chapter.id ? "true" : undefined}
            onClick={(event) => jump(event, chapter.id)}
          >
            {chapter.label}
          </a>
        ))}
      </div>
    </nav>
  );
}
