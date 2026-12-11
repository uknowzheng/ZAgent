import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { skillManifestSchema } from "@zagent/shared/skill";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

const patchSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  description: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional(),
  manifest: skillManifestSchema.optional(),
});

type Params = { params: Promise<{ id: string }> };

async function loadSkill(id: string, workspaceId: string) {
  const admin = adminClient();
  const { data, error } = await admin
    .from("skills")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "skill not found", 404);
  return data;
}

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  return jsonOk(mapSkill(await loadSkill(id, workspace.id)));
});

export const PATCH = withErrorHandling(async (request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadSkill(id, workspace.id);

  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.name !== undefined) update.name = body.data.name;
  if (body.data.description !== undefined) update.description = body.data.description;
  if (body.data.enabled !== undefined) update.enabled = body.data.enabled;
  if (body.data.manifest !== undefined) update.manifest = body.data.manifest;
  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .from("skills")
    .update(update)
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapSkill(data));
});

export const DELETE = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadSkill(id, workspace.id);

  const admin = adminClient();
  const { error } = await admin
    .from("skills")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspace.id);
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ ok: true });
});

function mapSkill(row: {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  manifest: unknown;
  enabled: boolean;
  created_at: string;
}) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    manifest: row.manifest,
    enabled: row.enabled,
    createdAt: row.created_at,
  };
}
