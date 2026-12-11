import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { skillManifestSchema } from "@zagent/shared/skill";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

const createSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
  manifest: skillManifestSchema,
});

export const GET = withErrorHandling(async () => {
  const { workspace } = await requireWorkspace();
  const admin = adminClient();
  const { data, error } = await admin
    .from("skills")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: true });

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ items: (data ?? []).map(mapSkill) });
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = createSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const manifest = { ...body.data.manifest, name: body.data.manifest.name || body.data.name };
  const admin = adminClient();
  const { data, error } = await admin
    .from("skills")
    .insert({
      workspace_id: workspace.id,
      name: body.data.name,
      description: body.data.description ?? manifest.description ?? null,
      manifest,
      enabled: body.data.enabled ?? true,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new ZAgentError("duplicate_name", "skill name already exists", 409);
    }
    throw new ZAgentError("storage_error", error.message, 500);
  }
  return jsonOk(mapSkill(data), 201);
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
