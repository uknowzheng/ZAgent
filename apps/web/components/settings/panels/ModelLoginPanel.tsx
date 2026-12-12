"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client-api";
import {
  OAUTH_FLOW_LABELS,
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

function credentialLabel(entry: ModelProviderCatalogEntry): string | null {
  if (entry.credential) {
    if (entry.credential.platform) return "平台已配置";
    return entry.credential.type === "oauth" ? "已登录 · 网页" : "已登录 · API Key";
  }
  // 平台默认通道（openai/openrouter）即使没有个人登录，服务端环境变量有密钥时也可直接选用模型
  return entry.platformDefault ? "平台通道" : null;
}

/** 是否为用户个人登录（平台通道/平台环境变量不算，删除按钮也不对平台密钥生效）。 */
function isUserCredential(entry: ModelProviderCatalogEntry): boolean {
  return Boolean(entry.credential && !entry.credential.platform);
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
 * 模型管理：pi-ai 全部内置 Provider（左列表）与登录凭据配置（右）。
 * 登录方式：API Key（加密保存到工作区）/ 官方网页登录（OAuth：设备码或浏览器跳转，由 pi-ai 登录流驱动）。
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

  const [session, setSession] = useState<ModelLoginSessionSnapshot | null>(null);
  const [starting, setStarting] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [promptText, setPromptText] = useState("");
  const [copied, setCopied] = useState(false);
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
      showNotice(`已删除 ${selected.name} 的登录凭据`, "success");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "删除失败", "error");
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
  const filteredModels = (selected?.models ?? []).filter((model) =>
    modelQuery.trim() ? model.toLowerCase().includes(modelQuery.trim().toLowerCase()) : true,
  );

  return (
    <div className="flex h-full flex-col gap-4">
      <p className="text-xs leading-relaxed text-slate-500">
        支持 pi-ai 内置 Provider 的全部模型；登录支持两种方式：粘贴官方
        <strong className="font-medium text-slate-700"> API Key </strong>
        或走官方
        <strong className="font-medium text-slate-700"> 网页登录（OAuth）</strong>
        （设备码 / 浏览器跳转）。凭据加密保存在当前工作区，登录后在「Agent 设置」里即可选择对应模型。
      </p>

      {catalog && !catalog.credentialsReady && !migrationBannerDismissed && (
        <Notice tone="info" onClose={() => setMigrationBannerDismissed(true)}>
          凭据存储还没建好，所以暂时保存不了登录（目录浏览和平台通道选模型不受影响）。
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

        {/* 右：登录配置 */}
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
                    {selected.credential.type === "oauth" ? "密钥 " : ""}
                    {selected.credential.keyHint}
                  </span>
                )}
                {selected.credential && expiresText(selected.credential.expiresAt) && (
                  <span className="text-[11px] text-slate-400">
                    {expiresText(selected.credential.expiresAt)}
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
                    删除登录
                  </Button>
                )}
              </div>

              {selected.note && <p className="text-xs leading-relaxed text-amber-600">{selected.note}</p>}

              {selected.platformDefault && !isUserCredential(selected) && (
                <p className="text-xs leading-relaxed text-slate-500">
                  {selected.credential?.platform
                    ? `平台环境变量 ${selected.id === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY"} 已配置${
                        selected.credential.keyHint ? `（${selected.credential.keyHint}）` : ""
                      }，可直接在「Agent 设置」选用该 Provider 的模型；保存个人登录后将改用你的工作区凭据。`
                    : "平台默认通道：使用 Agent Worker 服务端环境变量中的密钥（OPENAI_API_KEY / OPENROUTER_API_KEY），配置后无需个人登录即可在「Agent 设置」选用该 Provider 的模型；保存个人登录后将改用你的工作区凭据。"}
                </p>
              )}

              {/* 支持情况 */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-semibold text-ink-900">支持情况</p>
                <div className="flex items-start gap-2 text-xs">
                  <span aria-hidden>{selected.apiKey ? "✅" : "—"}</span>
                  <p className="text-slate-600">
                    <span className="font-medium text-slate-800">API Key 登录：</span>
                    {selected.apiKey ? (
                      <>
                        支持（{selected.apiKey.name}
                        {selected.apiKey.envVars.length > 0 && (
                          <>
                            ，环境变量{" "}
                            <span className="font-mono">
                              {selected.apiKey.envVars.join(" / ")}
                            </span>
                          </>
                        )}
                        ）
                      </>
                    ) : (
                      "不支持，请使用网页登录"
                    )}
                  </p>
                </div>
                <div className="flex items-start gap-2 text-xs">
                  <span aria-hidden>{selected.oauth ? "✅" : "—"}</span>
                  <p className="text-slate-600">
                    <span className="font-medium text-slate-800">官方网页登录（OAuth）：</span>
                    {selected.oauth ? (
                      <>
                        支持{selected.oauth.isSubscription ? "（订阅账号）" : ""} ·{" "}
                        {selected.oauth.name} · {OAUTH_FLOW_LABELS[selected.oauth.flow]}
                      </>
                    ) : (
                      "不支持，请使用 API Key 登录"
                    )}
                  </p>
                </div>
              </div>

              {/* API Key 登录 */}
              {selected.apiKey && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">使用 API Key 登录</p>
                  <Field
                    label="API Key"
                    htmlFor="model-auth-apikey"
                    hint={`粘贴 ${selected.name} 的密钥；将加密保存，Agent 每轮按工作区注入。保存即完成该 Provider 登录（可覆盖已有登录）。`}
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
                          : "粘贴 API Key"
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
                  <Button size="sm" onClick={() => void saveApiKey()} disabled={savingKey || !apiKeyInput.trim()}>
                    {savingKey && <Spinner className="size-3.5" />}
                    {savingKey ? "保存中…" : "保存 API Key 登录"}
                  </Button>
                </div>
              )}

              {/* 官方网页登录 */}
              {selected.oauth && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-ink-900">官方网页登录</p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    {selected.oauth.name}
                    {selected.oauth.isSubscription ? "（订阅账号登录）" : ""}：
                    {selected.oauth.flow === "device_code"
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
                          {event.type === "progress" ? event.message : event.message}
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
              从左侧选择一个 Provider 进行登录
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title={`删除 ${selected?.name ?? ""} 的登录？`}
        description="删除后该 Provider 的模型将无法使用（除非平台环境变量另有密钥），需要时可重新登录。"
        confirmText="删除登录"
        destructive
        submitting={loggingOut}
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => void logout()}
      />
    </div>
  );
}
