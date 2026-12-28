import { randomUUID } from "node:crypto";
import { Injectable, type NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { StructuredLoggerService } from "../observability/structured-logger.service";

export interface RequestWithId extends Request {
  requestId?: string;
}

const REQUEST_ID_HEADER = "x-request-id";
const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Propagates or generates a safe X-Request-Id correlation header on every HTTP request
 * and emits one structured access log line on completion.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  constructor(private readonly logger: StructuredLoggerService) {}

  use(req: RequestWithId, res: Response, next: NextFunction): void {
    const incoming = req.header(REQUEST_ID_HEADER);
    const requestId = incoming && SAFE_REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();

    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

    const startMs = Date.now();
    res.on("finish", () => {
      this.logger.info("http_request", {
        requestId,
        method: req.method,
        path: req.originalUrl.split("?")[0],
        statusCode: res.statusCode,
        durationMs: Date.now() - startMs,
      });
    });

    next();
  }
}
