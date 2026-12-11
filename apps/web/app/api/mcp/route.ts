import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { encryptSecret } from "@/lib/crypto";

export const runtime = "nodejs";

const createSchema = z.object({
  name: z.string().min(1).max(64),
  transport: z.enum(["http", "sse"]).default("http"),
  endpoint: z.string().url(),
  headers: z.record(z.string()).optional(),
  enabled: z.boolean().optional(),
});

export const GET = withErrorHandling(async () => {
  const { workspace } = await requireWorkspace();
  const admin = adminClient();
  const { data, error } = await admin
    .from("mcp_servers")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: true });

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ items: (data ?? []).map(mapMcp) });
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = createSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const admin = adminClient();
  const { data, error } = await admin
    .from("mcp_servers")
    .insert({
      workspace_id: workspace.id,
      name: body.data.name,
      transport: body.data.transport,
      endpoint: body.data.endpoint,
      headers_enc: body.data.headers ? await encryptSecret(JSON.stringify(body.data.headers)) : null,
      enabled: body.data.enabled ?? true,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new ZAgentError("duplicate_name", "MCP name already exists", 409);
    }
    throw new ZAgentError("storage_error", error.message, 500);
  }
  return jsonOk(mapMcp(data), 201);
});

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
