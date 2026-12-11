import { describe, expect, it, vi } from "vitest";

// files.ts 只在 DB 操作路径上使用 adminClient；纯校验函数测试不需要 Supabase。
vi.mock("./auth", () => ({
  adminClient: () => {
    throw new Error("adminClient is not available in unit tests");
  },
}));

import { assertFileName, assertMime } from "./files";
import { ZAgentError } from "@zagent/shared/errors";

describe("assertFileName", () => {
  it("trims and accepts normal names", () => {
    expect(assertFileName("  report.pdf ")).toBe("report.pdf");
    expect(assertFileName("季度汇报.docx")).toBe("季度汇报.docx");
  });

  it("rejects empty, dot segments, separators and long names", () => {
    expect(() => assertFileName("")).toThrow(ZAgentError);
    expect(() => assertFileName(".")).toThrow(/invalid file name/);
    expect(() => assertFileName("..")).toThrow(/invalid file name/);
    expect(() => assertFileName("a/b.txt")).toThrow(/invalid file name/);
    expect(() => assertFileName("a\\b.txt")).toThrow(/invalid file name/);
    expect(() => assertFileName("x".repeat(201))).toThrow(/too long/);
  });

  it("throws invalid_input errors with status 400", () => {
    try {
      assertFileName("");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ZAgentError);
      expect((error as ZAgentError).code).toBe("invalid_input");
      expect((error as ZAgentError).status).toBe(400);
    }
  });
});

describe("assertMime", () => {
  it("allows the supported attachment types", () => {
    for (const mime of ["image/png", "image/jpeg", "application/pdf", "text/markdown"]) {
      expect(() => assertMime(mime)).not.toThrow();
    }
  });

  it("rejects unsupported types with 415 invalid_mime", () => {
    try {
      assertMime("application/zip");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ZAgentError);
      expect((error as ZAgentError).code).toBe("invalid_mime");
      expect((error as ZAgentError).status).toBe(415);
    }
  });
});
