import { describe, expect, it } from "vitest";
import type { FileNode, Session } from "@zagent/shared/types";
import { ancestorFolderIds, buildTreeIndexes, buildWorkspaceTreeLayout, fileTreeKey, folderPath, folderTreeKey, isWithinFolder, placementForSessionDrop, sessionTreeKey, WORKSPACE_ROOT_KEY } from "./tree";

function folder(id: string, parentId: string | null, name = id): FileNode {
  return {
    id,
    workspaceId: "ws",
    parentId,
    type: "folder",
    name,
    mime: null,
    sizeBytes: 0,
    r2Key: null,
    depth: 1,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function file(id: string, parentId: string | null): FileNode {
  return { ...folder(id, parentId), type: "file", mime: "text/plain", sizeBytes: 3, r2Key: "k" };
}

function session(id: string, parentId: string | null, sortOrder = 1000): Session {
  return {
    id,
    workspaceId: "ws",
    parentId,
    sortOrder,
    title: id,
    mode: "execute",
    piConversationId: null,
    archived: false,
    lastMessageAt: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("isWithinFolder", () => {
  const indexes = buildTreeIndexes(
    [folder("f1", null), folder("f2", "f1"), folder("f3", "f2"), folder("other", null)],
    [],
  );

  it("is true for self and descendants, false elsewhere", () => {
    expect(isWithinFolder(indexes, "f1", "f1")).toBe(true);
    expect(isWithinFolder(indexes, "f3", "f1")).toBe(true);
    expect(isWithinFolder(indexes, "f3", "f2")).toBe(true);
    expect(isWithinFolder(indexes, "f1", "f2")).toBe(false);
    expect(isWithinFolder(indexes, "other", "f1")).toBe(false);
    expect(isWithinFolder(indexes, null, "f1")).toBe(false);
  });
});

describe("buildTreeIndexes", () => {
  it("groups folders, files and sessions by parent (null = root)", () => {
    const indexes = buildTreeIndexes(
      [folder("f1", null), folder("f2", "f1"), file("doc", "f1"), file("root-file", null)],
      [session("s-root", null), session("s-in-f1", "f1")],
    );

    expect(indexes.foldersByParent.get(null)?.map((n) => n.id)).toEqual(["f1"]);
    expect(indexes.foldersByParent.get("f1")?.map((n) => n.id)).toEqual(["f2"]);
    expect(indexes.filesByParent.get("f1")?.map((n) => n.id)).toEqual(["doc"]);
    expect(indexes.filesByParent.get(null)?.map((n) => n.id)).toEqual(["root-file"]);
    expect(indexes.sessionsByParent.get(null)?.map((s) => s.id)).toEqual(["s-root"]);
    expect(indexes.sessionsByParent.get("f1")?.map((s) => s.id)).toEqual(["s-in-f1"]);
    expect(indexes.folderById.get("f2")?.parentId).toBe("f1");
  });

  it("returns empty groups for empty input", () => {
    const indexes = buildTreeIndexes([], []);
    expect(indexes.foldersByParent.size).toBe(0);
    expect(indexes.sessionsByParent.get(null)).toBeUndefined();
  });
});

describe("ancestorFolderIds", () => {
  it("walks from root down to the parent chain", () => {
    const indexes = buildTreeIndexes(
      [folder("a", null), folder("b", "a"), folder("c", "b")],
      [],
    );
    expect(ancestorFolderIds(indexes, "c")).toEqual(["a", "b"]);
    expect(ancestorFolderIds(indexes, "a")).toEqual([]);
    expect(ancestorFolderIds(indexes, "missing")).toEqual([]);
  });
});

describe("buildTreeIndexes sorting", () => {
  it("orders sessions within a folder by sortOrder", () => {
    const indexes = buildTreeIndexes(
      [folder("f1", null)],
      [session("c", "f1", 3000), session("a", "f1", 1000), session("b", "f1", 2000)],
    );
    expect(indexes.sessionsByParent.get("f1")?.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });
});

describe("folderPath", () => {
  it("returns root-to-folder chain", () => {
    const indexes = buildTreeIndexes([folder("a", null, "A"), folder("b", "a", "B")], []);
    expect(folderPath(indexes, "b").map((n) => n.name)).toEqual(["A", "B"]);
    expect(folderPath(indexes, null)).toEqual([]);
  });
});

describe("buildWorkspaceTreeLayout", () => {
  it("always registers the virtual root", () => {
    const layout = buildWorkspaceTreeLayout(buildTreeIndexes([], []));
    expect(layout.dataById[WORKSPACE_ROOT_KEY]).toEqual({
      kind: "folder",
      id: WORKSPACE_ROOT_KEY,
      name: "根目录",
    });
    expect(layout.childrenById.get(WORKSPACE_ROOT_KEY)).toEqual([]);
  });

  it("orders folders, sessions then files under the same parent", () => {
    const layout = buildWorkspaceTreeLayout(
      buildTreeIndexes(
        [folder("f1", null), file("doc", null)],
        [session("s1", null)],
      ),
    );
    expect(layout.childrenById.get(WORKSPACE_ROOT_KEY)).toEqual([
      folderTreeKey("f1"),
      sessionTreeKey("s1"),
      fileTreeKey("doc"),
    ]);
  });

  it("keys nested folder children with the same f: prefix as the item id", () => {
    const layout = buildWorkspaceTreeLayout(
      buildTreeIndexes(
        [folder("parent", null), folder("child", "parent")],
        [session("nested", "parent")],
      ),
    );
    // 回归：文件夹子节点必须挂在 f:<id> 下，否则树展开后看不到子节点。
    expect(layout.childrenById.get(folderTreeKey("parent"))).toEqual([
      folderTreeKey("child"),
      sessionTreeKey("nested"),
    ]);
    expect(layout.childrenById.get("parent")).toBeUndefined();
    expect(layout.dataById[sessionTreeKey("nested")]).toMatchObject({
      kind: "session",
      id: "nested",
      name: "nested",
    });
  });
});

describe("placementForSessionDrop", () => {
  const siblings = [
    session("a", null, 1000),
    session("b", null, 2000),
    session("c", null, 3000),
  ];

  it("dropping before the first session anchors on it", () => {
    expect(placementForSessionDrop(siblings, "c", "a", "before")).toEqual({ beforeId: "a" });
  });

  it("dropping between sessions anchors on the previous sibling", () => {
    expect(placementForSessionDrop(siblings, "c", "b", "before")).toEqual({ afterId: "a" });
  });

  it("dropping after the last session anchors on it", () => {
    expect(placementForSessionDrop(siblings, "a", "c", "after")).toEqual({ afterId: "c" });
  });

  it("dropping after a middle session anchors on the next sibling", () => {
    expect(placementForSessionDrop(siblings, "a", "b", "after")).toEqual({ beforeId: "c" });
  });

  it("ignores the dragged session itself when locating neighbors", () => {
    // drag b onto a-after: rest=[a,c], after a -> before c
    expect(placementForSessionDrop(siblings, "b", "a", "after")).toEqual({ beforeId: "c" });
  });
});
