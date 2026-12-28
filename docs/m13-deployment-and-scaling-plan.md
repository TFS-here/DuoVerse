# Milestone 13 — Deployment, Scaling & Cost Considerations

**Status:** Architecture Planning — Finalized Decisions Applied (NO infrastructure changes made)  
**Date:** 2026-12-27  
**Note:** No exact vendor prices are fabricated below; this document outlines infrastructure categories, scaling assumptions, operational bottlenecks, and trade-offs.

---

## 1. Existing Implementation

- Local `docker-compose` config + backend Dockerfile established in M9 (`apps/api/`).
- Redis standalone / Sentinel compatibility documented in `docs/m12-redis-oom-safety.md` (with explicit note that **M12 multi-key Lua scripts are NOT Redis Cluster compatible**).
- Validated server env schema (`apps/api/src/config/env.schema.ts`) already separates `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, email, and future object storage settings.
- Structured JSON logging (`StructuredLoggerService`), `X-Request-Id` correlation, and `/health/live` + `/health/ready` endpoints exist.

---

## 2. Missing Implementation

- Production LiveKit Cloud project or self-hosted LiveKit + TURN deployment.
- Production PostgreSQL automated backups, read-replica strategy, and PITR drills.
- Scheduled workers for `pruneOutboxEvents()` (both `match_ended_outbox` and `message_delivery_outbox`) and message retention archival.
- Prometheus/OpenTelemetry metrics dashboards + alerting rules for outbox backlog, ACK timeouts, Redis memory, and LiveKit egress/disconnect rates.

---

## 3. Proposed Deployment Topology & Comparisons

### Component Comparison

| Component | Recommended Starting Option (R1) | Scale-Up Path | Primary Scaling Bottlenecks |
| --- | --- | --- | --- |
| **NestJS API + Socket.IO Gateway** | 2+ stateless container replicas behind TLS load balancer with sticky sessions (or WS-only transport) + `@socket.io/redis-adapter` | Horizontal pod autoscaling (CPU + active WS connections) | Concurrent WebSocket connections per pod, event-loop latency from JSON/Zod, DB pool exhaustion |
| **PostgreSQL** | Managed PostgreSQL 15/16 (primary + automated daily backups + PITR + PgBouncer transaction pooling) | Dedicated larger instance + read replica for analytics/history + monthly range partitioning on `messages` if row count grows into hundreds of millions | Write contention on hot conversations (`FOR UPDATE` is fine for 1:1 chat!), index bloat on `message_delivery_outbox`, connection count across pods |
| **Redis** | Managed Redis **standalone or Sentinel primary-replica** (`maxmemory-policy noeviction`, `appendonly yes`, `appendfsync everysec`, ≥40% headroom) | Separate Redis instance for Socket.IO Pub/Sub + cache vs. authoritative M12 room state (keep M12 rooms on standalone/Sentinel!) | **Do NOT move M12 Lua scripts to Redis Cluster** without hash-tag redesign. Memory growth from presence/room JSON/rate-limit keys. |
| **LiveKit Voice** | **LiveKit Cloud (Approved for R1 — Decision 6)** (managed global edge SFU, built-in TURN/TLS, zero STUN/TURN ops) | **Self-hosted LiveKit** (only once egress bandwidth dominates engineering savings; requires dedicated UDP port ranges, coturn/TURN, TLS certs, multi-region Kubernetes/VMs) | Outbound audio egress bandwidth (`2`-participant max in R1 bounds fan-out strictly to peer-to-peer SFU relay `~32–48 kbps` Opus each way!), NAT traversal, regional RTT |
| **Object Storage** | **Not required for M13 R1** (text-only messaging; stickers & attachments deferred — Decision 1) | Private S3/R2 bucket + signed URLs + malware scan pipeline (only if attachments or exports require it) | Storage GB + egress + scanning compute |

### LiveKit Cloud vs. Self-Hosted LiveKit
| Factor | LiveKit Cloud | Self-Hosted LiveKit |
| --- | --- | --- |
| Operational burden | Low (managed SFU, upgrades, TURN, TLS, webhooks) | High (UDP firewall, TURN/443 fallback, autoscaling, monitoring) |
| Time to launch R1 | Fastest (API key/secret + WSS URL) | Slower (infra provisioning + NAT/mobile network testing) |
| Cost profile (categories) | Usage-based (participant-minutes + media egress bandwidth) | Fixed VM/node compute + public egress bandwidth + ops engineering time |
| Regional latency (e.g., South Asia / global) | Built-in multi-region edge routing | Requires deploying LiveKit nodes in each target region (e.g., Singapore/Mumbai) |
| **Recommendation** | **Approved for M13 R1 (Decision 6)** — voice capped at 2 participants (Duo / 2-player rooms) keeps egress minimal | Re-evaluate at sustained high concurrent voice volume |

---

## 4. Connection Management, Indexing & Redis Memory

- **PostgreSQL connections:** Put **PgBouncer** (transaction pooling) in front of PostgreSQL if running >3 API pods; size Prisma `connection_limit` conservatively per pod. *(Note: PostgreSQL advisory transaction locks `pg_advisory_xact_lock` ARE safe with PgBouncer transaction pooling because locks are released automatically on commit/rollback!)*
- **Database indexes:** Rely on targeted composite indexes already specified in `docs/m13-messaging-database-design.md`; monitor `pg_stat_user_indexes` and run periodic `VACUUM (ANALYZE)` especially on `message_delivery_outbox` (high insert/update/delete churn).
- **Redis memory:** Estimate per-user/per-room footprint: presence keys (~bytes), rate-limit counters (short TTL), room JSON (capped at `64 KiB`). Alert at **70%** warning / **85%** critical (`evicted_keys` must remain `0`).
- **Regional placement:** Co-locate NestJS API and PostgreSQL in the **same cloud region** (low <2ms query RTT for `sendMessage` transactions); serve Next.js static assets via CDN; rely on LiveKit Cloud edge closest to players (e.g., South Asia / Singapore edge for BD/regional players).

---

## 5. Monitoring, Secrets & Backups

### Key Alerts & Metrics
- **Messaging:** `message_send_latency_p95`, `message_outbox_pending_age_seconds`, `message_outbox_failed_count` (`ACK_TIMEOUT_EXHAUSTED`), `message_ack_rejected_stale_count`, `rate_limit_503_count`.
- **Voice:** `voice_token_mint_latency`, `voice_token_denied_rate`, `livekit_webhook_errors`, `voice_remove_participant_failures` (critical security signal — means a blocked/suspended user might linger in a room!).
- **Core Infra:** PostgreSQL replication lag / connection saturation / deadlocks, Redis `used_memory / maxmemory`, Redis `commandstats` errors, WebSocket active connection count & reconnect storm spikes.
- **Privacy rule:** Zero message bodies, tokens, cookies, or PII in logs, APM traces, or Sentry/error payloads!

### Secrets Management
- Store `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and email keys in platform secret manager (e.g., AWS Secrets Manager, GCP Secret Manager, Vault, or host secret store).
- Rotate `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` seamlessly using dual-key overlap supported by LiveKit; never commit `.env` files.
- Only `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SOCKET_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` reach the browser bundle.

