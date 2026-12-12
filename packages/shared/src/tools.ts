/**
 * Agent 工具目录：设置界面、主/子 Agent 配置与运行时过滤共用同一份清单。
 * `name` 必须与 apps/agent 各扩展里 defineTool 的 name 完全一致。
 */

export interface AgentToolDef {
  /** 工具名（传给模型 / 存入 agents.tool_names 的值）。 */
  name: string;
  /** 界面显示名。 */
  label: string;
  /** 一句话说明（中文界面）。 */
  description: string;
  group: string;
}

export const AGENT_TOOL_GROUPS = ["规划与界面", "文件", "技能与 MCP", "第三方连接", "子 Agent"] as const;

export const AGENT_TOOLS: AgentToolDef[] = [
  { name: "todo.update", label: "任务计划", description: "更新当前会话的计划 / 待办列表", group: "规划与界面" },
  { name: "ui.render", label: "交互界面", description: "渲染 A2UI 卡片、表单、选项等结构化界面", group: "规划与界面" },
  { name: "file.list", label: "列出文件", description: "列出工作区某个目录下的文件与文件夹", group: "文件" },
  { name: "file.read", label: "读取文件", description: "读取工作区文本文件内容", group: "文件" },
  { name: "file.write", label: "写入文件", description: "新建或覆盖工作区文本文件", group: "文件" },
  { name: "file.delete", label: "删除文件", description: "删除工作区文件或文件夹", group: "文件" },
  { name: "file.mkdir", label: "新建文件夹", description: "在工作区创建文件夹", group: "文件" },
  { name: "skill.list", label: "Skill 列表", description: "列出当前 Agent 已加载的 Skill 及输入参数", group: "技能与 MCP" },
  { name: "skill.run", label: "运行 Skill", description: "执行已加载的声明式 Skill 工作流", group: "技能与 MCP" },
  { name: "mcp.list", label: "MCP 工具列表", description: "列出已配置 MCP Server 暴露的工具", group: "技能与 MCP" },
  { name: "mcp.call", label: "调用 MCP 工具", description: "调用某个 MCP Server 的工具", group: "技能与 MCP" },
  { name: "github.me", label: "GitHub 账号", description: "查询当前已授权的 GitHub 账号", group: "第三方连接" },
  { name: "github.list_repos", label: "GitHub 仓库列表", description: "列出当前 GitHub 账号可访问的仓库", group: "第三方连接" },
  { name: "github.get_repo", label: "GitHub 仓库详情", description: "读取一个 GitHub 仓库的详情", group: "第三方连接" },
  { name: "github.list_issues", label: "GitHub Issue 列表", description: "列出仓库的 Issue / PR 列表", group: "第三方连接" },
  { name: "feishu.me", label: "飞书账号", description: "查询当前已授权的飞书账号", group: "第三方连接" },
  { name: "feishu.list_drive_files", label: "飞书云盘文件", description: "列出飞书云盘根目录或指定文件夹下的文件", group: "第三方连接" },
  { name: "feishu.get_document", label: "飞书文档内容", description: "读取一篇飞书文档的纯文本内容", group: "第三方连接" },
  { name: "subagent", label: "子 Agent", description: "把独立子任务委派给子 Agent 执行", group: "子 Agent" },
];

export const AGENT_TOOL_NAMES: string[] = AGENT_TOOLS.map((tool) => tool.name);

/** 空配置（历史数据）等价于「使用全部工具」。 */
export function isAllAgentTools(toolNames: string[] | null | undefined): boolean {
  return !toolNames || toolNames.length === 0;
}

/**
 * 历史工具名兼容：第三方连接器工具曾命名为 `connector.github.* / connector.feishu.*`
 * （两个点），OpenRouter 会以 400 拒绝多段工具名（`name may contain at most one dot`），
 * 现统一为一段点号（`github.* / feishu.*`）。数据库里已保存的旧名在解析时映射到新名。
 */
export const LEGACY_TOOL_NAME_ALIASES: Record<string, string> = {
  "connector.github.me": "github.me",
  "connector.github.list_repos": "github.list_repos",
  "connector.github.get_repo": "github.get_repo",
  "connector.github.list_issues": "github.list_issues",
  "connector.feishu.me": "feishu.me",
  "connector.feishu.list_drive_files": "feishu.list_drive_files",
  "connector.feishu.get_document": "feishu.get_document",
};

export function normalizeLegacyToolName(name: string): string {
  return LEGACY_TOOL_NAME_ALIASES[name] ?? name;
}

/**
 * 把数据库里存的 tool_names 解析为运行时实际启用的工具：
 * 空 / 未配置 → 全部；非空 → 只保留目录中存在的名字（按目录顺序去重，
 * 未知名字忽略，避免已下线的工具残留导致配置永不生效）。旧名先映射为新名。
 */
export function resolveAgentToolNames(
  toolNames: string[] | null | undefined,
): string[] {
  if (isAllAgentTools(toolNames)) return [...AGENT_TOOL_NAMES];
  const wanted = new Set((toolNames ?? []).map(normalizeLegacyToolName));
  return AGENT_TOOL_NAMES.filter((name) => wanted.has(name));
}

/** 界面保存值：全部勾选时存空数组（含义=全部，与历史数据一致），部分勾选存显式列表。 */
export function toStoredToolNames(selected: string[]): string[] {
  const resolved = resolveAgentToolNames(selected);
  return resolved.length === AGENT_TOOL_NAMES.length ? [] : resolved;
}
