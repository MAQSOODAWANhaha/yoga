import type { CSSProperties } from "react";

/**
 * 进入动效的错峰延迟：配合全局 `.enter-stagger` 使用，每项间隔 40 ms，
 * 最多延迟到第 12 项，避免长列表等待过久。系统开启减弱动态效果时由全局样式取消延迟。
 */
export function enterDelay(index: number): CSSProperties {
  return { "--enter-delay": `${Math.min(Math.max(index, 0), 12) * 40}ms` } as CSSProperties;
}
