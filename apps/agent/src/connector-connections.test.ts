import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "./crypto.js";
import type { Env } from "./env.js";
import { fetchProviderJson, getConnectorCredential } from "./connector-connections.js";

const KEY_B64 = Buffer.from(new TextEncoder().encode("0123456789abcdef0123456789abcdef")).toString("base64");

function makeEnv(): Env {
  return {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    TOKEN_ENC_KEY: KEY_B64,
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

describe("getConnectorCredential / fetchProviderJson (mocked Supabase REST + GitHub)", () => {
  it("gives paste-a-token guidance when no connection row exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/workspaces?")) return jsonResponse([{ owner_id: "user-1" }]);
        if (url.includes("/oauth_connections?")) return jsonResponse([]);
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    await expect(getConnectorCredential(makeEnv(), "ws-1", "github")).rejects.toThrow(/尚未配置GitHub凭据/);
    await expect(getConnectorCredential(makeEnv(), "ws-1", "github")).rejects.toThrow(/粘贴 GitHub Token/);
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
              access_enc: await encryptSecret(env, "ghp_saved"),
              scopes: ["manual_token"],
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
    expect(seenAuth).toEqual(["Bearer ghp_saved"]);
  });

  it("tells the user to re-paste when the saved token is marked expired", async () => {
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
              scopes: ["manual_token"],
              expires_at: null,
              status: "expired",
            },
          ]);
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    await expect(getConnectorCredential(env, "ws-1", "github")).rejects.toThrow(/重新粘贴 Token/);
  });

  it("adds re-paste guidance when the provider rejects the saved token (401)", async () => {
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
