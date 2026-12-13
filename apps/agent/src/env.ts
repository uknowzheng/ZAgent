export interface Env {
  WORKSPACE: DurableObjectNamespace;
  R2: R2Bucket;

  AGENT_JWT_SECRET: string;
  TOKEN_ENC_KEY: string;
  A2UI_CATALOG_URL: string;
  AGENT_MODEL?: string;
  AGENT_INSTRUCTIONS?: string;

  /** 回写元数据（可选：Worker 直连 Supabase REST） */
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}
