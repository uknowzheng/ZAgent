-- ============================================================
-- ZAgent · 模型登录凭据（pi-ai Provider 的 API Key / OAuth）
-- 说明：
--   1. credential_enc 是 pi-ai Credential JSON（api_key 或 oauth）AES-GCM 加密后的文本
--      （与 oauth_connections / mcp_servers.headers_enc 同一 TOKEN_ENC_KEY）
--   2. provider 是 pi-ai Provider.id（anthropic / openai / google / …）
--   3. Agent Worker 用 service_role 读取并按需刷新 OAuth token（绕过 RLS）
-- ============================================================

create table public.model_credentials (
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  provider        text not null,
  credential_type text not null check (credential_type in ('api_key', 'oauth')),
  credential_enc  text not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (workspace_id, provider)
);

create trigger trg_model_credentials_updated
before update on public.model_credentials
for each row execute function public.touch_updated_at();

alter table public.model_credentials enable row level security;

create policy model_credentials_all_owner on public.model_credentials
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

notify pgrst, 'reload schema';