### Backup & Recovery
- PostgreSQL: Continuous WAL archiving / PITR (7–30 day window) + automated daily snapshots + **quarterly restore drill**.
- Redis: AOF `everysec` + Sentinel automatic failover (remember: authoritative messages & outbox live in PostgreSQL; Redis holds ephemeral state/rate limits/active game rooms).
- Disaster recovery target categories: Messaging RPO ≈ seconds (managed PG WAL), RTO ≈ minutes; ephemeral voice rooms simply require users to re-click Join Voice.

---

## 6. Cost Categories & Assumptions (No Invented Dollar Figures)

1. **Compute:** NestJS API pods (always-on ≥2 small-to-medium instances for HA) + background relay/prune workers (co-located or small worker).
2. **PostgreSQL:** Primary instance storage + WAL/PITR backup storage + optional read replica + connection pooler. Message storage scales linearly with daily message count × avg UTF-8 byte size (~few hundred bytes incl. row overhead & indexes).
3. **Redis:** Fixed RAM tier sized for peak concurrent online users + active game rooms (64 KiB max each) + ≥40% `noeviction` headroom.
4. **LiveKit Voice:** Scales primarily with **active voice minutes** and **concurrent participant egress** (pure Opus audio in 2-participant R1 rooms uses minimal bandwidth compared to video or 4+ rooms).
5. **Retention / Legal Disclosure (Decision 8):** **18-month message retention** is provisional only and requires privacy/legal review before production approval; finalized `/privacy` copy must accurately describe LiveKit Cloud media processing and non-E2EE moderated message storage.
5. **Networking / Observability:** Cross-AZ DB traffic (minimize!), TLS load balancer, log ingestion volume (keep message bodies out of logs!).

---

## 7. Security Considerations & Dependencies

- TLS 1.2+/1.3 mandatory across HTTP, Socket.IO WSS, LiveKit WSS, and managed DB/Redis (`rediss://`, `sslmode=require`).
- LiveKit Cloud region / data residency reviewed against updated `/privacy` policy.
- Standalone/Sentinel Redis requirement preserved for M12 Lua compatibility.

---

## 8. Acceptance Criteria

- [ ] Deployment topology keeps NestJS + PG co-located and Redis on standalone/Sentinel (not Cluster).
- [ ] LiveKit Cloud vs. self-hosted trade-offs documented cleanly with no fabricated prices.
- [ ] Secrets separation, monitoring alerts (incl. `voice_remove_participant_failures`), and backup/DR procedures defined.
- [ ] Log hygiene explicitly excludes message bodies, tokens, and personal data.
