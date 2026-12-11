# ZAgent 实施计划（Tech Plan）

> 配套：`docs/spec.md`、`docs/spec/*` ｜ 阶段：MVP
> 目标：按 M0 → M9 顺序落地，每步可验证、可回滚。

## 1. 技术栈与版本

| 依赖 | 版本 | 备注 |
|---|---|---|
| Node | 22.19+ | pi-durable 要求 |
| pnpm | 9+ | workspace |
| Next.js | 15.x | App Router，Node runtime |
| React | 19.x | `@a2ui/react` 兼容 |
| TypeScript | 5.x | strict |
| `@earendil-works/pi-durable` | 1.9.1（锁定） | Experimental |
| `@earendil-works/pi-ai` / `chord` / `pi-schema` | 1.9.1 | 同上 |
| `@a2ui/react` / `@a2ui/web_core` | 0.17.x | 支持 A2UI v1.0 协议 |
| `@a2ui/agent` | 0.3.x | 服务端编译（M0 验证 Worker 兼容性） |
| `@supabase/supabase-js` / `@supabase/ssr` | 最新 | Auth + DB |
| `aws4fetch` 或 `@aws-sdk/client-s3` | 最新 | R2 签名 |
| Tailwind CSS | 4.x | 白 + 浅绿主题 |
| zod | 3.x | 校验 |
| wrangler | 4.x | Worker/DO |

## 2. 仓库结构（落地目标）

```
ZAgent/
├── package.json                 # pnpm workspace 根
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .gitignore
├── README.md
├── apps/
│   ├── web/
│   │   ├── package.json
│   │   ├── next.config.mjs
│   │   ├── tsconfig.json
│   │   ├── middleware.ts
│   │   └── app/
│   │       ├── layout.tsx
│   │       ├── globals.css
│   │       ├── (auth)/login/page.tsx
│   │       ├── (auth)/register/page.tsx
│   │       ├── (app)/layout.tsx
│   │       ├── (app)/page.tsx
│   │       ├── (app)/c/[sessionId]/page.tsx
│   │       ├── (app)/settings/page.tsx
│   │       └── (app)/dev/page.tsx
│   │   └── components/
│   │       ├── chat/
│   │       ├── files/
│   │       ├── sidebar/
│   │       └── a2ui/
│   └── agent/
│       ├── package.json
│       ├── wrangler.toml
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts             # Worker 入口 + JWT 验签
│           ├── workspace-agent.ts   # DO
│           ├── harness.ts           # Harness 构建
│           ├── registry.ts          # extensions/tools
│           ├── tools/
│           │   ├── files.ts
│           │   ├── skill.ts
│           │   ├── mcp.ts
│           │   ├── subagent.ts
│           │   ├── todo.ts
│           │   └── ui.ts
│           ├── env/
│           │   └── r2-execution-env.ts
│           ├── a2ui/
│           │   ├── catalog.ts
│           │   └── generator.ts
│           ├── sync/
│           │   └── supabase.ts      # 用量/会话回写
│           └── ws.ts                # WebSocket 事件
├── packages/
│   └── shared/
│       ├── package.json
│       └── src/
│           ├── types.ts             # 领域类型
│           ├── events.ts            # WS 事件
│           ├── errors.ts
│           ├── skill-schema.ts      # zod
│           └── a2ui.ts
├── supabase/
│   └── migrations/
│       └── 0001_init.sql
└── docs/
```

## 3. 里程碑与任务

### M0 · 技术验证（最高风险，先做）

**目标**：证明 pi-durable 能在 Cloudflare DO 上跑通「提交 → 流式 → 工具 → 持久化 → 驱逐恢复」。

