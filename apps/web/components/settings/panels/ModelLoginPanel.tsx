"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client-api";
import {
  sortCatalogProviders,
  type ModelCatalog,
  type ModelProviderCatalogEntry,
} from "@/lib/model-auth";
import { cn } from "@/lib/utils";
import { PanelLoading, Spinner } from "@/components/ui/Loading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";

function credentialLabel(entry: ModelProviderCatalogEntry): string | null {
  if (entry.credential) {
    if (entry.credential.platform) return "平台已配置";
    if (entry.credential.source === "oauth") return "已登录 · OAuth";
    return "已配置 · API Key";
  }
  // 平台默认通道（openai/openrouter）即使没有个人配置，服务端环境变量有密钥时也可直接选用模型
  return entry.platformDefault ? "平台通道" : null;
}

/** 是否为用户个人配置（平台通道/平台环境变量不算，删除按钮也不对平台密钥生效）。 */
function isUserCredential(entry: ModelProviderCatalogEntry): boolean {
  return Boolean(entry.credential && !entry.credential.platform);
}

/** 高级环境变量 JSON 解析：空 = undefined；非法或非字符串值抛错给用户看。 */
function parseEnvJson(text: string): Record<string, string> | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("高级环境变量不是合法 JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("高级环境变量应是 JSON 对象，如 {\"AWS_REGION\":\"us-east-1\"}");
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") throw new Error(`环境变量 ${key} 的值必须是字符串`);
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 模型管理：pi-ai 全部内置 Provider（左列表）与凭据配置（右）。
 * 每个 Provider 分别粘贴 API Key / Token 即可（加密保存到工作区，Agent 每轮注入）；
 * 不再提供官方网页登录（OAuth 派生在打包环境不可靠，见 lib/model-auth.ts）。
 * 已配置的 Provider（OAuth 登录 / 个人 API Key / 平台通道）默认只展示状态卡，不直接展示 API Key 设置；
 * 需要更换密钥或用个人 Key 覆盖平台通道时，点状态卡上的按钮展开表单。
 */
export function ModelLoginPanel() {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");
  /** 迁移提示条可关闭（表建好后自动不再出现；未建时关掉只是收起，保存仍会报明确错误）。 */
  const [migrationBannerDismissed, setMigrationBannerDismissed] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [envJson, setEnvJson] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  /** 已配置 Provider 默认收起 API Key 表单；点状态卡按钮（更换 / 使用个人 API Key）才展开。切换 Provider 时重置。 */
  const [showApiKeyForm, setShowApiKeyForm] = useState(false);
  const [modelQuery, setModelQuery] = useState("");

  const refreshCatalog = useCallback(async () => {
    const next = await api.modelAuth.catalog();
    setCatalog(next);
    return next;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const next = await refreshCatalog();
        const sorted = sortCatalogProviders(next.providers);
        const preferred =
          sorted.find((entry) => entry.credential)?.id ??
          sorted.find((entry) => entry.id === "openai")?.id ??
          sorted[0]?.id ??
          null;
        setSelectedId(preferred);
      } catch (error) {
        setNoticeTone("error");
        setNotice(error instanceof Error ? error.message : "加载模型目录失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshCatalog]);

  const providers = useMemo(
    () => sortCatalogProviders(catalog?.providers ?? []),
    [catalog],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter(
      (entry) =>
        entry.id.toLowerCase().includes(q) ||
        entry.name.toLowerCase().includes(q) ||
        entry.models.some((model) => model.toLowerCase().includes(q)),
    );
  }, [providers, query]);

  const selected =
    providers.find((entry) => entry.id === selectedId) ?? filtered[0] ?? null;

  const showNotice = useCallback((text: string, tone: "info" | "success" | "error" = "info") => {
    setNoticeTone(tone);
    setNotice(text);
  }, []);

  function pickProvider(id: string) {
    if (id === selectedId) return;
    setSelectedId(id);
    setApiKeyInput("");
    setEnvJson("");
    setShowApiKeyForm(false);
    setModelQuery("");
  }

  async function saveApiKey() {
    if (!selected || savingKey) return;
    const key = apiKeyInput.trim();
    if (key.length < 6) {
      showNotice("请输入完整的 API Key", "error");
      return;
    }
    let env: Record<string, string> | undefined;
    try {
      env = parseEnvJson(envJson);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "高级环境变量填写有误", "error");
      return;
    }
    setSavingKey(true);
    try {
      await api.modelAuth.saveApiKey({ provider: selected.id, apiKey: key, env });
      setApiKeyInput("");
      setEnvJson("");
      setShowApiKeyForm(false);
      await refreshCatalog();
      showNotice(`${selected.name} 的 API Key 已保存。可在「Agent 设置」选择该 Provider 的模型。`, "success");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "保存失败", "error");
    } finally {
      setSavingKey(false);
    }
  }

  async function logout() {
    if (!selected || loggingOut) return;
    setLoggingOut(true);
    try {
      await api.modelAuth.logout(selected.id);
      setConfirmLogout(false);
      await refreshCatalog();
      showNotice(`已删除 ${selected.name} 的凭据`, "success");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "删除失败", "error");
    } finally {
      setLoggingOut(false);
    }
  }

  if (loading) return <PanelLoading />;

  const filteredModels = (selected?.models ?? []).filter((model) =>
    modelQuery.trim() ? model.toLowerCase().includes(modelQuery.trim().toLowerCase()) : true,
  );

  return (
    <div className="flex h-full flex-col gap-4">
      <p className="text-xs leading-relaxed text-slate-500">
        支持 pi-ai 内置 Provider 的全部模型；未配置的 Provider
        <strong className="font-medium text-slate-700"> 粘贴官方 API Key / Token </strong>
        保存即可（加密存入当前工作区，不需要网页登录）。已配置的 Provider 不再展示填写入口，需要更换时在状态卡点「更换」。
        配置后在「Agent 设置」里即可选择对应模型。
      </p>

      {catalog && !catalog.credentialsReady && !migrationBannerDismissed && (
        <Notice tone="info" onClose={() => setMigrationBannerDismissed(true)}>
          凭据存储还没建好，所以暂时保存不了 API Key（目录浏览和平台通道选模型不受影响）。
          一次性处理：打开 Supabase Dashboard → SQL Editor → New query，粘贴
          <span className="font-mono"> supabase/migrations/0002_model_credentials.sql</span>
          的全文并 Run；成功后刷新本页面即可保存。</Notice>
      )}
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
        {/* 左：Provider 列表 */}
        <div className="flex shrink-0 flex-col gap-2 md:w-56">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 Provider 或模型，如 claude、deepseek"
            aria-label="搜索 Provider 或模型"
          />
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto md:max-h-none">
            {filtered.map((entry) => {
              const active = selected?.id === entry.id;
              const status = credentialLabel(entry);
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => pickProvider(entry.id)}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none transition",
                    "focus-visible:ring-2 focus-visible:ring-ring/60",
                    active
                      ? "bg-white font-medium shadow-sm ring-1 ring-brand-200"
                      : "hover:bg-white/70",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink-900">{entry.name}</span>
                    <span className="block truncate font-mono text-[11px] text-slate-400">
                      {entry.id}
                    </span>
                  </span>
                  {status ? (
                    <Badge variant={isUserCredential(entry) ? "success" : "secondary"}>{status}</Badge>
                  ) : (
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {entry.modelCount} 模型
                    </span>
                  )}
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p className="px-3 py-6 text-center text-xs text-slate-400">
                没有匹配的 Provider{catalog ? "" : "（目录加载失败）"}
              </p>
            )}
          </div>
        </div>

        {/* 右：凭据配置 */}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {selected ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-ink-900">{selected.name}</h3>
                <span className="font-mono text-xs text-slate-400">{selected.id}</span>
                <Badge variant="secondary">{selected.modelCount} 个模型</Badge>
                {credentialLabel(selected) && (
                  <Badge variant={isUserCredential(selected) ? "success" : "secondary"}>
                    {credentialLabel(selected)}
                  </Badge>
                )}
                {selected.credential?.keyHint && (
                  <span className="font-mono text-[11px] text-slate-400">
                    {selected.credential.keyHint}
                  </span>
                )}
                {isUserCredential(selected) && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    onClick={() => setConfirmLogout(true)}
                    disabled={loggingOut}
                  >
                    {loggingOut ? <Spinner className="size-3.5" /> : null}
                    删除凭据
                  </Button>
                )}
              </div>

              {selected.note && <p className="text-xs leading-relaxed text-amber-600">{selected.note}</p>}

              {selected.platformDefault && !selected.credential && (
                <p className="text-xs leading-relaxed text-slate-500">
                  平台默认通道：使用 Agent Worker 服务端环境变量中的密钥（OPENAI_API_KEY / OPENROUTER_API_KEY），
                  可直接在「Agent 设置」选用该 Provider 的模型；保存个人 API Key 后将改用你的工作区凭据。
                </p>
              )}

              {/* API Key / Token 配置：未配置时直接展示表单；已配置（OAuth 登录 / 个人 API Key / 平台通道）默认只展示状态卡，点「更换 / 使用个人 API Key」才展开表单。 */}
              {selected.apiKey && (!selected.credential || showApiKeyForm) ? (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">使用 API Key / Token</p>
                  <Field
                    label="API Key"
                    htmlFor="model-auth-apikey"
                    hint={`粘贴 ${selected.name} 的密钥（${selected.apiKey.name}）；将加密保存，Agent 每轮按工作区注入。保存即完成该 Provider 配置（可覆盖已有凭据）。`}
                  >
                    <Input
                      id="model-auth-apikey"
                      type="password"
                      autoComplete="off"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        selected.apiKey.envVars[0]
                          ? `粘贴密钥（或对应环境变量 ${selected.apiKey.envVars[0]} 的值）`
                          : "粘贴 API Key / Token"
                      }
                    />
                  </Field>
                  <Field
                    label="高级环境变量（可选，JSON）"
                    htmlFor="model-auth-env"
                    hint="某些 Provider 还需要端点 / 区域 / 账号 ID 等，留空不填。用 Key 登录并覆盖旧的环境变量配置。"
                  >
                    <Textarea
                      id="model-auth-env"
                      rows={2}
                      value={envJson}
                      onChange={(e) => setEnvJson(e.target.value)}
                      placeholder='{"AWS_REGION":"us-east-1"}'
                    />
                  </Field>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void saveApiKey()} disabled={savingKey || !apiKeyInput.trim()}>
                      {savingKey && <Spinner className="size-3.5" />}
                      {savingKey ? "保存中…" : "保存 API Key"}
                    </Button>
                    {selected.credential && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setShowApiKeyForm(false);
                          setApiKeyInput("");
                          setEnvJson("");
                        }}
                        disabled={savingKey}
                      >
                        收起
                      </Button>
                    )}
                  </div>
                </div>
              ) : selected.credential?.source === "oauth" ? (
                <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">已通过 OAuth 登录</p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    该 Provider 已登录，无需再填写 API Key / Token，模型可直接在「Agent 设置」中选用。
                  </p>
                  {selected.apiKey && (
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => setShowApiKeyForm(true)}>
                      改用 API Key
                    </Button>
                  )}
                </div>
              ) : selected.apiKey && selected.credential ? (
                <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">
                    {selected.credential.platform ? "平台已配置" : "已配置 API Key"}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    {selected.credential.platform
                      ? `平台环境变量 ${selected.id === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY"} 已配置${
                          selected.credential.keyHint ? `（${selected.credential.keyHint}）` : ""
                        }，可直接在「Agent 设置」选用该 Provider 的模型。`
                      : `已保存 ${selected.name} 的 API Key${
                          selected.credential.keyHint ? `（${selected.credential.keyHint}）` : ""
                        }（加密存入当前工作区），可直接在「Agent 设置」选用该 Provider 的模型。`}
                  </p>
                  <Button variant="outline" size="sm" className="mt-2" onClick={() => setShowApiKeyForm(true)}>
                    {selected.credential.platform ? "使用个人 API Key" : "更换 API Key"}
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs leading-relaxed text-slate-500">
                    该 Provider 没有 API Key 接入方式（只有订阅账号网页登录）。本产品只支持 API Key / Token，
                    请改用其它 Provider 的模型。
                  </p>
                </div>
              )}

              {/* 模型列表 */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-ink-900">
                    支持的模型（{selected.modelCount}）
                  </p>
                  <Input
                    value={modelQuery}
                    onChange={(e) => setModelQuery(e.target.value)}
                    placeholder="筛选模型…"
                    aria-label="筛选模型"
                    className="ml-auto h-8 w-44 text-xs"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto font-mono text-xs leading-relaxed text-slate-600">
                  {filteredModels.map((model) => (
                    <p key={model} className="truncate py-0.5">
                      {model}
                    </p>
                  ))}
                  {filteredModels.length === 0 && (
                    <p className="py-3 text-center font-sans text-xs text-slate-400">没有匹配的模型</p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-10 text-center text-sm text-slate-400">
              从左侧选择一个 Provider 进行配置
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title={`删除 ${selected?.name ?? ""} 的凭据？`}
        description="删除后该 Provider 的模型将无法使用（除非平台环境变量另有密钥），需要时可重新粘贴 API Key 保存。"
        confirmText="删除凭据"
        destructive
        submitting={loggingOut}
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => void logout()}
      />
    </div>
  );
}
