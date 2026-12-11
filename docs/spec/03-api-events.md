# 03 · API 与事件协议

## 1. 约定

- BFF：`https://app.zagent.dev/api/*`，使用 Supabase JWT（`Authorization: Bearer <token>`）。
- Agent Worker：`wss://agent.zagent.dev/v1/workspaces/:workspaceId/stream?token=<shortJwt>`。
- 所有时间为 ISO-8601 UTC。
- 错误统一：`{ "error": { "code": string, "message": string, "details"?: unknown } }`。

## 2. BFF API（Next.js Route Handlers）

### 2.1 用户 / 工作区

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/me` | 当前用户资料 |
| PATCH | `/api/me` | 更新昵称/头像 |
| POST | `/api/workspaces/ensure` | 惰性创建工作区，返回 workspace |
| GET | `/api/workspaces/current` | 当前工作区（含 used/quota） |

### 2.2 会话

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/sessions` | 列表（支持 `archived`、分页） |
| POST | `/api/sessions` | 新建 `{ title?, mode? }` |
| GET | `/api/sessions/:id` | 详情 |
| PATCH | `/api/sessions/:id` | `{ title?, mode?, archived? }` |
| DELETE | `/api/sessions/:id` | 删除（同时通知 DO 清理 conversation） |

### 2.3 文件

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/files?parentId=` | 列出某目录 |
| POST | `/api/files/upload-url` | `{ name, mime, size, parentId }` → `{ uploadUrl, r2Key, fileId }` |
| POST | `/api/files` | 直传成功后登记元数据 |
| PATCH | `/api/files/:id` | `{ name?, parentId? }` 重命名/移动 |
| DELETE | `/api/files/:id` | 删除（R2 + 元数据） |
| GET | `/api/files/:id/download-url` | 短期下载 URL |

**上传流程**

```
1. POST /api/files/upload-url
   - 校验父目录存在、深度 ≤5、大小、MIME、配额
   - 生成 r2Key = ws/{workspaceId}/uploads/{uuid}-{safeName}
   - 返回 R2 预签名 PUT
2. Browser PUT 到 R2
3. POST /api/files  { fileId, r2Key, name, mime, size, parentId }
   - 二次校验 + 落库 + used_bytes 触发
```

> `fileId` 在第一步生成（uuid），第三步带上，保证幂等。

### 2.4 Skill / MCP / Agent

| 方法 | 路径 | 说明 |
|---|---|---|
| GET/POST | `/api/skills` | 列表 / 创建 |
| PATCH/DELETE | `/api/skills/:id` | 更新 / 删除 |
| POST | `/api/skills/validate` | 校验 manifest |
| GET/POST | `/api/mcp` | 列表 / 创建 |
| PATCH/DELETE | `/api/mcp/:id` | 更新 / 删除 |
| POST | `/api/mcp/:id/test` | 测试连接 |
| GET/POST | `/api/agents` | 列表 / 创建 |
| PATCH/DELETE | `/api/agents/:id` | 更新 / 删除 |

### 2.5 授权

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/oauth/:provider/start` | 生成 state，跳转授权页 |
| GET | `/api/oauth/:provider/callback` | 换 token、加密、落库 |
| GET | `/api/oauth` | 授权状态列表（脱敏） |
| DELETE | `/api/oauth/:provider` | 撤销授权 |

### 2.6 Agent 令牌

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/agent-token` | 返回 5 分钟短期 JWT |
| POST | `/api/agent/usage` | DO 回写用量（service key 校验） |
| POST | `/api/agent/session-sync` | DO 回写会话活跃时间等 |

### 2.7 开发面板

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/dev/runs?sessionId=` | 代理到 Worker |
| GET | `/api/dev/runs/:runId` | 代理到 Worker |

## 3. Worker API

所有请求需 `Authorization: Bearer <shortJwt>`（WS 用 query `token`）。

| 方法 | 路径 | 说明 |
|---|---|---|
| WS | `/v1/workspaces/:ws/stream` | 双向事件通道 |
| POST | `/v1/workspaces/:ws/submit` | 非 WS 提交（备用） |
| POST | `/v1/workspaces/:ws/abort` | 中断当前 run |
| GET | `/v1/workspaces/:ws/usage` | 用量汇总 |
| GET | `/v1/workspaces/:ws/dev/runs` | 开发 trace（dev only） |
| GET | `/v1/workspaces/:ws/dev/runs/:runId` | 单轮 trace |

