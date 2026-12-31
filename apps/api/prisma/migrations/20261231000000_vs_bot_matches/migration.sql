-- Additive migration for server-authoritative vs-Bot matches (zero fake User rows).
ALTER TABLE "matches"
  ADD COLUMN "is_bot" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "bot_difficulty" VARCHAR(16);

ALTER TABLE "matches"
  ADD CONSTRAINT "matches_bot_difficulty_check"
  CHECK (
    ("is_bot" = false AND "bot_difficulty" IS NULL)
    OR ("is_bot" = true AND "bot_difficulty" IN ('easy', 'medium', 'hard'))
  );
