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
