import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Todo } from "@zagent/shared/types";

/**
 * 计划任务工具。
 * TODO(M4): 把 todos 写入自定义文档 zagent.todos，并通过 WS 推送 todo.update。
 */
export const todoUpdateTool = defineTool({
  name: "todo.update",
  description: "更新当前会话的计划任务列表",
  parameters: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            status: { type: "string", enum: ["pending", "in_progress", "done", "blocked"] },
            sort: { type: "number" },
          },
          required: ["id", "title", "status"],
        },
      },
    },
    required: ["todos"],
  },
  execute: async (args: { todos: Todo[] }) => {
    // TODO(M4): 持久化到对话文档 + 触发 WS 事件
    return {
      output: [{ type: "text" as const, text: `updated ${args.todos.length} todos` }],
      details: {
        todos: args.todos.map((todo) => ({
          id: todo.id,
          title: todo.title,
          status: todo.status,
          sort: todo.sort,
        })),
      },
    };
  },
});

export const todoExtension = defineExtension({
  name: "todo",
  tools: [todoUpdateTool],
});
