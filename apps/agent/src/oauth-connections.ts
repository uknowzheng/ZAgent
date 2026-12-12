/**
 * 第三方凭据（GitHub / 飞书）：读取 Web 端存入 `oauth_connections` 的加密 token，
 * 供 Connector 工具调用外部 API。两种来源共用一张表：
 * - 手动 Token 配置：用户分别粘贴的 PAT / user_access_token（scopes 含 `manual_token` 标记），
 *   不过期自动刷新，失效就提示回设置页重新粘贴；
 * - OAuth 授权：新窗口授权换到的 token，临近过期时用 refresh token 换新并回写。
 *
 * 连接记录按用户（owner）保存，Agent 只知道 workspaceId，因此先由 workspaces.owner_id 反查用户；
 * token 明文只在本次调用内停留，工具结果不回显。
 */
import type { Env } from "./env.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { q, sbGet, sbWrite } from "./supabase.js";

export type OAuthProviderId = "github" | "feishu";

/** 手动 Token 配置的 scopes 来源标记（与 Web 端 lib/oauth.ts 同步，改一处记得同步另一处）。 */
export const MANUAL_TOKEN_SCOPE = "manual_token";

export const OAUTH_PROVIDER_LABELS: Record<OAuthProviderId, string> = {
  github: "GitHub",
  feishu: "飞书",
};

interface OAuthConnectionRow {
  id: string;
  user_id: string;
  provider: OAuthProviderId;
  access_enc: string;
  refresh_enc: string | null;
  scopes: string[] | null;
  expires_at: string | null;
  status: string;
}

export interface OAuthCredential {
  provider: OAuthProviderId;
  accessToken: string;
  refreshToken?: string;
  expiresAt: string | null;
  scopes: string[];
  /** 手动粘贴的 Token（非 OAuth）：没有 refresh，调用失败时提示重新粘贴而不是自动刷新。 */
  manualToken?: boolean;
}

interface NormalizedToken {
  accessToken: string;
  refreshToken?: string;
  scopes: string[];
  expiresAt: string | null;
}

/** 应用凭据未配置（环境变量缺失）——与“授权失效”区分，错误文案要指向服务端配置而非让用户重连。 */
export class OAuthConfigurationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => asString(item)).filter((item): item is string => Boolean(item));
  }
  const scope = asString(value);
  return scope ? scope.split(/[,\s]+/).filter(Boolean) : [];
}

/**
 * 归一化 token 响应：GitHub 为顶层字段，飞书个别接口可能包一层 `{ data: { ... } }`，两者都收。
 */
export function normalizeTokenPayload(payload: unknown): NormalizedToken | undefined {
  if (!isRecord(payload)) return undefined;
  const source = isRecord(payload.data) ? payload.data : payload;
  const accessToken = asString(source.access_token ?? source.accessToken);
  if (!accessToken) return undefined;

  const expiresInRaw = source.expires_in ?? source.expiresIn;
  const expiresIn = typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw)
    ? expiresInRaw
    : undefined;
  const refreshToken = asString(source.refresh_token ?? source.refreshToken);

  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    scopes: parseScopes(source.scope ?? source.scopes),
    expiresAt: expiresIn
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : (asString(source.expires_at ?? source.expiresAt) ?? null),
  };
}

/** 提前 60s 判定过期，避免临界点上请求刚发出 token 就失效。 */
export function isTokenExpired(expiresAt: string | null | undefined, now = Date.now(), skewMs = 60_000): boolean {
  if (!expiresAt) return false;
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) && time <= now + skewMs;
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

