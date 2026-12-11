import { describe, expect, it } from "vitest";
import { ERROR_CODES, ZAgentError, isZAgentError } from "./errors.js";

describe("ZAgentError", () => {
  it("defaults to status 400 and serializes to the API error envelope", () => {
    const err = new ZAgentError("not_found", "file not found");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ZAgentError");
    expect(err.status).toBe(400);
    expect(err.toJSON()).toEqual({
      error: { code: "not_found", message: "file not found", details: undefined },
    });
  });

  it("carries explicit status and details", () => {
    const err = new ZAgentError("quota_exceeded", "full", 413, { used: 10 });
    expect(err.status).toBe(413);
    expect(err.toJSON().error.details).toEqual({ used: 10 });
  });

  it("isZAgentError narrows correctly", () => {
    expect(isZAgentError(new ZAgentError("invalid_input", "x"))).toBe(true);
    expect(isZAgentError(new Error("x"))).toBe(false);
    expect(isZAgentError("nope")).toBe(false);
  });

  it("ERROR_CODES includes the codes used across BFF and Worker", () => {
    for (const code of ["unauthorized", "quota_exceeded", "agent_error", "invalid_input"]) {
      expect(ERROR_CODES).toContain(code);
    }
  });
});
