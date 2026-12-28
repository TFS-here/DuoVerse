import { Module } from "@nestjs/common";
import { RATE_LIMITER } from "../auth/auth.constants";
import { AuthModule } from "../auth/auth.module";
import { RedisRateLimiterService } from "../auth/redis-rate-limiter.service";
import { PrismaSocialRepository } from "./prisma-social.repository";
import { SOCIAL_REPOSITORY } from "./social.constants";
import {
  BlocksController,
  DuoController,
  FriendRequestsController,
  FriendsController,
  NotificationsController,
  PlayersController,
  ReportsController,
  SettingsController,
} from "./social.controllers";
import { SocialService } from "./social.service";

@Module({
  imports: [AuthModule],
  controllers: [
    PlayersController,
    FriendsController,
    FriendRequestsController,
    DuoController,
    BlocksController,
    ReportsController,
    NotificationsController,
    SettingsController,
  ],
  providers: [
    SocialService,
    PrismaSocialRepository,
    RedisRateLimiterService,
    { provide: SOCIAL_REPOSITORY, useExisting: PrismaSocialRepository },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
  ],
  exports: [SocialService, SOCIAL_REPOSITORY],
})
export class SocialModule {}
