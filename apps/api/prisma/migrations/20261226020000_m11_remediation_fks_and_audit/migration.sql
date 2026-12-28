-- Milestone 11 Remediation: Foreign keys (retention-safe RESTRICT), SocialAuditEvent, cursor indexes

CREATE TABLE "social_audit_events" (
    "id" UUID NOT NULL,
    "actor_uid" VARCHAR(12) NOT NULL,
    "target_uid" VARCHAR(12),
    "event_type" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "social_audit_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "social_audit_events_actor_uid_fkey"
      FOREIGN KEY ("actor_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "social_audit_events_actor_uid_created_at_idx" ON "social_audit_events"("actor_uid", "created_at");
CREATE INDEX "social_audit_events_event_type_created_at_idx" ON "social_audit_events"("event_type", "created_at");

-- Retention-safe FOREIGN KEYs referencing immutable users.uid (ON DELETE RESTRICT prevents
-- silent cascade-deletion of historical, social, or moderation records).
ALTER TABLE "friendships"
  ADD CONSTRAINT "friendships_user_low_uid_fkey"
    FOREIGN KEY ("user_low_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "friendships_user_high_uid_fkey"
    FOREIGN KEY ("user_high_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "friend_requests"
  ADD CONSTRAINT "friend_requests_sender_uid_fkey"
    FOREIGN KEY ("sender_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "friend_requests_recipient_uid_fkey"
    FOREIGN KEY ("recipient_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "duo_relationships"
  ADD CONSTRAINT "duo_relationships_user_low_uid_fkey"
    FOREIGN KEY ("user_low_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "duo_relationships_user_high_uid_fkey"
    FOREIGN KEY ("user_high_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "duo_requests"
  ADD CONSTRAINT "duo_requests_sender_uid_fkey"
    FOREIGN KEY ("sender_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "duo_requests_recipient_uid_fkey"
    FOREIGN KEY ("recipient_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "block_relationships"
  ADD CONSTRAINT "block_relationships_blocker_uid_fkey"
    FOREIGN KEY ("blocker_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "block_relationships_blocked_uid_fkey"
    FOREIGN KEY ("blocked_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reports"
  ADD CONSTRAINT "reports_reporter_uid_fkey"
    FOREIGN KEY ("reporter_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "reports_target_uid_fkey"
    FOREIGN KEY ("target_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_recipient_uid_fkey"
    FOREIGN KEY ("recipient_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Supporting index for deterministic keyset pagination
CREATE INDEX "notifications_recipient_cursor_idx" ON "notifications"("recipient_uid", "created_at" DESC, "id" DESC);
CREATE INDEX "reports_reporter_cursor_idx" ON "reports"("reporter_uid", "created_at" DESC, "id" DESC);
