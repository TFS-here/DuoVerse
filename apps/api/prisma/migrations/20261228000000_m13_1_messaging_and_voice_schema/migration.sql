-- Milestone 13.1 — Messaging & Durable Voice Schema Foundation (Additive Only)
-- Does NOT modify any prior M10–M12 migration history.
-- All historical/moderation FKs strictly use ON DELETE RESTRICT (authoritative M13 Section 8).

-- 1. Durable Duo voice epoch authority (authoritative M13 Section 7E)
ALTER TABLE "duo_relationships"
  ADD COLUMN "voice_epoch" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "duo_relationships"
  ADD CONSTRAINT "duo_relationships_voice_epoch_check" CHECK ("voice_epoch" >= 1);

-- 2. Enums
CREATE TYPE "MessageKind" AS ENUM ('text');

CREATE TYPE "VoiceRevocationEventType" AS ENUM (
  'duo_ended',
  'player_blocked',
  'account_suspended',
  'voice_restricted',
  'room_closed',
  'session_revoked'
);

CREATE TYPE "VoiceRevocationRoomType" AS ENUM ('duo', 'room', 'all_active');

CREATE TYPE "VoiceRevocationStatus" AS ENUM ('pending', 'processing', 'completed', 'failed');

-- 3. Canonical ordered 1:1 conversations (last_message_id FK attached after messages table)
CREATE TABLE "conversations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_low_uid" VARCHAR(12) NOT NULL,
  "user_high_uid" VARCHAR(12) NOT NULL,
  "last_seq" BIGINT NOT NULL DEFAULT 0,
  "last_message_id" UUID,
  "last_message_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "conversations_ordered_pair_check" CHECK ("user_low_uid" < "user_high_uid"),
  CONSTRAINT "conversations_last_seq_check" CHECK ("last_seq" >= 0)
);

CREATE UNIQUE INDEX "conversations_user_low_uid_user_high_uid_key"
  ON "conversations"("user_low_uid", "user_high_uid");

