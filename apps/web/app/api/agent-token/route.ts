import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { agentStreamUrl, signAgentToken } from "@/lib/agent-token";

export const runtime = "nodejs";

export const GET = withErrorHandling(async () => {
  const { userId, workspace } = await requireWorkspace();
  const token = await signAgentToken({ sub: userId, ws: workspace.id });
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  return jsonOk({
    token,
    workspaceId: workspace.id,
    streamUrl: agentStreamUrl(workspace.id, token),
    expiresAt,
  });
});
