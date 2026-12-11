import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { requireDev } from "@/lib/dev";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { signAgentToken } from "@/lib/agent-token";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";

const querySchema = z.object({
  sessionId: z.string().optional(),
});

async function workerFetch(path: string, userId: string, workspaceId: string): Promise<unknown> {
  const token = await signAgentToken({ sub: userId, ws: workspaceId });
  const response = await fetch(`${serverEnv.agentWorkerUrl}${path}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ZAgentError(
      (error?.code as "storage_error" | undefined) ?? "agent_error",
      error?.message ?? `worker error ${response.status}`,
      502,
    );
  }
  return body;
}

export const GET = withErrorHandling(async (request: Request) => {
  const { userId, workspaceId } = await requireDev();
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({ sessionId: url.searchParams.get("sessionId") ?? undefined });
  if (!parsed.success) throw new ZAgentError("invalid_input", parsed.error.message, 400);

  const result = (await workerFetch(
    `/v1/workspaces/${workspaceId}/dev/runs`,
    userId,
    workspaceId,
  )) as { items?: Array<{ sessionId?: string }> };

  const items = parsed.data.sessionId
    ? (result.items ?? []).filter((item) => item.sessionId === parsed.data.sessionId)
    : result.items ?? [];

  return jsonOk({ items });
});
