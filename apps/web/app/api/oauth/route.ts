import { ZAgentError } from "@zagent/shared/errors";
import { requireUser } from "@/lib/auth";
import { adminClient } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { decryptSecret } from "@/lib/crypto";
import { MANUAL_TOKEN_SCOPE } from "@/lib/oauth";

export const runtime = "nodejs";

export const GET = withErrorHandling(async () => {
  const { userId } = await requireUser();
  const admin = adminClient();
  const { data, error } = await admin
    .from("oauth_connections")
    .select("provider,access_enc,scopes,expires_at,status,updated_at")
    .eq("user_id", userId);

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  const items = await Promise.all(
    (data ?? []).map(async (row) => {
      const scopes = Array.isArray(row.scopes) ? row.scopes : [];
      const manual = scopes.includes(MANUAL_TOKEN_SCOPE);
      // 只有手动 Token 回显末 4 位（OAuth 凭据不回显任何片段）；解密失败就只给来源与状态。
      let keyHint: string | null = null;
      if (manual && row.access_enc) {
        try {
          keyHint = `••••${(await decryptSecret(row.access_enc)).slice(-4)}`;
        } catch {
          keyHint = null;
        }
      }
      return {
        provider: row.provider,
        source: manual ? ("token" as const) : ("oauth" as const),
        keyHint,
        scopes,
        expiresAt: row.expires_at,
        status: row.status,
        updatedAt: row.updated_at,
      };
    }),
  );
  return jsonOk({ items });
});
