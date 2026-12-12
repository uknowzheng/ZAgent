/**
 * 工作区级 pi-ai CredentialStore（Supabase model_credentials 表）。
 *
 * Web 端「模型管理」按 Provider 分别保存 API Key / Token（整个 Credential JSON AES-GCM 加密）；
 * Worker 侧 Models 通过本 Store 读取并注入。只认 API Key 形态：存量 OAuth 行在读路径上
 * 归一 —— OpenRouter 网页登录的 access 本就是永久 API Key，转成 api_key；其它
 * Provider 的订阅 OAuth 凭据直接作废（返回未登录）。这样 pi-ai 永远不会走 OAuth
 * 派生（toAuth/refresh 要动态 import，打包环境会报 derivation failed）。
 * 表未迁移（0002 未执行）时 read/list 降级为空，不影响平台默认的 OpenAI/OpenRouter 通道。
 */
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import type { Env } from "./env.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { q, sbGet, sbWrite } from "./supabase.js";

interface CredentialRow {
  provider?: string;
  credential_type?: string;
  credential_enc?: string;
}

/**
 * 把落库凭据 JSON 归一成 API Key 凭据（与 Web 端 normalizeStoredModelCredential 同一规则）：
 * api_key 原样；openrouter 存量 oauth 的 access 转 key；其它 oauth 作废。
 */
export function normalizeStoredCredential(
  providerId: string,
  raw: unknown,
): Credential | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  if (record.type === "api_key") {
    const key = typeof record.key === "string" ? record.key.trim() : "";
    if (!key) return undefined;
    const env =
      record.env && typeof record.env === "object" && !Array.isArray(record.env)
        ? (record.env as Record<string, string>)
        : undefined;
    return { type: "api_key", key, ...(env ? { env } : {}) };
  }
  if (record.type === "oauth" && providerId === "openrouter") {
    const key = typeof record.access === "string" ? record.access.trim() : "";
    if (!key) return undefined;
    return { type: "api_key", key };
  }
  return undefined;
}

/** 解密明文凭据并归一（导出供测试）。 */
export function parseStoredCredential(providerId: string, plaintext: string): Credential | undefined {
  try {
    return normalizeStoredCredential(providerId, JSON.parse(plaintext) as unknown);
  } catch {
    return undefined;
  }
}

export class SupabaseCredentialStore implements CredentialStore {
  private chains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly env: Env,
    private readonly workspaceId: string,
  ) {}

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(providerId) ?? Promise.resolve();
    const run = prev.then(task, task);
    this.chains.set(providerId, run.catch(() => undefined));
    return run;
  }

  private path(providerId?: string): string {
    const base = `model_credentials?workspace_id=eq.${q(this.workspaceId)}`;
    return providerId ? `${base}&provider=eq.${q(providerId)}&select=credential_enc&limit=1` : base;
  }

  async read(providerId: string): Promise<Credential | undefined> {
    try {
      const rows = await sbGet<CredentialRow[]>(this.env, this.path(providerId));
      const enc = rows[0]?.credential_enc;
      if (!enc) return undefined;
      return parseStoredCredential(providerId, await decryptSecret(this.env, enc));
    } catch {
      // 缺表 / 未配置 Supabase / 解密失败：视为未配置，交给上层用平台默认或报「未配置」
      return undefined;
    }
  }

  async list(): Promise<readonly CredentialInfo[]> {
    try {
      const rows = await sbGet<CredentialRow[]>(
        this.env,
        `${this.path()}&select=provider,credential_type`,
      );
      return rows
        .filter(
          (row) =>
            typeof row.provider === "string" &&
            row.provider.length > 0 &&
            (row.credential_type === "api_key" ||
              (row.credential_type === "oauth" && row.provider === "openrouter")),
        )
        .map((row) => ({
          providerId: row.provider as string,
          type: "api_key" as const,
        }));
    } catch {
      return [];
    }
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return this.enqueue(providerId, async () => {
      const current = await this.read(providerId);
      const next = await fn(current);
      if (!next) return current;
      await sbWrite(
        this.env,
        "model_credentials?on_conflict=workspace_id,provider",
        "POST",
        {
          workspace_id: this.workspaceId,
          provider: providerId,
          credential_type: next.type,
          credential_enc: await encryptSecret(this.env, JSON.stringify(next)),
        },
        "resolution=merge-duplicates,return=representation",
      );
      return next;
    });
  }

  async delete(providerId: string): Promise<void> {
    await this.enqueue(providerId, async () => {
      await sbWrite(
        this.env,
        `model_credentials?workspace_id=eq.${q(this.workspaceId)}&provider=eq.${q(providerId)}`,
        "DELETE",
      );
    });
  }
}
