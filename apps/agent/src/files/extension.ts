/**
 * Agent 侧文件工具。
 *
 * 文件对象存 R2，元数据存 Supabase `files` 表；路径以工作区根目录 `/` 表示，
 * 由逐段查询 parent_id 还原为元数据行。文件夹层级由数据库触发器强制 ≤ 5。
 */
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import { q, sbGet, sbWrite } from "../supabase.js";
import {
  MAX_DEPTH,
  MAX_READ_BYTES,
  assertSafeName,
  buildR2Key,
  formatPath,
  isTextMime,
  segments,
} from "./paths.js";

export interface FileRow {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  type: "file" | "folder";
  name: string;
  mime: string | null;
  size_bytes: number;
  r2_key: string | null;
  depth: number;
  created_at: string;
  updated_at?: string;
}

/** 逐段解析路径，返回节点及其父路径。根目录返回 undefined。 */
async function resolvePath(
  env: Env,
  workspaceId: string,
  path: string,
): Promise<{ row: FileRow; parentPath: string; path: string } | undefined> {
  const parts = segments(path);
  let parentId: string | null = null;
  let parentPath = "/";
  let current: FileRow | undefined;

  for (let index = 0; index < parts.length; index += 1) {
    const name = parts[index]!;
    const filter: string =
      parentId === null
        ? `parent_id=is.null`
        : `parent_id=eq.${parentId}`;
    const rows: FileRow[] = await sbGet<FileRow[]>(
      env,
      `files?workspace_id=eq.${workspaceId}&${filter}&name=eq.${q(name)}&limit=1`,
    );
    current = rows[0];
    if (!current) return undefined;
    if (index < parts.length - 1) {
      if (current.type !== "folder") return undefined;
      parentPath = formatPath(current, parentPath);
      parentId = current.id;
    }
  }

  if (!current) return undefined;
  return { row: current, parentPath, path: parentPath === "/" ? `/${current.name}` : `${parentPath}/${current.name}` };
}

async function listChildren(env: Env, workspaceId: string, parentId: string | null): Promise<FileRow[]> {
  const filter: string = parentId === null ? "parent_id=is.null" : `parent_id=eq.${parentId}`;
  return sbGet<FileRow[]>(
    env,
    `files?workspace_id=eq.${workspaceId}&${filter}&order=type.asc,name.asc`,
  );
}

async function ensureFolder(
  env: Env,
  workspaceId: string,
  parentId: string | null,
  name: string,
): Promise<FileRow> {
  const safeName = assertSafeName(name);
  const filter = parentId === null ? "parent_id=is.null" : `parent_id=eq.${parentId}`;
  const existing = await sbGet<FileRow[]>(
    env,
    `files?workspace_id=eq.${workspaceId}&${filter}&name=eq.${q(safeName)}&limit=1`,
  );
  if (existing[0]) {
    if (existing[0].type !== "folder") throw new Error(`not a folder: ${safeName}`);
    return existing[0];
  }
  const created = await sbWrite<FileRow[]>(env, "files", "POST", {
    workspace_id: workspaceId,
    parent_id: parentId,
    type: "folder",
    name: safeName,
    mime: null,
    size_bytes: 0,
  });
  return created[0]!;
}

/** 解析/创建父目录链，返回 (parentId, 父路径)。 */
async function ensureParents(
  env: Env,
  workspaceId: string,
  parts: string[],
): Promise<{ parentId: string | null; parentPath: string }> {
  if (parts.length > MAX_DEPTH - 1) {
    throw new Error(`max folder depth is ${MAX_DEPTH}`);
  }
  let parentId: string | null = null;
  let parentPath = "/";
  for (const part of parts) {
    const folder = await ensureFolder(env, workspaceId, parentId, part);
    parentPath = folder.depth === 1 ? `/${folder.name}` : `${parentPath}/${folder.name}`;
    parentId = folder.id;
  }
  return { parentId, parentPath };
}

