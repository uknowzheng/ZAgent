/**
 * 工作区级 pi-ai CredentialStore（Supabase model_credentials 表）。
 *
 * Web 端「模型登录」保存 API Key / OAuth 凭据（整个 Credential JSON AES-GCM 加密）；
 * Worker 侧 Models 通过本 Store 读取，并在 OAuth 过期时由 pi-ai 在 modify 锁内刷新回写。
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

function parseCredential(plaintext: string): Credential | undefined {
  try {
    const parsed = JSON.parse(plaintext) as Credential;
    if (parsed?.type !== "api_key" && parsed?.type !== "oauth") return undefined;
    return parsed;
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
      return parseCredential(await decryptSecret(this.env, enc));
    } catch {
      // 缺表 / 未配置 Supabase / 解密失败：视为未登录，交给上层用平台默认或报「未登录」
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
        .filter((row) => typeof row.provider === "string" && row.provider.length > 0)
        .map((row) => ({
          providerId: row.provider as string,
          type: row.credential_type === "oauth" ? ("oauth" as const) : ("api_key" as const),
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
