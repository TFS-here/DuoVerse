import { Module } from "@nestjs/common";
import { RATE_LIMITER } from "../auth/auth.constants";
import { AuthModule } from "../auth/auth.module";
import { RedisRateLimiterService } from "../auth/redis-rate-limiter.service";
import { MessageOutboxRelayService } from "./message-outbox-relay.service";
import { MESSAGING_REPOSITORY } from "./messaging.constants";
import { MessagingController } from "./messaging.controller";
import { MessagingService } from "./messaging.service";
import { PrismaMessagingRepository } from "./prisma-messaging.repository";

/**
 * M13.2 / M13.3 Messaging Module (`/api/v1/conversations` + durable outbox relay).
 */
@Module({
  imports: [AuthModule],
  controllers: [MessagingController],
  providers: [
    MessagingService,
    MessageOutboxRelayService,
    PrismaMessagingRepository,
    RedisRateLimiterService,
    { provide: MESSAGING_REPOSITORY, useExisting: PrismaMessagingRepository },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
  ],
  exports: [
    MessagingService,
    MessageOutboxRelayService,
    PrismaMessagingRepository,
    MESSAGING_REPOSITORY,
  ],
})
export class MessagingModule {}
