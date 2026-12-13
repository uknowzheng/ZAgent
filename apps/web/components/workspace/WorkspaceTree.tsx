"use client";

import { useEffect, useMemo, useRef } from "react";
import type { FileNode, Session } from "@zagent/shared/types";
import type { ItemInstance } from "@headless-tree/core";
import {
  dragAndDropFeature,
  hotkeysCoreFeature,
  isOrderedDragTarget,
  syncDataLoaderFeature,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderRoot,
  GripVertical,
  MessageSquare,
  X,
} from "lucide-react";
import {
  buildTreeIndexes,
  buildWorkspaceTreeLayout,
  folderTreeKey,
  isWithinFolder,
  placementForSessionDrop,
  WORKSPACE_ROOT_KEY as ROOT_KEY,
  type WorkspaceTreeEntry,
} from "@/lib/tree";
import { cn } from "@/lib/utils";
import { LoadingLine, Spinner } from "@/components/ui/Loading";
import { Button } from "@/components/ui/button";

export interface SessionMoveInput {
  parentId: string | null;
  beforeId?: string | null;
  afterId?: string | null;
}

interface WorkspaceTreeProps {
  nodes: FileNode[];
  sessions: Session[];
  activeSessionId: string | null;
  expandedIds: Set<string>;
  onToggleExpanded: (folderId: string) => void;
  onSelectSession: (session: Session) => void;
  onDeleteSession: (session: Session) => void;
  onMoveSession: (sessionId: string, input: SessionMoveInput) => void;
  /** 拖拽移动文件 / 文件夹到指定父目录（null = 根目录）。 */
  onMoveFile: (node: FileNode, parentId: string | null) => void;
  onCreateFolder: (parentId: string | null) => void;
  onCreateSession: (parentId: string | null) => void;
  onDownloadFile: (node: FileNode) => void;
  onDeleteFile: (node: FileNode) => void;
  /** 初始加载中（目录树显示加载提示）。 */
  loading?: boolean;
  /** 正在删除的会话 id：行内显示转圈并禁用。 */
  busySessionIds?: ReadonlySet<string>;
  /** 正在拖拽移动的会话 id：行内显示转圈。 */
  movingSessionId?: string | null;
  /** 正在下载 / 删除的文件或文件夹 id：行内显示转圈并禁用。 */
  busyFileIds?: ReadonlySet<string>;
}

/** Headless Tree 节点数据（虚拟根目录也使用同一结构）。 */
type WorkspaceTreeItem = WorkspaceTreeEntry;

/**
 * 计算一次拖放最终所属的父文件夹：
 * - 直接落在文件夹 / 根目录上：进入该文件夹（根 = null）；
 * - 落在会话 / 文件行上（中部或上下边缘）：进入该行所在的文件夹；
 * - 有序拖放落在文件夹的内部边界：进入该文件夹。
 */
function dropParentId(
  data: WorkspaceTreeItem | undefined,
  itemId: string,
): string | null | undefined {
  if (itemId === ROOT_KEY) return null;
  if (!data) return undefined;
  if (data.kind === "session") return data.session.parentId ?? null;
  if (data.kind === "file") return data.node?.parentId ?? undefined;
  if (data.kind === "folder") return data.id === ROOT_KEY ? null : data.id;
  return undefined;
}

/**
 * 工作区目录树：基于 Headless Tree（WAI-ARIA 树 + 键盘导航 + 拖拽排序）。
 * 根目录是虚拟节点，常驻显示在树顶部；会话、文件和空文件夹可拖到文件夹 / 根目录移动，会话还可拖到另一会话上下方排序。
 */
