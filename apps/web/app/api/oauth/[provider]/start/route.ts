import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { authorizeUrl, isOAuthProvider, missingOAuthAppConfig } from "@/lib/oauth";
import { oauthResultResponse } from "@/lib/oauth-result-page";

export const runtime = "nodejs";

export const GET = async (
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) => {
  const { provider } = await params;
  if (!isOAuthProvider(provider)) {
    return NextResponse.json(
      { error: { code: "invalid_input", message: "unknown provider" } },
      { status: 400 },
    );
  }

  const origin = new URL(request.url).origin;

  try {
    await requireUser();
  } catch {
    // 在新窗口里打开的授权页：登录过期用结果页提示回主窗口重登，而不是一页 JSON。
    return oauthResultResponse({
      origin,
      provider,
      result: "error",
      message: "登录已过期，请回到 ZAgent 主窗口重新登录后再连接",
    });
  }

  const missing = missingOAuthAppConfig(provider);
  if (missing.length > 0) {
    const message = `服务端未配置 ${missing.join("、")}，请先在 apps/web/.env.local 与 apps/agent/.dev.vars 补齐 OAuth 应用凭据后重启。`;
    return oauthResultResponse({ origin, provider, result: "error", message });
  }

  const state = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  const store = await cookies();
  store.set("zagent_oauth_state", `${provider}:${state}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/oauth",
    maxAge: 600,
  });

  return NextResponse.redirect(authorizeUrl(provider, origin, state));
};
