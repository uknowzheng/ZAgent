import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  Harness,
  type ConversationId,
  type ConversationWatch,
  type Cursor,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { openDurableObjectSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/cloudflare";
import { clientEventSchema, type ClientEvent } from "@zagent/shared/events";
import type {
  A2UIWireMessage,
  TranscriptAttachment,
  TranscriptItem,
} from "@zagent/shared/types";
import type { Env } from "./env.js";
import { createRuntimeContext, type AgentRuntimeContext } from "./context.js";
import { buildModels, buildRegistry, registerModelProvider, resolveModel } from "./harness.js";
import { describeAgentError } from "./agent-errors.js";
import { SupabaseCredentialStore } from "./model-credentials.js";
import { loadConnectedOAuthProviders } from "./oauth-connections.js";
import {
  buildLoadedCapabilitiesSection,
  loadAgentMcpServers,
  loadAgentSkills,
  loadMainAgentConfig,
  loadSubAgentNames,
  resolveMainAgentRuntime,
} from "./agent-config.js";

interface Wake {
  active: boolean;
  at?: number;
}

type SubmitEvent = Extract<ClientEvent, { type: "submit" }>;
type SteerEvent = Extract<ClientEvent, { type: "steer" }>;

const SESSION_KEY = (id: string) => `zagent:session:${id}`;
const TRACE_INDEX_KEY = "zagent:trace:index";
const TRACE_RUN_KEY = (id: string) => `zagent:trace:run:${id}`;
const MAX_TRACE_EVENTS = 500;
const MAX_TRACE_RUNS = 50;

interface TraceEvent {
  type: string;
  seq: number;
  ts: string;
  data: unknown;
}

interface TraceRecord {
  runId: string;
  sessionId: string;
  startedAt: string;
  endedAt?: string;
  status?: string;
  usage?: { inputTokens: number; outputTokens: number; costUsd: number };
  events: TraceEvent[];
}

interface ContentPart {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
}

interface LiveToolSlot {
  callId: string;
  name: string;
  status: string;
  output?: string;
  details?: unknown;
}

interface LiveDoc {
  generation?: { message?: { content?: ContentPart[] } };
  tools?: LiveToolSlot[];
  run?: { turns?: number };
  runFailure?: { reason?: string; detail?: string };
}

interface ViewMessage {
  role?: string;
  content?: string | ContentPart[];
}

interface ViewEntry {
  id: number;
  kind: string;
  model?: ViewMessage[];
  data?: unknown;
}

interface View {
  entries: ViewEntry[];
  docs: Record<string, unknown>;
}

interface RunTracker {
  runId: string;
  sessionId: string;
  partialText: string;
  seenEntries: Set<number>;
  toolCalls: Map<string, unknown>;
  announcedTools: Set<string>;
  completedTools: Set<string>;
  toolStartedAt: Map<string, number>;
  answered: boolean;
}

/**
 * 1 个 DO / workspace。
 * - 持有 pi-durable Harness（唯一写者）
 * - 承载该 workspace 的所有 conversation（= session）
 * - 通过 WebSocket 推送事件
 */
export class WorkspaceAgent implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: Env;
  private readonly runtime: AgentRuntimeContext = createRuntimeContext();
  private harness?: Harness;
  private registry?: ReturnType<typeof buildRegistry>;
  private sockets = new Set<WebSocket>();
  private seq = 0;
  private catalogs: string[] = [];
  private trackers = new Map<string, RunTracker>();
  private traces = new Map<string, TraceRecord>();
  private models?: ReturnType<typeof buildModels>;
  private modelCredentials?: SupabaseCredentialStore;
  /** 上次按工作区凭据同步 Provider 注册的时刻（登录后下一轮对话即生效，20s 节流）。 */
  private providersSyncedAt = 0;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;

    state.blockConcurrencyWhile(async () => {
      // fallback alarm：open/recover 失败时也能被重新拉起
      const fallback = Date.now() + 60_000;
      const current = await state.storage.getAlarm();
      if (current === null || current > fallback) await state.storage.setAlarm(fallback);

      const storage = await openDurableObjectSqliteStorage(state.storage);
      const workspaceId = await state.storage.get<string>("zagent:workspaceId");
      this.runtime.workspaceId = workspaceId;
      if (workspaceId) {
        this.modelCredentials = new SupabaseCredentialStore(this.env, workspaceId);
      }
      this.models = buildModels(this.env, this.modelCredentials);
      this.registry = buildRegistry(this.env, this.runtime);
      this.harness = await Harness.open(
        storage,
        {
          models: this.models,
          registry: this.registry,
          // 关掉供应商层重试、框架层只留 1 次：免费额度 429 时别连环重试烧额度与时间。
          settings: {
            stream: { maxRetries: 0 },
            retry: { maxRetries: 1 },
          },
          // TODO(M3): 注入 R2ExecutionEnv（需完整实现 pi-durable ExecutionEnv 接口）。
          onWake: (wake: Wake) => void this.arm(wake),
        },
        BACKGROUND_CONTEXT,
      );

      await this.arm(this.harness.wake() as Wake);
      // 预注册该工作区已登录的全部 Provider 模型目录（读不到时静默，提交时还会再同步）
      await this.syncModelProviders(true).catch(() => undefined);
      this.harness.resume();
    });
  }

  async alarm(): Promise<void> {
    if (!this.harness) return;
    await this.arm({ ...(this.harness.wake() as Wake), active: true });
    this.harness.resume();
  }

  /** 按工作区凭据把已登录 Provider 注册进 Models（20s 节流；extraProvider 立即注册）。 */
  private async syncModelProviders(force = false, extraProviderId?: string): Promise<void> {
    if (!this.models) return;
    if (extraProviderId) registerModelProvider(this.models, extraProviderId);
    if (!this.modelCredentials) return;
    const now = Date.now();
    if (!force && now - this.providersSyncedAt < 20_000) return;
    this.providersSyncedAt = now;
    const infos = await this.modelCredentials.list();
    for (const info of infos) registerModelProvider(this.models, info.providerId);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);

    // /v1/workspaces/:workspaceId/... —— 记录 workspace 上下文供工具使用。
    if (parts[0] === "v1" && parts[1] === "workspaces" && parts[2]) {
      if (this.runtime.workspaceId !== parts[2]) {
        this.runtime.workspaceId = parts[2];
        await this.state.storage.put("zagent:workspaceId", parts[2]);
      }
    }

    if (req.headers.get("Upgrade") === "websocket") return this.handleWebSocket(req);

    const action = parts.at(-1);

    if (parts.includes("dev")) return this.handleDev(parts);

    switch (action) {
      case "submit":
        return this.handleSubmit(req);
      case "abort":
        return this.handleAbort(req);
      case "usage":
        return this.handleUsage();
      case "transcript":
        return this.handleTranscript(req);
      default:
        return json({ error: { code: "not_found", message: "unknown action" } }, 404);
    }
  }

  // ---------------- WebSocket ----------------

  private handleWebSocket(_req: Request): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // TODO: 改用 WebSocket Hibernation API（state.acceptWebSocket + webSocketMessage）
    server.accept();
    this.sockets.add(server);

    server.addEventListener("message", (event) => {
      void this.onClientMessage(String(event.data));
    });
    server.addEventListener("close", () => this.sockets.delete(server));
    server.addEventListener("error", () => this.sockets.delete(server));

    return new Response(null, { status: 101, webSocket: client });
  }

  private async onClientMessage(raw: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.emit("error", { code: "invalid_input", message: "invalid json" });
      return;
    }

    const parsed = clientEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.emit("error", { code: "invalid_input", message: parsed.error.message });
      return;
    }

    const event = parsed.data;
    switch (event.type) {
      case "hello":
        this.catalogs = event.supportedCatalogIds ?? [];
        this.runtime.catalogIds = this.catalogs;
        this.emit("ready", { catalogs: this.catalogs });
        break;
      case "submit":
        this.runtime.mode = event.mode;
        await this.submit(event);
        break;
      case "steer":
        await this.steer(event);
        break;
      case "abort":
        await this.abort(event.sessionId);
        break;
      case "a2ui.action":
        // A2UI 用户操作作为新的输入回灌（结构化 JSON，便于模型理解）
        this.runtime.mode = "execute";
        await this.submit({
          type: "submit",
          requestId: `a2ui:${event.runId}:${Date.now()}`,
          sessionId: event.sessionId,
          text: JSON.stringify({
            type: "a2ui.action",
            surfaceId: event.surfaceId,
            action: event.action,
          }),
          mode: "execute",
        });
        break;
      case "resume":
        // TODO(M2): 回放 lastSeq 之后的事件 / A2UI entries
        break;
      case "ping":
        this.emit("pong", { t: event.t });
        break;
    }
  }

  // ---------------- 核心流程 ----------------

  private async submit(event: SubmitEvent): Promise<void> {
    const harness = this.requireHarness();
    const runId = event.requestId;

    const tracker: RunTracker = {
      runId,
      sessionId: event.sessionId,
      partialText: "",
      seenEntries: new Set(),
      toolCalls: new Map(),
      announcedTools: new Set(),
      completedTools: new Set(),
      toolStartedAt: new Map(),
      answered: false,
    };
    this.trackers.set(runId, tracker);
    this.traces.set(runId, {
      runId,
      sessionId: event.sessionId,
      startedAt: new Date().toISOString(),
      events: [],
    });
    this.emit("run.start", { sessionId: event.sessionId }, runId);

    let watch: ConversationWatch | undefined;

    try {
      const conversation = await this.getOrCreateConversation(event.sessionId);

      // 主 Agent 配置（设置「Agent 设置」中编辑的人设/模型/工具）：
      // 每轮提交前现读，改完设置下一条消息即生效；读不到时回退 env 默认。
      const mainConfig = await loadMainAgentConfig(this.env, this.runtime.workspaceId);
      const mainRuntime = resolveMainAgentRuntime(this.env, mainConfig);
      this.runtime.mainAgentToolNames = mainRuntime.toolNames;
      this.runtime.mainAgentName = mainRuntime.name;

      // 「模型管理」新保存的凭据：把对应 Provider 注册进 Models（本轮主/子 Agent 共用同一实例）；
      // 本轮配置的模型 Provider 也一并确保注册（平台 env 密钥走 ambient 解析）。
      await this.syncModelProviders(false, mainRuntime.modelRef?.provider).catch(() => undefined);

      // 按该 Agent 的 skill_ids / mcp_ids 加载 Skills 与 MCP（空名单 = 全部已启用；
      // 无配置行时为 undefined = 不设范围）。清单同时喂给运行时的范围校验与本轮人设尾注，
      // 模型开局就知道自己能用哪些 Skill / MCP / 子 Agent。
      const hasConnectorTools = mainRuntime.toolNames.some((name) => name.startsWith("connector."));
      const [loadedSkills, loadedMcpServers, subAgentNames, connectedOAuthProviders] = await Promise.all([
        loadAgentSkills(
          this.env,
          this.runtime.workspaceId,
          mainConfig ? mainRuntime.skillIds : undefined,
        ),
        loadAgentMcpServers(
          this.env,
          this.runtime.workspaceId,
          mainConfig ? mainRuntime.mcpIds : undefined,
        ),
        mainConfig && mainRuntime.toolNames.includes("subagent")
          ? loadSubAgentNames(this.env, this.runtime.workspaceId)
          : Promise.resolve([] as string[]),
        // 第三方授权（GitHub / 飞书）：用户在设置里连过、且本轮启用了对应 Connector 工具的才提示模型。
        hasConnectorTools
          ? loadConnectedOAuthProviders(this.env, this.runtime.workspaceId)
          : Promise.resolve([]),
      ]);
      this.runtime.loadedSkills = loadedSkills;
      this.runtime.loadedMcpServers = loadedMcpServers;
      this.runtime.connectedOAuthProviders = connectedOAuthProviders;
      const loadedSection = buildLoadedCapabilitiesSection({
        skills: loadedSkills,
        mcpServers: loadedMcpServers,
        subAgentNames,
        connectedOAuthProviders: connectedOAuthProviders.filter(
          (provider) =>
            mainRuntime.toolNames.some((name) => name.startsWith(`connector.${provider}.`)),
        ),
        includeSkills:
          mainRuntime.toolNames.includes("skill.run") ||
          mainRuntime.toolNames.includes("skill.list"),
        includeMcp:
          mainRuntime.toolNames.includes("mcp.list") ||
          mainRuntime.toolNames.includes("mcp.call"),
        includeSubAgents: mainRuntime.toolNames.includes("subagent"),
        includeConnectors: hasConnectorTools,
      });
      const instructions = loadedSection
        ? `${mainRuntime.instructions}\n\n${loadedSection}`
        : mainRuntime.instructions;

      // 工具筛选：显式子集时把 tools/modelTools 限定到启用名单（模型看不到禁用工具，
      // 钩子再兜底拦截）；全部启用时传 null 清掉上一轮可能残留的筛选。
      const filteredToolObjects = (() => {
        if (!mainRuntime.toolsFiltered || !this.registry) return null;
        const byName = new Map(
          this.registry.snapshot().tools().map((entry) => [entry.tool.name, entry.tool]),
        );
        return mainRuntime.toolNames
          .map((name) => byName.get(name))
          .filter((tool) => tool !== undefined);
      })();

      await conversation.configure(
        {
          model: mainRuntime.modelRef ?? resolveModel(this.env),
          instructions,
          cwd: `/ws/${event.sessionId}`,
          maxTurns: 30,
          tools: mainRuntime.toolsFiltered ? filteredToolObjects : null,
          modelTools: mainRuntime.toolsFiltered ? filteredToolObjects : null,
        },
        BACKGROUND_CONTEXT,
      );

      watch = await conversation.watch(BACKGROUND_CONTEXT, { min: 20, max: 100 });
      watch.start(async (call) => {
        if (call.kind !== "value") return;
        this.onView(tracker, call.value as unknown as View);
      });

      const attachments: TranscriptAttachment[] | undefined = event.attachments?.length
        ? event.attachments.map((attachment) => ({
            fileId: attachment.fileId,
            kind: attachment.kind,
            ...(attachment.name ? { name: attachment.name } : {}),
          }))
        : undefined;

      const submission = await conversation.submit(
        {
          type: "input",
          content: event.text,
          requestId: event.requestId,
          ...(attachments
            ? { entry: { kind: "zagent.user", data: { attachments } as never } }
            : {}),
        },
        BACKGROUND_CONTEXT,
      );

      const settled = await submission.wait(BACKGROUND_CONTEXT);
      await watch.stop();
      watch = undefined;

      // 兜底补发最终文本：快速回复时 watch 可能漏掉最后一帧 generation，
      // 文本已在 transcript 里但前端没有 delta 会看不到回复。
      if (settled.status === "done") {
        try {
          const recent = await conversation.entries(
            { order: "descending" },
            20,
            undefined,
            BACKGROUND_CONTEXT,
          );
          let finalText = "";
          for (const entry of recent.items) {
            if (entry.kind !== "pi.assistant") continue;
            const first = entry.model?.[0] as ModelMessage | undefined;
            const text = extractMessageText(first?.content);
            if (text) {
              finalText = text;
              break;
            }
          }
          if (finalText && finalText !== tracker.partialText) {
            if (finalText.startsWith(tracker.partialText)) {
              this.emit(
                "message.delta",
                { text: finalText.slice(tracker.partialText.length) },
                runId,
              );
            } else {
              if (tracker.partialText) {
                this.emit("message.done", { messageId: `m-${runId}` }, runId);
              }
              this.emit("message.delta", { text: finalText }, runId);
            }
            tracker.partialText = finalText;
          }
        } catch {
          // 读取最终条目失败不影响 run 收尾（可能已由 watch 完整推送）
        }
      }

      if (!tracker.answered && tracker.partialText) {
        this.emit("message.done", { messageId: `m-${runId}` }, runId);
      }

      const usage = await this.readUsage(harness);
      this.emit("usage.update", usage, runId);

      const status =
        settled.status === "done"
          ? "done"
          : "reason" in settled && settled.reason === "aborted"
            ? "aborted"
            : "error";
      this.emit("run.end", { status }, runId);
      await this.flushTrace(tracker, status, usage);
    } catch (error) {
      if (watch) await watch.stop().catch(() => undefined);
      const detail = error instanceof Error ? error.message : "unknown";
      console.error(`[zagent] run ${runId} failed:`, detail);
      this.emit(
        "error",
        { code: "agent_error", message: describeAgentError(detail) },
        runId,
      );
      this.emit("run.end", { status: "error" }, runId);
      await this.flushTrace(tracker, "error");
    } finally {
      this.trackers.delete(runId);
    }
  }

  private onView(tracker: RunTracker, view: View): void {
    const live = view.docs["pi.live"] as LiveDoc | undefined;
    if (!live) return;

    // 1) 提取模型给出的工具调用参数
    for (const entry of view.entries) {
      if (tracker.seenEntries.has(entry.id)) continue;
      tracker.seenEntries.add(entry.id);

      for (const message of entry.model ?? []) {
        if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
        for (const part of message.content) {
          if (part.type === "toolCall" && typeof part.id === "string") {
            tracker.toolCalls.set(part.id, part.arguments ?? {});
          }
        }
      }
    }

    // 2) 增量文本
    const partial = extractText(live.generation?.message?.content);
    if (partial) {
      if (partial.startsWith(tracker.partialText)) {
        const delta = partial.slice(tracker.partialText.length);
        if (delta) this.emit("message.delta", { text: delta }, tracker.runId);
      } else {
        if (tracker.partialText) {
          this.emit("message.done", { messageId: `m-${tracker.runId}` }, tracker.runId);
        }
        this.emit("message.delta", { text: partial }, tracker.runId);
      }
      tracker.partialText = partial;
    }

    // 3) 工具调用状态
    for (const slot of live.tools ?? []) {
      if (!tracker.announcedTools.has(slot.callId)) {
        tracker.announcedTools.add(slot.callId);
        tracker.toolStartedAt.set(slot.callId, Date.now());
        this.emit(
          "tool.call",
          {
            name: slot.name,
            input: tracker.toolCalls.get(slot.callId) ?? null,
            callId: slot.callId,
          },
          tracker.runId,
        );
      }

      if (slot.status === "done" && !tracker.completedTools.has(slot.callId)) {
        tracker.completedTools.add(slot.callId);
        const startedAt = tracker.toolStartedAt.get(slot.callId) ?? Date.now();
        this.emit(
          "tool.result",
          {
            name: slot.name,
            callId: slot.callId,
            ok: true,
            output: slot.output ?? slot.details ?? "",
            durationMs: Date.now() - startedAt,
          },
          tracker.runId,
        );

        // 工具 details 中的副作用数据：A2UI surface / todo 列表
        this.emitToolDetails(tracker.runId, slot.details);
      }
    }

    // 4) 运行结束但没有答案时，给出原因
    if (!live.run && live.runFailure && !tracker.answered) {
      tracker.answered = true;
      const detail = live.runFailure.detail ?? live.runFailure.reason ?? "run failed";
      console.error(`[zagent] run ${tracker.runId} failed:`, detail);
      this.emit(
        "error",
        { code: "agent_error", message: describeAgentError(detail) },
        tracker.runId,
      );
    }
  }

  private emitToolDetails(runId: string, raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const details = raw as { a2ui?: unknown; todos?: unknown };

    if (Array.isArray(details.a2ui) && details.a2ui.length > 0) {
      this.emit("a2ui", { messages: details.a2ui }, runId);
    }

    if (Array.isArray(details.todos)) {
      this.emit("todo.update", { todos: details.todos }, runId);
    }
  }

  private async readUsage(harness: Harness) {
    try {
      const state = await harness.usage(BACKGROUND_CONTEXT);
      let input = 0;
      let output = 0;
      let cost = 0;
      for (const bucket of [state.models, state.tools]) {
        for (const usage of Object.values(bucket)) {
          input += Number((usage as { input?: number }).input ?? 0);
          output += Number((usage as { output?: number }).output ?? 0);
          cost += Number((usage as { cost?: { total?: number } }).cost?.total ?? 0);
        }
      }
      return { inputTokens: input, outputTokens: output, costUsd: cost };
    } catch {
      return { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    }
  }

  /**
   * 运行中引导：把用户的新消息作为 steer 注入正在跑的 run（下一个模型边界生效），
   * 不新开 run、不动配置与 watch；原 run 结束时前端收到 run.end 后恢复可发状态。
   * 没有活跃 run 时回落为普通 submit（前端乐观气泡与普通消息一致）。
   */
  private async steer(event: SteerEvent): Promise<void> {
    const activeTracker = [...this.trackers.values()].find(
      (tracker) => tracker.sessionId === event.sessionId,
    );
    const fallbackSubmit = () =>
      this.submit({
        type: "submit",
        requestId: event.requestId,
        sessionId: event.sessionId,
        text: event.text,
        attachments: event.attachments,
        mode: event.mode,
      });
    if (!activeTracker) {
      await fallbackSubmit();
      return;
    }

    const attachments: TranscriptAttachment[] | undefined = event.attachments?.length
      ? event.attachments.map((attachment) => ({
          fileId: attachment.fileId,
          kind: attachment.kind,
          ...(attachment.name ? { name: attachment.name } : {}),
        }))
      : undefined;

    try {
      const conversation = await this.getOrCreateConversation(event.sessionId);
      const submission = await conversation.submit(
        {
          type: "input",
          content: event.text,
          requestId: event.requestId,
          whenBusy: "steer",
          ...(attachments
            ? { entry: { kind: "zagent.user", data: { attachments } as never } }
            : {}),
        },
        BACKGROUND_CONTEXT,
      );
      this.emit("steer.accepted", { sessionId: event.sessionId }, activeTracker.runId);
      // steer 的结算归原 run 收尾处理，这里只接住错误避免未处理拒绝；被拒则在 catch 回落新提交。
      void submission.wait(BACKGROUND_CONTEXT).catch(() => undefined);
    } catch (error) {
      const stillActive = [...this.trackers.values()].some(
        (tracker) => tracker.sessionId === event.sessionId,
      );
      if (!stillActive) {
        // 原 run 刚结束、steer 被拒：作为新一轮普通提交，不丢用户消息。
        await fallbackSubmit();
      } else {
        const detail = error instanceof Error ? error.message : "unknown";
        this.emit(
          "error",
          { code: "steer_refused", message: `引导未被接收：${detail}` },
          activeTracker.runId,
        );
      }
    }
  }

  private async abort(sessionId: string): Promise<void> {
    const harness = this.requireHarness();
    const conversationId = await this.state.storage.get<ConversationId>(SESSION_KEY(sessionId));
    if (!conversationId) return;
    const conversation = await harness.conversation(conversationId, BACKGROUND_CONTEXT);
    if (conversation) await conversation.abort(BACKGROUND_CONTEXT);
  }

  private async getOrCreateConversation(sessionId: string) {
    const harness = this.requireHarness();
    const key = SESSION_KEY(sessionId);
    const existingId = await this.state.storage.get<ConversationId>(key);

    if (existingId) {
      const existing = await harness.conversation(existingId, BACKGROUND_CONTEXT);
      if (existing) return existing;
    }

    const created = await harness.createConversation(
      { ownership: { kind: "ownerless" } },
      BACKGROUND_CONTEXT,
    );
    await this.state.storage.put(key, created.id);
    return created;
  }

  // ---------------- HTTP ----------------

  private async handleSubmit(req: Request): Promise<Response> {
    const parsed = clientEventSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success || parsed.data.type !== "submit") {
      return json({ error: { code: "invalid_input", message: "invalid submit body" } }, 400);
    }
    void this.submit(parsed.data);
    return json({ ok: true });
  }

  private async handleAbort(req: Request): Promise<Response> {
    const body = (await req.json().catch(() => null)) as { sessionId?: string } | null;
    if (!body?.sessionId) {
      return json({ error: { code: "invalid_input", message: "sessionId required" } }, 400);
    }
    await this.abort(body.sessionId);
    return json({ ok: true });
  }

  private async handleUsage(): Promise<Response> {
    const harness = this.requireHarness();
    const usage = await harness.usage(BACKGROUND_CONTEXT);
    return json(usage);
  }

  private async handleTranscript(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const sessionId = url.searchParams.get("sessionId");
    if (!sessionId) {
      return json({ error: { code: "invalid_input", message: "sessionId required" } }, 400);
    }

    const harness = this.requireHarness();
    const conversationId = await this.state.storage.get<ConversationId>(SESSION_KEY(sessionId));
    if (!conversationId) return json({ items: [] });

    const conversation = await harness.conversation(conversationId, BACKGROUND_CONTEXT);
    if (!conversation) return json({ items: [] });

    const items: TranscriptItem[] = [];
    let cursor: Cursor | undefined;
    const pageLimit = 200;

    for (let page = 0; page < 10; page += 1) {
      const result = await conversation.entries(
        { order: "ascending" },
        pageLimit,
        cursor,
        BACKGROUND_CONTEXT,
      );
      for (const entry of result.items) items.push(...mapEntry(entry));
      if (!result.next || items.length >= 1000) break;
      cursor = result.next;
    }

    return json({ items });
  }

  private async handleDev(parts: string[]): Promise<Response> {
    const index = parts.lastIndexOf("dev");
    if (index === -1) return json({ error: { code: "not_found", message: "not found" } }, 404);

    const rest = parts.slice(index + 1);
    if (rest.length === 0 || rest[0] === "runs") {
      const runId = rest[1];
      if (!runId) {
        const list =
          (await this.state.storage.get<Array<Omit<TraceRecord, "events">>>(TRACE_INDEX_KEY)) ?? [];
        return json({ items: list });
      }
      const trace = await this.state.storage.get<TraceRecord>(TRACE_RUN_KEY(runId));
      if (!trace) return json({ error: { code: "not_found", message: "run not found" } }, 404);
      return json(trace);
    }

    return json({ error: { code: "not_found", message: "not found" } }, 404);
  }

  // ---------------- 内部 ----------------

  private requireHarness(): Harness {
    if (!this.harness) throw new Error("harness not initialized");
    return this.harness;
  }

  private emit(type: string, data: unknown, runId?: string): void {
    const event = {
      type,
      seq: ++this.seq,
      ts: new Date().toISOString(),
      ...(runId ? { runId } : {}),
      data,
    };

    if (runId) {
      const trace = this.traces.get(runId);
      if (trace && trace.events.length < MAX_TRACE_EVENTS) {
        trace.events.push({ type, seq: event.seq, ts: event.ts, data });
      }
    }

    const text = JSON.stringify(event);
    for (const socket of this.sockets) {
      try {
        socket.send(text);
      } catch {
        this.sockets.delete(socket);
      }
    }
  }

  private async flushTrace(
    tracker: RunTracker,
    status: string,
    usage?: { inputTokens: number; outputTokens: number; costUsd: number },
  ): Promise<void> {
    const record: TraceRecord = {
      runId: tracker.runId,
      sessionId: tracker.sessionId,
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      status,
      usage,
      events: [],
    };

    // events 已由 emit 写入 traces；若不存在则建一条空记录
    const existing = this.traces.get(tracker.runId);
    if (existing) {
      record.startedAt = existing.startedAt;
      record.events = existing.events;
      this.traces.delete(tracker.runId);
    }

    try {
      await this.state.storage.put(TRACE_RUN_KEY(tracker.runId), record);
      const list =
        (await this.state.storage.get<Array<Omit<TraceRecord, "events">>>(TRACE_INDEX_KEY)) ?? [];
      const summary: Omit<TraceRecord, "events"> = {
        runId: record.runId,
        sessionId: record.sessionId,
        startedAt: record.startedAt,
        endedAt: record.endedAt,
        status: record.status,
        usage: record.usage,
      };
      const next = [summary, ...list.filter((item) => item.runId !== record.runId)].slice(
        0,
        MAX_TRACE_RUNS,
      );
      await this.state.storage.put(TRACE_INDEX_KEY, next);
    } catch {
      // 开发面板数据非关键路径
    }
  }

  private async arm(wake: Wake): Promise<void> {
    const heartbeat = wake.active ? Date.now() + 60_000 : undefined;
    const at =
      heartbeat === undefined || wake.at === undefined
        ? (heartbeat ?? wake.at)
        : Math.min(heartbeat, wake.at);

    if (at === undefined) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(at);
  }
}

