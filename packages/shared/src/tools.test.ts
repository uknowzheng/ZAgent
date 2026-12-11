import { describe, expect, it } from "vitest";
import {
  AGENT_TOOL_NAMES,
  AGENT_TOOLS,
  isAllAgentTools,
  resolveAgentToolNames,
  toStoredToolNames,
} from "./tools.js";

describe("agent tool catalog", () => {
  it("lists every runtime tool exactly once", () => {
    expect(AGENT_TOOL_NAMES).toEqual([
      "todo.update",
      "ui.render",
      "file.list",
      "file.read",
      "file.write",
      "file.delete",
      "file.mkdir",
      "skill.list",
      "skill.run",
      "mcp.list",
      "mcp.call",
      "subagent",
    ]);
    expect(new Set(AGENT_TOOL_NAMES).size).toBe(AGENT_TOOL_NAMES.length);
    for (const tool of AGENT_TOOLS) {
      expect(tool.label).toBeTruthy();
      expect(tool.description).toBeTruthy();
      expect(tool.group).toBeTruthy();
    }
  });

  it("treats empty config as all tools (legacy rows)", () => {
    expect(isAllAgentTools([])).toBe(true);
    expect(isAllAgentTools(null)).toBe(true);
    expect(isAllAgentTools(undefined)).toBe(true);
    expect(resolveAgentToolNames([])).toEqual(AGENT_TOOL_NAMES);
    expect(resolveAgentToolNames(undefined)).toEqual(AGENT_TOOL_NAMES);
  });

  it("filters to known tools in catalog order, dropping unknown + duplicates", () => {
    expect(
      resolveAgentToolNames(["subagent", "gone.tool", "file.read", "file.read"]),
    ).toEqual(["file.read", "subagent"]);
    expect(isAllAgentTools(["file.read"])).toBe(false);
  });

  it("stores all-selected as empty and partial as explicit list", () => {
    expect(toStoredToolNames([...AGENT_TOOL_NAMES])).toEqual([]);
    expect(toStoredToolNames(["file.read"])).toEqual(["file.read"]);
  });
});
