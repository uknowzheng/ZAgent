# ZAgent

面向个人用户的 Web 端 AI Agent 工作台。用户在私有工作区里与 Agent 对话，配置 Skill / MCP / 子 Agent，并通过 A2UI 交互界面协作完成任务。

## 技术栈

- 前端 / BFF：Next.js（Vercel）
- Agent 运行时：Cloudflare Workers + Durable Objects
- Agent 框架：`@earendil-works/pi-durable`（单写者、持久化）
- 文件：Cloudflare R2
- 数据库 / 鉴权：Supabase（Postgres + Auth）
- 交互 UI：A2UI v1.0（`@a2ui/react` + `@a2ui/agent`）

## 仓库结构

```
apps/
  web/      Next.js 前端 + BFF
  agent/    Cloudflare Worker + Durable Object
packages/
  shared/   共享类型、事件协议、skill schema
supabase/
  migrations/
docs/
  product_desc.md
  spec.md
  spec/     架构 / 数据模型 / API / 运行时 / Skill&A2UI / 部署
  tech/     实施计划
```

## 本地开发

```bash
pnpm install
pnpm dev:web      # http://localhost:3000
pnpm dev:agent    # wrangler dev
```

## 文档

- 产品说明：[docs/product_desc.md](docs/product_desc.md)
- 技术规格：[docs/spec.md](docs/spec.md)
- 实施计划：[docs/tech/implementation-plan.md](docs/tech/implementation-plan.md)

## 当前状态

脚手架阶段（M0 未开始）。下一步：技术验证（DO + pi-durable + WebSocket + A2UI 兼容性）。
