import { Injectable } from "@nestjs/common";

/**
 * Tracks live runtime readiness of Socket.IO Redis adapter & control-channel subscriber.
 * Lives in the `@Global()` CacheModule so `RedisIoAdapter`, `RealtimeGateway`, and
 * `HealthController` share state without circular module dependencies.
 */
@Injectable()
export class RealtimeInfraStatusService {
  private adapterReady = false;
  private controlSubscribed = false;

  setAdapterReady(ready: boolean): void {
    this.adapterReady = ready;
  }

  setControlSubscribed(subscribed: boolean): void {
    this.controlSubscribed = subscribed;
  }

  isAdapterReady(): boolean {
    return this.adapterReady;
  }

  isControlSubscribed(): boolean {
    return this.controlSubscribed;
  }
}
