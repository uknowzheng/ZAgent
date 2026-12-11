"use client";

import Link from "next/link";

export function DevPanel({ onNavigate }: { onNavigate: () => void }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-700">开发面板</h2>
      <p className="mt-1 text-xs text-slate-400">查看每轮 token 用量、工具调用与事件 trace。</p>
      <Link
        href="/dev"
        onClick={onNavigate}
        className="mt-3 inline-block rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
      >
        打开开发面板 →
      </Link>
    </section>
  );
}
