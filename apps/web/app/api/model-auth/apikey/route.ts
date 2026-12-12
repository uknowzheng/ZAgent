import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { saveApiKeyCredential } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  provider: z.string().min(1).max(64),
  apiKey: z.string().trim().min(6).max(4096),
  /** 高级环境变量（Azure 端点 / Cloudflare Account ID 等），值均为字符串。 */
  env: z.record(z.string(), z.string().max(1024)).optional(),
});

/** API Key 登录：加密保存到当前工作区（替换该 Provider 已有登录）。 */
export const POST = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const body = bodySchema.parse(await req.json());
  const credential = await saveApiKeyCredential(
    workspace.id,
    body.provider,
    body.apiKey,
    body.env && Object.keys(body.env).length > 0 ? body.env : undefined,
  );
  return jsonOk({ provider: body.provider, credential });
});
