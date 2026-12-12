/**
 * 聊天附件的纯函数：文件名拆分（主名 + 后缀展示）、剪贴板粘贴文件提取与命名。
 * ChatWorkspace 的文件选择 / 剪贴板粘贴 / 发送气泡共用同一套规则。
 */

export type AttachmentKind = "image" | "file";

export function attachmentKind(mime: string): AttachmentKind {
  return mime.startsWith("image/") ? "image" : "file";
}

/**
 * 把文件名拆成主名与后缀（不含点、大写），供附件卡片展示「文件名 + 后缀徽标」。
 * 无后缀 / 隐藏文件（`.gitignore`）/ 尾点都视为无后缀。
 */
export function splitFileName(name: string): { base: string; ext: string } {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) {
    return { base: trimmed, ext: "" };
  }
  return { base: trimmed.slice(0, dot), ext: trimmed.slice(dot + 1).toUpperCase() };
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/json": "json",
};

export function extensionForMime(mime: string): string {
  return MIME_EXTENSIONS[mime] ?? "";
}

/**
 * 归一化待上传文件名（选择文件 / 剪贴板粘贴共用）：
 * - 剪贴板截图常常没有可读文件名（空、或只有 `image` 之类裸名）→ 按类型补成「粘贴图片1.png」；
 * - 有名但缺后缀 → 按 MIME 补后缀，保证卡片能展示后缀、服务端按名识别。
 */
export function normalizeAttachmentName(name: string, mime: string, index = 0): string {
  const trimmed = name.trim().replace(/[/\\]/g, "-");
  const { ext } = splitFileName(trimmed);
  if (!trimmed || (!ext && /^(image|img|screenshot|截屏|截图|粘贴图片?)$/i.test(trimmed))) {
    const kind = attachmentKind(mime);
    const extForMime = extensionForMime(mime);
    const label = kind === "image" ? `粘贴图片${index + 1}` : `粘贴文件${index + 1}`;
    return extForMime ? `${label}.${extForMime}` : label;
  }
  if (!ext) {
    const extForMime = extensionForMime(mime);
    if (extForMime) return `${trimmed}.${extForMime}`;
  }
  return trimmed;
}

/** 剪贴板数据的结构化最小视图（浏览器 DataTransfer 与测试假对象都满足）。 */
export interface ClipboardLike {
  files?: ArrayLike<{ name?: string; size?: number; type?: string; lastModified?: number }> | null;
  items?: ArrayLike<{ kind?: string; type?: string; getAsFile?: () => unknown }> | null;
}

/**
 * 从剪贴板事件里提取文件：优先 `files` 列表，缺失时回退 `items` 的 file 项
 * （部分浏览器从截图工具粘贴时 files 为空、只有 items）。
 * 按 类型+名称+大小+修改时间 去重，避免两条路径重复拿到同一文件。
 */
export function clipboardFiles<T extends { name: string; size: number; type: string }>(
  source: ClipboardLike | null | undefined,
): T[] {
  if (!source) return [];
  const found: T[] = [];
  const seen = new Set<string>();
  const push = (file: unknown) => {
    if (!file || typeof file !== "object") return;
    const candidate = file as T;
    if (typeof candidate.size !== "number") return;
    const key = `${candidate.type}|${candidate.name}|${candidate.size}|${(candidate as { lastModified?: number }).lastModified ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(candidate);
  };

  if (source.files) {
    for (const file of Array.from(source.files as ArrayLike<unknown>)) push(file);
  }
  if (found.length === 0 && source.items) {
    for (const item of Array.from(source.items as ArrayLike<{ kind?: string; getAsFile?: () => unknown }>)) {
      if (item.kind === "file" && typeof item.getAsFile === "function") push(item.getAsFile());
    }
  }
  return found;
}
