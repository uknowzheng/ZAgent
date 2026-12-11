import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import { decryptSecret } from "../crypto.js";
import { q, sbGet } from "../supabase.js";
import { isMcpServerLoadedForAgent } from "../agent-config.js";
import { callMcpTool, listMcpTools, type McpServerConfig } from "./client.js";

interface McpRow {
  name: string;
  transport: "http" | "sse";
  endpoint: string;
  headers_enc: string | null;
  enabled: boolean;
}

function requireWorkspace(runtime: AgentRuntimeContext): string {
  if (!runtime.workspaceId) throw new Error("workspace context not ready");
  return runtime.workspaceId;
}

async function loadServer(env: Env, workspaceId: string, name: string): Promise<McpServerConfig> {
  const rows = await sbGet<McpRow[]>(
    env,
    `mcp_servers?workspace_id=eq.${workspaceId}&name=eq.${q(name)}&enabled=eq.true&limit=1`,
  );
  const row = rows[0];
  if (!row) throw new Error(`MCP server not found or disabled: ${name}`);

  let headers: Record<string, string> = {};
  if (row.headers_enc) {
    try {
      headers = JSON.parse(await decryptSecret(env, row.headers_enc)) as Record<string, string>;
    } catch {
      throw new Error(`failed to decrypt headers for MCP server: ${name}`);
    }
  }

  return {
    name: row.name,
    transport: row.transport,
    endpoint: row.endpoint,
    headers,
  };
}

async function listServers(
  env: Env,
  workspaceId: string,
  runtime: AgentRuntimeContext,
): Promise<McpRow[]> {
  const rows = await sbGet<McpRow[]>(
    env,
    `mcp_servers?workspace_id=eq.${workspaceId}&enabled=eq.true&select=name,transport,endpoint,headers_enc,enabled&order=name.asc`,
  );
  // 已设加载范围时只列已加载到当前 Agent 的服务器（未设范围时为工作区全部已启用）。
  if (!runtime.loadedMcpServers) return rows;
  const loadedNames = new Set(runtime.loadedMcpServers.map((server) => server.name));
  return rows.filter((row) => loadedNames.has(row.name));
}

function describeResult(result: unknown): { text: string; details: unknown } {
  if (result && typeof result === "object" && "content" in result) {
    const content = (result as { content?: unknown }).content;
    if (Array.isArray(content)) {
      const text = content
        .map((item) => {
          if (item && typeof item === "object" && "text" in item) {
            return String((item as { text?: unknown }).text ?? "");
          }
          return JSON.stringify(item);
        })
        .join("\n");
      return { text: text || "(empty result)", details: result };
    }
  }
  if (typeof result === "string") return { text: result, details: result };
  return { text: JSON.stringify(result), details: result };
}

export function createMcpExtension(env: Env, runtime: AgentRuntimeContext) {
  const list = defineTool({
    name: "mcp.list",
    description:
      "List the MCP servers loaded for this agent and the tools they expose.",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      try {
        const workspaceId = requireWorkspace(runtime);
        const rows = await listServers(env, workspaceId, runtime);
        if (rows.length === 0) {
          return {
            output: [
              {
                type: "text" as const,
                text: runtime.loadedMcpServers
                  ? "No MCP servers are loaded for this agent."
                  : "No MCP servers configured.",
              },
            ],
          };
        }

        const lines: string[] = [];
        const details: unknown[] = [];
        for (const row of rows) {
          try {
            const config = await loadServer(env, workspaceId, row.name);
            const tools = await listMcpTools(config);
            lines.push(`${row.name} (${row.transport}):`);
            for (const tool of tools) {
              lines.push(`  - ${tool.name}${tool.description ? `: ${tool.description}` : ""}`);
            }
            details.push({ server: row.name, tools });
          } catch (error) {
            lines.push(`${row.name}: unavailable (${error instanceof Error ? error.message : "error"})`);
            details.push({ server: row.name, error: true });
          }
        }

        return {
          output: [{ type: "text" as const, text: lines.join("\n") }],
          details: { servers: details } as never,
        };
      } catch (error) {
        return {
          output: [{ type: "text" as const, text: error instanceof Error ? error.message : "mcp.list failed" }],
          isError: true,
        };
      }
    },
  });

  const call = defineTool({
    name: "mcp.call",
    description:
      "Call a tool on an MCP server loaded for this agent (see Loaded capabilities or mcp.list) and return its result.",
    parameters: {
      type: "object",
      properties: {
        server: { type: "string", description: "MCP server name as loaded for this agent." },
        tool: { type: "string", description: "Tool name exposed by the server." },
        arguments: { type: "object", description: "Tool arguments." },
      },
      required: ["server", "tool"],
    },
    execute: async (args: {
      server: string;
      tool: string;
      arguments?: Record<string, unknown>;
    }) => {
      // 范围校验：只能调用已加载到当前 Agent 的服务器（未设范围时放行，兼容历史行为）。
      if (!isMcpServerLoadedForAgent(runtime.loadedMcpServers, args.server)) {
        const loadedNames = (runtime.loadedMcpServers ?? []).map((server) => server.name);
        return {
          output: [
            {
              type: "text" as const,
              text:
                `MCP server "${args.server}" is not loaded for this agent. ` +
                (loadedNames.length > 0
                  ? `Loaded servers: ${loadedNames.join(", ")}. Use mcp.list for their tools.`
                  : "No MCP servers are loaded for this agent."),
            },
          ],
          isError: true,
          details: { server: args.server, loadedServers: loadedNames } as never,
        };
      }
      try {
        const workspaceId = requireWorkspace(runtime);
        const config = await loadServer(env, workspaceId, args.server);
        const result = await callMcpTool(config, args.tool, args.arguments ?? {});
        const { text, details } = describeResult(result);
        return {
          output: [{ type: "text" as const, text }],
          details: { server: args.server, tool: args.tool, result: details } as never,
        };
      } catch (error) {
        return {
          output: [
            {
              type: "text" as const,
              text: `mcp.call failed: ${error instanceof Error ? error.message : "unknown error"}`,
            },
          ],
          isError: true,
        };
      }
    },
  });

  return defineExtension({ name: "mcp", tools: [list, call] });
}
