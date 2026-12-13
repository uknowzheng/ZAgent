import { describe, expect, it } from "vitest";
import {
  OAUTH_FLOW_LABELS,
  catalogModelOptions,
  modelRefValue,
  oauthFlowForProvider,
  parseModelRef,
  sortCatalogProviders,
  type ModelCatalog,
  type ModelProviderCatalogEntry,
} from "./model-auth";

describe("modelRefValue / parseModelRef", () => {
  it("round-trips provider + model ids containing slashes", () => {
    expect(modelRefValue("anthropic", "claude-sonnet-4-5")).toBe("anthropic::claude-sonnet-4-5");
    expect(modelRefValue("openrouter", "openai/gpt-4.1-mini")).toBe(
      "openrouter::openai/gpt-4.1-mini",
    );
    expect(parseModelRef("openrouter::openai/gpt-4.1-mini")).toEqual({
      providerId: "openrouter",
      modelId: "openai/gpt-4.1-mini",
    });
    expect(parseModelRef("  google::gemini-2.5-pro ")).toEqual({
      providerId: "google",
      modelId: "gemini-2.5-pro",
    });
  });

  it("returns undefined for legacy values without ::", () => {
    expect(parseModelRef("openai/gpt-4.1-mini")).toBeUndefined();
    expect(parseModelRef("")).toBeUndefined();
    expect(parseModelRef(null)).toBeUndefined();
    expect(parseModelRef("::orphan")).toBeUndefined();
  });
});

describe("oauthFlowForProvider", () => {
  it("classifies known OAuth providers by flow", () => {
    expect(oauthFlowForProvider("github-copilot")).toBe("device_code");
    expect(oauthFlowForProvider("kimi-coding")).toBe("device_code");
    expect(oauthFlowForProvider("meta")).toBe("device_code");
    expect(oauthFlowForProvider("xai")).toBe("device_code");
    expect(oauthFlowForProvider("anthropic")).toBe("browser_manual");
    expect(oauthFlowForProvider("openai")).toBe("browser_manual");
    expect(oauthFlowForProvider("openrouter")).toBe("browser_manual");
    expect(oauthFlowForProvider("openai-codex")).toBe("device_or_browser");
    expect(oauthFlowForProvider("deepseek")).toBeUndefined();
    expect(OAUTH_FLOW_LABELS.device_code).toContain("设备码");
  });
});

function entry(partial: Partial<ModelProviderCatalogEntry>): ModelProviderCatalogEntry {
  return {
    id: "deepseek",
    name: "DeepSeek",
    models: ["deepseek-chat"],
    modelCount: 1,
    apiKey: { name: "DeepSeek API key", envVars: ["DEEPSEEK_API_KEY"] },
    oauth: null,
    credential: null,
    ...partial,
  };
}

describe("catalogModelOptions / sortCatalogProviders", () => {
  it("only offers logged-in providers plus platform openai/openrouter defaults", () => {
    const catalog: ModelCatalog = {
      credentialsReady: true,
      providers: [
        entry({ id: "deepseek", models: ["deepseek-chat"], modelCount: 1 }),
        entry({
          id: "anthropic",
          name: "Anthropic",
          models: ["claude-sonnet-4-5"],
          modelCount: 1,
          credential: { type: "api_key", updatedAt: "2026-01-01T00:00:00Z" },
        }),
        entry({ id: "openai", name: "OpenAI", models: ["gpt-4.1-mini"], modelCount: 1 }),
      ],
    };
    const options = catalogModelOptions(catalog);
    expect(options.map((option) => option.value)).toContain("anthropic::claude-sonnet-4-5");
    expect(options.map((option) => option.value)).toContain("openai::gpt-4.1-mini");
    expect(options.map((option) => option.value)).not.toContain("deepseek::deepseek-chat");
    expect(options.find((option) => option.value.startsWith("anthropic::"))?.description).toContain(
      "API Key",
    );
  });

  it("labels OAuth-sourced credentials as 已登录（OAuth）", () => {
    const catalog: ModelCatalog = {
      credentialsReady: true,
      providers: [
        entry({
          id: "openrouter",
          name: "OpenRouter",
          models: ["openai/gpt-4.1-mini"],
          modelCount: 1,
          platformDefault: true,
          credential: {
            type: "api_key",
            updatedAt: "2026-01-01T00:00:00Z",
            keyHint: "••••1234",
            source: "oauth",
          },
        }),
      ],
    };
    const options = catalogModelOptions(catalog);
    expect(options).toHaveLength(1);
    expect(options[0]?.description).toContain("已登录（OAuth）");
    expect(options[0]?.description).not.toContain("API Key");
  });

  it("labels type=oauth credentials as 已登录（OAuth）", () => {
    const catalog: ModelCatalog = {
      credentialsReady: true,
      providers: [
        entry({
          id: "anthropic",
          name: "Anthropic",
          models: ["claude-sonnet-4-5"],
          modelCount: 1,
          credential: {
            type: "oauth",
            updatedAt: "2026-01-01T00:00:00Z",
            expiresAt: "2027-01-01T00:00:00Z",
            source: "oauth",
          },
        }),
      ],
    };
    const options = catalogModelOptions(catalog);
    expect(options).toHaveLength(1);
    expect(options[0]?.description).toContain("已登录（OAuth）");
  });

  it("labels platform-env credentials as 平台环境变量", () => {
    const catalog: ModelCatalog = {
      credentialsReady: true,
      providers: [
        entry({
          id: "openrouter",
          name: "OpenRouter",
          models: ["openai/gpt-4.1-mini"],
          modelCount: 1,
          platformDefault: true,
          credential: {
            type: "api_key",
            updatedAt: "2026-01-01T00:00:00Z",
            keyHint: "••••1234",
            platform: true,
          },
        }),
      ],
    };
    const options = catalogModelOptions(catalog);
    expect(options).toHaveLength(1);
    expect(options[0]?.description).toContain("平台环境变量");
    expect(options[0]?.value).toBe("openrouter::openai/gpt-4.1-mini");
  });

  it("sorts logged-in providers first, then by model count desc", () => {
    const sorted = sortCatalogProviders([
      entry({ id: "a", modelCount: 5 }),
      entry({ id: "b", modelCount: 99 }),
      entry({
        id: "c",
        modelCount: 1,
        credential: { type: "api_key", updatedAt: "2026-01-01T00:00:00Z" },
      }),
    ]);
    expect(sorted.map((provider) => provider.id)).toEqual(["c", "b", "a"]);
  });
});
