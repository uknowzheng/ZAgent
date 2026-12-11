# ZAgent 技术规格（Spec）

> 版本：v1.0 ｜ 阶段：MVP / Demo ｜ 上游：`docs/product_desc.md`

## 文档索引

| 文档 | 内容 |
|---|---|
| [01-architecture.md](./spec/01-architecture.md) | 总体架构、组件职责、关键流程、时序 |
| [02-data-model.sql](./spec/02-data-model.sql) | Supabase 建表、枚举、索引、RLS |
| [03-api-events.md](./spec/03-api-events.md) | BFF API、Worker API、WebSocket 事件、A2UI 消息、错误码 |
| [04-agent-runtime.md](./spec/04-agent-runtime.md) | pi-durable + Durable Object、工具、模式、子 Agent、可观测 |
| [05-skill-a2ui.md](./spec/05-skill-a2ui.md) | 声明式 Skill、AOP、A2UI 接入与回放 |
| [06-deployment.md](./spec/06-deployment.md) | Vercel / Cloudflare / Supabase / R2、环境变量、CI/CD、限额 |
| [../tech/implementation-plan.md](../tech/implementation-plan.md) | 仓库结构、实施顺序、任务拆解、验收标准 |

## 1. 定稿决策

| 决策 | 结论 | 原因 |
|---|---|---|
| Agent 运行时 | **Cloudflare Workers + Durable Objects** | pi-durable 原生支持 DO SQLite；单写者 |
| Agent 框架 | **`@earendil-works/pi-durable`**（Experimental，锁版本） | 持久化对话/任务/工具/用量 |
| DO 粒度 | **1 个 DO / workspace** | 天然隔离 + 单写者；同工作区会话串行可接受 |
| 文件存储 | **Cloudflare R2** | 与 DO 同厂商、出站免费；Supabase 只做元数据 |
| 数据库 / 鉴权 | **Supabase**（Postgres + Auth） | 免费套餐够 MVP |
| 消息正文 | **只存 pi-durable（DO SQLite）** | 避免双写不一致 |
| Skill | **声明式**（http/llm/transform/output） | Workers 不能跑 bash；MVP 最快 |
| 子 Agent | **作为主 Agent 的工具** | pi-durable 原生 task-owned conversation |
| A2UI | **官方 A2UI v1.0**（`@a2ui/react` + `@a2ui/agent`） | 声明式、安全、原生渲染 |
| Web 传输 | **WebSocket 直连 Worker** | 避开 Vercel 函数时长限制 |

## 2. 架构总览

```
┌───────────────────────────── Browser ─────────────────────────────┐
│  Next.js 前端（Vercel）                                            │
│   ├─ Supabase Auth（登录/注册）                                     │
│   ├─ BFF API（元数据 / 文件签名 / JWT）                             │
│   └─ @a2ui/react 渲染器                                            │
└───────────────┬───────────────────────────────┬───────────────────┘
                │ HTTPS                          │ WSS
                ▼                                ▼
┌──────────────────────────┐        ┌──────────────────────────────┐
│ Vercel (Next.js)         │        │ Cloudflare Worker            │
│  - API Routes            │        │  - 验签 / 路由               │
│  - R2 signed URL         │        │  - Durable Object (1/ws)     │
│  - 回写同步               │        │      ├─ pi-durable Harness   │
└───────────┬──────────────┘        │      ├─ DO SQLite            │
            │                       │      ├─ R2ExecutionEnv       │
            ▼                       │      └─ A2UI generator       │
┌──────────────────────────┐        └──────────────┬───────────────┘
│ Supabase                 │                       │
│  - Auth                  │                       ▼
│  - Postgres (元数据/RLS)  │        ┌──────────────────────────────┐
└──────────────────────────┘        │ Cloudflare R2（文件源）       │
                                    └──────────────────────────────┘
```

## 3. 职责边界

| 组件 | 负责 | 不负责 |
|---|---|---|
| Vercel / Next.js | UI、登录态、元数据 CRUD、文件签名 URL、短期 JWT、用量回写接收 | 不跑 Agent、不存消息正文 |
| Cloudflare Worker | 鉴权验签、请求路由、DO 寻址 | 不做业务持久化 |
| Durable Object | pi-durable Harness、对话/任务/工具/用量、A2UI 编译 | 不存用户资料 |
| Supabase | Auth、元数据、RLS | 不存消息正文、不存文件 |
| R2 | 文件对象 | 不存元数据 |
| A2UI | 声明式界面协议 | 不执行任意代码 |

## 4. 关键流程

### 4.1 登录

```
Browser → Supabase Auth (email/password) → session
Browser → Vercel BFF (带 Supabase JWT) → 校验 → 返回用户资料/工作区
```

### 4.2 建立 Agent 连接

```
Browser → Vercel BFF /api/agent-token
        ← 短期 JWT（sub=userId, ws=workspaceId, exp=5min）
Browser → WSS wss://agent/.../stream?token=...
Worker  → 验签 → env.WORKSPACE.idFromName(ws) → DO.fetch()
DO      → WebSocket 接入
```

### 4.3 发送消息

```
Browser → WS { type:"submit", sessionId, text, attachments, mode }
DO      → 映射 session → pi conversation
        → root.submit({ type:"input", content, entry })
        → 流式推送 message.delta / tool.call / a2ui / todo / usage
        → 结束写回 Supabase（last_message_at / token_usage）
Browser ← WS 事件，逐块渲染
```

### 4.4 上传文件

```
Browser → Vercel BFF /api/files/upload-url → R2 signed PUT
Browser → R2 直传
Browser → Vercel BFF /api/files 登记元数据（校验配额/深度/MIME）
DO      → 需要时通过 R2ExecutionEnv 读取
```

### 4.5 A2UI 交互

```
Agent 输出 A2UI Express/Direct JSON
DO    → @a2ui/agent 编译 + 校验 → wire messages
DO    → WS 下发 createSurface/updateComponents/updateDataModel
Browser → @a2ui/react 渲染
用户操作 → WS 回传 action → DO 作为新 input 回灌
```

## 5. 非功能基线

| 项 | 目标 |
|---|---|
| 首 token | p50 < 3s |
| 页面操作 | < 300ms |
| 单会话并发 | 1 run |
| 工作区隔离 | DO + R2 + RLS 三重 |
| 可恢复 | pi-durable 持久化 + DO alarm |
| 保留 | 开发 trace 30 天 |
