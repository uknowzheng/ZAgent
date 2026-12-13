# ZAgent 笔试文档

| 项目 | 内容 |
|---|---|
| 项目名称 | ZAgent —— 面向个人用户的 Web 端 AI Agent 工作台 |
| 在线测试链接 | **https://zagent-web.vercel.app** |
| 代码链接（GitHub） | **https://github.com/uknowzheng/ZAgent**（`main` 分支） |
| Agent Worker | https://zagent-agent.sonic2008123.workers.dev |
| 作者 GitHub | https://github.com/uknowzheng |

> 本文档即笔试提交文档。评审请从「在线测试链接」进入，按第 4 节的清单在 2~3 分钟内即可走完核心功能。

---

## 1. 项目概述

ZAgent 是一个聊天式的个人 AI Agent 工作台：每个注册用户拥有一份私有工作区，在其中与 Agent 多会话对话、组织文件与文件夹、配置 Skill / MCP / 主子 Agent、接入第三方 Token 与任意模型供应商，Agent 在工作区内读文件、跑声明式工作流、调用工具，并通过 A2UI 结构化界面与用户协作。

一句话定位：**带私有工作区、能力可配置、过程可观察的个人 AI Agent 工作台。**

核心价值：

1. **私有工作区**：每用户一个工作区（文件树 + 会话 + 配置），Agent 运行时按工作区隔离，互不可见；
2. **能力可配置**：Skill、MCP、主/子 Agent、模型凭据、第三方 Token 全部由用户自己定义；
3. **过程可观察**：todo、每轮 token 消耗、工具调用与结果（开发面板）全程可见。

## 2. 已部署链接说明

| 服务 | 地址 | 说明 |
|---|---|---|
| Web 前端 + BFF | https://zagent-web.vercel.app | Next.js 部署于 Vercel，`main` 推送自动部署 |
| Agent 运行时 | https://zagent-agent.sonic2008123.workers.dev | Cloudflare Worker + Durable Object |
| 代码仓库 | https://github.com/uknowzheng/ZAgent | pnpm monorepo，含完整提交历史 |

未登录访问 `/` 显示产品落地页（登录 / 注册入口）；登录后自动进入 `/chat` 工作台。

## 3. 功能实现清单

### 3.1 账号与工作区
- 邮箱 + 密码自助注册（密码 ≥ 6 位）、邮箱验证、登录 / 登出，Supabase Auth；
- 注册即自动创建工作区（`ensure_workspace`），每用户一份，存储配额 **50MB** 并显示用量；
- 工作区隔离贯穿三层：Supabase RLS、Durable Object 按工作区单实例、R2 对象路径隔离。

### 3.2 工作区目录树与会话
- 左侧目录树：文件夹（虚拟根目录常驻，最多 5 级嵌套）、会话、文件同树展示，支持拖拽移动与会话排序（Headless Tree 实现 WAI-ARIA 树 + 键盘导航 + 拖放）；
- 新建文件夹 / 会话通过命名弹窗创建，入口只在树节点悬停时出现；文件夹行可「+会话 / +夹」就地新建；
- 会话支持文本与附件混合发送：图片多图预览、PDF/Word 显示文件名卡片；输入框支持**粘贴图片即成附件**；
- 流式输出带等待指示，可中途 **Stop**、运行中 **steer** 追问；composer 发送即清空（含中文输入法回车）；
- **Plan / Execute 双模式**：计划模式只读产出方案，执行模式可写文件、调工具；右侧栏展示 todo 与 token 消耗。

### 3.3 设置（模态框，左侧菜单 + 右侧配置，与主流产品一致）
- **通用**：账号、工作区、第三方 Token、模型管理；
- **Agent 与扩展**：Skills、MCP Server、Agent 设置；
- **开发**：开发面板（普通用户不可见，仅 dev 角色），按轮展示 token 与工具调用入参 / 结果 / 耗时。

### 3.4 Skill（声明式工作流）
- 步骤类型 `http | llm | transform | a2ui | output`，支持 `{{inputs.x}}` / `{{steps.y.path}}` 模板引用、域名白名单（SSRF 防护）；
- Agent 通过 `skill.run` 工具调用；执行链预留 **AOP 拦截点**（`SkillGuard`：审计 / 限流 / 配额），代码型 Skill 可后续接入，本期按需求不执行任意用户代码、无沙箱。

