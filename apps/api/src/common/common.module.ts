import { Global, Module } from "@nestjs/common";
import { MessagingRealtimeBridgeService } from "./messaging-realtime-bridge.service";
import { RequestIdMiddleware } from "./request-id.middleware";

@Global()
@Module({
  providers: [RequestIdMiddleware, MessagingRealtimeBridgeService],
  exports: [RequestIdMiddleware, MessagingRealtimeBridgeService],
})
export class CommonModule {}
