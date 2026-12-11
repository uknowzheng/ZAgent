"use client";

import { useMemo, useState } from "react";
import type { FileNode, Session } from "@zagent/shared/types";
import {
  buildTreeIndexes,
  placementForSessionDrop,
  type SessionDropPosition,
} from "@/lib/tree";
import { LoadingLine, Spinner } from "@/components/ui/Loading";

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

/**
 * 工作区目录树：默认有一个根目录（虚拟节点，parent_id 为空的会话/文件夹即在根目录下）。
 * 工作区区只提供新建文件夹、新建会话；会话可拖拽到文件夹 / 根目录 / 另一会话上移动排序。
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
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);

  const isDragging = draggedId !== null;

  function clearDrag() {
    setDraggedId(null);
    setDropKey(null);
  }

  function positionFor(event: React.DragEvent, element: HTMLElement): SessionDropPosition {
    const rect = element.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }

  function handleSessionDrop(event: React.DragEvent, target: Session) {
    event.preventDefault();
    event.stopPropagation();
    const dragged = draggedId ?? event.dataTransfer.getData("text/plain");
    clearDrag();
    if (!dragged || dragged === target.id) return;
    const siblings = indexes.sessionsByParent.get(target.parentId) ?? [];
    const position = positionFor(event, event.currentTarget as HTMLElement);
    const placement = placementForSessionDrop(siblings, dragged, target.id, position);
    onMoveSession(dragged, { parentId: target.parentId, ...placement });
  }

  function handleFolderDrop(event: React.DragEvent, folderId: string | null) {
    event.preventDefault();
    event.stopPropagation();
    const dragged = draggedId ?? event.dataTransfer.getData("text/plain");
    clearDrag();
    if (!dragged) return;
    onMoveSession(dragged, { parentId: folderId });
  }

  function renderLevel(parentId: string | null, depth: number): React.ReactNode {
    const folders = indexes.foldersByParent.get(parentId) ?? [];
    const levelSessions = indexes.sessionsByParent.get(parentId) ?? [];
    const levelFiles = indexes.filesByParent.get(parentId) ?? [];
    const indent = depth * 14;

    return (
      <div>
        {folders.map((folder) => {
          const expanded = expandedIds.has(folder.id);
          const isDropTarget = dropKey === `f:${folder.id}`;
          return (
            <div key={folder.id}>
              <div
                className={`group flex items-center gap-1 rounded-md px-1.5 py-1 text-sm ${
                  isDropTarget ? "bg-brand-100 ring-1 ring-brand-400" : "hover:bg-white"
                }`}
                style={{ marginLeft: indent }}
                onDragOver={(event) => {
                  if (!isDragging) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setDropKey(`f:${folder.id}`);
                }}
                onDragLeave={() => setDropKey((prev) => (prev === `f:${folder.id}` ? null : prev))}
                onDrop={(event) => handleFolderDrop(event, folder.id)}
              >
                <button
                  className="w-4 shrink-0 text-[10px] text-slate-400"
                  onClick={() => onToggleExpanded(folder.id)}
                  title={expanded ? "折叠" : "展开"}
                >
                  {expanded ? "▾" : "▸"}
                </button>
                <button
                  className="min-w-0 flex-1 truncate text-left text-slate-700"
                  onClick={() => onToggleExpanded(folder.id)}
                  title={folder.name}
                >
                  📁 {folder.name}
                </button>
                <span className="hidden shrink-0 items-center gap-1 text-[11px] text-brand-600 group-hover:flex">
                  <button onClick={() => onCreateSession(folder.id)} title="在此新建会话">+会话</button>
                  <button onClick={() => onCreateFolder(folder.id)} title="在此新建文件夹">+夹</button>
                  {busyFileIds?.has(folder.id) ? (
                    <Spinner className="h-3 w-3 text-red-400" />
                  ) : (
                    <button
                      className="text-slate-400 hover:text-red-500"
                      onClick={() => onDeleteFile(folder)}
                      title="删除文件夹（会话将回到根目录）"
                    >
                      ×
                    </button>
                  )}
                </span>
              </div>
              {expanded && (
                <div className="border-l border-slate-100">{renderLevel(folder.id, depth + 1)}</div>
              )}
            </div>
          );
        })}

        {levelSessions.map((session) => {
          const isActive = session.id === activeSessionId;
          const before = dropKey === `s:${session.id}:before`;
          const after = dropKey === `s:${session.id}:after`;
          return (
            <div key={session.id} style={{ marginLeft: indent }}>
              <div className={`h-0.5 rounded ${before ? "bg-brand-500" : "bg-transparent"}`} />
              <div
                draggable
                onDragStart={(event) => {
                  setDraggedId(session.id);
                  event.dataTransfer.setData("text/plain", session.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={clearDrag}
                onDragOver={(event) => {
                  if (!isDragging || draggedId === session.id) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const position = positionFor(event, event.currentTarget as HTMLElement);
                  setDropKey(`s:${session.id}:${position}`);
                }}
                onDrop={(event) => handleSessionDrop(event, session)}
                className={`group flex cursor-grab items-center gap-1 rounded-md px-1.5 py-1 text-sm active:cursor-grabbing ${
                  isActive
                    ? "bg-white font-medium text-slate-800 shadow-sm"
                    : "text-slate-600 hover:bg-white"
                } ${draggedId === session.id ? "opacity-40" : ""}`}
                title="拖拽可移动到文件夹或调整顺序"
              >
                {movingSessionId === session.id ||
                busySessionIds?.has(session.id) ? (
                  <Spinner className="h-3 w-3 shrink-0 text-brand-600" />
                ) : (
                  <span className="shrink-0 text-xs">💬</span>
                )}
                <button
                  className="min-w-0 flex-1 truncate text-left disabled:opacity-60"
                  onClick={() => onSelectSession(session)}
                  disabled={
                    movingSessionId === session.id || busySessionIds?.has(session.id)
                  }
                  title={session.title}
                >
                  {session.title}
                </button>
                {session.mode === "plan" && (
                  <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] text-slate-400">plan</span>
                )}
                {busySessionIds?.has(session.id) ? (
                  <Spinner className="h-3 w-3 shrink-0 text-red-400" />
                ) : (
                  <button
                    className="hidden shrink-0 text-xs text-slate-400 hover:text-red-500 group-hover:block"
                    onClick={() => onDeleteSession(session)}
                    title="删除会话"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className={`h-0.5 rounded ${after ? "bg-brand-500" : "bg-transparent"}`} />
            </div>
          );
        })}

        {levelFiles.map((node) => (
          <div
            key={node.id}
            className="group flex items-center gap-1 rounded-md px-1.5 py-1 text-sm hover:bg-white"
            style={{ marginLeft: indent }}
          >
            {busyFileIds?.has(node.id) ? (
              <Spinner className="h-3 w-3 shrink-0 text-brand-600" />
            ) : (
              <span className="shrink-0 text-xs">📄</span>
            )}
            <button
              className="min-w-0 flex-1 truncate text-left text-slate-600 disabled:opacity-60"
              onClick={() => onDownloadFile(node)}
              disabled={busyFileIds?.has(node.id)}
              title={`${node.name}（点击下载）`}
            >
              {node.name}
            </button>
            {busyFileIds?.has(node.id) ? (
              <Spinner className="h-3 w-3 shrink-0 text-red-400" />
            ) : (
              <button
                className="hidden shrink-0 text-xs text-slate-400 hover:text-red-500 group-hover:block"
                onClick={() => onDeleteFile(node)}
                title="删除"
              >
                ×
              </button>
            )}
          </div>
        ))}

        {folders.length === 0 && levelSessions.length === 0 && levelFiles.length === 0 && (
          <p className="px-2 py-1 text-[11px] text-slate-400" style={{ marginLeft: indent }}>
            {parentId === null ? "空目录 · 把会话拖到这里，或新建" : "空文件夹"}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
      onDragOver={(event) => {
        if (!isDragging) return;
        if (event.target === event.currentTarget) {
          event.preventDefault();
          setDropKey("root");
        }
      }}
      onDragLeave={(event) => {
        if (event.target === event.currentTarget) setDropKey(null);
      }}
      onDrop={(event) => {
        if (event.target === event.currentTarget) handleFolderDrop(event, null);
      }}
    >
      {/* 默认根目录：任何工作区都存在，拖放、新建会话/文件夹都可落到这里 */}
      <div
        className={`group flex items-center gap-1 rounded-md px-1.5 py-1 text-sm ${
          dropKey === "root" ? "bg-brand-100 ring-1 ring-brand-400" : "hover:bg-white"
        }`}
        title="根目录"
        onDragOver={(event) => {
          if (!isDragging) return;
          event.preventDefault();
          event.stopPropagation();
          setDropKey("root");
        }}
        onDragLeave={() => setDropKey((prev) => (prev === "root" ? null : prev))}
        onDrop={(event) => handleFolderDrop(event, null)}
      >
        <span className="w-4 shrink-0 text-[10px] text-slate-400">▾</span>
        <span className="min-w-0 flex-1 truncate text-left font-medium text-slate-700">
          📁 根目录
        </span>
        <span className="hidden shrink-0 items-center gap-1 text-[11px] text-brand-600 group-hover:flex">
          <button onClick={() => onCreateSession(null)} title="在根目录新建会话">+会话</button>
          <button onClick={() => onCreateFolder(null)} title="在根目录新建文件夹">+夹</button>
        </span>
      </div>
      {loading && (
        <div className="px-2 py-2">
          <LoadingLine text="加载目录…" className="text-xs" />
        </div>
      )}
      <div className="border-l border-slate-100">{renderLevel(null, 1)}</div>
      {isDragging && (
        <p className="px-2 pt-1 text-[11px] text-slate-400">拖到文件夹、会话或根目录上放下即可移动 / 排序，拖到空白处回到根目录末尾</p>
      )}
    </div>
  );
}
