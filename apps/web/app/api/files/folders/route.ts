import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { assertDepth, assertFileName, assertNoDuplicate, mapFile } from "@/lib/files";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().min(1),
  parentId: z.string().uuid().nullable().optional(),
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const name = assertFileName(body.data.name);
  const parentId = body.data.parentId ?? null;
  await assertDepth(workspace.id, parentId);
  await assertNoDuplicate(workspace.id, parentId, name);

  const admin = adminClient();
  const { data, error } = await admin
    .from("files")
    .insert({
      workspace_id: workspace.id,
      parent_id: parentId,
      type: "folder",
      name,
      mime: null,
      size_bytes: 0,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new ZAgentError("duplicate_name", "a file with this name already exists", 409);
    }
    if (/max folder depth/i.test(error.message)) {
      throw new ZAgentError("max_depth", "max folder depth is 5", 422);
    }
    throw new ZAgentError("storage_error", error.message, 500);
  }

  return jsonOk(mapFile(data), 201);
});
