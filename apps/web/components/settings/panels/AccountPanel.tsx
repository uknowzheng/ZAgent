"use client";

import type { SettingsProfile } from "@/lib/settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function AccountPanel({ me }: { me: SettingsProfile | null }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>账号</CardTitle>
          <Badge variant={me?.role === "dev" ? "default" : "secondary"}>
            {me?.role ?? "user"}
          </Badge>
        </div>
        <CardDescription>当前登录账号与权限角色。</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="divide-y divide-slate-100 rounded-xl border border-slate-100">
          <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
            <dt className="text-slate-500">邮箱</dt>
            <dd className="min-w-0 truncate text-slate-700">{me?.email ?? "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
            <dt className="text-slate-500">昵称</dt>
            <dd className="min-w-0 truncate text-slate-700">{me?.displayName ?? "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
            <dt className="text-slate-500">角色</dt>
            <dd className="text-slate-700">{me?.role ?? "user"}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
