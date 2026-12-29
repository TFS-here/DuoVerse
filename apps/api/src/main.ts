import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { RealtimeInfraStatusService } from "./cache/realtime-infra-status.service";
import { applyBoundedJsonBodyParser } from "./common/body-limit.middleware";
import { GlobalExceptionFilter } from "./common/global-exception.filter";
import { APP_ENV } from "./config/config.module";
import type { AppEnv } from "./config/env.schema";
import { StructuredLoggerService } from "./observability/structured-logger.service";
import { RedisIoAdapter } from "./realtime/redis-io.adapter";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });

  const env = app.get<AppEnv>(APP_ENV);
  const logger = app.get(StructuredLoggerService);

  // Trust the single loopback reverse proxy hop (Caddy) so req.ip reflects the forwarded visitor IP.
  app.set("trust proxy", 1);

  applyBoundedJsonBodyParser(app);

  app.setGlobalPrefix("api/v1");
  app.use(cookieParser());
  app.use(
    helmet({
      contentSecurityPolicy: false, // API serves JSON only; CSP is enforced by the Next.js frontend.
      crossOriginResourcePolicy: { policy: "same-site" },
    }),
  );

  // Strict CORS Origin allowlist (credentials enabled for future HttpOnly cookie sessions in M10).
  const allowedOrigins = new Set(env.ALLOWED_ORIGINS);
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow same-origin / server-to-server health probes with no Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin not allowed by CORS policy."), false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Request-Id", "X-CSRF-Token"],
  });

  app.useGlobalFilters(new GlobalExceptionFilter(logger));
  app.enableShutdownHooks();

  const infraStatus = app.get(RealtimeInfraStatusService);
  const redisIoAdapter = new RedisIoAdapter(app, env, logger, infraStatus);
  try {
    await redisIoAdapter.connectToRedis();
  } catch (error) {
    infraStatus.setAdapterReady(false);
    if (env.NODE_ENV === "production") {
      logger.error("socketio_redis_adapter_fatal_in_production", {
        errorName: error instanceof Error ? error.name : "RedisError",
      });
      await redisIoAdapter.disconnect();
      await app.close();
      throw new Error("Socket.IO Redis adapter failed to connect in production.");
    }
    logger.warn("socketio_redis_adapter_unavailable", {
      errorName: error instanceof Error ? error.name : "RedisError",
    });
  }
  app.useWebSocketAdapter(redisIoAdapter);

  await app.listen(env.PORT, env.HOST);
  logger.info("api_started", {
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    allowedOrigins: env.ALLOWED_ORIGINS,
  });
}

void bootstrap();
