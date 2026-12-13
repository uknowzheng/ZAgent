import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import type {
  Credential,
  CredentialInfo,
  CredentialStore,
  Provider,
} from "@earendil-works/pi-ai";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import {
  normalizeStoredModelCredential,
  providerNote,
  type ModelCatalog,
  type ModelCredentialStatus,
  type ModelProviderCatalogEntry,
} from "./model-auth";

// 模型凭据只走 API Key / Token：不注册 pi-ai OAuth 流程、不做网页登录派生
// （派生要动态 import OAuth 模块，打包环境下报 "auth derivation failed … endsWith"）。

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
      const parsed: unknown = JSON.parse(await decryptSecret(data.credential_enc));
      // 存量 OAuth 行在读路径上归一成 API Key（OpenRouter）或作废（订阅登录），不外泄 oauth 形态。
      return normalizeStoredModelCredential(providerId, parsed);
    } catch {
      return undefined;
    }
  }

  async list(): Promise<readonly CredentialInfo[]> {
    const rows = await this.rows();
    return rows
      .filter(
        (row) =>
          row.credential_type === "api_key" ||
          (row.credential_type === "oauth" && row.provider === "openrouter"),
      )
      .map((row) => ({
        providerId: row.provider,
        type: "api_key" as const,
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

  /** 目录页用的脱敏状态（不外泄密钥本身，只给末 4 位）。存量订阅 OAuth 行归一后为 undefined，不展示为已配置。 */
  async statuses(): Promise<Map<string, ModelCredentialStatus>> {
    const rows = await this.rows();
    const statuses = new Map<string, ModelCredentialStatus>();
    for (const row of rows) {
      try {
        const parsed: unknown = JSON.parse(await decryptSecret(row.credential_enc));
        const normalized = normalizeStoredModelCredential(row.provider, parsed);
        if (!normalized) continue;
        // 来源标记：落库行是 oauth 形态（列或 JSON type 任一为准）→ 面板按「已 OAuth 登录」处理，不再展示 API Key 设置。
        const viaOAuth =
          row.credential_type === "oauth" ||
          (!!parsed &&
            typeof parsed === "object" &&
            (parsed as Record<string, unknown>).type === "oauth");
        statuses.set(row.provider, {
          type: "api_key",
          updatedAt: row.updated_at,
          keyHint: `••••${normalized.key.slice(-4)}`,
          source: viaOAuth ? "oauth" : "api_key",
        });
      } catch {
        // 解密失败只影响提示展示，不影响其它 Provider 的状态
      }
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
      `${provider.name} 没有 API Key 接入方式（只有订阅网页登录），本产品只支持 API Key，请改用其它 Provider`,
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
