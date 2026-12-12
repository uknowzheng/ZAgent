import { describe, expect, it } from "vitest";
import { authErrorCode, describeAuthError, isEmailNotConfirmed } from "./auth-errors";

describe("describeAuthError", () => {
  it("maps unverified email errors to a verification hint", () => {
    const error = { code: "email_not_confirmed", message: "Email not confirmed" };
    expect(isEmailNotConfirmed(error)).toBe(true);
    expect(describeAuthError(error)).toContain("邮箱尚未验证");
  });

  it("maps already-registered errors", () => {
    expect(
      describeAuthError({
        code: "user_already_exists",
        message: "User already registered",
      }),
    ).toContain("已注册");
  });

  it("maps rate limits", () => {
    expect(
      describeAuthError({
        code: "over_email_send_rate_limit",
        message: "email rate limit exceeded",
      }),
    ).toContain("频繁");
  });

  it("keeps unknown messages and falls back when absent", () => {
    expect(describeAuthError({ message: "network down" })).toBe("network down");
    expect(describeAuthError(null, "注册失败")).toBe("注册失败");
  });

  it("exposes the Supabase error code", () => {
    expect(authErrorCode({ code: "weak_password" })).toBe("weak_password");
    expect(authErrorCode(new Error("x"))).toBeUndefined();
  });
});
