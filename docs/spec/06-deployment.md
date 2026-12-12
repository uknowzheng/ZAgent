# 06 · 部署与运维

## 1. 平台与区域

| 组件 | 平台 | 计划 | 说明 |
|---|---|---|---|
| Web / BFF | Vercel | Hobby | Next.js App Router，Node runtime |
| Agent Worker | Cloudflare Workers | Free/Paid | `nodejs_compat` |
| Durable Object | Cloudflare DO（SQLite） | 按官方额度 | 1 / workspace |
| 文件 | Cloudflare R2 | Free | 10GB 存储、出站免费 |
| DB / Auth | Supabase | Free | Postgres 500MB、Auth |
| 域名 | 自有 | — | `app.` / `agent.` 子域 |

> 上线前必须核实：Cloudflare 免费计划是否包含 SQLite-backed DO，以及 DO 存储/请求/时长/WS 计费。

## 2. 仓库结构（目标）

```
ZAgent/
├── apps/
│   ├── web/                 # Next.js（Vercel）
│   └── agent/               # Cloudflare Worker + DO
├── packages/
│   └── shared/              # 类型、事件协议、skill schema、zod
├── supabase/
│   └── migrations/          # SQL 迁移
├── docs/
│   ├── product_desc.md
│   ├── spec.md
│   ├── spec/
│   └── tech/
└── package.json             # pnpm workspaces
```

## 3. Vercel（apps/web）

### 3.1 配置

```jsonc
// apps/web/package.json
{
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "lint": "next lint",
    "typecheck": "tsc --noEmit"
  }
}
```

### 3.2 环境变量

| 变量 | 用途 |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase 项目 URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | BFF 服务端（勿暴露） |
| `AGENT_JWT_SECRET` | 签发短期 JWT |
| `AGENT_WORKER_URL` | `https://agent.zagent.dev` |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | R2 签名 |
| `R2_BUCKET` | `zagent-files` |
| `TOKEN_ENC_KEY` | 第三方 token 加密 |
| `GITHUB_CLIENT_ID/SECRET` | 可选，GitHub OAuth：Web 授权换 token + Agent 过期刷新（两边配同一组）；不配可直接在设置里粘贴 GitHub PAT |
| `FEISHU_APP_ID/SECRET` | 可选，飞书 OAuth：同上；飞书应用后台需预开 `offline_access`、`drive:drive:readonly`、`docx:document:readonly`、`auth:user.id:read`；不配可直接在设置里粘贴飞书 `user_access_token`（约 2 小时有效） |

### 3.3 路由保护

- `middleware.ts` 校验 Supabase session，未登录跳 `/login`。
- `/api/*` 默认校验 JWT，`/api/agent/*` 额外校验 service 签名。

## 4. Cloudflare（apps/agent）

### 4.1 wrangler.toml

```toml
name = "zagent-agent"
main = "src/index.ts"
compatibility_date = "2025-06-01"
compatibility_flags = ["nodejs_compat"]

[[durable_objects.bindings]]
name = "WORKSPACE"
class_name = "WorkspaceAgent"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["WorkspaceAgent"]

[[r2_buckets]]
binding = "R2"
bucket_name = "zagent-files"

[vars]
A2UI_CATALOG_URL = "https://zagent.dev/catalogs/basic/v1/catalog.json"
```

### 4.2 入口

```ts
export { WorkspaceAgent } from "./workspace-agent";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const token = extractToken(req);
    const claims = await verifyJwt(token, env.AGENT_JWT_SECRET);
    if (!claims) return new Response("unauthorized", { status: 401 });

    const url = new URL(req.url);
    const ws = url.pathname.split("/")[3]; // /v1/workspaces/:ws/...
    if (!ws || ws !== claims.ws) return new Response("forbidden", { status: 403 });

    const id = env.WORKSPACE.idFromName(ws);
    return env.WORKSPACE.get(id).fetch(req);
  },
};
```

### 4.3 密钥

```bash
wrangler secret put AGENT_JWT_SECRET
wrangler secret put OPENAI_API_KEY
wrangler secret put TOKEN_ENC_KEY
```

### 4.4 本地开发

```bash
pnpm --filter @zagent/agent dev   # wrangler dev
pnpm --filter @zagent/web dev     # next dev
```

## 5. Supabase

```bash
supabase init
supabase link --project-ref <ref>
supabase db push
```

- 迁移文件：`supabase/migrations/*.sql`（以 `docs/spec/02-data-model.sql` 为初始版本）。
- 首次注册后调用 `ensure_workspace()` 创建工作区。
- RLS 全表开启；service_role 仅服务端使用。

## 6. R2

- Bucket：`zagent-files`（private）。
- Key 规范：`ws/{workspaceId}/uploads/{uuid}-{safeName}`。
- CORS：允许 `https://app.zagent.dev` 的 GET/PUT。
- 生命周期：可选 30 天清理孤立上传。
- 预签名 URL 有效期：上传 10 分钟，下载 5 分钟。

## 7. CI/CD

```yaml
# .github/workflows/ci.yml
name: ci
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm lint
      - run: pnpm test
      - run: pnpm --filter @zagent/web build
      - run: pnpm --filter @zagent/agent deploy --dry-run
```

部署：
- `main` 推送 → Vercel 自动部署 web。
- `apps/agent` 变更 → GitHub Action 执行 `wrangler deploy`。
- Supabase 迁移 → 手动或受控 Action。

## 8. 监控与告警

| 项 | 方式 |
|---|---|
| Worker 错误 | Cloudflare Analytics / `onReport` 上报 |
| DO 存储 | Cloudflare 指标 |
| LLM 成本 | `token_usage` 日汇总 |
| 前端错误 | Vercel Analytics（可选 Sentry） |
| 可用性 | 外部 uptime 检查 |

## 9. 限额与容量（MVP）

| 资源 | 限额 | 估算 |
|---|---|---|
| R2 | 10GB 免费 | 50MB × 200 用户 |
| Supabase DB | 500MB | 元数据很轻，足够 |
| DO | 以官方为准 | 1 DO/工作区 |
| Vercel | Hobby | 前端/BFF 轻量 |
| LLM | 按预算 | 需设日/月上限 |

## 10. 上线检查清单

- [ ] Supabase 迁移执行成功，RLS 生效
- [ ] `ensure_workspace()` 注册后可用
- [ ] Worker JWT 验签通过，跨工作区访问被拒
- [ ] DO alarm / resume 在驱逐后恢复
- [ ] R2 上传/下载/删除闭环
- [ ] 文件深度/大小/配额校验生效
- [ ] A2UI catalog 能力协商 + 渲染 + action 回传
- [ ] 第三方连接：手动 Token 配置（GitHub PAT / 飞书 user_access_token）或 OAuth 授权/刷新/撤销；模型凭据一律 API Key / Token，不走 OAuth 派生
- [ ] 开发面板仅 dev 可见
- [ ] 限流与成本上限
- [ ] 备份与恢复演练

## 11. 回滚

- Web：Vercel 控制台回滚到上一部署。
- Agent：`wrangler rollback`。
- DB：迁移只做增量；破坏性变更需双写/回填。
- pi-durable：锁版本；升级前跑回归。

## 12. 已知风险

1. pi-durable 为 Experimental，API 可能破坏性变更。
2. Cloudflare 免费 DO 额度需确认。
3. `@a2ui/agent` 在 Workers 的兼容性需 M0 验证。
4. Workers 无 bash，代码型 Skill 需额外方案。
5. Supabase 免费项目长期不活跃可能暂停（需定期活动）。
