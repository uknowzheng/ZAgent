import { describe, expect, it } from "vitest";
import { normalizeStoredCredential, parseStoredCredential } from "./model-credentials.js";

describe("normalizeStoredCredential", () => {
  it("passes api_key credentials through", () => {
    expect(
      normalizeStoredCredential("anthropic", { type: "api_key", key: "sk-ant-1" }),
    ).toEqual({ type: "api_key", key: "sk-ant-1" });
    expect(normalizeStoredCredential("anthropic", { type: "api_key", key: "" })).toBeUndefined();
  });

  it("converts a legacy OpenRouter OAuth credential (access = permanent API key) to api_key so pi-ai never derives OAuth", () => {
    const credential = parseStoredCredential(
      "openrouter",
      JSON.stringify({
        type: "oauth",
        access: "sk-or-v1-permanent",
        refresh: "",
        expires: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(credential).toEqual({ type: "api_key", key: "sk-or-v1-permanent" });
  });

  it("drops other providers' legacy OAuth credentials instead of letting pi-ai derive them", () => {
    expect(
      normalizeStoredCredential("openai", {
        type: "oauth",
        access: "eyJ...",
        refresh: "r",
        expires: 1,
      }),
    ).toBeUndefined();
  });

  it("tolerates junk plaintext", () => {
    expect(parseStoredCredential("openrouter", "not json")).toBeUndefined();
    expect(parseStoredCredential("openrouter", "{}")).toBeUndefined();
  });
});
