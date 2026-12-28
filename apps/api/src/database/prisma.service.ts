import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { StructuredLoggerService } from "../observability/structured-logger.service";

export interface DependencyHealth {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

/**
 * Infrastructure Prisma wrapper for PostgreSQL.
 * Connects lazily on query/health check so the server starts cleanly for liveness probes
 * even before local PostgreSQL is booted.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(private readonly logger: StructuredLoggerService) {
    super({
      log: [{ emit: "event", level: "error" }],
    });
  }

  async ping(): Promise<DependencyHealth> {
    const start = Date.now();
    try {
      await this.$queryRaw`SELECT 1`;
      return { ok: true, latencyMs: Date.now() - start };
    } catch (error) {
      this.logger.warn("postgres_ping_failed", {
        errorName: error instanceof Error ? error.name : "DatabaseError",
      });
      return { ok: false, latencyMs: Date.now() - start, error: "unavailable" };
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.$disconnect();
    } catch {
      // Ignore disconnect errors on shutdown if never connected.
    }
  }
}
