import { afterEach, describe, expect, it } from "vitest";
import {
  FEISHU_OAUTH_SCOPES,
  GITHUB_OAUTH_SCOPES,
  authorizeUrl,
  missingOAuthAppConfig,
} from "./oauth";

const KEYS = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "FEISHU_APP_ID", "FEISHU_APP_SECRET"] as const;

afterEach(() => {
  for (const key of KEYS) delete process.env[key];
});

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