任务：
1. 创建 `apps/agent`，用 `wrangler` 起一个 SQLite-backed DO。
2. `Harness.open(openDurableObjectSqliteStorage(ctx.storage))` 跑通最小对话。
3. `onWake` + alarm：模拟驱逐后 `resume()` 能继续。
4. WebSocket 推送 `message.delta`。
5. 验证 `@a2ui/agent` 在 Worker 中可 import / 编译（不依赖 Node-only API）。
6. 验证 `@earendil-works/pi-durable` 各子路径在 `nodejs_compat` 下可用。
7. 压测：连续 50 轮对话、DO 存储增长、内存。

**验收**：本地 `wrangler dev` 可对话；杀掉进程后重连能恢复；A2UI 编译返回合法 wire messages。

**风险出口**：若 DO 不兼容，降级方案 = Cloudflare Containers 或外部 Node 服务。

### M1 · 鉴权与工作区

1. Supabase 项目、迁移、RLS。
2. `/login`、`/register` 页面 + Supabase Auth。
3. `middleware.ts` 路由保护。
4. `ensure_workspace()` 惰性创建。
5. BFF `/api/me`、`/api/workspaces/current`。
6. `/api/agent-token` 签发短期 JWT（jose/HS256）。

**验收**：注册 → 自动建工作区 → 登录态保持 → 未登录跳转；跨工作区请求 403。

### M2 · 会话与消息流

1. sessions CRUD（BFF + UI 列表）。
2. 首次 submit 创建 pi conversation，回写 `pi_conversation_id`。
3. WS `hello/submit/abort` + 服务端事件。
4. 消息历史回放（transcript → 前端）。
5. 用量回写 `token_usage`。

**验收**：新建会话 → 发消息 → 流式回复 → 刷新恢复；中断可用。

### M3 · 文件与 R2

1. `R2ExecutionEnv`（read/write/edit/list）。
2. 上传：签名 URL → 直传 → 登记。
3. 文件树 UI（≤5 级）、重命名、移动、删除。
4. 配额与限制校验（BFF + DB 触发器 + DO）。
5. 附件在消息中展示。

**验收**：上传/下载/删除闭环；超限、超深、重名有提示；DO 工具能读写同一文件。

### M4 · 工具与计划/执行

1. `file.*` 工具接入 Harness。
2. `todo.update` + `zagent.todos` 文档 + 右侧栏。
3. plan/execute 工具集切换。
4. 任务停止 / 恢复。
5. 错误事件与重试 UI。

**验收**：plan 模式不写文件；execute 模式可写；todo 实时更新。

### M5 · 子 Agent

1. `subagent` 工具（task-owned conversation）。
2. 子 Agent 配置读取（模型/提示词/工具）。
3. 前端展示子 Agent 调用（details.conversationId）。
4. 父中断 → 子中断。

**验收**：主 Agent 调用子 Agent 返回结果；子 Agent 不可再递归。

### M6 · Skill + MCP

1. Skill manifest zod schema + 校验接口。
2. `skill.run` 执行器（http/llm/transform/a2ui/output）。
3. Skill 管理 UI。
4. `SkillGuard` AOP Hook（审计/限流/权限）。
5. MCP 配置 CRUD + 连接测试 + 工具注入。
6. 域名白名单 / SSRF 防护。

**验收**：示例 skill 可跑通；MCP 工具可被调用；拦截生效。

### M7 · A2UI

1. 引入 `@a2ui/react` + `@a2ui/web_core` + `@a2ui/agent`。
2. 自建 `zagent/basic/v1` catalog（主题化）。
3. `ui.render` 工具 + 编译/校验。
4. WS `a2ui` 事件 + 前端渲染。
5. `a2ui.action` 回传 → 新 input。
6. 自定义 entry `zagent.a2ui` 持久化 + 回放。

**验收**：Agent 下发表单/卡片 → 渲染 → 提交 → 继续对话；刷新回放。

### M8 · 第三方授权

1. GitHub OAuth（authorize/callback/refresh/revoke）。
2. 飞书 OAuth。
3. token 加密（AES-GCM）+ 脱敏展示。
4. 设置页授权管理。
5. Connector 工具读取 token 调用 API。

