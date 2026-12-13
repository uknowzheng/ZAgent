import { SupabaseModelCredentialStore } from "@/lib/model-auth-server";
import { decodeBrowserOauthState } from "@/lib/model-oauth-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_URL = "https://openrouter.ai/api/v1/auth/keys";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function page(status: number, title: string, detail: string, chatUrl?: string): Response {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} · ZAgent</title>
</head>
<body style="margin:0;font-family:ui-sans-serif,system-ui,-apple-system,'PingFang SC',sans-serif;background:#f7faf8;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px">
  <div style="width:min(460px,100%);background:#fff;border:1px solid #e6efe9;border-radius:16px;padding:28px;box-shadow:0 10px 30px rgba(15,23,42,.06)">
    <h1 style="margin:0 0 10px;font-size:18px">${escapeHtml(title)}</h1>
    <p style="margin:0;font-size:13px;line-height:1.7;color:#64748b">${escapeHtml(detail)}</p>
    ${
      chatUrl
        ? `<a href="${escapeHtml(chatUrl)}" style="display:inline-flex;margin-top:20px;height:36px;align-items:center;border-radius:10px;background:#16a34a;padding:0 14px;color:#fff;font-size:13px;font-weight:500;text-decoration:none">回到 ZAgent</a>`
        : ""
    }
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

interface OpenRouterKeyResponse {
  key?: unknown;
  error?: unknown;
  message?: unknown;
}

function failureDetail(body: OpenRouterKeyResponse, status: number): string {
  if (typeof body.message === "string") return body.message;
  if (typeof body.error === "string") return body.error;
  return `HTTP ${status}`;
}

/**
 * OpenRouter OAuth 公开回调：校验加密 state（含 PKCE verifier），用授权码换永久 Key，
 * 加密写入发起登录的工作区。不依赖本机 loopback 端口，也不依赖进程内会话。
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const state = await decodeBrowserOauthState(token);
  if (!state) {
    return page(400, "登录链接无效", "请回到 ZAgent 的「模型管理」重新发起 OpenRouter 登录。");
  }
  const chatUrl = `${state.origin}/chat`;
  if (Date.now() > state.expiresAt) {
    return page(400, "登录已过期", "请回到 ZAgent 的「模型管理」重新发起 OpenRouter 登录。", chatUrl);
  }
  const url = new URL(req.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return page(400, "OpenRouter 未完成授权", `授权失败：${oauthError}`, chatUrl);
  }
  const code = url.searchParams.get("code");
  if (!code) {
    return page(400, "缺少授权码", "请回到 ZAgent 的「模型管理」重新发起 OpenRouter 登录。", chatUrl);
  }

  let payload: OpenRouterKeyResponse;
  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: state.verifier,
        code_challenge_method: "S256",
      }),
      signal: AbortSignal.timeout(30_000),
    });
    payload = (await response.json().catch(() => ({}))) as OpenRouterKeyResponse;
    if (!response.ok) {
      return page(502, "换取 OpenRouter 凭据失败", failureDetail(payload, response.status), chatUrl);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return page(502, "换取 OpenRouter 凭据失败", message, chatUrl);
  }

  const key = typeof payload.key === "string" ? payload.key.trim() : "";
  if (!key) {
    return page(502, "换取 OpenRouter 凭据失败", "OpenRouter 未返回 API Key，请重新登录。", chatUrl);
  }

  try {
    const store = new SupabaseModelCredentialStore(state.workspaceId);
    await store.modify("openrouter", async () => ({
      type: "oauth",
      access: key,
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return page(500, "保存 OpenRouter 凭据失败", message, chatUrl);
  }

  return page(
    200,
    "OpenRouter 登录成功",
    "凭据已加密保存到你的账号，可以关闭本页回到 ZAgent 选用 OpenRouter 模型。",
    chatUrl,
  );
}
