import { Injectable } from "@nestjs/common";
import { RedisService } from "../cache/redis.service";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import { CONTROL_DISCONNECT_CHANNEL } from "./auth.constants";
import type { SessionRevocationEvent, SessionRevocationPublisher } from "./auth.types";

/**
 * Publishes session-revocation events onto `dv:control:disconnect` so other NestJS pods
 * immediately disconnect affected Socket.IO clients.
 *
 * NOTE: Pub/Sub is a fast-path optimization ONLY. Active Socket.IO commands independently
 * validate session + suspension state against PostgreSQL (fail-closed) on every command.
 */
@Injectable()
export class RedisSessionRevocationPublisher implements SessionRevocationPublisher {
  constructor(
    private readonly redis: RedisService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async publish(event: SessionRevocationEvent): Promise<void> {
    try {
      const client = this.redis.getClient();
      if (client.status === "wait") {
        await client.connect();
      }
      await client.publish(CONTROL_DISCONNECT_CHANNEL, JSON.stringify(event));
    } catch (error) {
      // Do not roll back an already-committed DB session revocation if Pub/Sub is degraded;
      // fail-closed active command validation still blocks revoked sockets immediately.
      this.logger.warn("session_revocation_publish_failed", {
        reason: event.reason,
        errorName: error instanceof Error ? error.name : "RedisError",
      });
    }
  }
}
