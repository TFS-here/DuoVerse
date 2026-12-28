import { Controller, Get, HttpStatus, Inject, Res } from "@nestjs/common";
import type { Response } from "express";
import { API_CONTRACT_VERSION, CONTRACT_VERSION } from "@duoverse/contracts";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import { RedisService } from "../cache/redis.service";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { PrismaService } from "../database/prisma.service";

/**
 * Infrastructure health & readiness endpoints (no auth required).
 * - GET /api/v1/health       -> liveness probe (process up + shared contract version)
 * - GET /api/v1/health/ready -> readiness probe (PostgreSQL + Redis + in prod: Socket.IO adapter & control channel)
 */
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly infraStatus: RealtimeInfraStatusService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Get()
  getLiveness() {
    return {
      status: "ok",
      service: "duoverse-api",
      contractVersion: CONTRACT_VERSION,
      contractSemver: API_CONTRACT_VERSION,
      uptimeSeconds: Math.floor(process.uptime()),
      timestampIso: new Date().toISOString(),
    };
  }

  @Get("ready")
  async getReadiness(@Res({ passthrough: true }) res: Response) {
    const [database, redis] = await Promise.all([this.prisma.ping(), this.redis.ping()]);
    const socketioAdapter = {
      ok: this.infraStatus.isAdapterReady(),
      ...(this.infraStatus.isAdapterReady() ? {} : { error: "unavailable" }),
    };
    const controlChannel = {
      ok: this.infraStatus.isControlSubscribed(),
      ...(this.infraStatus.isControlSubscribed() ? {} : { error: "unavailable" }),
    };
    const requireRealtime = this.env.NODE_ENV === "production";
    const allReady =
      database.ok &&
      redis.ok &&
      (!requireRealtime || (socketioAdapter.ok && controlChannel.ok));

    if (!allReady) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status: allReady ? "ready" : "degraded",
      checks: {
        database,
        redis,
        socketioAdapter,
        controlChannel,
      },
      timestampIso: new Date().toISOString(),
    };
  }
}
