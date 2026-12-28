import { HttpStatus, Injectable } from "@nestjs/common";
import { RedisService } from "../cache/redis.service";
import { ApiException } from "../common/api-exception";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import type { RateLimiter, RateLimitResult } from "./auth.types";

/**
 * Atomic Redis fixed-window rate limiter implemented as a single Lua script so INCR + EXPIRE
 * can never split across a crash/restart (also self-heals keys missing a TTL).
 *
 * Fail-closed design: if Redis is unreachable, auth endpoints reject with 503 instead of
 * silently bypassing brute-force protection.
 */
const ATOMIC_INCR_WITH_TTL_LUA = `
local current = redis.call("INCR", KEYS[1])
local window = tonumber(ARGV[1])
local ttl = redis.call("TTL", KEYS[1])
if current == 1 or ttl == -1 then
  redis.call("EXPIRE", KEYS[1], window)
  ttl = window
end
return { current, ttl }
`;

@Injectable()
export class RedisRateLimiterService implements RateLimiter {
  constructor(
    private readonly redis: RedisService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const client = this.redis.getClient();
    const fullKey = `rl:auth:${key}`;
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      const reply = (await client.eval(
        ATOMIC_INCR_WITH_TTL_LUA,
        1,
        fullKey,
        String(windowSeconds),
      )) as [number, number];

      const count = Number(reply[0]);
      const ttl = Number(reply[1]);
      if (count <= limit) {
        return { allowed: true, retryAfterSeconds: 0 };
      }
      return { allowed: false, retryAfterSeconds: Math.max(1, ttl > 0 ? ttl : windowSeconds) };
    } catch (error) {
      this.logger.error("rate_limiter_unavailable", {
        errorName: error instanceof Error ? error.name : "RedisError",
      });
      throw new ApiException({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: "INTERNAL_ERROR",
        message: "Security checks are temporarily unavailable. Please try again shortly.",
      });
    }
  }
}
