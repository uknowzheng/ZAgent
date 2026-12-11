import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireUser } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { decryptSecret } from "@/lib/crypto";
import { isOAuthProvider, revokeRemote } from "@/lib/oauth";

export const runtime = "nodejs";

export const DELETE = withErrorHandling(
  async (_request: Request, { params }: { params: Promise<{ provider: string }> }) => {
    const { provider } = await params;
    if (!isOAuthProvider(provider)) {
      throw new ZAgentError("invalid_input", "unknown provider", 400);
    }

    const { userId } = await requireUser();
    const admin = adminClient();
    const { data, error } = await admin
      .from("oauth_connections")
      .select("id,access_enc")
      .eq("user_id", userId)
      .eq("provider", provider)
      .maybeSingle();

    if (error) throw new ZAgentError("storage_error", error.message, 500);
    if (!data) throw new ZAgentError("not_found", "connection not found", 404);

    try {
      const token = await decryptSecret(data.access_enc);
      await revokeRemote(provider, token);
    } catch {
      // 解密或远端撤销失败也继续本地清理
    }

    const { error: deleteError } = await admin
      .from("oauth_connections")
      .delete()
      .eq("id", data.id)
      .eq("user_id", userId);
    if (deleteError) throw new ZAgentError("storage_error", deleteError.message, 500);

    return jsonOk({ ok: true });
  },
);
