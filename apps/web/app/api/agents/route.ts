import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

const createSchema = z.object({
  name: z.string().min(1).max(64),
  model: z.string().max(120).nullable().optional(),
  systemPrompt: z.string().max(8000).nullable().optional(),
  toolNames: z.array(z.string().min(1)).max(200).optional(),
  skillIds: z.array(z.string().uuid()).max(200).optional(),
  mcpIds: z.array(z.string().uuid()).max(200).optional(),
});

export const GET = withErrorHandling(async () => {
  const { workspace } = await requireWorkspace();
  const admin = adminClient();
  const { data, error } = await admin
    .from("agents")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("kind", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ items: (data ?? []).map(mapAgent) });
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = createSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const admin = adminClient();
  const { data, error } = await admin
    .from("agents")
    .insert({
      workspace_id: workspace.id,
      kind: "sub",
      name: body.data.name,
      model: body.data.model ?? null,
      system_prompt: body.data.systemPrompt ?? null,
      tool_names: body.data.toolNames ?? [],
      skill_ids: body.data.skillIds ?? [],
      mcp_ids: body.data.mcpIds ?? [],
    })
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapAgent(data), 201);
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
