import { describe, expect, it } from "vitest";
import { clientEventSchema, isPlanMode } from "./events.js";

describe("clientEventSchema", () => {
  it("parses submit with defaults", () => {
    const parsed = clientEventSchema.parse({
      type: "submit",
      requestId: "r1",
      sessionId: "s1",
    });
    expect(parsed.type).toBe("submit");
    if (parsed.type === "submit") {
      expect(parsed.text).toBe("");
      expect(parsed.mode).toBe("execute");
      expect(parsed.attachments).toBeUndefined();
    }
  });

  it("parses submit with attachments and plan mode", () => {
    const parsed = clientEventSchema.parse({
      type: "submit",
      requestId: "r2",
      sessionId: "s1",
      text: "look",
      mode: "plan",
      attachments: [{ fileId: "f1", kind: "image", name: "a.png", mime: "image/png" }],
    });
    expect(parsed.type).toBe("submit");
    if (parsed.type === "submit") {
      expect(parsed.mode).toBe("plan");
      expect(parsed.attachments?.[0]?.name).toBe("a.png");
    }
  });

  it("rejects attachment without fileId", () => {
    const result = clientEventSchema.safeParse({
      type: "submit",
      requestId: "r3",
      sessionId: "s1",
      attachments: [{ kind: "file" }],
    });
    expect(result.success).toBe(false);
  });

  it("parses hello with and without catalogs", () => {
    expect(clientEventSchema.parse({ type: "hello" }).type).toBe("hello");
    const withCatalogs = clientEventSchema.parse({
      type: "hello",
      supportedCatalogIds: ["https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"],
    });
    expect(withCatalogs.type).toBe("hello");
  });

  it("parses a2ui.action with arbitrary payload", () => {
    const parsed = clientEventSchema.parse({
      type: "a2ui.action",
      runId: "run-1",
      sessionId: "s1",
      surfaceId: "surf-1",
      action: { name: "confirm", payload: { ok: true, nested: { n: 1 } } },
    });
    expect(parsed.type).toBe("a2ui.action");
  });

  it("parses abort / resume / ping", () => {
    expect(clientEventSchema.parse({ type: "abort", sessionId: "s1" }).type).toBe("abort");
    expect(clientEventSchema.parse({ type: "resume", lastSeq: 42 }).type).toBe("resume");
    expect(clientEventSchema.parse({ type: "ping", t: 123 }).type).toBe("ping");
  });

  it("rejects unknown event types and missing fields", () => {
    expect(clientEventSchema.safeParse({ type: "unknown" }).success).toBe(false);
    expect(clientEventSchema.safeParse({ type: "ping" }).success).toBe(false);
    expect(
      clientEventSchema.safeParse({ type: "submit", requestId: "", sessionId: "s" }).success,
    ).toBe(false);
    expect(clientEventSchema.safeParse(null).success).toBe(false);
  });
});

describe("isPlanMode", () => {
  it("is true only for plan", () => {
    expect(isPlanMode("plan")).toBe(true);
    expect(isPlanMode("execute")).toBe(false);
  });
});
