import {
  skillManifestSchema,
  type SkillManifest,
} from "@zagent/shared/skill";

/**
 * 设置面板用的纯表单逻辑：Skill 清单导入/校验、MCP 请求头解析。
 * 与服务端共用 skillManifestSchema，保证前端拦截与后端校验一致。
 */

export type ManifestValidation =
  | { ok: true; manifest: SkillManifest }
  | { ok: false; error: string };

export type SkillImportResult =
  | { ok: true; manifest: SkillManifest; suggestedName: string }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatIssues(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): string {
  const shown = issues
    .slice(0, 4)
    .map((issue) => {
      const path = issue.path.map(String).join(".");
      return `${path ? `${path}: ` : ""}${issue.message}`;
    })
    .join("；");
  return issues.length > 4 ? `${shown} …（共 ${issues.length} 处）` : shown;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return {
      ok: false,
      error: `JSON 语法错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** 对任意候选对象跑一遍服务端同源的 schema 校验。 */
export function validateSkillManifest(candidate: unknown): ManifestValidation {
  const result = skillManifestSchema.safeParse(candidate);
  if (result.success) return { ok: true, manifest: result.data };
  return { ok: false, error: formatIssues(result.error.issues) };
}

/** 校验编辑器里手写的清单文本（裸 manifest）。 */
export function parseManifestText(text: string): ManifestValidation {
  if (!text.trim()) return { ok: false, error: "清单内容为空" };
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  return validateSkillManifest(parsed.value);
}

/**
 * 解析导入的 Skill 文件：支持裸 manifest，也支持面板导出的信封
 * `{ name, description, manifest }`。
 */
export function parseSkillImport(text: string): SkillImportResult {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  if (!isRecord(parsed.value)) {
    return { ok: false, error: "JSON 根节点必须是对象" };
  }

  let candidate: unknown = parsed.value;
  let suggestedName = "";
  if (isRecord(parsed.value.manifest)) {
    candidate = parsed.value.manifest;
    if (typeof parsed.value.name === "string") {
      suggestedName = parsed.value.name;
    }
  }

  const validation = validateSkillManifest(candidate);
  if (!validation.ok) return validation;
  return {
    ok: true,
    manifest: validation.manifest,
    suggestedName: suggestedName || validation.manifest.name,
  };
}

/** 列表里展示步骤链（如 `http → llm → output`），脏数据返回空串。 */
export function skillStepsSummary(manifest: unknown): string {
  if (!isRecord(manifest) || !Array.isArray(manifest.steps)) return "";
  return manifest.steps
    .map((step) => (isRecord(step) && typeof step.type === "string" ? step.type : "?"))
    .join(" → ");
}

export type HeadersValidation =
  | { ok: true; headers: Record<string, string> | undefined }
  | { ok: false; error: string };

/** 解析 MCP 请求头 JSON：必须是非空键、字符串值的对象；空文本视为不发送请求头。 */
export function parseHeadersJson(text: string): HeadersValidation {
  if (!text.trim()) return { ok: true, headers: undefined };
  const parsed = parseJson(text);
  if (!parsed.ok) {
    return { ok: false, error: `请求头 ${parsed.error}` };
  }
  if (!isRecord(parsed.value)) {
    return { ok: false, error: "请求头必须是 JSON 对象，如 {\"Authorization\":\"Bearer ...\"}" };
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed.value)) {
    if (!key.trim()) return { ok: false, error: "请求头键名不能为空" };
    if (typeof value !== "string") {
      return { ok: false, error: `请求头「${key}」的值必须是字符串` };
    }
    headers[key] = value;
  }
  return { ok: true, headers: Object.keys(headers).length > 0 ? headers : undefined };
}

/** 可勾选列表项的最小形状（Skill / MCP 列表都满足）。 */
export interface SelectableRef {
  id: string;
  enabled: boolean;
}

/**
 * Agent 的 skill_ids / mcp_ids 勾选状态解析（与运行时同一语义）：
 * 已存名单为空 → 全部已启用项视为选中（历史行为：加载全部）；
 * 非空 → 只保留名单内且仍存在的项（含已停用项，界面上以禁用态展示）。
 */
export function resolveSelectedIds<T extends SelectableRef>(
  savedIds: string[],
  items: T[],
): string[] {
  if (savedIds.length === 0) {
    return items.filter((item) => item.enabled).map((item) => item.id);
  }
  const saved = new Set(savedIds);
  return items.filter((item) => saved.has(item.id)).map((item) => item.id);
}

/**
 * 勾选结果 → 落库值：选中项恰好等于全部已启用项时存空数组（含义=加载全部，
 * 与历史行一致、新建的 Skill/MCP 也会被自动加载）；否则存显式 id 名单
 *（不存在的 id 顺带剔除）。
 */
export function toStoredIds<T extends SelectableRef>(
  selected: string[],
  items: T[],
): string[] {
  const selectedSet = new Set(selected);
  const existing = items.filter((item) => selectedSet.has(item.id)).map((item) => item.id);
  const enabledIds = items.filter((item) => item.enabled).map((item) => item.id);
  // 已启用项被全选（即使顺带含已停用项）即视为加载全部——停用项运行时本来就不会加载。
  const allEnabledSelected = enabledIds.every((id) => selectedSet.has(id));
  return allEnabledSelected ? [] : existing;
}

/** 有可选条目时至少选一项（空名单的落库含义是「全部」，全不选无法表达子集为空）。 */
export function canSaveSelection(selected: string[], itemCount: number): boolean {
  return itemCount === 0 || selected.length > 0;
}

/** MCP endpoint 只接受 http/https URL（与服务端 z.string().url() 对齐手感）。 */
export function isValidHttpUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
