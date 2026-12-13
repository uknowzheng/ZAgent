import { ZAgentError } from "@zagent/shared/errors";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { getModelOAuthLoginStatus } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 轮询 OAuth 登录会话：事件流（设备码 / auth_url / 进度）、待回答问题与最终状态。 */
export const GET = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const sessionId = new URL(req.url).searchParams.get("sessionId");
  if (!sessionId) throw new ZAgentError("invalid_input", "sessionId required", 400);
  const snapshot = await getModelOAuthLoginStatus(workspace.id, sessionId);
  return jsonOk(snapshot);
});
