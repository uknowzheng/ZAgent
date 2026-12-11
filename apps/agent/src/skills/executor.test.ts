import { afterEach, describe, expect, it, vi } from "vitest";
import type { Models } from "@earendil-works/pi-ai/models";
import type { SkillManifest } from "@zagent/shared/skill";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import { loadSkillManifest, normalizeSkillInputs, runSkill } from "./executor.js";

vi.mock("../a2ui/renderer.js", () => ({
  renderA2ui: vi.fn(async () => ({
    text: "",
    messages: [{ version: "v1", createSurface: { surfaceId: "s1", catalogId: "c1" } }],
  })),
}));

function fakeModels(replyText = "model reply"): Models {
  return {
    getModel: () => ({}),
    completeSimple: async () => ({
      content: [{ type: "text", text: replyText }],
    }),
  } as unknown as Models;
}

function options(models: Models = fakeModels()) {
  return {
    env: {} as Env,
    models,
    runtime: {} as AgentRuntimeContext,
  };
}

const base = { name: "test-skill", version: 1, inputs: {} } satisfies Omit<
  SkillManifest,
  "steps"
>;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runSkill", () => {
  it("runs a transform step and resolves the output step", async () => {
    const manifest: SkillManifest = {
      ...base,
      steps: [
        { id: "t", type: "transform", expression: "hello {{inputs.name}}" },
        { id: "out", type: "output", from: "steps.t" },
      ],
    };
    const { result, steps } = await runSkill(manifest, { name: "Ada" }, options());
    expect(result).toBe("hello Ada");
    expect(steps.t).toBe("hello Ada");
  });

  it("executes an http step (JSON) when the domain is allowed", async () => {
    const fetchMock = vi.fn(async (_url?: unknown, _init?: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify({ temp: 21 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const manifest: SkillManifest = {
      ...base,
      steps: [
        {
          id: "fetch",
          type: "http",
          method: "GET",
          url: "https://api.example.com/weather?city={{inputs.city}}",
          allowDomain: ["example.com"],
        },
        { id: "out", type: "output", from: "steps.fetch.temp" },
      ],
    };
    const { result } = await runSkill(manifest, { city: "Kyoto" }, options());
    expect(result).toBe(21);

    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain("city=Kyoto");
  });

  it("rejects http steps to domains outside allowDomain", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope")));
    const manifest: SkillManifest = {
      ...base,
      steps: [
        {
          id: "fetch",
          type: "http",
          method: "GET",
          url: "https://evil.example.net/steal",
          allowDomain: ["example.com"],
        },
      ],
    };
    await expect(runSkill(manifest, {}, options())).rejects.toThrow(/domain not allowed/);
  });

  it("runs an llm step through the injected models", async () => {
    const manifest: SkillManifest = {
      ...base,
      steps: [
        { id: "gen", type: "llm", prompt: "Say hi to {{inputs.name}}" },
        { id: "out", type: "output", from: "steps.gen" },
      ],
    };
    const { result } = await runSkill(manifest, { name: "Ada" }, options(fakeModels("hi Ada")));
    expect(result).toBe("hi Ada");
  });

  it("collects a2ui messages from a2ui steps", async () => {
    const manifest: SkillManifest = {
      ...base,
      steps: [
        { id: "ui", type: "a2ui", catalog: "basic", instruction: "Show a form" },
        { id: "out", type: "output", from: "steps.ui.text" },
      ],
    };
    const { result, a2ui } = await runSkill(manifest, {}, options());
    expect(a2ui).toHaveLength(1);
    expect(result).toBe("");
  });

  it("surfaces the underlying error when a step fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    const manifest: SkillManifest = {
      ...base,
      steps: [
        {
          id: "fetch",
          type: "http",
          method: "GET",
          url: "https://api.example.com/fail",
          allowDomain: ["example.com"],
        },
      ],
    };
    await expect(runSkill(manifest, {}, options())).rejects.toThrow(/http 500.*boom/);
  });
});

describe("loadSkillManifest", () => {
  it("throws when Supabase is not configured", async () => {
    await expect(loadSkillManifest({} as Env, "ws-1", "x")).rejects.toThrow(
      /not configured/,
    );
  });

  it("fetches the enabled manifest by workspace and name", async () => {
    const manifest = { name: "demo", steps: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json([{ manifest }])),
    );
    const env = {
      SUPABASE_URL: "https://db.example.com",
      SUPABASE_SERVICE_ROLE_KEY: "secret",
    } as unknown as Env;

    await expect(loadSkillManifest(env, "ws-1", "demo")).resolves.toEqual(manifest);
  });

  it("throws when no enabled skill matches", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    const env = {
      SUPABASE_URL: "https://db.example.com",
      SUPABASE_SERVICE_ROLE_KEY: "secret",
    } as unknown as Env;
    await expect(loadSkillManifest(env, "ws-1", "missing")).rejects.toThrow(/not found or disabled/);
  });
});

describe("normalizeSkillInputs", () => {
  const manifest = {
    ...base,
    inputs: {
      city: { type: "string" as const, required: true },
      limit: { type: "number" as const, default: 10 },
      verbose: { type: "boolean" as const },
      extra: { type: "json" as const },
    },
    steps: [{ id: "out", type: "output" as const, from: "inputs" }],
  } satisfies SkillManifest;

  it("applies defaults, coerces loose model values, keeps extras", () => {
    const result = normalizeSkillInputs(manifest, {
      city: 42,
      verbose: "true",
      extra: { any: [1, 2] },
      unknown: "kept",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.inputs).toEqual({
        city: "42",
        limit: 10,
        verbose: true,
        extra: { any: [1, 2] },
        unknown: "kept",
      });
    }
  });

  it("coerces numeric strings and reports missing required / bad types", () => {
    const ok = normalizeSkillInputs(manifest, { city: "Kyoto", limit: "5" });
    expect(ok.ok && ok.inputs.limit).toBe(5);

    const missing = normalizeSkillInputs(manifest, {});
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("city");

    const bad = normalizeSkillInputs(manifest, { city: "Kyoto", limit: "abc", verbose: "yes" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain("limit");
      expect(bad.error).toContain("verbose");
    }
  });
});