interface MessagePart {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
  mimeType?: string;
}

interface ModelMessage {
  role?: string;
  content?: string | MessagePart[];
  toolCallId?: string;
  toolName?: string;
  details?: unknown;
  isError?: boolean;
}

/** 把 pi-durable 的 transcript entry 映射成前端可回放的条目。 */
function mapEntry(entry: EntryRecord): TranscriptItem[] {
  const id = `e${entry.id}`;
  const first = (entry.model?.[0] ?? undefined) as ModelMessage | undefined;
  const data = (entry.data ?? undefined) as
    | { attachments?: TranscriptAttachment[] }
    | undefined;

  switch (entry.kind) {
    case "pi.user":
    case "zagent.user": {
      if (!first) return [];
      return [
        {
          id,
          kind: "user",
          text: extractMessageText(first.content),
          ...(data?.attachments ? { attachments: data.attachments } : {}),
        },
      ];
    }
    case "pi.assistant": {
      if (!first || !Array.isArray(first.content)) return [];
      const text = extractMessageText(first.content);
      const toolCalls = first.content
        .filter((part) => part.type === "toolCall" && typeof part.id === "string")
        .map((part) => ({
          id: part.id as string,
          name: part.name ?? "tool",
          input: part.arguments ?? null,
        }));
      if (!text && toolCalls.length === 0) return [];
      return [
        {
          id,
          kind: "assistant",
          text,
          ...(toolCalls.length ? { toolCalls } : {}),
        },
      ];
    }
    case "pi.tool-result": {
      if (!first) return [];
      const items: TranscriptItem[] = [
        {
          id,
          kind: "tool",
          callId: first.toolCallId ?? id,
          name: first.toolName ?? "tool",
          output: extractMessageText(first.content) || first.details || "",
          ok: !first.isError,
        },
      ];

      const details = first.details as { a2ui?: unknown } | undefined;
      if (Array.isArray(details?.a2ui) && details.a2ui.length > 0) {
        items.push({
          id: `${id}:a2ui`,
          kind: "a2ui",
          messages: details.a2ui as A2UIWireMessage[],
        });
      }
      return items;
    }
    case "pi.reset":
      return [{ id, kind: "note", text: "上下文已重置" }];
    case "pi.compaction":
      return [{ id, kind: "note", text: "上下文已压缩" }];
    default:
      return [];
  }
}

function extractMessageText(content: string | MessagePart[] | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content
    .map((part) => {
      if (part.type === "text") return part.text ?? "";
      if (part.type === "image") return "[图片]";
      return "";
    })
    .join("");
}

function extractText(content: ContentPart[] | undefined): string {
  if (!content) return "";
  return content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
