"use client";

import { api } from "@/lib/client-api";
import { OAUTH_PROVIDERS, type OAuthConnection } from "@/lib/settings";
import { Spinner } from "@/components/ui/Loading";

interface OAuthPanelProps {
  connections: OAuthConnection[];
  onDisconnect: (provider: "github" | "feishu") => void;
  /** 正在撤销中的 provider（按钮显示转圈并禁用）。 */
  disconnecting?: "github" | "feishu" | null;
}

export function OAuthPanel({ connections, onDisconnect, disconnecting }: OAuthPanelProps) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-700">第三方授权</h2>
      <p className="mt-1 text-xs text-slate-400">
        Token 加密存储，Agent 仅在需要时通过 Connector 工具使用。
      </p>
      <ul className="mt-4 space-y-3">
        {OAUTH_PROVIDERS.map((provider) => {
          const connection = connections.find((item) => item.provider === provider.id);
          return (
            <li
              key={provider.id}
              className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-3"
            >
              <div>
                <p className="text-sm font-medium text-slate-700">{provider.name}</p>
                <p className="text-xs text-slate-400">{provider.hint}</p>
                {connection && (
                  <p className="mt-1 text-[11px] text-brand-600">
                    已授权 · {connection.scopes.join(", ") || "default"}
                  </p>
                )}
              </div>
              {connection ? (
                <button
                  onClick={() => onDisconnect(provider.id)}
                  disabled={disconnecting === provider.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs text-red-600 disabled:opacity-50"
                >
                  {disconnecting === provider.id && <Spinner />}
                  {disconnecting === provider.id ? "撤销中…" : "撤销"}
                </button>
              ) : (
                <a
                  href={api.oauth.startUrl(provider.id)}
                  className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white"
                >
                  连接
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
