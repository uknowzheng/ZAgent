/**
 * 最小 MCP (Model Context Protocol) 客户端。
 *
 * 支持两种传输：
 *   - http: Streamable HTTP（POST JSON-RPC，响应可为 JSON 或 SSE）
 *   - sse : 旧版 HTTP+SSE（GET 建立事件流，POST 消息端点）
 *
 * 每次调用建立一次会话（initialize → initialized → 请求），
 * 对 MVP 足够；后续可缓存 session 以复用。
 */
export interface McpServerConfig {
  name: string;
  transport: "http" | "sse";
  endpoint: string;
  headers: Record<string, string>;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const PROTOCOL_VERSION = "2024-11-05";
const CLIENT_INFO = { name: "zagent", version: "0.1.0" };
const REQUEST_TIMEOUT_MS = 20_000;

class McpError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = "McpError";
  }
}

/** 解析一个 SSE 事件块（块已按空行切分，不含块间分隔符）。 */
export function parseSseBlock(block: string): { event?: string; data?: string } | undefined {
  const data: string[] = [];
  let event: string | undefined;
  for (const raw of block.split(/\r?\n/)) {
    if (!raw || raw.startsWith(":")) continue;
    const index = raw.indexOf(":");
    const field = index === -1 ? raw : raw.slice(0, index);
    const value = index === -1 ? "" : raw.slice(index + 1).replace(/^ /, "");
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  if (data.length === 0) return undefined;
  return { ...(event ? { event } : {}), data: data.join("\n") };
}

/** 取 JSON-RPC 响应结果；服务端 error 时抛 McpError。 */
export function rpcResult(message: JsonRpcMessage): unknown {
  if (message.error) {
    throw new McpError(message.error.message, message.error.code);
  }
  return message.result;
}

function jsonRpc(id: number, method: string, params?: unknown): JsonRpcMessage {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

function notification(method: string, params?: unknown): JsonRpcMessage {
  return { jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) };
}

async function postJson(
  endpoint: string,
  headers: Record<string, string>,
  body: JsonRpcMessage,
  signal: AbortSignal,
  sessionId?: string,
): Promise<{ messages: JsonRpcMessage[]; sessionId?: string }> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  const nextSession = response.headers.get("mcp-session-id") ?? sessionId;

  if (!response.ok) {
    throw new McpError(`MCP HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();

  if (!text.trim()) return { messages: [], ...(nextSession ? { sessionId: nextSession } : {}) };

  if (contentType.includes("text/event-stream")) {
    const messages: JsonRpcMessage[] = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const parsed = parseSseBlock(block);
      if (!parsed?.data) continue;
      try {
        messages.push(JSON.parse(parsed.data) as JsonRpcMessage);
      } catch {
        // 忽略无法解析的事件
      }
    }
    return { messages, ...(nextSession ? { sessionId: nextSession } : {}) };
  }

  try {
    const parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[];
    return {
      messages: Array.isArray(parsed) ? parsed : [parsed],
      ...(nextSession ? { sessionId: nextSession } : {}),
    };
  } catch {
    throw new McpError(`MCP returned non-JSON body: ${text.slice(0, 300)}`);
  }
}

/** Streamable HTTP：一个会话内串行请求。 */
async function withHttpSession<T>(
  config: McpServerConfig,
  signal: AbortSignal,
  fn: (call: (id: number, method: string, params?: unknown) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  let sessionId: string | undefined;
  let nextId = 1;

  const call = async (id: number, method: string, params?: unknown): Promise<unknown> => {
    const { messages, sessionId: sid } = await postJson(
      config.endpoint,
      config.headers,
      jsonRpc(id, method, params),
      signal,
      sessionId,
    );
    if (sid) sessionId = sid;
    const response = messages.find((message) => message.id === id);
    if (!response) throw new McpError(`MCP response missing for ${method}`);
    return rpcResult(response);
  };

  // initialize
  const init = (await call(nextId++, "initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: CLIENT_INFO,
  })) as { sessionId?: string } | undefined;
  if (init?.sessionId && !sessionId) sessionId = init.sessionId;

  // notifications/initialized（无 id）
  await postJson(
    config.endpoint,
    config.headers,
    notification("notifications/initialized"),
    signal,
    sessionId,
  ).catch(() => undefined);

  return fn((id, method, params) => call(id, method, params));
}

/** 旧版 HTTP+SSE：GET 读取事件流，POST 到 endpoint 事件给出的地址。 */
async function withSseSession<T>(
  config: McpServerConfig,
  signal: AbortSignal,
  fn: (call: (id: number, method: string, params?: unknown) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const response = await fetch(config.endpoint, {
    headers: { ...config.headers, accept: "text/event-stream" },
    signal,
  });
  if (!response.ok || !response.body) {
    throw new McpError(`MCP SSE HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let endpoint: string | undefined;
  let endpointResolve: ((value: string) => void) | undefined;
  const endpointPromise = new Promise<string>((resolve) => {
    endpointResolve = resolve;
  });

  const pending = new Map<number, { resolve: (value: JsonRpcMessage) => void; reject: (error: Error) => void }>();

  const dispatch = (message: JsonRpcMessage) => {
    if (message.id !== undefined && message.id !== null) {
      const waiter = pending.get(Number(message.id));
      if (waiter) {
        pending.delete(Number(message.id));
        waiter.resolve(message);
      }
    }
  };

  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.search(/\r?\n\r?\n/);
        while (boundary !== -1) {
          const raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + (buffer[boundary] === "\r" ? 4 : 2));
          const parsed = parseSseBlock(raw);
          if (parsed?.event === "endpoint" && parsed.data) {
            endpoint = new URL(parsed.data, config.endpoint).toString();
            endpointResolve?.(endpoint);
          } else if (parsed?.data) {
            try {
              dispatch(JSON.parse(parsed.data) as JsonRpcMessage);
            } catch {
              // 忽略心跳/非 JSON 数据
            }
          }
          boundary = buffer.search(/\r?\n\r?\n/);
        }
      }
    } catch (error) {
      for (const waiter of pending.values()) {
        waiter.reject(error instanceof Error ? error : new Error("MCP SSE stream failed"));
      }
      pending.clear();
    }
  })();

  const timeout = setTimeout(() => endpointResolve?.(""), REQUEST_TIMEOUT_MS);
  const messageEndpoint = await endpointPromise;
  clearTimeout(timeout);
  if (!messageEndpoint) {
    await reader.cancel().catch(() => undefined);
    throw new McpError("MCP SSE endpoint event timeout");
  }

  const send = async (body: JsonRpcMessage): Promise<JsonRpcMessage> => {
    const id = Number(body.id);
    const waiter = body.id === undefined
      ? Promise.resolve({ jsonrpc: "2.0" as const, result: null })
      : new Promise<JsonRpcMessage>((resolve, reject) => {
          pending.set(id, { resolve, reject });
        });
    const post = await fetch(messageEndpoint, {
      method: "POST",
      headers: { ...config.headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!post.ok) {
      pending.delete(id);
      throw new McpError(`MCP SSE POST ${post.status}`);
    }
    return waiter;
  };

  const call = async (id: number, method: string, params?: unknown): Promise<unknown> => {
    const message = await send(jsonRpc(id, method, params));
    return rpcResult(message);
  };

  try {
    await call(1, "initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    });
    await send(notification("notifications/initialized"));
    return await fn((id, method, params) => call(id, method, params));
  } finally {
    await reader.cancel().catch(() => undefined);
    void pump;
    void endpoint;
  }
}

async function withSession<T>(
  config: McpServerConfig,
  fn: (call: (id: number, method: string, params?: unknown) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return config.transport === "sse"
      ? await withSseSession(config, controller.signal, fn)
      : await withHttpSession(config, controller.signal, fn);
  } finally {
    clearTimeout(timer);
  }
}

export async function listMcpTools(config: McpServerConfig): Promise<McpToolInfo[]> {
  return withSession(config, async (call) => {
    const result = (await call(2, "tools/list", {})) as { tools?: McpToolInfo[] } | undefined;
    return result?.tools ?? [];
  });
}

export async function callMcpTool(
  config: McpServerConfig,
  tool: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return withSession(config, async (call) => {
    return call(2, "tools/call", { name: tool, arguments: args });
  });
}
