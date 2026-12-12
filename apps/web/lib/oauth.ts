import { serverEnv } from "./env";

export type OAuthProvider = "github" | "feishu";

/**
 * 手动 Token 配置在 `oauth_connections.scopes` 中的来源标记（与真实授权 scopes 同列存放，
 * 免加迁移：Agent 读到它就知道这不是 OAuth 凭据、过期了不要尝试 refresh、提示重新粘贴 Token）。
 * Web 与 Agent 两边用同一个字符串，改一处记得同步另一处。
 */
export const MANUAL_TOKEN_SCOPE = "manual_token";

const PROVIDER_LABELS: Record<OAuthProvider, string> = {
  github: "GitHub",
  feishu: "飞书",
};

/** 归一化手动粘贴的 Token：trim、可脱掉误粘的 `Bearer ` 前缀与成对引号；空/过短返回空串由调用方报错。 */
export function normalizeManualToken(raw: string): string {
  let token = raw.trim();
  token = token.replace(/^bearer\s+/i, "").trim();
  token = token.replace(/^["']+|["']+$/g, "").trim();
  // 去掉 Bearer 前缀后可能还带空格分隔的残留，token 本身不含空白
  token = token.split(/\s+/)[0] ?? "";
  return token;
}

export interface ProviderTokenValidation {
  accountLabel: string | null;
}

/**
 * 保存前用服务商 API 验一次 Token（GitHub /user、飞书云盘列表）：
 * 明确无效（401 / 业务码拒绝）抛中文错误；网络抖动等不明确失败也抛错但提示重试，
 * 不把明显无效的 Token 静默存进去让 Agent 第一次调用才爆炸。
 */
export async function validateProviderToken(
  provider: OAuthProvider,
  token: string,
): Promise<ProviderTokenValidation> {
  const label = PROVIDER_LABELS[provider];
  try {
    if (provider === "github") {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "ZAgent",
        },
      });
      if (response.status === 401) {
        throw new Error(`${label} Token 无效（401）：请检查是否粘贴完整、是否已过期或被撤销。`);
      }
      if (!response.ok) {
        throw new Error(`${label} Token 校验未通过 (${response.status})，请稍后重试。`);
      }
      const data = (await response.json().catch(() => null)) as { login?: string } | null;
      return { accountLabel: data?.login ?? null };
    }

    const response = await fetch(
      "https://open.feishu.cn/open-apis/drive/v1/files?page_size=1",
      { headers: { authorization: `Bearer ${token}` } },
    );
    const payload = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
    } | null;
    if (response.status === 401 || (payload && payload.code !== 0 && payload.code !== undefined)) {
      const detail = payload?.msg ? `：${payload.msg}` : "";
      throw new Error(
        `${label} Token 无效（${response.status === 401 ? 401 : payload?.code ?? response.status}）${detail}。请确认粘贴的是 user_access_token 且未过期（约 2 小时）。`,
      );
    }
    if (!response.ok) {
      throw new Error(`${label} Token 校验未通过 (${response.status})，请稍后重试。`);
    }
    return { accountLabel: null };
  } catch (error) {
    if (error instanceof Error && /Token (无效|校验未通过)/.test(error.message)) throw error;
    throw new Error(
      `${label} Token 校验请求失败（网络问题？），请稍后重试：${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

interface TokenResult {
  accessToken: string;
  refreshToken?: string;
  scopes: string[];
  expiresAt: string | null;
}

function callbackUrl(provider: OAuthProvider, origin: string): string {
  return `${origin}/api/oauth/${provider}/callback`;
}

/** GitHub 授权范围：仓库读写由 repo 覆盖，账号资料走 read:user / user:email。 */
export const GITHUB_OAUTH_SCOPES = "repo read:user user:email";

/**
 * 飞书授权范围（增量授予）：离线刷新 + 云盘只读 + 新版文档只读 + 用户基本信息。
 * 应用需在飞书开发者后台「权限管理」预先开通这些权限（含 offline_access），否则授权页报 20027。
 */
export const FEISHU_OAUTH_SCOPES =
  "offline_access drive:drive:readonly docx:document:readonly auth:user.id:read";

/** 服务端 OAuth 应用凭据缺失清单（空数组=已配置）；缺失时授权页跳过去也换不到 token，先在开始处拦下。 */
export function missingOAuthAppConfig(provider: OAuthProvider): string[] {
  if (provider === "github") {
    return [
      ...(!process.env.GITHUB_CLIENT_ID ? ["GITHUB_CLIENT_ID"] : []),
      ...(!process.env.GITHUB_CLIENT_SECRET ? ["GITHUB_CLIENT_SECRET"] : []),
    ];
  }
  return [
    ...(!process.env.FEISHU_APP_ID ? ["FEISHU_APP_ID"] : []),
    ...(!process.env.FEISHU_APP_SECRET ? ["FEISHU_APP_SECRET"] : []),
  ];
}

export function authorizeUrl(provider: OAuthProvider, origin: string, state: string): string {
  if (provider === "github") {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID ?? "");
    url.searchParams.set("redirect_uri", callbackUrl(provider, origin));
    url.searchParams.set("scope", GITHUB_OAUTH_SCOPES);
    url.searchParams.set("state", state);
    return url.toString();
  }

  const url = new URL("https://accounts.feishu.cn/open-apis/authen/v1/authorize");
  url.searchParams.set("client_id", process.env.FEISHU_APP_ID ?? "");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", callbackUrl(provider, origin));
  url.searchParams.set("scope", FEISHU_OAUTH_SCOPES);
  url.searchParams.set("state", state);
  return url.toString();
}

async function exchangeGithub(code: string, origin: string): Promise<TokenResult> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl("github", origin),
    }),
  });
  if (!response.ok) throw new Error(`GitHub token exchange failed: ${response.status}`);
  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description ?? data.error ?? "GitHub token missing");
  }
  return {
    accessToken: data.access_token,
    // 仅当 GitHub 应用开启「过期用户令牌」时下发；有值就保存，Agent 侧可自动刷新。
    ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
    scopes: (data.scope ?? "").split(/[,\s]+/).filter(Boolean),
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null,
  };
}

async function exchangeFeishu(code: string, origin: string): Promise<TokenResult> {
  const response = await fetch("https://open.feishu.cn/open-apis/authen/v2/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: process.env.FEISHU_APP_ID,
      client_secret: process.env.FEISHU_APP_SECRET,
      code,
      redirect_uri: callbackUrl("feishu", origin),
    }),
  });
  if (!response.ok) throw new Error(`Feishu token exchange failed: ${response.status}`);
  const data = (await response.json()) as {
    code?: number;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    msg?: string;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description ?? data.error ?? data.msg ?? "Feishu token missing");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    scopes: (data.scope ?? "").split(/[,\s]+/).filter(Boolean),
    expiresAt: data.expires_in
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : null,
  };
}

export async function exchangeCode(
  provider: OAuthProvider,
  code: string,
  origin: string,
): Promise<TokenResult> {
  return provider === "github" ? exchangeGithub(code, origin) : exchangeFeishu(code, origin);
}

/** 撤销远端授权（尽力而为；失败不阻塞本地清理）。 */
export async function revokeRemote(provider: OAuthProvider, accessToken: string): Promise<void> {
  try {
    if (provider === "github") {
      await fetch(`https://api.github.com/applications/${process.env.GITHUB_CLIENT_ID}/token`, {
        method: "DELETE",
        headers: {
          authorization: `Basic ${Buffer.from(
            `${process.env.GITHUB_CLIENT_ID}:${process.env.GITHUB_CLIENT_SECRET}`,
          ).toString("base64")}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ access_token: accessToken }),
      });
    } else {
      await fetch("https://open.feishu.cn/open-apis/authen/v1/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: accessToken }),
      });
    }
  } catch {
    // 忽略远端错误
  }
}

export function isOAuthProvider(value: string): value is OAuthProvider {
  return value === "github" || value === "feishu";
}

export { serverEnv as oauthEnv };
