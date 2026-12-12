/**
 * 第三方连接器（GitHub / 飞书）的手动 Token 配置：用户分别粘贴 Personal Access Token /
 * user_access_token，服务端验一次后加密存入 `oauth_connections` 表（历史表名保留，
 * scopes 存 `manual_token` 标记），Agent 的 Connector 工具直接用该 Token 调外部 API。
 * 不再提供 OAuth 授权/刷新链路。
 */
export type ConnectorProvider = "github" | "feishu";

/** 手动 Token 配置在 `oauth_connections.scopes` 中的来源标记（与 Web 保存、Agent 读取共用语义）。 */
export const MANUAL_TOKEN_SCOPE = "manual_token";

const PROVIDER_LABELS: Record<ConnectorProvider, string> = {
  github: "GitHub",
  feishu: "飞书",
};

/** 归一化手动粘贴的 Token：trim、可脱掉误粘的 `Bearer ` 前缀与成对引号；空/过短返回空串由调用方报错。 */
export function normalizeManualToken(raw: string): string {
  let token = raw.trim();
  token = token.replace(/^bearer\s+/i, "").trim();
  token = token.replace(/^["']+|["']+$/g, "").trim();
  // 去掉 Bearer 前缀后可能还带空格分隔的残留，token 本身不含空白
  token = token.split(/\s+/)[0] ?? "";
  return token;
}

export interface ProviderTokenValidation {
  accountLabel: string | null;
}

/**
 * 保存前用服务商 API 验一次 Token（GitHub /user、飞书云盘列表）：
 * 明确无效（401 / 业务码拒绝）抛中文错误；网络抖动等不明确失败也抛错但提示重试，
 * 不把明显无效的 Token 静默存进去让 Agent 第一次调用才爆炸。
 */
export async function validateProviderToken(
  provider: ConnectorProvider,
  token: string,
): Promise<ProviderTokenValidation> {
  const label = PROVIDER_LABELS[provider];
  try {
    if (provider === "github") {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "ZAgent",
        },
      });
      if (response.status === 401) {
        throw new Error(`${label} Token 无效（401）：请检查是否粘贴完整、是否已过期或被撤销。`);
      }
      if (!response.ok) {
        throw new Error(`${label} Token 校验未通过 (${response.status})，请稍后重试。`);
      }
      const data = (await response.json().catch(() => null)) as { login?: string } | null;
      return { accountLabel: data?.login ?? null };
    }

    const response = await fetch(
      "https://open.feishu.cn/open-apis/drive/v1/files?page_size=1",
      { headers: { authorization: `Bearer ${token}` } },
    );
    const payload = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
    } | null;
    if (response.status === 401 || (payload && payload.code !== 0 && payload.code !== undefined)) {
      const detail = payload?.msg ? `：${payload.msg}` : "";
      throw new Error(
        `${label} Token 无效（${response.status === 401 ? 401 : payload?.code ?? response.status}）${detail}。请确认粘贴的是 user_access_token 且未过期（约 2 小时）。`,
      );
    }
    if (!response.ok) {
      throw new Error(`${label} Token 校验未通过 (${response.status})，请稍后重试。`);
    }
    return { accountLabel: null };
  } catch (error) {
    if (error instanceof Error && /Token (无效|校验未通过)/.test(error.message)) throw error;
    throw new Error(
      `${label} Token 校验请求失败（网络问题？），请稍后重试：${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

export function isConnectorProvider(value: string): value is ConnectorProvider {
  return value === "github" || value === "feishu";
}
