# 01 · 总体架构

## 1. 组件清单

| 组件 | 技术 | 部署 | 职责 |
|---|---|---|---|
| Web 前端 | Next.js App Router + React + Tailwind | Vercel | 页面、聊天、A2UI 渲染、文件树 |
| BFF API | Next.js Route Handlers | Vercel | 鉴权、元数据、R2 签名、短期 JWT |
| Agent Worker | Cloudflare Workers | Cloudflare | 验签、路由、WebSocket 入口 |
| Workspace DO | Durable Object（SQLite） | Cloudflare | pi-durable Harness、对话/任务/用量/A2UI |
| 元数据库 | Supabase Postgres | Supabase | profiles / workspaces / sessions / files / 配置 |
| 鉴权 | Supabase Auth | Supabase | 注册、登录、会话 |
| 文件存储 | Cloudflare R2 | Cloudflare | 文件对象、预签名读写 |
| A2UI | `@a2ui/agent` + `@a2ui/react` | 服务端/客户端 | 声明式 UI 编译与渲染 |

## 2. 架构图

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| V[Vercel / Next.js BFF]
  U -->|WSS| W[Cloudflare Worker]
  V --> S[(Supabase Postgres)]
  V --> A[Supabase Auth]
  V -->|signed URL| R[(Cloudflare R2)]
  W --> D[Durable Object / workspace]
  D --> DB[(DO SQLite)]
  D -->|R2ExecutionEnv| R
  D -->|usage 回写| V
  U -->|@a2ui/react| U
```

## 3. 为什么是 DO

`pi-durable` 的存储语义：

- 一个 storage 同一时刻**只允许一个写者**，没有跨进程锁。
- 官方存储后端：Memory / IndexedDB / SQLite(Node) / JSONL / **Cloudflare DO SQLite**。
- 进程被驱逐后通过 `onWake` + alarm 恢复未完成任务。

因此：

- Vercel Serverless 多实例并发写同一 storage 不安全 → 不采用。
- Cloudflare DO 天生单实例、可持久化、可 alarm → 与 pi-durable 完全匹配。

## 4. Durable Object 设计

### 4.1 粒度

- **1 个 DO / workspace**，name = `workspaceId`。
- 一个 DO 内一个 `Harness`，承载该工作区所有 `conversation`（= session）。
- 好处：文件隔离、单写者、实现简单。
- 代价：同一工作区多会话串行；MVP 可接受，后续可拆为 1 DO/session。

### 4.2 生命周期

```mermaid
sequenceDiagram
  participant W as Worker
  participant D as DO
  participant H as Harness
  participant S as DO SQLite

  W->>D: fetch(request)
  D->>D: blockConcurrencyWhile
  D->>S: openDurableObjectSqliteStorage(ctx.storage)
  D->>H: Harness.open(storage, {onWake, env})
  D->>H: resume()
  D->>D: #arm(harness.wake())
  Note over D: 处理 WS / submit
  D-->>W: events
  Note over D: 空闲被驱逐
  D->>D: alarm() → resume()
```

### 4.3 唤醒策略

- `onWake(wake)`：`wake.active` 表示有任务可立即运行，`wake.at` 是最近 sleep 截止时间。
- 有任务时设置 60s 心跳 alarm；无任务时删除 alarm。
- alarm 触发后 `#arm({...wake, active:true})` 再 `resume()`。

### 4.4 并发控制

- DO 天然串行处理请求；`blockConcurrencyWhile` 确保 Harness 初始化完成前不处理请求。
- 同一 conversation 在 pi-durable 中 busy 时，后续输入排队或 steer（由业务决定）。

## 5. 鉴权链路

```mermaid
sequenceDiagram
  participant B as Browser
  participant V as Vercel BFF
  participant A as Supabase Auth
  participant W as Worker
  participant D as DO

  B->>A: 登录
  A-->>B: Supabase session (JWT)
  B->>V: 请求（Bearer Supabase JWT）
  V->>A: 校验 JWT
  V-->>B: 业务数据
  B->>V: GET /api/agent-token
  V-->>B: 短期 JWT (sub, ws, exp 5m)
  B->>W: WSS ?token=短期JWT
  W->>W: 验签
  W->>D: idFromName(ws).fetch()
  D-->>B: WS 事件
```

**要点**

- 短期 JWT 只用于 Worker，作用域限定 `workspaceId`。
- Worker 校验签名、过期、`ws` 与请求路径一致。
- Worker 不信任前端传入的 `workspaceId`，以 JWT 为准。

## 6. 数据流

### 6.1 写路径

| 数据 | 写入方 | 存储 |
|---|---|---|
| 用户资料 | BFF | Supabase |
| 工作区 / 会话元数据 | BFF | Supabase |
| 文件对象 | Browser → R2 | R2 |
| 文件元数据 | BFF | Supabase |
| 消息 / run / 工具 / 用量 | DO | pi-durable（DO SQLite） |
| A2UI wire messages | DO | pi-durable 自定义 entry |
| 会话活跃时间 / 用量汇总 | DO → BFF | Supabase |

### 6.2 读路径

| 数据 | 读取方 | 来源 |
|---|---|---|
| 用户/工作区/会话列表 | 前端 | BFF → Supabase |
| 文件列表 | 前端 | BFF → Supabase |
| 文件内容 | 前端 | R2 signed GET |
| 历史消息 | 前端 | WS → DO 回放 |
| A2UI 界面回放 | 前端 | WS → DO 回放 entry |
| 开发 trace | dev 前端 | BFF → Worker → DO |

## 7. 失败与恢复

| 场景 | 处理 |
|---|---|
| DO 被驱逐 | alarm 唤醒，`resume()` 继续未完成任务 |
| Worker 与 DO 断连 | 客户端重连 WS，按 `lastEventId` 续传 |
| R2 读写失败 | 工具返回错误结果，Agent 可重试；BFF 返回 5xx |
| Supabase 不可用 | BFF 报错；Agent 仍可在 DO 内运行（元数据暂不可写） |
| pi-durable storage 错误 | Harness 关闭，DO 重建后 recover；同一 requestId 幂等 |
| LLM 超时/限流 | pi-durable 重试 + 错误回传；前端提示 |

## 8. 环境与区域

- Vercel：默认区域，靠近主要用户。
- Cloudflare DO：按 workspace 就近路由（`locationHint` 可选）。
- Supabase：单区域。
- R2：自动多区域。
- MVP 不追求跨区域一致性。

## 9. 扩展路径

1. **1 DO/session**：当同工作区并发冲突明显时拆分。
2. **代码型 Skill**：接入 Cloudflare Containers / 外部沙箱。
3. **多人协作**：workspace 成员表 + DO 共享。
4. **可观测**：接入 pi-durable telemetry（`@earendil-works/pi-telemetry`）。
