import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto.js";
import type { Env } from "./env.js";
import {
  fetchProviderJson,
  getOAuthCredential,
  isTokenExpired,
  normalizeTokenPayload,
  parseScopes,
} from "./oauth-connections.js";

const KEY_B64 = Buffer.from(new TextEncoder().encode("0123456789abcdef0123456789abcdef")).toString("base64");

function makeEnv(): Env {
  return {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    TOKEN_ENC_KEY: KEY_B64,
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "secret",
  } as Env;
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseScopes", () => {
  it("parses space/comma separated GitHub/Feishu scope strings", () => {
    expect(parseScopes("repo read:user user:email")).toEqual(["repo", "read:user", "user:email"]);
    expect(parseScopes("offline_access,drive:drive:readonly")).toEqual([
      "offline_access",
      "drive:drive:readonly",
    ]);
  });

  it("keeps arrays, drops blanks, and tolerates junk", () => {
    expect(parseScopes(["repo", " ", "read:user"])).toEqual(["repo", "read:user"]);
    expect(parseScopes(undefined)).toEqual([]);
    expect(parseScopes(42)).toEqual([]);
  });
});

describe("normalizeTokenPayload", () => {
  it("normalizes a GitHub token response (no expiry)", () => {
    expect(
      normalizeTokenPayload({ access_token: "gho_x", scope: "repo read:user", token_type: "bearer" }),
    ).toEqual({
      accessToken: "gho_x",
      scopes: ["repo", "read:user"],
      expiresAt: null,
    });
  });

  it("normalizes a Feishu token response with refresh + expiry", () => {
    const now = Date.now();
    const token = normalizeTokenPayload({
      access_token: "u-x",
      refresh_token: "ur-y",
      expires_in: 7200,
      scope: "offline_access drive:drive:readonly",
    });
    expect(token?.accessToken).toBe("u-x");
    expect(token?.refreshToken).toBe("ur-y");
    expect(token?.scopes).toEqual(["offline_access", "drive:drive:readonly"]);
    expect(Math.abs(Date.parse(token!.expiresAt!) - (now + 7200_000))).toBeLessThan(5000);
  });

  it("unwraps a { data: {...} } envelope and rejects payloads without a token", () => {
    expect(normalizeTokenPayload({ data: { access_token: "u-z", expires_in: 60 } })?.accessToken).toBe("u-z");
    expect(normalizeTokenPayload({ error: "bad_verification_code" })).toBeUndefined();
    expect(normalizeTokenPayload(null)).toBeUndefined();
    expect(normalizeTokenPayload("nope")).toBeUndefined();
  });
});

describe("isTokenExpired", () => {
  const now = Date.parse("2026-12-12T00:00:00.000Z");

  it("treats null/unknown expiry as not expired (GitHub non-expiring tokens)", () => {
    expect(isTokenExpired(null, now)).toBe(false);
    expect(isTokenExpired(undefined, now)).toBe(false);
    expect(isTokenExpired("not-a-date", now)).toBe(false);
  });

  it("flags past and imminent expiry, with skew", () => {
    expect(isTokenExpired("2026-12-11T23:59:00.000Z", now)).toBe(true);
    expect(isTokenExpired("2026-12-12T00:00:30.000Z", now)).toBe(true); // inside 60s skew
    expect(isTokenExpired("2026-12-12T00:02:00.000Z", now)).toBe(false);
  });
});

