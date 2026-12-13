import { beforeAll, describe, expect, it } from "vitest";

import {
  buildOpenRouterAuthorizeUrl,
  decodeBrowserOauthState,
  encodeBrowserOauthState,
  type BrowserOauthState,
} from "./model-oauth-state";

beforeAll(() => {
  process.env.TOKEN_ENC_KEY = "test-only-model-oauth-state-key";
});

function state(): BrowserOauthState {
  return {
    v: 1,
    provider: "openrouter",
    workspaceId: "workspace-1",
    verifier: "verifier-1",
    origin: "https://zagent-web.vercel.app",
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_600_000,
  };
}

describe("browser OAuth state", () => {
  it("round-trips the encrypted state token", async () => {
    const token = await encodeBrowserOauthState(state());
    expect(token).not.toContain("verifier-1");
    expect(await decodeBrowserOauthState(token)).toEqual(state());
  });

  it("rejects tampered tokens", async () => {
    const token = await encodeBrowserOauthState(state());
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(await decodeBrowserOauthState(tampered)).toBeNull();
    expect(await decodeBrowserOauthState("not-a-token")).toBeNull();
  });

  it("builds a public OpenRouter callback URL instead of a loopback address", async () => {
    const token = "token-value";
    const url = new URL(buildOpenRouterAuthorizeUrl(state(), token));
    expect(url.origin).toBe("https://openrouter.ai");
    const callback = url.searchParams.get("callback_url");
    expect(callback).toBe(
      `https://zagent-web.vercel.app/api/model-auth/oauth/callback/openrouter/${token}`,
    );
    expect(callback).not.toContain("127.0.0.1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
  });
});
