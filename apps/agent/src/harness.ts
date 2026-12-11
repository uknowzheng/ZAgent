import { createModels } from "@earendil-works/pi-ai/models";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import {
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  withFreeOpenRouterModels,
} from "./chat-model.js";
import { createRegistry } from "@earendil-works/pi-durable";
import type { Env } from "./env.js";
import type { AgentRuntimeContext } from "./context.js";
import { SkillGuard, createToolGuard } from "./registry.js";
import { createFilesExtension } from "./files/extension.js";
import { createMcpExtension } from "./mcp/extension.js";
import { createSkillExtension } from "./skills/executor.js";
import { createSubagentExtension } from "./tools/subagent.js";
import { todoExtension } from "./tools/todo.js";
import { createUiExtension } from "./tools/ui.js";

export function buildModels(env: Env) {
  // pi-ai 的 provider 从 process.env 读取密钥；Workers 的 nodejs_compat 下 process.env 可写。
  const processLike = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process;
  if (processLike?.env) {
    try {
      if (env.OPENAI_API_KEY) processLike.env.OPENAI_API_KEY = env.OPENAI_API_KEY;
      if (env.OPENROUTER_API_KEY) processLike.env.OPENROUTER_API_KEY = env.OPENROUTER_API_KEY;
    } catch {
      // process.env 不可写时，依赖 provider 的显式凭据配置
    }
  }

  const models = createModels();
  models.setProvider(openaiProvider());
  // 补注册免费模型（静态目录没有 :free 条目）并封顶付费模型 maxTokens，防 402 预扣爆表。
  if (env.OPENROUTER_API_KEY)
    models.setProvider(withFreeOpenRouterModels(openrouterProvider()));
  return models;
}

/** 有 OpenRouter 密钥时默认走 OpenRouter（未配置 AGENT_MODEL 时为免费路由 openrouter/free），否则回退直连 OpenAI。 */
export function resolveModel(env: Env) {
  if (env.OPENROUTER_API_KEY) {
    return { provider: "openrouter", modelId: env.AGENT_MODEL ?? DEFAULT_OPENROUTER_MODEL };
  }
  return { provider: "openai", modelId: env.AGENT_MODEL ?? DEFAULT_OPENAI_MODEL };
}

export function buildRegistry(env: Env, runtime: AgentRuntimeContext) {
  const registry = createRegistry();

  // AOP：Skill 执行拦截（审计 / 权限 / 限流）
  registry.install(SkillGuard);

  // 主 Agent 工具开关兜底拦截（设置「Agent 设置」中配置）
  registry.install(createToolGuard(runtime));

  // 计划任务
  registry.install(todoExtension);

  // 声明式 Skill 执行
  registry.install(createSkillExtension(env, runtime));

  // 子 Agent（以工具方式调用，可按 agentName 加载子 Agent 配置）
  registry.install(createSubagentExtension(env, runtime));

  // 工作区文件（R2 + Supabase 元数据）
  registry.install(createFilesExtension(env, runtime));

  // MCP 工具桥接
  registry.install(createMcpExtension(env, runtime));

  // A2UI 交互界面
  registry.install(createUiExtension(runtime));

  return registry;
}
