import { z } from "zod";
import type { A2UIWireMessage, SessionMode, TokenUsage, Todo } from "./types.js";

export type { A2UIWireMessage } from "./types.js";

export const sessionModeSchema = z.enum(["plan", "execute"]);

const attachmentSchema = z.object({
  fileId: z.string(),
  kind: z.enum(["image", "file"]),
  name: z.string().optional(),
  mime: z.string().optional(),
});

/** 客户端 → 服务端 */
export const clientEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    supportedCatalogIds: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("submit"),
    requestId: z.string().min(1),
    sessionId: z.string().min(1),
    text: z.string().default(""),
    attachments: z.array(attachmentSchema).optional(),
    mode: sessionModeSchema.default("execute"),
  }),
  z.object({
    type: z.literal("a2ui.action"),
    runId: z.string(),
    sessionId: z.string(),
    surfaceId: z.string(),
    action: z.object({
      name: z.string(),
      payload: z.unknown(),
    }),
  }),
  z.object({
    type: z.literal("steer"),
    requestId: z.string().min(1),
    sessionId: z.string().min(1),
    text: z.string().default(""),
    attachments: z.array(attachmentSchema).optional(),
    mode: sessionModeSchema.default("execute"),
  }),
  z.object({ type: z.literal("abort"), sessionId: z.string() }),
  z.object({ type: z.literal("resume"), lastSeq: z.number().int().nonnegative() }),
  z.object({ type: z.literal("ping"), t: z.number() }),
]);

export type ClientEvent = z.infer<typeof clientEventSchema>;

/** 服务端 → 客户端 */
export type ServerEvent =
  | { type: "pong"; seq: number; ts: string; data: { t: number } }
  | {
      type: "ready";
      seq: number;
      ts: string;
      data: { catalogs: string[] };
    }
  | { type: "run.start"; seq: number; ts: string; runId: string; data: { sessionId: string } }
  | { type: "message.delta"; seq: number; ts: string; runId: string; data: { text: string } }
  | { type: "message.done"; seq: number; ts: string; runId: string; data: { messageId: string } }
  | {
      type: "tool.call";
      seq: number;
      ts: string;
      runId: string;
      data: { name: string; callId?: string; input: unknown };
    }
  | {
      type: "tool.result";
      seq: number;
      ts: string;
      runId: string;
      data: {
        name: string;
        callId?: string;
        ok: boolean;
        output: unknown;
        durationMs: number;
      };
    }
  | {
      type: "a2ui";
      seq: number;
      ts: string;
      runId: string;
      data: { messages: A2UIWireMessage[] };
    }
  | { type: "todo.update"; seq: number; ts: string; runId: string; data: { todos: Todo[] } }
  | { type: "usage.update"; seq: number; ts: string; runId: string; data: TokenUsage }
  | {
      type: "run.end";
      seq: number;
      ts: string;
      runId: string;
      data: { status: "done" | "error" | "aborted"; error?: string };
    }
  | {
      type: "steer.accepted";
      seq: number;
      ts: string;
      runId: string;
      data: { sessionId: string };
    }
  | { type: "error"; seq: number; ts: string; runId?: string; data: { code: string; message: string } };

export interface EventEnvelope<T = unknown> {
  type: string;
  seq: number;
  ts: string;
  runId?: string;
  data: T;
}

export function isPlanMode(mode: SessionMode): boolean {
  return mode === "plan";
}
