import { Injectable } from "@nestjs/common";

export type LogLevel = "debug" | "info" | "warn" | "error";

const REDACTED_KEYS = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "token",
  "cookie",
  "authorization",
  "set-cookie",
  "secret",
  "session_secret",
  "database_url",
  "redis_url",
  "livekit_api_secret",
  "email_api_key",
  "storage_secret_key",
]);

function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactObject(entry, depth + 1);
    }
  }
  return out;
}

/**
 * Structured JSON logger emitting single-line logs safe for container log collectors.
 * Redacts sensitive fields (passwords, tokens, cookies, API secrets).
 */
@Injectable()
export class StructuredLoggerService {
  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      service: "duoverse-api",
      message,
    };
    if (meta) {
      record.meta = redactObject(meta);
    }
    const line = JSON.stringify(record);
    if (level === "error") {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log("info", message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log("warn", message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.log("error", message, meta);
  }
}
