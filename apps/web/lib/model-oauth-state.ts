/**
 * Web 端 OAuth 的公开回调状态（无状态，跨 Serverless 实例可用）。
 *
 * pi-ai 的浏览器登录默认监听 127.0.0.1 的本地回调端口，部署到 Vercel 后浏览器
 * 无法访问服务器上的 loopback 端口。OpenRouter 支持自定义 callback_url，因此这里
 * 把 PKCE verifier、工作区与有效期加密进 state token，回调路由解密后直接换 Key。
 * token 本身放在回调路径里，OpenRouter 回调时再附加 ?code=…，无需服务端会话。
 */
import { createHash, randomBytes } from "node:crypto";

import { decryptSecret, encryptSecret } from "./crypto";

export interface BrowserOauthState {
  v: 1;
  provider: "openrouter";
  workspaceId: string;
  /** PKCE code_verifier（回调换 token 时使用）；仅存在于加密 token 内。 */
  verifier: string;
  /** 发起登录的站点 origin，用于拼回调地址和成功页返回链接。 */
  origin: string;
  issuedAt: number;
  expiresAt: number;
}

/** 生成 PKCE verifier / challenge（S256）。 */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: challengeForVerifier(verifier) };
}

export function challengeForVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** 加密并编码为 URL 路径安全的 state token。 */
export async function encodeBrowserOauthState(state: BrowserOauthState): Promise<string> {
  const payload = await encryptSecret(JSON.stringify(state));
  return Buffer.from(payload, "utf8").toString("base64url");
}

/** 解密并校验 state token；非法 / 过期 / 字段缺失返回 null。 */
export async function decodeBrowserOauthState(
  token: string,
): Promise<BrowserOauthState | null> {
  try {
    const payload = Buffer.from(token, "base64url").toString("utf8");
    const parsed = JSON.parse(await decryptSecret(payload)) as Partial<BrowserOauthState>;
    if (
      parsed.v !== 1 ||
      parsed.provider !== "openrouter" ||
      typeof parsed.workspaceId !== "string" ||
      !parsed.workspaceId ||
      typeof parsed.verifier !== "string" ||
      !parsed.verifier ||
      typeof parsed.origin !== "string" ||
      !/^https?:\/\//.test(parsed.origin) ||
      typeof parsed.issuedAt !== "number" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    return parsed as BrowserOauthState;
  } catch {
    return null;
  }
}

/** 由 state 重建 OpenRouter 授权链接（面板轮询时保持「打开官方登录页」按钮可用）。 */
export function buildOpenRouterAuthorizeUrl(state: BrowserOauthState, token: string): string {
  const callbackUrl = `${state.origin}/api/model-auth/oauth/callback/openrouter/${token}`;
  const url = new URL("https://openrouter.ai/auth");
  url.searchParams.set("callback_url", callbackUrl);
  url.searchParams.set("code_challenge", challengeForVerifier(state.verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}
