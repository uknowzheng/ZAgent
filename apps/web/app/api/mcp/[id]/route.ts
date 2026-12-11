import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { encryptSecret } from "@/lib/crypto";

export const runtime = "nodejs";

function mapMcp(row: {
  id: string;
  workspace_id: string;
  name: string;
  transport: "http" | "sse";
  endpoint: string;
  headers_enc: string | null;
  enabled: boolean;
  created_at: string;
}) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    transport: row.transport,
    endpoint: row.endpoint,
    enabled: row.enabled,
    hasHeaders: Boolean(row.headers_enc),
    createdAt: row.created_at,
  };
}

const patchSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  transport: z.enum(["http", "sse"]).optional(),
  endpoint: z.string().url().optional(),
  headers: z.record(z.string()).nullable().optional(),
  enabled: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

async function loadMcp(id: string, workspaceId: string) {
  const admin = adminClient();
  const { data, error } = await admin
    .from("mcp_servers")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "MCP server not found", 404);
  return data;
}

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  return jsonOk(mapMcp(await loadMcp(id, workspace.id)));
});

export const PATCH = withErrorHandling(async (request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadMcp(id, workspace.id);

  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.name !== undefined) update.name = body.data.name;
  if (body.data.transport !== undefined) update.transport = body.data.transport;
  if (body.data.endpoint !== undefined) update.endpoint = body.data.endpoint;
  if (body.data.enabled !== undefined) update.enabled = body.data.enabled;
  if (body.data.headers !== undefined) {
    update.headers_enc = body.data.headers
      ? await encryptSecret(JSON.stringify(body.data.headers))
      : null;
  }
  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .from("mcp_servers")
    .update(update)
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapMcp(data));
});

export const DELETE = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadMcp(id, workspace.id);

  const admin = adminClient();
  const { error } = await admin
    .from("mcp_servers")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspace.id);
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ ok: true });
});
