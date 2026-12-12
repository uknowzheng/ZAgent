/**
 * 把模型供应商的原始报错（常常是一坨带 previous_errors 的 JSON）翻成给用户看的中文说明。
 * 原始 detail 只进 Worker 日志，不直接甩到聊天界面上。
 */

function formatResetTime(raw: string): string | null {
  const match = raw.match(/"X-RateLimit-Reset"\s*:\s*"?(\d{10,})"?/);
  if (!match) return null;
  const ms = Number(match[1]);
  if (!Number.isFinite(ms)) return null;
  try {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(ms));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value;
    const month = pick("month");
    const day = pick("day");
    const hour = pick("hour");
    const minute = pick("minute");
    if (!month || !day || !hour || !minute) return null;
    return `${month}月${day}日 ${hour}:${minute}`;
  } catch {
    return null;
  }
}

export function describeAgentError(raw: string): string {
  const text = raw ?? "";

  // OpenRouter 免费层每日额度用完（50 次/天）
  if (/free-models-per-day|free_tier_daily|free-models-per-day/i.test(text)) {
    const reset = formatResetTime(text);
    const when = reset ? `，将于北京时间 ${reset} 重置` : "，将于次日重置";
    return (
      `免费模型今日额度已用完（50 次/天）${when}。` +
      "给 OpenRouter 充值 $10 可解锁每天 1000 次免费请求；如果账户有余额，" +
      "也可以在「Agent 设置」里改用付费模型并点「保存设置」。"
    );
  }

  // 余额不足：按 max_tokens 预扣时买不起
  if (/402|requires more credits|insufficient credits|can only afford/i.test(text)) {
    return (
      "模型账户余额不足，付费模型调不起来。可以给 OpenRouter 充值，或在「Agent 设置」里改用免费模型" +
      "（如 meta/muse-ember-1.1:free）并点「保存设置」。"
    );
  }

  // 旧网页登录（OAuth）凭据派生失败：产品已改走 API Key，存量凭据请删掉后重新粘贴 API Key
  if (/auth derivation failed|oauth.*derivation|derivation failed/i.test(text)) {
    return "该服务保存的是已停用的网页登录凭据，无法继续使用。请到「设置 → 模型管理」删除该凭据，改填 API Key / Token 后再试。";
  }

  // 凭据刷新类失败（订阅登录已不维护）：统一引导改填 API Key
  if (/oauth refresh failed|invalid_grant|token.*expired|refresh.*token.*(invalid|expired)/i.test(text)) {
    return "该服务的登录凭据已失效或过期。本产品只支持 API Key，请到「设置 → 模型管理」删除后重新粘贴 API Key / Token。";
  }

  // Provider 未配置 / 未注册（pi-ai: "Provider is not configured: x" / "Unknown provider: x"）
  if (/not configured|unknown provider|no api key|api key.*(missing|not configured|required)|no credentials/i.test(text)) {
    return "该模型所属服务尚未配置凭据。请先到「设置 → 模型管理」为该 Provider 粘贴 API Key / Token，再在「Agent 设置」里选择它的模型。";
  }

  // 密钥无效
  if (/401|incorrect api key|invalid api key|unauthorized/i.test(text)) {
    return "模型 API 密钥无效（401）。若是平台默认密钥，请检查 apps/agent/.dev.vars；若是个人 API Key，请到「设置 → 模型管理」重新保存。";
  }

  // 模型不在目录里（自定义填错、或下拉之外的冷门模型未被静态目录收录）
  if (/no model|model not found|unknown model|not in catalog/i.test(text)) {
    return "配置的模型不可用（不在模型目录中或名称写错）。请在「Agent 设置」里改选下拉列表中的模型，然后点「保存设置」。";
  }

  // 其他限流
  if (/429|rate.?limit|too many requests/i.test(text)) {
    return "模型服务限流（429），请求太频繁或额度暂时不足，请稍后再试。";
  }

  // 兜底：原始信息截断展示，避免 previous_errors 之类的 JSON 刷屏
  const oneLine = text.trim().split("\n")[0] ?? "";
  return oneLine.length > 240 ? `${oneLine.slice(0, 240)}…` : oneLine || "运行失败";
}
