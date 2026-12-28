import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNT_DELETION_GRACE_DAYS,
  cancelAccountDeletion,
  completeDataExport,
  INITIAL_ACCOUNT_DELETION_STATE,
  INITIAL_ACCOUNT_EXPORT_STATE,
  MOCK_EXPORT_DISCLAIMER,
  MS_PER_DAY,
  requestAccountDeletion,
  resetDataExport,
  startDataExport,
} from "./account-lifecycle.ts";

test("account deletion schedules an exact 14-day UTC cancellation window", () => {
  const nowMs = Date.UTC(2026, 11, 26, 10, 0, 0); // 2026-12-26T10:00:00Z
  const res = requestAccountDeletion(INITIAL_ACCOUNT_DELETION_STATE, nowMs);

  assert.equal(res.ok, true);
  assert.equal(res.state.status, "scheduled_deletion");
  assert.equal(res.state.requestedAtMs, nowMs);
  assert.equal(res.state.scheduledForMs, nowMs + ACCOUNT_DELETION_GRACE_DAYS * MS_PER_DAY);
  assert.equal(res.state.scheduledDateLabel, "Jan 9, 2027 (UTC)");
});

test("repeated account deletion scheduling is rejected without changing the window", () => {
  const firstNow = Date.UTC(2026, 11, 26, 10, 0, 0);
  const first = requestAccountDeletion(INITIAL_ACCOUNT_DELETION_STATE, firstNow);
  assert.equal(first.ok, true);

  const laterNow = firstNow + 3 * MS_PER_DAY;
  const repeat = requestAccountDeletion(first.state, laterNow);
  assert.equal(repeat.ok, false);
  if (!repeat.ok) {
    assert.equal(repeat.reason, "ALREADY_SCHEDULED");
    assert.equal(repeat.state.scheduledForMs, first.state.scheduledForMs);
    assert.equal(repeat.state.scheduledDateLabel, first.state.scheduledDateLabel);
  }
});

test("cancelling scheduled deletion restores active state and rejects invalid transitions", () => {
  // Cannot cancel when active
  const invalidCancel = cancelAccountDeletion(INITIAL_ACCOUNT_DELETION_STATE);
  assert.equal(invalidCancel.ok, false);
  if (!invalidCancel.ok) {
    assert.equal(invalidCancel.reason, "NOT_SCHEDULED");
  }

  // Reject invalid timestamp
  const invalidTs = requestAccountDeletion(INITIAL_ACCOUNT_DELETION_STATE, Number.NaN);
  assert.equal(invalidTs.ok, false);
  if (!invalidTs.ok) {
    assert.equal(invalidTs.reason, "INVALID_TIMESTAMP");
  }
  const negativeTs = requestAccountDeletion(INITIAL_ACCOUNT_DELETION_STATE, -100);
  assert.equal(negativeTs.ok, false);

  // Schedule -> cancel -> active
  const scheduled = requestAccountDeletion(
    INITIAL_ACCOUNT_DELETION_STATE,
    Date.UTC(2026, 11, 26, 10, 0, 0),
  );
  assert.equal(scheduled.ok, true);
  const cancelled = cancelAccountDeletion(scheduled.state);
  assert.equal(cancelled.ok, true);
  assert.deepEqual(cancelled.state, INITIAL_ACCOUNT_DELETION_STATE);

  // Second cancel rejected
  const secondCancel = cancelAccountDeletion(cancelled.state);
  assert.equal(secondCancel.ok, false);
});

test("mock export lifecycle follows idle -> preparing -> ready and preserves disclaimer", () => {
  assert.equal(INITIAL_ACCOUNT_EXPORT_STATE.status, "idle");
  assert.equal(INITIAL_ACCOUNT_EXPORT_STATE.isMockPreview, true);
  assert.equal(INITIAL_ACCOUNT_EXPORT_STATE.disclaimer, MOCK_EXPORT_DISCLAIMER);

  const started = startDataExport(INITIAL_ACCOUNT_EXPORT_STATE, "10:15 AM UTC");
  assert.equal(started.ok, true);
  assert.equal(started.state.status, "preparing");
  assert.equal(started.state.requestedAtLabel, "10:15 AM UTC");
  assert.equal(started.state.isMockPreview, true);
  assert.match(started.state.disclaimer, /no real export file/i);

  const ready = completeDataExport(started.state);
  assert.equal(ready.ok, true);
  assert.equal(ready.state.status, "ready");
  assert.equal(ready.state.requestedAtLabel, "10:15 AM UTC");
  assert.equal(ready.state.isMockPreview, true);
  assert.match(ready.state.disclaimer, /no real export file/i);

  const reset = resetDataExport(ready.state);
  assert.equal(reset.ok, true);
  assert.deepEqual(reset.state, INITIAL_ACCOUNT_EXPORT_STATE);
});

test("mock export lifecycle rejects repeated clicks and invalid transitions", () => {
  // Cannot jump idle -> ready
  const skipToReady = completeDataExport(INITIAL_ACCOUNT_EXPORT_STATE);
  assert.equal(skipToReady.ok, false);
  if (!skipToReady.ok) assert.equal(skipToReady.reason, "NOT_PREPARING");

  // Repeated start while preparing is blocked
  const preparing = startDataExport(INITIAL_ACCOUNT_EXPORT_STATE, "10:15 AM UTC");
  assert.equal(preparing.ok, true);
  const repeatStart = startDataExport(preparing.state, "10:16 AM UTC");
  assert.equal(repeatStart.ok, false);
  if (!repeatStart.ok) {
    assert.equal(repeatStart.reason, "ALREADY_PREPARING");
    assert.equal(repeatStart.state.requestedAtLabel, "10:15 AM UTC");
  }

  // Cannot reset while preparing
  const prematureReset = resetDataExport(preparing.state);
  assert.equal(prematureReset.ok, false);
  if (!prematureReset.ok) assert.equal(prematureReset.reason, "EXPORT_IN_PROGRESS");

  // Repeated start or complete while ready is blocked
  const ready = completeDataExport(preparing.state);
  assert.equal(ready.ok, true);
  const startWhileReady = startDataExport(ready.state, "10:20 AM UTC");
  assert.equal(startWhileReady.ok, false);
  if (!startWhileReady.ok) assert.equal(startWhileReady.reason, "ALREADY_READY");

  const repeatComplete = completeDataExport(ready.state);
  assert.equal(repeatComplete.ok, false);
  if (!repeatComplete.ok) assert.equal(repeatComplete.reason, "NOT_PREPARING");
});
