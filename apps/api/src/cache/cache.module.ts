import { Global, Module } from "@nestjs/common";
import { RealtimeInfraStatusService } from "./realtime-infra-status.service";
import { RedisService } from "./redis.service";

@Global()
@Module({
  providers: [RedisService, RealtimeInfraStatusService],
  exports: [RedisService, RealtimeInfraStatusService],
})
export class CacheModule {}
