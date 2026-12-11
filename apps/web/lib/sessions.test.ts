import { describe, expect, it, vi } from "vitest";

// 纯逻辑测试：管理端客户端与文件库的 DB 访问在本测试中不需要。
vi.mock("./auth", () => ({
  adminClient: () => {
    throw new Error("adminClient is not available in unit tests");
  },
}));

const parentDepthMock = vi.hoisted(() => vi.fn(async () => 1));
vi.mock("./files", () => ({ parentDepth: parentDepthMock }));

import {
  assertSessionParent,
  computeSortOrder,
  insertionIndexFor,
  mapSession,
  needsRenormalize,
  type SessionRow,
} from "./sessions";

const row: SessionRow = {
  id: "s1",
  workspace_id: "ws1",
  parent_id: "folder-1",
  sort_order: 1500,
  title: "你好",
  mode: "plan",
  pi_conversation_id: "conv-9",
  archived: false,
  last_message_at: "2026-01-02T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
};

describe("mapSession", () => {
  it("maps snake_case rows to camelCase with parentId", () => {
    expect(mapSession(row)).toEqual({
      id: "s1",
      workspaceId: "ws1",
      parentId: "folder-1",
      sortOrder: 1500,
      title: "你好",
      mode: "plan",
      piConversationId: "conv-9",
      archived: false,
      lastMessageAt: "2026-01-02T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
    });
  });

  it("keeps parentId null at the root", () => {
    expect(mapSession({ ...row, parent_id: null }).parentId).toBeNull();
  });
});

describe("assertSessionParent", () => {
  it("allows root (null) without touching the DB", async () => {
    parentDepthMock.mockClear();
    await expect(assertSessionParent("ws1", null)).resolves.toBeUndefined();
    expect(parentDepthMock).not.toHaveBeenCalled();
  });

  it("validates an existing folder via parentDepth", async () => {
    parentDepthMock.mockClear();
    await expect(assertSessionParent("ws1", "folder-1")).resolves.toBeUndefined();
    expect(parentDepthMock).toHaveBeenCalledWith("ws1", "folder-1");
  });

  it("propagates validation errors for bad parents", async () => {
    parentDepthMock.mockRejectedValueOnce(new Error("parent folder not found in workspace"));
    await expect(assertSessionParent("ws1", "missing")).rejects.toThrow(/not found/);
  });
});

describe("computeSortOrder", () => {
  it("returns the step for an empty folder", () => {
    expect(computeSortOrder(null, null)).toBe(1000);
  });

  it("halves when inserting at the front", () => {
    expect(computeSortOrder(null, 1000)).toBe(500);
  });

  it("appends one step at the end", () => {
    expect(computeSortOrder(3000, null)).toBe(4000);
  });

  it("takes the midpoint between neighbors", () => {
    expect(computeSortOrder(1000, 2000)).toBe(1500);
  });
});

describe("needsRenormalize", () => {
  it("detects exhausted gaps", () => {
    expect(needsRenormalize(1000, 1000.0005)).toBe(true);
    expect(needsRenormalize(null, 0.0005)).toBe(true);
    expect(needsRenormalize(1000, 2000)).toBe(false);
    expect(needsRenormalize(null, null)).toBe(false);
    expect(needsRenormalize(1000, null)).toBe(false);
  });
});

describe("insertionIndexFor", () => {
  const ids = ["a", "b", "c"];

  it("appends by default", () => {
    expect(insertionIndexFor(ids)).toBe(3);
  });

  it("inserts before / after the given neighbor", () => {
    expect(insertionIndexFor(ids, "b")).toBe(1);
    expect(insertionIndexFor(ids, null, "b")).toBe(2);
  });

  it("rejects neighbors outside the folder", () => {
    expect(() => insertionIndexFor(ids, "missing")).toThrow(/not in target folder/);
    expect(() => insertionIndexFor(ids, null, "missing")).toThrow(/not in target folder/);
  });
});
