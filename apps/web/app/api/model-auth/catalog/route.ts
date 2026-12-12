import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { buildModelCatalog } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** pi-ai 全部内置 Provider 目录 + 当前工作区登录状态（供「模型登录」面板与 Agent 模型下拉）。 */
export const GET = withErrorHandling(async () => {
  const { workspace } = await requireWorkspace();
  const catalog = await buildModelCatalog(workspace.id);
  return jsonOk(catalog);
});
