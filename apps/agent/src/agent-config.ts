import { AGENT_TOOL_NAMES, normalizeLegacyToolName, resolveAgentToolNames } from "@zagent/shared/tools";
import type { SkillManifest } from "@zagent/shared/skill";
import type { Env } from "./env.js";
import type { ConnectorProviderId } from "./connector-connections.js";
import { q, sbGet } from "./supabase.js";

/**
 * Agent 运行时配置：每轮对话提交前从 Supabase agents 表读配置行
 * （设置里「Agent 设置」编辑的就是这些行），解析为可用的模型 / 人设 / 工具名单，
 * 以及该 Agent 加载的 Skills 与 MCP Servers。
 * 读不到（未配置 Supabase、查无此行、网络失败）时返回 undefined，调用方回退环境变量默认。
 */
export interface MainAgentConfig {
  name: string;
  model: string | null;
  systemPrompt: string | null;
  toolNames: string[];
  /** 已加载 Skill 的 id 名单；空数组 = 加载工作区全部已启用 Skill（历史行兼容）。 */
  skillIds: string[];
  /** 已加载 MCP Server 的 id 名单；空数组 = 加载工作区全部已启用 MCP Server。 */
  mcpIds: string[];
}

export const DEFAULT_MAIN_INSTRUCTIONS =
  "You are ZAgent, a helpful assistant. Be concise and use Markdown when useful.";

interface AgentRow {
  name?: string;
  model?: string | null;
  system_prompt?: string | null;
  tool_names?: string[] | null;
  skill_ids?: string[] | null;
  mcp_ids?: string[] | null;
}

const AGENT_SELECT = "name,model,system_prompt,tool_names,skill_ids,mcp_ids";

function mapAgentRow(row: AgentRow): MainAgentConfig {
  return {
    name: row.name ?? "主 Agent",
    model: row.model ?? null,
    systemPrompt: row.system_prompt ?? null,
    toolNames: Array.isArray(row.tool_names) ? row.tool_names : [],
    skillIds: Array.isArray(row.skill_ids) ? row.skill_ids : [],
    mcpIds: Array.isArray(row.mcp_ids) ? row.mcp_ids : [],
  };
}

