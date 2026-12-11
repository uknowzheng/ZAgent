import { ZAgentError } from "@zagent/shared/errors";
import { adminClient } from "./auth";
import { buildR2Key, deleteObject } from "./r2";

export const MAX_DEPTH = 5;
export const MAX_FILE_SIZE = 25 * 1024 * 1024;

const ALLOWED_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
  "application/json",
];

export function assertFileName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new ZAgentError("invalid_input", "name required", 400);
  if (trimmed.length > 200) throw new ZAgentError("invalid_input", "name too long", 400);
  if (trimmed === "." || trimmed === ".." || /[/\\]/.test(trimmed)) {
    throw new ZAgentError("invalid_input", "invalid file name", 400);
  }
  return trimmed;
}

export function assertMime(mime: string): void {
  if (!ALLOWED_MIME.includes(mime)) {
    throw new ZAgentError("invalid_mime", `unsupported file type: ${mime}`, 415);
  }
}

export async function assertQuota(workspaceId: string, addedBytes: number): Promise<void> {
  const admin = adminClient();
  const { data, error } = await admin
    .from("workspaces")
    .select("quota_bytes,used_bytes")
    .eq("id", workspaceId)
    .single();
  if (error) throw new ZAgentError("storage_error", error.message, 500);

  const quota = Number(data.quota_bytes);
  const used = Number(data.used_bytes);
  if (used + addedBytes > quota) {
    throw new ZAgentError("quota_exceeded", "workspace storage quota exceeded", 413);
  }
}

export async function parentDepth(workspaceId: string, parentId: string | null): Promise<number> {
  if (!parentId) return 0;
  const admin = adminClient();
  const { data, error } = await admin
    .from("files")
    .select("id,type,depth")
    .eq("id", parentId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "parent folder not found", 404);
  if (data.type !== "folder") throw new ZAgentError("invalid_input", "parent is not a folder", 400);
  return Number(data.depth);
}

export async function assertDepth(workspaceId: string, parentId: string | null): Promise<number> {
  const depth = (await parentDepth(workspaceId, parentId)) + 1;
  if (depth > MAX_DEPTH) {
    throw new ZAgentError("max_depth", `max folder depth is ${MAX_DEPTH}`, 422);
  }
  return depth;
}

export interface UploadPlan {
  fileId: string;
  r2Key: string;
  depth: number;
}

export async function planUpload(input: {
  workspaceId: string;
  name: string;
  mime: string;
  size: number;
  parentId: string | null;
}): Promise<UploadPlan> {
  const name = assertFileName(input.name);
  assertMime(input.mime);
  if (input.size <= 0) throw new ZAgentError("invalid_input", "empty file", 400);
  if (input.size > MAX_FILE_SIZE) {
    throw new ZAgentError("file_too_large", "max file size is 25MB", 413);
  }

  const allowed = await assertDepth(input.workspaceId, input.parentId);
  await assertQuota(input.workspaceId, input.size);
  await assertNoDuplicate(input.workspaceId, input.parentId, name);

  const fileId = crypto.randomUUID();
  return {
    fileId,
    r2Key: buildR2Key(input.workspaceId, fileId, name),
    depth: allowed,
  };
}

export async function assertNoDuplicate(
  workspaceId: string,
  parentId: string | null,
  name: string,
  excludeId?: string,
): Promise<void> {
  const admin = adminClient();
  let query = admin
    .from("files")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("name", name);
  query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);
  const { data, error } = await query;
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if ((data ?? []).some((row) => row.id !== excludeId)) {
    throw new ZAgentError("duplicate_name", "a file with this name already exists", 409);
  }
}

interface FileRow {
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
}

export function mapFile(row: FileRow) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    parentId: row.parent_id,
    type: row.type,
    name: row.name,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes),
    r2Key: row.r2_key,
    depth: row.depth,
    createdAt: row.created_at,
  };
}

export async function loadFile(id: string, workspaceId: string): Promise<FileRow> {
  const admin = adminClient();
  const { data, error } = await admin
    .from("files")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "file not found", 404);
  return data as FileRow;
}

/** 递归收集一个目录下所有文件的 r2_key。 */
export async function collectR2Keys(workspaceId: string, rootId: string): Promise<string[]> {
  const admin = adminClient();
  const keys: string[] = [];
  const queue = [rootId];

  while (queue.length > 0) {
    const parent = queue.shift()!;
    const { data, error } = await admin
      .from("files")
      .select("id,type,r2_key")
      .eq("workspace_id", workspaceId)
      .eq("parent_id", parent);
    if (error) throw new ZAgentError("storage_error", error.message, 500);

    for (const row of data ?? []) {
      if (row.type === "folder") queue.push(row.id as string);
      else if (typeof row.r2_key === "string") keys.push(row.r2_key);
    }
  }
  return keys;
}

/** 删除文件/目录的 R2 对象（先对象、后元数据）。 */
export async function removeObjects(keys: string[]): Promise<void> {
  for (const key of keys) {
    await deleteObject(key);
  }
}
