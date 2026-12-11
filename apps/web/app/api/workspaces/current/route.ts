import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

export const GET = withErrorHandling(async () => {
  const { workspace } = await requireWorkspace();
  return jsonOk(workspace);
});
