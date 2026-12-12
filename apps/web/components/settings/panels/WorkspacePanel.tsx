"use client";

import type { Workspace } from "@zagent/shared/types";
import { formatBytes } from "@/lib/client-api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

export function WorkspacePanel({ workspace }: { workspace: Workspace | null }) {
  const percent = workspace
    ? Math.min(100, (workspace.usedBytes / workspace.quotaBytes) * 100)
    : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>工作区</CardTitle>
        <CardDescription>每个账号一个独立工作区，文件与会话都保存在这里。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-2.5 text-sm">
          <span className="text-slate-500">名称</span>
          <span className="min-w-0 truncate text-slate-700">{workspace?.name ?? "—"}</span>
        </div>
        <div className="rounded-xl border border-slate-100 px-4 py-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-500">存储</span>
            <span className="text-slate-600">
              {workspace
                ? `${formatBytes(workspace.usedBytes)} / ${formatBytes(workspace.quotaBytes)}`
                : "—"}
            </span>
          </div>
          <Progress value={percent} label="存储使用率" className="mt-2" />
          <p className="mt-2 text-[11px] text-slate-400">
            已使用 {percent.toFixed(percent > 0 && percent < 1 ? 1 : 0)}%
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
