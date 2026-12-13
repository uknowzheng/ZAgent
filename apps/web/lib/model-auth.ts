/**
 * 模型管理（pi-ai Provider）的共享类型与纯函数：菜单、面板、Agent 模型下拉共用。
 * Provider 列表与模型目录在服务端从 pi-ai 的 builtinProviders() 枚举（见 model-auth-server.ts）。
 *
 * 凭据两种方式并存：API Key / Token 与官方网页登录（OAuth）。
 * OAuth 派生（toAuth/refresh）靠两端静态注册 `registerBunOAuthFlows()` 走打包内模块
 * （Web 与 Agent Worker 一致），不再走变量动态 import。已 OAuth 登录的 Provider 在面板里
 * 不展示 API Key 设置、也不使用个人 API Key（见 ModelLoginPanel）。
 */

export interface ModelProviderApiKeyInfo {
  /** pi-ai 声明的登录名，如 "Anthropic API key" */
  name: string;
  /** resolve() 实际读取的环境变量名（服务端探测），如 ["ANTHROPIC_API_KEY"] */
  envVars: string[];
}

/** 网页官方登录（OAuth）的流派，影响面板里的操作指引文案。 */
export type ModelAuthFlow = "device_code" | "browser_manual" | "device_or_browser";

export interface ModelProviderOauthInfo {
  /** pi-ai 声明的 OAuth 名，如 "Anthropic (Claude Pro/Max)" */
  name: string;
  loginLabel?: string;
  isSubscription?: boolean;
  flow: ModelAuthFlow;
}

export interface ModelCredentialStatus {
  type: "api_key" | "oauth";
  updatedAt: string;
  /** OAuth access token 过期时间（ISO）；永久 Key（OpenRouter OAuth）为 null。 */
  expiresAt?: string | null;
  /** API Key 的末 4 位提示，如 "••••1234"。 */
  keyHint?: string;
  /** 平台环境变量里的密钥（非工作区个人配置）：Web 服务端 env 探测到 OPENAI_API_KEY 等时合成。 */
  platform?: boolean;
  /**
   * 工作区个人凭据的来源：OAuth 网页登录标 "oauth"，面板据此不再展示 API Key 设置；
   * API Key 保存标 "api_key"。平台合成凭据不填。
   */
  source?: "api_key" | "oauth";
}

export interface ModelProviderCatalogEntry {
  id: string;
  name: string;
  baseUrl?: string;
  models: string[];
  modelCount: number;
  apiKey: ModelProviderApiKeyInfo | null;
  oauth: ModelProviderOauthInfo | null;
  /** 特殊 Provider 的接入说明（如 Bedrock / Vertex 需要额外环境变量）。 */
  note?: string;
  /** 平台默认通道（openai / openrouter）：Agent Worker 服务端环境变量有密钥时无需个人配置即可选用其模型。 */
  platformDefault?: boolean;
  credential: ModelCredentialStatus | null;
}

export interface ModelCatalog {
  providers: ModelProviderCatalogEntry[];
  /** model_credentials 表是否已迁移（0002）；未迁移时所有 credential 均为 null 且保存会报错。 */
  credentialsReady: boolean;
}

/** 与 pi-ai AuthEvent 对应的子集（OAuth 登录会话事件流展示用）。 */
export type ModelLoginEvent =
  | { type: "info"; message: string; links?: Array<{ url: string; label?: string }> }
  | { type: "auth_url"; url: string; instructions?: string }
  | {
      type: "device_code";
      userCode: string;
      verificationUri: string;
      intervalSeconds?: number;
      expiresInSeconds?: number;
    }
  | { type: "progress"; message: string };

export interface ModelLoginPromptOption {
  id: string;
  label: string;
  description?: string;
}

export interface ModelLoginPrompt {
  id: string;
  type: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: ModelLoginPromptOption[];
}

export interface ModelLoginSessionSnapshot {
  sessionId: string;
  providerId: string;
  status: "running" | "done" | "error" | "cancelled";
  events: ModelLoginEvent[];
  prompt: ModelLoginPrompt | null;
  error?: string;
}

/**
 * OAuth 流派分类（依 pi-ai auth/oauth 各实现）：
 * - device_code：纯设备码轮询（github-copilot / kimi-coding / meta / xai），网页天然适配；
 * - browser_manual：浏览器跳转 + 本地回调或粘贴回调 URL/验证码（anthropic / openai ChatGPT / openrouter / radius）；
 * - device_or_browser：登录时二选一（openai-codex），面板按 select 提示让用户选。
 * 不在表内的 OAuth Provider 在目录里回落 browser_manual 文案（仍可登录，步骤以流程提示为准）。
 */
