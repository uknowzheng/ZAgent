import { describe, expect, it } from "vitest";
import { parseSseBlock, rpcResult } from "./client.js";

describe("parseSseBlock", () => {
  it("parses a data-only block", () => {
    expect(parseSseBlock('data: {"jsonrpc":"2.0","id":1}')).toEqual({
      data: '{"jsonrpc":"2.0","id":1}',
    });
  });

  it("captures the event name and joins multi-line data", () => {
    expect(parseSseBlock("event: endpoint\ndata: https://example.com/msg\ndata: extra")).toEqual({
      event: "endpoint",
      data: "https://example.com/msg\nextra",
    });
  });

  it("ignores comments and blank lines, returns undefined without data", () => {
    expect(parseSseBlock(": heartbeat")).toBeUndefined();
    expect(parseSseBlock("")).toBeUndefined();
    expect(parseSseBlock("event: ping")).toBeUndefined();
  });

  it("tolerates CRLF and a missing space after the colon", () => {
    expect(parseSseBlock("data:one\r\ndata: two")).toEqual({ data: "one\ntwo" });
  });
});

describe("rpcResult", () => {
  it("returns the result payload", () => {
    expect(rpcResult({ jsonrpc: "2.0", id: 1, result: { ok: true } })).toEqual({ ok: true });
    expect(rpcResult({ jsonrpc: "2.0", id: 2, result: null })).toBeNull();
  });

  it("throws with the server message on JSON-RPC errors", () => {
    expect(() =>
      rpcResult({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "method not found" } }),
    ).toThrow(/method not found/);
  });
});
