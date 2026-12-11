/** 品牌莲花标志，与浏览器标签页图标（src/app/icon.svg）同一图形，颜色跟随 currentColor。 */
export function LotusMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="12 11 40 42" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M32 13c5.2 4.6 7.8 10 7.8 16.2S37.2 40.4 32 45c-5.2-4.6-7.8-9.6-7.8-15.8S26.8 17.6 32 13z" />
      <path d="M14 24.5c6.6.4 11.6 3 15 7.8 2 2.9 2.6 7 2 12.2-5.6-.3-10.3-2.6-13.7-6.9C14.4 33.9 13.3 29.5 14 24.5z" opacity=".82" />
      <path d="M50 24.5c-6.6.4-11.6 3-15 7.8-2 2.9-2.6 7-2 12.2 5.6-.3 10.3-2.6 13.7-6.9 2.9-3.7 4-8.1 3.3-13.1z" opacity=".82" />
      <rect x="15" y="48" width="34" height="3.4" rx="1.7" opacity=".9" />
    </svg>
  );
}
