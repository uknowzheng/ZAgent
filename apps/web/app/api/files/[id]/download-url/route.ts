import { ZAgentError } from "@zagent/shared/errors";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { loadFile } from "@/lib/files";
import { presignDownload } from "@/lib/r2";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_request: Request, { params }: Params) => {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const row = await loadFile(id, workspace.id);

  if (row.type !== "file" || !row.r2_key) {
    throw new ZAgentError("invalid_input", "folder has no downloadable object", 400);
  }

  const url = await presignDownload(row.r2_key);
  return jsonOk({ url, expiresIn: 300, name: row.name, mime: row.mime });
});
