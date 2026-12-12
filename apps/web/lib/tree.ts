import type { FileNode, Session } from "@zagent/shared/types";

/**
 * 工作区目录树的纯索引：按 parentId 分组文件夹 / 文件 / 会话，供递归渲染使用。
 * parentId 为 null 表示根目录。分组保持输入顺序（服务端已排序）；
 * 会话额外按 sortOrder 升序稳定排序，保证拖拽后的顺序立即生效。
 */
export interface TreeIndexes {
  foldersByParent: Map<string | null, FileNode[]>;
  filesByParent: Map<string | null, FileNode[]>;
  sessionsByParent: Map<string | null, Session[]>;
  folderById: Map<string, FileNode>;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function compareSessions(a: Session, b: Session): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
}

export function buildTreeIndexes(nodes: FileNode[], sessions: Session[]): TreeIndexes {
  const foldersByParent = new Map<string | null, FileNode[]>();
  const filesByParent = new Map<string | null, FileNode[]>();
  const sessionsByParent = new Map<string | null, Session[]>();
  const folderById = new Map<string, FileNode>();

  for (const node of nodes) {
    if (node.type === "folder") {
      push(foldersByParent, node.parentId, node);
      folderById.set(node.id, node);
    } else {
      push(filesByParent, node.parentId, node);
    }
  }

  for (const session of sessions) {
    push(sessionsByParent, session.parentId, session);
  }
  for (const list of sessionsByParent.values()) {
    list.sort(compareSessions);
  }

  return { foldersByParent, filesByParent, sessionsByParent, folderById };
}

/** 从根到指定文件夹的路径祖先链（不含自身），用于展开/定位节点。 */
export function ancestorFolderIds(indexes: TreeIndexes, folderId: string): string[] {
  const chain: string[] = [];
  let current = indexes.folderById.get(folderId);
  while (current?.parentId) {
    chain.push(current.parentId);
    current = indexes.folderById.get(current.parentId);
  }
  return chain.reverse();
}

/**
 * folderId 是否为 ancestorFolderId 本身或其后代（拖拽文件夹时防止拖进自身子树）。
 * folderId 为 null（根目录）时返回 false。
 */
export function isWithinFolder(
  indexes: TreeIndexes,
  folderId: string | null,
  ancestorFolderId: string,
): boolean {
  let current = folderId;
  while (current) {
    if (current === ancestorFolderId) return true;
    current = indexes.folderById.get(current)?.parentId ?? null;
  }
  return false;
}

/** 指定文件夹从根到自身的完整路径（含自身）；根目录返回空数组。 */
export function folderPath(indexes: TreeIndexes, folderId: string | null): FileNode[] {
  if (!folderId) return [];
  const chain: FileNode[] = [];
  let current: FileNode | undefined = indexes.folderById.get(folderId);
  while (current) {
    chain.unshift(current);
    current = current.parentId ? indexes.folderById.get(current.parentId) : undefined;
  }
  return chain;
}

export type SessionDropPosition = "before" | "after";

/**
 * 拖拽会话到另一会话上半/下半时，计算服务端需要的邻居参数。
 * siblings 为目标文件夹内的会话（拖动中的会话会被剔除后再找邻居）。
 * 返回的 beforeId / afterId 至多一个非空；追加到末尾时都为空。
 */
export function placementForSessionDrop(
  siblings: Session[],
  draggedId: string,
  targetId: string,
  position: SessionDropPosition,
): { beforeId?: string; afterId?: string } {
  const rest = siblings.filter((session) => session.id !== draggedId);
  const targetIndex = rest.findIndex((session) => session.id === targetId);
  const target = targetIndex >= 0 ? rest[targetIndex] : undefined;
  if (!target) return {};
  if (position === "before") {
    const prev = targetIndex > 0 ? rest[targetIndex - 1] : undefined;
    return prev ? { afterId: prev.id } : { beforeId: target.id };
  }
  const next = targetIndex < rest.length - 1 ? rest[targetIndex + 1] : undefined;
  return next ? { beforeId: next.id } : { afterId: target.id };
}

/** 目录树里虚拟根节点的 id（不在数据库中存在）。 */
export const WORKSPACE_ROOT_KEY = "__workspace_root__";
export const folderTreeKey = (id: string) => `f:${id}`;
export const sessionTreeKey = (id: string) => `s:${id}`;
export const fileTreeKey = (id: string) => `d:${id}`;

export type WorkspaceTreeEntry =
  | { kind: "folder"; id: string; name: string; node?: FileNode }
  | { kind: "session"; id: string; name: string; session: Session }
  | { kind: "file"; id: string; name: string; node?: FileNode };

export interface WorkspaceTreeLayout {
  /** 树节点 id（带 f:/s:/d: 前缀）→ 渲染数据。 */
  dataById: Record<string, WorkspaceTreeEntry>;
  /** 树节点 id → 子节点 id 列表；虚拟根目录用 ROOT_KEY。 */
  childrenById: Map<string, string[]>;
}

/**
 * 把按 parentId 分组的索引展开成 Headless Tree 需要的扁平映射。
 * 关键点：文件夹的子节点 key 必须带 f: 前缀，与 item id 保持一致。
 */
export function buildWorkspaceTreeLayout(indexes: TreeIndexes): WorkspaceTreeLayout {
  const dataById: Record<string, WorkspaceTreeEntry> = {
    [WORKSPACE_ROOT_KEY]: { kind: "folder", id: WORKSPACE_ROOT_KEY, name: "根目录" },
  };
  const childrenById = new Map<string, string[]>();

  function registerLevel(parentId: string | null) {
    const parentKey = parentId ? folderTreeKey(parentId) : WORKSPACE_ROOT_KEY;
    const folders = indexes.foldersByParent.get(parentId) ?? [];
    const sessions = indexes.sessionsByParent.get(parentId) ?? [];
    const files = indexes.filesByParent.get(parentId) ?? [];

    for (const folder of folders) {
      dataById[folderTreeKey(folder.id)] = {
        kind: "folder",
        id: folder.id,
        name: folder.name,
        node: folder,
      };
    }
    for (const session of sessions) {
      dataById[sessionTreeKey(session.id)] = {
        kind: "session",
        id: session.id,
        name: session.title,
        session,
      };
    }
    for (const file of files) {
      dataById[fileTreeKey(file.id)] = {
        kind: "file",
        id: file.id,
        name: file.name,
        node: file,
      };
    }

    childrenById.set(parentKey, [
      ...folders.map((folder) => folderTreeKey(folder.id)),
      ...sessions.map((session) => sessionTreeKey(session.id)),
      ...files.map((file) => fileTreeKey(file.id)),
    ]);
  }

  registerLevel(null);
  for (const folderList of indexes.foldersByParent.values()) {
    for (const folder of folderList) registerLevel(folder.id);
  }

  return { dataById, childrenById };
}
