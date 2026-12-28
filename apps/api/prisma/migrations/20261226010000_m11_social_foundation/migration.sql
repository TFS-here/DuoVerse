-- Milestone 11: Social Backend — Friends, Duo, Privacy, Blocking, Reports & Notifications

CREATE TYPE "RequestState" AS ENUM ('pending', 'accepted', 'declined', 'cancelled');
CREATE TYPE "FriendRequestPolicy" AS ENUM ('everyone', 'no_one');
CREATE TYPE "ReportReason" AS ENUM ('harassment', 'offensive_name', 'cheating', 'spam', 'other');
CREATE TYPE "ReportStatus" AS ENUM ('received', 'under_review', 'closed');
CREATE TYPE "NotificationKind" AS ENUM (
  'friend_request',
  'friend_accepted',
  'room_invite',
  'message',
  'announcement',
  'report_update',
  'moderation'
);

ALTER TABLE "users"
  ADD COLUMN "bio" VARCHAR(400) NOT NULL DEFAULT '',
  ADD COLUMN "cover_id" VARCHAR(64) NOT NULL DEFAULT 'cosmic-orbits';
CREATE INDEX "users_nickname_idx" ON "users"("nickname");

CREATE TABLE "friendships" (
    "id" UUID NOT NULL,
    "user_low_uid" VARCHAR(12) NOT NULL,
    "user_high_uid" VARCHAR(12) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "friendships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friendships_ordered_pair_check" CHECK ("user_low_uid" < "user_high_uid")
);
CREATE UNIQUE INDEX "friendships_user_low_uid_user_high_uid_key" ON "friendships"("user_low_uid", "user_high_uid");
CREATE INDEX "friendships_user_low_uid_idx" ON "friendships"("user_low_uid");
CREATE INDEX "friendships_user_high_uid_idx" ON "friendships"("user_high_uid");

CREATE TABLE "friend_requests" (
    "id" UUID NOT NULL,
    "sender_uid" VARCHAR(12) NOT NULL,
    "recipient_uid" VARCHAR(12) NOT NULL,
    "status" "RequestState" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    CONSTRAINT "friend_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_requests_no_self_check" CHECK ("sender_uid" <> "recipient_uid")
);
CREATE UNIQUE INDEX "friend_requests_pending_pair_key"
  ON "friend_requests" (LEAST("sender_uid", "recipient_uid"), GREATEST("sender_uid", "recipient_uid"))
  WHERE "status" = 'pending';
CREATE INDEX "friend_requests_recipient_uid_status_created_at_idx" ON "friend_requests"("recipient_uid", "status", "created_at");
CREATE INDEX "friend_requests_sender_uid_status_created_at_idx" ON "friend_requests"("sender_uid", "status", "created_at");

CREATE TABLE "duo_relationships" (
    "id" UUID NOT NULL,
    "user_low_uid" VARCHAR(12) NOT NULL,
    "user_high_uid" VARCHAR(12) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "streak_days" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "ended_by_uid" VARCHAR(12),
    CONSTRAINT "duo_relationships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "duo_relationships_ordered_pair_check" CHECK ("user_low_uid" < "user_high_uid")
);
CREATE INDEX "duo_relationships_user_low_uid_active_idx" ON "duo_relationships"("user_low_uid", "active");
CREATE INDEX "duo_relationships_user_high_uid_active_idx" ON "duo_relationships"("user_high_uid", "active");

