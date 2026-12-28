-- Milestone 12 Final Client Delivery Acknowledgement:
-- Adds an independent cryptographically random delivery_attempt_id UUID rotated on every
-- outbox claim so client `match:ended_ack` receipts never receive internal `lease_token`.

ALTER TABLE "match_ended_outbox"
  ADD COLUMN "delivery_attempt_id" UUID;