function supabaseReady(env: Env, workspaceId: string | undefined): boolean {
  return Boolean(workspaceId && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

export async function loadMainAgentConfig(
  env: Env,
  workspaceId: string | undefined,
): Promise<MainAgentConfig | undefined> {
  if (!supabaseReady(env, workspaceId)) return undefined;
  try {
    const rows = await sbGet<AgentRow[]>(
      env,
      `agents?workspace_id=eq.${q(workspaceId as string)}&kind=eq.main&limit=1&select=${AGENT_SELECT}`,
    );
    const row = rows[0];
    return row ? mapAgentRow(row) : undefined;
  } catch {
    // 配置读取失败不应让对话整体不可用：回退到环境变量默认。
    return undefined;
  }
}

/** 按名称读取某个子 Agent 的配置（subagent 工具按 agentName 调用时使用）。 */
export async function loadSubAgentConfigByName(
  env: Env,
  workspaceId: string | undefined,
  name: string,
): Promise<MainAgentConfig | undefined> {
  if (!supabaseReady(env, workspaceId) || !name.trim()) return undefined;
  try {
    const rows = await sbGet<AgentRow[]>(
      env,
      `agents?workspace_id=eq.${q(workspaceId as string)}&kind=eq.sub&name=eq.${q(name.trim())}&limit=1&select=${AGENT_SELECT}`,
    );
    const row = rows[0];
    return row ? mapAgentRow(row) : undefined;
  } catch {
    return undefined;
  }
}

/** 当前工作区的子 Agent 名称列表（注入主 Agent 指令用）；失败返回空数组。 */
export async function loadSubAgentNames(
  env: Env,
  workspaceId: string | undefined,
): Promise<string[]> {
  if (!supabaseReady(env, workspaceId)) return [];
  try {
    const rows = await sbGet<Array<{ name?: string }>>(
      env,
      `agents?workspace_id=eq.${q(workspaceId as string)}&kind=eq.sub&select=name&order=name.asc&limit=20`,
    );
    return rows.map((row) => row.name).filter((name): name is string => Boolean(name));
  } catch {
    return [];
  }
}

/**
 * 用户在设置里填的模型名 → 运行时模型引用。
 * 规范引用 "provider::modelId"（「模型管理」目录模型）直接拆分；
 * 旧值：带 / 为完整 id（走 OpenRouter），裸名补 openai/ 前缀。
 */
export function resolveConfigModel(
  env: Env,
  model: string | null | undefined,
): { provider: string; modelId: string } | undefined {
  const trimmed = model?.trim();
  if (!trimmed) return undefined;
  const separator = trimmed.indexOf("::");
  if (separator > 0) {
    const provider = trimmed.slice(0, separator).trim();
    const modelId = trimmed.slice(separator + 2).trim();
    if (provider && modelId) return { provider, modelId };
  }
  if (env.OPENROUTER_API_KEY) {
    return {
      provider: "openrouter",
      modelId: trimmed.includes("/") ? trimmed : `openai/${trimmed}`,
    };
  }
  return { provider: "openai", modelId: trimmed };
}

export interface MainAgentRuntime {
  /** configure() 的 model 引用（配置未填模型时由调用方传入 env 默认）。 */
  modelRef?: { provider: string; modelId: string };
  instructions: string;
  /** 实际启用工具（空配置已展开为全部）；长度 = 全部时表示未做筛选。 */
  toolNames: string[];
  /** 是否为显式筛选（子集）：true 时需要把 modelTools/tools 限定到该名单。 */
  toolsFiltered: boolean;
  name?: string;
  skillIds: string[];
  mcpIds: string[];
}

/** 纯函数：DB 配置 + env 默认 → 本轮对话实际生效的配置。 */
export function resolveMainAgentRuntime(
  env: Env,
  config: MainAgentConfig | undefined,
): MainAgentRuntime {
  const toolNames = resolveAgentToolNames(config?.toolNames);
  const persona = config?.systemPrompt?.trim();
  return {
    modelRef: resolveConfigModel(env, config?.model),
    instructions:
      persona ||
      env.AGENT_INSTRUCTIONS?.trim() ||
      DEFAULT_MAIN_INSTRUCTIONS,
    toolNames,
    toolsFiltered: toolNames.length < AGENT_TOOL_NAMES.length,
    name: config?.name,
    skillIds: config?.skillIds ?? [],
    mcpIds: config?.mcpIds ?? [],
  };
}

/** 工具拦截判断：只拦目录内已知工具，未启用的才拦；未知名字放行给框架处理。 */
export function isToolAllowedByMainAgent(
  toolName: string,
  allowed: string[] | undefined,
): boolean {
  if (!allowed || allowed.length === 0) return true;
  const normalized = normalizeLegacyToolName(toolName);
  if (!AGENT_TOOL_NAMES.includes(normalized)) return true;
  return allowed.includes(normalized);
}

// ---------------- 已加载 Skills / MCP（按 Agent 配置的 id 名单收窄） ----------------

export interface LoadedSkillRef {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  manifest?: SkillManifest;
}

export interface LoadedMcpServerRef {
  id: string;
  name: string;
  transport: "http" | "sse";
  endpoint: string;
  enabled: boolean;
}

/**
 * 按 id 名单收窄已启用 Skills：名单为空 = 全部启用项（历史行未配置时加载全部）；
 * 名单非空 = 只保留名单内且仍启用的。保持输入顺序。
 */
export function scopeLoadedSkills(
  skills: LoadedSkillRef[],
  skillIds: string[],
): LoadedSkillRef[] {
  const enabled = skills.filter((skill) => skill.enabled);
  if (skillIds.length === 0) return enabled;
  const wanted = new Set(skillIds);
  return enabled.filter((skill) => wanted.has(skill.id));
}

export function scopeLoadedMcpServers(
  servers: LoadedMcpServerRef[],
  mcpIds: string[],
): LoadedMcpServerRef[] {
  const enabled = servers.filter((server) => server.enabled);
  if (mcpIds.length === 0) return enabled;
  const wanted = new Set(mcpIds);
  return enabled.filter((server) => wanted.has(server.id));
}

/**
 * 加载某 Agent 的 Skills。
 * skillIds 为 undefined（无配置行 / 读不到配置）→ 返回 undefined 表示不设范围（执行期按名查已启用项，历史行为）；
 * 为数组（可为空）→ 返回收窄后的已启用列表（可能为空）。读取失败同样返回 undefined（fail-open 到历史行为）。
 */
export async function loadAgentSkills(
  env: Env,
  workspaceId: string | undefined,
  skillIds: string[] | undefined,
): Promise<LoadedSkillRef[] | undefined> {
  if (skillIds === undefined || !supabaseReady(env, workspaceId)) return undefined;
  try {
    const rows = await sbGet<Array<{
      id: string;
      name: string;
      description?: string | null;
      enabled?: boolean;
      manifest?: SkillManifest;
    }>>(
      env,
      `skills?workspace_id=eq.${q(workspaceId as string)}&select=id,name,description,enabled,manifest&order=name.asc&limit=50`,
    );
    const all = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description ?? row.manifest?.description ?? null,
      enabled: row.enabled !== false,
      manifest: row.manifest,
    }));
    return scopeLoadedSkills(all, skillIds);
  } catch {
    return undefined;
  }
}