const OAUTH_FLOWS: Record<string, ModelAuthFlow> = {
  "github-copilot": "device_code",
  "kimi-coding": "device_code",
  meta: "device_code",
  xai: "device_code",
  anthropic: "browser_manual",
  openai: "browser_manual",
  openrouter: "browser_manual",
  radius: "browser_manual",
  "openai-codex": "device_or_browser",
};

export function oauthFlowForProvider(providerId: string): ModelAuthFlow | undefined {
  return OAUTH_FLOWS[providerId];
}

export const OAUTH_FLOW_LABELS: Record<ModelAuthFlow, string> = {
  device_code: "设备码登录",
  browser_manual: "网页跳转登录（粘贴回调）",
  device_or_browser: "设备码 / 网页跳转登录",
};

/** 特殊 Provider 的额外环境变量说明（resolve 不只读 API Key 本身）。 */
const PROVIDER_NOTES: Record<string, string> = {
  "amazon-bedrock":
    "依赖 AWS 凭据链；单纯 Bearer Token 之外通常还需要 AWS Region 等环境变量——可在下方「高级环境变量」里填写。",
  "google-vertex":
    "依赖 Google Cloud ADC / 服务账号凭据，本机文件在云端不可用；如公司有服务账号 JSON，可把路径/项目等环境变量填进「高级环境变量」尝试。",
  azure: "需要 API Key 之外还配置 Azure 资源端点，请在「高级环境变量」填写 AZURE_OPENAI_API_URL 等。",
  "cloudflare-ai-gateway": "需要 API Key 之外配置 Cloudflare Account / Gateway ID，请填写「高级环境变量」。",
  "cloudflare-workers-ai": "需要 API Key 之外配置 Cloudflare Account ID，请填写「高级环境变量」。",
  radius: "动态网关 Provider；网页登录时若提示填写网关地址，填你的 Radius gateway URL（或留空走默认）。",
  openai: "API Key 走 OpenAI 平台计费；网页登录走 ChatGPT 订阅（Plus/Pro 等），两者都会保存为该 Provider 的登录凭据，替换保存。",
  anthropic: "API Key 走 Anthropic 平台计费；网页登录走 Claude Pro/Max 订阅额度，两者替换保存。",
};

export function providerNote(providerId: string): string | undefined {
  return PROVIDER_NOTES[providerId];
}

/**
 * 规范模型引用：`providerId::modelId`（modelId 本身可能带 /，如 openrouter 的 openai/gpt-4.1-mini）。
 * Agent 配置里存这个值；无 `::` 的旧值仍按历史语义走 OpenRouter/OpenAI（见 agent 侧 resolveConfigModel）。
 */
export function modelRefValue(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`;
}

export function parseModelRef(
  value: string | null | undefined,
): { providerId: string; modelId: string } | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const sep = trimmed.indexOf("::");
  if (sep <= 0) return undefined;
  const providerId = trimmed.slice(0, sep).trim();
  const modelId = trimmed.slice(sep + 2).trim();
  if (!providerId || !modelId) return undefined;
  return { providerId, modelId };
}

/** provider 展示排序：已配置优先，再按模型数降序，最后按名称。 */
export function sortCatalogProviders(
  providers: ModelProviderCatalogEntry[],
): ModelProviderCatalogEntry[] {
  return [...providers].sort((a, b) => {
    const logged = Number(b.credential !== null) - Number(a.credential !== null);
    if (logged !== 0) return logged;
    if (b.modelCount !== a.modelCount) return b.modelCount - a.modelCount;
    return a.name.localeCompare(b.name);
  });
}

/** Agent 模型下拉的选项：已配置 Provider 的全部模型（规范引用）+ 平台默认的 openai/openrouter。 */
export interface CatalogModelOption {
  value: string;
  label: string;
  description: string;
  keywords: string[];
}

export function catalogModelOptions(catalog: ModelCatalog): CatalogModelOption[] {
  const options: CatalogModelOption[] = [];
  for (const provider of catalog.providers) {
    const platformDefault =
      provider.platformDefault ?? (provider.id === "openai" || provider.id === "openrouter");
    if (!provider.credential && !platformDefault) continue;
    const suffix = provider.credential
      ? provider.credential.platform
        ? "平台环境变量"
        : provider.credential.source === "oauth" || provider.credential.type === "oauth"
          ? "已登录（OAuth）"
          : "已配置（API Key）"
      : "平台默认通道";
    for (const modelId of provider.models) {
      options.push({
        value: modelRefValue(provider.id, modelId),
        label: modelId,
        description: `${provider.name} · ${suffix}`,
        keywords: [provider.id, provider.name, modelId],
      });
    }
  }
  return options;
}
