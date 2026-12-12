import type { Models } from "@earendil-works/pi-ai/models";

/**
 * OpenRouter（默认）与直连 OpenAI（回退）共用的聊天模型选取。
 *
 * 默认走免费模型 `meta/muse-ember-1.1:free`：账户余额为 0 时付费模型
 * 会因预扣 402（Requested up to 32768 tokens...）。不用 `openrouter/free`
 * 路由是因为它可能选到额度耗尽的后端返回 429。充值后把 AGENT_MODEL
 * 改回 `openai/gpt-4.1-mini` 即可用付费模型（见 wrangler.toml）。
 */
export const DEFAULT_OPENROUTER_MODEL = "meta/muse-ember-1.1:free";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
export const PAID_OPENROUTER_MODEL = "openai/gpt-4.1-mini";

/** pi-ai 静态目录没有 `:free` 模型，运行时由 withFreeOpenRouterModels 补注册。 */
export const FREE_OPENROUTER_MODELS = [
  "openrouter/free",
  "meta/muse-ember-1.1:free",
] as const;

/**
 * 输出 token 封顶：OpenRouter 按 max_tokens 峰值预扣余额，目录默认的
 * 32768 会让小额余额直接 402。8192 足够单轮对话 + 工具调用。
 */
export const PAID_MAX_TOKENS_CAP = 8192;
export const FREE_MAX_TOKENS_CAP = 8192;

/** 目录条目的最小结构（只读 id/provider/maxTokens，其余字段靠展开克隆透传）。 */
interface CatalogModelLike {
  id: string;
  provider?: string;
  maxTokens?: number;
}

interface ProviderLike {
  getModels(): readonly CatalogModelLike[];
  getAllModels?: () => readonly CatalogModelLike[];
}

function adjustCatalog(
  catalog: readonly CatalogModelLike[],
): CatalogModelLike[] {
  const adjusted = catalog.map((model) =>
    model.id === PAID_OPENROUTER_MODEL &&
    (model.maxTokens === undefined || model.maxTokens > PAID_MAX_TOKENS_CAP)
      ? { ...model, maxTokens: PAID_MAX_TOKENS_CAP }
      : model,
  );

  const template =
    adjusted.find((model) => model.id === PAID_OPENROUTER_MODEL) ??
    adjusted.find((model) => model.provider === "openrouter") ??
    adjusted[0];
  if (!template) return adjusted;

  for (const id of FREE_OPENROUTER_MODELS) {
    if (adjusted.some((model) => model.id === id)) continue;
    const entry = {
      ...template,
      id,
      name: id,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 200000,
      maxTokens: FREE_MAX_TOKENS_CAP,
    };
    adjusted.push(entry);
  }
  return adjusted;
}

/**
 * 包装 OpenRouter provider：补注册免费模型并封顶付费模型 maxTokens。
 * `Models.getModel` 每次读都会走 `getModels()`，且这里每次都基于原
 * provider 的当前目录计算，因此 refreshModels 发布新目录后也依然生效。
 */
export function withFreeOpenRouterModels<T extends ProviderLike>(
  provider: T,
): T {
  return {
    ...provider,
    getModels: () => adjustCatalog(provider.getModels()),
    getAllModels: provider.getAllModels
      ? () => adjustCatalog(provider.getAllModels!())
      : undefined,
  } as T;
}

/**
 * 在已注册的 provider 里找一个可用聊天模型。
 * 规范引用 "provider::modelId"（「模型登录」目录里选的模型）精确命中；
 * 指定 modelId 时：OpenRouter 用完整 id（如 "openai/gpt-4.1-mini"、
 * "openrouter/free"），裸名自动补 "openai/" 前缀，找不到再回退
 * 直连 OpenAI 的同名模型。未指定时优先 OpenRouter 默认免费模型。
 */
export function getChatModel(models: Models, modelId?: string) {
  const candidates: Array<readonly [string, string]> = [];
  if (modelId) {
    const separator = modelId.indexOf("::");
    if (separator > 0) {
      candidates.push([
        modelId.slice(0, separator),
        modelId.slice(separator + 2),
      ]);
    }
  }
  if (modelId && !modelId.includes("::")) {
    candidates.push([
      "openrouter",
      modelId.includes("/") ? modelId : `openai/${modelId}`,
    ]);
    candidates.push(["openai", modelId]);
  }
  candidates.push(["openrouter", DEFAULT_OPENROUTER_MODEL]);
  candidates.push(["openai", DEFAULT_OPENAI_MODEL]);

  for (const [provider, id] of candidates) {
    const model = models.getModel(provider, id);
    if (model) return model;
  }
  return undefined;
}
