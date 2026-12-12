import { describe, expect, it } from "vitest";
import {
  SETTINGS_SECTIONS,
  isSettingsSectionId,
  settingsSection,
  visibleSections,
} from "./settings";

describe("settings sections", () => {
  it("defines one menu entry per feature config page", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "account",
      "workspace",
      "connectors",
      "model-auth",
      "skills",
      "mcp",
      "agents",
      "dev",
    ]);
    for (const section of SETTINGS_SECTIONS) {
      expect(section.label).toBeTruthy();
      expect(section.description).toBeTruthy();
      expect(section.group).toBeTruthy();
    }
  });

  it("validates section ids from URL params", () => {
    expect(isSettingsSectionId("skills")).toBe(true);
    expect(isSettingsSectionId("connectors")).toBe(true);
    expect(isSettingsSectionId("nope")).toBe(false);
    expect(isSettingsSectionId(null)).toBe(false);
    expect(isSettingsSectionId(undefined)).toBe(false);
  });

  it("falls back to account for unknown ids", () => {
    expect(settingsSection("mcp").label).toBe("MCP Server");
    expect(settingsSection("account").id).toBe("account");
  });

  it("names the agents section Agent 设置 (main + sub agent list)", () => {
    expect(settingsSection("agents").label).toBe("Agent 设置");
    expect(settingsSection("agents").description).toContain("主 Agent");
  });

  it("places model management under the general group", () => {
    expect(settingsSection("model-auth").label).toBe("模型管理");
    expect(settingsSection("model-auth").group).toBe("通用");
  });

  it("hides the dev panel from non-dev roles", () => {
    expect(visibleSections(false).map((s) => s.id)).not.toContain("dev");
    expect(visibleSections(true).map((s) => s.id)).toContain("dev");
  });
});
