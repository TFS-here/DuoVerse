-- Milestone 12 Final Failure-Safety Remediation:
-- 1. Change match_ended_outbox.match_id FK from ON DELETE CASCADE to ON DELETE RESTRICT
--    so parent match archival/deletion cannot silently drop undelivered or failed events.
-- 2. Add lease_token UUID fencing column to prevent stale workers from overwriting newer leases.

ALTER TABLE "match_ended_outbox"
  DROP CONSTRAINT "match_ended_outbox_match_id_fkey";

ALTER TABLE "match_ended_outbox"
  ADD CONSTRAINT "match_ended_outbox_match_id_fkey"
  FOREIGN KEY ("match_id") REFERENCES "matches"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "match_ended_outbox"
  ADD COLUMN "lease_token" UUID;

CREATE INDEX "match_ended_outbox_status_created_at_idx"
  ON "match_ended_outbox"("status", "created_at");
