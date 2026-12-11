-- ============================================================
-- ZAgent · Supabase Postgres Schema (MVP)
-- 说明：
--   1. 仅存元数据；消息正文 / run / trace 存在 pi-durable（DO SQLite）
--   2. 文件对象存 R2，这里只存元数据与 r2_key
--   3. 所有业务表启用 RLS，按 workspace owner 隔离
--   4. DO 使用 service_role key 回写，绕过 RLS
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- 枚举 ----------
create type public.member_role     as enum ('user', 'dev');
create type public.session_mode    as enum ('plan', 'execute');
create type public.file_type       as enum ('file', 'folder');
create type public.agent_kind      as enum ('main', 'sub');
create type public.mcp_transport   as enum ('http', 'sse');
create type public.oauth_provider  as enum ('github', 'feishu');
create type public.oauth_status    as enum ('active', 'expired', 'revoked');

-- ---------- 通用 updated_at ----------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- profiles
-- ============================================================
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text,
  display_name text,
  avatar_url   text,
  role         public.member_role not null default 'user',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger trg_profiles_updated
before update on public.profiles
for each row execute function public.touch_updated_at();

-- 新用户自动建 profile
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger trg_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ============================================================
-- workspaces（MVP：一个用户一个工作区）
-- ============================================================
create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null default '我的工作区',
  quota_bytes bigint not null default 52428800, -- 50MB
  used_bytes  bigint not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint workspaces_used_nonneg check (used_bytes >= 0),
  constraint workspaces_quota_positive check (quota_bytes > 0)
);

create unique index uq_workspaces_owner on public.workspaces (owner_id);

create trigger trg_workspaces_updated
before update on public.workspaces
for each row execute function public.touch_updated_at();

-- ============================================================
-- sessions
-- ============================================================
create table public.sessions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  parent_id         uuid, -- 所在文件夹（files.type='folder' 的 id，NULL = 根目录）；FK 在 files 建表后补加
  sort_order        double precision not null default 1000, -- 同一文件夹内的手动排序（间隔取中点，见 lib/sessions.ts）
  title             text not null default '新会话',
  mode              public.session_mode not null default 'execute',
  pi_conversation_id text,
  archived          boolean not null default false,
  last_message_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index idx_sessions_workspace_recent
  on public.sessions (workspace_id, last_message_at desc nulls last);

create trigger trg_sessions_updated
before update on public.sessions
for each row execute function public.touch_updated_at();

-- ============================================================
-- files（文件树，多级 ≤ 5）
-- ============================================================
create table public.files (
  id          uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_id   uuid,
  type        public.file_type not null,
  name        text not null,
  mime        text,
  size_bytes  bigint not null default 0,
  r2_key      text,
  depth       smallint not null default 1 check (depth between 1 and 5),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint files_name_not_empty check (length(btrim(name)) > 0),
  constraint files_size_nonneg check (size_bytes >= 0),
  constraint files_r2_required_for_file check (type = 'folder' or r2_key is not null),
  unique (id, workspace_id),
  unique (workspace_id, parent_id, name)
);

-- 父节点必须属于同一 workspace
alter table public.files
  add constraint files_parent_fk
  foreign key (parent_id, workspace_id)
  references public.files (id, workspace_id)
  on delete cascade;

create index idx_files_workspace_parent on public.files (workspace_id, parent_id, type, name);

-- 根目录下 parent_id 为 NULL，普通唯一约束不生效；用 coalesce 兜底
create unique index uq_files_workspace_parent_name
  on public.files (
    workspace_id,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    name
  );

create trigger trg_files_updated
before update on public.files
for each row execute function public.touch_updated_at();

-- 计算 depth + 校验父节点
create or replace function public.files_before_write()
returns trigger
language plpgsql
as $$
declare
  parent_depth smallint;
begin
  if new.parent_id is null then
    new.depth := 1;
  else
    select depth into parent_depth
    from public.files
    where id = new.parent_id and workspace_id = new.workspace_id;

    if parent_depth is null then
      raise exception 'parent folder not found in workspace';
    end if;

    new.depth := parent_depth + 1;
    if new.depth > 5 then
      raise exception 'max folder depth is 5';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_files_depth
before insert or update of parent_id, workspace_id on public.files
for each row execute function public.files_before_write();

-- 文件大小变动时维护 used_bytes（只统计 type='file'）
create or replace function public.files_update_usage()
returns trigger
language plpgsql
as $$
begin
  if (tg_op = 'INSERT' and new.type = 'file') then
    update public.workspaces set used_bytes = used_bytes + new.size_bytes where id = new.workspace_id;
  elsif (tg_op = 'DELETE' and old.type = 'file') then
    update public.workspaces set used_bytes = greatest(0, used_bytes - old.size_bytes) where id = old.workspace_id;
  elsif (tg_op = 'UPDATE') then
    if old.type = 'file' and new.type = 'file' and new.size_bytes <> old.size_bytes then
      update public.workspaces set used_bytes = greatest(0, used_bytes - old.size_bytes + new.size_bytes) where id = new.workspace_id;
    elsif old.type = 'file' and new.type = 'folder' then
      update public.workspaces set used_bytes = greatest(0, used_bytes - old.size_bytes) where id = new.workspace_id;
    elsif old.type = 'folder' and new.type = 'file' then
      update public.workspaces set used_bytes = used_bytes + new.size_bytes where id = new.workspace_id;
    end if;
  end if;
  return null;
