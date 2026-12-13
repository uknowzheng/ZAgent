import { createHash } from "node:crypto";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { createModels } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import type {
  AuthEvent,
  AuthInteraction,
  AuthPrompt,
  Credential,
  CredentialInfo,
  CredentialStore,
  Provider,
} from "@earendil-works/pi-ai";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import {
  oauthFlowForProvider,
  providerNote,
  type ModelCatalog,
  type ModelCredentialStatus,
  type ModelLoginEvent,
  type ModelLoginPrompt,
  type ModelLoginSessionSnapshot,
  type ModelProviderCatalogEntry,
} from "./model-auth";

// 静态注册 OAuth 流程：避免 pi-ai 用变量 specifier 动态 import（打包环境下 import.meta.url 不可靠），
// 与 Agent Worker 侧一致；登录/刷新/toAuth 全部走打包内模块。支持 OAuth 的 Provider 保留网页登录。
registerBunOAuthFlows();

/** 全部 pi-ai 内置 Provider（进程级缓存；目录是静态生成的，构造一次即可）。 */
let cachedProviders: Provider[] | undefined;
function allProviders(): Provider[] {
  if (!cachedProviders) cachedProviders = builtinProviders();
  return cachedProviders;
}

export function findBuiltinProvider(providerId: string): Provider | undefined {
  return allProviders().find((provider) => provider.id === providerId);
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 探测 Provider 的 API Key 环境变量：用空环境跑一遍 pi-ai 的 apiKey.resolve，
 * 它读过的 ctx.env(name) 就是它认识的变量名（如 OPENAI_API_KEY、AZURE_OPENAI_API_URL…）。
 */
const envVarsCache = new Map<string, string[]>();
async function probeEnvVars(provider: Provider): Promise<string[]> {
  const cached = envVarsCache.get(provider.id);
  if (cached) return cached;
  const seen = new Set<string>();
  const apiKey = provider.auth.apiKey;
  if (apiKey) {
    const ctx = {
      env: async (name: string) => {
        seen.add(name);
        return undefined;
      },
      fileExists: async () => false,
    };
    await withTimeout(
      apiKey.resolve({ ctx, credential: undefined, signal: new AbortController().signal }),
      2000,
    );
    if (seen.size === 0 && apiKey.check) {
      await withTimeout(
        apiKey.check({ ctx, credential: undefined, signal: new AbortController().signal }),
        2000,
      );
    }
  }
  const vars = [...seen];
  envVarsCache.set(provider.id, vars);
  return vars;
}

type Admin = ReturnType<typeof adminClient>;

interface CredentialRow {
  provider: string;
  credential_type: string;
  credential_enc: string;
  updated_at: string;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    /model_credentials/.test(error.message ?? "") ||
    /Could not find the table/.test(error.message ?? "")
  );
}

const MISSING_TABLE_HINT =
  "凭据表尚未创建：请在 Supabase Dashboard → SQL Editor 执行 supabase/migrations/0002_model_credentials.sql 后重试";

/**
 * 工作区级 pi-ai CredentialStore：凭据 JSON 整体 AES-GCM 加密落 model_credentials。
 * 与 pi-ai 的契约对应：modify 是唯一写路径（序列化 read-modify-write）；read/list
 * 在缺表时降级为空（登录保存会明确报错提示迁移）。
 */
