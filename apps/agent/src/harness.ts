import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { createModels, type MutableModels, type Provider } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { CredentialStore } from "@earendil-works/pi-ai";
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
import { createConnectorsExtension } from "./tools/connectors.js";
import { createSubagentExtension } from "./tools/subagent.js";
import { todoExtension } from "./tools/todo.js";
import { createUiExtension } from "./tools/ui.js";

// Workers 打包后 pi-ai 的变量动态 import 无法解析（import.meta.url 为 undefined），
// OAuth 凭据派生（toAuth/refresh）会直接崩。静态注册全部 OAuth 流程让 lazyOAuth 走打包内模块，
// 与 Web 端一致；支持 OAuth 登录的 Provider 凭据在此原样交给 pi-ai 派生。
registerBunOAuthFlows();

export function buildModels(env: Env, credentials?: CredentialStore): MutableModels {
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

  const models = createModels(credentials ? { credentials } : undefined);
  models.setProvider(openaiProvider());
  // 补注册免费模型（静态目录没有 :free 条目）并封顶付费模型 maxTokens，防 402 预扣爆表。
  // 注册不再依赖 env 密钥：用户在「模型管理」保存的 OpenRouter 凭据同样走这里；
  // 无任何凭据时 getAuth 返回 undefined，由上层报友好的「未登录」错误。
  models.setProvider(withFreeOpenRouterModels(openrouterProvider()));
  return models;
}

/** pi-ai 全部内置 Provider 的工厂结果只构造一次（进程级），按 id 分发注册。 */
let cachedBuiltinProviders: Provider[] | undefined;
function builtinProviderById(providerId: string): Provider | undefined {
  if (!cachedBuiltinProviders) cachedBuiltinProviders = builtinProviders();
  return cachedBuiltinProviders.find((provider) => provider.id === providerId);
}

/**
 * 按需把某 Provider 注册进 Models（用户登录过的才注册，避免全量注册的体积/冷启成本）。
 * 已注册则跳过；找不到（动态 Provider 如 radius 的网关变体）返回 false。
 */
export function registerModelProvider(models: MutableModels, providerId: string): boolean {
  if (models.getProvider(providerId)) return true;
  const provider = builtinProviderById(providerId);
  if (!provider) return false;
  models.setProvider(
    providerId === "openrouter"
      ? (withFreeOpenRouterModels(provider) as Provider)
      : provider,
  );
  return true;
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

  // 第三方账号 Connector（GitHub / 飞书，只读；token 从 oauth_connections 取）
  registry.install(createConnectorsExtension(env, runtime));

  // A2UI 交互界面
  registry.install(createUiExtension(runtime));

  return registry;
}
