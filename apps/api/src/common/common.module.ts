import { Global, Module } from "@nestjs/common";
import { MessagingRealtimeBridgeService } from "./messaging-realtime-bridge.service";
import { RequestIdMiddleware } from "./request-id.middleware";
import { VoiceRealtimeBridgeService } from "./voice-realtime-bridge.service";

@Global()
@Module({
  providers: [RequestIdMiddleware, MessagingRealtimeBridgeService, VoiceRealtimeBridgeService],
  exports: [RequestIdMiddleware, MessagingRealtimeBridgeService, VoiceRealtimeBridgeService],
})
export class CommonModule {}
