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
          Token 加密存储；连接后 Agent 可用 Connector 工具读取 GitHub 仓库 / Issue、飞书云盘与文档，过期会自动刷新。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {OAUTH_PROVIDERS.map((provider) => {
            const connection = connections.find((item) => item.provider === provider.id);
            const isActive = connection?.status === "active";
            return (
              <li
                key={provider.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-slate-100 px-4 py-3 transition hover:border-brand-100"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-700">{provider.name}</p>
                    {isActive ? (
                      <Badge variant="success">已授权</Badge>
                    ) : connection ? (
                      <Badge variant="destructive">
                        {connection.status === "expired" ? "已过期" : "已撤销"}
                      </Badge>
                    ) : (
                      <Badge variant="secondary">未连接</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{provider.hint}</p>
                  {connection && (
                    <p className="mt-1 truncate text-[11px] text-brand-600">
                      授权范围 · {connection.scopes.join(", ") || "default"}
                      {isActive ? " · Agent 可通过 Connector 工具使用" : " · 需重新连接"}
                    </p>
                  )}
                </div>
                {connection ? (
                  <div className="flex shrink-0 items-center gap-2">
                    {!isActive && (
                      <Button asChild size="sm">
                        <a href={api.oauth.startUrl(provider.id)}>重新连接</a>
                      </Button>
                    )}
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => onDisconnect(provider.id)}
                      disabled={disconnecting === provider.id}
                    >
                      {disconnecting === provider.id && <Spinner className="size-3" />}
                      {disconnecting === provider.id ? "撤销中…" : "撤销"}
                    </Button>
                  </div>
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
