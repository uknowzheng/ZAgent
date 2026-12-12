"use client";

import type { MouseEvent as ReactMouseEvent } from "react";
import { api } from "@/lib/client-api";
import { OAUTH_PROVIDERS, type OAuthConnection } from "@/lib/settings";
import { Spinner } from "@/components/ui/Loading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/**
 * 点击「连接」→ 在新窗口打开官方授权页（原页面不动）。
 * 显式 window.open 能保住 opener，授权结果页才能 postMessage 通知本页并关掉自己；
 * 被浏览器拦截返回 null 时放行链接默认的 target="_blank" 新标签页行为兜底。
 */
function openOAuthWindow(event: ReactMouseEvent<HTMLAnchorElement>, providerId: "github" | "feishu") {
  const popup = window.open(
    event.currentTarget.href,
    `zagent-oauth-${providerId}`,
    "popup=yes,width=640,height=780",
  );
  if (popup) {
    event.preventDefault();
    popup.focus();
  }
}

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
          Token 加密存储；点「连接」会在新窗口打开 GitHub / 飞书官方授权页，授权后 Agent 即可用 Connector 工具读取仓库、Issue、云盘与文档（过期自动刷新）。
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
                        {/* 新窗口打开官方授权页；rel="opener" 让授权结果页能通知本页刷新状态并自关。 */}
                        <a
                          href={api.oauth.startUrl(provider.id)}
                          target="_blank"
                          rel="opener"
                          onClick={(event) => openOAuthWindow(event, provider.id)}
                        >
                          重新连接
                        </a>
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
                    {/* 新窗口打开官方授权页；rel="opener" 让授权结果页能通知本页刷新状态并自关。 */}
                    <a
                      href={api.oauth.startUrl(provider.id)}
                      target="_blank"
                      rel="opener"
                      onClick={(event) => openOAuthWindow(event, provider.id)}
                    >
                      连接
                    </a>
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
