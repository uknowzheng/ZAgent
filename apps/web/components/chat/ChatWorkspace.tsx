"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent } from "react";
import type {
  FileNode,
  Session,
  Todo,
  TokenUsage,
  TranscriptItem,
  Workspace,
} from "@zagent/shared/types";
import { api, formatBytes, uploadFile } from "@/lib/client-api";
import { ancestorFolderIds, buildTreeIndexes, folderPath } from "@/lib/tree";
import { attachmentKind, clipboardFiles, normalizeAttachmentName, splitFileName } from "@/lib/attachments";
import { A2UISurfaceList, type A2UIActionEvent } from "@/components/a2ui/A2UISurfaceList";
import { WorkspaceTree, type SessionMoveInput } from "@/components/workspace/WorkspaceTree";
import { NamePromptDialog } from "@/components/workspace/NamePromptDialog";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { isSettingsSectionId, type SettingsSectionId } from "@/lib/settings";
import { PanelLoading, Spinner } from "@/components/ui/Loading";

type Item =
  | { kind: "user"; id: string; text: string; attachments: UserAttachment[]; steered?: boolean }
  | { kind: "assistant"; id: string; text: string }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: unknown;
      output?: unknown;
      ok?: boolean;
      durationMs?: number;
      done: boolean;
    }
  | { kind: "a2ui"; id: string; messages: unknown[] }
  | { kind: "note"; id: string; text: string }
  | { kind: "error"; id: string; text: string };

function toItems(transcript: TranscriptItem[]): Item[] {
  const output: Item[] = [];
  for (const entry of transcript) {
    if (entry.kind === "user") {
      output.push({
        kind: "user",
        id: entry.id,
        text: entry.text,
        attachments: (entry.attachments ?? []).map((item) => ({
          fileId: item.fileId,
          name: item.name ?? item.fileId,
          kind: item.kind,
        })),
      });
    } else if (entry.kind === "assistant") {
      if (entry.text) output.push({ kind: "assistant", id: entry.id, text: entry.text });
    } else if (entry.kind === "tool") {
      output.push({
        kind: "tool",
        id: entry.id,
        name: entry.name,
        input: null,
        output: entry.output,
        ok: entry.ok,
        done: true,
      });
    } else if (entry.kind === "a2ui") {
      output.push({
        kind: "a2ui",
        id: entry.id,
        messages: entry.messages as unknown[],
      });
    } else {
      output.push({ kind: "note", id: entry.id, text: entry.text });
    }
  }
  return output;
}

interface Attachment {
  fileId: string;
  name: string;
  mime: string;
  kind: "image" | "file";
  size?: number;
  /** 本地对象 URL（粘贴/选择后立即生成的图片预览）；已发送气泡复用同一预览。 */
  previewUrl?: string;
}

/** 已发送消息里的附件引用：历史回放只有 fileId/名称/类型，图片预览按 fileId 再换下载链接。 */
interface UserAttachment {
  fileId: string;
  name: string;
  kind: "image" | "file";
  mime?: string;
  previewUrl?: string;
}

const EMPTY_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

