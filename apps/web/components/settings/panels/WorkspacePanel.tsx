"use client";

import type { Workspace } from "@zagent/shared/types";
import { formatBytes } from "@/lib/client-api";

export function WorkspacePanel({ workspace }: { workspace: Workspace | null }) {
  const percent = workspace
    ? Math.min(100, (workspace.usedBytes / workspace.quotaBytes) * 100)
    : 0;
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-700">工作区</h2>
      <div className="mt-3 text-sm">
        <div className="flex justify-between">
          <span className="text-slate-500">名称</span>
          <span className="text-slate-700">{workspace?.name ?? "—"}</span>
        </div>
        <div className="mt-2">
          <div className="flex justify-between text-slate-500">
            <span>存储</span>
            <span className="text-slate-600">
              {workspace
                ? `${formatBytes(workspace.usedBytes)} / ${formatBytes(workspace.quotaBytes)}`
                : "—"}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${percent}%` }} />
          </div>
        </div>
      </div>
    </section>
  );
}
