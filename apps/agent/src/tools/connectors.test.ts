import { describe, expect, it } from "vitest";
import { AGENT_TOOL_NAMES, resolveAgentToolNames } from "@zagent/shared/tools";
import type { Env } from "../env.js";
import { clampPageSize, createConnectorsExtension, parseRepoFullName, truncateText } from "./connectors.js";

describe("parseRepoFullName", () => {
  it("splits a valid owner/repo pair", () => {
    expect(parseRepoFullName("octocat/hello-world")).toEqual({ owner: "octocat", repo: "hello-world" });
    expect(parseRepoFullName("  a_b/c.d  ")).toEqual({ owner: "a_b", repo: "c.d" });
  });

  it("rejects paths, traversal and malformed names (no URL path injection)", () => {
    for (const bad of ["../etc/passwd", "a/b/c", "no-slash", "/repo", "owner/", "..", "a b/c", "a\\b/c"]) {
      expect(() => parseRepoFullName(bad)).toThrow(/owner\/repo/);
    }
  });
});

describe("clampPageSize", () => {
  it("defaults and clamps into range", () => {
    expect(clampPageSize(undefined)).toBe(30);
    expect(clampPageSize(undefined, 50, 200)).toBe(50);
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(9999)).toBe(100);
    expect(clampPageSize(9999, 50, 200)).toBe(200);
    expect(clampPageSize(12.9)).toBe(12);
  });
});

describe("createConnectorsExtension", () => {
  it("registers exactly the github.*/feishu.* tools in the shared catalog", () => {
    const env = { TOKEN_ENC_KEY: "test" } as Env;
    const extension = createConnectorsExtension(env, { workspaceId: "ws-1" });
    const names = (extension.tools ?? []).map((tool) => tool.name);
    expect(names).toEqual(AGENT_TOOL_NAMES.filter((name) => name.startsWith("github.") || name.startsWith("feishu.")));
  });

  it("maps legacy connector.* tool names to the one-dot names (OpenRouter rejects multi-dot names)", () => {
    expect(resolveAgentToolNames(["connector.github.me", "connector.feishu.get_document", "todo.update"])).toEqual([
      "todo.update",
      "github.me",
      "feishu.get_document",
    ]);
    // 每个目录工具名最多一个点（OpenRouter 工具名约束）
    for (const name of AGENT_TOOL_NAMES) {
      expect(name.split(".").length).toBeLessThanOrEqual(2);
    }
  });
});

describe("truncateText", () => {
  it("leaves short text alone and caps long documents with a note", () => {
    expect(truncateText("hello")).toBe("hello");
    const long = "x".repeat(25_000);
    const out = truncateText(long);
    expect(out.length).toBeLessThan(long.length);
    expect(out).toContain("25000 chars total");
  });
});
