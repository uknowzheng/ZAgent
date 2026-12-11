import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import {
  applyRenormalize,
  assertSessionParent,
  loadSession,
  mapSession,
  resolvePlacement,
} from "@/lib/sessions";

export const runtime = "nodejs";

const patchSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  mode: z.enum(["plan", "execute"]).optional(),
  archived: z.boolean().optional(),
  /** 移动到该文件夹（null = 根目录）；与 beforeId / afterId 组合实现拖拽落点。 */
  parentId: z.string().uuid().nullable().optional(),
  beforeId: z.string().uuid().nullable().optional(),
  afterId: z.string().uuid().nullable().optional(),
});

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const row = await loadSession(id, workspace.id);
  return jsonOk(mapSession(row));
});

export const PATCH = withErrorHandling(async (request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const existing = await loadSession(id, workspace.id);

  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.title !== undefined) update.title = body.data.title;
  if (body.data.mode !== undefined) update.mode = body.data.mode;
  if (body.data.archived !== undefined) update.archived = body.data.archived;

  const wantsMove =
    body.data.parentId !== undefined ||
    body.data.beforeId !== undefined ||
    body.data.afterId !== undefined;

  if (wantsMove) {
    const targetParent =
      body.data.parentId !== undefined ? body.data.parentId : existing.parent_id;
    await assertSessionParent(workspace.id, targetParent);
    const placement = await resolvePlacement(workspace.id, targetParent, {
      excludeId: id,
      beforeId: body.data.beforeId,
      afterId: body.data.afterId,
    });
    await applyRenormalize(placement.renormalize);
    update.parent_id = targetParent;
    update.sort_order = placement.sortOrder;
  }

  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .from("sessions")
    .update(update)
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapSession(data));
});

export const DELETE = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  await loadSession(id, workspace.id);

  const admin = adminClient();
  const { error } = await admin
    .from("sessions")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspace.id);
  if (error) throw new ZAgentError("storage_error", error.message, 500);

  return jsonOk({ ok: true });
});
