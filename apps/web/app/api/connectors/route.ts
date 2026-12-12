import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireUser } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { decryptSecret } from "@/lib/crypto";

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
      // 回显末 4 位便于核对粘贴的是哪把 Token；解密失败就只给状态。
      let keyHint: string | null = null;
      if (row.access_enc) {
        try {
          keyHint = `••••${(await decryptSecret(row.access_enc)).slice(-4)}`;
        } catch {
          keyHint = null;
        }
      }
      return {
        provider: row.provider,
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