路由：

```ts
const id = env.WORKSPACE.idFromName(workspaceId);
return env.WORKSPACE.get(id).fetch(request);
```

## 4. WebSocket 协议

### 4.1 客户端 → 服务端

```jsonc
// 建立会话
{ "type": "hello", "supportedCatalogIds": ["https://zagent.dev/catalogs/basic/v1/catalog.json"] }

// 提交
{
  "type": "submit",
  "requestId": "uuid",          // 幂等
  "sessionId": "uuid",
  "text": "帮我看下这个仓库",
  "attachments": [{ "fileId": "uuid", "kind": "image|file" }],
  "mode": "plan|execute"
}

// A2UI 交互回传
{ "type": "a2ui.action", "runId": "uuid", "surfaceId": "s1", "action": { "name": "submit", "payload": {} } }

// 中断
{ "type": "abort", "sessionId": "uuid" }

// 心跳
{ "type": "ping", "t": 0 }
```

### 4.2 服务端 → 客户端

统一信封：

```jsonc
{ "type": "...", "runId": "uuid", "seq": 12, "ts": "2026-12-11T08:00:00Z", "data": {} }
```

| type | data | 说明 |
|---|---|---|
| `run.start` | `{ sessionId }` | 开始一次 run |
| `message.delta` | `{ text }` | 增量文本 |
| `message.done` | `{ messageId }` | 一条助手消息结束 |
| `tool.call` | `{ name, input }` | 工具调用开始 |
| `tool.result` | `{ name, ok, output, durationMs }` | 工具结束 |
| `a2ui` | `{ messages: [...] }` | A2UI wire messages |
| `todo.update` | `{ todos: [...] }` | 计划任务更新 |
| `usage.update` | `{ inputTokens, outputTokens, costUsd }` | 用量 |
| `run.end` | `{ status, error? }` | run 结束 |
| `error` | `{ code, message }` | 错误 |
| `pong` | `{ t }` | 心跳回复 |

### 4.3 重连与续传

- 客户端保存最后 `seq`，重连时发送 `{ type:"resume", lastSeq }`。
- DO 持有本轮事件缓冲（MVP：内存 + `pi.live` 快照），可回放最近 N 条。
- 若缓冲不足，客户端拉取会话历史并回放 A2UI entry。

## 5. A2UI 消息

使用官方 A2UI v1.0 wire messages，通过 `a2ui` 事件批量下发：

```jsonc
{
  "type": "a2ui",
  "runId": "...",
  "data": {
    "messages": [
      { "version": "1.0", "createSurface": { "surfaceId": "s1", "catalogId": "https://zagent.dev/catalogs/basic/v1/catalog.json" } },
      { "version": "1.0", "updateComponents": { "surfaceId": "s1", "components": [/* ... */] } },
      { "version": "1.0", "updateDataModel": { "surfaceId": "s1", "path": "/", "value": {} } }
    ]
  }
}
```

客户端回传：

```jsonc
{ "type": "a2ui.action", "data": { "surfaceId": "s1", "action": { "name": "submit", "payload": { "repo": "acme/app" } } } }
```

## 6. 错误码

| code | HTTP/WS | 说明 |
|---|---|---|
| `unauthorized` | 401 | 未登录 / JWT 无效 |
| `forbidden` | 403 | 无权访问该工作区 / 非 dev |
| `not_found` | 404 | 资源不存在 |
| `quota_exceeded` | 413 | 工作区存储超限 |
| `file_too_large` | 413 | 单文件超 25MB |
| `max_depth` | 422 | 文件夹超过 5 级 |
| `duplicate_name` | 409 | 同目录重名 |
| `invalid_mime` | 415 | 不支持的文件类型 |
| `run_busy` | 409 | 会话已有 run 在跑 |
| `agent_error` | 502 | Agent 运行失败 |
| `storage_error` | 502 | pi-durable / R2 失败 |
| `rate_limited` | 429 | 触发限流 |

## 7. 幂等

- `submit.requestId`：DO 用 pi-durable `requestId` 去重，重复提交返回同一 submission。
- 上传：`fileId` 由客户端首次生成，登记接口幂等。
- 用量回写：`runId` 唯一，BFF 侧 upsert。
