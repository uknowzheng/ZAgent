"use client";

import type { SettingsProfile } from "@/lib/settings";

export function AccountPanel({ me }: { me: SettingsProfile | null }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-700">账号</h2>
      <dl className="mt-3 space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-slate-500">邮箱</dt>
          <dd className="text-slate-700">{me?.email ?? "—"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-500">昵称</dt>
          <dd className="text-slate-700">{me?.displayName ?? "—"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-500">角色</dt>
          <dd className="text-slate-700">{me?.role ?? "user"}</dd>
        </div>
      </dl>
    </section>
  );
}
