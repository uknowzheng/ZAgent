import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { adminClient, requireUser } from "@/lib/auth";
import { exchangeCode, isOAuthProvider } from "@/lib/oauth";
import { encryptSecret } from "@/lib/crypto";

export const runtime = "nodejs";

export const GET = async (
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) => {
  const { provider } = await params;
  const url = new URL(request.url);
  const origin = url.origin;
  const redirectBase = `${origin}/chat`;

  if (!isOAuthProvider(provider)) {
    return NextResponse.redirect(`${redirectBase}?settings=oauth&oauth=unknown_provider`);
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const expected = store.get("zagent_oauth_state")?.value;
  store.delete("zagent_oauth_state");

  if (!code || !state || expected !== `${provider}:${state}`) {
    return NextResponse.redirect(`${redirectBase}?settings=oauth&oauth=state_mismatch`);
  }

  try {
    const { userId } = await requireUser();
    const tokens = await exchangeCode(provider, code, origin);
    const admin = adminClient();
    // 本次授权没下发 refresh_token 时（应用未开离线/过期令牌）保留上次保存的 refresh，避免一次重连把唯一可刷新凭据冲掉。
    const { data: existing } = await admin
      .from("oauth_connections")
      .select("refresh_enc")
      .eq("user_id", userId)
      .eq("provider", provider)
      .maybeSingle();
    const { error } = await admin.from("oauth_connections").upsert(
      {
        user_id: userId,
        provider,
        access_enc: await encryptSecret(tokens.accessToken),
        refresh_enc: tokens.refreshToken
          ? await encryptSecret(tokens.refreshToken)
          : (existing?.refresh_enc ?? null),
        scopes: tokens.scopes,
        expires_at: tokens.expiresAt,
        status: "active",
      },
      { onConflict: "user_id,provider" },
    );
    if (error) throw error;
    return NextResponse.redirect(`${redirectBase}?settings=oauth&oauth=ok&provider=${provider}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "oauth_failed";
    return NextResponse.redirect(
      `${redirectBase}?settings=oauth&oauth=error&provider=${provider}&message=${encodeURIComponent(message)}`,
    );
  }
};
