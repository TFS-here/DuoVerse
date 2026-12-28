-- Milestone 12: Authoritative Matches, Player Game Stats, UTC Daily Quests & Room Invites
-- No Coins, Shop, Wallet, Inventory, Messaging, or Admin tables.

CREATE TYPE "MatchGameId" AS ENUM ('tic_tac_toe', 'four_in_a_row', 'memory_match');
CREATE TYPE "MatchStatus" AS ENUM ('win', 'forfeit', 'draw', 'void');
CREATE TYPE "MatchResultKind" AS ENUM ('won', 'lost', 'draw', 'void');
CREATE TYPE "RoomInviteState" AS ENUM ('pending', 'accepted', 'declined', 'cancelled', 'expired');

CREATE TABLE "matches" (
  "id" UUID NOT NULL,
  "room_code" VARCHAR(6) NOT NULL,
  "game_id" "MatchGameId" NOT NULL,
  "status" "MatchStatus" NOT NULL,
  "winner_uid" VARCHAR(12),
  "move_count" INTEGER NOT NULL DEFAULT 0 CHECK ("move_count" >= 0),
  "xp_finalized" BOOLEAN NOT NULL DEFAULT false,
  "started_at" TIMESTAMPTZ(3) NOT NULL,
  "ended_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "matches_ended_at_idx" ON "matches"("ended_at");
CREATE INDEX "matches_game_id_ended_at_idx" ON "matches"("game_id", "ended_at");
CREATE INDEX "matches_winner_uid_ended_at_idx" ON "matches"("winner_uid", "ended_at");

CREATE TABLE "match_players" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "match_id" UUID NOT NULL,
  "user_uid" VARCHAR(12) NOT NULL,
  "seat" INTEGER NOT NULL CHECK ("seat" IN (1, 2)),
  "result" "MatchResultKind" NOT NULL,
  "score" INTEGER NOT NULL DEFAULT 0 CHECK ("score" >= 0),
  "xp_awarded" INTEGER NOT NULL DEFAULT 0 CHECK ("xp_awarded" >= 0),
  "xp_granted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "match_players_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "match_players_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_players_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "match_players_match_id_user_uid_key" ON "match_players"("match_id", "user_uid");
CREATE UNIQUE INDEX "match_players_match_id_seat_key" ON "match_players"("match_id", "seat");
CREATE INDEX "match_players_user_uid_created_at_idx" ON "match_players"("user_uid", "created_at");

CREATE TABLE "player_game_stats" (
  "user_uid" VARCHAR(12) NOT NULL,
  "game_id" "MatchGameId" NOT NULL,
  "wins" INTEGER NOT NULL DEFAULT 0 CHECK ("wins" >= 0),
  "draws" INTEGER NOT NULL DEFAULT 0 CHECK ("draws" >= 0),
  "losses" INTEGER NOT NULL DEFAULT 0 CHECK ("losses" >= 0),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "player_game_stats_pkey" PRIMARY KEY ("user_uid", "game_id"),
  CONSTRAINT "player_game_stats_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "player_game_stats_game_id_wins_idx" ON "player_game_stats"("game_id", "wins");

CREATE TABLE "daily_quest_progress" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_uid" VARCHAR(12) NOT NULL,
  "utc_date" CHAR(10) NOT NULL,
  "quest_key" VARCHAR(48) NOT NULL,
  "progress" INTEGER NOT NULL DEFAULT 0 CHECK ("progress" >= 0),
  "target" INTEGER NOT NULL CHECK ("target" > 0),
  "xp_reward" INTEGER NOT NULL CHECK ("xp_reward" >= 0),
  "reward_claimed" BOOLEAN NOT NULL DEFAULT false,
  "claimed_at" TIMESTAMPTZ(3),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "daily_quest_progress_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "daily_quest_progress_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "daily_quest_progress_user_uid_utc_date_quest_key_key" ON "daily_quest_progress"("user_uid", "utc_date", "quest_key");
CREATE INDEX "daily_quest_progress_user_uid_utc_date_idx" ON "daily_quest_progress"("user_uid", "utc_date");

CREATE TABLE "room_invites" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "room_code" VARCHAR(6) NOT NULL,
  "game_id" "MatchGameId" NOT NULL,
  "inviter_uid" VARCHAR(12) NOT NULL,
  "target_uid" VARCHAR(12) NOT NULL,
  "status" "RoomInviteState" NOT NULL DEFAULT 'pending',
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "resolved_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "room_invites_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "room_invites_inviter_uid_fkey" FOREIGN KEY ("inviter_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "room_invites_target_uid_fkey" FOREIGN KEY ("target_uid") REFERENCES "users"("uid") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "room_invites_no_self_check" CHECK ("inviter_uid" <> "target_uid")
);
CREATE INDEX "room_invites_target_uid_status_expires_at_idx" ON "room_invites"("target_uid", "status", "expires_at");
CREATE INDEX "room_invites_inviter_uid_room_code_status_idx" ON "room_invites"("inviter_uid", "room_code", "status");
CREATE UNIQUE INDEX "room_invites_pending_pair_room_key"
  ON "room_invites"("room_code", "inviter_uid", "target_uid")
  WHERE "status" = 'pending';
