import { afterEach, describe, expect, it, vi } from "vitest";
import { isConnectorProvider, normalizeManualToken, validateProviderToken } from "./connector-tokens";

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("isConnectorProvider", () => {
  it("accepts only github / feishu", () => {
    expect(isConnectorProvider("github")).toBe(true);
    expect(isConnectorProvider("feishu")).toBe(true);
    expect(isConnectorProvider("gitlab")).toBe(false);
  });
});

describe("normalizeManualToken", () => {
  it("trims, strips a Bearer prefix and quotes", () => {
    expect(normalizeManualToken("  ghp_abc123  ")).toBe("ghp_abc123");
    expect(normalizeManualToken("Bearer ghp_abc123")).toBe("ghp_abc123");
    expect(normalizeManualToken('"u-xyz"')).toBe("u-xyz");
  });
});

describe("validateProviderToken", () => {
  it("accepts a GitHub token that /user accepts and returns the login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        expect(url).toBe("https://api.github.com/user");
        expect((init?.headers as Record<string, string>)?.authorization).toBe("Bearer ghp_ok");
        return jsonResponse({ login: "octo" });
      }),
    );
    await expect(validateProviderToken("github", "ghp_ok")).resolves.toEqual({ accountLabel: "octo" });
  });

  it("rejects a GitHub token that GitHub answers 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "Bad credentials" }, 401)));
    await expect(validateProviderToken("github", "ghp_bad")).rejects.toThrow(/GitHub Token 无效（401）/);
  });

  it("accepts a Feishu user token that the Drive list accepts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        expect(url).toContain("https://open.feishu.cn/open-apis/drive/v1/files");
        return jsonResponse({ code: 0, data: { files: [] } });
      }),
    );
    await expect(validateProviderToken("feishu", "u-token")).resolves.toEqual({ accountLabel: null });
  });

  it("rejects a Feishu token the Drive list refuses, with the provider message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ code: 99991663, msg: "access token expired" })),
    );
    await expect(validateProviderToken("feishu", "u-old")).rejects.toThrow(/飞书 Token 无效（99991663）/);
  });
});
