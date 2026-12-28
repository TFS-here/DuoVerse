import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Response } from "express";
import type { ApiErrorCode, ApiErrorEnvelopeDTO } from "@duoverse/contracts";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import { ApiException } from "./api-exception";
import type { RequestWithId } from "./request-id.middleware";

function statusToDefaultCode(status: number): ApiErrorCode {
  if (status === HttpStatus.BAD_REQUEST) return "VALIDATION_ERROR";
  if (status === HttpStatus.UNAUTHORIZED) return "UNAUTHENTICATED";
  if (status === HttpStatus.NOT_FOUND) return "NOT_FOUND";
  if (status === HttpStatus.CONFLICT) return "INVALID_STATE_TRANSITION";
  if (status === HttpStatus.PAYLOAD_TOO_LARGE) return "MESSAGE_TOO_LONG";
  if (status === HttpStatus.TOO_MANY_REQUESTS) return "RATE_LIMITED";
  return "INTERNAL_ERROR";
}

function mapPrismaKnownError(
  exception: Prisma.PrismaClientKnownRequestError,
): { status: number; code: ApiErrorCode; message: string } | null {
  if (exception.code === "P2002") {
    return {
      status: HttpStatus.CONFLICT,
      code: "INVALID_STATE_TRANSITION",
      message: "This record conflicts with an existing state. Please refresh and try again.",
    };
  }
  if (exception.code === "P2023") {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: "VALIDATION_ERROR",
      message: "Invalid identifier format.",
    };
  }
  return null;
}

/**
 * Global exception filter returning the canonical @duoverse/contracts ApiErrorEnvelope.
 * Sets Retry-After on 429 responses, safely maps known Prisma P2002/P2023 errors,
 * and never leaks stack traces, SQL, or DB internals.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithId>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? "unknown";

    const prismaMapped =
      exception instanceof Prisma.PrismaClientKnownRequestError
        ? mapPrismaKnownError(exception)
        : null;

    const status = prismaMapped
      ? prismaMapped.status
      : exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const code: ApiErrorCode = prismaMapped
      ? prismaMapped.code
      : exception instanceof ApiException
        ? exception.code
        : statusToDefaultCode(status);

    const safeMessage = prismaMapped
      ? prismaMapped.message
      : status >= 500
        ? "An unexpected error occurred. Please try again."
        : exception instanceof HttpException
          ? exception.message
          : "Request could not be completed.";

    if (exception instanceof ApiException && exception.retryAfterSeconds !== undefined) {
      res.setHeader("Retry-After", String(exception.retryAfterSeconds));
    }

    if (status >= 500) {
      this.logger.error("unhandled_exception", {
        requestId,
        path: req.originalUrl.split("?")[0],
        statusCode: status,
        errorName: exception instanceof Error ? exception.name : "UnknownError",
        ...(exception instanceof Prisma.PrismaClientKnownRequestError
          ? { prismaCode: exception.code }
          : {}),
      });
    }

    const body: ApiErrorEnvelopeDTO = {
      error: {
        code,
        message: safeMessage,
        requestId,
        ...(exception instanceof ApiException && exception.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: exception.retryAfterSeconds }
          : {}),
        ...(exception instanceof ApiException && exception.fieldErrors
          ? { fieldErrors: exception.fieldErrors }
          : {}),
      },
    };

    res.status(status).json(body);
  }
}
