# 05 · 声明式 Skill 与 A2UI

## 1. 声明式 Skill

### 1.1 设计目标

- 用户可配置、可复用、可审计的工作流。
- **不执行任意代码**（Workers 无 bash / eval）。
- 由 Agent 通过 `skill.run` 工具调用。
- 预留 AOP Hook，后续平滑接入代码型 Skill。

### 1.2 Manifest Schema

```jsonc
{
  "name": "github-pr-summary",
  "description": "汇总指定仓库最近的 PR",
  "version": 1,
  "inputs": {
    "repo": { "type": "string", "required": true, "description": "owner/name" },
    "limit": { "type": "number", "default": 10 }
  },
  "steps": [
    {
      "id": "fetch",
      "type": "http",
      "method": "GET",
      "url": "https://api.github.com/repos/{{inputs.repo}}/pulls?state=open&per_page={{inputs.limit}}",
      "auth": "github",
      "allowDomain": ["api.github.com"],
      "headers": { "Accept": "application/vnd.github+json" }
    },
    {
      "id": "digest",
      "type": "llm",
      "model": "default",
      "prompt": "请汇总这些 PR 的要点：\n{{steps.fetch.body}}",
      "maxOutputTokens": 2000
    },
    {
      "id": "render",
      "type": "a2ui",
      "catalog": "https://zagent.dev/catalogs/basic/v1/catalog.json",
      "instruction": "把汇总结果渲染成一张卡片，含标题、PR 列表和『查看详情』按钮"
    },
    {
      "id": "out",
      "type": "output",
      "from": "{{steps.digest.text}}"
    }
  ]
}
```

### 1.3 步骤类型

| type | 字段 | 说明 |
|---|---|---|
| `http` | method / url / headers / body / auth / allowDomain | 发起 HTTP 请求；域名白名单必填 |
| `llm` | model / prompt / maxOutputTokens | 调用模型；模板变量可用 |
| `transform` | expression / from | 简单 JSON 路径 / 字符串处理 |
| `a2ui` | catalog / instruction | 生成 A2UI 界面 |
| `output` | from | 最终输出 |

### 1.4 变量与模板

- `{{inputs.<name>}}`
- `{{steps.<id>.body}}` / `.text` / `.json` / `.status`
- `{{env.<key>}}`（受限，仅内置）
- 渲染时做 HTML/JSON 转义；禁止任意表达式执行。

### 1.5 校验（`POST /api/skills/validate`）

- `name` 唯一、长度限制。
- `steps` 非空，`id` 唯一。
- 引用存在的 step / input。
- `http.url` 域名必须在 `allowDomain` 中（防 SSRF）。
- 禁止 `file://`、`localhost`、内网 IP。
- `auth` 必须是用户已授权的 provider。

### 1.6 执行器（`skill.run`）

```ts
const skillRun = defineTool({
  name: "skill.run",
  description: "运行当前工作区中的一个声明式 Skill",
  parameters: obj({ name: str(), inputs: obj({}) }),
  execute: async ({ name, inputs }, api, ctx) => {
    const skill = await loadSkill(name);                 // 从 BFF/DO 缓存
    const vars = { inputs, steps: {} as Record<string, StepResult> };
    for (const step of skill.manifest.steps) {
      const result = await runStep(step, vars, api, ctx); // http / llm / transform / a2ui
      vars.steps[step.id] = result;
      if (step.type === "a2ui") {
        await api.details({ a2ui: result.messages }, ctx);
      }
    }
    return { output: [{ type: "text", text: renderOutput(skill, vars) }] };
  },
});
```

要点：
- 每步失败即中止，返回可读错误。
- `http` 使用 `fetch`，超时 30s，限制响应大小（如 2MB）。
- `llm` 复用当前模型或指定模型。
- `a2ui` 通过 `@a2ui/agent` 编译，结果放 `details` 并推给前端。

### 1.7 AOP 拦截（预留）

pi-durable 原生 Hook 即 AOP：