export async function loadAgentMcpServers(
  env: Env,
  workspaceId: string | undefined,
  mcpIds: string[] | undefined,
): Promise<LoadedMcpServerRef[] | undefined> {
  if (mcpIds === undefined || !supabaseReady(env, workspaceId)) return undefined;
  try {
    const rows = await sbGet<Array<{
      id: string;
      name: string;
      transport?: string;
      endpoint?: string;
      enabled?: boolean;
    }>>(
      env,
      `mcp_servers?workspace_id=eq.${q(workspaceId as string)}&select=id,name,transport,endpoint,enabled&order=name.asc&limit=50`,
    );
    const all: LoadedMcpServerRef[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      transport: row.transport === "sse" ? "sse" : "http",
      endpoint: row.endpoint ?? "",
      enabled: row.enabled !== false,
    }));
    return scopeLoadedMcpServers(all, mcpIds);
  } catch {
    return undefined;
  }
}

/** skill.run 范围校验：loaded 为 undefined 表示无范围限制（历史行为）。 */
export function findLoadedSkill(
  loaded: LoadedSkillRef[] | undefined,
  name: string,
): LoadedSkillRef | undefined {
  if (!loaded) return undefined;
  return loaded.find((skill) => skill.name === name);
}

export function isSkillLoadedForAgent(
  loaded: LoadedSkillRef[] | undefined,
  name: string,
): boolean {
  if (!loaded) return true;
  return loaded.some((skill) => skill.name === name);
}

export function isMcpServerLoadedForAgent(
  loaded: LoadedMcpServerRef[] | undefined,
  name: string,
): boolean {
  if (!loaded) return true;
  return loaded.some((server) => server.name === name);
}

const MAX_SKILLS_IN_SECTION = 20;
const MAX_MCP_IN_SECTION = 20;
const MAX_SUBS_IN_SECTION = 20;
const MAX_INPUTS_PER_SKILL = 8;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 把 Skill manifest 的 inputs 压成一行给模型看：`city` (string, required)、`limit` (number, default 10)。 */
export function describeSkillInputs(manifest: SkillManifest | undefined): string {
  const inputs = manifest?.inputs ?? {};
  const entries = Object.entries(inputs).slice(0, MAX_INPUTS_PER_SKILL);
  if (entries.length === 0) return "";
  const parts = entries.map(([key, def]) => {
    const bits: string[] = [def.type];
    if (def.required) bits.push("required");
    if (def.default !== undefined) bits.push(`default ${JSON.stringify(def.default)}`);
    return `\`${key}\` (${bits.join(", ")})`;
  });
  const more = Object.keys(inputs).length > MAX_INPUTS_PER_SKILL ? ", …" : "";
  return ` inputs: ${parts.join(", ")}${more}`;
}

