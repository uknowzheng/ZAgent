import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

const patchSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  model: z.string().max(120).nullable().optional(),
  systemPrompt: z.string().max(8000).nullable().optional(),
  toolNames: z.array(z.string().min(1)).max(200).optional(),
  skillIds: z.array(z.string().uuid()).max(200).optional(),
  mcpIds: z.array(z.string().uuid()).max(200).optional(),
});

type Params = { params: Promise<{ id: string }> };

async function loadAgent(id: string, workspaceId: string) {
  const admin = adminClient();
  const { data, error } = await admin
    .from("agents")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "agent not found", 404);
  return data;
}

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  return jsonOk(mapAgent(await loadAgent(id, workspace.id)));
});

export const PATCH = withErrorHandling(async (request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadAgent(id, workspace.id);

  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.name !== undefined) update.name = body.data.name;
  if (body.data.model !== undefined) update.model = body.data.model;
  if (body.data.systemPrompt !== undefined) update.system_prompt = body.data.systemPrompt;
  if (body.data.toolNames !== undefined) update.tool_names = body.data.toolNames;
  if (body.data.skillIds !== undefined) update.skill_ids = body.data.skillIds;
  if (body.data.mcpIds !== undefined) update.mcp_ids = body.data.mcpIds;
  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .from("agents")
    .update(update)
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapAgent(data));
});

export const DELETE = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const agent = await loadAgent(id, workspace.id);
  if (agent.kind === "main") {
    throw new ZAgentError("invalid_input", "cannot delete the main agent", 400);
  }

  const admin = adminClient();
  const { error } = await admin
    .from("agents")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspace.id);
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ ok: true });
});

function mapAgent(row: {
  id: string;
  workspace_id: string;
  kind: "main" | "sub";
  name: string;
  model: string | null;
  system_prompt: string | null;
  tool_names: string[] | null;
  skill_ids: string[] | null;
  mcp_ids: string[] | null;
  created_at: string;
}) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    name: row.name,
    model: row.model,
    systemPrompt: row.system_prompt,
    toolNames: row.tool_names ?? [],
    skillIds: row.skill_ids ?? [],
    mcpIds: row.mcp_ids ?? [],
    createdAt: row.created_at,
  };
}
