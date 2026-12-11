import { A2uiGenerator, CatalogConfig } from "@a2ui/agent";
import { Catalog } from "@a2ui/web_core/catalog";
import type { Models } from "@earendil-works/pi-ai/models";
import type { AgentRuntimeContext } from "../context.js";
import { getChatModel } from "../chat-model.js";
import basicCatalogDocument from "./basic-catalog.json" with { type: "json" };


/**
 * 服务端只能用模型形态的 catalog：`@a2ui/web_core/catalogs/basic/v1` 的
 * `basicCatalog` 携带 lit Web Component 实现，模块求值时会引用 `HTMLElement`，
 * 在 Worker（无 DOM）中直接崩溃。这里改从发布的 catalog 文档 JSON 构建
 * （与 @a2ui/web_core v0.17.0 内置 basic catalog 同源），仅用于提示词生成与校验；
 * 实际渲染在浏览器端由官方 basicCatalog 完成。
 */
const basicCatalog = Catalog.fromJson(basicCatalogDocument);

let generator: A2uiGenerator | undefined;

function getGenerator(): A2uiGenerator {
  if (!generator) {
    generator = new A2uiGenerator([new CatalogConfig(basicCatalog)]);
  }
  return generator;
}

export interface A2uiRenderInput {
  instruction: string;
  data?: unknown;
  model?: string;
}

export interface A2uiRenderOutput {
  text: string;
  messages: unknown[];
}

/** 用一次模型调用生成并校验 A2UI 消息。 */
export async function renderA2ui(
  input: A2uiRenderInput,
  models: Models,
  runtime: AgentRuntimeContext,
): Promise<A2uiRenderOutput> {
  const supportedCatalogIds =
    runtime.catalogIds && runtime.catalogIds.length > 0
      ? runtime.catalogIds
      : [basicCatalog.id];

  const processor = getGenerator().createProcessor({ supportedCatalogIds });

  const model = getChatModel(models, input.model);
  if (!model) throw new Error("A2UI model unavailable");

  const userPrompt = [
    input.instruction,
    input.data === undefined
      ? ""
      : `\n\nUse this data:\n${JSON.stringify(input.data, null, 2)}`,
  ]
    .filter(Boolean)
    .join("");

  const message = await models.completeSimple(model, {
    systemPrompt: [
      "You generate A2UI surfaces for an interactive chat product.",
      "Follow the A2UI format rules exactly.",
      "",
      processor.promptSnippet,
    ].join("\n"),
    messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }],
  });

  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");

  const parts = processor.parseResponse(text, { state: processor.createState() });
  const messages: unknown[] = [];
  const texts: string[] = [];

  for (const part of parts) {
    if (part.type === "a2ui") messages.push(...part.a2ui);
    else if (part.type === "text") texts.push(part.text);
  }

  return { text: texts.join("").trim(), messages };
}
