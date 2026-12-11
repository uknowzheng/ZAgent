import { createClient } from "@supabase/supabase-js";
import { ZAgentError } from "@zagent/shared/errors";
import { supabaseServer } from "./supabase/server";
import type { Workspace } from "@zagent/shared/types";
import { serverEnv } from "./env";

export interface AuthContext {
  userId: string;
  email: string | null;
}

/** 基于 Cookie 的当前登录用户（RLS 生效）。 */
export async function requireUser(): Promise<AuthContext> {
  const supabase = await supabaseServer();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) throw new ZAgentError("unauthorized", error.message, 401);
  if (!user) throw new ZAgentError("unauthorized", "not signed in", 401);

  return { userId: user.id, email: user.email ?? null };
}

/** service_role 客户端：仅在服务端使用。 */
export function adminClient() {
  return createClient(serverEnv.supabaseUrl, serverEnv.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * 确保当前用户有工作区，并返回。
 * 建工作区前先自愈 profile：早期在建表之前注册的账号没有触发器生成的
 * profiles 行，直接插 workspaces 会触发 owner_id 外键错误。
 */
export async function ensureWorkspace(userId: string, email?: string | null): Promise<Workspace> {
  const admin = adminClient();
  const { data: existing, error: selectError } = await admin
    .from("workspaces")
    .select("*")
    .eq("owner_id", userId)
    .maybeSingle();

  if (selectError) throw new ZAgentError("storage_error", selectError.message, 500);
  if (existing) return mapWorkspace(existing);

  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: userId,
      email: email ?? null,
      display_name: email ? email.split("@")[0] : null,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (profileError) throw new ZAgentError("storage_error", profileError.message, 500);

  const { data: created, error: insertError } = await admin
    .from("workspaces")
    .insert({ owner_id: userId })
    .select("*")
    .single();

  if (insertError) {
    // 并发下唯一索引冲突：回查一次
    const { data: raced } = await admin
      .from("workspaces")
      .select("*")
      .eq("owner_id", userId)
      .maybeSingle();
    if (raced) return mapWorkspace(raced);
    throw new ZAgentError("storage_error", insertError.message, 500);
  }

  await admin.from("agents").insert({
    workspace_id: created.id,
    kind: "main",
    name: "主 Agent",
    system_prompt: "You are ZAgent, a helpful assistant. Be concise and use Markdown when useful.",
  });

  return mapWorkspace(created);
}

export async function requireWorkspace(): Promise<{ userId: string; workspace: Workspace }> {
  const { userId, email } = await requireUser();
  const workspace = await ensureWorkspace(userId, email);
  return { userId, workspace };
}

interface WorkspaceRow {
  id: string;
  owner_id: string;
  name: string;
  quota_bytes: number;
  used_bytes: number;
  created_at: string;
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    quotaBytes: Number(row.quota_bytes),
    usedBytes: Number(row.used_bytes),
    createdAt: row.created_at,
  };
}