**验收**：授权/撤销闭环；过期自动刷新；令牌不明文出现。

### M9 · 开发面板

1. DO dev 接口（trace/usage）。
2. BFF 代理 + `role='dev'` 校验。
3. 面板 UI：会话 → 轮次 → 步骤。
4. 30 天清理任务。

**验收**：dev 可见完整 trace；普通用户 403。

## 4. 模块与文件映射

| 模块 | 文件 | 依赖 |
|---|---|---|
| Worker 入口 | `apps/agent/src/index.ts` | jose、env |
| DO | `apps/agent/src/workspace-agent.ts` | harness、ws、tools |
| Harness | `apps/agent/src/harness.ts` | pi-durable、registry、env |
| 工具 | `apps/agent/src/tools/*` | pi-schema、R2 |
| R2 执行环境 | `apps/agent/src/env/r2-execution-env.ts` | R2 |
| A2UI | `apps/agent/src/a2ui/*` | @a2ui/agent、web_core |
| WS | `apps/agent/src/ws.ts` | events |
| 共享类型 | `packages/shared/src/*` | zod |
| BFF | `apps/web/app/api/*` | supabase、r2、jose |
| UI | `apps/web/components/*` | react、tailwind、@a2ui/react |

## 5. 关键实现顺序（依赖图）

```
M0 ─→ M1 ─→ M2 ─→ M3 ─→ M4 ─→ M5
                    └────→ M6 ─→ M7
                              └──→ M8
                                     └→ M9
```

- M3 与 M4 可并行（文件工具与 todo 独立）。
- M6/M7 依赖 M2 的消息流。
- M8 可独立于 M6 进行。

## 6. 测试策略

| 层 | 工具 | 覆盖 |
|---|---|---|
| 单元 | Vitest | skill 校验、事件编解码、路径/配额校验 |
| 集成 | Vitest + miniflare | DO + Harness + R2 mock |
| E2E | Playwright | 登录、发消息、上传、A2UI、授权 |
| 契约 | zod | BFF/Worker/前端共享类型 |
| 手工 | — | 驱逐恢复、限流、成本 |

## 7. 编码规范

- TypeScript strict；禁止 `any`（除边界显式标注）。
- 共享类型集中在 `packages/shared`，前后端同源。
- 所有外部输入用 zod 校验。
- 错误统一 `ZAgentError { code, message }`。
- 日志结构化，禁止打印 token / 文件内容。
- commit 前跑 `typecheck + lint + test`。

## 8. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| pi-durable Experimental | 升级破坏 | 锁版本 + 回归套件 |
| DO 免费额度不确定 | 无法上线 | M0 核实；必要时上 Paid |
| `@a2ui/agent` Worker 兼容 | A2UI 不可用 | M0 验证；降级 Direct JSON 或外部编译 |
| 无 bash | 代码型 skill 受限 | 声明式先行；M10 容器 |
| Supabase 暂停 | 服务中断 | 定期活动 / 升级 |
| 成本失控 | 账单 | 限流 + 日预算 + 告警 |
| 跨域 WS 鉴权 | 连接失败 | 短期 JWT + 明确 CORS |

## 9. Definition of Done（每个里程碑）

- 功能可用，验收项通过。
- 类型检查、lint、单测通过。
- 关键路径有错误处理与用户提示。
- 涉及数据的变更已写迁移。
- 文档同步更新。
- 无明文密钥、无越权访问。

## 10. 第一批要建的文件（本次执行）

1. 根 `package.json` / `pnpm-workspace.yaml` / `tsconfig.base.json` / `.gitignore` / `README.md`
2. `packages/shared`：类型、事件、错误、skill schema
3. `apps/agent`：wrangler 配置、Worker 入口、DO 骨架、R2ExecutionEnv 接口
4. `apps/web`：Next.js 基础页面、登录页占位、布局
5. `supabase/migrations/0001_init.sql`
6. `docs/` 全套
