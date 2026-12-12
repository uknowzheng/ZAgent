/**
 * 设置弹窗的栏目定义（纯数据 + 校验，供弹窗菜单与 URL 参数共用）。
 * 每个栏目对应右侧内容区的一个独立面板。
 */

export type SettingsSectionId =
  | "account"
  | "workspace"
  | "oauth"
  | "skills"
  | "mcp"
  | "model-auth"
  | "agents"
  | "dev";

export interface SettingsSection {
  id: SettingsSectionId;
  label: string;
  icon: string;
  group: string;
  description: string;
  /** 仅 dev 角色可见（开发面板）。 */
  devOnly?: boolean;
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: "account", label: "账号", icon: "👤", group: "通用", description: "账号信息与角色" },
  { id: "workspace", label: "工作区", icon: "🗂️", group: "通用", description: "存储空间与配额" },
  { id: "oauth", label: "第三方授权", icon: "🔗", group: "通用", description: "GitHub / 飞书 Token 配置与 OAuth 连接" },
  { id: "model-auth", label: "模型管理", icon: "🔐", group: "通用", description: "按 Provider 配置 API Key / Token 与模型目录" },
  { id: "skills", label: "Skills", icon: "🧩", group: "Agent 与扩展", description: "声明式工作流配置" },
  { id: "mcp", label: "MCP Server", icon: "🔌", group: "Agent 与扩展", description: "HTTP / SSE MCP 服务" },
  { id: "agents", label: "Agent 设置", icon: "🤖", group: "Agent 与扩展", description: "Agent 列表：主 Agent 与子 Agent 的人设、模型与工具" },
  { id: "dev", label: "开发面板", icon: "🛠️", group: "开发", description: "Token 用量与工具 trace", devOnly: true },
];

export const SETTINGS_GROUPS = ["通用", "Agent 与扩展", "开发"] as const;

export function isSettingsSectionId(value: string | null | undefined): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

export function settingsSection(id: SettingsSectionId): SettingsSection {
  const found = SETTINGS_SECTIONS.find((section) => section.id === id);
  if (found) return found;
  const fallback = SETTINGS_SECTIONS[0];
  if (!fallback) throw new Error("SETTINGS_SECTIONS is empty");
  return fallback;
}

/** 当前用户可见的栏目分组（dev 栏目仅 dev 角色）。 */
export function visibleSections(isDev: boolean): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => !section.devOnly || isDev);
}

/** 账号接口返回（api.me）。 */
export interface SettingsProfile {
  id: string;
  email: string | null;
  displayName: string | null;
  role: string;
}

/** 第三方连接状态（api.oauth.list 的元素）：手动 Token 与 OAuth 授权共用一张表、两种来源。 */
export interface OAuthConnection {
  provider: "github" | "feishu";
  /** token = 手动粘贴的 Token；oauth = 官方授权（新窗口）换到的凭据。 */
  source: "token" | "oauth";
  /** Token 末 4 位提示（手动 Token 才有；OAuth 凭据不回显）。 */
  keyHint: string | null;
  scopes: string[];
  expiresAt: string | null;
  status: string;
  updatedAt: string;
}

export const OAUTH_PROVIDERS = [
  {
    id: "github" as const,
    name: "GitHub",
    hint: "粘贴 Personal Access Token 后 Agent 可读取仓库、Issue、Pull Request",
    tokenHelp:
      "在 GitHub「Settings → Developer settings → Personal access tokens」创建只读 Token（fine-grained 选仓库的 Contents / Metadata / Issues，或 classic 勾 repo + read:user），粘贴到下面保存。",
    tokenPlaceholder: "粘贴 GitHub Personal Access Token",
  },
  {
    id: "feishu" as const,
    name: "飞书",
    hint: "粘贴用户访问凭证后 Agent 可读取云盘与文档",
    tokenHelp:
      "粘贴飞书 user_access_token（用户访问凭证，需开通 drive:drive:readonly、docx:document:readonly、auth:user.id:read，有效期约 2 小时；过期后回这里重新粘贴）。",
    tokenPlaceholder: "粘贴飞书 user_access_token",
  },
];
