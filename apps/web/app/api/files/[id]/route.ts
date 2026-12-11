import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import {
  assertDepth,
  assertFileName,
  assertNoDuplicate,
  collectR2Keys,
  loadFile,
  mapFile,
  removeObjects,
} from "@/lib/files";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  parentId: z.string().uuid().nullable().optional(),
});

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const row = await loadFile(id, workspace.id);
  return jsonOk(mapFile(row));
});

export const PATCH = withErrorHandling(async (request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const row = await loadFile(id, workspace.id);

  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.name !== undefined) {
    update.name = assertFileName(body.data.name);
  }
  if (body.data.parentId !== undefined) {
    if (body.data.parentId === id) throw new ZAgentError("invalid_input", "cannot move into itself", 400);
    await assertDepth(workspace.id, body.data.parentId);
    if (row.type === "folder" && body.data.parentId !== row.parent_id) {
      const admin = adminClient();
      const { count, error } = await admin
        .from("files")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspace.id)
        .eq("parent_id", id);
      if (error) throw new ZAgentError("storage_error", error.message, 500);
      if ((count ?? 0) > 0) {
        throw new ZAgentError("invalid_input", "moving a non-empty folder is not supported", 400);
      }
    }
    update.parent_id = body.data.parentId;
  }
  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const nextName = (update.name as string | undefined) ?? row.name;
  const nextParent =
    body.data.parentId !== undefined ? body.data.parentId : row.parent_id;
  await assertNoDuplicate(workspace.id, nextParent, nextName, id);

  const admin = adminClient();
  const { data, error } = await admin
    .from("files")
    .update(update)
    .eq("id", id)
    .eq("workspace_id", workspace.id)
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

  return jsonOk(mapFile(data));
});

export const DELETE = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const row = await loadFile(id, workspace.id);

  const keys =
    row.type === "file"
      ? row.r2_key
        ? [row.r2_key]
        : []
      : await collectR2Keys(workspace.id, id);
  const admin = adminClient();
  const { error } = await admin
    .from("files")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspace.id);
  if (error) throw new ZAgentError("storage_error", error.message, 500);

  // 元数据已删除；对象清理失败时交由 R2 生命周期兜底
  await removeObjects(keys).catch(() => undefined);
  return jsonOk({ ok: true, deletedObjects: keys.length });
});
