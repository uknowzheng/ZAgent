import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { deleteModelCredential } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ provider: z.string().min(1).max(64) });

/** 删除某 Provider 的登录凭据（API Key 或 OAuth）。 */
export const POST = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const body = bodySchema.parse(await req.json());
  await deleteModelCredential(workspace.id, body.provider);
  return jsonOk({ ok: true as const });
});