### 3.5 MCP 与子 Agent
- MCP 支持远程 HTTP / SSE 传输，工具自动注入为 `mcp__{server}__{tool}`，请求头密钥 AES-GCM 加密存储；
- 子 Agent 作为主 Agent 的一个工具被按需调用（子任务独立会话、结果回传主 Agent），**不做自动路由**，符合题面要求。

### 3.6 A2UI 结构化交互
- 使用官方 `@a2ui/react` + `@a2ui/web_core`（0.17.x）渲染器与自定义 `zagent/basic/v1` catalog；
- 表单、选择、确认卡片随 Agent 流式下发，用户操作以 `a2ui.action` 回传继续对话，刷新可回放。

### 3.7 模型管理与第三方 Token
- **模型凭据全部归属用户账号**：覆盖 pi-ai 内置全部 Provider；每个供应商二选一——**API Key**（保存后输入框回填展示、可编辑/删除）或 **OAuth 登录**（pi-ai 官方流程，含设备码、`copy_code`、公开回调等分支，已登录仅显示退出登录）；
- 凭据以整份 Credential JSON 用 AES-GCM（`TOKEN_ENC_KEY`）加密写入 `model_credentials` 表，Web 与 Agent Worker 均按工作区读取注入，不使用任何平台级共享密钥；
- **GitHub / 飞书为 Token-only 连接器**：用户粘贴 GitHub PAT / 飞书 `user_access_token` 校验后加密保存、用时直取，失效时提示重新粘贴。

### 3.8 文件存储
- Cloudflare R2 为唯一文件源（预签名上传 / 下载），Supabase `files` 表存元数据；
- 校验：文件夹 ≤ 5 级、同目录不重名、单文件与工作区配额、路径穿越防护。

## 4. 测试指引（评审路径）

1. 打开 https://zagent-web.vercel.app →「注册账号」，邮箱验证后登录，进入 `/chat`（自动获得私有工作区）；
2. 左侧目录树：悬停根目录 / 文件夹，用「+会话」「+夹」新建（弹窗命名）；把会话或文件拖到文件夹、根目录移动 / 排序；
3. 输入框粘贴一张图片或上传 PDF，切换 Plan / Execute 后查看消息流中的附件卡片与等待 / 停止 / 追问交互；
4. 点「Agent 设置」→「**模型管理**」：选任意供应商，保存自己的 API Key（或走 OAuth），回到「Agent 设置」在主 Agent 中选择该模型（下拉中已配置的供应商会标记 OAuth / API Key 来源）；
   > 说明：真实对话回复需要评审人提供自己的模型凭据（产品设计即用户自备 Key）；目录树、文件、Skills、MCP、连接器等其余功能无需凭据即可测试；
5. 「**Skills**」新建一条声明式工作流试运行；「**MCP Server**」添加一个远程 MCP；「**Agent 设置**」绑定模型、Skill、MCP 给主/子 Agent；
6. 「**第三方 Token**」粘贴 GitHub PAT 验证连通；「开发面板」（仅 dev 账号可见）查看每轮 token 与工具调用链。

## 5. 技术架构

```
浏览器 (Next.js / React)
        │  HTTPS / WSS（短期 JWT，绑定 workspace）
┌───────▼─────────────────────────────┐   ┌──────────────────────┐
│  Vercel：Web 前端 + BFF          │──▶│  Supabase            │
│  登录校验、文件签名、设置 CRUD、      │   │  Postgres + Auth     │
│  模型凭据加密存取、JWT 签发          │   │  RLS 全表隔离         │
└───────┬─────────────────────────────┘   └──────────────────────┘
        │  JWT                                   ▲ 元数据
┌───────▼─────────────────────────────┐         │
│  Cloudflare Worker + Durable Object │─────────┘
│  1 DO / 工作区（SQLite），pi-durable  │   ┌──────────────────────┐
│  单写者运行 Agent、Skill、MCP、子Agent │──▶│  Cloudflare R2       │
└─────────────────────────────────────┘   │  zagent-files 私有桶  │
                                          └──────────────────────┘
```

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 / BFF | Next.js（Vercel，Node runtime） | 页面、鉴权、元数据、文件签名、模型目录 |
| Agent 运行时 | Cloudflare Workers + Durable Objects | 1 DO/工作区，SQLite 持久化（消息 / 运行 / 轨迹） |
| Agent 框架 | `@earendil-works/pi-durable` v1.9.1 | 单写者、休眠可恢复、可中断 |
| 文件 | Cloudflare R2 | `ws/{workspaceId}/uploads/{uuid}-{name}` |
| 数据库 / 鉴权 | Supabase（Postgres + Auth + RLS） | 仅元数据与配置 |
| 交互 UI | A2UI 官方 React 渲染器 0.17.x | 声明式组件，原生渲染 |
| 模型抽象 | pi-ai `builtinProviders()` | 全 Provider 目录、OAuth 流程、模型引用 `provider::model` |

