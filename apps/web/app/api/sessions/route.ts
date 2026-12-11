import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import {
  applyRenormalize,
  assertSessionParent,
  mapSession,
  resolvePlacement,
} from "@/lib/sessions";

export const runtime = "nodejs";

const createSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  mode: z.enum(["plan", "execute"]).optional(),
  /** 所在文件夹 id；null / 不传 = 根目录。 */
  parentId: z.string().uuid().nullable().optional(),
  /** 插入到该会话之前（与其同属目标文件夹）。 */
  beforeId: z.string().uuid().nullable().optional(),
  /** 插入到该会话之后（与其同属目标文件夹）。 */
  afterId: z.string().uuid().nullable().optional(),
});

export const GET = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const url = new URL(request.url);
  const archived = url.searchParams.get("archived") === "true";
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 200) || 200, 500);

  const admin = adminClient();
  const { data, error } = await admin
    .from("sessions")
    .select("*")
    .eq("workspace_id", workspace.id)
    .eq("archived", archived)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({ items: (data ?? []).map(mapSession) });
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = createSchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const parentId = body.data.parentId ?? null;
  await assertSessionParent(workspace.id, parentId);
  const placement = await resolvePlacement(workspace.id, parentId, {
    beforeId: body.data.beforeId,
    afterId: body.data.afterId,
  });
  await applyRenormalize(placement.renormalize);

  const admin = adminClient();
  const { data, error } = await admin
    .from("sessions")
    .insert({
      workspace_id: workspace.id,
      parent_id: parentId,
      sort_order: placement.sortOrder,
      title: body.data.title ?? "新会话",
      mode: body.data.mode ?? "execute",
    })
    .select("*")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk(mapSession(data), 201);
});