function providerAppConfig(env: Env, provider: OAuthProviderId): {
  clientId?: string;
  clientSecret?: string;
  missing: string[];
} {
  if (provider === "github") {
    const missing = [
      ...(!env.GITHUB_CLIENT_ID ? ["GITHUB_CLIENT_ID"] : []),
      ...(!env.GITHUB_CLIENT_SECRET ? ["GITHUB_CLIENT_SECRET"] : []),
    ];
    return { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, missing };
  }
  const missing = [
    ...(!env.FEISHU_APP_ID ? ["FEISHU_APP_ID"] : []),
    ...(!env.FEISHU_APP_SECRET ? ["FEISHU_APP_SECRET"] : []),
  ];
  return { clientId: env.FEISHU_APP_ID, clientSecret: env.FEISHU_APP_SECRET, missing };
}

/** 由 workspace 反查 owner（oauth_connections 按 user_id 保存）。 */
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
  provider: OAuthProviderId,
): Promise<OAuthConnectionRow | undefined> {
  const rows = await sbGet<OAuthConnectionRow[]>(
    env,
    `oauth_connections?user_id=eq.${q(ownerId)}&provider=eq.${q(provider)}&select=id,user_id,provider,access_enc,refresh_enc,scopes,expires_at,status&limit=1`,
  );
  return rows[0];
}

/** 当前工作区已连接（status=active）的第三方账号，供本轮能力清单提示模型。读取失败降级为空。 */
export async function loadConnectedOAuthProviders(env: Env, workspaceId: string | undefined): Promise<OAuthProviderId[]> {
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
        .filter((provider): provider is OAuthProviderId => provider === "github" || provider === "feishu"),
    );
    return (["github", "feishu"] as OAuthProviderId[]).filter((provider) => active.has(provider));
  } catch {
    return [];
  }
}

async function saveRefreshedTokens(
  env: Env,
  row: OAuthConnectionRow,
  tokens: NormalizedToken & { refreshToken?: string },
): Promise<void> {
  await sbWrite<unknown>(
    env,
    `oauth_connections?id=eq.${q(row.id)}`,
    "PATCH",
    {
      access_enc: await encryptSecret(env, tokens.accessToken),
      refresh_enc: tokens.refreshToken ? await encryptSecret(env, tokens.refreshToken) : row.refresh_enc,
      scopes: tokens.scopes.length > 0 ? tokens.scopes : (row.scopes ?? []),
      expires_at: tokens.expiresAt,
      status: "active",
    },
    "return=minimal",
  );
}

async function markConnectionExpired(env: Env, rowId: string): Promise<void> {
  await sbWrite<unknown>(
    env,
    `oauth_connections?id=eq.${q(rowId)}`,
    "PATCH",
    { status: "expired" },
    "return=minimal",
  ).catch(() => undefined);
}

async function refreshOAuthToken(
  env: Env,
  provider: OAuthProviderId,
  refreshToken: string,
): Promise<NormalizedToken> {
  const label = OAUTH_PROVIDER_LABELS[provider];
  const { clientId, clientSecret, missing } = providerAppConfig(env, provider);
  if (missing.length > 0 || !clientId || !clientSecret) {
    throw new OAuthConfigurationError(
      `${label} 授权已过期且无法自动刷新：服务端未配置 ${missing.join("、") || "OAuth 应用凭据"}；请在「设置 → 第三方授权」重新连接，或直接改粘贴 Token。`,
    );
  }

  const url =
    provider === "github"
      ? "https://github.com/login/oauth/access_token"
      : "https://open.feishu.cn/open-apis/authen/v2/oauth/token";
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }
  const normalized = normalizeTokenPayload(payload);
  if (!response.ok || !normalized) {
    throw new Error(`${label} token 刷新失败 (${response.status}): ${extractErrorMessage(payload, "unknown error")}`);
  }
  return normalized;
}

/**
 * 读取可用的 access token：没有配置 / 已撤销时给出明确指引（粘贴 Token 或 OAuth 连接）；
 * 手动 Token 直接返回（不刷新）；OAuth 凭据过期且有 refresh token 则刷新并回写。
 */
