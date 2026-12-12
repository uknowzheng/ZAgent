import { describe, expect, it } from "vitest";
import { AGENT_TOOL_NAMES } from "@zagent/shared/tools";
import {
  buildLoadedCapabilitiesSection,
  DEFAULT_MAIN_INSTRUCTIONS,
  describeSkillInputs,
  isMcpServerLoadedForAgent,
  isSkillLoadedForAgent,
  isToolAllowedByMainAgent,
  resolveConfigModel,
  resolveMainAgentRuntime,
  scopeLoadedMcpServers,
  scopeLoadedSkills,
  type LoadedMcpServerRef,
  type LoadedSkillRef,
} from "./agent-config.js";
import type { Env } from "./env.js";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    WORKSPACE: undefined as never,
    R2: undefined as never,
    AGENT_JWT_SECRET: "test",
    TOKEN_ENC_KEY: "test",
    A2UI_CATALOG_URL: "https://example.com/catalog.json",
    ...overrides,
  };
}

describe("resolveMainAgentRuntime", () => {
  it("falls back to env/default persona and all tools without config", () => {
    const runtime = resolveMainAgentRuntime(makeEnv(), undefined);
    expect(runtime.instructions).toBe(DEFAULT_MAIN_INSTRUCTIONS);
    expect(runtime.toolNames).toEqual(AGENT_TOOL_NAMES);
    expect(runtime.toolsFiltered).toBe(false);
    expect(runtime.modelRef).toBeUndefined();
  });

  it("uses env AGENT_INSTRUCTIONS when config has no persona", () => {
    const runtime = resolveMainAgentRuntime(
      makeEnv({ AGENT_INSTRUCTIONS: "env persona" }),
      { name: "主 Agent", model: null, systemPrompt: "  ", toolNames: [], skillIds: [], mcpIds: [] },
    );
    expect(runtime.instructions).toBe("env persona");
  });

  it("uses the configured persona, model and tool subset", () => {
    const runtime = resolveMainAgentRuntime(
      makeEnv({ OPENROUTER_API_KEY: "sk-test" }),
      {
        name: "小助手",
        model: "openai/gpt-4.1-mini",
        systemPrompt: "你是一名严谨的工程师。",
        toolNames: ["file.read", "todo.update"],
        skillIds: ["skill-1"],
        mcpIds: ["mcp-1", "mcp-2"],
      },
    );
    expect(runtime.instructions).toBe("你是一名严谨的工程师。");
    expect(runtime.modelRef).toEqual({
      provider: "openrouter",
      modelId: "openai/gpt-4.1-mini",
    });
    expect(runtime.toolNames).toEqual(["todo.update", "file.read"]);
    expect(runtime.toolsFiltered).toBe(true);
    expect(runtime.name).toBe("小助手");
    expect(runtime.skillIds).toEqual(["skill-1"]);
    expect(runtime.mcpIds).toEqual(["mcp-1", "mcp-2"]);
  });

  it("treats empty toolNames as all tools (legacy main agent row)", () => {
    const runtime = resolveMainAgentRuntime(makeEnv(), {
      name: "主 Agent",
      model: null,
      systemPrompt: null,
      toolNames: [],
      skillIds: [],
      mcpIds: [],
    });
    expect(runtime.toolNames).toEqual(AGENT_TOOL_NAMES);
    expect(runtime.toolsFiltered).toBe(false);
  });
});

describe("resolveConfigModel", () => {
  it("prefixes bare names for OpenRouter and passes full ids through", () => {
    const env = makeEnv({ OPENROUTER_API_KEY: "sk-test" });
    expect(resolveConfigModel(env, "gpt-4.1-mini")).toEqual({
      provider: "openrouter",
      modelId: "openai/gpt-4.1-mini",
    });
    expect(resolveConfigModel(env, "meta/muse-ember-1.1:free")).toEqual({
      provider: "openrouter",
      modelId: "meta/muse-ember-1.1:free",
    });
  });

  it("parses canonical provider::model refs (模型登录目录)", () => {
    expect(resolveConfigModel(makeEnv(), "anthropic::claude-sonnet-4-5")).toEqual({
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
    });
    expect(resolveConfigModel(makeEnv(), "openrouter::openai/gpt-4.1-mini")).toEqual({
      provider: "openrouter",
      modelId: "openai/gpt-4.1-mini",
    });
  });

  it("uses direct openai without an OpenRouter key; blank means unset", () => {
    expect(resolveConfigModel(makeEnv(), "gpt-4.1-mini")).toEqual({
      provider: "openai",
      modelId: "gpt-4.1-mini",
    });
    expect(resolveConfigModel(makeEnv(), "  ")).toBeUndefined();
    expect(resolveConfigModel(makeEnv(), null)).toBeUndefined();
  });
});

describe("isToolAllowedByMainAgent", () => {
  it("allows everything when no filter is set", () => {
    expect(isToolAllowedByMainAgent("file.write", undefined)).toBe(true);
    expect(isToolAllowedByMainAgent("file.write", [])).toBe(true);
  });

  it("blocks known-but-disabled tools and passes unknown names through", () => {
    const allowed = ["todo.update", "file.read"];
    expect(isToolAllowedByMainAgent("file.read", allowed)).toBe(true);
    expect(isToolAllowedByMainAgent("file.write", allowed)).toBe(false);
    expect(isToolAllowedByMainAgent("some.internal.tool", allowed)).toBe(true);
  });
});