end;
$$;

create trigger trg_files_usage
after insert or update or delete on public.files
for each row execute function public.files_update_usage();

-- 会话归属文件夹：用单列外键（复合外键的 SET NULL 会连带 workspace_id 置空，与 NOT NULL 冲突）。
-- 父节点必须与会话同属一个 workspace 由 BFF 层校验（parentDepth）。删除文件夹时，
-- 其中会话的 parent_id 自动置空回到根目录（文件随 ON DELETE CASCADE 一并删除）。
alter table public.sessions
  add constraint sessions_parent_fk
  foreign key (parent_id)
  references public.files (id)
  on delete set null;

create index idx_sessions_workspace_parent
  on public.sessions (workspace_id, parent_id, sort_order, last_message_at desc nulls last);

-- ============================================================
-- skills（声明式工作流）
-- ============================================================
create table public.skills (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null,
  description  text,
  manifest     jsonb not null default '{}'::jsonb,
  enabled      boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, name)
);

create trigger trg_skills_updated
before update on public.skills
for each row execute function public.touch_updated_at();

-- ============================================================
-- mcp_servers
-- ============================================================
create table public.mcp_servers (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null,
  transport    public.mcp_transport not null default 'http',
  endpoint     text not null,
  headers_enc  text, -- AES-GCM 加密后的 JSON
  enabled      boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, name)
);

create trigger trg_mcp_updated
before update on public.mcp_servers
for each row execute function public.touch_updated_at();

-- ============================================================
-- agents（主 / 子 Agent 配置）
-- ============================================================
create table public.agents (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  kind          public.agent_kind not null default 'main',
  name          text not null,
  model         text,
  system_prompt text,
  tool_names    jsonb not null default '[]'::jsonb,
  skill_ids     uuid[] not null default '{}',
  mcp_ids       uuid[] not null default '{}',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index uq_agents_one_main
  on public.agents (workspace_id)
  where kind = 'main';

create index idx_agents_workspace on public.agents (workspace_id, kind);

create trigger trg_agents_updated
before update on public.agents
for each row execute function public.touch_updated_at();

-- ============================================================
-- oauth_connections（GitHub / 飞书）
-- ============================================================
create table public.oauth_connections (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  provider    public.oauth_provider not null,
  access_enc  text not null,
  refresh_enc text,
  scopes      text[] not null default '{}',
  expires_at  timestamptz,
  status      public.oauth_status not null default 'active',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, provider)
);

create trigger trg_oauth_updated
before update on public.oauth_connections
for each row execute function public.touch_updated_at();

-- ============================================================
-- token_usage（DO 汇总回写；明细在 pi-durable）
-- ============================================================
create table public.token_usage (
  id            bigint generated always as identity primary key,
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  session_id    uuid references public.sessions (id) on delete set null,
  run_id        text,
  model         text,
  input_tokens  bigint not null default 0,
  output_tokens bigint not null default 0,
  cached_tokens bigint not null default 0,
  cost_usd      numeric(12, 6) not null default 0,
  created_at    timestamptz not null default now()
);

create index idx_token_usage_workspace on public.token_usage (workspace_id, created_at desc);
create index idx_token_usage_session on public.token_usage (session_id, created_at desc);

-- ============================================================
-- 权限辅助函数
-- ============================================================
create or replace function public.is_workspace_owner(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = ws and w.owner_id = auth.uid()
  );
$$;

-- ============================================================
-- RLS
-- ============================================================
alter table public.profiles          enable row level security;
alter table public.workspaces        enable row level security;
alter table public.sessions          enable row level security;
alter table public.files             enable row level security;
alter table public.skills            enable row level security;
alter table public.mcp_servers       enable row level security;
alter table public.agents            enable row level security;
alter table public.oauth_connections enable row level security;
alter table public.token_usage       enable row level security;

-- profiles
create policy profiles_select_self on public.profiles
  for select using (id = auth.uid());
create policy profiles_update_self on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- workspaces
create policy workspaces_all_owner on public.workspaces
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- sessions
create policy sessions_all_owner on public.sessions
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

-- files
create policy files_all_owner on public.files
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

-- skills
create policy skills_all_owner on public.skills
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

-- mcp_servers
create policy mcp_all_owner on public.mcp_servers
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

-- agents
create policy agents_all_owner on public.agents
  for all using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

-- oauth_connections
create policy oauth_all_self on public.oauth_connections
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- token_usage：用户可读自己的；写入由 DO service_role 完成
create policy token_usage_select_owner on public.token_usage
  for select using (public.is_workspace_owner(workspace_id));

-- ============================================================
-- 初始化工作区（注册后调用；也可在 BFF 中惰性创建）
-- ============================================================
create or replace function public.ensure_workspace()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  ws uuid;
begin
  select id into ws from public.workspaces where owner_id = auth.uid();
  if ws is null then
    insert into public.workspaces (owner_id) values (auth.uid()) returning id into ws;
    insert into public.agents (workspace_id, kind, name, system_prompt)
    values (ws, 'main', '主 Agent', 'You are ZAgent, a helpful assistant.');
  end if;
  return ws;
end;
$$;

-- 刷新 PostgREST schema 缓存（否则 REST 会报 Could not find the table ... in the schema cache）
notify pgrst, 'reload schema';
