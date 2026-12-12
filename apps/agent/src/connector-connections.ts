/**
 * 第三方连接器凭据（GitHub / 飞书）：读取 Web 端「第三方 Token」存入
 * `oauth_connections` 的加密 Token（用户分别粘贴的 PAT / user_access_token），
 * 供 Connector 工具调用外部 API。没有自动刷新：Token 失效（服务商 401）时
 * 错误文案直接指引回设置页重新粘贴。
 *
 * 连接记录按用户（owner）保存，Agent 只知道 workspaceId，因此先由 workspaces.owner_id 反查用户；
 * Token 明文只在本次调用内停留，工具结果不回显。
 */
import type { Env } from "./env.js";
import { decryptSecret } from "./crypto.js";
import { q, sbGet } from "./supabase.js";

export type ConnectorProviderId = "github" | "feishu";

export const CONNECTOR_PROVIDER_LABELS: Record<ConnectorProviderId, string> = {
  github: "GitHub",
  feishu: "飞书",
};

interface ConnectorConnectionRow {
  id: string;
  user_id: string;
  provider: ConnectorProviderId;
  access_enc: string;
  scopes: string[] | null;
  expires_at: string | null;
  status: string;
}

export interface ConnectorCredential {
  provider: ConnectorProviderId;
  accessToken: string;
  expiresAt: string | null;
  scopes: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!isRecord(payload)) return fallback;
  return (
    asString(payload.error_description) ??
    asString(payload.error) ??
    asString(payload.msg) ??
    asString(payload.message) ??
    fallback
  );
}

/** 由 workspace 反查 owner（连接按 user_id 保存）。 */
export async function loadWorkspaceOwnerId(env: Env, workspaceId: string): Promise<string> {
  const rows = await sbGet<Array<{ owner_id: string }>>(
    env,
    `workspaces?id=eq.${q(workspaceId)}&select=owner_id&limit=1`,
  );
  const ownerId = rows[0]?.owner_id;
  if (!ownerId) throw new Error("workspace not found");
  return ownerId;
}

async function loadConnectionRow(
  env: Env,
  ownerId: string,
  provider: ConnectorProviderId,
): Promise<ConnectorConnectionRow | undefined> {
  const rows = await sbGet<ConnectorConnectionRow[]>(
    env,
    `oauth_connections?user_id=eq.${q(ownerId)}&provider=eq.${q(provider)}&select=id,user_id,provider,access_enc,scopes,expires_at,status&limit=1`,
  );
  return rows[0];
}

/** 当前工作区已配置（status=active）的第三方账号，供本轮能力清单提示模型。读取失败降级为空。 */
export async function loadConnectedProviders(
  env: Env,
  workspaceId: string | undefined,
): Promise<ConnectorProviderId[]> {
  if (!workspaceId) return [];
  try {
    const ownerId = await loadWorkspaceOwnerId(env, workspaceId);
    const rows = await sbGet<Array<{ provider: string; status: string }>>(
      env,
      `oauth_connections?user_id=eq.${q(ownerId)}&select=provider,status`,
    );
    const active = new Set(
      rows
        .filter((row) => row.status === "active")
        .map((row) => row.provider)
        .filter((provider): provider is ConnectorProviderId => provider === "github" || provider === "feishu"),
    );
    return (["github", "feishu"] as ConnectorProviderId[]).filter((provider) => active.has(provider));
  } catch {
    return [];
  }
}

/**
 * 读取已保存的 Token：没有配置 / 已撤销 / 已过期时给出明确指引（回设置页粘贴 Token）。
 * 历史 OAuth 行同样直接用存量 access token 调用，失效由调用方 401 文案提示重新粘贴。
 */
export async function getConnectorCredential(
  env: Env,
  workspaceId: string,
  provider: ConnectorProviderId,
): Promise<ConnectorCredential> {
  const label = CONNECTOR_PROVIDER_LABELS[provider];
  const ownerId = await loadWorkspaceOwnerId(env, workspaceId);
  const row = await loadConnectionRow(env, ownerId, provider);
  if (!row) {
    throw new Error(
      `尚未配置${label}凭据，请先在「设置 → 第三方 Token」粘贴 ${label} Token 后再试。`,
    );
  }
  if (row.status === "revoked") {
    throw new Error(`${label} 凭据已被撤销，请在「设置 → 第三方 Token」重新粘贴 Token。`);
  }
  if (row.status === "expired") {
    throw new Error(`${label} Token 已失效，请在「设置 → 第三方 Token」重新粘贴 Token。`);
  }

  let accessToken: string;
  try {
    accessToken = await decryptSecret(env, row.access_enc);
  } catch {
    throw new Error(`已保存的${label}凭据无法解密，请在「设置 → 第三方 Token」重新配置 Token。`);
  }

  return {
    provider,
    accessToken,
    expiresAt: row.expires_at,
    scopes: row.scopes ?? [],
  };
}

/** 带 Token 调用外部 API（GitHub / 飞书），统一鉴权头与错误文案。 */
export async function fetchProviderJson(
  env: Env,
  workspaceId: string,
  provider: ConnectorProviderId,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<unknown> {
  const label = CONNECTOR_PROVIDER_LABELS[provider];
  const credential = await getConnectorCredential(env, workspaceId, provider);
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${credential.accessToken}`,
  };
  if (provider === "github") {
    headers.accept = "application/vnd.github+json";
    headers["x-github-api-version"] = "2022-11-28";
    headers["user-agent"] = "ZAgent";
  }

  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = text;
  }

  // Token 被服务商拒绝（过期/撤销/权限不足）：提示回设置页重新粘贴，别让模型拿着原始 401 反复重试。
  const authHint = `。已保存的${label} Token 可能已过期或权限不足，请在「设置 → 第三方 Token」重新粘贴 Token`;
  if (!response.ok) {
    const hint = response.status === 401 ? authHint : "";
    throw new Error(`${label} API 请求失败 (${response.status}): ${extractErrorMessage(payload, text.slice(0, 200) || "unknown error")}${hint}`);
  }
  // 飞书 OpenAPI 的业务错误也走 HTTP 200 + code ≠ 0（99991663=token 过期/无效）。
  if (provider === "feishu" && isRecord(payload) && typeof payload.code === "number" && payload.code !== 0) {
    const hint = payload.code === 99991663 || payload.code === 99991664 ? authHint : "";
    throw new Error(`${label} API 请求失败 (code ${payload.code}): ${extractErrorMessage(payload, "unknown error")}${hint}`);
  }
  return payload;
}
