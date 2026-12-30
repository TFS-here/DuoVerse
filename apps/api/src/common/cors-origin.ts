import { HttpStatus } from "@nestjs/common";
import { ApiException } from "./api-exception";

export type CorsOriginCallback = (err: Error | null, allow?: boolean) => void;

/**
 * Strict CORS Origin callback for Express/NestJS.
 * Rejects disallowed browser Origins with a structured 403 ORIGIN_DENIED ApiException
 * instead of a plain Error (which would otherwise surface as HTTP 500 INTERNAL_ERROR).
 */
export function createCorsOriginCallback(allowedOrigins: ReadonlySet<string>) {
  return (origin: string | undefined, callback: CorsOriginCallback): void => {
    // Allow same-origin requests and server-to-server health probes with no Origin header.
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(
      new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "ORIGIN_DENIED",
        message: "Request origin is not allowed.",
      }),
      false,
    );
  };
}
