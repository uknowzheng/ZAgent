import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { planUpload } from "@/lib/files";
import { presignUpload } from "@/lib/r2";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().min(1),
  mime: z.string().min(1),
  size: z.number().int().positive(),
  parentId: z.string().uuid().nullable().optional(),
});

export const POST = withErrorHandling(async (request: Request) => {
  const { workspace } = await requireWorkspace();
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const plan = await planUpload({
    workspaceId: workspace.id,
    name: body.data.name,
    mime: body.data.mime,
    size: body.data.size,
    parentId: body.data.parentId ?? null,
  });

  const uploadUrl = await presignUpload(plan.r2Key);
  return jsonOk({
    fileId: plan.fileId,
    r2Key: plan.r2Key,
    uploadUrl,
    expiresIn: 600,
  });
});
