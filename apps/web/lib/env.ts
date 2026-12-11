/** 服务端环境变量读取。缺失时尽早失败，避免运行到一半才报错。 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing env: ${name}`);
  return value;
}

export function optionalEnv(name: string): string | undefined {
  return process.env[name] || undefined;
}

export const serverEnv = {
  get supabaseUrl() {
    return requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  },
  get supabaseAnonKey() {
    return requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  },
  get supabaseServiceKey() {
    return requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  },
  get agentJwtSecret() {
    return requireEnv("AGENT_JWT_SECRET");
  },
  get agentWorkerUrl() {
    return requireEnv("AGENT_WORKER_URL").replace(/\/+$/, "");
  },
  get r2AccountId() {
    return requireEnv("R2_ACCOUNT_ID");
  },
  get r2AccessKeyId() {
    return requireEnv("R2_ACCESS_KEY_ID");
  },
  get r2SecretAccessKey() {
    return requireEnv("R2_SECRET_ACCESS_KEY");
  },
  get r2Bucket() {
    return requireEnv("R2_BUCKET");
  },
  get tokenEncKey() {
    return requireEnv("TOKEN_ENC_KEY");
  },
};
