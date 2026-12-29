import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { ApiErrorEnvelopeDTO } from "@duoverse/contracts";
import type { RequestWithId } from "./request-id.middleware";

/**
 * Bounded JSON HTTP body size enforced BEFORE JSON.parse() or Zod validation.
 * Accommodates worst-case JSON-escaped valid Decision 4 messages (2,000 BMP chars x 6 = 12 KiB)
 * plus envelopes while rejecting oversized bodies with HTTP 413.
 */
export const MAX_HTTP_JSON_BODY_BYTES = 32 * 1024; // 32 KiB
const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

interface MinimalRequest {
  headers: Record<string, string | string[] | undefined>;
  originalUrl?: string;
  url?: string;
  requestId?: string;
}

interface MinimalResponse {
  setHeader?(name: string, value: string): unknown;
  status(code: number): MinimalResponse;
  json(body: ApiErrorEnvelopeDTO): unknown;
}

interface BodyParserError {
  type?: string;
  status?: number;
  statusCode?: number;
}

function isMessagesEndpoint(req: MinimalRequest): boolean {
  const path = (req.originalUrl ?? req.url ?? "").split("?")[0] ?? "";
  return path.includes("/messages");
}

function resolveRequestId(req: MinimalRequest): string {
  if (req.requestId) return req.requestId;
  const raw = req.headers["x-request-id"];
  const incoming = Array.isArray(raw) ? raw[0] : raw;
  return incoming && SAFE_REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
}

function sendBodyError(
  req: MinimalRequest,
  res: MinimalResponse,
  status: 400 | 413,
  message: string,
): void {
  const requestId = resolveRequestId(req);
  res.setHeader?.("X-Request-Id", requestId);
  const body: ApiErrorEnvelopeDTO = {
    error: {
      code: status === 413 && isMessagesEndpoint(req) ? "MESSAGE_TOO_LONG" : "VALIDATION_ERROR",
      message,
      requestId,
    },
  };
  res.status(status).json(body);
}

/** Fast-path Content-Length rejection before streaming bytes into body-parser buffers. */
export function createContentLengthGuardMiddleware(limitBytes = MAX_HTTP_JSON_BODY_BYTES) {
  return (req: MinimalRequest, res: MinimalResponse, next: () => void): void => {
    const raw = req.headers["content-length"];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (header) {
      const length = Number(header);
      if (Number.isFinite(length) && length > limitBytes) {
        sendBodyError(req, res, 413, "Request body exceeds maximum allowed size.");
        return;
      }
    }
    next();
  };
}

/** Express error-handling middleware translating body-parser 413/400 errors to canonical JSON. */
export function bodyParserErrorMiddleware(
  err: BodyParserError | undefined,
  req: MinimalRequest,
  res: MinimalResponse,
  next: (e?: unknown) => void,
): void {
  if (!err) {
    next();
    return;
  }
  if (err.type === "entity.too.large" || err.status === 413 || err.statusCode === 413) {
    sendBodyError(req, res, 413, "Request body exceeds maximum allowed size.");
    return;
  }
  if (err.type === "entity.parse.failed" || err.status === 400 || err.statusCode === 400) {
    sendBodyError(req, res, 400, "Invalid JSON request body.");
    return;
  }
  next(err);
}

export function applyBoundedJsonBodyParser(
  app: NestExpressApplication,
  limitBytes = MAX_HTTP_JSON_BODY_BYTES,
): void {
  app.use(createContentLengthGuardMiddleware(limitBytes));
  app.useBodyParser("json", {
    limit: limitBytes,
    strict: true,
    type: ["application/json", "application/*+json"],
    verify: (req: { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
      req.rawBody = buf;
    },
  });
  app.use((err: BodyParserError, req: MinimalRequest, res: MinimalResponse, next: (e?: unknown) => void) => {
    bodyParserErrorMiddleware(err, req as RequestWithId, res, next);
  });
}