describe("getOAuthCredential / fetchProviderJson (mocked Supabase REST + GitHub)", () => {
  it("gives reconnect guidance when no connection row exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) return jsonResponse([]);
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    await expect(getOAuthCredential(makeEnv(), "ws-1", "github")).rejects.toThrow(/尚未配置GitHub凭据/);
  });

  it("decrypts the saved token and sends it as Bearer to the provider API", async () => {
    const env = makeEnv();
    const seenAuth: Array<string | undefined> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) {
          return jsonResponse([
            {
              id: "conn-1",
              user_id: "user-1",
              provider: "github",
              access_enc: await encryptSecret(env, "gho_saved"),
              refresh_enc: null,
              scopes: ["repo"],
              expires_at: null,
              status: "active",
            },
          ]);
        }
        if (url === "https://api.github.com/user") {
          seenAuth.push((init?.headers as Record<string, string>)?.authorization);
          return jsonResponse({ login: "octo" });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const payload = await fetchProviderJson(env, "ws-1", "github", "https://api.github.com/user");
    expect(payload).toEqual({ login: "octo" });
    expect(seenAuth).toEqual(["Bearer gho_saved"]);
  });

  it("refreshes an expired token, writes the rotated pair back encrypted, and returns the new token", async () => {
    const env = makeEnv();
    const patches: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?id=") && init?.method === "PATCH") {
          patches.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return {
            ok: true,
            status: 204,
            json: async () => null,
            text: async () => "",
          };
        }
        if (url.includes("/oauth_connections?")) {
          return jsonResponse([
            {
              id: "conn-1",
              user_id: "user-1",
              provider: "github",
              access_enc: await encryptSecret(env, "gho_old"),
              refresh_enc: await encryptSecret(env, "ghr_old"),
              scopes: ["repo"],
              expires_at: "2000-01-01T00:00:00.000Z",
              status: "active",
            },
          ]);
        }
        if (url === "https://github.com/login/oauth/access_token") {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          expect(body).toMatchObject({ grant_type: "refresh_token", refresh_token: "ghr_old" });
          return jsonResponse({
            access_token: "gho_new",
            refresh_token: "ghr_new",
            expires_in: 3600,
            scope: "repo",
          });
        }
        throw new Error(`unexpected fetch: ${url} ${init?.method ?? ""}`);
      }),
    );

    const credential = await getOAuthCredential(env, "ws-1", "github");
    expect(credential.accessToken).toBe("gho_new");
    expect(credential.refreshToken).toBe("ghr_new");
    expect(patches).toHaveLength(1);
    expect(patches[0]?.status).toBe("active");
    expect(await decryptSecret(env, String(patches[0]?.access_enc))).toBe("gho_new");
    expect(await decryptSecret(env, String(patches[0]?.refresh_enc))).toBe("ghr_new");
  });

  it("returns a manually configured token as-is without ever trying to refresh it", async () => {
    const env = makeEnv();
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) {
          return jsonResponse([
            {
              id: "conn-1",
              user_id: "user-1",
              provider: "feishu",
              access_enc: await encryptSecret(env, "u-manual-token"),
              refresh_enc: null,
              scopes: ["manual_token"],
              expires_at: "2000-01-01T00:00:00.000Z",
              status: "active",
            },
          ]);
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const credential = await getOAuthCredential(env, "ws-1", "feishu");
    expect(credential.accessToken).toBe("u-manual-token");
    expect(credential.manualToken).toBe(true);
    expect(urls.some((url) => url.includes("/authen/v2/oauth/token"))).toBe(false);
  });

  it("tells the user to re-paste when a manually configured token is marked expired", async () => {
    const env = makeEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) {
          return jsonResponse([
            {
              id: "conn-1",
              user_id: "user-1",
              provider: "github",
              access_enc: await encryptSecret(env, "ghp_manual"),
              refresh_enc: null,
              scopes: ["manual_token"],
              expires_at: null,
              status: "expired",
            },
          ]);
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await expect(getOAuthCredential(env, "ws-1", "github")).rejects.toThrow(/重新粘贴 Token/);
  });

  it("adds re-paste guidance when the provider rejects a manually configured token (401)", async () => {
    const env = makeEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) {
          return jsonResponse([
            {
              id: "conn-1",
              user_id: "user-1",
              provider: "github",
              access_enc: await encryptSecret(env, "ghp_stale"),
              refresh_enc: null,
              scopes: ["manual_token"],
              expires_at: null,
              status: "active",
            },
          ]);
        }
        if (url === "https://api.github.com/user") return jsonResponse({ message: "Bad credentials" }, 401);
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await expect(
      fetchProviderJson(env, "ws-1", "github", "https://api.github.com/user"),
    ).rejects.toThrow(/重新粘贴 Token/);
  });
});
