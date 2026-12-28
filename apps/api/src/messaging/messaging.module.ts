import { Module } from "@nestjs/common";
import { RATE_LIMITER } from "../auth/auth.constants";
import { AuthModule } from "../auth/auth.module";
import { RedisRateLimiterService } from "../auth/redis-rate-limiter.service";
import { MESSAGING_REPOSITORY } from "./messaging.constants";
import { MessagingController } from "./messaging.controller";
import { MessagingService } from "./messaging.service";
import { PrismaMessagingRepository } from "./prisma-messaging.repository";

/**
 * M13.2 REST Messaging Module (`/api/v1/conversations`).
 * Real-time Socket.IO messaging relay arrives in M13.3 (not implemented here).
 */
@Module({
  imports: [AuthModule],
  controllers: [MessagingController],
  providers: [
    MessagingService,
    PrismaMessagingRepository,
    RedisRateLimiterService,
    { provide: MESSAGING_REPOSITORY, useExisting: PrismaMessagingRepository },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
  ],
  exports: [MessagingService, PrismaMessagingRepository, MESSAGING_REPOSITORY],
})
export class MessagingModule {}
