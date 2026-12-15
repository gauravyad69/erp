import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { DomainError } from "@erp/core";
import type { Response } from "express";

/**
 * One error shape (docs/specs/api-conventions.md):
 * { error: { code, message, details?, requestId }, statusCode, message }
 * The top-level statusCode/message mirror Nest's default shape for clients
 * built against it; `error` is the normative payload.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<{ id?: string }>();
    const requestId = req.id ?? "unknown";

    let status = 500;
    let code = "INTERNAL_ERROR";
    let message = "Internal server error";
    let details: unknown;

    if (exception instanceof DomainError) {
      message = exception.message;
      switch (exception.code) {
        case "VALIDATION":
          status = 400; code = "VALIDATION_FAILED"; break;
        case "NOT_FOUND":
          status = 404; code = "NOT_FOUND"; break;
        case "CONFLICT":
          status = 409; code = "CONFLICT"; break;
        case "PERIOD_CLOSED":
          status = 422; code = "PERIOD_CLOSED"; break;
        case "UNBALANCED_JOURNAL":
          status = 422; code = "UNBALANCED_JOURNAL"; break;
        default:
          status = 422; code = exception.code; break;
      }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === "object" && body !== null && "message" in body) {
        const m = (body as { message: unknown }).message;
        message = Array.isArray(m) ? m.join("; ") : String(m);
        if (Array.isArray(m)) {
          details = m.map((issue) => ({ field: "body", issue: String(issue) }));
        }
      } else {
        message = exception.message;
      }
      code =
        status === 401 ? "UNAUTHORIZED" :
        status === 403 ? "FORBIDDEN" :
        status === 404 ? "NOT_FOUND" :
        status === 409 ? "CONFLICT" :
        status === 400 ? "VALIDATION_FAILED" :
        status === 422 ? "UNPROCESSABLE" :
        status === 429 ? "RATE_LIMITED" : "HTTP_ERROR";
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json({
      error: { code, message, ...(details ? { details } : {}), requestId },
      statusCode: status,
      message,
    });
  }
}
