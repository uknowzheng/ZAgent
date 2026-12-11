import { serverEnv } from "./env";

export type OAuthProvider = "github" | "feishu";

interface TokenResult {
  accessToken: string;
  refreshToken?: string;
  scopes: string[];
  expiresAt: string | null;
}

function callbackUrl(provider: OAuthProvider, origin: string): string {
  return `${origin}/api/oauth/${provider}/callback`;
}

export function authorizeUrl(provider: OAuthProvider, origin: string, state: string): string {
  if (provider === "github") {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID ?? "");
    url.searchParams.set("redirect_uri", callbackUrl(provider, origin));
    url.searchParams.set("scope", "repo read:user user:email");
    url.searchParams.set("state", state);
    return url.toString();
  }

  const url = new URL("https://accounts.feishu.cn/open-apis/authen/v1/authorize");
  url.searchParams.set("client_id", process.env.FEISHU_APP_ID ?? "");
  url.searchParams.set("redirect_uri", callbackUrl(provider, origin));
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
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description ?? data.error ?? "GitHub token missing");
  }
  return {
    accessToken: data.access_token,
    scopes: (data.scope ?? "").split(/[,\s]+/).filter(Boolean),
    expiresAt: null,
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
    error?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description ?? data.error ?? "Feishu token missing");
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
