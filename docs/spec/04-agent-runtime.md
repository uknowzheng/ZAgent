# 04 · Agent 运行时

## 1. 依赖

```jsonc
{
  "@earendil-works/pi-durable": "1.9.1",   // 锁定版本（Experimental）
  "@earendil-works/pi-ai": "1.9.1",
  "@earendil-works/chord": "1.9.1",
  "@earendil-works/pi-schema": "1.9.1"
}
```

> Node 兼容层：Cloudflare Worker 需开启 `nodejs_compat`，`compatibility_date >= 2025-01-01`。
> 具体是否可用在 **M0** 验证；若某个子路径依赖 Node，改用 Cloudflare 专用入口。

## 2. Durable Object 完整骨架

```ts
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  Harness, createRegistry, defineExtension, defineTool,
  hook, ToolTask,
} from "@earendil-works/pi-durable";
import { openDurableObjectSqliteStorage }
  from "@earendil-works/pi-durable/storage/sqlite/cloudflare";

export interface Env {
  WORKSPACE: DurableObjectNamespace;
  R2: R2Bucket;
  DB: D1Database;           // 可选：元数据镜像
  OPENAI_API_KEY: string;
  TOKEN_ENC_KEY: string;
}

export class WorkspaceAgent implements DurableObject {
  private harness!: Harness;
  private ctx: DurableObjectState;
  private env: Env;
  private sockets = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    ctx.blockConcurrencyWhile(async () => {
      const fallback = Date.now() + 60_000;
      const cur = await ctx.storage.getAlarm();
      if (cur === null || cur > fallback) await ctx.storage.setAlarm(fallback);

      const storage = await openDurableObjectSqliteStorage(ctx.storage);
      const registry = buildRegistry(env);

      this.harness = await Harness.open(storage, {
        models: buildModels(env),
        registry,
        env: ({ cwd }) => new R2ExecutionEnv(env.R2, cwd ?? "/ws"),
        onWake: (wake) => void this.arm(wake),
      }, BACKGROUND_CONTEXT);

      await this.arm(this.harness.wake());
      this.harness.resume();
    });
  }

  async fetch(req: Request): Promise<Response> {
    // 1) WebSocket 升级
    if (req.headers.get("Upgrade") === "websocket") return this.handleWebSocket(req);
    // 2) HTTP 路由
    const url = new URL(req.url);
    if (url.pathname.endsWith("/submit")) return this.handleSubmit(req);
    if (url.pathname.endsWith("/abort")) return this.handleAbort(req);
    if (url.pathname.endsWith("/usage")) return this.handleUsage(req);
    if (url.pathname.includes("/dev/")) return this.handleDev(req);
    return new Response("not found", { status: 404 });
  }

  async alarm() {
    await this.arm({ ...this.harness.wake(), active: true });
    this.harness.resume();
  }

  private async arm(wake: { active: boolean; at?: number }) { /* 见 2.1 */ }
  private async handleWebSocket(req: Request): Promise<Response> { /* 见 03 */ }
  private async handleSubmit(req: Request): Promise<Response> { /* 见 03 */ }
  private async handleAbort(req: Request): Promise<Response> { /* 见 03 */ }
  private async handleUsage(req: Request): Promise<Response> { /* 见 03 */ }
  private async handleDev(req: Request): Promise<Response> { /* 见 03 */ }
}
```

> 若使用 `class WorkspaceAgent extends DurableObject<Env>`（Cloudflare 官方基类），方法需加 `override`；若 `implements DurableObject` 则不需要。二选一，保持全仓一致。

> 注：`DurableObject` 接口没有 `alarm` override 语法要求，实际实现类需在 `fetch` 外定义 `async alarm()`。

### 2.1 alarm

```ts
private async arm(wake: { active: boolean; at?: number }) {
  const heartbeat = wake.active ? Date.now() + 60_000 : undefined;
  const at = heartbeat === undefined || wake.at === undefined
    ? (heartbeat ?? wake.at)
    : Math.min(heartbeat, wake.at);
  if (at === undefined) await this.ctx.storage.deleteAlarm();
  else await this.ctx.storage.setAlarm(at);
}
```

## 3. Session ↔ Conversation

| ZAgent | pi-durable |
|---|---|
| Session | Conversation |
| `sessions.pi_conversation_id` | `conversation.id` |
| Run | Submission |
| `runs.pi_submission_id` | `submission.id` |

- 新建会话时：
  1. BFF 在 Supabase 建 `sessions` 行（`pi_conversation_id` 为空）。
  2. 首次 submit 时 DO 调用 `harness.createConversation()`，把 id 回写 Supabase。
- 打开历史会话：
  1. BFF 返回 `pi_conversation_id`。
  2. 前端通过 WS `hello` + `resume`，DO 用 `harness.conversation(id)` 取回并回放。

## 4. 每会话配置

```ts
const conversation = await this.harness.conversation(conversationId);
await conversation.configure({
  model: agent.model,
  instructions: agent.system_prompt,
  cwd: `/ws/${sessionId}`,
  tools: resolveTools(agent),          // 只读/读写按 mode
  maxTurns: 30,
}, BACKGROUND_CONTEXT);
```

- `cwd` 指向 R2 虚拟目录前缀。
- `tools` 由 agent 配置 + skill/mcp 动态解析。

## 5. 工具集合

