"use client";

import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { api } from "@/lib/client-api";
import { OAUTH_PROVIDERS, type OAuthConnection } from "@/lib/settings";
import { Spinner } from "@/components/ui/Loading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";

/**
 * 点击「OAuth 连接」→ 在新窗口打开官方授权页（原页面不动）。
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
  /** Token 保存成功后回调上层刷新连接状态。 */
  onTokenSaved?: () => void;
}

/**
 * 第三方授权：每个服务商分别配置（Token 加密存储，Agent 用 Connector 工具读取）。
 * 主推手动粘贴 Token（免服务端配 OAuth 应用、保存前验一次）；OAuth 新窗口连接为辅
 * （需服务端配好应用凭据，好处是过期自动刷新）。两种来源同一张连接表、互斥覆盖。
 */
export function OAuthPanel({ connections, onDisconnect, disconnecting, onTokenSaved }: OAuthPanelProps) {
  const [tokens, setTokens] = useState<Partial<Record<"github" | "feishu", string>>>({});
  const [saving, setSaving] = useState<"github" | "feishu" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function saveToken(provider: (typeof OAUTH_PROVIDERS)[number]) {
    const token = (tokens[provider.id] ?? "").trim();
    if (!token || saving) return;
    setSaving(provider.id);
    setNotice(null);
    try {
      const result = await api.oauth.saveToken(provider.id, token);
      setTokens((prev) => ({ ...prev, [provider.id]: "" }));
      setNotice({
        tone: "success",
        text: `${provider.name} Token 已保存${result.accountLabel ? `（${result.accountLabel}）` : ""}，Agent 现在可以通过 Connector 工具使用该账号。`,
      });
      onTokenSaved?.();
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Token 保存失败",
      });
    } finally {
      setSaving(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>第三方授权</CardTitle>
        <CardDescription>
          每个服务商分别粘贴 Token 即可（加密存储、保存前校验），Agent 可用 Connector 工具读取 GitHub
          仓库 / Issue、飞书云盘与文档；也可以在新窗口走 OAuth 授权（需服务端配置 OAuth 应用，过期可自动刷新）。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && (
          <Notice tone={notice.tone} onClose={() => setNotice(null)}>
            {notice.text}
          </Notice>
        )}
        {OAUTH_PROVIDERS.map((provider) => {
          const connection = connections.find((item) => item.provider === provider.id);
          const isActive = connection?.status === "active";
          const isToken = connection?.source === "token";
          const saveDisabled = saving === provider.id || !(tokens[provider.id] ?? "").trim();
          return (
            <div
              key={provider.id}
              className="space-y-3 rounded-xl border border-slate-100 px-4 py-3 transition hover:border-brand-100"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-700">{provider.name}</p>
                    {isActive ? (
                      <Badge variant="success">{isToken ? "Token 已配置" : "已授权"}</Badge>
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
                      {isToken
                        ? `手动 Token${connection.keyHint ? ` · ${connection.keyHint}` : ""}`
                        : `授权范围 · ${connection.scopes.join(", ") || "default"}`}
                      {isActive ? " · Agent 可通过 Connector 工具使用" : " · 需重新配置"}
                    </p>
                  )}
                </div>
                {connection && (
                  <Button
                    variant="destructive"
                    size="sm"
                    className="shrink-0"
                    onClick={() => onDisconnect(provider.id)}
                    disabled={disconnecting === provider.id}
                  >
                    {disconnecting === provider.id && <Spinner className="size-3" />}
                    {disconnecting === provider.id ? "删除中…" : isToken ? "删除 Token" : "撤销"}
                  </Button>
                )}
              </div>

              {/* 手动 Token 配置（主推）：粘贴后先验再加密保存；已配置时可在此粘贴新 Token 覆盖。 */}
              <div className="space-y-1.5">
                <p className="text-[11px] leading-relaxed text-slate-400">{provider.tokenHelp}</p>
                <div className="flex gap-2">
                  <Input
                    type="password"
                    autoComplete="off"
                    aria-label={`粘贴${provider.name} Token`}
                    value={tokens[provider.id] ?? ""}
                    onChange={(e) => setTokens((prev) => ({ ...prev, [provider.id]: e.target.value }))}
                    placeholder={provider.tokenPlaceholder}
                    className="min-w-0 flex-1"
                  />
                  <Button size="sm" onClick={() => void saveToken(provider)} disabled={saveDisabled}>
                    {saving === provider.id && <Spinner className="size-3.5" />}
                    {saving === provider.id ? "校验保存中…" : "保存 Token"}
                  </Button>
                </div>
              </div>

              {/* OAuth 为辅：新窗口打开官方授权页（rel="opener" 让结果页通知本页刷新并自关）。 */}
              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-[11px] text-slate-400">或</span>
                <Button asChild variant="outline" size="sm">
                  <a
                    href={api.oauth.startUrl(provider.id)}
                    target="_blank"
                    rel="opener"
                    onClick={(event) => openOAuthWindow(event, provider.id)}
                  >
                    {isActive ? "OAuth 重新连接（新窗口）" : "OAuth 连接（新窗口）"}
                  </a>
                </Button>
                <span className="text-[11px] text-slate-400">需服务端配置 OAuth 应用</span>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
