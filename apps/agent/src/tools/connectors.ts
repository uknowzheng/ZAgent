/**
 * 第三方 Connector 工具（GitHub / 飞书，只读）。
 *
 * token 由 connector-connections 从 `oauth_connections` 解密取得（用户手动粘贴的 Token），
 * 本文件只负责调外部 API 并把结果收敛成模型可读的摘要；access token 绝不出现在
 * 工具输出 / details 里。飞书文件 token 是文档标识符（可引用），不是凭据，可回显。
 */
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import { fetchProviderJson, type ConnectorProviderId } from "../connector-connections.js";

const MAX_DOCUMENT_CHARS = 20_000;

function requireWorkspace(runtime: AgentRuntimeContext): string {
  if (!runtime.workspaceId) throw new Error("workspace context not ready");
  return runtime.workspaceId;
}

function textResult(text: string, details?: unknown) {
  return {
    output: [{ type: "text" as const, text }],
    ...(details === undefined ? {} : { details: details as never }),
  };
}

function errorResult(text: string) {
  return {
    output: [{ type: "text" as const, text }],
    isError: true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 飞书 OpenAPI 响应统一包一层 `{ code, data: {...} }`，工具层先拆包。 */
function unwrapFeishuData(payload: unknown): Record<string, unknown> {
  if (isRecord(payload) && isRecord(payload.data)) return payload.data;
  return isRecord(payload) ? payload : {};
}

export function clampPageSize(value: number | undefined, fallback = 30, max = 100): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(value)));
}

/** 校验 "owner/repo" 形式并拆段，避免把任意路径拼进 GitHub API URL。 */
export function parseRepoFullName(fullName: string): { owner: string; repo: string } {
  const parts = fullName.trim().split("/").filter(Boolean);
  const valid = /^[A-Za-z0-9_.-]+$/;
  if (parts.length !== 2 || !parts.every((part) => valid.test(part) && part !== "." && part !== "..")) {
    throw new Error(`invalid repo (expected "owner/repo"): ${fullName}`);
  }
  return { owner: parts[0]!, repo: parts[1]! };
}

export function truncateText(text: string, max = MAX_DOCUMENT_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}\n\n…(truncated, ${text.length} chars total)` : text;
}

function repoUrl(fullName: { owner: string; repo: string }): string {
  return `https://api.github.com/repos/${encodeURIComponent(fullName.owner)}/${encodeURIComponent(fullName.repo)}`;
}