function skillRef(partial: Partial<LoadedSkillRef> & { id: string; name: string }): LoadedSkillRef {
  return { description: null, enabled: true, ...partial };
}

function mcpRef(partial: Partial<LoadedMcpServerRef> & { id: string; name: string }): LoadedMcpServerRef {
  return { transport: "http", endpoint: "https://example.com/mcp", enabled: true, ...partial };
}

describe("scopeLoadedSkills / scopeLoadedMcpServers", () => {
  const skills = [
    skillRef({ id: "s1", name: "alpha" }),
    skillRef({ id: "s2", name: "beta", enabled: false }),
    skillRef({ id: "s3", name: "gamma" }),
  ];

  it("empty id list loads every enabled skill (legacy rows)", () => {
    expect(scopeLoadedSkills(skills, []).map((s) => s.name)).toEqual(["alpha", "gamma"]);
  });

  it("non-empty id list keeps only those ids, and still drops disabled ones", () => {
    expect(scopeLoadedSkills(skills, ["s3", "s2"]).map((s) => s.name)).toEqual(["gamma"]);
    expect(scopeLoadedSkills(skills, ["missing"])).toEqual([]);
  });

  it("scopes MCP servers the same way", () => {
    const servers = [
      mcpRef({ id: "m1", name: "one" }),
      mcpRef({ id: "m2", name: "two", transport: "sse", enabled: false }),
      mcpRef({ id: "m3", name: "three" }),
    ];
    expect(scopeLoadedMcpServers(servers, []).map((s) => s.name)).toEqual(["one", "three"]);
    expect(scopeLoadedMcpServers(servers, ["m2", "m3"]).map((s) => s.name)).toEqual(["three"]);
  });
});

describe("loaded membership checks", () => {
  const loadedSkills = [skillRef({ id: "s1", name: "alpha" })];
  const loadedMcp = [mcpRef({ id: "m1", name: "one" })];

  it("undefined loaded list means unscoped (legacy allow-all)", () => {
    expect(isSkillLoadedForAgent(undefined, "anything")).toBe(true);
    expect(isMcpServerLoadedForAgent(undefined, "anything")).toBe(true);
  });

  it("checks membership when a scope is set (empty list blocks everything)", () => {
    expect(isSkillLoadedForAgent(loadedSkills, "alpha")).toBe(true);
    expect(isSkillLoadedForAgent(loadedSkills, "beta")).toBe(false);
    expect(isSkillLoadedForAgent([], "alpha")).toBe(false);
    expect(isMcpServerLoadedForAgent(loadedMcp, "one")).toBe(true);
    expect(isMcpServerLoadedForAgent(loadedMcp, "two")).toBe(false);
    expect(isMcpServerLoadedForAgent([], "one")).toBe(false);
  });
});

describe("buildLoadedCapabilitiesSection", () => {
  const manifest = {
    name: "demo",
    version: 1,
    inputs: {
      city: { type: "string" as const, required: true, description: "城市" },
      limit: { type: "number" as const, default: 10 },
    },
    steps: [{ id: "out", type: "output" as const, from: "inputs" }],
  };

  it("lists loaded skills with inputs, MCP servers and sub-agents", () => {
    const section = buildLoadedCapabilitiesSection({
      skills: [skillRef({ id: "s1", name: "weather", description: "查天气", manifest })],
      mcpServers: [mcpRef({ id: "m1", name: "docs", transport: "sse" })],
      subAgentNames: ["researcher"],
      includeSkills: true,
      includeMcp: true,
      includeSubAgents: true,
    });
    expect(section).toContain("Loaded skills");
    expect(section).toContain("`weather` — 查天气");
    expect(section).toContain("`city` (string, required)");
    expect(section).toContain("`limit` (number, default 10)");
    expect(section).toContain("`docs` (sse)");
    expect(section).toContain("`researcher`");
    expect(section).toContain("skill.run");
    expect(section).toContain("mcp.call");
  });

  it("omits blocks whose tools are off or whose list is empty", () => {
    const section = buildLoadedCapabilitiesSection({
      skills: [skillRef({ id: "s1", name: "weather" })],
      mcpServers: [mcpRef({ id: "m1", name: "docs" })],
      subAgentNames: ["researcher"],
      includeSkills: false,
      includeMcp: true,
      includeSubAgents: false,
    });
    expect(section).not.toContain("weather");
    expect(section).toContain("docs");
    expect(section).not.toContain("researcher");

    expect(
      buildLoadedCapabilitiesSection({
        skills: [],
        mcpServers: [],
        subAgentNames: [],
        includeSkills: true,
        includeMcp: true,
        includeSubAgents: true,
      }),
    ).toBe("");
    expect(describeSkillInputs(undefined)).toBe("");
  });

  it("lists connected GitHub/Feishu accounts only when connector tools are on", () => {
    const section = buildLoadedCapabilitiesSection({
      connectedOAuthProviders: ["github", "feishu"],
      includeSkills: false,
      includeMcp: false,
      includeSubAgents: false,
      includeConnectors: true,
    });
    expect(section).toContain("Connected third-party accounts");
    expect(section).toContain("GitHub");
    expect(section).toContain("connector.github.*");
    expect(section).toContain("飞书");
    expect(section).toContain("connector.feishu.*");
    expect(section).toContain("重新连接");

    const off = buildLoadedCapabilitiesSection({
      connectedOAuthProviders: ["github"],
      includeSkills: false,
      includeMcp: false,
      includeSubAgents: false,
      includeConnectors: false,
    });
    expect(off).toBe("");
  });
});
