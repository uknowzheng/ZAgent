import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import {
  buildLoadedCapabilitiesSection,
  loadAgentMcpServers,
  loadAgentSkills,
  loadSubAgentConfigByName,
  loadSubAgentNames,
  resolveMainAgentRuntime,
} from "../agent-config.js";

interface SubagentArgs {
  task: string;
  agentName?: string;
}

interface ModelMessage {
  content?: string | Array<{ type?: string; text?: string }>;
}

function extractText(message: ModelMessage | undefined): string {
  if (!message?.content) return "";
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("");
}

/**
 * 子 Agent 工具：由主 Agent 以工具方式调用。
 * 子会话由当前 tool task 拥有，独立上下文执行；父任务中断会级联中断子会话。
 * 指定 agentName 时，子会话按该子 Agent 的配置创建（人设 / 模型 / 工具开关，
 * 以及它加载的 Skills / MCP）；不指定时继承主会话的 agent 配置（历史行为）。
 */
export function createSubagentExtension(env: Env, runtime: AgentRuntimeContext) {
  const tool = defineTool({
    name: "subagent",
    description:
      "Delegate a self-contained task to a subagent. Pass agentName to use a configured sub-agent (its persona, model, tools, loaded skills/MCP apply); omit it to use the default inherited context. The subagent works in its own context and returns its final answer.",
    replay: "safe",
    parameters: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description: "Complete, self-contained instructions for the subagent.",
        },
        agentName: {
          type: "string",
          description:
            "Optional configured sub-agent name (see Available sub-agents). Omit for the default inherited context.",
        },
      },
      required: ["task"],
    },
    execute: async (args: SubagentArgs, api, context) => {
      const workspaceId = runtime.workspaceId;
      const agentName = args.agentName?.trim() || undefined;

      // --- 解析目标子 Agent 配置（指定 agentName 时） ---
      let targetRuntime: ReturnType<typeof resolveMainAgentRuntime> | undefined;
      let targetLoadedSkills: Awaited<ReturnType<typeof loadAgentSkills>>;
      let targetLoadedMcp: Awaited<ReturnType<typeof loadAgentMcpServers>>;
      let targetInstructions: string | undefined;

      if (agentName) {
        const config = await loadSubAgentConfigByName(env, workspaceId, agentName);
        if (!config) {
          const available = await loadSubAgentNames(env, workspaceId);
          return {
            output: [
              {
                type: "text" as const,
                text:
                  `Sub-agent "${agentName}" not found. ` +
                  (available.length > 0
                    ? `Available sub-agents: ${available.join(", ")}.`
                    : "No sub-agents are configured in settings."),
              },
            ],
            isError: true,
            details: { agentName, availableSubAgents: available } as never,
          };
        }

        targetRuntime = resolveMainAgentRuntime(env, config);
        const [skills, mcpServers] = await Promise.all([
          loadAgentSkills(env, workspaceId, config.skillIds),
          loadAgentMcpServers(env, workspaceId, config.mcpIds),
        ]);
        targetLoadedSkills = skills;
        targetLoadedMcp = mcpServers;

        const section = buildLoadedCapabilitiesSection({
          skills,
          mcpServers,
          // 子 Agent 清单避免递归自我引用；子会话内再次调用 subagent 仍走工具本身
          subAgentNames: [],
          connectedProviders: (runtime.connectedProviders ?? []).filter((provider) =>
            targetRuntime!.toolNames.some((name) => name.startsWith(`connector.${provider}.`)),
          ),
          includeSkills:
            targetRuntime.toolNames.includes("skill.run") ||
            targetRuntime.toolNames.includes("skill.list"),
          includeMcp:
            targetRuntime.toolNames.includes("mcp.list") ||
            targetRuntime.toolNames.includes("mcp.call"),
          includeSubAgents: false,
          includeConnectors: targetRuntime.toolNames.some((name) => name.startsWith("github.") || name.startsWith("feishu.")),
        });
        targetInstructions = section
          ? `${targetRuntime.instructions}\n\n${section}`
          : targetRuntime.instructions;
      }

      // --- 创建（或复用本 tool task 的）子会话 ---
      // AgentChange.tools/modelTools 在框架内只取工具的 name（已核对 pi-durable 1.9.1 的 names()），
      // 这里传 {name} 形状即可让子会话按目标工具名单筛选；模型未配置则不传（继承主会话）。
      const toolRefs = targetRuntime
        ? (targetRuntime.toolNames.map((name) => ({ name })) as never)
        : undefined;
      const targetAgentChange = targetRuntime
        ? {
            // 未配置模型时 modelRef 为 undefined：框架 applyChange 对 undefined 不改（继承主会话模型）
            model: targetRuntime.modelRef as never,
            instructions: targetInstructions,
            tools: toolRefs,
            modelTools: toolRefs,
          }
        : undefined;
      const childId = await api.commit(async (tx) => {
        const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
        if (existing) return existing.id;
        const created = await tx.createConversation({
          ownership: { kind: "task", taskId: api.taskId },
          ...(targetAgentChange ? { agent: targetAgentChange } : {}),
        });
        return created.id;
      }, context);

      const handle = await api.conversation(childId, context);
      if (!handle) {
        return {
          output: [{ type: "text" as const, text: "subagent conversation unavailable" }],
          isError: true,
          details: { conversationId: childId, status: "unavailable" } as never,
        };
      }

      await api.details(
        agentName ? { conversationId: childId, agentName } : { conversationId: childId },
        context,
      );

      // --- 执行期把运行时上下文切到目标子 Agent（工具拦截钩子读的是这份共享上下文） ---
      const previous = agentName
        ? {
            toolNames: runtime.mainAgentToolNames,
            name: runtime.mainAgentName,
            loadedSkills: runtime.loadedSkills,
            loadedMcpServers: runtime.loadedMcpServers,
          }
        : undefined;
      if (agentName && targetRuntime) {
        runtime.mainAgentToolNames = targetRuntime.toolNames;
        runtime.mainAgentName = targetRuntime.name;
        runtime.loadedSkills = targetLoadedSkills;
        runtime.loadedMcpServers = targetLoadedMcp;
      }

      let settled;
      try {
        const submission = await handle.submit(
          {
            type: "input",
            content: args.task,
            requestId: `subagent:${api.taskId}`,
          },
          context,
        );
        settled = await submission.wait(context);
      } finally {
        if (previous) {
          runtime.mainAgentToolNames = previous.toolNames;
          runtime.mainAgentName = previous.name;
          runtime.loadedSkills = previous.loadedSkills;
          runtime.loadedMcpServers = previous.loadedMcpServers;
        }
      }

      if (settled.status !== "done" || settled.answer === undefined) {
        const reason = settled.status === "unanswered" ? settled.reason : "no_answer";
        return {
          output: [
            {
              type: "text" as const,
              text: `subagent ended without an answer (${reason})`,
            },
          ],
          isError: true,
          details: { conversationId: childId, status: "unanswered", reason } as never,
        };
      }

      const answerEntryId = settled.answer;
      const answer = await api.commit(async (tx) => {
        const entry = await tx.entry(answerEntryId);
        return extractText(entry?.model?.[0] as ModelMessage | undefined);
      }, context);

      return {
        output: [{ type: "text" as const, text: answer || "subagent completed without text" }],
        details: {
          conversationId: childId,
          status: "done",
          answer,
          ...(agentName ? { agentName } : {}),
        } as never,
      };
    },
  });

  return defineExtension({
    name: "subagent",
    tools: [tool],
  });
}

