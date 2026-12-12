import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FEISHU_OAUTH_SCOPES,
  GITHUB_OAUTH_SCOPES,
  authorizeUrl,
  missingOAuthAppConfig,
  normalizeManualToken,
  validateProviderToken,
} from "./oauth";

const KEYS = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "FEISHU_APP_ID", "FEISHU_APP_SECRET"] as const;

afterEach(() => {
  for (const key of KEYS) delete process.env[key];
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("authorizeUrl", () => {
  it("builds the GitHub authorize URL with repo scopes", () => {
    process.env.GITHUB_CLIENT_ID = "cid";
    const url = new URL(authorizeUrl("github", "http://localhost:3000", "state1"));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("cid");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/oauth/github/callback",
    );
    expect(url.searchParams.get("scope")).toBe(GITHUB_OAUTH_SCOPES);
    expect(url.searchParams.get("state")).toBe("state1");
  });

  it("requests offline_access + read scopes for Feishu so a refresh token is issued", () => {
    process.env.FEISHU_APP_ID = "cli_x";
    const url = new URL(authorizeUrl("feishu", "http://localhost:3000", "state2"));
    expect(url.origin + url.pathname).toBe("https://accounts.feishu.cn/open-apis/authen/v1/authorize");
    const scope = url.searchParams.get("scope") ?? "";
    expect(scope).toBe(FEISHU_OAUTH_SCOPES);
    expect(scope.split(" ")).toContain("offline_access");
    expect(scope.split(" ")).toContain("drive:drive:readonly");
    expect(scope.split(" ")).toContain("docx:document:readonly");
    expect(url.searchParams.get("state")).toBe("state2");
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

describe("missingOAuthAppConfig", () => {
  it("names whichever app credentials are not configured", () => {
    expect(missingOAuthAppConfig("github")).toEqual([
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
    ]);
    process.env.GITHUB_CLIENT_ID = "cid";
    expect(missingOAuthAppConfig("github")).toEqual(["GITHUB_CLIENT_SECRET"]);
    process.env.GITHUB_CLIENT_SECRET = "secret";
    expect(missingOAuthAppConfig("github")).toEqual([]);
    expect(missingOAuthAppConfig("feishu")).toEqual(["FEISHU_APP_ID", "FEISHU_APP_SECRET"]);
  });
});
