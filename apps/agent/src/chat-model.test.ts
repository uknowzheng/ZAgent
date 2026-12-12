import { describe, expect, it } from "vitest";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  PAID_MAX_TOKENS_CAP,
  getChatModel,
  withFreeOpenRouterModels,
} from "./chat-model.js";

function fakeModels(available: Array<readonly [string, string]>): Models {
  return {
    getModel: (provider: string, id: string) =>
      available.some(([p, i]) => p === provider && i === id) ? { provider, id } : undefined,
  } as unknown as Models;
}

describe("getChatModel", () => {
  it("resolves canonical provider::model refs exactly", () => {
    const models = fakeModels([
      ["anthropic", "claude-sonnet-4-5"],
      ["openrouter", "gpt-4.1-mini"],
    ]);
    expect(getChatModel(models, "anthropic::claude-sonnet-4-5")).toMatchObject({
      provider: "anthropic",
      id: "claude-sonnet-4-5",
    });
    // canonical miss does not fall back to legacy candidates by accident
    expect(getChatModel(models, "anthropic::missing-model")).toBeUndefined();
  });

  it("prefers the full OpenRouter id when given", () => {
    const models = fakeModels([["openrouter", "anthropic/claude-sonnet-4"]]);
    expect(getChatModel(models, "anthropic/claude-sonnet-4")).toMatchObject({
      provider: "openrouter",
      id: "anthropic/claude-sonnet-4",
    });
  });

  it("prefixes bare names with openai/ on OpenRouter", () => {
    const models = fakeModels([["openrouter", "openai/gpt-4.1-mini"]]);
    expect(getChatModel(models, "gpt-4.1-mini")).toMatchObject({
      provider: "openrouter",
      id: "openai/gpt-4.1-mini",
    });
  });

  it("falls back to direct OpenAI with the bare name", () => {
    const models = fakeModels([["openai", "gpt-4.1-mini"]]);
    expect(getChatModel(models, "gpt-4.1-mini")).toMatchObject({
      provider: "openai",
      id: "gpt-4.1-mini",
    });
  });

  it("uses the free OpenRouter route by default, then paid/OpenAI fallbacks", () => {
    expect(getChatModel(fakeModels([["openrouter", "meta/muse-ember-1.1:free"]]))).toMatchObject({
      provider: "openrouter",
      id: "meta/muse-ember-1.1:free",
    });
    expect(getChatModel(fakeModels([["openai", "gpt-4.1-mini"]]))).toMatchObject({
      provider: "openai",
    });
    expect(getChatModel(fakeModels([]))).toBeUndefined();
  });
});

describe("withFreeOpenRouterModels", () => {
  const paidEntry = {
    id: "openai/gpt-4.1-mini",
    name: "OpenAI: GPT-4.1 Mini",
    api: "openai-completions",
    provider: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    input: ["text", "image"],
    cost: { input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0 },
    contextWindow: 1047576,
    maxTokens: 32768,
  };

  it("registers free models (cloned compat) and caps the paid model's maxTokens", () => {
    const provider = { getModels: () => [paidEntry] };
    const wrapped = withFreeOpenRouterModels(provider);
    const models = wrapped.getModels();

    const free = models.find((m) => m.id === "openrouter/free");
    expect(free).toMatchObject({
      provider: "openrouter",
      api: "openai-completions",
      maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    expect(models.some((m) => m.id === "meta/muse-ember-1.1:free")).toBe(true);

    const paid = models.find((m) => m.id === "openai/gpt-4.1-mini");
    expect(paid?.maxTokens).toBe(PAID_MAX_TOKENS_CAP);
    // 原目录不被修改
    expect(provider.getModels()[0]?.maxTokens).toBe(32768);
  });

  it("does not duplicate free models already in the catalog", () => {
    const provider = {
      getModels: () => [paidEntry, { ...paidEntry, id: "openrouter/free" }],
    };
    const wrapped = withFreeOpenRouterModels(provider);
    expect(wrapped.getModels().filter((m) => m.id === "openrouter/free")).toHaveLength(1);
  });

  it("makes the default free route resolvable via getChatModel", () => {
    const provider = { getModels: () => [paidEntry] };
    const wrapped = withFreeOpenRouterModels(provider);
    const models = {
      getModel: (p: string, id: string) =>
        p === "openrouter" ? wrapped.getModels().find((m) => m.id === id) : undefined,
    } as unknown as Models;
    expect(getChatModel(models)).toMatchObject({ id: "meta/muse-ember-1.1:free" });
  });
});