CREATE INDEX "conversations_last_message_at_idx"
  ON "conversations"("last_message_at" DESC, "id" DESC);

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_user_low_uid_fkey"
  FOREIGN KEY ("user_low_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_user_high_uid_fkey"
  FOREIGN KEY ("user_high_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. Conversation participants (inbox ordering + contiguous delivery/read cursors)
CREATE TABLE "conversation_participants" (
  "conversation_id" UUID NOT NULL,
  "user_uid" VARCHAR(12) NOT NULL,
  "last_delivered_seq" BIGINT NOT NULL DEFAULT 0,
  "last_delivered_at" TIMESTAMPTZ(3),
  "last_read_seq" BIGINT NOT NULL DEFAULT 0,
  "last_read_at" TIMESTAMPTZ(3),
  "unread_count" INTEGER NOT NULL DEFAULT 0,
  "muted_until" TIMESTAMPTZ(3),
  "hidden_at" TIMESTAMPTZ(3),
  "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("conversation_id", "user_uid"),
  CONSTRAINT "conversation_participants_last_delivered_seq_check" CHECK ("last_delivered_seq" >= 0),
  CONSTRAINT "conversation_participants_last_read_seq_check" CHECK ("last_read_seq" >= 0),
  CONSTRAINT "conversation_participants_unread_count_check" CHECK ("unread_count" >= 0)
);

CREATE INDEX "conversation_participants_inbox_idx"
  ON "conversation_participants"("user_uid", "hidden_at", "last_activity_at" DESC, "conversation_id" DESC);

ALTER TABLE "conversation_participants"
  ADD CONSTRAINT "conversation_participants_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "conversation_participants"
  ADD CONSTRAINT "conversation_participants_user_uid_fkey"
  FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Immutable text-only R1 messages (Decision 4 code-point + UTF-8 byte CHECK)
CREATE TABLE "messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "conversation_id" UUID NOT NULL,
  "seq" BIGINT NOT NULL,
  "sender_uid" VARCHAR(12) NOT NULL,
  "kind" "MessageKind" NOT NULL DEFAULT 'text',
  "body" VARCHAR(2000) NOT NULL,
  "client_idempotency_key" UUID NOT NULL,
  "delivered_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "redacted_at" TIMESTAMPTZ(3),
  "redaction_reason" VARCHAR(120),

  CONSTRAINT "messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "messages_seq_check" CHECK ("seq" >= 1),
  CONSTRAINT "messages_body_bounds_check" CHECK (
    char_length("body") >= 1
    AND char_length("body") <= 2000
    AND octet_length("body") <= 8000
  )
);

CREATE UNIQUE INDEX "messages_conversation_id_seq_key"
  ON "messages"("conversation_id", "seq");

CREATE UNIQUE INDEX "messages_conversation_id_sender_uid_client_idempotency_key_key"
  ON "messages"("conversation_id", "sender_uid", "client_idempotency_key");

CREATE INDEX "messages_unread_idx"
  ON "messages"("conversation_id", "sender_uid", "seq");

CREATE INDEX "messages_undelivered_gap_idx"
  ON "messages"("conversation_id", "sender_uid", "seq")
  WHERE "delivered_at" IS NULL;

CREATE INDEX "messages_created_at_idx"
  ON "messages"("created_at");

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_sender_uid_fkey"
  FOREIGN KEY ("sender_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Attach circular FK strictly as ON DELETE RESTRICT (authoritative M13 Section 8)
ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_last_message_id_fkey"
  FOREIGN KEY ("last_message_id") REFERENCES "messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Durable transactional message delivery outbox (M13.3 runtime)
CREATE TABLE "message_delivery_outbox" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "event_id" VARCHAR(160) NOT NULL,
  "conversation_id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "message_seq" BIGINT NOT NULL,
  "recipient_uid" VARCHAR(12) NOT NULL,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_until" TIMESTAMPTZ(3),
  "lease_token" UUID,
  "delivery_attempt_id" UUID,
  "last_error" VARCHAR(240),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "delivered_at" TIMESTAMPTZ(3),

  CONSTRAINT "message_delivery_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_delivery_outbox_message_seq_check" CHECK ("message_seq" >= 1),
  CONSTRAINT "message_delivery_outbox_attempts_check" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "message_delivery_outbox_event_id_key"
  ON "message_delivery_outbox"("event_id");

CREATE UNIQUE INDEX "message_delivery_outbox_message_id_recipient_uid_key"
  ON "message_delivery_outbox"("message_id", "recipient_uid");

CREATE INDEX "message_delivery_outbox_status_next_attempt_at_locked_until_idx"
  ON "message_delivery_outbox"("status", "next_attempt_at", "locked_until");

CREATE INDEX "message_delivery_outbox_recipient_uid_status_created_at_idx"
  ON "message_delivery_outbox"("recipient_uid", "status", "created_at");

CREATE INDEX "message_delivery_outbox_message_id_idx"
  ON "message_delivery_outbox"("message_id");

CREATE INDEX "message_delivery_outbox_status_delivered_at_idx"
  ON "message_delivery_outbox"("status", "delivered_at");

CREATE INDEX "message_delivery_outbox_conversation_id_message_seq_idx"
  ON "message_delivery_outbox"("conversation_id", "message_seq");

ALTER TABLE "message_delivery_outbox"
  ADD CONSTRAINT "message_delivery_outbox_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "message_delivery_outbox"
  ADD CONSTRAINT "message_delivery_outbox_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "message_delivery_outbox"
  ADD CONSTRAINT "message_delivery_outbox_recipient_uid_fkey"
  FOREIGN KEY ("recipient_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. Moderator-only immutable report message snapshots
CREATE TABLE "report_message_refs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "report_id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "body_snapshot" VARCHAR(2000) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "report_message_refs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "report_message_refs_report_id_message_id_key"
  ON "report_message_refs"("report_id", "message_id");

CREATE INDEX "report_message_refs_conversation_id_message_id_idx"
  ON "report_message_refs"("conversation_id", "message_id");

ALTER TABLE "report_message_refs"
  ADD CONSTRAINT "report_message_refs_report_id_fkey"
  FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "report_message_refs"
  ADD CONSTRAINT "report_message_refs_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "report_message_refs"
  ADD CONSTRAINT "report_message_refs_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 8. Canonical durable voice revocation outbox (M13.5 runtime; Section 7E)
CREATE TABLE "voice_revocation_outbox" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "parent_event_id" UUID,
  "expansion_complete" BOOLEAN NOT NULL DEFAULT true,
  "event_id" VARCHAR(160) NOT NULL,
  "event_type" "VoiceRevocationEventType" NOT NULL,
  "room_type" "VoiceRevocationRoomType" NOT NULL,
  "room_ref" VARCHAR(64) NOT NULL,
  "old_epoch" INTEGER NOT NULL,
  "target_epoch" INTEGER NOT NULL,
  "target_uids" VARCHAR(12)[] NOT NULL,
  "removed_uids" VARCHAR(12)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(12)[],
  "status" "VoiceRevocationStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_until" TIMESTAMPTZ(3),
  "lease_token" UUID,
  "last_error" VARCHAR(240),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(3),

  CONSTRAINT "voice_revocation_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "voice_revocation_outbox_old_epoch_check" CHECK ("old_epoch" >= 0),
  CONSTRAINT "voice_revocation_outbox_target_epoch_check" CHECK ("target_epoch" >= 0),
  CONSTRAINT "voice_revocation_outbox_attempts_check" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "voice_revocation_outbox_event_id_key"
  ON "voice_revocation_outbox"("event_id");

CREATE UNIQUE INDEX "voice_revocation_outbox_parent_event_id_room_type_room_ref_key"
  ON "voice_revocation_outbox"("parent_event_id", "room_type", "room_ref");

CREATE INDEX "voice_revocation_outbox_status_next_attempt_at_locked_until_idx"
  ON "voice_revocation_outbox"("status", "next_attempt_at", "locked_until");

CREATE INDEX "voice_revocation_outbox_room_type_room_ref_status_idx"
  ON "voice_revocation_outbox"("room_type", "room_ref", "status");

CREATE INDEX "voice_revocation_outbox_active_target_uids_gin"
  ON "voice_revocation_outbox" USING GIN ("target_uids")
  WHERE "status" IN ('pending', 'processing', 'failed');

CREATE INDEX "voice_revocation_outbox_parent_event_id_idx"
  ON "voice_revocation_outbox"("parent_event_id")
  WHERE "parent_event_id" IS NOT NULL;

ALTER TABLE "voice_revocation_outbox"
  ADD CONSTRAINT "voice_revocation_outbox_parent_event_id_fkey"
  FOREIGN KEY ("parent_event_id") REFERENCES "voice_revocation_outbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 9. Metadata-only voice security audit events (zero audio/secrets)
CREATE TABLE "voice_audit_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "actor_uid" VARCHAR(12) NOT NULL,
  "room_type" VARCHAR(16) NOT NULL,
  "room_ref" VARCHAR(64) NOT NULL,
  "room_epoch" INTEGER NOT NULL,
  "event_type" VARCHAR(64) NOT NULL,
  "request_id" VARCHAR(64) NOT NULL,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "voice_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "voice_audit_events_room_epoch_check" CHECK ("room_epoch" >= 1)
);

CREATE INDEX "voice_audit_events_actor_uid_created_at_idx"
  ON "voice_audit_events"("actor_uid", "created_at");

CREATE INDEX "voice_audit_events_event_type_created_at_idx"
  ON "voice_audit_events"("event_type", "created_at");

ALTER TABLE "voice_audit_events"
  ADD CONSTRAINT "voice_audit_events_actor_uid_fkey"
  FOREIGN KEY ("actor_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;
