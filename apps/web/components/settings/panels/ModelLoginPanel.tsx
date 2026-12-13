"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client-api";
import {
  sortCatalogProviders,
  type ModelCatalog,
  type ModelLoginSessionSnapshot,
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

type AuthMethod = "api_key" | "oauth";

function isOAuthCredential(entry: ModelProviderCatalogEntry): boolean {
  return Boolean(
    entry.credential &&
      (entry.credential.type === "oauth" || entry.credential.source === "oauth"),
  );
}

function credentialLabel(entry: ModelProviderCatalogEntry): string | null {
  if (!entry.credential) return null;
  if (isOAuthCredential(entry)) return "已登录 · OAuth";
  return "已配置 · API Key";
}

function expiresText(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getTime() < Date.now()) return "已过期，建议重新登录";
  return `凭据有效期至 ${date.toLocaleDateString("zh-CN")}`;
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
 * 每个 Provider 的登录方式是二选一：API Key / Token 或官方网页登录（OAuth）。
 * 所有凭据都保存在当前用户的工作区（加密），不走平台预置密钥。
 * API Key 已配置时直接用输入框回填，可修改后保存；OAuth 已登录只提供退出登录。
 * 此面板不展示支持的模型列表（在 Agent 设置里选）。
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
  /** 当前 Provider 的配置方式：API Key 或 OAuth（二选一）。 */
  const [method, setMethod] = useState<AuthMethod>("api_key");
  const [showKey, setShowKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const [session, setSession] = useState<ModelLoginSessionSnapshot | null>(null);
  const [starting, setStarting] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [promptText, setPromptText] = useState("");
  const [copied, setCopied] = useState(false);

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

  // Provider / 凭据变化时回填：已 OAuth 登录切到 OAuth，已保存 API Key 时把 Key 填进输入框；
  // 仅支持 OAuth 的 Provider（如 GitHub Copilot）默认落在 OAuth，避免出现空白面板。
  useEffect(() => {
    if (!selected) return;
    setMethod(isOAuthCredential(selected) || !selected.apiKey ? "oauth" : "api_key");
    setApiKeyInput(
      selected.credential?.type === "api_key" ? (selected.credential.keyValue ?? "") : "",
    );
    setEnvJson(selected.credential?.env ? JSON.stringify(selected.credential.env) : "");
    setShowKey(false);
  }, [selected]);

  // OAuth 会话轮询（设备码等待、浏览器登录回调中…）
  const sessionId = session?.sessionId ?? null;
  const sessionStatus = session?.status ?? null;
  useEffect(() => {
    if (!sessionId || sessionStatus !== "running") return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const next = await api.modelAuth.oauthStatus(sessionId);
          if (cancelled) return;
          setSession(next);
          if (next.status === "done") {
            showNotice("网页登录成功，凭据已保存。可在「Agent 设置」选择该 Provider 的模型。", "success");
            void refreshCatalog().catch(() => undefined);
          } else if (next.status === "error") {
            showNotice(next.error ?? "登录失败", "error");
          }
        } catch {
          // 轮询失败先忽略，下一拍再试（会话本身在服务端进程内）
        }
      })();
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionId, sessionStatus, refreshCatalog, showNotice]);

  // 每次出现新问题时清空输入框
  const promptId = session?.prompt?.id ?? null;
  useEffect(() => {
    setPromptText("");
    setCopied(false);
  }, [promptId]);

  async function pickProvider(id: string) {
    if (id === selectedId) return;
    if (session?.status === "running") {
      try {
        await api.modelAuth.oauthCancel(session.sessionId);
      } catch {
        // 已结束的会话忽略
      }
      setSession(null);
    }
    setSelectedId(id);
    setApiKeyInput("");
    setEnvJson("");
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
      const wasConfigured = selected.credential?.type === "api_key";
      await api.modelAuth.saveApiKey({ provider: selected.id, apiKey: key, env });
      await refreshCatalog();
      showNotice(
        wasConfigured
          ? `${selected.name} 的 API Key 已更新。`
          : `${selected.name} 的 API Key 已保存。可在「Agent 设置」选择该 Provider 的模型。`,
        "success",
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "保存失败", "error");
    } finally {
      setSavingKey(false);
    }
  }

  async function logout() {
    if (!selected || loggingOut) return;
    const wasOAuth = isOAuthCredential(selected);
    setLoggingOut(true);
    try {
      await api.modelAuth.logout(selected.id);
      setConfirmLogout(false);
      await refreshCatalog();
      showNotice(wasOAuth ? `已退出 ${selected.name} 的 OAuth 登录` : `已删除 ${selected.name} 的凭据`, "success");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : wasOAuth ? "退出登录失败" : "删除失败", "error");
    } finally {
      setLoggingOut(false);
    }
  }

  async function startOAuth() {
    if (!selected || starting) return;
    setStarting(true);
    try {
      const next = await api.modelAuth.oauthStart(selected.id);
      setSession(next);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "启动网页登录失败", "error");
    } finally {
      setStarting(false);
    }
  }

  async function answerPrompt(value: string) {
    if (!session?.prompt || answering) return;
    setAnswering(true);
    try {
      const next = await api.modelAuth.oauthAnswer(session.sessionId, session.prompt.id, value);
      setSession(next);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "提交失败", "error");
    } finally {
      setAnswering(false);
    }
  }

  async function cancelSession() {
    if (!session || cancelling) return;
    setCancelling(true);
    try {
      const next = await api.modelAuth.oauthCancel(session.sessionId);
      setSession(next);
    } catch {
      setSession(null);
    } finally {
      setCancelling(false);
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // 非安全上下文或浏览器拒绝时静默失败，用户可手动复制
    }
  }

  if (loading) return <PanelLoading />;

  const sessionForSelected =
    session && selected && session.providerId === selected.id ? session : null;
  const deviceEvent = sessionForSelected?.events.findLast((e) => e.type === "device_code");
  const authUrlEvent = sessionForSelected?.events.findLast((e) => e.type === "auth_url");
  const progressEvents = (sessionForSelected?.events ?? []).filter(
    (e) => e.type === "progress" || e.type === "info",
  );
  const prompt = sessionForSelected?.prompt ?? null;

  return (
    <div className="flex h-full flex-col gap-4">
      <p className="text-xs leading-relaxed text-slate-500">
        支持 pi-ai 内置 Provider 的全部模型。每个 Provider 的配置方式二选一：
        <strong className="font-medium text-slate-700"> API Key / Token </strong>
        或
        <strong className="font-medium text-slate-700"> 官方网页登录（OAuth）</strong>
        。凭据都加密保存在你自己的账号（工作区）里：API Key 会回填到输入框，可随时修改；
        OAuth 登录后只提供退出登录。配置后在「Agent 设置」里即可选择对应模型。
      </p>

      {catalog && !catalog.credentialsReady && !migrationBannerDismissed && (
        <Notice tone="info" onClose={() => setMigrationBannerDismissed(true)}>
          凭据存储还没建好，所以暂时保存不了 API Key（目录浏览不受影响）。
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
                  onClick={() => void pickProvider(entry.id)}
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
                    <Badge variant="success">{status}</Badge>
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
                  <Badge variant="success">{credentialLabel(selected)}</Badge>
                )}
                {selected.credential?.keyHint && (
                  <span className="font-mono text-[11px] text-slate-400">
                    {selected.credential.keyHint}
                  </span>
                )}
                {selected.credential?.type === "api_key" && (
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

              {/* 配置方式二选一：未登录 / 已保存 Key 时可在 API Key 与 OAuth 间切换；
                  OAuth 已登录后不再展示切换与个人 API Key，只保留状态和退出登录。 */}
              {selected.apiKey && selected.oauth && !isOAuthCredential(selected) && (
                <div
                  role="tablist"
                  aria-label="模型登录方式"
                  className="inline-flex rounded-lg border border-slate-200 bg-white p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={method === "api_key"}
                    onClick={() => setMethod("api_key")}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-medium transition",
                      method === "api_key"
                        ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                        : "text-slate-500 hover:text-slate-700",
                    )}
                  >
                    API Key
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={method === "oauth"}
                    onClick={() => setMethod("oauth")}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-medium transition",
                      method === "oauth"
                        ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                        : "text-slate-500 hover:text-slate-700",
                    )}
                  >
                    OAuth 登录
                  </button>
                </div>
              )}

              {/* API Key：未配置时空白输入框；已配置时把保存的 Key 回填，可直接修改后保存。 */}
              {method === "api_key" && selected.apiKey && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">API Key / Token</p>
                  <Field
                    label="API Key"
                    htmlFor="model-auth-apikey"
                    hint={
                      selected.credential?.type === "api_key"
                        ? `已保存 ${selected.name} 的 API Key，可直接修改后保存（加密存入当前工作区）。`
                        : `粘贴 ${selected.name} 的密钥（${selected.apiKey.name}）；将加密保存到当前工作区，Agent 每轮注入。`
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="model-auth-apikey"
                        type={showKey ? "text" : "password"}
                        autoComplete="off"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={
                          selected.apiKey.envVars[0]
                            ? `粘贴密钥（或对应环境变量 ${selected.apiKey.envVars[0]} 的值）`
                            : "粘贴 API Key / Token"
                        }
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        onClick={() => setShowKey((value) => !value)}
                      >
                        {showKey ? "隐藏" : "显示"}
                      </Button>
                    </div>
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
                  <Button size="sm" onClick={() => void saveApiKey()} disabled={savingKey || !apiKeyInput.trim()}>
                    {savingKey && <Spinner className="size-3.5" />}
                    {savingKey
                      ? "保存中…"
                      : selected.credential?.type === "api_key"
                        ? "保存修改"
                        : "保存 API Key"}
                  </Button>
                </div>
              )}

              {/* OAuth 已登录：只展示状态与退出登录，不再展示 Key。 */}
              {method === "oauth" && isOAuthCredential(selected) && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">已通过 OAuth 登录</p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    该 Provider 已登录，无需再填写 API Key / Token，模型可直接在「Agent 设置」中选用。
                    {expiresText(selected.credential?.expiresAt)
                      ? ` ${expiresText(selected.credential?.expiresAt)}`
                      : ""}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmLogout(true)}
                    disabled={loggingOut}
                  >
                    {loggingOut ? <Spinner className="size-3.5" /> : null}
                    退出登录
                  </Button>
                </div>
              )}

              {!selected.apiKey && !selected.oauth && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs leading-relaxed text-slate-500">
                    该 Provider 暂无可用的登录方式，请改用其它 Provider 的模型。
                  </p>
                </div>
              )}

              {/* 官方网页登录：选择 OAuth 方式且尚未登录时展示；已登录只展示状态与退出登录。 */}
              {method === "oauth" && selected.oauth && !isOAuthCredential(selected) && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">官方网页登录</p>
                  {selected.credential?.type === "api_key" && (
                    <Notice tone="info">登录成功后将替换当前保存的 API Key 配置。</Notice>
                  )}
                  <p className="text-xs leading-relaxed text-slate-500">
                    {selected.oauth.name}
                    {selected.oauth.isSubscription ? "（订阅账号登录）" : ""}：
                    {selected.id === "openrouter"
                      ? "点击下方按钮打开 OpenRouter 官方登录；登录完成后会自动回到 ZAgent 并保存凭据，无需本机回调。"
                      : selected.id === "openai"
                        ? "OpenAI ChatGPT 官方登录只支持本机回调（127.0.0.1:1455），浏览器停在该地址是正常的：复制地址栏完整链接粘贴到下方即可完成登录。"
                        : selected.oauth.flow === "device_code"
                          ? "将显示设备码，打开官方验证页输入即可。"
                          : selected.oauth.flow === "device_or_browser"
                            ? "可选择设备码或浏览器跳转，两种都支持。"
                            : "打开官方登录页完成登录；若浏览器没有自动返回本页，请把跳转后的地址或验证码粘贴到下方。"}
                  </p>

                  {!sessionForSelected && (
                    <Button size="sm" onClick={() => void startOAuth()} disabled={starting}>
                      {starting && <Spinner className="size-3.5" />}
                      {starting ? "启动中…" : (selected.oauth.loginLabel ?? "使用官方账号登录")}
                    </Button>
                  )}

                  {sessionForSelected && (
                    <div className="space-y-3">
                      {deviceEvent?.type === "device_code" && (
                        <div className="space-y-2 rounded-lg border border-brand-200 bg-brand-50/60 p-3">
                          <p className="text-xs font-medium text-brand-700">
                            打开官方验证页，输入设备码：
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xl font-semibold tracking-widest text-ink-900">
                              {deviceEvent.userCode}
                            </span>
                            <Button variant="outline" size="sm" onClick={() => void copyText(deviceEvent.userCode)}>
                              {copied ? "已复制" : "复制"}
                            </Button>
                            <a
                              href={deviceEvent.verificationUri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-8 items-center rounded-lg bg-brand-600 px-3 text-sm font-medium text-white transition hover:bg-brand-700"
                            >
                              打开官方验证页
                            </a>
                          </div>
                          {deviceEvent.expiresInSeconds ? (
                            <p className="text-[11px] text-slate-500">
                              约 {Math.round(deviceEvent.expiresInSeconds / 60)} 分钟内有效，验证后本页会自动完成登录。
                            </p>
                          ) : null}
                        </div>
                      )}

                      {authUrlEvent?.type === "auth_url" && (
                        <div className="space-y-1.5">
                          <a
                            href={authUrlEvent.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 items-center rounded-lg bg-brand-600 px-3 text-sm font-medium text-white transition hover:bg-brand-700"
                          >
                            打开官方登录页
                          </a>
                          {authUrlEvent.instructions && (
                            <p className="text-[11px] leading-relaxed text-slate-500">
                              {authUrlEvent.instructions}
                            </p>
                          )}
                        </div>
                      )}

                      {progressEvents.map((event, index) => (
                        <p key={index} className="text-[11px] text-slate-500">
                          {event.message}
                        </p>
                      ))}

                      {prompt && prompt.type === "select" && (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-slate-700">{prompt.message}</p>
                          <div className="flex flex-wrap gap-2">
                            {(prompt.options ?? []).map((option) => (
                              <Button
                                key={option.id}
                                variant="outline"
                                size="sm"
                                disabled={answering}
                                onClick={() => void answerPrompt(option.id)}
                              >
                                {answering && <Spinner className="size-3.5" />}
                                {option.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      )}

                      {prompt && (prompt.type === "text" || prompt.type === "secret" || prompt.type === "manual_code") && (
                        <div className="space-y-2">
                          <Field label={prompt.message} htmlFor="model-auth-prompt">
                            <Input
                              id="model-auth-prompt"
                              type={prompt.type === "secret" ? "password" : "text"}
                              autoComplete="off"
                              value={promptText}
                              onChange={(e) => setPromptText(e.target.value)}
                              placeholder={
                                prompt.placeholder ??
                                (prompt.type === "manual_code" ? "粘贴回调地址或验证码" : undefined)
                              }
                            />
                          </Field>
                          <Button
                            size="sm"
                            disabled={answering || (prompt.type === "manual_code" && !promptText.trim())}
                            onClick={() => void answerPrompt(promptText)}
                          >
                            {answering && <Spinner className="size-3.5" />}
                            {answering ? "提交中…" : prompt.type === "manual_code" ? "提交验证码" : "提交"}
                          </Button>
                        </div>
                      )}

                      {sessionForSelected.status === "running" && (
                        <div className="flex items-center gap-3">
                          <span className="flex items-center gap-2 text-xs text-slate-500">
                            <Spinner />
                            等待官方登录完成…
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={cancelling}
                            onClick={() => void cancelSession()}
                          >
                            {cancelling ? <Spinner className="size-3.5" /> : null}
                            取消登录
                          </Button>
                        </div>
                      )}

                      {sessionForSelected.status === "done" && (
                        <Notice tone="success">登录成功，凭据已保存。</Notice>
                      )}
                      {sessionForSelected.status === "error" && (
                        <div className="space-y-2">
                          <Notice tone="error">{sessionForSelected.error ?? "登录失败，可重试"}</Notice>
                          <Button size="sm" onClick={() => void startOAuth()} disabled={starting}>
                            {starting && <Spinner className="size-3.5" />}
                            重新登录
                          </Button>
                        </div>
                      )}
                      {sessionForSelected.status === "cancelled" && (
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-slate-500">登录已取消。</span>
                          <Button variant="outline" size="sm" onClick={() => void startOAuth()} disabled={starting}>
                            {starting && <Spinner className="size-3.5" />}
                            重新登录
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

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
        title={
          selected && isOAuthCredential(selected)
            ? `退出 ${selected.name} 的 OAuth 登录？`
            : `删除 ${selected?.name ?? ""} 的凭据？`
        }
        description={
          selected && isOAuthCredential(selected)
            ? "退出后该 Provider 将恢复未配置状态，其模型需要重新登录后才能选用。"
            : "删除后该 Provider 的模型需要重新配置 API Key 后才能选用。"
        }
        confirmText={selected && isOAuthCredential(selected) ? "退出登录" : "删除凭据"}
        destructive
        submitting={loggingOut}
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => void logout()}
      />
    </div>
  );
}
