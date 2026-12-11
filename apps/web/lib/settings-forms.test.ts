import { describe, expect, it } from "vitest";
import {
  canSaveSelection,
  isValidHttpUrl,
  parseHeadersJson,
  resolveSelectedIds,
  toStoredIds,
  parseManifestText,
  parseSkillImport,
  skillStepsSummary,
} from "./settings-forms";

const validManifest = {
  name: "demo",
  version: 1,
  inputs: {},
  steps: [{ id: "out", type: "output", from: "inputs" }],
};

describe("parseSkillImport", () => {
  it("accepts a raw manifest", () => {
    const result = parseSkillImport(JSON.stringify(validManifest));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.name).toBe("demo");
      expect(result.suggestedName).toBe("demo");
    }
  });

  it("unwraps the exported envelope and prefers its name", () => {
    const result = parseSkillImport(
      JSON.stringify({ name: "renamed", description: "x", manifest: validManifest }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.name).toBe("demo");
      expect(result.suggestedName).toBe("renamed");
    }
  });

  it("reports JSON syntax errors", () => {
    const result = parseSkillImport("{oops");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("JSON 语法错误");
  });

  it("reports schema issues with paths", () => {
    const result = parseSkillImport(
      JSON.stringify({
        name: "demo",
        steps: [
          { id: "f", type: "http", method: "GET", url: "https://example.com" },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("allowDomain");
  });

  it("rejects duplicate step ids", () => {
    const result = parseSkillImport(
      JSON.stringify({
        name: "demo",
        steps: [
          { id: "out", type: "output", from: "inputs" },
          { id: "out", type: "output", from: "inputs" },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("duplicate step id");
  });

  it("rejects a non-object root", () => {
    const result = parseSkillImport("[1,2,3]");
    expect(result.ok).toBe(false);
  });
});

describe("parseManifestText", () => {
  it("treats empty text as invalid with a friendly message", () => {
    expect(parseManifestText("  ").ok).toBe(false);
  });
});

describe("skillStepsSummary", () => {
  it("joins step types", () => {
    expect(
      skillStepsSummary({
        steps: [{ type: "http" }, { type: "llm" }, { type: "output" }],
      }),
    ).toBe("http → llm → output");
  });

  it("returns empty for garbage", () => {
    expect(skillStepsSummary(null)).toBe("");
    expect(skillStepsSummary({ steps: "nope" })).toBe("");
  });
});

describe("parseHeadersJson", () => {
  it("treats empty text as no headers", () => {
    expect(parseHeadersJson("")).toMatchObject({ ok: true, headers: undefined });
  });

  it("parses a string-valued object", () => {
    expect(parseHeadersJson('{"Authorization":"Bearer x"}')).toMatchObject({
      ok: true,
      headers: { Authorization: "Bearer x" },
    });
  });

  it("rejects invalid JSON, arrays and non-string values", () => {
    expect(parseHeadersJson("{oops").ok).toBe(false);
    expect(parseHeadersJson("[1]").ok).toBe(false);
    const bad = parseHeadersJson('{"X-Count":3}');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("X-Count");
  });
});

describe("isValidHttpUrl", () => {
  it("accepts http/https only", () => {
    expect(isValidHttpUrl("https://example.com/mcp")).toBe(true);
    expect(isValidHttpUrl("http://localhost:8787/mcp")).toBe(true);
    expect(isValidHttpUrl("ftp://example.com")).toBe(false);
    expect(isValidHttpUrl("example.com")).toBe(false);
  });
});

describe("agent skill/mcp selection helpers", () => {
  const items = [
    { id: "a", enabled: true },
    { id: "b", enabled: false },
    { id: "c", enabled: true },
  ];

  it("resolveSelectedIds: empty saved list means all enabled", () => {
    expect(resolveSelectedIds([], items)).toEqual(["a", "c"]);
  });

  it("resolveSelectedIds: saved list keeps existing ids incl. disabled, drops stale", () => {
    expect(resolveSelectedIds(["c", "b", "gone"], items)).toEqual(["b", "c"]);
  });

  it("toStoredIds: selecting everything enabled stores empty (load-all)", () => {
    expect(toStoredIds(["a", "c"], items)).toEqual([]);
    // 额外勾了已停用项也算全选已启用（停用项运行时本来不会加载）
    expect(toStoredIds(["c", "a", "b"], items)).toEqual([]);
  });

  it("toStoredIds: partial selection stores explicit ids in item order, drops stale", () => {
    expect(toStoredIds(["c", "gone"], items)).toEqual(["c"]);
    expect(toStoredIds([], items)).toEqual([]);
  });

  it("canSaveSelection: needs at least one when items exist", () => {
    expect(canSaveSelection([], 0)).toBe(true);
    expect(canSaveSelection([], 3)).toBe(false);
    expect(canSaveSelection(["a"], 3)).toBe(true);
  });
});
