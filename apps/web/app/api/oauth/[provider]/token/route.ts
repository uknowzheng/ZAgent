import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireUser } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { encryptSecret } from "@/lib/crypto";
import {
  MANUAL_TOKEN_SCOPE,
  isOAuthProvider,
  normalizeManualToken,
  validateProviderToken,
} from "@/lib/oauth";

export const runtime = "nodejs";

const bodySchema = z.object({ token: z.string().min(1).max(8192) });

/**
 * 手动 Token 配置（GitHub PAT / 飞书 user_access_token）：先向服务商验一次，
 * 通过后加密存进 oauth_connections（scopes=[manual_token] 做来源标记、
 * 无 refresh、expires_at 留空），Agent Connector 直接用、过期提示重新粘贴。
 * 与 OAuth 授权共用同一张连接表，两种来源互斥覆盖、各自撤销。
 */
export const POST = withErrorHandling(
  async (req: Request, { params }: { params: Promise<{ provider: string }> }) => {
    const { provider } = await params;
    if (!isOAuthProvider(provider)) {
      throw new ZAgentError("invalid_input", "unknown provider", 400);
    }
    const { userId } = await requireUser();
    const body = bodySchema.parse(await req.json());
    const token = normalizeManualToken(body.token);
    if (token.length < 10) {
      throw new ZAgentError(
        "invalid_input",
        provider === "github"
          ? "GitHub Token 太短，看起来粘贴不完整，请重新复制完整的 Personal Access Token"
          : "飞书 Token 太短，看起来粘贴不完整，请粘贴完整的 user_access_token",
        400,
      );
    }

    let accountLabel: string | null = null;
    try {
      accountLabel = (await validateProviderToken(provider, token)).accountLabel;
    } catch (error) {
      throw new ZAgentError(
        "invalid_input",
        error instanceof Error ? error.message : "Token 校验失败",
        400,
      );
    }

    const admin = adminClient();
    const { error } = await admin.from("oauth_connections").upsert(
      {
        user_id: userId,
        provider,
        access_enc: await encryptSecret(token),
        refresh_enc: null,
        scopes: [MANUAL_TOKEN_SCOPE],
        expires_at: null,
        status: "active",
      },
      { onConflict: "user_id,provider" },
    );
    if (error) throw new ZAgentError("storage_error", error.message, 500);

    return jsonOk({
      ok: true as const,
      provider,
      keyHint: `••••${token.slice(-4)}`,
      accountLabel,
    });
  },
);
