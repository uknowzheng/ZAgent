import { NextResponse } from "next/server";

/**
 * OAuth 授权结果页（在新窗口/标签页里打开，授权回来后落地这里）：
 * - 通知打开它的原页面（window.opener）刷新连接状态并弹提示；
 * - 尝试关闭自己；关不掉（同标签页直达等情况）时展示回 ZAgent 的链接兜底。
 * 结果 token 与原有回跳参数一致：ok / error / state_mismatch / unknown_provider。
 */

export type OAuthResult = "ok" | "error" | "state_mismatch" | "unknown_provider";

const PROVIDER_LABELS: Record<string, string> = {
  github: "GitHub",
  feishu: "飞书",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function oauthResultResponse(args: {
  origin: string;
  provider: string;
  result: OAuthResult;
  message?: string;
}): NextResponse {
  const { origin, provider, result } = args;
  const message = args.message ?? "";
  const label = PROVIDER_LABELS[provider] ?? "第三方账号";
  const isOk = result === "ok";
  const title = isOk ? "授权成功" : result === "state_mismatch" ? "授权校验失败" : "授权失败";
  const detail = isOk
    ? `${label} 授权已完成，Agent 现在可以通过 Connector 工具使用该账号。`
    : result === "state_mismatch"
      ? "安全校验没有通过，请回到 ZAgent 设置页重新连接。"
      : `${label} 授权没有完成${message ? `：${message}` : "，请回到 ZAgent 设置页重试。"}`;

  const fallbackHref = `${origin}/chat?settings=oauth&oauth=${result}&provider=${encodeURIComponent(provider)}${
    message ? `&message=${encodeURIComponent(message)}` : ""
  }`;
  // JSON 载荷嵌进 <script>：把 < 转成 \u003c，避免消息里的 </script> 提前闭合脚本块。
  const payload = JSON.stringify({ type: "zagent:oauth-result", provider, result, message }).replaceAll(
    "<",
    "\\u003c",
  );
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} · ZAgent</title>
<style>
  body { font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6fbf7; color: #14532d; }
  main { text-align: center; padding: 24px; max-width: 420px; }
  h1 { font-size: 20px; margin: 0 0 12px; }
  p { margin: 0 0 20px; line-height: 1.6; color: #3f6212; }
  a { color: #15803d; font-weight: 600; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(detail)}</p>
  <p id="fallback" hidden>本窗口即将关闭；如果没有自动关闭，<a href="${escapeHtml(fallbackHref)}">点击返回 ZAgent</a>。</p>
</main>
<script>
  try {
    if (window.opener && !window.opener.closed) {
      // 只发给 opener 本身、载荷不含敏感信息，故用 "*" 投递：服务端推导的 origin 可能与
      // opener 实际地址不一致（127.0.0.1 vs localhost），写死源会让消息被浏览器丢掉；
      // opener 一侧会校验 event.origin，只认同源消息。
      window.opener.postMessage(${payload}, "*");
    }
  } catch (e) {}
  window.close();
  setTimeout(function () {
    var el = document.getElementById("fallback");
    if (el) el.hidden = false;
  }, 700);
</script>
</body>
</html>`;

  return new NextResponse(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}
