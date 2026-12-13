import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { cancelModelOAuthLogin } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ sessionId: z.string().min(1) });

/** 取消进行中的 OAuth 登录会话。 */
export const POST = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const body = bodySchema.parse(await req.json());
  const snapshot = await cancelModelOAuthLogin(workspace.id, body.sessionId);
  return jsonOk(snapshot);
});