仓库结构：

```
apps/web/       Next.js 前端 + BFF（页面、API 路由、设置面板、目录树）
apps/agent/     Cloudflare Worker + Durable Object（Agent 运行时、工具、Skill/MCP 执行）
packages/shared/ 共享类型、事件协议、Skill schema、工具目录
supabase/migrations/ 数据库迁移（RLS、配额触发器、ensure_workspace）
docs/           产品说明与分册技术规格（spec/01~06）
```

安全要点：全表 RLS + 工作区绑定 JWT；所有用户密钥（模型凭据、第三方 Token、MCP 请求头）AES-GCM 加密落库、界面不回显明文（API Key 除外：仅回显给凭据所属工作区本人以便编辑）；Skill HTTP 步骤域名白名单防 SSRF；文件路径规范化防穿越；Zod 校验全部用户输入。

## 6. 本地运行

```bash
pnpm install
cp .env.example apps/web/.env.local   # 填 Supabase / R2 / TOKEN_ENC_KEY 等（见 docs/spec/06-deployment.md）
supabase db push                      # 或在 Supabase 控制台执行 supabase/migrations
pnpm dev:web                          # http://localhost:3000
pnpm dev:agent                        # wrangler dev（另开终端）
```

部署：Web 由 Vercel 绑定 `apps/web`（rootDirectory）、`main` 推送自动部署；Agent 执行
`pnpm --filter @zagent/agent exec wrangler deploy`。

## 7. 测试与质量

- Web：**92 个单元测试全过**；Agent：**91 个单元测试全过**（Vitest）；
- 两端 `tsc --noEmit` 类型检查 0 错误；
- 生产环境已逐项实测：注册登录、目录树拖拽移动（文件/会话进文件夹、回根目录、排序）、附件粘贴、模型 API Key 保存回显与删除、OAuth 登录/退出、第三方 Token 校验、Skill/MCP 配置保存；
- 关键修复记录：OpenRouter OAuth 改用公开 HTTPS 回调（不再依赖 `127.0.0.1` 本机回环，verifier 加密进无状态 state token，回调路由直接换 Key 落库）。

## 8. 已知限制与后续规划

1. **OpenAI ChatGPT 网页登录**：上游只支持固定 `127.0.0.1:1455` 回调，面板已明确提示将地址栏完整链接粘贴回来完成登录；其余浏览器型 Provider 均已走公开回调 / 复制码 / 设备码等无需本机回调的路径；
2. 代码型 Skill 与沙箱执行未实现（本期有意：声明式工作流 + AOP 拦截点，后续可接 Cloudflare Containers）；
3. 子 Agent 不做自动路由（按题面以工具形式由主 Agent 调用）；
4. MCP 仅支持远程 HTTP/SSE，不支持本地 `stdio`；
5. `pi-durable` 为实验性框架，已锁版本 v1.9.1 并做回归测试；
6. 尚未引入计费、团队协作、多区域高可用（MVP 范围外）。

## 9. 相关文档

- 产品说明：[`docs/product_desc.md`](docs/product_desc.md)
- 技术规格：[`docs/spec.md`](docs/spec.md)（架构 / 数据模型 / API / 运行时 / Skill 与 A2UI / 部署）
- 部署运维：[`docs/spec/06-deployment.md`](docs/spec/06-deployment.md)
