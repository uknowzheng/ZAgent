import { ZAgentError } from "@zagent/shared/errors";
import type { TranscriptItem } from "@zagent/shared/types";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { signAgentToken } from "@/lib/agent-token";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { userId, workspace } = await requireWorkspace();
  const { id } = await params;

  const token = await signAgentToken({ sub: userId, ws: workspace.id });
  const response = await fetch(
    `${serverEnv.agentWorkerUrl}/v1/workspaces/${workspace.id}/transcript?sessionId=${encodeURIComponent(id)}`,
    { headers: { authorization: `Bearer ${token}` }, cache: "no-store" },
  );

  const text = await response.text();
  const body = text ? (JSON.parse(text) as { items?: TranscriptItem[]; error?: { message?: string } }) : null;

  if (!response.ok) {
    throw new ZAgentError(
      "agent_error",
      body?.error?.message ?? `worker error ${response.status}`,
      502,
    );
  }

  return jsonOk({ items: body?.items ?? [] });
});