export class SupabaseModelCredentialStore implements CredentialStore {
  private chains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly workspaceId: string,
    private readonly admin: Admin = adminClient(),
  ) {}

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(providerId) ?? Promise.resolve();
    const run = prev.then(task, task);
    this.chains.set(providerId, run.catch(() => undefined));
    return run;
  }

  /** 表是否已迁移（0002）。 */
  async ready(): Promise<boolean> {
    const { error } = await this.admin
      .from("model_credentials")
      .select("provider")
      .eq("workspace_id", this.workspaceId)
      .limit(1);
    return !isMissingTable(error);
  }

  async read(providerId: string): Promise<Credential | undefined> {
    const { data, error } = await this.admin
      .from("model_credentials")
      .select("credential_enc")
      .eq("workspace_id", this.workspaceId)
      .eq("provider", providerId)
      .maybeSingle();
    if (error) {
      if (isMissingTable(error)) return undefined;
      throw new ZAgentError("storage_error", error.message, 500);
    }
    if (!data?.credential_enc) return undefined;
    try {
      const parsed = JSON.parse(await decryptSecret(data.credential_enc)) as Credential;
      // OAuth 凭据原样交给 pi-ai 派生（两端均已静态注册流程）；形态不识别视为未登录。
      if (parsed?.type !== "api_key" && parsed?.type !== "oauth") return undefined;
      return parsed;
    } catch {
      return undefined;
    }
  }

  async list(): Promise<readonly CredentialInfo[]> {
    const rows = await this.rows();
    return rows.map((row) => ({
      providerId: row.provider,
      type: row.credential_type === "oauth" ? ("oauth" as const) : ("api_key" as const),
    }));
  }

  private async rows(): Promise<CredentialRow[]> {
    const { data, error } = await this.admin
      .from("model_credentials")
      .select("provider,credential_type,credential_enc,updated_at")
      .eq("workspace_id", this.workspaceId);
    if (error) {
      if (isMissingTable(error)) return [];
      throw new ZAgentError("storage_error", error.message, 500);
    }
    return (data ?? []) as CredentialRow[];
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return this.enqueue(providerId, async () => {
      const current = await this.read(providerId);
      const next = await fn(current);
      if (!next) return current;
      const { error } = await this.admin.from("model_credentials").upsert(
        {
          workspace_id: this.workspaceId,
          provider: providerId,
          credential_type: next.type,
          credential_enc: await encryptSecret(JSON.stringify(next)),
        },
        { onConflict: "workspace_id,provider" },
      );
      if (error) {
        if (isMissingTable(error)) throw new ZAgentError("storage_error", MISSING_TABLE_HINT, 500);
        throw new ZAgentError("storage_error", error.message, 500);
      }
      return next;
    });
  }

  async delete(providerId: string): Promise<void> {
    await this.enqueue(providerId, async () => {
      const { error } = await this.admin
        .from("model_credentials")
        .delete()
        .eq("workspace_id", this.workspaceId)
        .eq("provider", providerId);
      if (error) {
        if (isMissingTable(error)) return;
        throw new ZAgentError("storage_error", error.message, 500);
      }
    });
  }

  /** 目录页用的脱敏状态（不外泄密钥本身，只给末 4 位 / 过期时间）。 */
  async statuses(): Promise<Map<string, ModelCredentialStatus>> {
    const rows = await this.rows();
    const statuses = new Map<string, ModelCredentialStatus>();
    for (const row of rows) {
      const status: ModelCredentialStatus = {
        type: row.credential_type === "oauth" ? "oauth" : "api_key",
        updatedAt: row.updated_at,
        source: row.credential_type === "oauth" ? "oauth" : "api_key",
      };
      try {
        const parsed = JSON.parse(await decryptSecret(row.credential_enc)) as Credential;
        if (parsed.type === "api_key" && parsed.key) {
          status.keyHint = `••••${parsed.key.slice(-4)}`;
        }
        if (parsed.type === "oauth") {
          status.type = "oauth";
          status.source = "oauth";
          status.expiresAt =
            Number.isFinite(parsed.expires) && parsed.expires < Number.MAX_SAFE_INTEGER - 1
              ? new Date(parsed.expires).toISOString()
              : null;
          // OpenRouter 网页登录换到的就是永久 API Key（存在 access 里），与其它 OAuth 一样给出末 4 位提示。
          if (parsed.access) {
            status.keyHint = `••••${parsed.access.slice(-4)}`;
          }
        }
      } catch {
        // 解密失败只影响提示展示，不影响登录状态本身
      }
      statuses.set(row.provider, status);
    }
    return statuses;
  }
}

/** 平台默认通道的服务端环境变量（部署时配置在 Agent Worker；Web 进程同名变量存在时在此标「平台已配置」）。 */
const PLATFORM_ENV_KEYS: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

