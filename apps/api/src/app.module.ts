import { type MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { CacheModule } from "./cache/cache.module";
import { CommonModule } from "./common/common.module";
import { RequestIdMiddleware } from "./common/request-id.middleware";
import { ConfigModule } from "./config/config.module";
import { DatabaseModule } from "./database/database.module";
import { GamesModule } from "./games/games.module";
import { HealthModule } from "./health/health.module";
import { MessagingModule } from "./messaging/messaging.module";
import { ObservabilityModule } from "./observability/observability.module";
import { RealtimeModule } from "./realtime/realtime.module";
import { SocialModule } from "./social/social.module";
import { VoiceModule } from "./voice/voice.module";

/**
 * Root NestJS application module (Milestone 13.5: Auth, Social, Messaging, Authoritative Games,
 * Socket.IO Realtime & LiveKit Voice Backend).
 * Voice client UI (M13.6), Coin economy, and admin dashboard arrive in subsequent milestones.
 */
@Module({
  imports: [
    ConfigModule,
    ObservabilityModule,
    CommonModule,
    DatabaseModule,
    CacheModule,
    AuthModule,
    AdminModule,
    SocialModule,
    MessagingModule,
    GamesModule,
    RealtimeModule,
    VoiceModule,
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes("{*path}");
  }
}