export async function getOAuthCredential(
  env: Env,
  workspaceId: string,
  provider: OAuthProviderId,
): Promise<OAuthCredential> {
  const label = OAUTH_PROVIDER_LABELS[provider];
  const ownerId = await loadWorkspaceOwnerId(env, workspaceId);
  const row = await loadConnectionRow(env, ownerId, provider);
  if (!row) {
    throw new Error(
      `尚未配置${label}凭据，请先在「设置 → 第三方授权」粘贴 ${label} Token（或完成 OAuth 连接）后再试。`,
    );
  }
  if (row.status === "revoked") {
    throw new Error(`${label} 凭据已被撤销，请在「设置 → 第三方授权」重新粘贴 Token 或重新连接。`);
  }

  let accessToken: string;
  try {
    accessToken = await decryptSecret(env, row.access_enc);
  } catch {
    throw new Error(`已保存的${label}凭据无法解密，请在「设置 → 第三方授权」重新配置 Token。`);
  }

  const scopes = row.scopes ?? [];
  const isManualToken = scopes.includes(MANUAL_TOKEN_SCOPE);
  if (isManualToken) {
    if (row.status === "expired") {
      throw new Error(`${label} Token 已失效，请在「设置 → 第三方授权」重新粘贴 Token。`);
    }
    return {
      provider,
      accessToken,
      expiresAt: row.expires_at,
      scopes,
      manualToken: true,
    };
  }

  let refreshToken: string | undefined;
  if (row.refresh_enc) {
    try {
      refreshToken = await decryptSecret(env, row.refresh_enc);
    } catch {
      refreshToken = undefined;
    }
  }

  const needsRefresh = isTokenExpired(row.expires_at) || row.status === "expired";
  if (!needsRefresh) {
    return {
      provider,
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      expiresAt: row.expires_at,
      scopes,
    };
  }

  if (!refreshToken) {
    if (row.status === "active") await markConnectionExpired(env, row.id);
    throw new Error(`${label} 授权已过期且没有可用的 refresh token，请在「设置 → 第三方授权」重新连接或改粘贴 Token。`);
  }

  let refreshed: NormalizedToken;
  try {
    refreshed = await refreshOAuthToken(env, provider, refreshToken);
  } catch (error) {
    if (error instanceof OAuthConfigurationError) throw error;
    const detail = error instanceof Error ? error.message : "unknown error";
    if (/invalid_grant|expired|revoked|invalid.*token/i.test(detail)) {
      await markConnectionExpired(env, row.id);
      throw new Error(`${label} 授权已过期或已被撤销，请在「设置 → 第三方授权」重新连接或改粘贴 Token。`);
    }
    throw error;
  }

  const nextRefreshToken = refreshed.refreshToken ?? refreshToken;
  try {
    await saveRefreshedTokens(env, row, { ...refreshed, refreshToken: nextRefreshToken });
  } catch {
    throw new Error(`${label} 凭据刷新成功但保存失败，请稍后重试；如持续失败请重新连接。`);
  }

  return {
    provider,
    accessToken: refreshed.accessToken,
    refreshToken: nextRefreshToken,
    expiresAt: refreshed.expiresAt,
    scopes: refreshed.scopes.length > 0 ? refreshed.scopes : scopes,
  };
}

/** 带 token 调用外部 API（GitHub / 飞书），统一鉴权头与错误文案。 */
export async function fetchProviderJson(
  env: Env,
  workspaceId: string,
  provider: OAuthProviderId,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<unknown> {
  const label = OAUTH_PROVIDER_LABELS[provider];
  const credential = await getOAuthCredential(env, workspaceId, provider);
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

  // Token 被服务商拒绝（过期/撤销/权限不足）：手动 Token 提示重新粘贴，OAuth 提示重新连接——
  // 别让模型拿着原始 401 反复重试。
  const authHint = credential.manualToken
    ? `。已保存的${label} Token 可能已过期或权限不足，请在「设置 → 第三方授权」重新粘贴 Token`
    : `。已保存的${label}凭据可能已失效，请在「设置 → 第三方授权」重新连接或改粘贴 Token`;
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
