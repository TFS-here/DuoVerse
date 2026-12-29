import { Module } from "@nestjs/common";
import { RATE_LIMITER } from "../auth/auth.constants";
import { AuthModule } from "../auth/auth.module";
import { RedisRateLimiterService } from "../auth/redis-rate-limiter.service";
import { REALTIME_KV_STORE } from "../realtime/realtime.constants";
import { RedisRealtimeKvStore } from "../realtime/redis-realtime.store";
import { LiveKitSdkAdapter } from "./livekit-sdk.adapter";
import { PrismaVoiceRepository } from "./prisma-voice.repository";
import { VoiceRevocationWorker } from "./voice-revocation.worker";
import { LIVEKIT_CLIENT_PORT } from "./voice.constants";
import { VoiceController } from "./voice.controller";
import { VoiceService } from "./voice.service";

@Module({
  imports: [AuthModule],
  controllers: [VoiceController],
  providers: [
    PrismaVoiceRepository,
    LiveKitSdkAdapter,
    VoiceRevocationWorker,
    VoiceService,
    RedisRealtimeKvStore,
    RedisRateLimiterService,
    { provide: REALTIME_KV_STORE, useExisting: RedisRealtimeKvStore },
    { provide: LIVEKIT_CLIENT_PORT, useExisting: LiveKitSdkAdapter },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
  ],
  exports: [PrismaVoiceRepository, VoiceRevocationWorker, VoiceService, LIVEKIT_CLIENT_PORT],
})
export class VoiceModule {}
