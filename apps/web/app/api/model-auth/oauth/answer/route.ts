import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";
import { answerModelOAuthLoginPrompt } from "@/lib/model-auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  sessionId: z.string().min(1),
  promptId: z.string().min(1),
  value: z.string().max(8192),
});

/** 回答登录流程的当前问题（select 选项 id、文本、或粘贴的回调 URL / 验证码；文本可为空串）。 */
export const POST = withErrorHandling(async (req: Request) => {
  const { workspace } = await requireWorkspace();
  const body = bodySchema.parse(await req.json());
  const snapshot = answerModelOAuthLoginPrompt(
    workspace.id,
    body.sessionId,
    body.promptId,
    body.value,
  );
  return jsonOk(snapshot);
});
