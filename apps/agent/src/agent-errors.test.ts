import { describe, expect, it } from "vitest";
import { describeAgentError } from "./agent-errors.js";

describe("describeAgentError", () => {
  it("turns the OpenRouter free-tier daily limit into a friendly message with reset time", () => {
    const raw = JSON.stringify({
      message: "Rate limit exceeded: free-models-per-day. Add 10 credits...",
      code: 429,
      metadata: {
        headers: { "X-RateLimit-Reset": "1797120000000" },
        limit_source: "openrouter_free_tier_daily",
      },
      previous_errors: [{ code: 429, message: "Rate limit exceeded: free-models-per-day." }],
    });
    const message = describeAgentError(raw);
    expect(message).toContain("免费模型今日额度已用完");
    // 1797120000000 = 2026-12-13 08:00 (Asia/Shanghai)
    expect(message).toContain("12月13日 08:00");
    expect(message).not.toContain("previous_errors");
  });

  it("falls back to a generic reset hint when no reset header is present", () => {
    const message = describeAgentError("429 Rate limit exceeded: free-models-per-day");
    expect(message).toContain("将于次日重置");
  });

  it("explains insufficient credits for paid models", () => {
    const raw =
      '402: {"message":"This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 479."}';
    const message = describeAgentError(raw);
    expect(message).toContain("余额不足");
    expect(message).toContain("免费模型");
  });

  it("explains invalid API keys", () => {
    expect(describeAgentError("401 Incorrect API key provided")).toContain("密钥无效");
  });

  it("explains a model that is not in the catalog", () => {
    expect(describeAgentError("no model found for provider openrouter id foo/bar")).toContain(
      "不在模型目录中",
    );
  });

  it("guides to configure an API key when the provider is not configured", () => {
    expect(describeAgentError("Provider is not configured: anthropic")).toContain("尚未配置凭据");
    expect(describeAgentError("Unknown provider: anthropic")).toContain("模型管理");
  });

  it("guides to switch to an API key when legacy OAuth derivation fails", () => {
    const raw =
      "OAuth auth derivation failed for openrouter: Cannot read properties of undefined (reading 'endsWith')";
    const message = describeAgentError(raw);
    expect(message).toContain("已停用的网页登录凭据");
    expect(message).toContain("API Key");
    expect(message).not.toContain("endsWith");
  });

  it("guides to reconfigure with an API key when OAuth refresh fails", () => {
    expect(describeAgentError("OAuth refresh failed for anthropic")).toContain("API Key");
    expect(describeAgentError('{"error":"invalid_grant"}')).toContain("API Key");
  });

  it("keeps other rate limits generic and truncates unknown raw errors", () => {
    expect(describeAgentError("429 Too Many Requests")).toContain("限流（429）");
    const long = "x".repeat(500);
    const message = describeAgentError(long);
    expect(message.length).toBeLessThan(260);
    expect(message.endsWith("…")).toBe(true);
  });
});
