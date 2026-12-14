"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import styles from "./report-chapter-nav.module.css";
import { useSlidingIndicator } from "@/components/ui/motion";

export type ReportChapter = {
  id: string;
  label: string;
  /** 手机端标签文字（设计稿手机版更短） */
  mobileLabel?: string;
  /** 手机端章节顺序与桌面不同时的排序 */
  mobileOrder?: number;
  /** 只在桌面或手机端出现的章节 */
  only?: "desktop" | "mobile";
};

const DESKTOP = "(min-width: 64rem)";

export function useDesktop() {
  const [desktop, setDesktop] = useState<boolean>();
  useEffect(() => {
    const query = matchMedia(DESKTOP);
    const update = () => setDesktop(query.matches);
    const frame = requestAnimationFrame(update);
    query.addEventListener("change", update);
    return () => { cancelAnimationFrame(frame); query.removeEventListener("change", update); };
  }, []);
  return desktop;
}

/**
 * 报告吸顶横向章节标签栏：滚动时高亮当前章节（scroll-spy），点击平滑跳转，
 * 当前标签自动滚入可见区域。只渲染页面上实际存在的章节，缺项时自动隐藏对应标签。
 */
export function ReportChapterNav({ chapters }: { chapters: ReportChapter[] }) {
  const barRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState<ReportChapter[]>([]);
  const [active, setActive] = useState<string>();
  const desktop = useDesktop();
  const mode = desktop === undefined ? undefined : desktop ? "desktop" : "mobile";
  const visible = mode === undefined ? [] : chapters
    .filter((chapter) => !chapter.only || chapter.only === mode)
    .map((chapter) => ({ ...chapter, label: mode === "mobile" ? chapter.mobileLabel ?? chapter.label : chapter.label }))
    .sort((a, b) => mode === "mobile" ? (a.mobileOrder ?? 99) - (b.mobileOrder ?? 99) : 0);
  const chapterKey = visible.map((chapter) => `${chapter.id}:${chapter.label}`).join("|");

  const mounted = present.length >= 2;

  // 吸顶位置跟随页面上方的粘性页头（公开报告为报告页头，工作台预览为共用顶栏），跳转时预留高度。
  useEffect(() => {
    const bar = barRef.current;
    if (!mounted || !bar) return;
    const stickyHeader = () => {
      const mast = bar.closest("[data-report-root]")?.querySelector<HTMLElement>("[data-report-mast]");
      if (mast && getComputedStyle(mast).position === "sticky") return mast;
      return Array.from(document.querySelectorAll<HTMLElement>("header"))
        .find((el) => getComputedStyle(el).position === "sticky");
    };
    const update = () => {
      const header = stickyHeader();
      const top = header ? header.offsetHeight : 0;
      // 桌面悬浮卡片与顶栏之间的间距（手机通栏为 0），跳转预留高度时一并计入
      bar.style.setProperty("--chapter-nav-top", `${top}px`);
      const stickTop = parseFloat(getComputedStyle(bar).top) || top;
      document.documentElement.style.setProperty("--report-scroll-offset", `${stickTop + bar.offsetHeight + 12}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    const initialHeader = stickyHeader();
    if (initialHeader) observer.observe(initialHeader);
    observer.observe(bar);
    addEventListener("resize", update, { passive: true });
    return () => {
      observer.disconnect();
      removeEventListener("resize", update);
    };
  }, [mounted]);

  useEffect(() => {
    const found = visible.filter((chapter) => document.getElementById(chapter.id));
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
      // 手机端章节按视觉顺序重排，取已滚过标签栏且位置最靠下的章节为当前章节
      let current = found[0].id;
      let best = -Infinity;
      for (const chapter of found) {
        const top = document.getElementById(chapter.id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= line && top > best) { best = top; current = chapter.id; }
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

  useSlidingIndicator(scrollerRef, `${active}|${present.length}`);

  // 两端还有未显示的章节时显示渐隐，提示可以横向滑动
  useEffect(() => {
    const scroller = scrollerRef.current;
    const track = scroller?.parentElement;
    if (!scroller || !track) return;
    const update = () => {
      const { scrollLeft, clientWidth, scrollWidth } = scroller;
      track.toggleAttribute("data-fade-start", scrollLeft > 2);
      track.toggleAttribute("data-fade-end", scrollLeft + clientWidth < scrollWidth - 2);
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [present.length]);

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
      <div className={styles.track}>
        <div ref={scrollerRef} className={`${styles.scroller} ui-indicator`}>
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
      </div>
    </nav>
  );
}
