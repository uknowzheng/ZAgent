import { ensureWorkspace, requireUser } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

export const POST = withErrorHandling(async () => {
  const { userId, email } = await requireUser();
  const workspace = await ensureWorkspace(userId, email);
  return jsonOk(workspace);
});
