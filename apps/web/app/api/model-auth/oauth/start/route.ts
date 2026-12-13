import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { startModelOAuthLogin } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ provider: z.string().min(1).max(64) });

/** 启动 pi-ai OAuth 网页登录（进程内会话，随后用 status 轮询、answer 回答提示）。 */
export const POST = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const body = bodySchema.parse(await req.json());
  const snapshot = await startModelOAuthLogin(
    workspace.id,
    body.provider,
    new URL(req.url).origin,
  );
  return jsonOk(snapshot);
});
