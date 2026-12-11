export const ERROR_CODES = [
  "unauthorized",
  "forbidden",
  "not_found",
  "quota_exceeded",
  "file_too_large",
  "max_depth",
  "duplicate_name",
  "invalid_mime",
  "run_busy",
  "agent_error",
  "storage_error",
  "rate_limited",
  "invalid_input",
  "internal_error",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class ZAgentError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly status: number;

  constructor(code: ErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "ZAgentError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        details: this.details,
      },
    };
  }
}

export function isZAgentError(err: unknown): err is ZAgentError {
  return err instanceof ZAgentError;
}
