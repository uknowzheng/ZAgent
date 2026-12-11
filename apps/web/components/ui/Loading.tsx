"use client";

/**
 * 全站统一的 loading 反馈：小号转圈（按钮内嵌）、行内加载文案、整页加载占位。
 * 请求进行中应同时做到：显示转圈 + 禁用触发按钮（防重复提交）。
 */
export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      className={`shrink-0 animate-spin ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      role="presentation"
    >
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.2" />
      <path
        d="M22 12a10 10 0 0 0-10-10v3a7 7 0 0 1 7 7h3Z"
        fill="currentColor"
        stroke="currentColor"
      />
    </svg>
  );
}

/** 行内加载提示：转圈 + 文案（如「加载中…」）。 */
export function LoadingLine({
  text = "加载中…",
  className = "",
}: {
  text?: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 text-sm text-slate-400 ${className}`}>
      <Spinner />
      {text}
    </span>
  );
}

/** 面板 / 页面级加载占位（居中大转圈 + 文案）。 */
export function PanelLoading({ text = "加载中…" }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-slate-400">
      <Spinner className="h-5 w-5 text-brand-600" />
      {text}
    </div>
  );
}
