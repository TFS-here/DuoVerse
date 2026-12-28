import type { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import type { ServerOptions } from "socket.io";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";

/**
 * Custom Socket.IO adapter backed by `@socket.io/redis-adapter` for horizontal scaling
 * across multiple NestJS instances. Uses dedicated pub/sub Redis connections with live
 * readiness reporting (no silent production fallback to single-process memory).
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private pubReady = false;
  private subReady = false;

  constructor(
    app: INestApplicationContext,
    private readonly env: AppEnv,
    private readonly structuredLogger: StructuredLoggerService,
    private readonly infraStatus: RealtimeInfraStatusService,
  ) {
    super(app);
  }

  private syncReadiness(): void {
    this.infraStatus.setAdapterReady(
      this.adapterConstructor !== null && this.pubReady && this.subReady,
    );
  }

  async connectToRedis(): Promise<void> {
    this.pubClient = new Redis(this.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      retryStrategy: (times) => Math.min(times * 250, 5_000),
    });
    this.subClient = this.pubClient.duplicate();

    const bindListeners = (client: Redis, role: "pub" | "sub") => {
      client.on("ready", () => {
        if (role === "pub") this.pubReady = true;
        else this.subReady = true;
        this.syncReadiness();
      });
      client.on("close", () => {
        if (role === "pub") this.pubReady = false;
        else this.subReady = false;
        this.syncReadiness();
      });
      client.on("end", () => {
        if (role === "pub") this.pubReady = false;
        else this.subReady = false;
        this.syncReadiness();
      });
      client.on("error", (err) => {
        if (role === "pub") this.pubReady = false;
        else this.subReady = false;
        this.syncReadiness();
        this.structuredLogger.warn(`socketio_redis_${role}_error`, { errorName: err.name });
      });
    };

    bindListeners(this.pubClient, "pub");
    bindListeners(this.subClient, "sub");

    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
    this.adapterConstructor = createAdapter(this.pubClient, this.subClient);
    this.pubReady = this.pubClient.status === "ready";
    this.subReady = this.subClient.status === "ready";
    this.syncReadiness();
  }

  override createIOServer(port: number, options?: ServerOptions) {
    if (!this.adapterConstructor && this.env.NODE_ENV === "production") {
      throw new Error("Socket.IO Redis adapter is required in production.");
    }
    const server = super.createIOServer(port, {
      ...options,
      cors: {
        origin: this.env.ALLOWED_ORIGINS,
        credentials: true,
      },
    });
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  async disconnect(): Promise<void> {
    this.pubReady = false;
    this.subReady = false;
    this.adapterConstructor = null;
    this.syncReadiness();
    const closeOne = async (client: Redis | null) => {
      if (!client || client.status === "end") return;
      if (client.status !== "ready") {
        client.disconnect();
        return;
      }
      try {
        await Promise.race([
          client.quit(),
          new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
        ]);
      } catch {
        // Fall through to force disconnect.
      } finally {
        client.disconnect();
      }
    };
    await Promise.allSettled([closeOne(this.pubClient), closeOne(this.subClient)]);
  }
}