export interface LoadedCapabilitiesOptions {
  skills?: LoadedSkillRef[];
  mcpServers?: LoadedMcpServerRef[];
  subAgentNames?: string[];
  /** 当前工作区已配置 Token 的第三方账号（调用方已按工具开关过滤好）。 */
  connectedProviders?: ConnectorProviderId[];
  includeSkills: boolean;
  includeMcp: boolean;
  includeSubAgents: boolean;
  includeConnectors?: boolean;
}

const CONNECTOR_PROVIDER_CAPABILITY_LINES: Record<ConnectorProviderId, string> = {
  github: "- GitHub — use `github.*` tools (account, repositories, issues).",
  feishu: "- 飞书 — use `feishu.*` tools (account, Drive files, docx documents).",
};

/**
 * 拼进本轮 instructions 尾部的「已加载能力」清单：模型一开始就知道当前 Agent
 * 能用哪些 Skill / MCP / 子 Agent，不必先试错调用。只列名单内且对应工具已启用的部分；
 * 全部为空时返回空串（不污染人设）。
 */
export function buildLoadedCapabilitiesSection(options: LoadedCapabilitiesOptions): string {
  const blocks: string[] = [];

  if (options.includeSkills && options.skills && options.skills.length > 0) {
    const lines = options.skills.slice(0, MAX_SKILLS_IN_SECTION).map((skill) => {
      const desc = skill.description ? ` — ${truncate(skill.description, 120)}` : "";
      return `- \`${skill.name}\`${desc}${describeSkillInputs(skill.manifest)}`;
    });
    const rest = options.skills.length - MAX_SKILLS_IN_SECTION;
    if (rest > 0) lines.push(`- …and ${rest} more (use skill.list)`);
    blocks.push(
      `### Loaded skills\n${lines.join("\n")}\nOnly run skills listed here, via skill.run (skill.list shows full details).`,
    );
  }

  if (options.includeMcp && options.mcpServers && options.mcpServers.length > 0) {
    const lines = options.mcpServers
      .slice(0, MAX_MCP_IN_SECTION)
      .map((server) => `- \`${server.name}\` (${server.transport})`);
    const rest = options.mcpServers.length - MAX_MCP_IN_SECTION;
    if (rest > 0) lines.push(`- …and ${rest} more (use mcp.list)`);
    blocks.push(
      `### Loaded MCP servers\n${lines.join("\n")}\nUse mcp.list to see their tools and mcp.call to call them. Only call servers listed here.`,
    );
  }

  if (options.includeConnectors && options.connectedProviders && options.connectedProviders.length > 0) {
    const lines = options.connectedProviders.map(
      (provider) => CONNECTOR_PROVIDER_CAPABILITY_LINES[provider] ?? `- ${provider}`,
    );
    blocks.push(
      `### Connected third-party accounts\n${lines.join("\n")}\nTheir saved Token is available; call these Connector tools directly when the task needs them. If a Connector tool reports the credential expired, tell the user to 重新粘贴 Token in Settings → 第三方 Token.`,
    );
  }

  if (
    options.includeSubAgents &&
    options.subAgentNames &&
    options.subAgentNames.length > 0
  ) {
    const names = options.subAgentNames.slice(0, MAX_SUBS_IN_SECTION);
    blocks.push(
      `### Available sub-agents\n${names.map((name) => `- \`${name}\``).join("\n")}\nDelegate with the subagent tool, passing agentName.`,
    );
  }

  if (blocks.length === 0) return "";
  return `## Loaded capabilities (for this agent)\n\n${blocks.join("\n\n")}`;
}
