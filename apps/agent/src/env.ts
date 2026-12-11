export interface Env {
  WORKSPACE: DurableObjectNamespace;
  R2: R2Bucket;

  /** 直连 OpenAI 的密钥（回退通道，与 OPENROUTER_API_KEY 二选一）。 */
  OPENAI_API_KEY?: string;
  /** OpenRouter 密钥（有值时默认走 OpenRouter，见 harness.resolveModel）。 */
  OPENROUTER_API_KEY?: string;
  AGENT_JWT_SECRET: string;
  TOKEN_ENC_KEY: string;
  A2UI_CATALOG_URL: string;
  AGENT_MODEL?: string;
  AGENT_INSTRUCTIONS?: string;

  /** 回写元数据（可选：Worker 直连 Supabase REST） */
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}