| 工具 | 模式 | 说明 |
|---|---|---|
| `file.list` | plan/execute | 列目录 |
| `file.read` | plan/execute | 读文件（文本/图片） |
| `file.write` | execute | 写文件（配额校验） |
| `file.delete` | execute | 删除文件 |
| `skill.run` | execute | 运行声明式 Skill |
| `mcp.call` | execute | 调用 MCP 工具（按 server 注入） |
| `connector.github.*` | execute | GitHub 操作 |
| `connector.feishu.*` | execute | 飞书操作 |
| `ui.render` | plan/execute | 生成 A2UI wire messages |
| `todo.update` | plan/execute | 更新计划任务 |
| `subagent` | execute | 调用子 Agent |

工具都通过 pi-durable `defineTool` 定义，`parameters` 用 `@earendil-works/pi-schema`。

### 5.1 文件工具（R2 虚拟文件系统）

```ts
const fileRead = defineTool({
  name: "file.read",
  description: "读取当前工作区中的一个文件",
  parameters: obj({ path: str() }),
  execute: async ({ path }, api, ctx) => {
    const bytes = await this.env.R2.get(resolveKey(path));
    if (!bytes) return { output: [{ type: "text", text: "not found" }], isError: true };
    const mime = detectMime(path);
    if (mime.startsWith("image/")) {
      return { output: [{ type: "image", data: await toBase64(bytes), mimeType: mime }] };
    }
    return { output: [{ type: "text", text: await bytes.text() }] };
  },
});
```

> 路径统一 `normalize` + 前缀校验，禁止 `..` 越界。

### 5.2 计划 / 执行模式

- plan：`tools` 只含只读 + `todo.update` + `ui.render`。
- execute：全量工具。
- 模式在 submit 时通过 `configure()` 生效，只影响本次 run。
- todo 存在自定义文档 `zagent.todos`，通过 `todo.update` 工具写。

## 6. 子 Agent（工具化）

```ts
const Subagent = defineExtension({
  name: "subagent",
  tools: [defineTool({
    name: "subagent",
    description: "把独立任务委派给子 Agent，返回它的最终回答",
    parameters: obj({ task: str(), agentName: str() }),
    replay: "safe",
    execute: async ({ task, agentName }, api, ctx) => {
      const child = await api.commit(async (tx) => {
        const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
        if (existing) return existing.id;
        const created = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
        await configure(tx, created.id, {
          model: resolveAgent(agentName).model,
          instructions: resolveAgent(agentName).system_prompt,
          extensions: { remove: [Subagent] }, // 禁止递归
        });
        return created.id;
      }, ctx);

      await api.details({ conversationId: child }, ctx);
      const submission = await (await api.conversation(child, ctx))!.submit(
        { type: "input", content: task, requestId: `subagent:${api.taskId}` },
        ctx,
      );
      const settled = await submission.wait(ctx);
      return { output: [{ type: "text", text: settled.status }] };
    },
  })],
});
```

- 子 Agent 生命周期归属调用它的 task：父中断 → 子中断。
- 前台执行（等待结果）用于 MVP；后台持久子 Agent 后续再加。

## 7. MCP 接入

- 启动时为每个启用的 MCP Server 创建 `defineExtension({ name: "mcp:<id>", tools: [...] })`。
- 工具名：`mcp__{serverName}__{toolName}`。
- 远程 `http` / `sse` 用 `fetch` 或 SSE 客户端；超时 30s。
- 连接失败：注入一个返回错误的占位工具，并在设置页提示。
- 大工具集可启用 pi-durable `tool-search`。

## 8. 用量与成本

- pi-durable 自动维护 `docs["pi.usage"]`（按模型 / 工具）。
- 每轮结束：
  ```ts
  const usage = await harness.usage(BACKGROUND_CONTEXT);
  // 汇总到 Supabase token_usage（通过 BFF /api/agent/usage）
  ```
- 前端右侧栏显示本会话累计；开发面板显示明细。

## 9. 开发面板数据

| 数据 | 来源 |
|---|---|
| 每轮 token | `pi.usage` / `token_usage` |
| 模型请求摘要 | `pi.live` + transcript |
| 工具调用 | `pi.live.nestedTools` / task docs |
| A2UI 消息 | 自定义 entry `zagent.a2ui` |
| 错误 | `onReport` + `pi.live.runFailure` |

- `harness.observeConversation()` / `watchDoc()` 可用于实时推送。
- dev 接口需校验 `profiles.role='dev'`。

## 10. 错误与恢复

| 情况 | 行为 |
|---|---|
| 工具抛错 | 返回 error result 给模型，不中断 run |
| 模型超时 | pi-durable 按 `settings.retry` 重试 |
| storage 错误 | Harness 关闭；DO 重建后 recover |
| 崩溃循环 | `restartLimit` 终止任务并 `onReport` |
| 用户中断 | `conversation.abort()`，状态 `aborted` |
| run 失败 | 前端收到 `run.end {status:"error"}`，可重试 |

## 11. 配置项

```ts
settings: {
  stream: { timeoutMs: 120_000 },
  retry: { maxRetries: 3 },
  compaction: { enabled: true, reserveTokens: 16384 },
  progress: { partialIntervalMs: 200, outputIntervalMs: 200, persistWithinMs: 2_000 },
  toolExecution: "parallel",
  restartLimit: 5,
}
```

> 远程 DO 存储建议把 `persistWithinMs` 调大，减少写入次数。
