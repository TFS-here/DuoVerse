import { Module } from "@nestjs/common";
import { RATE_LIMITER } from "../auth/auth.constants";
import { AuthModule } from "../auth/auth.module";
import { RedisRateLimiterService } from "../auth/redis-rate-limiter.service";
import { GamesModule } from "../games/games.module";
import { MessagingModule } from "../messaging/messaging.module";
import { SocialModule } from "../social/social.module";
import { DistributedTimerService } from "./distributed-timer.service";
import { MatchEngineService } from "./match-engine.service";
import { MatchmakingService } from "./matchmaking.service";
import { OutboxRelayService } from "./outbox-relay.service";
import { PresenceService } from "./presence.service";
import { REALTIME_KV_STORE, ROOM_INVITE_REPOSITORY } from "./realtime.constants";
import { RealtimeGateway } from "./realtime.gateway";
import { PrismaRoomInviteRepository, RedisRealtimeKvStore } from "./redis-realtime.store";
import { MatchmakingController, RoomsController } from "./rooms.controller";
import { RoomsService } from "./rooms.service";

@Module({
  imports: [AuthModule, SocialModule, MessagingModule, GamesModule],
  controllers: [RoomsController, MatchmakingController],
  providers: [
    PresenceService,
    MatchEngineService,
    RoomsService,
    MatchmakingService,
    DistributedTimerService,
    OutboxRelayService,
    RealtimeGateway,
    RedisRealtimeKvStore,
    PrismaRoomInviteRepository,
    RedisRateLimiterService,
    { provide: REALTIME_KV_STORE, useExisting: RedisRealtimeKvStore },
    { provide: ROOM_INVITE_REPOSITORY, useExisting: PrismaRoomInviteRepository },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
  ],
  exports: [
    PresenceService,
    MatchEngineService,
    RoomsService,
    MatchmakingService,
    DistributedTimerService,
    OutboxRelayService,
    RealtimeGateway,
  ],
})
export class RealtimeModule {}