```ts
export const SkillGuard = defineExtension({
  name: "skill-guard",
  hooks: [
    hook(ToolTask, {
      beforeTool: async (call, ctx) => {
        if (call.name !== "skill.run") return undefined;
        // 1) 审计：记录 workspace / user / skill / inputs
        // 2) 权限：该用户是否允许执行
        // 3) 配额：调用次数 / 并发
        // 4) 限流
        // 5) 未来：代码型 Skill 的沙箱策略
        if (!allowed(call)) return { block: "skill execution blocked" };
        return undefined;
      },
      afterTool: async (call, result, ctx) => {
        // 结果脱敏 / 埋点 / 成本统计
        return undefined;
      },
    }),
  ],
});
```

> Hook 签名以安装的 pi-durable 版本类型为准；升级时需回归。

## 2. A2UI 接入

### 2.1 依赖

| 端 | 包 |
|---|---|
| 客户端 | `@a2ui/react`、`@a2ui/web_core`（0.17.x） |
| 服务端 | `@a2ui/agent`（0.3.x） |
| 可选 | `@a2ui/markdown-it`、`@a2ui/catalog-mcp` |

协议版本：**A2UI v1.0**（包版本与协议版本不同，以 npm 实际版本为准）。

### 2.2 Catalog

- 自建 catalog：`https://zagent.dev/catalogs/basic/v1/catalog.json`
- 基于官方 basic catalog（18 组件 / 14 函数），用设计系统主题化。
- 组件：`Row / Column / List / Card / Tabs / Modal / Divider / Text / Image / Icon / Button / TextField / CheckBox / ChoicePicker / Slider / DateTimeInput`
- 函数：格式化、校验、`openUrl` 等。
- catalog 内含 `instructions`，由 SDK 注入模型系统提示词。
- 组件样式在主应用层通过 token 覆盖为「白 + 浅绿」。

### 2.3 服务端编译

```ts
import { A2uiGenerator, CatalogConfig, ExpressFormatFactory } from "@a2ui/agent";
import { Catalog } from "@a2ui/web_core";
import catalogJson from "../catalogs/zagent-basic.json";

const catalog = Catalog.fromJson(catalogJson);
const generator = new A2uiGenerator(
  [new CatalogConfig(catalog)],
  undefined,
  new ExpressFormatFactory(),
);

// 模型输出（A2UI Express / Direct JSON）→ 编译 + 校验
const messages = generator.compile(modelOutput);
```

- `ui.render` 工具负责：接收模型产出的 UI 描述，编译为 wire messages，放入工具 `details.a2ui`。
- 编译失败时把校验错误回给模型，让其自修正（最多 2 次）。

### 2.4 客户端渲染

```tsx
import { A2UIProvider, A2UISurface } from "@a2ui/react";
import { MessageProcessor } from "@a2ui/web_core";

// 1) 注册 zagent catalog（组件 + 主题）
// 2) 收到 WS `a2ui` 事件 → processor.apply(messages)
// 3) <A2UISurface surfaceId="s1" processor={processor} />
// 4) 用户操作 → processor 产生 action → WS 回传
```

- surface 随消息流内联渲染，可折叠。
- 加载失败 / 不支持 catalog：降级为纯文本提示。

### 2.5 持久化与回放

- 每批 A2UI wire messages 作为自定义 entry 写入 transcript：
  ```ts
  await conversation.commit((tx) => tx.entry({
    kind: "zagent.a2ui",
    data: { runId, messages },
  }), ctx);
  ```
- 刷新/重连时，DO 按顺序回放 `createSurface → updateComponents → updateDataModel`。
- 只回放最近 N 个 surface，避免无限增长。

### 2.6 能力协商

- 客户端 `hello` 时上报 `supportedCatalogIds`。
- DO 校验并在 `createSurface.catalogId` 中选择。
- 不支持时不生成 A2UI，退回文本。

## 3. 安全

| 风险 | 措施 |
|---|---|
| SSRF | http 步骤域名白名单，禁止内网/本地 |
| 任意代码 | 声明式步骤，无 eval |
| XSS | A2UI 只渲染声明式组件，不注入 HTML |
| 提示词注入 | Skill 输出作为数据，不作为指令 |
| 凭据泄露 | 引用 `oauth_connections`，不落 manifest |
| 成本失控 | 每步 token/超时上限 + 用户限流 |
