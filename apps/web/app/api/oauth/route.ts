import { ZAgentError } from "@zagent/shared/errors";
import { requireUser } from "@/lib/auth";
import { adminClient } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

export const GET = withErrorHandling(async () => {
  const { userId } = await requireUser();
  const admin = adminClient();
  const { data, error } = await admin
    .from("oauth_connections")
    .select("provider,scopes,expires_at,status,updated_at")
    .eq("user_id", userId);

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({
    items: (data ?? []).map((row) => ({
      provider: row.provider,
      scopes: row.scopes,
      expiresAt: row.expires_at,
      status: row.status,
      updatedAt: row.updated_at,
    })),
  });
});
