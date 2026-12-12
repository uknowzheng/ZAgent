export type SessionMode = "plan" | "execute";
export type AgentKind = "main" | "sub";
export type FileKind = "file" | "folder";
export type McpTransport = "http" | "sse";
export type ConnectorProvider = "github" | "feishu";
export type ConnectorStatus = "active" | "expired" | "revoked";
export type MemberRole = "user" | "dev";

export interface Profile {
  id: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  role: MemberRole;
  createdAt: string;
}

export interface Workspace {
  id: string;
  ownerId: string;
  name: string;
  quotaBytes: number;
  usedBytes: number;
  createdAt: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  /** 所在文件夹 id（files 表中 folder 行）；null = 根目录。 */
  parentId: string | null;
  /** 同一文件夹内的手动排序值（越小越靠前）；间隔取中点实现拖拽排序。 */
  sortOrder: number;
  title: string;
  mode: SessionMode;
  piConversationId: string | null;
  archived: boolean;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface FileNode {
  id: string;
  workspaceId: string;
  parentId: string | null;
  type: FileKind;
  name: string;
  mime: string | null;
  sizeBytes: number;
  r2Key: string | null;
  depth: number;
  createdAt: string;
}

export interface SkillInput {
  type: "string" | "number" | "boolean" | "json";
  required?: boolean;
  default?: unknown;
  description?: string;
}

export interface Skill {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  manifest: unknown;
  enabled: boolean;
  createdAt: string;
}

export interface McpServer {
  id: string;
  workspaceId: string;
  name: string;
  transport: McpTransport;
  endpoint: string;
  enabled: boolean;
  /** 是否配置了请求头（明文不回传，只告诉前端有无）。 */
  hasHeaders?: boolean;
  createdAt: string;
}

export interface AgentConfig {
  id: string;
  workspaceId: string;
  kind: AgentKind;
  name: string;
  model: string | null;
  systemPrompt: string | null;
  toolNames: string[];
  skillIds: string[];
  mcpIds: string[];
  createdAt: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  costUsd?: number;
}

/** A2UI v1.0 wire message（createSurface / updateComponents / updateDataModel）。 */
export interface A2UIWireMessage {
  version: string;
  createSurface?: {
    surfaceId: string;
    catalogId: string;
  };
  updateComponents?: {
    surfaceId: string;
    components: unknown[];
  };
  updateDataModel?: {
    surfaceId: string;
    path: string;
    value: unknown;
  };
}

export interface TranscriptAttachment {
  fileId: string;
  name?: string;
  kind: "image" | "file";
}

/** 会话记录回放：由 Agent DO 从 pi-durable transcript 映射而来。 */
export type TranscriptItem =
  | {
      id: string;
      kind: "user";
      text: string;
      attachments?: TranscriptAttachment[];
    }
  | {
      id: string;
      kind: "assistant";
      text: string;
      toolCalls?: Array<{ id: string; name: string; input: unknown }>;
    }
  | {
      id: string;
      kind: "tool";
      callId: string;
      name: string;
      output: unknown;
      ok: boolean;
    }
  | { id: string; kind: "a2ui"; messages: A2UIWireMessage[] }
  | { id: string; kind: "note"; text: string };

export interface Todo {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "done" | "blocked";
  sort: number;
}