/** 组装目录：pi-ai 全部内置 Provider + 当前工作区登录状态（个人登录优先，其次平台通道）。 */
export async function buildModelCatalog(workspaceId: string): Promise<ModelCatalog> {
  const store = new SupabaseModelCredentialStore(workspaceId);
  const [statuses, credentialsReady] = await Promise.all([store.statuses(), store.ready()]);
  const providers: ModelProviderCatalogEntry[] = [];
  for (const provider of allProviders()) {
    let models: string[] = [];
    try {
      models = provider.getModels().map((model) => model.id);
    } catch {
      models = [];
    }
    const apiKey = provider.auth.apiKey;
    const oauth = provider.auth.oauth;
    const platformEnvName = PLATFORM_ENV_KEYS[provider.id];
    const platformDefault = platformEnvName !== undefined;
    let credential = statuses.get(provider.id) ?? null;
    if (!credential && platformEnvName) {
      const platformKey = process.env[platformEnvName]?.trim();
      if (platformKey) {
        credential = {
          type: "api_key",
          updatedAt: new Date().toISOString(),
          keyHint: `••••${platformKey.slice(-4)}`,
          platform: true,
        };
      }
    }
    providers.push({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      models,
      modelCount: models.length,
      apiKey: apiKey
        ? { name: apiKey.name, envVars: await probeEnvVars(provider) }
        : null,
      oauth: oauth
        ? {
            name: oauth.name,
            loginLabel: oauth.loginLabel,
            isSubscription: oauth.isSubscription,
            flow: oauthFlowForProvider(provider.id) ?? "browser_manual",
          }
        : null,
      note: providerNote(provider.id),
      platformDefault,
      credential,
    });
  }
  return { providers, credentialsReady };
}

/** 保存 API Key 登录（Key + 可选高级环境变量）。 */
export async function saveApiKeyCredential(
  workspaceId: string,
  providerId: string,
  key: string,
  env?: Record<string, string>,
): Promise<ModelCredentialStatus> {
  const provider = findBuiltinProvider(providerId);
  if (!provider) throw new ZAgentError("invalid_input", `未知 Provider：${providerId}`, 400);
  if (!provider.auth.apiKey) {
    throw new ZAgentError(
      "invalid_input",
      `${provider.name} 不支持 API Key 登录，请使用网页登录`,
      400,
    );
  }
  const store = new SupabaseModelCredentialStore(workspaceId);
  const credential: Credential = {
    type: "api_key",
    key,
    ...(env && Object.keys(env).length > 0 ? { env } : {}),
  };
  await store.modify(providerId, async () => credential);
  return {
    type: "api_key",
    updatedAt: new Date().toISOString(),
    keyHint: `••••${key.slice(-4)}`,
    source: "api_key",
  };
}

export async function deleteModelCredential(workspaceId: string, providerId: string): Promise<void> {
  await new SupabaseModelCredentialStore(workspaceId).delete(providerId);
}

// ---------------- OAuth 网页登录会话（interaction 桥） ----------------

interface PendingPrompt {
  id: string;
  type: ModelLoginPrompt["type"];
  message: string;
  placeholder?: string;
  options?: ModelLoginPrompt["options"];
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

interface LoginSession {
  id: string;
  workspaceId: string;
  providerId: string;
  controller: AbortController;
  events: ModelLoginEvent[];
  prompt: PendingPrompt | null;
  status: ModelLoginSessionSnapshot["status"];
  error?: string;
  createdAt: number;
}

type SessionMap = Map<string, LoginSession>;
const globalStore = globalThis as unknown as { __zagentModelLoginSessions?: SessionMap };
const sessions: SessionMap = (globalStore.__zagentModelLoginSessions ??= new Map());

const SESSION_TTL_MS = 15 * 60 * 1000;

function pruneSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      if (session.status === "running") session.controller.abort(new Error("Login cancelled"));
      sessions.delete(id);
    }
  }
}

function snapshot(session: LoginSession): ModelLoginSessionSnapshot {
  const prompt: ModelLoginPrompt | null = session.prompt
    ? {
        id: session.prompt.id,
        type: session.prompt.type,
        message: session.prompt.message,
        placeholder: session.prompt.placeholder,
        options: session.prompt.options,
      }
    : null;
  return {
    sessionId: session.id,
    providerId: session.providerId,
    status: session.status,
    events: session.events,
    prompt,
    error: session.error,
  };
}

function getSession(workspaceId: string, sessionId: string): LoginSession {
  pruneSessions();
  const session = sessions.get(sessionId);
  if (!session || session.workspaceId !== workspaceId) {
    throw new ZAgentError("not_found", "登录会话不存在或已过期，请重新开始登录", 404);
  }
  return session;
}

