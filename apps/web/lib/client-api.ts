"use client";

import type { SkillManifest } from "@zagent/shared/skill";
import type {
  AgentConfig,
  FileNode,
  McpServer,
  Session,
  Skill,
  TranscriptItem,
  Workspace,
} from "@zagent/shared/types";
import type { ModelCatalog, ModelLoginSessionSnapshot } from "@/lib/model-auth";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
    credentials: "same-origin",
    cache: "no-store",
  });

  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(error?.code ?? "internal_error", error?.message ?? response.statusText, response.status);
  }
  return body as T;
}

export const api = {
  me: () => request<{ id: string; email: string | null; displayName: string | null; role: string }>("/api/me"),
  workspace: () => request<Workspace>("/api/workspaces/current"),
  ensureWorkspace: () => request<Workspace>("/api/workspaces/ensure", { method: "POST" }),
  agentToken: () =>
    request<{ token: string; workspaceId: string; streamUrl: string; expiresAt: string }>(
      "/api/agent-token",
    ),

  connectors: {
    list: () =>
      request<{
        items: Array<{
          provider: "github" | "feishu";
          keyHint: string | null;
          scopes: string[];
          expiresAt: string | null;
          status: string;
          updatedAt: string;
        }>;
      }>("/api/connectors"),
    /** 手动 Token 配置：服务端先向服务商验一次（GitHub /user、飞书云盘列表），通过才加密保存。 */
    saveToken: (provider: "github" | "feishu", token: string) =>
      request<{ ok: true; provider: "github" | "feishu"; keyHint: string; accountLabel: string | null }>(
        `/api/connectors/${provider}/token`,
        { method: "POST", body: JSON.stringify({ token }) },
      ),
    disconnect: (provider: "github" | "feishu") =>
      request<{ ok: true }>(`/api/connectors/${provider}`, { method: "DELETE" }),
  },

  modelAuth: {
    catalog: () => request<ModelCatalog>("/api/model-auth/catalog"),
    saveApiKey: (input: {
      provider: string;
      apiKey: string;
      env?: Record<string, string>;
    }) =>
      request<{ provider: string; credential: ModelCatalog["providers"][number]["credential"] }>(
        "/api/model-auth/apikey",
        { method: "POST", body: JSON.stringify(input) },
      ),
    logout: (provider: string) =>
      request<{ ok: true }>("/api/model-auth/logout", {
        method: "POST",
        body: JSON.stringify({ provider }),
      }),
    oauthStart: (provider: string) =>
      request<ModelLoginSessionSnapshot>("/api/model-auth/oauth/start", {
        method: "POST",
        body: JSON.stringify({ provider }),
      }),
    oauthStatus: (sessionId: string) =>
      request<ModelLoginSessionSnapshot>(
        `/api/model-auth/oauth/status?sessionId=${encodeURIComponent(sessionId)}`,
      ),
    oauthAnswer: (sessionId: string, promptId: string, value: string) =>
      request<ModelLoginSessionSnapshot>("/api/model-auth/oauth/answer", {
        method: "POST",
        body: JSON.stringify({ sessionId, promptId, value }),
      }),
    oauthCancel: (sessionId: string) =>
      request<ModelLoginSessionSnapshot>("/api/model-auth/oauth/cancel", {
        method: "POST",
        body: JSON.stringify({ sessionId }),
      }),
  },

  dev: {
    runs: () =>
      request<{
        items: Array<{
          runId: string;
          sessionId: string;
          startedAt: string;
          endedAt?: string;
          status?: string;
          usage?: { inputTokens: number; outputTokens: number; costUsd: number };
        }>;
      }>("/api/dev/runs"),
    run: (runId: string) =>
      request<{
        runId: string;
        sessionId: string;
        startedAt: string;
        endedAt?: string;
        status?: string;
        usage?: { inputTokens: number; outputTokens: number; costUsd: number };
        events: Array<{ type: string; seq: number; ts: string; data: unknown }>;
      }>(`/api/dev/runs/${encodeURIComponent(runId)}`),
  },

  skills: {
    list: () => request<{ items: Skill[] }>("/api/skills"),
    create: (input: {
      name: string;
      description?: string;
      manifest: SkillManifest;
      enabled?: boolean;
    }) => request<Skill>("/api/skills", { method: "POST", body: JSON.stringify(input) }),
    update: (
      id: string,
      input: Partial<{
        name: string;
        description: string | null;
        manifest: SkillManifest;
        enabled: boolean;
      }>,
    ) => request<Skill>(`/api/skills/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ ok: true }>(`/api/skills/${id}`, { method: "DELETE" }),
  },

  mcp: {
    list: () => request<{ items: McpServer[] }>("/api/mcp"),
    create: (input: {
      name: string;
      transport: "http" | "sse";
      endpoint: string;
      headers?: Record<string, string>;
      enabled?: boolean;
    }) => request<McpServer>("/api/mcp", { method: "POST", body: JSON.stringify(input) }),
    update: (
      id: string,
      input: Partial<{
        name: string;
        transport: "http" | "sse";
        endpoint: string;
        headers: Record<string, string> | null;
        enabled: boolean;
      }>,
    ) => request<McpServer>(`/api/mcp/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ ok: true }>(`/api/mcp/${id}`, { method: "DELETE" }),
  },

  agents: {
    list: () => request<{ items: AgentConfig[] }>("/api/agents"),
    create: (input: {
      name: string;
      model?: string | null;
      systemPrompt?: string | null;
      toolNames?: string[];
      skillIds?: string[];
      mcpIds?: string[];
    }) => request<AgentConfig>("/api/agents", { method: "POST", body: JSON.stringify(input) }),
    update: (
      id: string,
      input: Partial<{
        name: string;
        model: string | null;
        systemPrompt: string | null;
        toolNames: string[];
        skillIds: string[];
        mcpIds: string[];
      }>,
    ) => request<AgentConfig>(`/api/agents/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ ok: true }>(`/api/agents/${id}`, { method: "DELETE" }),
  },

  sessions: {
    list: () => request<{ items: Session[] }>("/api/sessions?limit=500"),
    create: (input: {
      title?: string;
      mode?: "plan" | "execute";
      parentId?: string | null;
      beforeId?: string | null;
      afterId?: string | null;
    }) => request<Session>("/api/sessions", { method: "POST", body: JSON.stringify(input) }),
    update: (
      id: string,
      input: Partial<Pick<Session, "title" | "mode" | "archived">> & {
        parentId?: string | null;
        beforeId?: string | null;
        afterId?: string | null;
      },
    ) => request<Session>(`/api/sessions/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    /** 拖拽移动/排序：落点由目标文件夹 + 邻居会话锚点描述（都不传 = 追加到目标文件夹末尾）。 */
    move: (
      id: string,
      input: { parentId: string | null; beforeId?: string | null; afterId?: string | null },
    ) => request<Session>(`/api/sessions/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ ok: true }>(`/api/sessions/${id}`, { method: "DELETE" }),
    transcript: (id: string) =>
      request<{ items: TranscriptItem[] }>(`/api/sessions/${id}/transcript`),
  },

  files: {
    list: (parentId?: string | null) =>
      request<{ items: FileNode[] }>(
        `/api/files${parentId ? `?parentId=${encodeURIComponent(parentId)}` : ""}`,
      ),
    /** 一次拉取整棵目录树（文件夹 + 文件），供统一树 UI 使用。 */
    listAll: () => request<{ items: FileNode[] }>("/api/files?all=1"),
    createFolder: (input: { name: string; parentId: string | null }) =>
      request<FileNode>("/api/files/folders", { method: "POST", body: JSON.stringify(input) }),
    uploadUrl: (input: { name: string; mime: string; size: number; parentId: string | null }) =>
      request<{ fileId: string; r2Key: string; uploadUrl: string; expiresIn: number }>(
        "/api/files/upload-url",
        { method: "POST", body: JSON.stringify(input) },
      ),
    register: (input: {
      fileId: string;
      r2Key: string;
      name: string;
      mime: string;
      size: number;
      parentId: string | null;
    }) => request<FileNode>("/api/files", { method: "POST", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ ok: true }>(`/api/files/${id}`, { method: "DELETE" }),
    rename: (id: string, name: string) =>
      request<FileNode>(`/api/files/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    /** 拖拽移动文件 / 文件夹到其它父目录（非空文件夹由服务端拒绝，前端友好提示）。 */
    move: (id: string, parentId: string | null) =>
      request<FileNode>(`/api/files/${id}`, { method: "PATCH", body: JSON.stringify({ parentId }) }),
    downloadUrl: (id: string) =>
      request<{ url: string; name: string; mime: string | null }>(`/api/files/${id}/download-url`),
  },
};

/** 上传单个文件到 R2 并登记元数据。 */
export async function uploadFile(file: File, parentId: string | null = null): Promise<FileNode> {
  const plan = await api.files.uploadUrl({
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    parentId,
  });

  const put = await fetch(plan.uploadUrl, {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!put.ok) {
    throw new ApiError("storage_error", `R2 upload failed: ${put.status}`, put.status);
  }

  return api.files.register({
    fileId: plan.fileId,
    r2Key: plan.r2Key,
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    parentId,
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
