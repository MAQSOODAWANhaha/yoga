"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const REVEAL_SELECTOR = "[data-reveal]:not([data-revealed])";
const STAGGER_MS = 50;
const MAX_STAGGER_STEPS = 4;

function inViewport(element: Element) {
  const rect = element.getBoundingClientRect();
  return rect.top < window.innerHeight && rect.bottom > 0;
}

/**
 * 全站动效开关：给带 `data-reveal` 的元素做「滚动出现」。
 * 只用页面自身滚动，元素进入视口时播放一次；挂载时已在视口内的元素直接显示，不做动画。
 * 新渲染的元素（客户端切页、展开列表）由 MutationObserver 接入。脚本未运行时内容照常显示。
 */
export function MotionProvider() {
  useEffect(() => {
    const root = document.documentElement;
    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver((entries) => {
      entries.filter((entry) => entry.isIntersecting).forEach((entry, index) => {
        const element = entry.target as HTMLElement;
        element.style.setProperty("--reveal-delay", `${Math.min(index, MAX_STAGGER_STEPS) * STAGGER_MS}ms`);
        element.dataset.revealed = "animate";
        observer.unobserve(element);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });

    const track = (scope: ParentNode) => {
      const candidates = [
        ...(scope instanceof Element && scope.matches(REVEAL_SELECTOR) ? [scope] : []),
        ...scope.querySelectorAll(REVEAL_SELECTOR),
      ];
      for (const element of candidates) {
        if (inViewport(element)) (element as HTMLElement).dataset.revealed = "static";
        else observer.observe(element);
      }
    };

    track(document);
    root.classList.add("motion-ready");

    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => { if (node instanceof Element) track(node); });
      }
    });
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      mutations.disconnect();
      observer.disconnect();
      root.classList.remove("motion-ready");
    };
  }, []);
  return null;
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 关键数值滚动：进入视口时从 0（或上一次的读数）滚到实际读数（640ms，缓出）。
 * 默认只给首屏以下的数值做动画；`onMount` 用于首屏里异步加载完成的统计数（如工作台 KPI）。
 * 服务端与无障碍读屏始终输出最终值；减少动态效果时直接显示读数。
 */
export function CountUp({ value, decimals = 0, prefix = "", suffix = "", format, onMount = false }: {
  value: number;
  onMount?: boolean;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  format?: (value: number) => string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  const [shown, setShown] = useState<number | null>(null);
  const render = format ?? ((number: number) => number.toFixed(decimals));

  useEffect(() => {
    const element = ref.current;
    const start = from.current;
    // 只在动画播完或直接显示最终值时记录读数（严格模式下 effect 会先执行一次再清理）
    if (!element || value === start || prefersReducedMotion() || !("IntersectionObserver" in window) || (!onMount && inViewport(element))) {
      from.current = value;
      setShown(null);
      return;
    }
    let frame = 0;
    setShown(start);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      const startedAt = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / 640);
        const eased = 1 - (1 - progress) ** 3;
        setShown(progress >= 1 ? null : start + (value - start) * eased);
        if (progress < 1) frame = requestAnimationFrame(tick);
        else from.current = value;
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [value, onMount]);

  const finalText = `${prefix}${render(value)}${suffix}`;
  return (
    <span ref={ref} data-count-up="">
      <span aria-hidden={shown !== null || undefined}>{shown === null ? finalText : `${prefix}${render(shown)}${suffix}`}</span>
      {shown !== null && <span className="sr-only">{finalText}</span>}
    </span>
  );
}

const ACTIVE_SELECTOR = '[aria-current="true"], [aria-current="page"], [aria-selected="true"], [aria-pressed="true"]';

/**
 * 选中底色滑动：在带 `.ui-indicator` 的容器上写入当前选中项的位置与尺寸，
 * 底色由容器的 ::before 绘制。`activeKey` 变化时重新定位；尺寸变化（字体加载、换行）时同步。
 */
export function useSlidingIndicator(ref: RefObject<HTMLElement | null>, activeKey: unknown) {
  const placed = useRef(false);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const place = (animate: boolean) => {
      const item = host.querySelector<HTMLElement>(ACTIVE_SELECTOR);
      if (!item) { delete host.dataset.indicator; placed.current = false; return; }
      host.style.setProperty("--indicator-x", `${item.offsetLeft}px`);
      host.style.setProperty("--indicator-y", `${item.offsetTop}px`);
      host.style.setProperty("--indicator-w", `${item.offsetWidth}px`);
      host.style.setProperty("--indicator-h", `${item.offsetHeight}px`);
      host.dataset.indicator = animate && placed.current ? "animate" : "static";
      placed.current = true;
    };
    place(true);
    const observer = new ResizeObserver(() => place(false));
    observer.observe(host);
    return () => observer.disconnect();
  }, [ref, activeKey]);
}
