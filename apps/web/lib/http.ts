import { NextResponse } from "next/server";
import { ERROR_CODES, ZAgentError, type ErrorCode } from "@zagent/shared/errors";

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function jsonError(code: ErrorCode, message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: { code, message, details } }, { status });
}

export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZAgentError) {
    return NextResponse.json(error.toJSON(), { status: error.status });
  }
  const message = error instanceof Error ? error.message : "internal error";
  return jsonError("internal_error", message, 500);
}

/** 统一包装 route handler 的异常。 */
export function withErrorHandling<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (
        error instanceof Error &&
        !(error instanceof ZAgentError) &&
        /^missing env: /.test(error.message)
      ) {
        return jsonError("internal_error", error.message, 500);
      }
      return toErrorResponse(error);
    }
  };
}

export function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}