export function ChatWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [mode, setMode] = useState<"plan" | "execute">("execute");
  const [items, setItems] = useState<Item[]>([]);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [usage, setUsage] = useState<TokenUsage>(EMPTY_USAGE);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [running, setRunning] = useState(false);
  const [connected, setConnected] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 首次加载工作区 / 会话 / 目录中（整页加载占位）。 */
  const [booting, setBooting] = useState(true);
  /** 切换会话拉取历史记录中。 */
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  /** 名称弹窗提交中（新建会话 / 文件夹）。 */
  const [nameSubmitting, setNameSubmitting] = useState(false);
  /** 正在删除的会话 id 集合（树行转圈）；下载 / 删除中的文件 id 共用 busyFileIds。 */
  const [busySessionIds, setBusySessionIds] = useState<ReadonlySet<string>>(new Set());
  const [busyFileIds, setBusyFileIds] = useState<ReadonlySet<string>>(new Set());
  /** 正在拖拽移动的会话 id。 */
  const [movingSessionId, setMovingSessionId] = useState<string | null>(null);
  /** Plan / Execute 模式切换保存中。 */
  const [modeBusy, setModeBusy] = useState(false);
  /** 中断请求发送中。 */
  const [aborting, setAborting] = useState(false);
  /** 流内等待气泡的计时起点（每轮等待开始时重置）与 1s 跳动时钟。 */
  const [pendingSince, setPendingSince] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  function addBusy(setter: typeof setBusySessionIds, id: string) {
    setter((prev) => new Set(prev).add(id));
  }
  function removeBusy(setter: typeof setBusySessionIds, id: string) {
    setter((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  const [files, setFiles] = useState<FileNode[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [draftParentId, setDraftParentId] = useState<string | null>(null);
  const [namePrompt, setNamePrompt] = useState<{
    kind: "session" | "folder";
    parentId: string | null;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("agents");

  const openSettings = useCallback((section: SettingsSectionId = "account") => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);

  // 深链 /chat?settings=skills（旧 /settings 页面重定向也走这里）。
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("settings");
    if (isSettingsSectionId(requested)) openSettings(requested);
  }, [openSettings]);

  /** 已创建的本地预览对象 URL：组件卸载时统一回收；已发送的气泡复用同一 URL 展示预览。 */
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const socketRef = useRef<WebSocket | null>(null);
  const runIdRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  /** 历史记录里的图片没有本地预览对象：按 fileId 换预签名下载链接后补到对应气泡（失败静默降级为文件名）。 */
  const resolveImagePreviews = useCallback((list: Item[]) => {
    for (const item of list) {
      if (item.kind !== "user") continue;
      for (const att of item.attachments) {
        if (att.kind !== "image" || att.previewUrl || att.fileId.startsWith("pending-")) continue;
        const itemId = item.id;
        const fileId = att.fileId;
        void api.files
          .downloadUrl(fileId)
          .then(({ url }) => {
            setItems((prev) =>
              prev.map((entry) =>
                entry.kind === "user" && entry.id === itemId
                  ? { ...entry, attachments: entry.attachments.map((a) => (a.fileId === fileId ? { ...a, previewUrl: url } : a)) }
                  : entry,
              ),
            );
          })
          .catch(() => undefined);
      }
    }
  }, []);

  // ---------- 初始加载 ----------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [ws, list, fileList] = await Promise.all([
          api.workspace(),
          api.sessions.list(),
          api.files.listAll().catch(() => ({ items: [] as FileNode[] })),
        ]);
        if (cancelled) return;
        setWorkspace(ws);
        setSessions(list.items);
        setFiles(fileList.items);
        if (list.items[0]) {
          const first = list.items[0];
          setActiveSessionId(first.id);
          setMode(first.mode);
          if (first.parentId) {
            const indexes = buildTreeIndexes(fileList.items, list.items);
            setExpandedIds(
              new Set([...ancestorFolderIds(indexes, first.parentId), first.parentId]),
            );
          }
          const transcript = await api.sessions
            .transcript(first.id)
            .catch(() => ({ items: [] as TranscriptItem[] }));
          if (!cancelled) {
            const loaded = toItems(transcript.items);
            setItems(loaded);
            resolveImagePreviews(loaded);
          }
        }
      } catch (error) {
        if (!cancelled) setNotice(error instanceof Error ? error.message : "加载失败");
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** 拉取整棵目录树（文件夹 + 文件 + 会话在同一棵树中组织）。 */
  const refreshFiles = useCallback(async () => {
    try {
      const result = await api.files.listAll();
      setFiles(result.items);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "文件加载失败");
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const result = await api.sessions.list();
      setSessions(result.items);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "会话加载失败");
    }
  }, []);

  const expandFolderChain = useCallback(
    (folderId: string | null) => {
      if (!folderId) return;
      setExpandedIds((prev) => {
        const next = new Set(prev);
        next.add(folderId);
        // 祖先链需要文件索引；用函数式更新拿不到 files，改为基于当前 files 的闭包计算。
        for (const ancestor of ancestorFolderIds(buildTreeIndexes(files, sessions), folderId)) {
          next.add(ancestor);
        }
        return next;
      });
    },
    [files, sessions],
  );

  const loadTranscript = useCallback(async (sessionId: string) => {
    setLoadingTranscript(true);
    try {
      const result = await api.sessions.transcript(sessionId);
      const loaded = toItems(result.items);
      setItems(loaded);
      resolveImagePreviews(loaded);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "会话记录加载失败");
    } finally {
      setLoadingTranscript(false);
    }
  }, []);

  // 流内等待气泡：运行中且最新一条是用户消息（模型还没吐字、也没有工具行）时才显示，
  // 画面位置紧跟刚发出的消息，和主流聊天产品一致；计时起点每轮等待重置。
  const lastItem = items[items.length - 1];
  const showPending = running && (!lastItem || lastItem.kind === "user");
  const pendingLabel =
    lastItem?.kind === "user" && lastItem.steered ? "正在处理你的引导" : "正在等待模型回复";
  const pendingElapsed =
    pendingSince === null ? 0 : Math.max(0, Math.floor((nowTick - pendingSince) / 1000));

  useEffect(() => {
    if (!showPending) {
      setPendingSince(null);
      return;
    }
    setPendingSince(Date.now());
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [showPending, lastItem?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items, showPending]);

  useEffect(
    () => () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
    },
    [],
  );

  function trackPreviewUrl(file: File): string | undefined {
    if (!file.type.startsWith("image/")) return undefined;
    const url = URL.createObjectURL(file);
    previewUrlsRef.current.add(url);
    return url;
  }

  function revokePreview(url: string | undefined) {
    if (!url || !url.startsWith("blob:")) return;
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(url);
  }

  // ---------- 事件处理 ----------
  const handleServerEvent = useCallback((event: { type: string; runId?: string; data?: unknown }) => {
    const data = (event.data ?? {}) as Record<string, unknown>;
    switch (event.type) {
      case "ready":
        setConnected(true);
        break;
      case "run.start":
        setRunning(true);
        break;
      case "message.delta": {
        const text = String(data.text ?? "");
        if (!text) break;
        setItems((prev) => {
          const last = prev[prev.length - 1];
          if (last?.kind === "assistant") {
            const next = prev.slice(0, -1);
            next.push({ ...last, text: last.text + text });
            return next;
          }
          return [...prev, { kind: "assistant", id: crypto.randomUUID(), text }];
        });
        break;
      }
      case "tool.call":
        setItems((prev) => [
          ...prev,
          {
            kind: "tool",
            id: crypto.randomUUID(),
            name: String(data.name ?? "tool"),
            input: data.input,
            done: false,
          },
        ]);
        break;
      case "tool.result":
        setItems((prev) => {
          const index = [...prev]
            .reverse()
            .findIndex(
              (item) =>
                item.kind === "tool" && item.name === String(data.name) && !item.done,
            );
          if (index === -1) return prev;
          const realIndex = prev.length - 1 - index;
          const target = prev[realIndex];
          if (target?.kind !== "tool") return prev;
          const next = prev.slice();
          next[realIndex] = {
            ...target,
            output: data.output,
            ok: Boolean(data.ok),
            durationMs: Number(data.durationMs ?? 0),
            done: true,
          };
          return next;
        });
        break;
      case "a2ui": {
        const messages = (data.messages ?? []) as unknown[];
        if (messages.length === 0) break;
        setItems((prev) => [
          ...prev,
          { kind: "a2ui", id: crypto.randomUUID(), messages },
        ]);
        break;
      }
      case "todo.update":
        setTodos((data.todos ?? []) as Todo[]);
        break;
      case "usage.update":
        setUsage({
          inputTokens: Number(data.inputTokens ?? 0),
          outputTokens: Number(data.outputTokens ?? 0),
          costUsd: Number(data.costUsd ?? 0),
        });
        break;
      case "steer.accepted":
        // 引导已被当前运行接收：乐观气泡已渲染，无需额外状态变化。
        break;
      case "run.end":
        setRunning(false);
        if (data.status === "error" || data.status === "aborted") {
          setItems((prev) => [
            ...prev,
            {
              kind: "error",
              id: crypto.randomUUID(),
              text: String(data.error ?? (data.status === "aborted" ? "已中断" : "运行失败")),
            },
          ]);
        }
        break;
      case "error":
        setItems((prev) => [
          ...prev,
          { kind: "error", id: crypto.randomUUID(), text: String(data.message ?? "未知错误") },
        ]);
        setRunning(false);
        break;
      default:
        break;
    }
  }, []);

  const ensureSocket = useCallback(async (): Promise<WebSocket> => {
    const current = socketRef.current;
    if (current && current.readyState === WebSocket.OPEN) return current;

    const { streamUrl } = await api.agentToken();
    return new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(streamUrl);
      socketRef.current = socket;
      const timeout = window.setTimeout(() => reject(new Error("连接 Agent 超时")), 10_000);

      socket.onopen = () => {
        window.clearTimeout(timeout);
        socket.send(
          JSON.stringify({
            type: "hello",
            supportedCatalogIds: [
              "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
            ],
          }),
        );
        setConnected(true);
        resolve(socket);
      };
      socket.onmessage = (message) => {
        try {
          handleServerEvent(JSON.parse(String(message.data)));
        } catch {
          // 忽略非 JSON 帧
        }
      };
      socket.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error("Agent 连接失败"));
      };
      socket.onclose = () => {
        socketRef.current = null;
        setConnected(false);
      };
    });
  }, [handleServerEvent]);

  // ---------- 会话 ----------
  const createSession = useCallback(
    async (parentId: string | null = null, title?: string): Promise<Session> => {
      const session = await api.sessions.create({ mode, parentId, title: title || undefined });
      setSessions((prev) => [...prev, session]);
      return session;
    },
    [mode],
  );

  /** 文件树上的“新建会话”入口：弹窗输入名称，确认后创建并打开。 */
  function openCreateSession(parentId: string | null) {
    setNamePrompt({ kind: "session", parentId });
  }

  /** 文件树上的“新建文件夹”入口：弹窗输入名称，确认后创建。 */
  function openCreateFolder(parentId: string | null) {
    setNamePrompt({ kind: "folder", parentId });
  }

  /** 名称弹窗确认：创建会话（可空名用默认名）或文件夹；失败时保持弹窗打开并提示。 */
  async function submitNamePrompt(name: string) {
    if (!namePrompt || nameSubmitting) return;
    const { kind, parentId } = namePrompt;
    setNameSubmitting(true);
    try {
      if (kind === "session") {
        const session = await createSession(parentId, name);
        expandFolderChain(parentId);
        setDraftParentId(null);
        setNamePrompt(null);
        selectSession(session);
      } else {
        await api.files.createFolder({ name, parentId });
        expandFolderChain(parentId);
        setNamePrompt(null);
        await refreshFiles();
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "创建失败");
    } finally {
      setNameSubmitting(false);
    }
  }

  function selectSession(session: Session) {
    setActiveSessionId(session.id);
    setMode(session.mode);
    setItems([]);
    setTodos([]);
    setUsage(EMPTY_USAGE);
    setNotice(null);
    expandFolderChain(session.parentId);
    void loadTranscript(session.id);
  }

  function startNewSession() {
    setActiveSessionId(null);
    setItems([]);
    setTodos([]);
    setUsage(EMPTY_USAGE);
    setNotice(null);
    setDraftParentId(null);
  }

  function toggleExpanded(folderId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }

  /** 拖拽移动 / 排序：成功后用服务端返回的 parentId + sortOrder 更新本地，并展开目标文件夹。 */
  async function moveSession(sessionId: string, input: SessionMoveInput) {
    setMovingSessionId(sessionId);
    try {
      const updated = await api.sessions.move(sessionId, input);
      setSessions((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      expandFolderChain(updated.parentId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "移动失败");
      await refreshSessions();
    } finally {
      setMovingSessionId(null);
    }
  }

  /** 拖拽移动文件 / 文件夹：复用 busyFileIds 显示行内转圈；服务端校验深度、重名与非空文件夹限制。 */
  async function moveFile(node: FileNode, parentId: string | null) {
    if (node.parentId === parentId || busyFileIds.has(node.id)) return;
    addBusy(setBusyFileIds, node.id);
    try {
      const updated = await api.files.move(node.id, parentId);
      setFiles((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      expandFolderChain(updated.parentId);
      if (updated.type === "folder") {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(updated.id);
          return next;
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "移动失败";
      setNotice(
        /non-empty folder/i.test(message)
          ? "移动失败：非空文件夹暂不支持移动，请先移出里面的文件和文件夹，或新建文件夹后逐个移动。"
          : /already exists|duplicate/i.test(message)
            ? "移动失败：目标目录已经有同名文件或文件夹。"
            : /max folder depth|max_depth/i.test(message)
              ? "移动失败：不能超过 5 级文件夹深度。"
              : `移动失败：${message}`,
      );
      await refreshFiles();
    } finally {
      removeBusy(setBusyFileIds, node.id);
    }
  }

  async function deleteSession(session: Session) {
    if (busySessionIds.has(session.id)) return;
    if (!window.confirm(`删除会话「${session.title}」？`)) return;
    addBusy(setBusySessionIds, session.id);
    try {
      await api.sessions.remove(session.id);
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      if (activeSessionId === session.id) startNewSession();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      removeBusy(setBusySessionIds, session.id);
    }
  }

  /** Plan / Execute 切换：乐观切换本地，保存失败回滚并提示。 */
  async function switchMode(value: "plan" | "execute") {
    if (value === mode || modeBusy) return;
    const previous = mode;
    setMode(value);
    if (!activeSession) return;
    setModeBusy(true);
    try {
      await api.sessions.update(activeSession.id, { mode: value });
    } catch (error) {
      setMode(previous);
      setNotice(error instanceof Error ? error.message : "模式切换失败");
    } finally {
      setModeBusy(false);
    }
  }

  // ---------- 发送 ----------
  /** 运行中引导：不新开一轮，把消息作为 steer 注入当前运行（乐观气泡带「引导」标记）。输入框已由 send() 入口清空。 */
  async function steerSend(text: string, sentAttachments: Attachment[]) {
    const session = activeSession;
    if (!session) {
      setItems((prev) => [
        ...prev,
        {
          kind: "error",
          id: crypto.randomUUID(),
          text: "当前没有活跃会话，引导未发送",
        },
      ]);
      return;
    }
    setNotice(null);
    setItems((prev) => [
      ...prev,
      {
        kind: "user",
        id: crypto.randomUUID(),
        text,
        attachments: sentAttachments.map((a) => ({ fileId: a.fileId, name: a.name, kind: a.kind, mime: a.mime, previewUrl: a.previewUrl })),
        steered: true,
      },
    ]);
    try {
      const socket = await ensureSocket();
      socket.send(
        JSON.stringify({
          type: "steer",
          requestId: crypto.randomUUID(),
          sessionId: session.id,
          text,
          attachments: sentAttachments.map((attachment) => ({
            fileId: attachment.fileId,
            kind: attachment.kind,
            name: attachment.name,
            mime: attachment.mime,
          })),
          mode,
        }),
      );
    } catch (error) {
      setItems((prev) => [
        ...prev,
        {
          kind: "error",
          id: crypto.randomUUID(),
          text: error instanceof Error ? `引导发送失败：${error.message}` : "引导发送失败",
        },
      ]);
    }
  }

  async function send() {
    const text = input.trim();
    const sentAttachments = attachments;
    if ((!text && sentAttachments.length === 0) || uploading) return;
    // 发送瞬间立刻清空输入框与附件区：不等建会话/连接 Agent 的异步返回，
    // 也避免等待期间用户新打的草稿被迟到的清空误删。
    setInput("");
    setAttachments([]);
    if (running) {
      await steerSend(text, sentAttachments);
      return;
    }

    setNotice(null);
    // 立刻进入「运行中」：按钮转圈并禁用，覆盖首次建会话 + 连接 Agent 的等待期，防重复点击。
    setRunning(true);
    let session = activeSession;
    if (!session) {
      try {
        session = await createSession(draftParentId);
      } catch (error) {
        setRunning(false);
        setItems((prev) => [
          ...prev,
          {
            kind: "error",
            id: crypto.randomUUID(),
            text: error instanceof Error ? error.message : "创建会话失败",
          },
        ]);
        return;
      }
      expandFolderChain(session.parentId);
      setActiveSessionId(session.id);
      setMode(session.mode);
    }

    const requestId = crypto.randomUUID();
    runIdRef.current = requestId;
    setItems((prev) => [
      ...prev,
      {
        kind: "user",
        id: crypto.randomUUID(),
        text,
        attachments: sentAttachments.map((a) => ({ fileId: a.fileId, name: a.name, kind: a.kind, mime: a.mime, previewUrl: a.previewUrl })),
      },
    ]);
    setRunning(true);

    try {
      const socket = await ensureSocket();
      socket.send(
        JSON.stringify({
          type: "submit",
          requestId,
          sessionId: session.id,
          text,
          attachments: sentAttachments.map((attachment) => ({
            fileId: attachment.fileId,
            kind: attachment.kind,
            name: attachment.name,
            mime: attachment.mime,
          })),
          mode,
        }),
      );

      if (session.title === "新会话" && text) {
        const title = text.length > 40 ? `${text.slice(0, 40)}…` : text;
        void api.sessions
          .update(session.id, { title })
          .then((updated) => {
            setSessions((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
          })
          .catch(() => undefined);
      }
    } catch (error) {
      setRunning(false);
      setItems((prev) => [
        ...prev,
        {
          kind: "error",
          id: crypto.randomUUID(),
          text: error instanceof Error ? error.message : "发送失败",
        },
      ]);
    }
  }

  async function abort() {
    const session = activeSession;
    if (!session || aborting) return;
    setAborting(true);
    try {
      const socket = await ensureSocket();
      socket.send(JSON.stringify({ type: "abort", sessionId: session.id }));
      setRunning(false);
    } catch {
      setRunning(false);
    } finally {
      setAborting(false);
    }
  }

  // ---------- A2UI 交互回传 ----------
  async function sendA2UIAction(action: A2UIActionEvent) {
    const session = activeSession;
    const runId = runIdRef.current;
    if (!session || !runId) return;
    try {
      const socket = await ensureSocket();
      socket.send(
        JSON.stringify({
          type: "a2ui.action",
          runId,
          sessionId: session.id,
          surfaceId: action.surfaceId,
          action: { name: action.name, payload: action.payload },
        }),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作发送失败");
    }
  }

  // ---------- 附件 ----------
  /**
   * 选择文件与剪贴板粘贴共用的入队路径：先按本地文件生成预览并占位（图片立刻可见），
   * 再逐个上传并以服务端文件替换占位；上传失败撤下占位并提示。发送按钮在上传期间禁用，
   * 占位（pending-）附件不会被发出去。
   */
  async function addFiles(list: File[]) {
    if (list.length === 0 || uploading) return;
    setUploading(true);
    setNotice(null);
    try {
      for (const [index, file] of list.entries()) {
        if (file.size > 25 * 1024 * 1024) {
          setNotice(`「${file.name || "粘贴的文件"}」超过 25MB`);
          continue;
        }
        const mime = file.type || "application/octet-stream";
        const name = normalizeAttachmentName(file.name, mime, index);
        const previewUrl = trackPreviewUrl(file);
        const tempId = `pending-${crypto.randomUUID()}`;
        setAttachments((prev) => [
          ...prev,
          { fileId: tempId, name, mime, kind: attachmentKind(mime), size: file.size, previewUrl },
        ]);
        try {
          const node = await uploadFile(name === file.name ? file : new File([file], name, { type: file.type }));
          const nodeMime = node.mime ?? mime;
          setAttachments((prev) =>
            prev.map((a) =>
              a.fileId === tempId
                ? { ...a, fileId: node.id, name: node.name, mime: nodeMime, kind: attachmentKind(nodeMime) }
                : a,
            ),
          );
          void refreshFiles();
        } catch (error) {
          revokePreview(previewUrl);
          setAttachments((prev) => prev.filter((a) => a.fileId !== tempId));
          setNotice(error instanceof Error ? error.message : "上传失败");
        }
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function onPickFiles(list: FileList | null) {
    if (list && list.length > 0) void addFiles(Array.from(list));
  }

  /** 输入框粘贴：剪贴板里有图片/文件时当作附件入队（纯文本粘贴保持原有行为）。 */
  function onPasteClipboard(event: ReactClipboardEvent<HTMLTextAreaElement>) {
    const files = clipboardFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    if (uploading) {
      setNotice("附件正在上传，请稍候再粘贴");
      return;
    }
    void addFiles(files as File[]);
  }

  function removeAttachment(attachment: Attachment) {
    revokePreview(attachment.previewUrl);
    setAttachments((prev) => prev.filter((item) => item.fileId !== attachment.fileId));
  }

  // ---------- 目录树（文件夹 / 文件） ----------
  async function download(node: FileNode) {
    if (busyFileIds.has(node.id)) return;
    addBusy(setBusyFileIds, node.id);
    try {
      const { url } = await api.files.downloadUrl(node.id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "下载失败");
    } finally {
      removeBusy(setBusyFileIds, node.id);
    }
  }

  async function removeFile(node: FileNode) {
    if (busyFileIds.has(node.id)) return;
    const hint =
      node.type === "folder" ? "文件夹内的会话将回到根目录。" : "";
    if (!window.confirm(`删除「${node.name}」？${hint}`)) return;
    addBusy(setBusyFileIds, node.id);
    try {
      await api.files.remove(node.id);
      await refreshFiles();
      // 删除文件夹时其中会话已回到根目录（DB SET NULL），刷新一次本地列表保持一致。
      if (node.type === "folder") await refreshSessions();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      removeBusy(setBusyFileIds, node.id);
    }
  }

  const activePath = useMemo(() => {
    if (!activeSession?.parentId) return [];
    return folderPath(buildTreeIndexes(files, sessions), activeSession.parentId);
  }, [activeSession, files, sessions]);

  const usageTotal = usage.inputTokens + usage.outputTokens;

  return (
    <div className="flex h-screen overflow-hidden bg-white">
      {/* 左侧栏 */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-100 bg-brand-50/40">
        <div className="px-5 py-5">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-lg font-semibold text-ink-900">ZAgent</h1>
              <p className="text-xs text-slate-500">你的个人 AI Agent 工作台</p>
            </div>
            <button
              onClick={() => openSettings("agents")}
              className="text-xs text-slate-400 hover:text-brand-600"
              title="Agent 设置"
            >
              ⚙ Agent 设置
            </button>
          </div>
          {workspace && (
            <button
              onClick={() => openSettings("workspace")}
              className="mt-2 block text-[11px] text-slate-400 hover:text-brand-600"
              title="查看工作区存储"
            >
              {formatBytes(workspace.usedBytes)} / {formatBytes(workspace.quotaBytes)}
            </button>
          )}
        </div>

        {/* 目录树：新建入口只在树节点上（根目录行 / 文件夹行悬停），无单独头栏 */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-slate-100">
          <WorkspaceTree
            nodes={files}
            sessions={sessions}
            activeSessionId={activeSessionId}
            expandedIds={expandedIds}
            onToggleExpanded={toggleExpanded}
            onSelectSession={selectSession}
            onDeleteSession={(session) => void deleteSession(session)}
            onMoveSession={(sessionId, input) => void moveSession(sessionId, input)}
            onMoveFile={(node, parentId) => void moveFile(node, parentId)}
            onCreateFolder={openCreateFolder}
            onCreateSession={openCreateSession}
            onDownloadFile={(node) => void download(node)}
            onDeleteFile={(node) => void removeFile(node)}
            loading={booting}
            busySessionIds={busySessionIds}
            movingSessionId={movingSessionId}
            busyFileIds={busyFileIds}
          />
        </div>
      </aside>

      {/* 聊天区 */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-3">
          <div>
            {activePath.length > 0 && (
              <p className="text-[11px] text-slate-400">
                {activePath.map((node) => node.name).join(" / ")} /
              </p>
            )}
            <h2 className="max-w-md truncate text-sm font-medium text-ink-900">
              {activeSession?.title ?? "新会话"}
            </h2>
            <p className="text-xs text-slate-400">
              {mode === "plan" ? "plan mode · 只读规划" : "execute mode · 可写执行"}
              {connected ? " · 已连接" : ""}
            </p>
          </div>
        </header>

        {notice && (
          <div className="border-b border-amber-100 bg-amber-50 px-6 py-2 text-xs text-amber-700">
            {notice}
            <button className="ml-2 underline" onClick={() => setNotice(null)}>
              关闭
            </button>
          </div>
        )}

        <section className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          {booting ? (
            <PanelLoading text="正在加载工作区…" />
          ) : loadingTranscript && items.length === 0 ? (
            <PanelLoading text="正在加载会话记录…" />
          ) : items.length === 0 ? (
            <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-100 text-xl">
                🤖
              </div>
              <h3 className="text-lg font-medium text-ink-900">开始和 ZAgent 对话</h3>
              <p className="mt-2 text-sm text-slate-500">
                上传文件、配置 Skill 与 MCP，或直接告诉我想做什么。
              </p>
              <div className="mt-6 grid w-full gap-2 text-left text-sm">
                {["帮我总结这个仓库最近的 PR", "把这份 PDF 的要点整理成表格"].map((example) => (
                  <button
                    key={example}
                    onClick={() => setInput(example)}
                    className="rounded-lg border border-slate-100 bg-brand-50 px-3 py-2 text-slate-600 hover:border-brand-200"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {items.map((item) => {
                if (item.kind === "user") {
                  return (
                    <div key={item.id} className="flex justify-end">
                      <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-brand-100 px-4 py-2 text-sm text-ink-900">
                        {item.steered && (
                          <div className="mb-1">
                            <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">
                              引导
                            </span>
                          </div>
                        )}
                        {item.text && <p className="whitespace-pre-wrap">{item.text}</p>}
                        {item.attachments.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-end gap-2">
                            {item.attachments.map((att, attIndex) => {
                              if (att.kind === "image" && att.previewUrl) {
                                return (
                                  <a
                                    key={`${att.fileId}-${attIndex}`}
                                    href={att.previewUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={att.name}
                                    className="inline-block"
                                  >
                                    <img
                                      src={att.previewUrl}
                                      alt={att.name}
                                      className="h-24 w-24 rounded-lg border border-white/60 object-cover"
                                    />
                                  </a>
                                );
                              }
                              const parts = splitFileName(att.name);
                              return (
                                <span
                                  key={`${att.fileId}-${attIndex}`}
                                  title={att.name}
                                  className="inline-flex max-w-56 items-center gap-1.5 rounded-lg bg-white/70 px-2 py-1 text-[11px] text-slate-600"
                                >
                                  <span aria-hidden="true">📄</span>
                                  <span className="truncate">{parts.base}</span>
                                  {parts.ext && (
                                    <span className="shrink-0 rounded bg-brand-100 px-1 py-px text-[10px] font-medium text-brand-700">
                                      {parts.ext}
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (item.kind === "assistant") {
                  return (
                    <div key={item.id} className="flex justify-start">
                      <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-slate-100 bg-white px-4 py-2 text-sm leading-relaxed text-slate-700 shadow-sm">
                        <p className="whitespace-pre-wrap">{item.text}</p>
                      </div>
                    </div>
                  );
                }

                if (item.kind === "tool") {
                  return (
                    <div key={item.id} className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                          {item.done ? (
                            item.ok ? "✓" : "✕"
                          ) : (
                            <Spinner className="h-3 w-3 text-brand-600" />
                          )}{" "}
                          {item.name}
                        </span>
                        {item.done && (
                          <span className="text-slate-400">{item.durationMs ?? 0} ms</span>
                        )}
                      </div>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-slate-500">
                        {JSON.stringify(item.done ? item.output : item.input, null, 2)}
                      </pre>
                    </div>
                  );
                }

                if (item.kind === "a2ui") {
                  return (
                    <A2UISurfaceList
                      key={item.id}
                      messages={item.messages}
                      onAction={(action) => void sendA2UIAction(action)}
                    />
                  );
                }

                if (item.kind === "note") {
                  return (
                    <div key={item.id} className="text-center text-[11px] text-slate-400">
                      — {item.text} —
                    </div>
                  );
                }

                return (
                  <div key={item.id} className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-600">
                    {item.text}
                  </div>
                );
              })}
              {showPending && (
                <div className="flex justify-start" aria-live="polite">
                  <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-slate-100 bg-white px-4 py-2.5 text-sm text-slate-500 shadow-sm">
                    <span className="flex items-center gap-1" aria-hidden="true">
                      {[0, 1, 2].map((index) => (
                        <span
                          key={index}
                          className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand-500"
                          style={{ animationDelay: `${index * 150}ms` }}
                        />
                      ))}
                    </span>
                    <span>
                      {pendingLabel}
                      {pendingElapsed >= 1 ? ` · 已等待 ${pendingElapsed}s` : ""}
                    </span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </section>

        <footer className="border-t border-slate-100 p-4">
          <div className="mx-auto max-w-3xl">
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((attachment) => {
                  const parts = splitFileName(attachment.name);
                  if (attachment.kind === "image" && attachment.previewUrl) {
                    return (
                      <span key={attachment.fileId} className="relative inline-flex flex-col gap-1">
                        <span className="relative inline-block">
                          <img
                            src={attachment.previewUrl}
                            alt={attachment.name}
                            title={attachment.name}
                            className="h-16 w-16 rounded-lg border border-slate-200 object-cover"
                          />
                          <button
                            type="button"
                            aria-label={`移除 ${attachment.name}`}
                            title="移除附件"
                            disabled={uploading}
                            onClick={() => removeAttachment(attachment)}
                            className="absolute -right-1.5 -top-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-slate-700 text-[11px] leading-none text-white shadow-sm transition hover:bg-red-500 disabled:opacity-50"
                          >
                            ×
                          </button>
                        </span>
                        <span className="flex max-w-16 items-center gap-1 text-[10px] text-slate-400">
                          <span className="truncate">{parts.base}</span>
                          {parts.ext && <span className="shrink-0 font-medium text-brand-600">{parts.ext}</span>}
                        </span>
                      </span>
                    );
                  }
                  return (
                    <span
                      key={attachment.fileId}
                      className="flex items-center gap-1.5 rounded-lg bg-brand-50 py-1.5 pl-2.5 pr-1.5 text-xs text-slate-600"
                      title={attachment.name}
                    >
                      <span aria-hidden="true">📄</span>
                      <span className="max-w-44 truncate">{parts.base}</span>
                      {parts.ext && (
                        <span className="shrink-0 rounded bg-white px-1 py-px text-[10px] font-semibold text-brand-700 ring-1 ring-brand-100">
                          {parts.ext}
                        </span>
                      )}
                      {attachment.size !== undefined && (
                        <span className="shrink-0 text-[10px] text-slate-400">{formatBytes(attachment.size)}</span>
                      )}
                      <button
                        type="button"
                        aria-label={`移除 ${attachment.name}`}
                        title="移除附件"
                        disabled={uploading}
                        onClick={() => removeAttachment(attachment)}
                        className="shrink-0 rounded px-1 text-slate-400 transition hover:text-red-500 disabled:opacity-50"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
              <div className="flex items-end gap-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center rounded-xl px-2 py-2 text-lg text-slate-400 hover:text-brand-600 disabled:opacity-60"
                  title={uploading ? "上传附件中…" : "添加附件"}
                  disabled={uploading}
                >
                  {uploading ? <Spinner className="h-4 w-4 text-brand-600" /> : "＋"}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => void onPickFiles(event.target.files)}
                />
                <textarea
                  rows={1}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onPaste={onPasteClipboard}
                  onKeyDown={(event) => {
                    // 输入法组合期（中文选词）的回车只确认候选词，不能当发送键：
                    // 否则会先把未上屏文本发出去并清空，随后上屏字符又写回输入框，看起来像“发送后没清空”。
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing &&
                      event.keyCode !== 229
                    ) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={
                    running ? "输入消息引导当前运行，Shift + Enter 换行" : "输入消息，Shift + Enter 换行"
                  }
                  className="max-h-40 min-h-9 flex-1 resize-none px-2 py-1 text-sm outline-none"
                />
                {running && (
                  <button
                    onClick={() => void abort()}
                    disabled={aborting}
                    title="停止当前运行"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-sm text-red-600 disabled:opacity-50"
                  >
                    {aborting ? (
                      <Spinner className="h-3.5 w-3.5" />
                    ) : (
                      <span className="h-2.5 w-2.5 rounded-[2px] bg-current" aria-hidden="true" />
                    )}
                    {aborting ? "停止中" : "停止"}
                  </button>
                )}
                <button
                  onClick={() => void send()}
                  disabled={uploading || (!input.trim() && attachments.length === 0)}
                  title={running ? "引导正在运行的 Agent" : "发送"}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm text-white disabled:opacity-50"
                >
                  {uploading && <Spinner />}
                  {uploading ? "上传中" : running ? "引导" : "发送"}
                </button>
              </div>

              {/* 模式选择：Plan（只读规划）/ Execute（可写执行），随消息一起提交 */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-1 pt-2">
                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label="对话模式"
                    className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]"
                  >
                    {(["plan", "execute"] as const).map((value) => (
                      <button
                        key={value}
                        onClick={() => void switchMode(value)}
                        disabled={modeBusy}
                        aria-pressed={mode === value}
                        title={
                          value === "plan"
                            ? "只读规划：不写文件、不执行副作用工具"
                            : "可写执行：允许写文件与调用副作用工具"
                        }
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition disabled:opacity-60 ${
                          mode === value
                            ? "bg-white font-medium text-brand-700 shadow-sm"
                            : "text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        {modeBusy && mode === value && <Spinner className="h-3 w-3" />}
                        {value === "plan" ? "Plan · 规划" : "Execute · 执行"}
                      </button>
                    ))}
                  </div>
                  <span className="hidden text-[11px] text-slate-400 sm:inline">
                    {mode === "plan" ? "只读规划，不会修改文件" : "可写执行"}
                  </span>
                </div>
                <span className="text-[11px] text-slate-400">图片 / PDF / Word 附件 · 可粘贴图片 · A2UI 交互</span>
              </div>
            </div>
          </div>
        </footer>
      </main>

      {/* 右侧栏 */}
      <aside className="hidden w-64 shrink-0 flex-col border-l border-slate-100 bg-white lg:flex">
        <div className="border-b border-slate-100 px-4 py-3 text-xs font-medium text-slate-500">
          计划任务
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {todos.length === 0 ? (
            <p className="text-sm text-slate-400">暂无任务</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {todos.map((todo) => (
                <li key={todo.id} className="flex items-start gap-2">
                  <span className="mt-0.5 text-xs">
                    {todo.status === "done"
                      ? "✅"
                      : todo.status === "in_progress"
                        ? "⏳"
                        : todo.status === "blocked"
                          ? "⛔"
                          : "⬜"}
                  </span>
                  <span className={todo.status === "done" ? "text-slate-400 line-through" : "text-slate-600"}>
                    {todo.title}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <div className="flex items-center justify-between">
            <span>Token 消耗</span>
            <span className="text-slate-700">{usageTotal.toLocaleString()}</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span>输入 / 输出</span>
            <span className="text-slate-500">
              {usage.inputTokens.toLocaleString()} / {usage.outputTokens.toLocaleString()}
            </span>
          </div>
          {usage.costUsd ? (
            <div className="mt-1 flex items-center justify-between">
              <span>成本</span>
              <span className="text-slate-500">${usage.costUsd.toFixed(4)}</span>
            </div>
          ) : null}
        </div>
      </aside>

      <NamePromptDialog
        open={namePrompt !== null}
        title={namePrompt?.kind === "folder" ? "新建文件夹" : "新建会话"}
        label={namePrompt?.kind === "folder" ? "文件夹名称" : "会话名称"}
        placeholder={namePrompt?.kind === "folder" ? "例如：项目资料" : "新会话（留空使用默认名称）"}
        allowEmpty={namePrompt?.kind === "session"}
        submitting={nameSubmitting}
        onCancel={() => setNamePrompt(null)}
        onSubmit={(name) => void submitNamePrompt(name)}
      />
      <SettingsDialog
        open={settingsOpen}
        initialSection={settingsSection}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
