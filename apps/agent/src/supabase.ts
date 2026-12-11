/**
 * 最小 Supabase REST 客户端（service_role）。
 *
 * 仅用于 Agent Worker 读取工作区配置（skills / mcp / agents / files / oauth）
 * 以及回写文件元数据。消息与运行轨迹存于 DO SQLite，不经过这里。
 */
import type { Env } from "./env.js";

export interface SupabaseOptions {
  env: Env;
}

function base(env: Env): string {
  if (!env.SUPABASE_URL) throw new Error("SUPABASE_URL is not configured");
  return env.SUPABASE_URL.replace(/\/+$/, "");
}

function headers(env: Env, extra?: Record<string, string>): Record<string, string> {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured");
  }
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "content-type": "application/json",
    ...extra,
  };
}

/** 读取表数据。path 不含 `/rest/v1/` 前缀，例如 `skills?workspace_id=eq.x`。 */
export async function sbGet<T>(env: Env, path: string): Promise<T> {
  const response = await fetch(`${base(env)}/rest/v1/${path}`, {
    headers: headers(env),
  });
  if (!response.ok) {
    throw new Error(`supabase read failed: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/** 插入/更新并返回记录。 */
export async function sbWrite<T>(
  env: Env,
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
  prefer = "return=representation",
): Promise<T> {
  const response = await fetch(`${base(env)}/rest/v1/${path}`, {
    method,
    headers: headers(env, { prefer }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw new Error(`supabase write failed: ${response.status} ${await response.text()}`);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** 读取单个值（不存在时返回 undefined）。 */
export async function sbMaybeSingle<T>(env: Env, path: string): Promise<T | undefined> {
  const rows = await sbGet<T[]>(env, path);
  return rows[0];
}

/** PostgREST 字符串字面量转义（用于 eq 过滤器）。 */
export function q(value: string): string {
  return encodeURIComponent(value);
}
