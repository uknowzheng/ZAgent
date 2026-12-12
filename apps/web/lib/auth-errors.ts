/** Supabase Auth 错误归一化：把常见英文错误转成可执行的中文提示。 */

interface AuthErrorLike {
  message?: string;
  code?: string;
}

function asAuthError(error: unknown): AuthErrorLike | null {
  if (!error || typeof error !== "object") return null;
  return error as AuthErrorLike;
}

export function authErrorCode(error: unknown): string | undefined {
  return asAuthError(error)?.code;
}

export function isEmailNotConfirmed(error: unknown): boolean {
  const authError = asAuthError(error);
  return (
    authError?.code === "email_not_confirmed" ||
    /email not confirmed|email not verified/i.test(authError?.message ?? "")
  );
}

export function describeAuthError(error: unknown, fallback = "操作失败"): string {
  const authError = asAuthError(error);
  const message = authError?.message ?? fallback;
  const code = authError?.code;

  if (code === "user_already_exists" || /already registered|already exists/i.test(message)) {
    return "该邮箱已注册，请直接登录；若还没验证，可在登录页重新发送验证邮件。";
  }
  if (isEmailNotConfirmed(error)) {
    return "邮箱尚未验证，请先到邮箱点击确认链接。";
  }
  if (
    code === "over_email_send_rate_limit" ||
    /rate limit|too many requests|email rate limit/i.test(message)
  ) {
    return "邮件发送过于频繁，请稍后再试。";
  }
  if (code === "weak_password" || /password should be at least/i.test(message)) {
    return "密码强度不足，请至少使用 6 位密码。";
  }
  return message || fallback;
}
