"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { CONNECTOR_PROVIDERS, type ConnectorConnection } from "@/lib/settings";
import { Spinner } from "@/components/ui/Loading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";

interface ConnectorPanelProps {
  connections: ConnectorConnection[];
  onDisconnect: (provider: "github" | "feishu") => void;
  /** 正在删除中的 provider（按钮显示转圈并禁用）。 */
  disconnecting?: "github" | "feishu" | null;
  /** Token 保存成功后回调上层刷新连接状态。 */
  onTokenSaved?: () => void;
}

/**
 * 第三方 Token：每个服务商分别粘贴 Token（加密存储、保存前校验），
 * Agent 用 Connector 工具读取 GitHub 仓库 / Issue、飞书云盘与文档。
 */
export function ConnectorPanel({ connections, onDisconnect, disconnecting, onTokenSaved }: ConnectorPanelProps) {
  const [tokens, setTokens] = useState<Partial<Record<"github" | "feishu", string>>>({});
  const [saving, setSaving] = useState<"github" | "feishu" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function saveToken(provider: (typeof CONNECTOR_PROVIDERS)[number]) {
    const token = (tokens[provider.id] ?? "").trim();
    if (!token || saving) return;
    setSaving(provider.id);
    setNotice(null);
    try {
      const result = await api.connectors.saveToken(provider.id, token);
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
        <CardTitle>第三方 Token</CardTitle>
        <CardDescription>
          每个服务商分别粘贴 Token 即可（加密存储、保存前校验），Agent 可用 Connector 工具读取 GitHub
          仓库 / Issue、飞书云盘与文档。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && (
          <Notice tone={notice.tone} onClose={() => setNotice(null)}>
            {notice.text}
          </Notice>
        )}
        {CONNECTOR_PROVIDERS.map((provider) => {
          const connection = connections.find((item) => item.provider === provider.id);
          const isActive = connection?.status === "active";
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
                      <Badge variant="success">Token 已配置</Badge>
                    ) : connection ? (
                      <Badge variant="destructive">
                        {connection.status === "expired" ? "已过期" : "已撤销"}
                      </Badge>
                    ) : (
                      <Badge variant="secondary">未配置</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{provider.hint}</p>
                  {connection && (
                    <p className="mt-1 truncate text-[11px] text-brand-600">
                      {`手动 Token${connection.keyHint ? ` · ${connection.keyHint}` : ""}`}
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
                    {disconnecting === provider.id ? "删除中…" : "删除 Token"}
                  </Button>
                )}
              </div>

              {/* 手动 Token 配置：粘贴后先验再加密保存；已配置时可在此粘贴新 Token 覆盖。 */}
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
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
