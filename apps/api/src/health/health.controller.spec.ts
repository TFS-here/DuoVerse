import assert from "node:assert/strict";
import test from "node:test";
import { HttpStatus } from "@nestjs/common";
import { CONTRACT_VERSION } from "@duoverse/contracts";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import type { RedisService } from "../cache/redis.service";
import type { AppEnv } from "../config/env.schema";
import type { PrismaService } from "../database/prisma.service";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import { RedisIoAdapter } from "../realtime/redis-io.adapter";
import { HealthController } from "./health.controller";

function createController(opts: {
  dbOk: boolean;
  redisOk: boolean;
  adapterReady?: boolean;
  controlSubscribed?: boolean;
  nodeEnv?: "development" | "test" | "production";
}): HealthController {
  const prisma = {
    ping: async () => ({ ok: opts.dbOk, latencyMs: 2 }),
  } as unknown as PrismaService;
  const redis = {
    ping: async () => ({ ok: opts.redisOk, latencyMs: 1 }),
  } as unknown as RedisService;
  const infra = new RealtimeInfraStatusService();
  infra.setAdapterReady(opts.adapterReady ?? true);
  infra.setControlSubscribed(opts.controlSubscribed ?? true);
  const env = { NODE_ENV: opts.nodeEnv ?? "test" } as AppEnv;
  return new HealthController(prisma, redis, infra, env);
}

test("getLiveness reports ok and shared @duoverse/contracts version", () => {
  const controller = createController({ dbOk: true, redisOk: true });
  const body = controller.getLiveness();
  assert.equal(body.status, "ok");
  assert.equal(body.contractVersion, CONTRACT_VERSION);
  assert.equal(body.service, "duoverse-api");
});

test("getReadiness returns ready when both PostgreSQL and Redis respond, and 503 when degraded", async () => {
  let statusCode = 200;
  const mockRes = {
    status: (code: number) => {
      statusCode = code;
      return mockRes;
    },
  } as unknown as import("express").Response;

  const healthy = await createController({ dbOk: true, redisOk: true }).getReadiness(mockRes);
  assert.equal(healthy.status, "ready");
  assert.equal(statusCode, 200);

  const degraded = await createController({ dbOk: true, redisOk: false }).getReadiness(mockRes);
  assert.equal(degraded.status, "degraded");
  assert.equal(statusCode, HttpStatus.SERVICE_UNAVAILABLE);
});

test("F-08: production readiness fails with 503 when Socket.IO Redis adapter or control channel is unavailable", async () => {
  const makeRes = () => {
    const state = { statusCode: 200 };
    const mockRes = {
      status: (code: number) => {
        state.statusCode = code;
        return mockRes;
      },
    } as unknown as import("express").Response;
    return { state, mockRes };
  };

  // Adapter down -> 503
  const r1 = makeRes();
  const body1 = await createController({
    dbOk: true,
    redisOk: true,
    adapterReady: false,
    controlSubscribed: true,
    nodeEnv: "production",
  }).getReadiness(r1.mockRes);
  assert.equal(body1.status, "degraded");
  assert.equal(body1.checks.socketioAdapter.ok, false);
  assert.equal(r1.state.statusCode, HttpStatus.SERVICE_UNAVAILABLE);

  // Control channel down -> 503
  const r2 = makeRes();
  const body2 = await createController({
    dbOk: true,
    redisOk: true,
    adapterReady: true,
    controlSubscribed: false,
    nodeEnv: "production",
  }).getReadiness(r2.mockRes);
  assert.equal(body2.status, "degraded");
  assert.equal(body2.checks.controlChannel.ok, false);
  assert.equal(r2.state.statusCode, HttpStatus.SERVICE_UNAVAILABLE);

  // All 4 healthy -> 200 ready
  const r3 = makeRes();
  const body3 = await createController({
    dbOk: true,
    redisOk: true,
    adapterReady: true,
    controlSubscribed: true,
    nodeEnv: "production",
  }).getReadiness(r3.mockRes);
  assert.equal(body3.status, "ready");
  assert.equal(r3.state.statusCode, 200);

  // RedisIoAdapter refuses to create Socket.IO server without Redis adapter in production
  const adapter = new RedisIoAdapter(
    undefined as never,
    { NODE_ENV: "production", ALLOWED_ORIGINS: ["https://app.example.test"] } as AppEnv,
    new StructuredLoggerService(),
    new RealtimeInfraStatusService(),
  );
  assert.throws(
    () => adapter.createIOServer(0),
    /Redis adapter is required in production/,
  );
});
