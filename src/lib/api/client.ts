import type { z } from "zod";
import { ApiErrorEnvelopeSchema } from "@duoverse/contracts";
import { env, isMockMode } from "@/lib/env";

export interface ApiClientErrorDetails {
  code: string;
  message: string;
  status?: number;
  requestId?: string;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
}

export interface ApiRequestOptions<T = unknown> extends Omit<RequestInit, "body" | "signal"> {
  body?: unknown;
  /** Optional idempotency key for mutating create/send/grant actions. */
  requestId?: string;
  /** Runtime Zod schema validating server response JSON before returning to UI. */
  responseSchema?: z.ZodType<T>;
  /** Optional caller AbortSignal merged with internal hard timeout. */
  signal?: AbortSignal;
  /** Hard timeout in ms (default 20_000). */
  timeoutMs?: number;
  /** Fires after 8s so the UI can show "This is taking longer than usual". */
  onSlowRequest?: () => void;
  /** Skip CSRF header attachment (e.g. GET /auth/csrf). */
  skipCsrf?: boolean;
}

const SLOW_REQUEST_THRESHOLD_MS = 8_000;
const DEFAULT_TIMEOUT_MS = 20_000;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_COOKIE_NAME = "dv_csrf";

type SessionExpiredHandler = () => void;
let sessionExpiredHandler: SessionExpiredHandler | null = null;
/** In-memory CSRF token cache (supports same-site app.* <-> api.* without touching localStorage). */
let cachedCsrfToken: string | null = null;

export function setCachedCsrfToken(token: string | null): void {
  cachedCsrfToken = token;
}

export function registerSessionExpiredHandler(handler: SessionExpiredHandler | null): void {
  sessionExpiredHandler = handler;
}

export class DuoVerseApiError extends Error {
  readonly details: ApiClientErrorDetails;

  constructor(details: ApiClientErrorDetails) {
    super(details.message);
    this.name = "DuoVerseApiError";
    this.details = details;
  }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return match ? decodeURIComponent(match.slice(prefix.length)) : null;
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const asSeconds = Number(headerValue);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.ceil(asSeconds);
  }
  const asDate = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) {
    return Math.max(0, Math.ceil((asDate - Date.now()) / 1_000));
  }
  return undefined;
}

async function ensureCsrfToken(): Promise<string | null> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const fromCookie = readCookie(CSRF_COOKIE_NAME);
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (!env.apiBaseUrl) return null;

  const res = await fetch(`${env.apiBaseUrl}/api/v1/auth/csrf`, {
    method: "GET",
    credentials: "include",
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as { csrfToken?: string } | null;
  const token = json?.csrfToken ?? readCookie(CSRF_COOKIE_NAME);
  cachedCsrfToken = token;
  return token;
}

/**
 * Hardened NestJS HTTP API client boundary (`NEXT_PUBLIC_API_MODE=http`).
 * Uses HttpOnly cookie sessions (`credentials: "include"`), X-CSRF-Token double-submit
 * on mutations, structured error parsing, 429 Retry-After, timeouts, and Zod validation.
 */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions<T> = {},
): Promise<T> {
  if (isMockMode) {
    throw new DuoVerseApiError({
      code: "MOCK_MODE_ACTIVE",
      message: `Live API request blocked for "${path}" because NEXT_PUBLIC_API_MODE is set to "mock".`,
    });
  }

  if (!env.apiBaseUrl) {
    throw new DuoVerseApiError({
      code: "API_BASE_URL_MISSING",
      message: "Backend API URL is not configured.",
    });
  }

  const method = (options.method ?? "GET").toUpperCase();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(options.signal?.reason);

  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal.addEventListener("abort", abortFromCaller, { once: true });
    }
  }

  const timeoutTimer = setTimeout(() => controller.abort(new Error("Request timeout")), timeoutMs);
  const slowTimer = options.onSlowRequest
    ? setTimeout(options.onSlowRequest, SLOW_REQUEST_THRESHOLD_MS)
    : undefined;

  try {
    const headers = new Headers(options.headers);
    if (options.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (options.requestId) {
      headers.set("X-Request-Id", options.requestId);
    }
    if (!options.skipCsrf && MUTATING_METHODS.has(method)) {
      const csrfToken = await ensureCsrfToken();
      if (csrfToken) {
        headers.set("X-CSRF-Token", csrfToken);
      }
    }

    const res = await fetch(`${env.apiBaseUrl}${path}`, {
      ...options,
      method,
      credentials: "include",
      headers,
      signal: controller.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    if (!res.ok) {
      const rawError = await res.json().catch(() => null);
      const parsedError = ApiErrorEnvelopeSchema.safeParse(rawError);
      const retryAfter =
        parseRetryAfter(res.headers.get("Retry-After")) ??
        parsedError.data?.error.retryAfterSeconds;

      if (res.status === 401 && path !== "/api/v1/auth/login") {
        cachedCsrfToken = null;
        if (sessionExpiredHandler) sessionExpiredHandler();
      }

      if (parsedError.success) {
        throw new DuoVerseApiError({
          code: parsedError.data.error.code,
          message: parsedError.data.error.message,
          status: res.status,
          requestId: parsedError.data.error.requestId,
          retryAfterSeconds: retryAfter,
          fieldErrors: parsedError.data.error.fieldErrors,
        });
      }

      throw new DuoVerseApiError({
        code: `HTTP_${res.status}`,
        message: "We couldn’t complete that request. Please try again.",
        status: res.status,
        requestId: res.headers.get("X-Request-Id") ?? undefined,
        retryAfterSeconds: retryAfter,
      });
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const rawJson: unknown = await res.json();
    if (options.responseSchema) {
      const validated = options.responseSchema.safeParse(rawJson);
      if (!validated.success) {
        throw new DuoVerseApiError({
          code: "INVALID_RESPONSE_SCHEMA",
          message: "Received an unexpected response from the server.",
          status: res.status,
          requestId: res.headers.get("X-Request-Id") ?? undefined,
        });
      }
      return validated.data;
    }

    return rawJson as T;
  } finally {
    clearTimeout(timeoutTimer);
    if (slowTimer !== undefined) clearTimeout(slowTimer);
    if (options.signal) options.signal.removeEventListener("abort", abortFromCaller);
  }
}
