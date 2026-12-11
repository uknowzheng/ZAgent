import { ZAgentError } from "@zagent/shared/errors";
import { requireDev } from "@/lib/dev";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { signAgentToken } from "@/lib/agent-token";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";

export const GET = withErrorHandling(
  async (_request: Request, { params }: { params: Promise<{ runId: string }> }) => {
    const { userId, workspaceId } = await requireDev();
    const { runId } = await params;

    const token = await signAgentToken({ sub: userId, ws: workspaceId });
    const response = await fetch(
      `${serverEnv.agentWorkerUrl}/v1/workspaces/${workspaceId}/dev/runs/${encodeURIComponent(runId)}`,
      { headers: { authorization: `Bearer ${token}` }, cache: "no-store" },
    );

    const text = await response.text();
    const body = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ZAgentError(
        error?.code === "not_found" ? "not_found" : "agent_error",
        error?.message ?? `worker error ${response.status}`,
        response.status === 404 ? 404 : 502,
      );
    }
    return jsonOk(body);
  },
);
