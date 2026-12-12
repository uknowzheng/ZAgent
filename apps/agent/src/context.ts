/**
 * 每个 DO 对应一个 workspace；工具在运行时需要 workspace 上下文
 * （例如查 Skill 定义、访问第三方连接器凭据）。Harness 在构造时打开，
 * 而 workspaceId 只有首个请求到达时才知道，因此用一个可写的上下文对象共享。
 */
import type { LoadedMcpServerRef, LoadedSkillRef } from "./agent-config.js";
import type { ConnectorProviderId } from "./connector-connections.js";

export interface AgentRuntimeContext {
  workspaceId?: string;
  userId?: string;
  /** 客户端在 hello 中声明的 catalog 列表（来自 @a2ui/react 渲染器）。 */
  catalogIds?: string[];
  /** 当前会话模式：plan 不允许写文件 / 执行副作用工具。 */
  mode?: "plan" | "execute";
  /** 主 Agent 配置在设置中启用的工具名单（空 = 全部）；工具拦截钩子每次调用时读取。 */
  mainAgentToolNames?: string[];
  /** 主 Agent 显示名（配置在设置中修改后从下一轮对话生效）。 */
  mainAgentName?: string;
  /**
   * 当前 Agent 已加载的 Skills（按其 skill_ids 收窄后的已启用列表）。
   * undefined = 未设范围（无配置行时回退到执行期按名查已启用 Skill 的历史行为）。
   */
  loadedSkills?: LoadedSkillRef[];
  /** 当前 Agent 已加载的 MCP Servers；undefined 语义同上。 */
  loadedMcpServers?: LoadedMcpServerRef[];
  /** 当前工作区已授权连接的第三方账号（供 Connector 工具取凭据 / 能力清单提示）。 */
  connectedProviders?: ConnectorProviderId[];
}

export function createRuntimeContext(): AgentRuntimeContext {
  return {};
}
