import { describe, expect, it } from "vitest";
import { normalizeStoredCredential, parseStoredCredential } from "./model-credentials.js";

describe("normalizeStoredCredential", () => {
  it("passes api_key credentials through", () => {
    expect(
      normalizeStoredCredential("anthropic", { type: "api_key", key: "sk-ant-1" }),
    ).toEqual({ type: "api_key", key: "sk-ant-1" });
    expect(normalizeStoredCredential("anthropic", { type: "api_key", key: "" })).toBeUndefined();
  });

  it("passes OAuth credentials through for pi-ai to derive / refresh (incl. OpenRouter permanent key in access)", () => {
    const credential = parseStoredCredential(
      "openrouter",
      JSON.stringify({
        type: "oauth",
        access: "sk-or-v1-permanent",
        refresh: "",
        expires: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(credential).toEqual({
      type: "oauth",
      access: "sk-or-v1-permanent",
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
    });
    expect(
      normalizeStoredCredential("openai", {
        type: "oauth",
        access: "eyJ...",
        refresh: "r",
        expires: 1,
      }),
    ).toEqual({ type: "oauth", access: "eyJ...", refresh: "r", expires: 1 });
    expect(normalizeStoredCredential("openai", { type: "oauth", access: "  " })).toBeUndefined();
  });

  it("tolerates junk plaintext", () => {
    expect(parseStoredCredential("openrouter", "not json")).toBeUndefined();
    expect(parseStoredCredential("openrouter", "{}")).toBeUndefined();
  });
});
