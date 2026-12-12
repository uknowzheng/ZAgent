import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ZAgentError } from "@zagent/shared/errors";
import { requireUser } from "@/lib/auth";
import { authorizeUrl, isOAuthProvider, missingOAuthAppConfig } from "@/lib/oauth";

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

  try {
    await requireUser();
  } catch (error) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: error instanceof Error ? error.message : "unauthorized" } },
      { status: 401 },
    );
  }

  const origin = new URL(request.url).origin;
  const missing = missingOAuthAppConfig(provider);
  if (missing.length > 0) {
    const message = `服务端未配置 ${missing.join("、")}，请先在 apps/web/.env.local 与 apps/agent/.dev.vars 补齐 OAuth 应用凭据后重启。`;
    return NextResponse.redirect(
      `${origin}/chat?settings=oauth&oauth=error&provider=${provider}&message=${encodeURIComponent(message)}`,
    );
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
