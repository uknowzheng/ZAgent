import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { assertFileName, assertMime, assertNoDuplicate, mapFile } from "@/lib/files";
import { buildR2Key, objectInfo } from "@/lib/r2";

export const runtime = "nodejs";

export const GET = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const url = new URL(request.url);
  const parentId = url.searchParams.get("parentId");
  /** ?all=1 返回整棵目录树（供统一文件树 UI 一次拉取）；不带则保持按目录逐级列出。 */
  const all = url.searchParams.get("all") === "1";

  const admin = adminClient();
  let query = admin.from("files").select("*").eq("workspace_id", workspace.id);
  if (!all) {
    query = parentId ? query.eq("parent_id", parentId) : query.is("parent_id", null);
  }

  const { data, error } = await query.order("type", { ascending: true }).order("name", {
    ascending: true,
  });
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ items: (data ?? []).map(mapFile) });
});

const registerSchema = z.object({
  fileId: z.string().uuid(),
  r2Key: z.string().min(1),
  name: z.string().min(1),
  mime: z.string().min(1),
  size: z.number().int().positive(),
  parentId: z.string().uuid().nullable().optional(),
});

/** 直传完成后登记元数据（幂等：同 fileId 重复登记返回已有记录）。 */
export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = registerSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const { fileId, name, mime, size } = body.data;
  const parentId = body.data.parentId ?? null;
  const safeName = assertFileName(name);
  assertMime(mime);

  const expectedKey = buildR2Key(workspace.id, fileId, safeName);
  if (body.data.r2Key !== expectedKey) {
    throw new ZAgentError("invalid_input", "r2Key does not match file", 400);
  }

  const admin = adminClient();
  const { data: existing } = await admin
    .from("files")
    .select("*")
    .eq("id", fileId)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (existing) return jsonOk(mapFile(existing));

  const info = await objectInfo(expectedKey);
  if (!info.exists) {
    throw new ZAgentError("invalid_input", "uploaded object not found", 400);
  }
  if (info.size !== null && info.size !== size) {
    throw new ZAgentError("invalid_input", "uploaded object size mismatch", 400);
  }
  await assertNoDuplicate(workspace.id, parentId, safeName);

  const { data, error } = await admin
    .from("files")
    .insert({
      id: fileId,
      workspace_id: workspace.id,
      parent_id: parentId,
      type: "file",
      name: safeName,
      mime,
      size_bytes: size,
      r2_key: expectedKey,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new ZAgentError("duplicate_name", "a file with this name already exists", 409);
    }
    throw new ZAgentError("storage_error", error.message, 500);
  }

  return jsonOk(mapFile(data), 201);
});
