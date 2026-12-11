import { ZAgentError } from "@zagent/shared/errors";
import type { Session } from "@zagent/shared/types";
import { adminClient } from "./auth";
import { parentDepth } from "./files";

export interface SessionRow {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  sort_order: number;
  title: string;
  mode: "plan" | "execute";
  pi_conversation_id: string | null;
  archived: boolean;
  last_message_at: string | null;
  created_at: string;
}

export function mapSession(row: SessionRow): Session {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    parentId: row.parent_id,
    sortOrder: Number(row.sort_order ?? 1000),
    title: row.title,
    mode: row.mode,
    piConversationId: row.pi_conversation_id,
    archived: row.archived,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
  };
}

export async function loadSession(id: string, workspaceId: string): Promise<SessionRow> {
  const admin = adminClient();
  const { data, error } = await admin
    .from("sessions")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (!data) throw new ZAgentError("not_found", "session not found", 404);
  return data as SessionRow;
}

/**
 * 校验会话的父文件夹：null 表示根目录直接放行；
 * 非空时必须是同一 workspace 下存在的文件夹（parentDepth 会查不到 / 非文件夹时抛错）。
 * 深度无需额外校验：文件夹本身的层级已由 DB 触发器限制在 ≤ 5，会话只是叶子节点。
 */
export async function assertSessionParent(
  workspaceId: string,
  parentId: string | null,
): Promise<void> {
  if (parentId === null) return;
  await parentDepth(workspaceId, parentId);
}

// ============================ 排序（sort_order） ============================

/** 相邻会话的默认步长。 */
export const SORT_STEP = 1000;
/** 间隙小于此值时视为耗尽，触发整段重排（避免浮点无限二分）。 */
export const SORT_MIN_GAP = 0.001;

/** 在 prev / next 之间取排序值（任一为 null 表示端点插入）。纯函数。 */
export function computeSortOrder(prev: number | null, next: number | null): number {
  if (prev === null && next === null) return SORT_STEP;
  if (prev === null) return (next as number) / 2;
  if (next === null) return prev + SORT_STEP;
  return prev + (next - prev) / 2;
}

export function needsRenormalize(prev: number | null, next: number | null): boolean {
  if (prev === null && next !== null) return next < SORT_MIN_GAP;
  if (prev !== null && next !== null) return next - prev < SORT_MIN_GAP;
  return false;
}

/**
 * 由目标邻居 id 推导插入下标（下标 = 插入位置，0..siblings.length）。
 * beforeId 给出时插在其前面，afterId 给出时插在其后面；都不给表示追加到末尾。
 * 纯函数：siblings 为已排序的会话 id 列表。
 */
export function insertionIndexFor(
  siblingIds: string[],
  beforeId?: string | null,
  afterId?: string | null,
): number {
  if (beforeId) {
    const index = siblingIds.indexOf(beforeId);
    if (index === -1) throw new ZAgentError("invalid_input", "before session not in target folder", 400);
    return index;
  }
  if (afterId) {
    const index = siblingIds.indexOf(afterId);
    if (index === -1) throw new ZAgentError("invalid_input", "after session not in target folder", 400);
    return index + 1;
  }
  return siblingIds.length;
}

export interface Placement {
  sortOrder: number;
  /** 间隙耗尽时需要依次改写的现有兄弟会话（id → 新 sortOrder），不含正在移动/新建的会话本身。 */
  renormalize: Array<{ id: string; sortOrder: number }>;
}

/** 加载同一文件夹下的会话（按 sort_order 升序），可排除某个会话（移动中的会话自身）。 */
export async function loadSiblings(
  workspaceId: string,
  parentId: string | null,
  excludeId?: string,
): Promise<SessionRow[]> {
  const admin = adminClient();
  let query = admin
    .from("sessions")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("archived", false)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);
  const { data, error } = await query;
  if (error) throw new ZAgentError("storage_error", error.message, 500);
  const rows = (data ?? []) as SessionRow[];
  return excludeId ? rows.filter((row) => row.id !== excludeId) : rows;
}

/**
 * 计算新建 / 移动会话在目标文件夹中的 sort_order。
 * beforeId / afterId 指向目标文件夹内的邻居会话；都不传则追加到末尾。
 * 间隙不足时返回整段重排表，调用方需先落库重排再写自身。
 */
export async function resolvePlacement(
  workspaceId: string,
  parentId: string | null,
  options: {
    excludeId?: string;
    beforeId?: string | null;
    afterId?: string | null;
  } = {},
): Promise<Placement> {
  const siblings = await loadSiblings(workspaceId, parentId, options.excludeId);
  const index = insertionIndexFor(
    siblings.map((row) => row.id),
    options.beforeId,
    options.afterId,
  );
  const prevRow = index > 0 ? siblings[index - 1] : undefined;
  const nextRow = index < siblings.length ? siblings[index] : undefined;
  const prev = prevRow ? Number(prevRow.sort_order) : null;
  const next = nextRow ? Number(nextRow.sort_order) : null;

  if (needsRenormalize(prev, next)) {
    const renormalize = siblings.map((row, i) => ({
      id: row.id,
      sortOrder: (i + (i >= index ? 2 : 1)) * SORT_STEP,
    }));
    return { sortOrder: (index + 1) * SORT_STEP, renormalize };
  }
  return { sortOrder: computeSortOrder(prev, next), renormalize: [] };
}

/** 落库整段重排（间隙耗尽时使用）。 */
export async function applyRenormalize(renormalize: Placement["renormalize"]): Promise<void> {
  if (renormalize.length === 0) return;
  const admin = adminClient();
  for (const item of renormalize) {
    const { error } = await admin
      .from("sessions")
      .update({ sort_order: item.sortOrder })
      .eq("id", item.id);
    if (error) throw new ZAgentError("storage_error", error.message, 500);
  }
}
