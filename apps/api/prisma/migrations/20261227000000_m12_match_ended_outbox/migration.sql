-- Milestone 12 Final Consistency Remediation: Durable Transactional Match-Ended Outbox
-- Written inside the same PostgreSQL transaction as matches, match_players, stats, quests, and XP.

CREATE TYPE "OutboxEventStatus" AS ENUM ('pending', 'processing', 'delivered', 'failed');

CREATE TABLE "match_ended_outbox" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "event_id" VARCHAR(160) NOT NULL,
  "match_id" UUID NOT NULL,
  "recipient_uid" VARCHAR(12) NOT NULL,
  "payload_json" JSONB NOT NULL,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_until" TIMESTAMPTZ(3),
  "last_error" VARCHAR(240),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "delivered_at" TIMESTAMPTZ(3),
  CONSTRAINT "match_ended_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "match_ended_outbox_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_ended_outbox_recipient_uid_fkey" FOREIGN KEY ("recipient_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "match_ended_outbox_event_id_key" ON "match_ended_outbox"("event_id");
CREATE INDEX "match_ended_outbox_status_next_attempt_at_locked_until_idx" ON "match_ended_outbox"("status", "next_attempt_at", "locked_until");
CREATE INDEX "match_ended_outbox_recipient_uid_status_created_at_idx" ON "match_ended_outbox"("recipient_uid", "status", "created_at");
CREATE INDEX "match_ended_outbox_match_id_idx" ON "match_ended_outbox"("match_id");
CREATE INDEX "match_ended_outbox_status_delivered_at_idx" ON "match_ended_outbox"("status", "delivered_at");