async function readQuota(env: Env, workspaceId: string) {
  const rows = await sbGet<Array<{ quota_bytes: number; used_bytes: number }>>(
    env,
    `workspaces?id=eq.${workspaceId}&select=quota_bytes,used_bytes&limit=1`,
  );
  const workspace = rows[0];
  if (!workspace) throw new Error("workspace not found");
  return { quota: Number(workspace.quota_bytes), used: Number(workspace.used_bytes) };
}

async function collectKeys(env: Env, workspaceId: string, rootId: string): Promise<string[]> {
  const keys: string[] = [];
  const queue = [rootId];
  while (queue.length) {
    const parent = queue.shift()!;
    const children = await listChildren(env, workspaceId, parent);
    for (const child of children) {
      if (child.type === "folder") queue.push(child.id);
      else if (child.r2_key) keys.push(child.r2_key);
    }
  }
  return keys;
}

function isPlanMode(runtime: AgentRuntimeContext): boolean {
  return runtime.mode === "plan";
}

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

export function createFilesExtension(env: Env, runtime: AgentRuntimeContext) {
  const list = defineTool({
    name: "file.list",
    description: "List files and folders under a workspace path (default root).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Folder path, e.g. /docs. Defaults to /." },
      },
    },
    execute: async (args: { path?: string }) => {
      try {
        const workspaceId = requireWorkspace(runtime);
        const target = await resolvePath(env, workspaceId, args.path ?? "/");
        if (args.path && args.path !== "/" && !target) return errorResult(`not found: ${args.path}`);
        if (target && target.row.type !== "folder") return errorResult(`not a folder: ${args.path}`);
        const parentPath = target ? target.path : "/";
        const rows = await listChildren(env, workspaceId, target?.row.id ?? null);
        const lines = rows.map(
          (row) =>
            `${row.type === "folder" ? "dir " : "file"} ${formatPath(row, parentPath)}${
              row.type === "file" ? ` (${row.size_bytes} bytes)` : ""
            }`,
        );
        return textResult(lines.join("\n") || "(empty)", {
          items: rows.map((row) => ({
            id: row.id,
            path: formatPath(row, parentPath),
            type: row.type,
            size: Number(row.size_bytes),
            mime: row.mime,
          })),
        });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "file.list failed");
      }
    },
  });

  const read = defineTool({
    name: "file.read",
    description: "Read a file's text content from the workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path, e.g. /notes/todo.md" },
      },
      required: ["path"],
    },
    execute: async (args: { path: string }) => {
      try {
        const workspaceId = requireWorkspace(runtime);
        const target = await resolvePath(env, workspaceId, args.path);
        if (!target) return errorResult(`not found: ${args.path}`);
        const row = target.row;
        if (row.type !== "file" || !row.r2_key) return errorResult(`not a file: ${args.path}`);

        const object = await env.R2.get(row.r2_key);
        if (!object) return errorResult(`object missing in storage: ${args.path}`);

        if (Number(row.size_bytes) > MAX_READ_BYTES) {
          return textResult(
            `file is ${row.size_bytes} bytes, larger than the ${MAX_READ_BYTES} byte read limit`,
            { path: target.path, size: Number(row.size_bytes), mime: row.mime },
          );
        }

        const mime = row.mime ?? "application/octet-stream";
        if (!isTextMime(mime)) {
          return textResult(`binary file: ${target.path} (${row.size_bytes} bytes, ${mime})`, {
            path: target.path,
            size: Number(row.size_bytes),
            mime,
          });
        }

        const text = await object.text();
        return textResult(text, { path: target.path, size: Number(row.size_bytes), mime });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "file.read failed");
      }
    },
  });

  const write = defineTool({
    name: "file.write",
    description:
      "Create or overwrite a text file in the workspace. Missing parent folders are created.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target file path, e.g. /docs/report.md" },
        content: { type: "string", description: "UTF-8 text content." },
        mime: { type: "string", description: "Optional MIME type; defaults to text/plain." },
      },
      required: ["path", "content"],
    },
    execute: async (args: { path: string; content: string; mime?: string }) => {
      try {
        if (isPlanMode(runtime)) return errorResult("file.write is disabled in plan mode");
        const workspaceId = requireWorkspace(runtime);
        const parts = segments(args.path);
        if (parts.length === 0) return errorResult("path is empty");
        if (parts.length > MAX_DEPTH) return errorResult(`max folder depth is ${MAX_DEPTH}`);
        const name = assertSafeName(parts.at(-1)!);
        const { parentId, parentPath } = await ensureParents(env, workspaceId, parts.slice(0, -1));

        const bytes = new TextEncoder().encode(args.content);
        const existing = await resolvePath(env, workspaceId, args.path);
        const quota = await readQuota(env, workspaceId);
        const delta = bytes.byteLength - Number(existing?.row.size_bytes ?? 0);
        if (quota.used + Math.max(0, delta) > quota.quota) {
          return errorResult("workspace storage quota exceeded");
        }

        const mime = args.mime ?? "text/plain";
        if (existing && existing.row.type === "folder") {
          return errorResult(`path is a folder: ${args.path}`);
        }

        const fileId = existing?.row.id ?? crypto.randomUUID();
        const key = existing?.row.r2_key ?? buildR2Key(workspaceId, fileId, name);
        await env.R2.put(key, bytes, {
          httpMetadata: { contentType: mime },
        });

        if (existing) {
          const updated = await sbWrite<FileRow[]>(
            env,
            `files?id=eq.${existing.row.id}&workspace_id=eq.${workspaceId}`,
            "PATCH",
            { name, mime, size_bytes: bytes.byteLength, r2_key: key, parent_id: parentId },
          );
          return textResult(`updated ${existing.path} (${bytes.byteLength} bytes)`, {
            file: updated[0],
          });
        }

        const created = await sbWrite<FileRow[]>(env, "files", "POST", {
          id: fileId,
          workspace_id: workspaceId,
          parent_id: parentId,
          type: "file",
          name,
          mime,
          size_bytes: bytes.byteLength,
          r2_key: key,
        });
        const path = parentPath === "/" ? `/${name}` : `${parentPath}/${name}`;
        return textResult(`created ${path} (${bytes.byteLength} bytes)`, { file: created[0] });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "file.write failed");
      }
    },
  });

  const remove = defineTool({
    name: "file.delete",
    description: "Delete a file or an empty/non-empty folder from the workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to delete." },
      },
      required: ["path"],
    },
    execute: async (args: { path: string }) => {
      try {
        if (isPlanMode(runtime)) return errorResult("file.delete is disabled in plan mode");
        const workspaceId = requireWorkspace(runtime);
        const target = await resolvePath(env, workspaceId, args.path);
        if (!target) return errorResult(`not found: ${args.path}`);

        const keys =
          target.row.type === "file"
            ? target.row.r2_key
              ? [target.row.r2_key]
              : []
            : await collectKeys(env, workspaceId, target.row.id);

        await sbWrite<null>(
          env,
          `files?id=eq.${target.row.id}&workspace_id=eq.${workspaceId}`,
          "DELETE",
          undefined,
          "return=minimal",
        );

        if (keys.length > 0) {
          await env.R2.delete(keys).catch(() => undefined);
        }

        return textResult(`deleted ${target.path} (${keys.length} object${keys.length === 1 ? "" : "s"})`);
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "file.delete failed");
      }
    },
  });

  const mkdir = defineTool({
    name: "file.mkdir",
    description: "Create a folder (and any missing parents) in the workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Folder path, e.g. /docs/archive" },
      },
      required: ["path"],
    },
    execute: async (args: { path: string }) => {
      try {
        if (isPlanMode(runtime)) return errorResult("file.mkdir is disabled in plan mode");
        const workspaceId = requireWorkspace(runtime);
        const parts = segments(args.path);
        if (parts.length === 0) return errorResult("path is empty");
        if (parts.length > MAX_DEPTH) return errorResult(`max folder depth is ${MAX_DEPTH}`);
        const { parentPath } = await ensureParents(env, workspaceId, parts);
        return textResult(`folder ready: ${parentPath}`);
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : "file.mkdir failed");
      }
    },
  });

  return defineExtension({
    name: "files",
    tools: [list, read, write, remove, mkdir],
  });
}
