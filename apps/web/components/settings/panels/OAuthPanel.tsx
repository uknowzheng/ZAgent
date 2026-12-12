"use client";

import { api } from "@/lib/client-api";
import { OAUTH_PROVIDERS, type OAuthConnection } from "@/lib/settings";
import { Spinner } from "@/components/ui/Loading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface OAuthPanelProps {
  connections: OAuthConnection[];
  onDisconnect: (provider: "github" | "feishu") => void;
  /** 正在撤销中的 provider（按钮显示转圈并禁用）。 */
  disconnecting?: "github" | "feishu" | null;
}

export function OAuthPanel({ connections, onDisconnect, disconnecting }: OAuthPanelProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>第三方授权</CardTitle>
        <CardDescription>
          Token 加密存储，Agent 仅在需要时通过 Connector 工具使用。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {OAUTH_PROVIDERS.map((provider) => {
            const connection = connections.find((item) => item.provider === provider.id);
            return (
              <li
                key={provider.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-slate-100 px-4 py-3 transition hover:border-brand-100"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-700">{provider.name}</p>
                    {connection ? (
                      <Badge variant="success">已授权</Badge>
                    ) : (
                      <Badge variant="secondary">未连接</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{provider.hint}</p>
                  {connection && (
                    <p className="mt-1 truncate text-[11px] text-brand-600">
                      授权范围 · {connection.scopes.join(", ") || "default"}
                    </p>
                  )}
                </div>
                {connection ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => onDisconnect(provider.id)}
                    disabled={disconnecting === provider.id}
                  >
                    {disconnecting === provider.id && <Spinner className="size-3" />}
                    {disconnecting === provider.id ? "撤销中…" : "撤销"}
                  </Button>
                ) : (
                  <Button asChild size="sm">
                    <a href={api.oauth.startUrl(provider.id)}>连接</a>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