CREATE TABLE "duo_active_slots" (
    "user_uid" VARCHAR(12) NOT NULL,
    "duo_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "duo_active_slots_pkey" PRIMARY KEY ("user_uid"),
    CONSTRAINT "duo_active_slots_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "duo_active_slots_duo_id_fkey" FOREIGN KEY ("duo_id") REFERENCES "duo_relationships"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "duo_active_slots_duo_id_idx" ON "duo_active_slots"("duo_id");

CREATE TABLE "duo_requests" (
    "id" UUID NOT NULL,
    "sender_uid" VARCHAR(12) NOT NULL,
    "recipient_uid" VARCHAR(12) NOT NULL,
    "status" "RequestState" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    CONSTRAINT "duo_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "duo_requests_no_self_check" CHECK ("sender_uid" <> "recipient_uid")
);
CREATE UNIQUE INDEX "duo_requests_pending_pair_key"
  ON "duo_requests" (LEAST("sender_uid", "recipient_uid"), GREATEST("sender_uid", "recipient_uid"))
  WHERE "status" = 'pending';
CREATE INDEX "duo_requests_recipient_uid_status_created_at_idx" ON "duo_requests"("recipient_uid", "status", "created_at");
CREATE INDEX "duo_requests_sender_uid_status_created_at_idx" ON "duo_requests"("sender_uid", "status", "created_at");

CREATE TABLE "duo_cooldowns" (
    "user_uid" VARCHAR(12) NOT NULL,
    "cooldown_until" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "duo_cooldowns_pkey" PRIMARY KEY ("user_uid"),
    CONSTRAINT "duo_cooldowns_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "block_relationships" (
    "id" UUID NOT NULL,
    "blocker_uid" VARCHAR(12) NOT NULL,
    "blocked_uid" VARCHAR(12) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "block_relationships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "block_relationships_no_self_check" CHECK ("blocker_uid" <> "blocked_uid")
);
CREATE UNIQUE INDEX "block_relationships_blocker_uid_blocked_uid_key" ON "block_relationships"("blocker_uid", "blocked_uid");
CREATE INDEX "block_relationships_blocked_uid_idx" ON "block_relationships"("blocked_uid");

CREATE TABLE "user_privacy_settings" (
    "user_uid" VARCHAR(12) NOT NULL,
    "findable_by_nickname" BOOLEAN NOT NULL DEFAULT true,
    "friend_request_policy" "FriendRequestPolicy" NOT NULL DEFAULT 'everyone',
    "show_online_status" BOOLEAN NOT NULL DEFAULT true,
    "read_receipts" BOOLEAN NOT NULL DEFAULT true,
    "notify_requests" BOOLEAN NOT NULL DEFAULT true,
    "notify_invites" BOOLEAN NOT NULL DEFAULT true,
    "notify_messages" BOOLEAN NOT NULL DEFAULT true,
    "notify_announcements" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "user_privacy_settings_pkey" PRIMARY KEY ("user_uid"),
    CONSTRAINT "user_privacy_settings_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "reporter_uid" VARCHAR(12) NOT NULL,
    "target_uid" VARCHAR(12) NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "note" VARCHAR(500) NOT NULL DEFAULT '',
    "moderator_note" TEXT,
    "assigned_to_uid" VARCHAR(12),
    "status" "ReportStatus" NOT NULL DEFAULT 'received',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reports_no_self_check" CHECK ("reporter_uid" <> "target_uid")
);
CREATE INDEX "reports_reporter_uid_created_at_idx" ON "reports"("reporter_uid", "created_at");
CREATE INDEX "reports_target_uid_created_at_idx" ON "reports"("target_uid", "created_at");
CREATE INDEX "reports_status_created_at_idx" ON "reports"("status", "created_at");

CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "recipient_uid" VARCHAR(12) NOT NULL,
    "type" "NotificationKind" NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "subtitle" VARCHAR(240) NOT NULL DEFAULT '',
    "actor_uid" VARCHAR(12),
    "room_code" VARCHAR(6),
    "room_closed" BOOLEAN NOT NULL DEFAULT false,
    "request_id" VARCHAR(64),
    "dedupe_key" VARCHAR(160),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");
CREATE INDEX "notifications_recipient_uid_read_at_created_at_idx" ON "notifications"("recipient_uid", "read_at", "created_at");
CREATE INDEX "notifications_recipient_uid_created_at_idx" ON "notifications"("recipient_uid", "created_at");
