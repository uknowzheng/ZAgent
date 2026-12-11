import { describe, expect, it } from "vitest";
import {
  MAX_DEPTH,
  assertSafeName,
  buildR2Key,
  formatPath,
  isTextMime,
  segments,
} from "./paths.js";

describe("segments", () => {
  it("splits on / and \\, drops empties and dots", () => {
    expect(segments("/a/b/c")).toEqual(["a", "b", "c"]);
    expect(segments("a//b/./c\\d")).toEqual(["a", "b", "c", "d"]);
    expect(segments("  a  / b ")).toEqual(["a", "b"]);
  });

  it("returns [] for root and empty paths", () => {
    expect(segments("/")).toEqual([]);
    expect(segments("")).toEqual([]);
    expect(segments("/./")).toEqual([]);
  });

  it("keeps .. as a segment (resolution by lookup will miss)", () => {
    expect(segments("/a/../b")).toEqual(["a", "..", "b"]);
  });
});

describe("assertSafeName", () => {
  it("trims and accepts normal names", () => {
    expect(assertSafeName("  report.md ")).toBe("report.md");
    expect(assertSafeName("笔记.md")).toBe("笔记.md");
  });

  it("rejects empty, dot segments, separators and long names", () => {
    expect(() => assertSafeName("")).toThrow(/empty/);
    expect(() => assertSafeName("..")).toThrow(/invalid/);
    expect(() => assertSafeName(".")).toThrow(/invalid/);
    expect(() => assertSafeName("a/b")).toThrow(/invalid/);
    expect(() => assertSafeName("a\\b")).toThrow(/invalid/);
    expect(() => assertSafeName("x".repeat(201))).toThrow(/too long/);
  });
});

describe("buildR2Key", () => {
  it("builds the canonical workspace key", () => {
    expect(buildR2Key("ws1", "f1", "report.pdf")).toBe("ws/ws1/uploads/f1-report.pdf");
  });

  it("sanitizes unsafe characters but keeps CJK", () => {
    expect(buildR2Key("ws1", "f1", "my file (final).png")).toBe(
      "ws/ws1/uploads/f1-my_file_final_.png",
    );
    expect(buildR2Key("ws1", "f1", "数据 报表.xlsx")).toBe(
      "ws/ws1/uploads/f1-数据_报表.xlsx",
    );
  });

  it("falls back to 'file' when the name sanitizes to empty", () => {
    expect(buildR2Key("ws1", "f1", "***")).toBe("ws/ws1/uploads/f1-file");
  });
});

describe("formatPath", () => {
  it("joins from root and nested parents", () => {
    expect(formatPath({ name: "a.txt" }, "/")).toBe("/a.txt");
    expect(formatPath({ name: "b.txt" }, "/docs")).toBe("/docs/b.txt");
  });
});

describe("isTextMime", () => {
  it("accepts known text types and text/*", () => {
    expect(isTextMime("text/plain")).toBe(true);
    expect(isTextMime("application/json")).toBe(true);
    expect(isTextMime("text/x-custom")).toBe(true);
  });

  it("rejects binary types and missing values", () => {
    expect(isTextMime("image/png")).toBe(false);
    expect(isTextMime("application/pdf")).toBe(false);
    expect(isTextMime(null)).toBe(false);
    expect(isTextMime(undefined)).toBe(false);
  });
});

describe("constants", () => {
  it("caps depth at 5", () => {
    expect(MAX_DEPTH).toBe(5);
  });
});
