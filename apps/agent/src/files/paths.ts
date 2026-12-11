/**
 * 工作区路径纯函数工具（无副作用，便于单测）。
 *
 * 路径以 `/` 为根，`\` 视为分隔符；`.` 段被忽略，空段被丢弃。
 * `..` 不在此层特殊处理：resolvePath 按段查询 parent_id，`..` 永远查不到行。
 */

export const MAX_DEPTH = 5;
export const MAX_READ_BYTES = 512 * 1024;

export interface FileRowLike {
  name: string;
}

/** 把路径拆成段：统一分隔符、丢弃 `.` 与空段、trim 每段。 */
export function segments(path: string): string[] {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== ".");
}

/** 单个文件名是否安全（不含分隔符、非 . / ..、长度限制）。 */
export function assertSafeName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("file name is empty");
  if (trimmed === "." || trimmed === ".." || /[/\\]/.test(trimmed)) {
    throw new Error(`invalid file name: ${name}`);
  }
  if (trimmed.length > 200) throw new Error("file name is too long");
  return trimmed;
}

/** 与 Web BFF `buildR2Key` 一致的对象 key 生成规则。 */
export function buildR2Key(workspaceId: string, fileId: string, name: string): string {
  const safeName = name
    .normalize("NFKD")
    .replace(/[^\w.\-\u4e00-\u9fa5]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
  return `ws/${workspaceId}/uploads/${fileId}-${safeName || "file"}`;
}

export function formatPath(row: FileRowLike, parentPath: string): string {
  return parentPath === "/" ? `/${row.name}` : `${parentPath}/${row.name}`;
}

const TEXT_MIME = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/xml",
  "text/html",
  "text/css",
  "text/javascript",
  "application/javascript",
]);

export function isTextMime(mime: string | null | undefined): boolean {
  if (!mime) return false;
  return TEXT_MIME.has(mime) || mime.startsWith("text/");
}
