import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import type { DependencyHealth } from "../database/prisma.service";
import { StructuredLoggerService } from "../observability/structured-logger.service";

/**
 * Infrastructure Redis service prepared for:
 * - Rate limiting (sliding window keys)
 * - Socket.IO Pub/Sub scaling adapter
 * - BullMQ background job queues (exports, scheduled deletion, notifications)
 * - Ephemeral authoritative room state & turn timers
 *
 * No matchmaking, rate limiting, or queue workflows are implemented in M9.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(
    @Inject(APP_ENV) env: AppEnv,
    private readonly logger: StructuredLoggerService,
  ) {
    this.client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
    });

    this.client.on("error", (err) => {
      this.logger.warn("redis_client_error", { errorName: err.name });
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async ping(): Promise<DependencyHealth> {
    const start = Date.now();
    try {
      if (this.client.status === "wait") {
        await this.client.connect();
      }
      const reply = await this.client.ping();
      return { ok: reply === "PONG", latencyMs: Date.now() - start };
    } catch (error) {
      this.logger.warn("redis_ping_failed", {
        errorName: error instanceof Error ? error.name : "RedisError",
      });
      return { ok: false, latencyMs: Date.now() - start, error: "unavailable" };
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === "end") return;
    if (this.client.status !== "ready") {
      this.client.disconnect();
      return;
    }
    try {
      await Promise.race([
        this.client.quit(),
        new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
      ]);
    } catch {
      // Fall through to force disconnect if graceful quit fails.
    } finally {
      this.client.disconnect();
    }
  }
}
