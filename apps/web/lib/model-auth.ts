/**
 * 模型管理（pi-ai Provider）的共享类型与纯函数：菜单、面板、Agent 模型下拉共用。
 * Provider 列表与模型目录在服务端从 pi-ai 的 builtinProviders() 枚举（见 model-auth-server.ts）。
 *
 * 凭据方式只有一种：API Key / Token（加密保存到工作区后注入 Agent）。
 * 不再走官方网页登录（OAuth）派生 —— pi-ai 的 OAuth `toAuth`/`refresh` 依赖变量
 * 动态 import，打包环境下会报 "auth derivation failed … endsWith"；API Key 链路
 * 不触发 OAuth 派生，稳定可控。存量 OAuth 行只做一次性兼容：OpenRouter 网页登录
 * 换到的本就是永久 API Key（存在 access 字段），直接当 API Key 用；其它 Provider
 * 的订阅 OAuth 凭据作废，提示用户改填 API Key。
 */

export interface ModelProviderApiKeyInfo {
  /** pi-ai 声明的登录名，如 "Anthropic API key" */
  name: string;
  /** resolve() 实际读取的环境变量名（服务端探测），如 ["ANTHROPIC_API_KEY"] */
  envVars: string[];
}

export interface ModelCredentialStatus {
  type: "api_key";
  updatedAt: string;
  /** API Key 的末 4 位提示，如 "••••1234"。 */
  keyHint?: string;
  /** 平台环境变量里的密钥（非工作区个人配置）：Web 服务端 env 探测到 OPENAI_API_KEY 等时合成。 */
  platform?: boolean;
  /**
   * 工作区个人凭据的来源：存量 OAuth 登录（归一后仍是 api_key 形态）标 "oauth"，
   * 面板据此不再展示 API Key 设置；新保存的密钥标 "api_key"。平台合成凭据不填。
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

/** 归一化后的工作区凭据：只可能是 API Key 形态（pi-ai ApiKeyCredential 的子集）。 */
export interface NormalizedModelCredential {
  type: "api_key";
  key: string;
  env?: Record<string, string>;
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 把落库的凭据 JSON 归一成 API Key 凭据（Web 目录状态与 Agent 运行时共用同一规则）：
 * - `api_key`：原样（key 非空才算数）；
 * - 存量 `oauth` 且 Provider 为 openrouter：access 即永久 API Key，转成 api_key；
 * - 其它存量 oauth（订阅账号）：返回 undefined（视为未配置，引导改填 API Key），
 *   绝不让 pi-ai 再走 OAuth 派生刷新那条链路。
 */
export function normalizeStoredModelCredential(
  providerId: string,
  raw: unknown,
): NormalizedModelCredential | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  if (record.type === "api_key") {
    const key = typeof record.key === "string" ? record.key.trim() : "";
    if (!key) return undefined;
    const env = stringRecord(record.env);
    return { type: "api_key", key, ...(env ? { env } : {}) };
  }
  if (record.type === "oauth" && providerId === "openrouter") {
    const key = typeof record.access === "string" ? record.access.trim() : "";
    if (!key) return undefined;
    return { type: "api_key", key };
  }
  return undefined;
}

/** 特殊 Provider 的额外环境变量说明（resolve 不只读 API Key 本身）。 */
const PROVIDER_NOTES: Record<string, string> = {
  "amazon-bedrock":
    "依赖 AWS 凭据链；单纯 Bearer Token 之外通常还需要 AWS Region 等环境变量——可在下方「高级环境变量」里填写。",
  "google-vertex":
    "依赖 Google Cloud ADC / 服务账号凭据，本机文件在云端不可用；如公司有服务账号 JSON，可把路径/项目等环境变量填进「高级环境变量」尝试。",
  azure: "需要 API Key 之外还配置 Azure 资源端点，请在「高级环境变量」填写 AZURE_OPENAI_API_URL 等。",
  "cloudflare-ai-gateway": "需要 API Key 之外配置 Cloudflare Account / Gateway ID，请填写「高级环境变量」。",
  "cloudflare-workers-ai": "需要 API Key 之外配置 Cloudflare Account ID，请填写「高级环境变量」。",
  radius: "动态网关 Provider；请在「高级环境变量」里填写你的 Radius gateway URL（或留空走默认）。",
  openai: "API Key 走 OpenAI 平台计费，粘贴你账户的 API Key 保存即可。",
  anthropic: "API Key 走 Anthropic 平台计费，粘贴你账户的 API Key 保存即可。",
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
        : provider.credential.source === "oauth"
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