/** OpenAI ChatGPT 登录需要的稳定设备 ID：由工作区 id 派生 UUID（不落库、每工作区恒定）。 */
function deviceIdForWorkspace(workspaceId: string): string {
  const hex = createHash("sha256").update(workspaceId).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * 启动一次 pi-ai OAuth 登录：进程内跑 Models.login，用 HTTP 轮询承载它的
 * notify/prompt 交互（设备码事件、auth_url、手动粘贴码、select 等）。
 * 登录成功后凭据由 CredentialStore.modify 加密落库。
 */
export function startModelOAuthLogin(
  workspaceId: string,
  providerId: string,
): ModelLoginSessionSnapshot {
  pruneSessions();
  const provider = findBuiltinProvider(providerId);
  if (!provider) throw new ZAgentError("invalid_input", `未知 Provider：${providerId}`, 400);
  if (!provider.auth.oauth) {
    throw new ZAgentError("invalid_input", `${provider.name} 不支持网页登录，请使用 API Key 登录`, 400);
  }

  const session: LoginSession = {
    id: crypto.randomUUID(),
    workspaceId,
    providerId,
    controller: new AbortController(),
    events: [],
    prompt: null,
    status: "running",
    createdAt: Date.now(),
  };
  sessions.set(session.id, session);

  const interaction: AuthInteraction = {
    signal: session.controller.signal,
    notify(event: AuthEvent) {
      session.events.push(event as ModelLoginEvent);
      if (session.events.length > 80) session.events.splice(0, session.events.length - 80);
    },
    prompt(prompt: AuthPrompt): Promise<string> {
      const pending: PendingPrompt = {
        id: crypto.randomUUID(),
        type: prompt.type,
        message: prompt.message,
        placeholder: prompt.type === "select" ? undefined : prompt.placeholder,
        options: prompt.type === "select" ? [...prompt.options] : undefined,
        resolve: () => undefined,
        reject: () => undefined,
      };
      return new Promise<string>((resolve, reject) => {
        const cleanup = () => {
          prompt.signal?.removeEventListener("abort", onAbort);
          session.controller.signal.removeEventListener("abort", onAbort);
          if (session.prompt === pending) session.prompt = null;
        };
        const onAbort = () => {
          cleanup();
          reject(new Error("Login cancelled"));
        };
        pending.resolve = (value) => {
          cleanup();
          resolve(value);
        };
        pending.reject = (error) => {
          cleanup();
          reject(error);
        };
        if (prompt.signal?.aborted || session.controller.signal.aborted) {
          reject(new Error("Login cancelled"));
          return;
        }
        prompt.signal?.addEventListener("abort", onAbort, { once: true });
        session.controller.signal.addEventListener("abort", onAbort, { once: true });
        session.prompt = pending;
      });
    },
  };

  const store = new SupabaseModelCredentialStore(workspaceId);
  const models = createModels({ credentials: store, identity: { attribution: null } });
  models.setProvider(provider);

  void models
    .login(providerId, "oauth", interaction, {
      getDeviceId: () => deviceIdForWorkspace(workspaceId),
      agentName: "ZAgent",
    })
    .then(() => {
      session.status = "done";
      session.prompt = null;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      session.status = session.controller.signal.aborted ? "cancelled" : "error";
      if (session.status === "error") {
        // pi-ai 会把落库失败包装成 "Credential store modify failed for x: …"；缺表时给出可操作的中文指引
        session.error = /凭据表尚未创建|model_credentials|Could not find the table/.test(message)
          ? "登录已完成，但在保存凭据时失败：凭据表尚未创建。请先在 Supabase Dashboard → SQL Editor 执行 supabase/migrations/0002_model_credentials.sql 建表，然后重新登录一次（本次授权不能复用）。"
          : message;
      } else {
        session.error = undefined;
      }
      session.prompt = null;
    });

  return snapshot(session);
}

export function getModelOAuthLoginStatus(
  workspaceId: string,
  sessionId: string,
): ModelLoginSessionSnapshot {
  return snapshot(getSession(workspaceId, sessionId));
}

export function answerModelOAuthLoginPrompt(
  workspaceId: string,
  sessionId: string,
  promptId: string,
  value: string,
): ModelLoginSessionSnapshot {
  const session = getSession(workspaceId, sessionId);
  if (!session.prompt || session.prompt.id !== promptId) {
    throw new ZAgentError("invalid_input", "当前没有与该问题匹配的等待回答（可能已完成或已取消）", 409);
  }
  session.prompt.resolve(value);
  return snapshot(session);
}

export function cancelModelOAuthLogin(
  workspaceId: string,
  sessionId: string,
): ModelLoginSessionSnapshot {
  const session = getSession(workspaceId, sessionId);
  if (session.status === "running") {
    session.controller.abort(new Error("Login cancelled"));
    session.prompt?.reject(new Error("Login cancelled"));
  }
  return snapshot(session);
}