export function createConnectorsExtension(env: Env, runtime: AgentRuntimeContext) {
  const call = (provider: ConnectorProviderId, url: string) =>
    fetchProviderJson(env, requireWorkspace(runtime), provider, url);

  // ---------------- GitHub ----------------

  const githubMe = defineTool({
    name: "connector.github.me",
    description:
      "Show the connected GitHub account (login, name, email). Uses the user's saved GitHub Token; fails with re-paste guidance if not configured.",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      try {
        const payload = await call("github", "https://api.github.com/user");
        const user = isRecord(payload) ? payload : {};
        const details = {
          login: asString(user.login),
          name: asString(user.name),
          email: asString(user.email),
          htmlUrl: asString(user.html_url),
          company: asString(user.company),
          publicRepos: asNumber(user.public_repos),
        };
        const text = [
          `GitHub: ${details.login ?? "(unknown)"}`,
          details.name ? `Name: ${details.name}` : undefined,
          details.email ? `Email: ${details.email}` : undefined,
          details.htmlUrl ? `URL: ${details.htmlUrl}` : undefined,
        ]
          .filter(Boolean)
          .join("\n");
        return textResult(text, details);
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.github.me failed");
      }
    },
  });

  const githubListRepos = defineTool({
    name: "connector.github.list_repos",
    description: "List repositories accessible to the connected GitHub account, most recently updated first.",
    parameters: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["owner", "member", "all"],
          description: "Repository ownership filter (default all).",
        },
        perPage: { type: "number", description: "How many repos to return (1-100, default 30)." },
      },
    },
    execute: async (args: { type?: "owner" | "member" | "all"; perPage?: number }) => {
      try {
        const type = args.type ?? "all";
        const perPage = clampPageSize(args.perPage);
        const payload = await call(
          "github",
          `https://api.github.com/user/repos?type=${type}&sort=updated&direction=desc&per_page=${perPage}`,
        );
        const repos = Array.isArray(payload) ? payload.filter(isRecord) : [];
        const details = repos.map((repo) => ({
          fullName: asString(repo.full_name),
          description: asString(repo.description),
          private: repo.private === true,
          language: asString(repo.language),
          stars: asNumber(repo.stargazers_count),
          forks: asNumber(repo.forks_count),
          updatedAt: asString(repo.updated_at),
          htmlUrl: asString(repo.html_url),
        }));
        const lines = details.map(
          (repo) =>
            `${repo.fullName ?? "(repo)"}${repo.private ? " [private]" : ""}` +
            `${repo.description ? ` — ${repo.description}` : ""}` +
            `${repo.language ? ` (${repo.language}, ★${repo.stars ?? 0})` : ""}`,
        );
        return textResult(lines.join("\n") || "(no repositories)", { repos: details });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.github.list_repos failed");
      }
    },
  });

  const githubGetRepo = defineTool({
    name: "connector.github.get_repo",
    description: "Read details of one GitHub repository given as \"owner/repo\".",
    parameters: {
      type: "object",
      properties: {
        fullName: { type: "string", description: 'Repository full name, e.g. "octocat/hello-world".' },
      },
      required: ["fullName"],
    },
    execute: async (args: { fullName: string }) => {
      try {
        const parsed = parseRepoFullName(args.fullName);
        const payload = await call("github", repoUrl(parsed));
        const repo = isRecord(payload) ? payload : {};
        const details = {
          fullName: asString(repo.full_name) ?? `${parsed.owner}/${parsed.repo}`,
          description: asString(repo.description),
          private: repo.private === true,
          language: asString(repo.language),
          stars: asNumber(repo.stargazers_count),
          forks: asNumber(repo.forks_count),
          openIssues: asNumber(repo.open_issues_count),
          defaultBranch: asString(repo.default_branch),
          updatedAt: asString(repo.updated_at),
          htmlUrl: asString(repo.html_url),
        };
        return textResult(
          [
            `${details.fullName}${details.private ? " [private]" : ""}`,
            details.description ? `Description: ${details.description}` : undefined,
            `Language: ${details.language ?? "-"} · ★${details.stars ?? 0} · forks ${details.forks ?? 0} · open issues ${details.openIssues ?? 0}`,
            details.htmlUrl ? `URL: ${details.htmlUrl}` : undefined,
          ]
            .filter(Boolean)
            .join("\n"),
          details,
        );
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.github.get_repo failed");
      }
    },
  });

  const githubListIssues = defineTool({
    name: "connector.github.list_issues",
    description: "List issues (and pull requests) of a GitHub repository given as \"owner/repo\".",
    parameters: {
      type: "object",
      properties: {
        fullName: { type: "string", description: 'Repository full name, e.g. "octocat/hello-world".' },
        state: { type: "string", enum: ["open", "closed", "all"], description: "Issue state filter (default open)." },
        perPage: { type: "number", description: "How many issues to return (1-100, default 30)." },
      },
      required: ["fullName"],
    },
    execute: async (args: { fullName: string; state?: "open" | "closed" | "all"; perPage?: number }) => {
      try {
        const parsed = parseRepoFullName(args.fullName);
        const state = args.state ?? "open";
        const perPage = clampPageSize(args.perPage);
        const payload = await call(
          "github",
          `${repoUrl(parsed)}/issues?state=${state}&sort=updated&direction=desc&per_page=${perPage}`,
        );
        const issues = Array.isArray(payload) ? payload.filter(isRecord) : [];
        const details = issues.map((issue) => ({
          number: asNumber(issue.number),
          title: asString(issue.title),
          state: asString(issue.state),
          isPullRequest: isRecord(issue.pull_request),
          author: asString(issue.user && isRecord(issue.user) ? issue.user.login : undefined),
          labels: Array.isArray(issue.labels)
            ? issue.labels
                .map((label) => (isRecord(label) ? asString(label.name) : undefined))
                .filter((name): name is string => Boolean(name))
            : [],
          updatedAt: asString(issue.updated_at),
          htmlUrl: asString(issue.html_url),
        }));
        const lines = details.map(
          (issue) =>
            `#${issue.number ?? "?"} ${issue.isPullRequest ? "[PR] " : ""}${issue.title ?? "(untitled)"}` +
            `${issue.author ? ` (@${issue.author})` : ""}` +
            `${issue.labels.length ? ` labels: ${issue.labels.join(", ")}` : ""}`,
        );
        return textResult(lines.join("\n") || "(no issues)", { issues: details });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.github.list_issues failed");
      }
    },
  });

  // ---------------- 飞书 ----------------

  const feishuMe = defineTool({
    name: "connector.feishu.me",
    description:
      "Show the connected Feishu account (name, email, open id). Uses the user's saved Feishu Token; fails with re-paste guidance if not configured.",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      try {
        const payload = await call("feishu", "https://open.feishu.cn/open-apis/authen/v1/user_info");
        const user = unwrapFeishuData(payload);
        const details = {
          name: asString(user.name),
          email: asString(user.email),
          openId: asString(user.open_id),
          tenantKey: asString(user.tenant_key),
          avatarUrl: asString(user.avatar_url),
        };
        const text = [
          details.name ? `飞书账号：${details.name}` : "飞书账号：(unknown)",
          details.email ? `Email: ${details.email}` : undefined,
          details.openId ? `open_id: ${details.openId}` : undefined,
        ]
          .filter(Boolean)
          .join("\n");
        return textResult(text, details);
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.feishu.me failed");
      }
    },
  });

  const feishuListDriveFiles = defineTool({
    name: "connector.feishu.list_drive_files",
    description:
      "List files in the connected Feishu user's Drive root folder, or in a folder given by folderToken. Returns document tokens that connector.feishu.get_document can read.",
    parameters: {
      type: "object",
      properties: {
        folderToken: { type: "string", description: "Optional Drive folder token; omit for the root folder." },
        pageSize: { type: "number", description: "How many files to return (default 50)." },
      },
    },
    execute: async (args: { folderToken?: string; pageSize?: number }) => {
      try {
        const pageSize = clampPageSize(args.pageSize, 50, 200);
        const params = new URLSearchParams({ page_size: String(pageSize), order_by: "EditedTime", direction: "DESC" });
        const folderToken = args.folderToken?.trim();
        if (folderToken) params.set("folder_token", folderToken);
        const payload = await call("feishu", `https://open.feishu.cn/open-apis/drive/v1/files?${params.toString()}`);
        const data = unwrapFeishuData(payload);
        const files = Array.isArray(data.files) ? data.files.filter(isRecord) : [];
        const details = files.map((file) => ({
          name: asString(file.name),
          type: asString(file.type),
          token: asString(file.token),
          url: asString(file.url),
          createdTime: asString(file.created_time),
          modifiedTime: asString(file.modified_time),
        }));
        const lines = details.map(
          (file) => `${file.type ?? "file"} ${file.name ?? "(unnamed)"}${file.token ? ` [token: ${file.token}]` : ""}`,
        );
        return textResult(lines.join("\n") || "(empty folder)", { files: details });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.feishu.list_drive_files failed");
      }
    },
  });

  const feishuGetDocument = defineTool({
    name: "connector.feishu.get_document",
    description:
      "Read a Feishu docx document's plain text by documentId (the token from connector.feishu.list_drive_files). Long documents are truncated.",
    parameters: {
      type: "object",
      properties: {
        documentId: { type: "string", description: "Feishu docx document id / token." },
      },
      required: ["documentId"],
    },
    execute: async (args: { documentId: string }) => {
      try {
        const documentId = args.documentId.trim();
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(documentId)) {
          return errorResult(`invalid documentId: ${args.documentId}`);
        }
        const payload = await call(
          "feishu",
          `https://open.feishu.cn/open-apis/docx/v1/documents/${encodeURIComponent(documentId)}/raw_content`,
        );
        const data = unwrapFeishuData(payload);
        const content = asString(data.content) ?? "";
        if (!content) return errorResult("document has no readable text content (only docx documents are supported)");
        const text = truncateText(content);
        return textResult(text, { documentId, truncated: text.length < content.length });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "connector.feishu.get_document failed");
      }
    },
  });

  return defineExtension({
    name: "connectors",
    tools: [
      githubMe,
      githubListRepos,
      githubGetRepo,
      githubListIssues,
      feishuMe,
      feishuListDriveFiles,
      feishuGetDocument,
    ],
  });
}