export function WorkspaceTree(props: WorkspaceTreeProps) {
  const {
    nodes,
    sessions,
    activeSessionId,
    expandedIds,
    onToggleExpanded,
    onSelectSession,
    onDeleteSession,
    onMoveSession,
    onMoveFile,
    onCreateFolder,
    onCreateSession,
    onDownloadFile,
    onDeleteFile,
    loading = false,
    busySessionIds,
    movingSessionId = null,
    busyFileIds,
  } = props;

  const indexes = useMemo(() => buildTreeIndexes(nodes, sessions), [nodes, sessions]);

  const { dataById, childrenById } = useMemo(
    () => buildWorkspaceTreeLayout(indexes),
    [indexes],
  );

  const tree = useTree<WorkspaceTreeItem>({
    rootItemId: ROOT_KEY,
    initialState: {
      expandedItems: [ROOT_KEY, ...Array.from(expandedIds).map(folderTreeKey)],
    },
    getItemName: (item) => item.getItemData()?.name ?? "未命名",
    isItemFolder: (item) =>
      item.getId() === ROOT_KEY || item.getItemData()?.kind === "folder",
    dataLoader: {
      getItem: (id) =>
        dataById[id] ?? { kind: "file" as const, id, name: "未知节点" },
      getChildren: (id) => childrenById.get(id) ?? [],
    },
    indent: 14,
    canReorder: true,
    canDrag: (items) =>
      items.length > 0 &&
      items.every((item) => {
        if (item.getId() === ROOT_KEY) return false;
        const kind = item.getItemData()?.kind;
        return kind === "session" || kind === "file" || kind === "folder";
      }),
    canDrop: (items, target) => {
      if (items.length !== 1) return false;
      const dragged = items[0]?.getItemData();
      if (!dragged) return false;
      if (target.item.getId() === items[0]?.getId()) return false;
      const parentId = dropParentId(target.item.getItemData(), target.item.getId());
      if (parentId === undefined) return false;
      // 文件夹不能拖进自身或其后代目录。
      if (dragged.kind === "folder" && isWithinFolder(indexes, parentId, dragged.id)) return false;
      return true;
    },
    onDrop: (items, target) => {
      const dragged = items[0]?.getItemData();
      if (!dragged || dragged.id === ROOT_KEY) return;

      const targetData = target.item.getItemData();
      const ordered = isOrderedDragTarget(target);
      const parentId = dropParentId(targetData, target.item.getId());
      if (parentId === undefined) return;

      // 文件 / 文件夹：只改变父目录。文件夹的深度、重名和“非空暂不支持”由服务端校验。
      if (dragged.kind === "file" || dragged.kind === "folder") {
        const node = dragged.node;
        if (!node || node.parentId === parentId) return;
        onMoveFile(node, parentId);
        return;
      }

      const draggedId = dragged.session.id;

      // 直接落在会话行中部：移动到该会话之后（可跨文件夹移动）。
      if (!ordered && targetData?.kind === "session") {
        if (targetData.session.id === draggedId) return;
        const neighbors = indexes.sessionsByParent.get(parentId) ?? [];
        const placement = placementForSessionDrop(
          neighbors,
          draggedId,
          targetData.session.id,
          "after",
        );
        onMoveSession(draggedId, { parentId, ...placement });
        return;
      }

      // 直接落在文件夹、根目录或文件行中部：进入对应父目录（追加到该目录的会话末尾）。
      if (!ordered) {
        onMoveSession(draggedId, { parentId });
        return;
      }

      // 上下边缘的精确插入点：文件夹目标用 childIndex，叶子目标用其在兄弟列表中的位置换算。
      const parentKey = parentId ? folderTreeKey(parentId) : ROOT_KEY;
      const siblingKeys = childrenById.get(parentKey) ?? [];
      let insertAt: number;
      if (target.item.getId() === ROOT_KEY || targetData?.kind === "folder") {
        insertAt = target.childIndex ?? siblingKeys.length;
      } else {
        const targetIndex = siblingKeys.indexOf(target.item.getId());
        if (targetIndex < 0) return;
        insertAt = target.item.isDragTargetAbove() ? targetIndex : targetIndex + 1;
      }
      insertAt = Math.max(0, Math.min(insertAt, siblingKeys.length));

      // 平铺子节点里找到插入点前后的最近会话，换算成 beforeId / afterId。
      let beforeId: string | undefined;
      let afterId: string | undefined;
      for (let i = insertAt; i < siblingKeys.length; i += 1) {
        const key = siblingKeys[i];
        if (key?.startsWith("s:")) {
          beforeId = key.slice(2);
          break;
        }
      }
      if (!beforeId) {
        for (let i = insertAt - 1; i >= 0; i -= 1) {
          const key = siblingKeys[i];
          if (key?.startsWith("s:")) {
            afterId = key.slice(2);
            break;
          }
        }
      }

      const neighbors = indexes.sessionsByParent.get(parentId) ?? [];
      if (beforeId || afterId) {
        const placement = placementForSessionDrop(
          neighbors,
          draggedId,
          (beforeId ?? afterId)!,
          beforeId ? "before" : "after",
        );
        onMoveSession(draggedId, { parentId, ...placement });
      } else {
        onMoveSession(draggedId, { parentId });
      }
    },
    onPrimaryAction: (item) => {
      const data = item.getItemData();
      if (!data) return;
      if (data.kind === "session" && data.session) {
        // 移动 / 删除中的会话不接受点击，避免和行内 loading 冲突。
        if (movingSessionId === data.session.id || busySessionIds?.has(data.session.id)) return;
        onSelectSession(data.session);
      } else if (data.kind === "file" && data.node) {
        if (busyFileIds?.has(data.node.id)) return;
        onDownloadFile(data.node);
      } else if (data.kind === "folder" && item.getId() !== ROOT_KEY) {
        onToggleExpanded(data.id);
      }
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature, dragAndDropFeature],
  });

  // useTree 的实例引用不参与依赖，避免内部状态更新造成循环。
  const treeRef = useRef(tree);
  treeRef.current = tree;

  // 数据变化后重建树，保证新增 / 删除 / 移动的节点立即出现。
  useEffect(() => {
    treeRef.current.rebuildTree();
  }, [dataById, childrenById]);

  // 外部展开状态（选中会话自动展开祖先链）同步进树；根节点始终保持展开。
  useEffect(() => {
    const current = treeRef.current;
    const root = current.getItemInstance(ROOT_KEY);
    if (!root.isExpanded()) root.expand();

    for (const folder of indexes.folderById.values()) {
      const item = current.getItemInstance(folderTreeKey(folder.id));
      const shouldExpand = expandedIds.has(folder.id);
      if (shouldExpand && !item.isExpanded()) item.expand();
      if (!shouldExpand && item.isExpanded()) item.collapse();
    }
  }, [expandedIds, indexes, dataById]);

  const items = tree.getItems().filter((item) => item.getId() !== ROOT_KEY);
  const rootItem = tree.getItemInstance(ROOT_KEY);
  const dragTargetId = tree.getDragTarget()?.item.getId() ?? null;
  const draggedIds = new Set(
    tree.getState().dnd?.draggedItems?.map((item) => item.getId()) ?? [],
  );
  const dragging = draggedIds.size > 0;
  const rootActive = dragTargetId === ROOT_KEY;

  function toggleFolder(item: ItemInstance<WorkspaceTreeItem>, folderId: string) {
    if (item.isExpanded()) item.collapse();
    else item.expand();
    onToggleExpanded(folderId);
  }

  return (
    <div
      {...tree.getContainerProps("工作区目录")}
      className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-3"
    >
      {/* 虚拟根目录：常驻的真实树节点，键盘导航与拖放落点都会经过它；新建入口只在节点悬停时出现 */}
      <div
        {...rootItem.getProps()}
        className={cn(
          "group flex items-center gap-1 rounded-md px-1.5 py-1 text-sm outline-none transition",
          "focus-visible:ring-2 focus-visible:ring-ring/60",
          rootActive
            ? "bg-brand-100 ring-1 ring-brand-400"
            : "hover:bg-white",
        )}
        title="根目录"
      >
        <ChevronDown className="size-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        <FolderRoot className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left font-medium text-slate-700">
          根目录
        </span>
        <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-[11px] text-brand-600"
            onClick={(event) => {
              event.stopPropagation();
              onCreateSession(null);
            }}
            title="在根目录新建会话"
          >
            +会话
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-[11px] text-brand-600"
            onClick={(event) => {
              event.stopPropagation();
              onCreateFolder(null);
            }}
            title="在根目录新建文件夹"
          >
            +夹
          </Button>
        </span>
      </div>

      {loading && (
        <div className="px-2 py-2">
          <LoadingLine text="加载目录…" className="text-xs" />
        </div>
      )}

      <div className="border-l border-slate-100">
        {items.map((item) => {
          const data = item.getItemData();
          if (!data) return null;

          const depth = item.getItemMeta().level;
          const indent = { paddingLeft: `${depth * 14 + 6}px` };
          const isDropTarget = dragTargetId === item.getId();
          const isDragged = draggedIds.has(item.getId());

          if (data.kind === "folder" && data.node) {
            const folder = data.node;
            const expanded = item.isExpanded();
            return (
              <div key={item.getId()} className="relative">
                <div
                  {...item.getProps()}
                  style={indent}
                  className={cn(
                    "group flex cursor-grab items-center gap-1 rounded-md py-1 pr-1.5 text-sm outline-none transition active:cursor-grabbing",
                    "focus-visible:ring-2 focus-visible:ring-ring/60",
                    isDropTarget && "bg-brand-100 ring-1 ring-brand-400",
                    !isDropTarget && "hover:bg-white",
                    isDragged && "opacity-45",
                  )}
                  title={`${folder.name}（拖到文件夹或根目录移动）`}
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 shrink-0 text-slate-400"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleFolder(item, folder.id);
                    }}
                    aria-label={expanded ? "折叠文件夹" : "展开文件夹"}
                  >
                    {expanded ? (
                      <ChevronDown className="size-3" />
                    ) : (
                      <ChevronRight className="size-3" />
                    )}
                  </Button>
                  <GripVertical
                    className="size-3.5 shrink-0 text-slate-300 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100"
                    aria-hidden="true"
                  />
                  {expanded ? (
                    <FolderOpen
                      className="size-4 shrink-0 text-brand-600"
                      aria-hidden="true"
                    />
                  ) : (
                    <Folder className="size-4 shrink-0 text-slate-500" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-left text-slate-700">
                    {folder.name}
                  </span>
                  <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-1.5 text-[11px] text-brand-600"
                      onClick={(event) => {
                        event.stopPropagation();
                        onCreateSession(folder.id);
                      }}
                      title="在此新建会话"
                    >
                      +会话
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-1.5 text-[11px] text-brand-600"
                      onClick={(event) => {
                        event.stopPropagation();
                        onCreateFolder(folder.id);
                      }}
                      title="在此新建文件夹"
                    >
                      +夹
                    </Button>
                    {busyFileIds?.has(folder.id) ? (
                      <Spinner className="h-3 w-3 text-red-400" />
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 text-slate-400 hover:text-red-500"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteFile(folder);
                        }}
                        title="删除文件夹（会话将回到根目录）"
                        aria-label="删除文件夹"
                      >
                        <X className="size-3" />
                      </Button>
                    )}
                  </span>
                </div>
              </div>
            );
          }

          if (data.kind === "session" && data.session) {
            const session = data.session;
            const isActive = session.id === activeSessionId;
            const busy = movingSessionId === session.id || busySessionIds?.has(session.id);
            return (
              <div key={item.getId()} className="relative">
                <div
                  {...item.getProps()}
                  aria-current={isActive ? "true" : undefined}
                  style={indent}
                  className={cn(
                    "group flex cursor-grab items-center gap-1 rounded-md py-1 pr-1.5 text-sm outline-none transition active:cursor-grabbing",
                    "focus-visible:ring-2 focus-visible:ring-ring/60",
                    isDropTarget && "ring-1 ring-brand-300",
                    isDragged && "opacity-45",
                    isActive
                      ? "bg-white font-medium text-slate-800 shadow-sm"
                      : "text-slate-600 hover:bg-white",
                  )}
                  title="拖拽可移动到文件夹或调整顺序"
                >
                  {/* 与文件夹的展开箭头同宽，保证会话 / 文件与同级文件夹的文字对齐，子级缩进直观。 */}
                  <span className="size-5 shrink-0" aria-hidden="true" />
                  {busy ? (
                    <span className="flex w-4 shrink-0 justify-center">
                      <Spinner className="h-3 w-3 shrink-0 text-brand-600" />
                    </span>
                  ) : (
                    <>
                      <GripVertical
                        className="size-3.5 shrink-0 text-slate-300 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100"
                        aria-hidden="true"
                      />
                      <MessageSquare
                        className={cn(
                          "size-4 shrink-0",
                          isActive ? "text-brand-600" : "text-slate-400",
                        )}
                        aria-hidden="true"
                      />
                    </>
                  )}
                  <span className="min-w-0 flex-1 truncate text-left">{session.title}</span>
                  {session.mode === "plan" && (
                    <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] text-slate-400">
                      plan
                    </span>
                  )}
                  {busySessionIds?.has(session.id) ? (
                    <Spinner className="h-3 w-3 shrink-0 text-red-400" />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hidden h-5 w-5 shrink-0 text-slate-400 hover:text-red-500 group-hover:flex"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteSession(session);
                      }}
                      title="删除会话"
                      aria-label="删除会话"
                    >
                      <X className="size-3" />
                    </Button>
                  )}
                </div>
              </div>
            );
          }

          if (data.kind === "file" && data.node) {
            const file = data.node;
            return (
              <div key={item.getId()} className="relative">
                <div
                  {...item.getProps()}
                  style={indent}
                  className={cn(
                    "group flex cursor-grab items-center gap-1 rounded-md py-1 pr-1.5 text-sm outline-none transition hover:bg-white active:cursor-grabbing",
                    "focus-visible:ring-2 focus-visible:ring-ring/60",
                    isDropTarget && "ring-1 ring-brand-300",
                    isDragged && "opacity-45",
                  )}
                  title={`${file.name}（点击下载，或拖到文件夹 / 根目录移动）`}
                >
                  {/* 与文件夹的展开箭头同宽，保持同级文字对齐。 */}
                  <span className="size-5 shrink-0" aria-hidden="true" />
                  {busyFileIds?.has(file.id) ? (
                    <span className="flex w-4 shrink-0 justify-center">
                      <Spinner className="h-3 w-3 shrink-0 text-brand-600" />
                    </span>
                  ) : (
                    <>
                      <GripVertical
                        className="size-3.5 shrink-0 text-slate-300 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100"
                        aria-hidden="true"
                      />
                      <FileText className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                    </>
                  )}
                  <span className="min-w-0 flex-1 truncate text-left text-slate-600">
                    {file.name}
                  </span>
                  {busyFileIds?.has(file.id) ? (
                    <Spinner className="h-3 w-3 shrink-0 text-red-400" />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hidden h-5 w-5 shrink-0 text-slate-400 hover:text-red-500 group-hover:flex"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteFile(file);
                      }}
                      title="删除"
                      aria-label="删除文件"
                    >
                      <X className="size-3" />
                    </Button>
                  )}
                </div>
              </div>
            );
          }

          return null;
        })}
      </div>

      {!loading && items.length === 0 && (
        <p className="px-2 py-1 text-[11px] text-slate-400">
          空目录 · 把会话或文件拖到根目录，或新建
        </p>
      )}

      {dragging && (
        <p className="px-2 pt-1 text-[11px] text-slate-400">
          拖到文件夹、根目录或会话上下方即可移动 / 排序（非空文件夹暂不支持移动）
        </p>
      )}

      <div
        style={tree.getDragLineStyle()}
        className="pointer-events-none absolute z-10 h-0.5 rounded bg-brand-500"
      />
    </div>
  );
}
