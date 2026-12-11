import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { AgentRuntimeContext } from "../context.js";
import { renderA2ui } from "../a2ui/renderer.js";

export function createUiExtension(runtime: AgentRuntimeContext) {
  const tool = defineTool({
    name: "ui.render",
    description:
      "Render an interactive A2UI surface for the user. Use for forms, choices, tables or other structured UI.",
    parameters: {
      type: "object",
      properties: {
        instruction: {
          type: "string",
          description: "What the surface should let the user see or do.",
        },
        data: {
          type: "object",
          description: "Optional structured data to render.",
        },
      },
      required: ["instruction"],
    },
    execute: async (args: { instruction: string; data?: unknown }, api, _context) => {
      const { text, messages } = await renderA2ui(args, api.models, runtime);

      if (messages.length === 0) {
        return {
          output: [{ type: "text" as const, text: text || "No surface was produced." }],
          isError: true,
        };
      }

      return {
        output: [
          {
            type: "text" as const,
            text: text || "Rendered an interactive surface for the user.",
          },
        ],
        details: { a2ui: messages } as never,
      };
    },
  });

  return defineExtension({ name: "ui", tools: [tool] });
}
