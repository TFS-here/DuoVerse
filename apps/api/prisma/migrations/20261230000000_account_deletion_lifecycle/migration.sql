-- Additive nullable columns for 14-day self-service account deletion grace window.
ALTER TABLE "users"
  ADD COLUMN "deletion_requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "deletion_scheduled_for" TIMESTAMPTZ(3);

ALTER TABLE "users"
  ADD CONSTRAINT "users_deletion_window_check"
  CHECK (
    ("deletion_requested_at" IS NULL AND "deletion_scheduled_for" IS NULL)
    OR (
      "deletion_requested_at" IS NOT NULL
      AND "deletion_scheduled_for" IS NOT NULL
      AND "deletion_scheduled_for" > "deletion_requested_at"
    )
  );

CREATE INDEX "users_deletion_scheduled_for_idx"
  ON "users" ("deletion_scheduled_for")
  WHERE "deletion_scheduled_for" IS NOT NULL;
